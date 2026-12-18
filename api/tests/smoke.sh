#!/usr/bin/env bash
# End-to-end smoke test for the Notun Haat API.
# Starts `php -S 127.0.0.1:8099 -t build` on a throw-away SQLite database, walks two full orders through the API
# (online bKash and cash on delivery) plus stock, product, role and summary checks, and stops the server.
# Exit code is non-zero when any check fails.
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$HERE/../../api/index.php" ]; then BUILD="$(cd "$HERE/../.." && pwd)"; else BUILD="$(cd "$HERE/../build" && pwd)"; fi
PORT=8099
BASE="http://127.0.0.1:$PORT/api/index.php"
WORK="$(mktemp -d)"
export NH_SQLITE_PATH="$WORK/smoke.sqlite"

php -S "127.0.0.1:$PORT" -t "$BUILD" >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
cleanup() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; rm -rf "$WORK"; }
trap cleanup EXIT

FAILS=0
CODE=""; BODY=""

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1  ($2)"; FAILS=$((FAILS + 1)); }

# req METHOD PATH [TOKEN] [JSON]  ->  sets CODE (HTTP status) and BODY
req() {
  local args=(-s -o "$WORK/body" -w '%{http_code}' -X "$1" "$BASE$2" -H 'Content-Type: application/json')
  [ -n "${3:-}" ] && args+=(-H "Authorization: Bearer $3")
  [ -n "${4:-}" ] && args+=(--data "$4")
  CODE=$(curl "${args[@]}"); BODY=$(cat "$WORK/body")
}

# jget 'a.b.0.c' -> value of a JSON path in $BODY (true/false/null printed as words)
jget() {
  printf '%s' "$BODY" | php -r '
    $d = json_decode(stream_get_contents(STDIN), true);
    foreach (explode(".", $argv[1]) as $k) { $d = is_array($d) ? ($d[$k] ?? null) : null; }
    echo is_bool($d) ? ($d ? "true" : "false") : (is_array($d) ? json_encode($d) : ($d ?? "null"));
  ' "$1"
}

# jfind 'orders' 'code' 'NH-1' 'status' -> field of the array element whose key equals value
jfind() {
  printf '%s' "$BODY" | php -r '
    $d = json_decode(stream_get_contents(STDIN), true);
    foreach ($d[$argv[1]] ?? [] as $e) { if (($e[$argv[2]] ?? null) == $argv[3]) { echo is_array($e[$argv[4]] ?? null) ? json_encode($e[$argv[4]]) : ($e[$argv[4]] ?? "null"); exit; } }
    echo "missing";
  ' "$1" "$2" "$3" "$4"
}

# expect_eq LABEL ACTUAL EXPECTED
expect_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected '$3', got '$2'"; fi; }
# expect_status LABEL STATUS (checks the last request)
expect_status() { if [ "$CODE" = "$2" ]; then pass "$1 -> HTTP $2"; else fail "$1" "expected HTTP $2, got $CODE: $BODY"; fi; }
expect_true() { if [ "$2" = "true" ]; then pass "$1"; else fail "$1" "condition false"; fi; }

login() { req POST /auth/login "" "{\"phone\":\"$1\",\"pin\":\"1234\"}"; jget token; }
stock_of() { req GET /catalog; jfind products id "$1" stock; }

# Wait for the server
for _ in $(seq 1 50); do curl -s "$BASE/health" >/dev/null 2>&1 && break; sleep 0.1; done
req GET /health
expect_status "health" 200

# ---- Logins and role protection ---------------------------------------------------------------------------------
CUST=$(login 01711000002); ADMIN=$(login 01700000001); RIDER=$(login 01722000011)
[ -n "$CUST" ] && [ -n "$ADMIN" ] && [ -n "$RIDER" ] && [ "$CUST" != "null" ] && pass "customer, admin and rider can log in" || fail "logins" "missing token"
req POST /auth/login "" '{"phone":"01711000002","pin":"9999"}'
expect_status "wrong PIN is rejected" 401
req GET /admin/orders "$RIDER"
expect_status "rider token on /admin/orders" 403
req GET /admin/orders
expect_status "no token on /admin/orders" 401
req GET /admin/summary "$CUST"
expect_status "customer token on /admin/summary" 403

# ---- Baselines --------------------------------------------------------------------------------------------------
req GET /admin/summary "$ADMIN"; S0=$BODY
orders0=$(jget today.orders); revenue0=$(jget today.revenue); toassign0=$(jget today.to_assign)
req GET /rider/earnings "$RIDER"
earn0=$(jget today.total); cash0=$(jget cash_in_hand)
TOMATO0=$(stock_of 6); RICE0=$(stock_of 1)

# ---- (a) bKash order: pay, assign, deliver ----------------------------------------------------------------------
# 2 x Tomato (45) + 1 x Miniket Rice (420) = 510, delivery 40 -> 550
req POST /orders "$CUST" '{"items":[{"product_id":6,"qty":2},{"product_id":1,"qty":1}],"address":{"line":"House 14, College Road","area":"Sadar North","note":"Blue gate"},"slot":"Today, 5 – 7 pm","method":"bkash","tip":20}'
expect_status "customer places bKash order" 201
A=$(jget order.code); A_OTP=$(jget order.otp); A_TOTAL=$(jget order.total)
expect_eq "order total is priced server-side (510 + 40)" "$A_TOTAL" 550
expect_eq "new order status" "$(jget order.status)" placed
expect_eq "online payment starts pending" "$(jget order.payment.status)" pending
expect_eq "OTP is 4 digits" "$(printf '%s' "$A_OTP" | grep -cE '^[0-9]{4}$')" 1
expect_eq "stock of Tomato reduced by 2" "$(stock_of 6)" $((TOMATO0 - 2))
expect_eq "stock of Rice reduced by 1" "$(stock_of 1)" $((RICE0 - 1))

req POST /orders "$CUST" '{"items":[{"product_id":6,"qty":99}],"address":{"line":"x","area":"y","note":""},"slot":"Today","method":"cod"}'
expect_status "ordering more than the stock" 409

req POST "/payments/$A/init" "$CUST"
expect_status "payment init" 200
expect_eq "gateway is bkash" "$(jget gateway)" bkash
SESSION=$(jget session)
[ -n "$SESSION" ] && [ "$SESSION" != "null" ] && [ -n "$(jget redirect_url)" ] && pass "init returns session and redirect_url" || fail "init payload" "$BODY"
req POST /payments/ipn "" "{\"session\":\"$SESSION\",\"status\":\"VALID\"}"
expect_status "IPN VALID" 200
expect_eq "payment is paid after IPN" "$(jget order.payment.status)" paid
[ "$(jget order.payment.txn)" != "null" ] && pass "txn stored" || fail "txn stored" "$BODY"

req GET /admin/summary "$ADMIN"
expect_eq "summary: today.orders +1" "$(jget today.orders)" $((orders0 + 1))
expect_eq "summary: today.revenue +550" "$(jget today.revenue)" $((revenue0 + 550))
expect_eq "summary: to_assign +1" "$(jget today.to_assign)" $((toassign0 + 1))

req GET /admin/orders "$ADMIN"
expect_eq "admin sees the order in /admin/orders" "$(jfind orders code "$A" status)" placed
req POST "/admin/orders/$A/assign" "$ADMIN" '{"rider_id":11}'
expect_status "admin assigns rider 11" 200
expect_eq "status assigned" "$(jget order.status)" assigned
expect_eq "rider on order is 11" "$(jget order.rider.id)" 11

req GET /rider/deliveries "$RIDER"
expect_eq "rider sees the delivery" "$(jfind active code "$A" status)" assigned
expect_eq "otp is hidden from the rider" "$(jfind active code "$A" otp)" null

req POST "/rider/deliveries/$A/status" "$RIDER" '{"status":"on_the_way"}'
expect_status "skipping steps (assigned -> on_the_way)" 409
for step in accepted picked_up on_the_way; do
  req POST "/rider/deliveries/$A/status" "$RIDER" "{\"status\":\"$step\"}"
  expect_status "rider marks $step" 200
done
req POST "/rider/deliveries/$A/status" "$RIDER" '{"status":"delivered","otp":"abcd"}'
expect_status "delivered with wrong OTP" 400
req POST "/rider/deliveries/$A/status" "$RIDER" "{\"status\":\"delivered\",\"otp\":\"$A_OTP\"}"
expect_status "delivered with right OTP" 200
expect_eq "order delivered" "$(jget order.status)" delivered
expect_eq "timeline has 6 steps" "$(jget order.timeline | php -r 'echo count(json_decode(stream_get_contents(STDIN), true));')" 6

req GET /rider/earnings "$RIDER"
expect_eq "rider earnings +fee 45 +tip 20" "$(jget today.total)" $((earn0 + 65))
expect_eq "online order leaves cash_in_hand unchanged" "$(jget cash_in_hand)" "$cash0"
req GET "/orders/$A" "$CUST"
expect_eq "customer sees delivered order" "$(jget order.status)" delivered

# ---- (b) COD order: collect cash, settle -----------------------------------------------------------------------
# 1 x Tomato 45 + delivery 40 -> 85
req POST /orders "$CUST" '{"items":[{"product_id":6,"qty":1}],"address":{"line":"House 14, College Road","area":"Sadar North","note":""},"slot":"Today, 5 – 7 pm","method":"cod"}'
expect_status "customer places COD order" 201
B=$(jget order.code); B_OTP=$(jget order.otp); B_TOTAL=$(jget order.total)
expect_eq "COD total" "$B_TOTAL" 85
expect_eq "COD payment is cod_due" "$(jget order.payment.status)" cod_due
req POST "/payments/$B/init" "$CUST"
expect_status "COD orders cannot be paid online" 400
req POST "/admin/orders/$B/assign" "$ADMIN" '{"rider_id":11}'
expect_status "admin assigns COD order" 200
for step in accepted picked_up on_the_way; do
  req POST "/rider/deliveries/$B/status" "$RIDER" "{\"status\":\"$step\"}"
  expect_status "rider marks $step (COD)" 200
done
req POST "/rider/deliveries/$B/status" "$RIDER" "{\"status\":\"delivered\",\"otp\":\"$B_OTP\",\"cod_collected\":$((B_TOTAL - 1))}"
expect_status "delivered with wrong cod_collected" 400
req POST "/rider/deliveries/$B/status" "$RIDER" "{\"status\":\"delivered\",\"otp\":\"$B_OTP\",\"cod_collected\":$B_TOTAL}"
expect_status "delivered with exact cash" 200
expect_eq "payment becomes cod_collected" "$(jget order.payment.status)" cod_collected
req GET /rider/earnings "$RIDER"
expect_eq "cash_in_hand rises by the order total" "$(jget cash_in_hand)" $((cash0 + B_TOTAL))
req POST /admin/riders/11/settle "$ADMIN" "{\"amount\":$((B_TOTAL + 1000000))}"
expect_status "settling more than the cash in hand" 400
req POST /admin/riders/11/settle "$ADMIN" "{\"amount\":$B_TOTAL}"
expect_status "admin settles the cash" 200
expect_eq "cash_in_hand returns to the previous value" "$(jget rider.cash_in_hand)" "$cash0"
req GET /admin/riders "$ADMIN"
expect_eq "settlement appears in the rider's payouts" "$(jfind riders id 11 payouts | php -r 'echo json_decode(stream_get_contents(STDIN), true)[0]["amount"];')" "$B_TOTAL"

# ---- Cancel restores stock --------------------------------------------------------------------------------------
req GET /admin/summary "$ADMIN"; orders1=$(jget today.orders); revenue1=$(jget today.revenue)
POTATO0=$(stock_of 7)
req POST /orders "$CUST" '{"items":[{"product_id":7,"qty":3}],"address":{"line":"House 14, College Road","area":"Sadar North","note":""},"slot":"Today","method":"nagad"}'
expect_status "place an order to cancel" 201
C=$(jget order.code)
expect_eq "stock reduced after order" "$(stock_of 7)" $((POTATO0 - 3))
req POST "/payments/$C/init" "$CUST"; req POST /payments/ipn "" "{\"session\":\"$(jget session)\",\"status\":\"VALID\"}"
expect_eq "Nagad order paid" "$(jget order.payment.status)" paid
req POST "/admin/orders/$C/cancel" "$ADMIN"
expect_status "admin cancels the order" 200
expect_eq "order cancelled" "$(jget order.status)" cancelled
expect_eq "paid online order is refunded" "$(jget order.payment.status)" refunded
expect_eq "stock restored after cancel" "$(stock_of 7)" "$POTATO0"
req POST "/admin/orders/$C/cancel" "$ADMIN"
expect_status "cancelling twice" 409
req GET /admin/summary "$ADMIN"
expect_eq "cancelled order leaves today.orders unchanged" "$(jget today.orders)" "$orders1"
expect_eq "cancelled order leaves revenue unchanged" "$(jget today.revenue)" "$revenue1"
req POST "/admin/orders/$A/cancel" "$ADMIN"
expect_status "cannot cancel a delivered order" 409

# ---- Products -------------------------------------------------------------------------------------------------
req POST /admin/products "$ADMIN" '{"name":"Smoke Test Mango","bn":"আম","cat":"fruits","unit":"1 kg","price":120,"stock":10,"img":"assets/products/mango.webp","tag":"Test","active":1}'
expect_status "admin creates a product" 201
PID=$(jget product.id)
expect_eq "new product has the given price" "$(jget product.price)" 120
req PUT "/admin/products/$PID" "$ADMIN" '{"price":135,"stock":4}'
expect_status "admin updates the product" 200
expect_eq "price updated" "$(jget product.price)" 135
req GET /catalog
expect_eq "product is in the public catalog" "$(jfind products id "$PID" stock)" 4
req GET /admin/summary "$ADMIN"
expect_true "low-stock list includes the product" "$(printf '%s' "$BODY" | php -r '$d=json_decode(stream_get_contents(STDIN),true); echo in_array((int)$argv[1], array_column($d["low_stock"],"id"), true) ? "true":"false";' "$PID")"
req POST /admin/products "$ADMIN" '{"name":"","cat":"nope","unit":"x","price":-5,"stock":1}'
expect_status "invalid product is rejected" 400
req PUT "/admin/products/$PID" "$CUST" '{"price":1}'
expect_status "customer cannot edit products" 403
req DELETE "/admin/products/$PID" "$ADMIN"
expect_status "admin deletes the product" 200
req GET /catalog
expect_eq "product gone from the catalog" "$(jfind products id "$PID" name)" missing
req DELETE "/admin/products/$PID" "$ADMIN"
expect_status "deleting twice" 404

echo
if [ "$FAILS" -eq 0 ]; then echo "ALL CHECKS PASSED"; exit 0; else echo "$FAILS CHECK(S) FAILED"; echo "--- server log ---"; tail -n 20 "$WORK/server.log"; exit 1; fi
