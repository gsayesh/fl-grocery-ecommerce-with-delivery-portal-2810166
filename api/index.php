<?php
declare(strict_types=1);

/**
 * Notun Haat REST API: single front controller (see docs/API.md for the contract).
 *
 * Sections: helpers, auth, serializers, handlers (public, customer, payments, admin, rider), routes, dispatcher.
 * To add an endpoint: write a handler function taking ($user, $params) and add a line to routes().
 */

require __DIR__ . '/db.php';
require __DIR__ . '/gateways.php';

/** Error that is reported to the client as {"error": message} with the given HTTP status. */
final class HttpError extends RuntimeException
{
    public function __construct(public int $status, string $message)
    {
        parent::__construct($message);
    }
}

const ACTIVE_STATUSES = ['assigned', 'accepted', 'picked_up', 'on_the_way'];
/** Rider-driven steps: each status may only follow the previous one. */
const NEXT_STEP = ['assigned' => 'accepted', 'accepted' => 'picked_up', 'picked_up' => 'on_the_way', 'on_the_way' => 'delivered'];
const METHODS = ['card', 'bkash', 'nagad', 'cod'];

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
    exit;
}

/** Decoded request body: JSON object, or form fields (gateway callbacks post forms). */
function body(): array
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $raw = trim((string) file_get_contents('php://input'));
    if ($raw === '') {
        return $body = $_POST;
    }
    $data = json_decode($raw, true);
    if (is_array($data)) {
        return $body = $data;
    }
    if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'json') !== false) {
        throw new HttpError(400, 'Request body is not valid JSON');
    }
    return $body = $_POST;
}

/** Strict integer from a JSON int or digit string; null for anything else (floats, bools, text). */
function to_int(mixed $v): ?int
{
    if (is_int($v)) {
        return $v;
    }
    return is_string($v) && preg_match('/^-?\d{1,9}$/', $v) ? (int) $v : null;
}

function need_int(array $in, string $key, int $min, int $max): int
{
    $v = to_int($in[$key] ?? null);
    if ($v === null || $v < $min || $v > $max) {
        throw new HttpError(400, "$key must be a whole number between $min and $max");
    }
    return $v;
}

function need_string(array $in, string $key, int $max, bool $required = true): string
{
    $v = $in[$key] ?? '';
    if (!is_string($v)) {
        throw new HttpError(400, "$key must be text");
    }
    $v = trim($v);
    if ($required && $v === '') {
        throw new HttpError(400, "$key is required");
    }
    if (mb_strlen($v) > $max) {
        throw new HttpError(400, "$key is too long (max $max characters)");
    }
    return $v;
}

/** Runs $fn inside a transaction; any exception rolls everything back and is re-thrown. */
function in_transaction(callable $fn): mixed
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $fn($pdo);
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/** Runs a query and returns all rows. */
function rows(string $sql, array $args = []): array
{
    $stmt = db()->prepare($sql);
    $stmt->execute($args);
    return $stmt->fetchAll();
}

function row(string $sql, array $args = []): ?array
{
    return rows($sql, $args)[0] ?? null;
}

function scalar(string $sql, array $args = []): int
{
    $r = row($sql, $args);
    return $r === null ? 0 : (int) array_values($r)[0];
}

function settings(): array
{
    $out = [];
    foreach (rows('SELECT name, value FROM settings') as $r) {
        $out[$r['name']] = ctype_digit($r['value']) ? (int) $r['value'] : $r['value'];
    }
    return $out;
}

function today_start(): string
{
    return gmdate('Y-m-d', now_ts()) . 'T00:00:00Z';
}

function day_start(int $daysAgo): string
{
    return gmdate('Y-m-d', now_ts() - $daysAgo * 86400) . 'T00:00:00Z';
}

function add_event(int $orderId, string $status): void
{
    db()->prepare('INSERT INTO order_events (order_id, status, created_at) VALUES (?, ?, ?)')
        ->execute([$orderId, $status, iso()]);
}

// ---------------------------------------------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------------------------------------------

function bearer_token(): string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($header === '' && function_exists('getallheaders')) {
        $header = getallheaders()['Authorization'] ?? '';
    }
    return preg_match('/^Bearer\s+(\S+)$/i', $header, $m) ? $m[1] : '';
}

/** Resolves the Bearer token to a user (401 when missing/invalid) and enforces the allowed roles (403). */
function authenticate(array $roles): array
{
    $token = bearer_token();
    $user = $token === '' ? null : row(
        'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ? AND u.active = 1',
        [$token, iso()]
    );
    if ($user === null) {
        throw new HttpError(401, 'Please sign in');
    }
    if (!in_array($user['role'], $roles, true)) {
        throw new HttpError(403, 'Your account cannot access this resource');
    }
    return $user;
}

// ---------------------------------------------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------------------------------------------

function product_view(array $p): array
{
    return [
        'id' => (int) $p['id'], 'sku' => $p['sku'], 'slug' => $p['slug'], 'name' => $p['name'], 'bn' => $p['bn'],
        'cat' => $p['cat'], 'unit' => $p['unit'], 'price' => (int) $p['price'], 'stock' => (int) $p['stock'],
        'tag' => $p['tag'], 'img' => $p['img'], 'fit' => $p['fit'], 'active' => (int) $p['active'],
    ];
}

/**
 * Loads orders as API objects. $where is a trusted SQL fragment written in this file (never client text);
 * all client values go through $args.
 */
function fetch_orders(string $where, array $args = []): array
{
    $orders = rows(
        "SELECT o.*, c.name AS c_name, c.phone AS c_phone, r.name AS r_name, r.phone AS r_phone, r.vehicle AS r_vehicle,
                p.gateway, p.status AS p_status, p.txn
         FROM orders o
         JOIN users c ON c.id = o.customer_id
         LEFT JOIN users r ON r.id = o.rider_id
         JOIN payments p ON p.order_id = o.id
         WHERE $where ORDER BY o.created_at DESC, o.id DESC",
        $args
    );
    if ($orders === []) {
        return [];
    }
    $ids = array_column($orders, 'id');
    $marks = implode(',', array_fill(0, count($ids), '?'));
    $items = $events = [];
    foreach (rows("SELECT * FROM order_items WHERE order_id IN ($marks) ORDER BY id", $ids) as $i) {
        $items[$i['order_id']][] = [
            'product_id' => (int) $i['product_id'], 'name' => $i['name'], 'unit' => $i['unit'],
            'price' => (int) $i['price'], 'qty' => (int) $i['qty'], 'img' => $i['img'],
        ];
    }
    foreach (rows("SELECT * FROM order_events WHERE order_id IN ($marks) ORDER BY id", $ids) as $e) {
        $events[$e['order_id']][] = ['status' => $e['status'], 'at' => $e['created_at']];
    }

    return array_map(fn(array $o) => [
        'code' => $o['code'],
        'status' => $o['status'],
        'created_at' => $o['created_at'],
        'customer' => ['id' => (int) $o['customer_id'], 'name' => $o['c_name'], 'phone' => $o['c_phone']],
        'address' => ['line' => $o['address_line'], 'area' => $o['address_area'], 'note' => $o['address_note']],
        'slot' => $o['slot'],
        'items' => $items[$o['id']] ?? [],
        'subtotal' => (int) $o['subtotal'],
        'delivery_fee' => (int) $o['delivery_fee'],
        'total' => (int) $o['total'],
        'payment' => ['method' => $o['method'], 'status' => $o['p_status'], 'txn' => $o['txn']],
        'rider' => $o['rider_id'] === null ? null : [
            'id' => (int) $o['rider_id'], 'name' => $o['r_name'], 'phone' => $o['r_phone'], 'vehicle' => $o['r_vehicle'],
        ],
        'otp' => $o['otp'],
        'tip' => (int) $o['tip'],
        'rider_fee' => (int) $o['rider_fee'],
        'timeline' => $events[$o['id']] ?? [],
    ], $orders);
}

/** One order by code with an extra condition (e.g. ownership), or a 404. */
function find_order(string $code, string $extraWhere = '1=1', array $args = []): array
{
    $found = fetch_orders("o.code = ? AND $extraWhere", array_merge([$code], $args));
    if ($found === []) {
        throw new HttpError(404, 'Order not found');
    }
    return $found[0];
}

/** Riders as API objects, with derived availability, delivered_today and cash_in_hand. */
function fetch_riders(?int $id = null): array
{
    $active = "'" . implode("','", ACTIVE_STATUSES) . "'";
    $args = [today_start()];
    $filter = '';
    if ($id !== null) {
        $filter = 'AND u.id = ?';
        $args[] = $id;
    }
    $out = [];
    foreach (rows(
        "SELECT u.*,
            (SELECT COUNT(*) FROM orders WHERE rider_id = u.id AND status IN ($active)) AS active_orders,
            (SELECT COUNT(*) FROM orders WHERE rider_id = u.id AND status = 'delivered' AND delivered_at >= ?) AS delivered_today,
            (SELECT COALESCE(SUM(total), 0) FROM orders WHERE rider_id = u.id AND cash_counted = 1)
            - (SELECT COALESCE(SUM(amount), 0) FROM payouts WHERE rider_id = u.id AND cash_applied = 1) AS cash_in_hand
         FROM users u WHERE u.role = 'rider' $filter ORDER BY u.id",
        $args
    ) as $r) {
        $availability = $r['availability'] === 'offline' ? 'offline' : ((int) $r['active_orders'] > 0 ? 'on_delivery' : 'available');
        $out[] = [
            'id' => (int) $r['id'], 'name' => $r['name'], 'phone' => $r['phone'], 'vehicle' => $r['vehicle'],
            'zone' => $r['zone'], 'availability' => $availability, 'active' => (int) $r['active_orders'],
            'delivered_today' => (int) $r['delivered_today'], 'cash_in_hand' => (int) $r['cash_in_hand'],
        ];
    }
    return $out;
}

function rider_payouts(int $riderId): array
{
    return array_map(
        fn($p) => ['ref' => $p['ref'], 'amount' => (int) $p['amount'], 'at' => $p['paid_at']],
        rows('SELECT ref, amount, paid_at FROM payouts WHERE rider_id = ? ORDER BY paid_at DESC, id DESC LIMIT 20', [$riderId])
    );
}

/** Delivered orders of a rider since $from, as rows of fee and tip per delivery date. */
function rider_deliveries_since(int $riderId, string $from): array
{
    return rows(
        "SELECT SUBSTR(delivered_at, 1, 10) AS day, rider_fee, tip FROM orders
         WHERE rider_id = ? AND status = 'delivered' AND delivered_at >= ?",
        [$riderId, $from]
    );
}

// ---------------------------------------------------------------------------------------------------------------
// Public handlers
// ---------------------------------------------------------------------------------------------------------------

function h_health(): never
{
    respond(['ok' => true, 'store' => settings()['store']]);
}

function h_login(): never
{
    $in = body();
    $phone = need_string($in, 'phone', 20);
    $pin = need_string($in, 'pin', 20);
    $user = row('SELECT * FROM users WHERE phone = ? AND active = 1', [$phone]);
    if ($user === null || !password_verify($pin, $user['pin_hash'])) {
        throw new HttpError(401, 'Wrong phone number or PIN');
    }
    $token = bin2hex(random_bytes(32));
    db()->prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        ->execute([$token, $user['id'], iso(), iso(now_ts() + 30 * 86400)]);
    $view = ['id' => (int) $user['id'], 'name' => $user['name'], 'role' => $user['role'], 'phone' => $user['phone']];
    if ($user['role'] === 'customer') {
        $view['address'] = ['line' => $user['address_line'], 'area' => $user['address_area'], 'note' => $user['address_note']];
    }
    respond(['token' => $token, 'user' => $view]);
}

function h_catalog(): never
{
    $settings = settings();
    unset($settings['next_order_no']);
    respond([
        'settings' => $settings,
        'categories' => rows('SELECT id, name FROM categories ORDER BY sort_order'),
        'products' => array_map('product_view', rows('SELECT * FROM products WHERE active = 1 ORDER BY id')),
    ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Customer handlers
// ---------------------------------------------------------------------------------------------------------------

function h_place_order(array $user): never
{
    $in = body();

    // Validate and normalise the request (prices are never read from the client).
    if (!is_array($in['items'] ?? null) || $in['items'] === [] || count($in['items']) > 50) {
        throw new HttpError(400, 'items must be a list of 1 to 50 products');
    }
    $wanted = []; // product_id => qty
    foreach ($in['items'] as $item) {
        if (!is_array($item)) {
            throw new HttpError(400, 'Each item needs product_id and qty');
        }
        $pid = need_int($item, 'product_id', 1, 999999999);
        $wanted[$pid] = ($wanted[$pid] ?? 0) + need_int($item, 'qty', 1, 99);
    }
    ksort($wanted); // fixed lock order avoids deadlocks on MySQL

    $addr = is_array($in['address'] ?? null) ? $in['address'] : [];
    $address = [
        'line' => need_string($addr, 'line', 255, false) ?: $user['address_line'],
        'area' => need_string($addr, 'area', 120, false) ?: $user['address_area'],
        'note' => need_string($addr, 'note', 255, false),
    ];
    if ($address['line'] === '' || $address['area'] === '') {
        throw new HttpError(400, 'address.line and address.area are required');
    }
    $slot = need_string($in, 'slot', 60);
    $method = $in['method'] ?? '';
    if (!in_array($method, METHODS, true)) {
        throw new HttpError(400, 'method must be one of: ' . implode(', ', METHODS));
    }
    $tip = array_key_exists('tip', $in) ? need_int($in, 'tip', 0, 1000) : 0;
    $settings = settings();

    $code = in_transaction(function (PDO $pdo) use ($user, $wanted, $address, $slot, $method, $tip, $settings) {
        // Take the next order number first: this write also serialises concurrent orders.
        $pdo->exec("UPDATE settings SET value = value + 1 WHERE name = 'next_order_no'");
        $number = scalar("SELECT value FROM settings WHERE name = 'next_order_no'") - 1;
        $code = $settings['order_prefix'] . $number;

        $lines = [];
        $subtotal = 0;
        foreach ($wanted as $pid => $qty) {
            $p = row('SELECT * FROM products WHERE id = ? AND active = 1', [$pid]);
            if ($p === null) {
                throw new HttpError(400, "Product $pid is not available");
            }
            // Atomic guard: only decrements when enough stock is left.
            $upd = $pdo->prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
            $upd->execute([$qty, $pid, $qty]);
            if ($upd->rowCount() !== 1) {
                throw new HttpError(409, "Not enough stock for {$p['name']} (only {$p['stock']} left)");
            }
            $lines[] = [$p, $qty];
            $subtotal += (int) $p['price'] * $qty;
        }
        $fee = delivery_fee_for($subtotal, $settings);
        $total = $subtotal + $fee;
        $now = iso();

        $pdo->prepare(
            'INSERT INTO orders (code, customer_id, status, method, slot, address_line, address_area, address_note,
                                 subtotal, delivery_fee, total, tip, rider_fee, otp, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([
            $code, $user['id'], 'placed', $method, $slot, $address['line'], $address['area'], $address['note'],
            $subtotal, $fee, $total, $tip, (int) $settings['rider_fee'],
            str_pad((string) random_int(0, 9999), 4, '0', STR_PAD_LEFT), $now,
        ]);
        $orderId = (int) $pdo->lastInsertId();

        $ins = $pdo->prepare(
            'INSERT INTO order_items (order_id, product_id, name, unit, price, qty, img) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        foreach ($lines as [$p, $qty]) {
            $ins->execute([$orderId, $p['id'], $p['name'], $p['unit'], $p['price'], $qty, $p['img']]);
        }
        add_event($orderId, 'placed');
        $pdo->prepare(
            'INSERT INTO payments (order_id, gateway, status, amount, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        )->execute([$orderId, gateway_for_method($method), $method === 'cod' ? 'cod_due' : 'pending', $total, $now, $now]);
        return $code;
    });

    respond(['order' => find_order($code)], 201);
}

function h_my_orders(array $user): never
{
    respond(['orders' => fetch_orders('o.customer_id = ?', [$user['id']])]);
}

function h_my_order(array $user, array $params): never
{
    respond(['order' => find_order($params['code'], 'o.customer_id = ?', [$user['id']])]);
}

// ---------------------------------------------------------------------------------------------------------------
// Payment handlers
// ---------------------------------------------------------------------------------------------------------------

/** Public URL of POST /payments/ipn, used as the gateways' callback. */
function ipn_url(): string
{
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    return $scheme . '://' . ($_SERVER['HTTP_HOST'] ?? 'localhost') . ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php') . '/payments/ipn';
}

function h_payment_init(array $user, array $params): never
{
    $order = find_order($params['code'], 'o.customer_id = ?', [$user['id']]);
    if ($order['payment']['method'] === 'cod') {
        throw new HttpError(400, 'Cash on delivery orders are paid to the rider');
    }
    if ($order['status'] === 'cancelled' || !in_array($order['payment']['status'], ['pending', 'failed'], true)) {
        throw new HttpError(409, 'This order cannot be paid (' . $order['payment']['status'] . ')');
    }
    $gateway = gateway_for_method($order['payment']['method']);
    $order['callback_url'] = ipn_url();
    $started = make_gateway($gateway)->init($order);

    db()->prepare("UPDATE payments SET gateway = ?, session = ?, status = 'pending', updated_at = ?
                   WHERE order_id = (SELECT id FROM orders WHERE code = ?)")
        ->execute([$gateway, $started['session'], iso(), $order['code']]);
    respond(['gateway' => $gateway, 'session' => $started['session'], 'redirect_url' => $started['redirect_url']]);
}

/**
 * Gateway callback. Public (the gateway server calls it); trust comes from re-verifying the session and the amount
 * with the gateway itself, never from the payload.
 */
function h_payment_ipn(): never
{
    $in = array_merge($_GET, body());
    $session = '';
    foreach (['session', 'tran_id', 'paymentID', 'payment_ref_id'] as $key) {
        if (is_string($in[$key] ?? null) && $in[$key] !== '') {
            $session = $in[$key];
            break;
        }
    }
    if ($session === '') {
        throw new HttpError(400, 'session is required');
    }
    $status = strtoupper((string) ($in['status'] ?? ''));
    if ($status === '') {
        throw new HttpError(400, 'status is required');
    }
    $payment = row(
        'SELECT p.id, p.gateway, p.status, p.amount, o.code, o.status AS order_status
         FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.session = ?',
        [$session]
    );
    if ($payment === null) {
        throw new HttpError(404, 'Unknown payment session');
    }
    if ($payment['status'] === 'paid') {
        respond(['order' => find_order($payment['code'])]); // repeated callback: idempotent
    }
    if ($payment['order_status'] === 'cancelled' || $payment['status'] !== 'pending') {
        throw new HttpError(409, 'This payment can no longer be updated');
    }

    $verified = false;
    $payload = $in + ['session' => $session, 'expected_amount' => (int) $payment['amount']];
    $payload['status'] = in_array($status, ['VALID', 'VALIDATED', 'SUCCESS'], true) ? 'VALID' : 'FAILED';
    if ($payload['status'] === 'VALID') {
        $verified = make_gateway($payment['gateway'])->verify($payload);
    }
    $paid = $verified && $payload['status'] === 'VALID';

    db()->prepare("UPDATE payments SET status = ?, txn = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
        ->execute([$paid ? 'paid' : 'failed', $paid ? ($payload['txn'] ?? null) : null, iso(), $payment['id']]);
    if ($payload['status'] === 'VALID' && !$paid) {
        throw new HttpError(400, 'Payment could not be verified with the gateway');
    }
    respond(['order' => find_order($payment['code'])]);
}

// ---------------------------------------------------------------------------------------------------------------
// Admin handlers
// ---------------------------------------------------------------------------------------------------------------

function h_admin_summary(): never
{
    $today = today_start();
    $weekStart = day_start(6);
    $sales = [];
    for ($d = 6; $d >= 0; $d--) {
        $sales[gmdate('Y-m-d', now_ts() - $d * 86400)] = ['orders' => 0, 'revenue' => 0];
    }
    $byMethod = ['cod' => 0, 'bkash' => 0, 'nagad' => 0, 'card' => 0];
    foreach (rows("SELECT SUBSTR(created_at, 1, 10) AS day, method, total FROM orders WHERE status <> 'cancelled' AND created_at >= ?", [$weekStart]) as $o) {
        $sales[$o['day']]['orders']++;
        $sales[$o['day']]['revenue'] += (int) $o['total'];
        $byMethod[$o['method']]++;
    }
    $todayRow = $sales[gmdate('Y-m-d', now_ts())];

    $cod = 0;
    foreach (fetch_riders() as $r) {
        $cod += max(0, $r['cash_in_hand']);
    }
    $salesList = [];
    foreach ($sales as $date => $s) {
        $salesList[] = ['date' => $date] + $s;
    }
    respond([
        'today' => [
            'orders' => $todayRow['orders'],
            'revenue' => $todayRow['revenue'],
            'delivered' => scalar("SELECT COUNT(*) FROM orders WHERE status = 'delivered' AND delivered_at >= ?", [$today]),
            'to_assign' => scalar("SELECT COUNT(*) FROM orders WHERE status = 'placed'"),
        ],
        'cod_unsettled' => $cod,
        'low_stock' => array_map('product_view', rows('SELECT * FROM products WHERE active = 1 AND stock <= 6 ORDER BY stock, id')),
        'sales_7d' => $salesList,
        'by_method' => $byMethod,
    ]);
}

function h_admin_orders(): never
{
    $status = $_GET['status'] ?? '';
    if ($status === '') {
        respond(['orders' => fetch_orders('1=1')]);
    }
    if (!is_string($status) || !in_array($status, ['placed', 'assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered', 'cancelled'], true)) {
        throw new HttpError(400, 'Unknown status filter');
    }
    respond(['orders' => fetch_orders('o.status = ?', [$status])]);
}

function h_admin_assign(array $user, array $params): never
{
    $riderId = need_int(body(), 'rider_id', 1, 999999999);
    $rider = row("SELECT id FROM users WHERE id = ? AND role = 'rider' AND active = 1", [$riderId]);
    if ($rider === null) {
        throw new HttpError(404, 'Rider not found');
    }
    in_transaction(function (PDO $pdo) use ($params, $riderId) {
        $order = row('SELECT id, status FROM orders WHERE code = ?', [$params['code']]);
        if ($order === null) {
            throw new HttpError(404, 'Order not found');
        }
        // Conditional update: refuses to move an order that was picked up or cancelled in the meantime.
        $upd = $pdo->prepare("UPDATE orders SET rider_id = ?, status = 'assigned' WHERE id = ? AND status IN ('placed', 'assigned')");
        $upd->execute([$riderId, $order['id']]);
        if ($upd->rowCount() !== 1) {
            throw new HttpError(409, "Order is {$order['status']} and can no longer be assigned");
        }
        if ($order['status'] === 'placed') {
            add_event((int) $order['id'], 'assigned');
        }
    });
    respond(['order' => find_order($params['code'])]);
}

function h_admin_cancel(array $user, array $params): never
{
    in_transaction(function (PDO $pdo) use ($params) {
        $order = row('SELECT id, status FROM orders WHERE code = ?', [$params['code']]);
        if ($order === null) {
            throw new HttpError(404, 'Order not found');
        }
        $upd = $pdo->prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status IN ('placed', 'assigned', 'accepted')");
        $upd->execute([$order['id']]);
        if ($upd->rowCount() !== 1) {
            throw new HttpError(409, "Order is {$order['status']} and can no longer be cancelled");
        }
        add_event((int) $order['id'], 'cancelled');
        // Put the goods back on the shelf (products deleted since the order are simply skipped).
        $restore = $pdo->prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
        foreach (rows('SELECT product_id, qty FROM order_items WHERE order_id = ?', [$order['id']]) as $i) {
            $restore->execute([$i['qty'], $i['product_id']]);
        }
        // Paid online orders are refunded; unpaid or cash orders just close.
        $pdo->prepare("UPDATE payments SET status = CASE WHEN status = 'paid' THEN 'refunded' ELSE 'cancelled' END, updated_at = ?
                       WHERE order_id = ?")->execute([iso(), $order['id']]);
    });
    respond(['order' => find_order($params['code'])]);
}

/** Validates product fields. With $partial only the keys present are checked. Returns column => value. */
function product_fields(array $in, bool $partial): array
{
    $out = [];
    $text = ['name' => [120, true], 'bn' => [160, false], 'unit' => [40, true], 'tag' => [60, false], 'img' => [255, false], 'fit' => [20, false]];
    foreach ($text as $key => [$max, $required]) {
        if (!$partial || array_key_exists($key, $in)) {
            $out[$key] = need_string($in, $key, $max, $required);
        }
    }
    if (isset($out['fit']) && $out['fit'] === '') {
        $out['fit'] = 'cover';
    }
    if (!$partial || array_key_exists('cat', $in)) {
        $cat = need_string($in, 'cat', 40);
        if (row('SELECT id FROM categories WHERE id = ?', [$cat]) === null) {
            throw new HttpError(400, 'Unknown category');
        }
        $out['cat'] = $cat;
    }
    foreach (['price' => [1, 1000000], 'stock' => [0, 1000000]] as $key => [$min, $max]) {
        if (!$partial || array_key_exists($key, $in)) {
            $out[$key] = need_int($in, $key, $min, $max);
        }
    }
    if (!$partial || array_key_exists('active', $in)) {
        $active = $in['active'] ?? 1;
        $out['active'] = $active === true || $active === 1 || $active === '1' ? 1 : ($active === false || $active === 0 || $active === '0' ? 0 : null);
        if ($out['active'] === null) {
            throw new HttpError(400, 'active must be 0 or 1');
        }
    }
    return $out;
}

function slugify(string $name): string
{
    $slug = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($name)), '-');
    return $slug === '' ? 'product' : $slug;
}

function h_admin_products(): never
{
    respond(['products' => array_map('product_view', rows('SELECT * FROM products ORDER BY id'))]);
}

function h_admin_product_create(): never
{
    $f = product_fields(body(), false);
    $id = in_transaction(function (PDO $pdo) use ($f) {
        // sku and slug embed the new id, so insert with unique placeholders and fix them up.
        $tmp = bin2hex(random_bytes(8));
        $pdo->prepare(
            'INSERT INTO products (sku, slug, name, bn, cat, unit, price, stock, tag, img, fit, active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([$tmp, $tmp, $f['name'], $f['bn'], $f['cat'], $f['unit'], $f['price'], $f['stock'], $f['tag'], $f['img'], $f['fit'], $f['active'], iso()]);
        $id = (int) $pdo->lastInsertId();
        $pdo->prepare('UPDATE products SET sku = ?, slug = ? WHERE id = ?')
            ->execute(['NH-' . (100 + $id), slugify($f['name']) . '-' . $id, $id]);
        return $id;
    });
    respond(['product' => product_view(row('SELECT * FROM products WHERE id = ?', [$id]))], 201);
}

function h_admin_product_update(array $user, array $params): never
{
    $id = (int) $params['id'];
    if (row('SELECT id FROM products WHERE id = ?', [$id]) === null) {
        throw new HttpError(404, 'Product not found');
    }
    $f = product_fields(body(), true);
    if ($f !== []) {
        $set = implode(', ', array_map(fn($k) => "$k = ?", array_keys($f))); // keys come from product_fields(), not the client
        db()->prepare("UPDATE products SET $set WHERE id = ?")->execute([...array_values($f), $id]);
    }
    respond(['product' => product_view(row('SELECT * FROM products WHERE id = ?', [$id]))]);
}

function h_admin_product_delete(array $user, array $params): never
{
    $del = db()->prepare('DELETE FROM products WHERE id = ?');
    $del->execute([(int) $params['id']]);
    if ($del->rowCount() === 0) {
        throw new HttpError(404, 'Product not found');
    }
    respond(['ok' => true]);
}

function h_admin_riders(): never
{
    $weekStart = day_start(6);
    $riders = fetch_riders();
    foreach ($riders as &$r) {
        $earned = 0;
        foreach (rider_deliveries_since($r['id'], $weekStart) as $d) {
            $earned += (int) $d['rider_fee'] + (int) $d['tip'];
        }
        $r['earned_week'] = $earned;
        $r['payouts'] = rider_payouts($r['id']);
    }
    respond(['riders' => $riders]);
}

function h_admin_settle(array $user, array $params): never
{
    $in = body();
    $riderId = (int) $params['id'];
    $amount = need_int($in, 'amount', 1, 10000000);
    in_transaction(function (PDO $pdo) use ($riderId, $amount) {
        $rider = fetch_riders($riderId)[0] ?? null;
        if ($rider === null) {
            throw new HttpError(404, 'Rider not found');
        }
        if ($amount > $rider['cash_in_hand']) {
            throw new HttpError(400, "Amount exceeds the cash in hand ({$rider['cash_in_hand']})");
        }
        $pdo->prepare('INSERT INTO payouts (ref, rider_id, amount, cash_applied, paid_at) VALUES (?, ?, ?, 1, ?)')
            ->execute(['ST-' . strtoupper(bin2hex(random_bytes(4))), $riderId, $amount, iso()]);
    });
    respond(['rider' => fetch_riders($riderId)[0]]);
}

// ---------------------------------------------------------------------------------------------------------------
// Rider handlers
// ---------------------------------------------------------------------------------------------------------------

function without_otp(array $order): array
{
    unset($order['otp']);
    return $order;
}

function h_rider_deliveries(array $user): never
{
    $mine = array_map('without_otp', fetch_orders('o.rider_id = ?', [$user['id']]));
    $active = array_values(array_filter($mine, fn($o) => in_array($o['status'], ACTIVE_STATUSES, true)));
    $done = array_values(array_filter($mine, fn($o) => $o['status'] === 'delivered'));
    respond(['active' => $active, 'done' => $done]);
}

function h_rider_status(array $user, array $params): never
{
    $in = body();
    $target = $in['status'] ?? '';
    if (!in_array($target, NEXT_STEP, true)) {
        throw new HttpError(400, 'status must be one of: ' . implode(', ', NEXT_STEP));
    }

    in_transaction(function (PDO $pdo) use ($user, $params, $in, $target) {
        $order = row('SELECT * FROM orders WHERE code = ? AND rider_id = ?', [$params['code'], $user['id']]);
        if ($order === null) {
            throw new HttpError(404, 'Delivery not found');
        }
        if ((NEXT_STEP[$order['status']] ?? null) !== $target) {
            throw new HttpError(409, "Order is {$order['status']}; it cannot move to $target");
        }
        $isCod = $order['method'] === 'cod';
        if ($target === 'delivered') {
            if (!is_string($in['otp'] ?? null) || !hash_equals($order['otp'], $in['otp'])) {
                throw new HttpError(400, 'Wrong delivery code');
            }
            if ($isCod && to_int($in['cod_collected'] ?? null) !== (int) $order['total']) {
                throw new HttpError(400, "cod_collected must equal the order total ({$order['total']})");
            }
        }
        // Conditional update guards against two requests moving the same order at once.
        $upd = $pdo->prepare('UPDATE orders SET status = ? WHERE id = ? AND status = ?');
        $upd->execute([$target, $order['id'], $order['status']]);
        if ($upd->rowCount() !== 1) {
            throw new HttpError(409, 'Order changed, please reload');
        }
        if ($target === 'delivered') {
            $pdo->prepare('UPDATE orders SET delivered_at = ?, cod_collected = ?, cash_counted = ? WHERE id = ?')
                ->execute([iso(), $isCod ? $order['total'] : null, $isCod ? 1 : 0, $order['id']]);
            if ($isCod) {
                $pdo->prepare("UPDATE payments SET status = 'cod_collected', updated_at = ? WHERE order_id = ?")
                    ->execute([iso(), $order['id']]);
            }
        }
        add_event((int) $order['id'], $target);
    });
    respond(['order' => without_otp(find_order($params['code'], 'o.rider_id = ?', [$user['id']]))]);
}

function h_rider_availability(array $user): never
{
    $value = body()['availability'] ?? '';
    if (!in_array($value, ['available', 'offline'], true)) {
        throw new HttpError(400, 'availability must be available or offline');
    }
    db()->prepare('UPDATE users SET availability = ? WHERE id = ?')->execute([$value, $user['id']]);
    respond(['rider' => fetch_riders((int) $user['id'])[0]]);
}

function h_rider_earnings(array $user): never
{
    $riderId = (int) $user['id'];
    $week = [];
    for ($d = 6; $d >= 0; $d--) {
        $week[gmdate('Y-m-d', now_ts() - $d * 86400)] = ['deliveries' => 0, 'fees' => 0, 'tips' => 0];
    }
    foreach (rider_deliveries_since($riderId, day_start(6)) as $d) {
        $week[$d['day']]['deliveries']++;
        $week[$d['day']]['fees'] += (int) $d['rider_fee'];
        $week[$d['day']]['tips'] += (int) $d['tip'];
    }
    $today = $week[gmdate('Y-m-d', now_ts())];
    $weekList = [];
    $weekTotal = 0;
    foreach ($week as $date => $w) {
        $weekList[] = ['date' => $date, 'deliveries' => $w['deliveries'], 'total' => $w['fees'] + $w['tips']];
        $weekTotal += $w['fees'] + $w['tips'];
    }
    respond([
        'today' => $today + ['total' => $today['fees'] + $today['tips']],
        'week' => $weekList,
        'week_total' => $weekTotal,
        'cash_in_hand' => fetch_riders($riderId)[0]['cash_in_hand'],
        'payouts' => rider_payouts($riderId),
    ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------------------

/** [method, path pattern, allowed roles (empty = public), handler]. {code} and {id} become $params. */
function routes(): array
{
    return [
        ['GET', '/health', [], 'h_health'],
        ['POST', '/auth/login', [], 'h_login'],
        ['GET', '/catalog', [], 'h_catalog'],

        ['POST', '/orders', ['customer'], 'h_place_order'],
        ['GET', '/orders', ['customer'], 'h_my_orders'],
        ['GET', '/orders/{code}', ['customer'], 'h_my_order'],
        ['POST', '/payments/ipn', [], 'h_payment_ipn'],
        ['POST', '/payments/{code}/init', ['customer'], 'h_payment_init'],

        ['GET', '/admin/summary', ['admin'], 'h_admin_summary'],
        ['GET', '/admin/orders', ['admin'], 'h_admin_orders'],
        ['POST', '/admin/orders/{code}/assign', ['admin'], 'h_admin_assign'],
        ['POST', '/admin/orders/{code}/cancel', ['admin'], 'h_admin_cancel'],
        ['GET', '/admin/products', ['admin'], 'h_admin_products'],
        ['POST', '/admin/products', ['admin'], 'h_admin_product_create'],
        ['PUT', '/admin/products/{id}', ['admin'], 'h_admin_product_update'],
        ['DELETE', '/admin/products/{id}', ['admin'], 'h_admin_product_delete'],
        ['GET', '/admin/riders', ['admin'], 'h_admin_riders'],
        ['POST', '/admin/riders/{id}/settle', ['admin'], 'h_admin_settle'],

        ['GET', '/rider/deliveries', ['rider'], 'h_rider_deliveries'],
        ['POST', '/rider/deliveries/{code}/status', ['rider'], 'h_rider_status'],
        ['POST', '/rider/availability', ['rider'], 'h_rider_availability'],
        ['GET', '/rider/earnings', ['rider'], 'h_rider_earnings'],
    ];
}

/** Request path below index.php, from PATH_INFO or (fallback) REQUEST_URI. */
function request_path(): string
{
    $path = $_SERVER['PATH_INFO'] ?? null;
    if ($path === null) {
        $uri = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
        $path = preg_replace('#^.*?/index\.php#', '', $uri);
        $path = preg_replace('#^/api(?=/|$)#', '', $path);
    }
    return '/' . trim($path, '/');
}

function dispatch(): never
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $path = request_path();
    $pathMatched = false;
    foreach (routes() as [$verb, $pattern, $roles, $handler]) {
        $regex = '#^' . preg_replace(['/\{code\}/', '/\{id\}/'], ['(?P<code>[A-Za-z0-9-]+)', '(?P<id>\d+)'], $pattern) . '$#';
        if (!preg_match($regex, $path, $m)) {
            continue;
        }
        $pathMatched = true;
        if ($verb !== $method) {
            continue;
        }
        $params = array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY);
        $handler($roles === [] ? null : authenticate($roles), $params);
    }
    throw new HttpError($pathMatched ? 405 : 404, $pathMatched ? 'Method not allowed' : 'Not found');
}

// ---------------------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------------------

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

try {
    dispatch();
} catch (HttpError $e) {
    respond(['error' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    error_log('Notun Haat API: ' . $e);
    respond(['error' => 'Something went wrong on our side'], 500);
}
