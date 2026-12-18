<?php
/**
 * Notun Haat API configuration. Copy to config.php and fill in what you need.
 * Leave a gateway's credentials empty to use the built-in sandbox gateway for that payment method.
 */
return [
    'db' => [
        'driver' => 'sqlite',                          // 'sqlite' (default) or 'mysql'
        'sqlite_path' => __DIR__ . '/storage/notunhaat.sqlite',
        'mysql' => [
            'host' => '127.0.0.1',
            'port' => 3306,
            'name' => 'notunhaat',
            'user' => '',
            'pass' => '',
        ],
    ],
    'gateways' => [
        // Card payments (SSLCommerz hosted page)
        'sslcommerz' => ['store_id' => '', 'store_passwd' => '', 'sandbox' => true],
        // bKash tokenised checkout
        'bkash' => ['app_key' => '', 'app_secret' => '', 'username' => '', 'password' => '', 'sandbox' => true],
        // Nagad: PEM strings (merchant private key, Nagad PG public key)
        'nagad' => ['merchant_id' => '', 'merchant_private_key' => '', 'pg_public_key' => '', 'sandbox' => true],
    ],
];
