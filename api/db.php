<?php
declare(strict_types=1);

/**
 * Database access: PDO connection, automatic schema creation and first-run seeding.
 * Driver and credentials come from config.php (SQLite by default, MySQL optional).
 */

/** Loads config.php once. NH_SQLITE_PATH (environment) overrides the SQLite file, used by the smoke test. */
function config(): array
{
    static $config = null;
    if ($config === null) {
        $config = require __DIR__ . '/config.php';
        $override = getenv('NH_SQLITE_PATH');
        if ($override !== false && $override !== '') {
            $config['db']['sqlite_path'] = $override;
        }
    }
    return $config;
}

/** Current Unix time. NH_CLOCK_OFFSET (seconds) shifts the clock for demos and tests; leave it unset in production. */
function now_ts(): int
{
    return time() + (int) (getenv('NH_CLOCK_OFFSET') ?: 0);
}

/** ISO-8601 UTC timestamp, e.g. 2026-12-17T10:02:11Z. */
function iso(?int $ts = null): string
{
    return gmdate('Y-m-d\TH:i:s\Z', $ts ?? now_ts());
}

/** Shared PDO connection; creates and seeds the database on first use. */
function db(): PDO
{
    static $pdo = null;
    if ($pdo !== null) {
        return $pdo;
    }
    $cfg = config()['db'];
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ];
    if ($cfg['driver'] === 'mysql') {
        $m = $cfg['mysql'];
        $dsn = "mysql:host={$m['host']};port={$m['port']};dbname={$m['name']};charset=utf8mb4";
        $pdo = new PDO($dsn, $m['user'], $m['pass'], $options);
    } else {
        $dir = dirname($cfg['sqlite_path']);
        if (!is_dir($dir)) {
            mkdir($dir, 0775, true);
        }
        $pdo = new PDO('sqlite:' . $cfg['sqlite_path'], null, null, $options);
        $pdo->exec('PRAGMA foreign_keys = ON');
        $pdo->exec('PRAGMA journal_mode = WAL');
        $pdo->exec('PRAGMA busy_timeout = 5000');
    }
    ensure_database($pdo, $cfg['driver']);
    return $pdo;
}

/** Creates the schema when missing and seeds an empty database. */
function ensure_database(PDO $pdo, string $driver): void
{
    try {
        $pdo->query('SELECT 1 FROM settings LIMIT 1');
    } catch (PDOException $e) {
        $file = __DIR__ . '/' . ($driver === 'mysql' ? 'schema.mysql.sql' : 'schema.sql');
        // Drop "-- comment" lines, then run each statement (they all end with ";" at the end of a line).
        $sql = preg_replace('/--[^\n]*/', '', (string) file_get_contents($file));
        foreach (preg_split('/;\s*\n/', (string) $sql) as $statement) {
            if (trim($statement) !== '') {
                $pdo->exec($statement);
            }
        }
    }
    if ((int) $pdo->query('SELECT COUNT(*) FROM settings')->fetchColumn() === 0) {
        seed_database($pdo, dirname(__DIR__) . '/data/seed.json');
    }
}

/** Fake but plausible gateway transaction id for seeded / sandbox payments. */
function fake_txn(string $gateway): string
{
    $prefix = ['bkash' => 'BK', 'nagad' => 'NG', 'sslcommerz' => 'SSL'][$gateway] ?? 'TX';
    return $prefix . strtoupper(substr(bin2hex(random_bytes(6)), 0, 10));
}

/** Gateway used for a payment method (cash on delivery has none). */
function gateway_for_method(string $method): string
{
    return ['card' => 'sslcommerz', 'bkash' => 'bkash', 'nagad' => 'nagad'][$method] ?? 'cod';
}

/** Delivery fee rule shared by seeding and order placement. */
function delivery_fee_for(int $subtotal, array $settings): int
{
    return $subtotal >= (int) $settings['free_delivery_over'] ? 0 : (int) $settings['delivery_fee'];
}

/** Loads data/seed.json, converting mins_ago / days_ago to real timestamps relative to now. */
function seed_database(PDO $pdo, string $file): void
{
    $seed = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
    $now = now_ts();
    $pdo->beginTransaction();

    $stmt = $pdo->prepare('INSERT INTO settings (name, value) VALUES (?, ?)');
    foreach ($seed['settings'] as $name => $value) {
        $stmt->execute([$name, (string) $value]);
    }

    $stmt = $pdo->prepare('INSERT INTO categories (id, name, sort_order) VALUES (?, ?, ?)');
    foreach ($seed['categories'] as $i => $c) {
        $stmt->execute([$c['id'], $c['name'], $i]);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO products (id, sku, slug, name, bn, cat, unit, price, stock, tag, img, fit, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    foreach ($seed['products'] as $p) {
        $stmt->execute([
            $p['id'], $p['sku'], $p['slug'], $p['name'], $p['bn'] ?? '', $p['cat'], $p['unit'], $p['price'],
            $p['stock'], $p['tag'] ?? '', $p['img'] ?? '', $p['fit'] ?? 'cover', $p['active'] ?? 1, iso($now),
        ]);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO users (id, role, name, phone, pin_hash, address_line, address_area, address_note,
                            vehicle, zone, availability, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    $hashes = []; // hash each distinct PIN once; seeding stays fast
    $addresses = [];
    foreach ($seed['users'] as $u) {
        $hashes[$u['pin']] ??= password_hash($u['pin'], PASSWORD_DEFAULT);
        $a = $u['address'] ?? ['line' => '', 'area' => '', 'note' => ''];
        $addresses[$u['id']] = $a;
        $stmt->execute([
            $u['id'], $u['role'], $u['name'], $u['phone'], $hashes[$u['pin']], $a['line'], $a['area'], $a['note'],
            $u['vehicle'] ?? '', $u['zone'] ?? '', $u['availability'] ?? 'available', iso($now),
        ]);
    }

    foreach ($seed['orders'] as $o) {
        seed_order($pdo, $o, $addresses[$o['customer_id']], $seed['settings'], $now);
    }

    // Seeded payouts are historical settlements: recorded, but they do not move the live cash_in_hand.
    $stmt = $pdo->prepare('INSERT INTO payouts (ref, rider_id, amount, cash_applied, paid_at) VALUES (?, ?, ?, 0, ?)');
    foreach ($seed['payouts'] as $p) {
        $stmt->execute([$p['ref'], $p['rider_id'], $p['amount'], iso($now - $p['days_ago'] * 86400)]);
    }

    $pdo->commit();
}

/** Inserts one seeded order with items, a timeline up to its status, and its payment. */
function seed_order(PDO $pdo, array $o, array $address, array $settings, int $now): void
{
    $created = $now - $o['mins_ago'] * 60;
    $subtotal = 0;
    foreach ($o['items'] as $item) {
        $subtotal += $item['price'] * $item['qty'];
    }
    $fee = delivery_fee_for($subtotal, $settings);
    $total = $subtotal + $fee;
    $status = $o['status'];
    $isCod = $o['method'] === 'cod';

    // Timeline: minutes after "placed" at which each step happened (kept in the past).
    $chain = ['placed' => 0, 'assigned' => 3, 'accepted' => 6, 'picked_up' => 12, 'on_the_way' => 16, 'delivered' => 35];
    $events = [];
    if ($status === 'cancelled') {
        $events = ['placed' => 0, 'cancelled' => 10];
    } else {
        foreach ($chain as $step => $mins) {
            $events[$step] = $mins;
            if ($step === $status) {
                break;
            }
        }
    }
    $deliveredAt = $status === 'delivered' ? iso(min($created + $events['delivered'] * 60, $now - 60)) : null;

    $pdo->prepare(
        'INSERT INTO orders (code, customer_id, rider_id, status, method, slot, address_line, address_area, address_note,
                             subtotal, delivery_fee, total, tip, rider_fee, otp, cod_collected, cash_counted,
                             created_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )->execute([
        $o['code'], $o['customer_id'], $o['rider_id'], $status, $o['method'], $o['slot'],
        $address['line'], $address['area'], $address['note'], $subtotal, $fee, $total, $o['tip'] ?? 0,
        (int) $settings['rider_fee'], str_pad((string) random_int(0, 9999), 4, '0', STR_PAD_LEFT),
        $isCod && $status === 'delivered' ? $total : null,
        // Only COD cash collected within the last day is still "in the rider's hand"; older cash is covered by payouts.
        $isCod && $status === 'delivered' && $o['mins_ago'] <= 1440 ? 1 : 0,
        iso($created), $deliveredAt,
    ]);
    $orderId = (int) $pdo->lastInsertId();

    $stmt = $pdo->prepare(
        'INSERT INTO order_items (order_id, product_id, name, unit, price, qty, img) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    foreach ($o['items'] as $item) {
        $stmt->execute([$orderId, $item['product_id'], $item['name'], $item['unit'], $item['price'], $item['qty'], $item['img'] ?? '']);
    }

    $stmt = $pdo->prepare('INSERT INTO order_events (order_id, status, created_at) VALUES (?, ?, ?)');
    foreach ($events as $step => $mins) {
        $stmt->execute([$orderId, $step, iso(min($created + $mins * 60, $now - 30))]);
    }

    if ($isCod) {
        $payment = ['delivered' => 'cod_collected', 'cancelled' => 'cancelled'][$status] ?? 'cod_due';
    } else {
        $payment = $status === 'cancelled' ? 'refunded' : 'paid';
    }
    $gateway = gateway_for_method($o['method']);
    $pdo->prepare(
        'INSERT INTO payments (order_id, gateway, status, session, txn, amount, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?)'
    )->execute([$orderId, $gateway, $payment, $isCod ? null : fake_txn($gateway), $total, iso($created), iso($created)]);
}
