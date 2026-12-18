<?php
declare(strict_types=1);

/**
 * Payment gateways.
 *
 * Every gateway implements PaymentGateway:
 *   init(order)   starts a payment and returns the gateway session id plus the URL the customer is sent to.
 *   verify(payload) re-checks a gateway callback (IPN) with the gateway server. It receives the callback data plus
 *                 `session` and `expected_amount` (taka) from our database and may add `txn` (the transaction id).
 *
 * SandboxGateway works without any credentials. SslCommerzGateway, BkashGateway and NagadGateway contain the real
 * request flows; they NEED MERCHANT CREDENTIALS (api/config.php) and are UNTESTED AGAINST LIVE GATEWAYS.
 */
interface PaymentGateway
{
    /**
     * @param array $order code, total, customer{name,phone}, address{line,area}, callback_url
     * @return array{session: string, redirect_url: string}
     */
    public function init(array $order): array;

    /** @param array $payload callback data; `txn` is added on success */
    public function verify(array &$payload): bool;
}

/** Returns the gateway for a payment method: the real one when credentials are configured, else the sandbox. */
function make_gateway(string $name): PaymentGateway
{
    $cfg = config()['gateways'][$name] ?? [];
    $required = [
        'sslcommerz' => ['store_id', 'store_passwd'],
        'bkash' => ['app_key', 'app_secret', 'username', 'password'],
        'nagad' => ['merchant_id', 'merchant_private_key', 'pg_public_key'],
    ][$name] ?? [];
    $configured = $required !== [] && count(array_filter($required, fn($k) => ($cfg[$k] ?? '') !== '')) === count($required);
    if (!$configured) {
        return new SandboxGateway($name);
    }
    return match ($name) {
        'sslcommerz' => new SslCommerzGateway($cfg),
        'bkash' => new BkashGateway($cfg),
        'nagad' => new NagadGateway($cfg),
    };
}

/** Minimal curl wrapper for the gateway calls. Returns the decoded JSON body; throws HttpError(502) on failure. */
function gateway_http(string $method, string $url, array $headers = [], array|string|null $body = null): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_HTTPHEADER => $headers,
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, is_array($body) ? http_build_query($body) : $body);
    }
    $raw = curl_exec($ch);
    $error = curl_error($ch);
    curl_close($ch);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($data)) {
        throw new HttpError(502, 'Payment gateway unreachable' . ($error !== '' ? ': ' . $error : ''));
    }
    return $data;
}

/** JSON variant of gateway_http(). */
function gateway_json(string $method, string $url, array $headers, array $body): array
{
    return gateway_http($method, $url, array_merge(['Content-Type: application/json', 'Accept: application/json'], $headers), json_encode($body));
}

/**
 * Built-in sandbox: no external calls. init() hands out a random session; the "gateway page" (front end) then
 * confirms it by calling POST /payments/ipn with status VALID or FAILED.
 */
final class SandboxGateway implements PaymentGateway
{
    public function __construct(private string $gateway)
    {
    }

    public function init(array $order): array
    {
        $session = bin2hex(random_bytes(16));
        return ['session' => $session, 'redirect_url' => 'pay-sandbox.html?gateway=' . $this->gateway . '&session=' . $session];
    }

    public function verify(array &$payload): bool
    {
        if (($payload['status'] ?? '') !== 'VALID') {
            return false;
        }
        $payload['txn'] = fake_txn($this->gateway);
        return true;
    }
}

/**
 * SSLCommerz hosted checkout (card). Needs merchant credentials; untested against the live gateway.
 * Docs: https://developer.sslcommerz.com/doc/v4/
 */
final class SslCommerzGateway implements PaymentGateway
{
    public function __construct(private array $cfg)
    {
    }

    private function host(): string
    {
        return !empty($this->cfg['sandbox']) ? 'https://sandbox.sslcommerz.com' : 'https://securepay.sslcommerz.com';
    }

    public function init(array $order): array
    {
        $tranId = $order['code'] . '-' . bin2hex(random_bytes(4)); // our session id, returned by SSLCommerz as tran_id
        $res = gateway_http('POST', $this->host() . '/gwprocess/v4/api.php', [], [
            'store_id' => $this->cfg['store_id'],
            'store_passwd' => $this->cfg['store_passwd'],
            'total_amount' => $order['total'],
            'currency' => 'BDT',
            'tran_id' => $tranId,
            'success_url' => $order['callback_url'],
            'fail_url' => $order['callback_url'],
            'cancel_url' => $order['callback_url'],
            'ipn_url' => $order['callback_url'],
            'cus_name' => $order['customer']['name'],
            'cus_email' => 'customer@example.com', // SSLCommerz requires an email; the app does not collect one
            'cus_phone' => $order['customer']['phone'],
            'cus_add1' => $order['address']['line'],
            'cus_city' => $order['address']['area'],
            'cus_country' => 'Bangladesh',
            'shipping_method' => 'NO',
            'product_name' => 'Grocery order ' . $order['code'],
            'product_category' => 'Grocery',
            'product_profile' => 'general',
        ]);
        if (($res['status'] ?? '') !== 'SUCCESS' || empty($res['GatewayPageURL'])) {
            throw new HttpError(502, 'SSLCommerz refused the payment: ' . ($res['failedreason'] ?? 'unknown reason'));
        }
        return ['session' => $tranId, 'redirect_url' => $res['GatewayPageURL']];
    }

    public function verify(array &$payload): bool
    {
        if (empty($payload['val_id'])) {
            return false;
        }
        $query = http_build_query([
            'val_id' => $payload['val_id'], 'store_id' => $this->cfg['store_id'],
            'store_passwd' => $this->cfg['store_passwd'], 'format' => 'json',
        ]);
        $res = gateway_http('GET', $this->host() . '/validator/api/validationserverAPI.php?' . $query);
        $ok = in_array($res['status'] ?? '', ['VALID', 'VALIDATED'], true)
            && ($res['tran_id'] ?? '') === $payload['session']
            && (int) round((float) ($res['amount'] ?? 0)) === $payload['expected_amount'];
        if ($ok) {
            $payload['txn'] = (string) ($res['bank_tran_id'] ?? $payload['val_id']);
        }
        return $ok;
    }
}

/**
 * bKash tokenised checkout: grant token, create payment, (customer approves in bKash), execute payment.
 * Needs merchant credentials; untested against the live gateway.
 * Docs: https://developer.bka.sh/docs/tokenized-checkout-process-overview
 */
final class BkashGateway implements PaymentGateway
{
    public function __construct(private array $cfg)
    {
    }

    private function base(): string
    {
        $host = !empty($this->cfg['sandbox']) ? 'tokenized.sandbox.bka.sh' : 'tokenized.pay.bka.sh';
        return "https://$host/v1.2.0-beta/tokenized/checkout";
    }

    /** Step 1: grant token. */
    private function token(): string
    {
        $res = gateway_json('POST', $this->base() . '/token/grant', [
            'username: ' . $this->cfg['username'], 'password: ' . $this->cfg['password'],
        ], ['app_key' => $this->cfg['app_key'], 'app_secret' => $this->cfg['app_secret']]);
        if (empty($res['id_token'])) {
            throw new HttpError(502, 'bKash token grant failed');
        }
        return $res['id_token'];
    }

    private function authHeaders(string $token): array
    {
        return ['Authorization: ' . $token, 'X-APP-Key: ' . $this->cfg['app_key']];
    }

    /** Step 2: create payment; the customer is sent to bkashURL and bKash then calls callbackURL. */
    public function init(array $order): array
    {
        $res = gateway_json('POST', $this->base() . '/create', $this->authHeaders($this->token()), [
            'mode' => '0011',
            'payerReference' => $order['customer']['phone'],
            'callbackURL' => $order['callback_url'],
            'amount' => (string) $order['total'],
            'currency' => 'BDT',
            'intent' => 'sale',
            'merchantInvoiceNumber' => $order['code'],
        ]);
        if (empty($res['paymentID']) || empty($res['bkashURL'])) {
            throw new HttpError(502, 'bKash refused the payment: ' . ($res['statusMessage'] ?? 'unknown reason'));
        }
        return ['session' => $res['paymentID'], 'redirect_url' => $res['bkashURL']];
    }

    /** Step 3: execute payment after the callback (status=success) and check the result. */
    public function verify(array &$payload): bool
    {
        if (strtolower((string) ($payload['bkash_status'] ?? $payload['status'] ?? '')) === 'failure') {
            return false;
        }
        $res = gateway_json('POST', $this->base() . '/execute', $this->authHeaders($this->token()), ['paymentID' => $payload['session']]);
        $ok = ($res['transactionStatus'] ?? '') === 'Completed'
            && (int) round((float) ($res['amount'] ?? 0)) === $payload['expected_amount'];
        if ($ok) {
            $payload['txn'] = (string) $res['trxID'];
        }
        return $ok;
    }
}

/**
 * Nagad checkout: initialize, then complete (both calls are RSA-encrypted and signed), then verify by payment ref.
 * Needs merchant credentials; untested against the live gateway.
 * Docs: Nagad "Payment Gateway Integration Guideline" supplied with the merchant account.
 */
final class NagadGateway implements PaymentGateway
{
    public function __construct(private array $cfg)
    {
    }

    private function base(): string
    {
        return !empty($this->cfg['sandbox'])
            ? 'http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0'
            : 'https://api.mynagad.com';
    }

    private function pem(string $key, string $type): string
    {
        return "-----BEGIN $type-----\n" . chunk_split(preg_replace('/-----[^-]+-----|\s+/', '', $key), 64, "\n") . "-----END $type-----\n";
    }

    /** Encrypts with the Nagad PG public key. */
    private function encrypt(array $data): string
    {
        openssl_public_encrypt(json_encode($data), $out, $this->pem($this->cfg['pg_public_key'], 'PUBLIC KEY'));
        return base64_encode($out);
    }

    private function decrypt(string $data): array
    {
        openssl_private_decrypt(base64_decode($data), $out, $this->pem($this->cfg['merchant_private_key'], 'PRIVATE KEY'));
        return json_decode((string) $out, true) ?: [];
    }

    /** Signs the plain data with the merchant private key (SHA-256 RSA). */
    private function sign(array $data): string
    {
        openssl_sign(json_encode($data), $sig, $this->pem($this->cfg['merchant_private_key'], 'PRIVATE KEY'), OPENSSL_ALGO_SHA256);
        return base64_encode($sig);
    }

    private function headers(): array
    {
        return ['X-KM-Api-Version: v-0.2.0', 'X-KM-IP-V4: ' . ($_SERVER['REMOTE_ADDR'] ?? '127.0.0.1'), 'X-KM-Client-Type: PC_WEB'];
    }

    public function init(array $order): array
    {
        $merchant = $this->cfg['merchant_id'];
        $orderId = $order['code'] . bin2hex(random_bytes(3)); // Nagad order ids must be unique per attempt
        $now = gmdate('YmdHis', time() + 6 * 3600);           // Nagad expects Bangladesh time (UTC+6)

        // Step 1: initialize
        $plain = ['merchantId' => $merchant, 'datetime' => $now, 'orderId' => $orderId, 'challenge' => bin2hex(random_bytes(20))];
        $init = gateway_json('POST', "{$this->base()}/api/dfs/check-out/initialize/$merchant/$orderId", $this->headers(), [
            'dateTime' => $now, 'sensitiveData' => $this->encrypt($plain), 'signature' => $this->sign($plain),
        ]);
        if (empty($init['sensitiveData'])) {
            throw new HttpError(502, 'Nagad initialize failed: ' . ($init['message'] ?? 'unknown reason'));
        }
        $reply = $this->decrypt($init['sensitiveData']);
        if (empty($reply['paymentReferenceId']) || empty($reply['challenge'])) {
            throw new HttpError(502, 'Nagad initialize returned no payment reference');
        }

        // Step 2: complete; Nagad answers with the URL the customer must visit
        $sensitive = [
            'merchantId' => $merchant, 'orderId' => $orderId, 'currencyCode' => '050',
            'amount' => (string) $order['total'], 'challenge' => $reply['challenge'],
        ];
        $complete = gateway_json('POST', "{$this->base()}/api/dfs/check-out/complete/{$reply['paymentReferenceId']}", $this->headers(), [
            'sensitiveData' => $this->encrypt($sensitive),
            'signature' => $this->sign($sensitive),
            'merchantCallbackURL' => $order['callback_url'],
            'additionalMerchantInfo' => ['order' => $order['code']],
        ]);
        if (empty($complete['callBackUrl'])) {
            throw new HttpError(502, 'Nagad complete failed: ' . ($complete['message'] ?? 'unknown reason'));
        }
        return ['session' => $reply['paymentReferenceId'], 'redirect_url' => $complete['callBackUrl']];
    }

    /** Asks Nagad for the payment status by reference id (the callback itself is never trusted). */
    public function verify(array &$payload): bool
    {
        $res = gateway_http('GET', "{$this->base()}/api/dfs/verify/payment/{$payload['session']}", $this->headers());
        $ok = ($res['status'] ?? '') === 'Success'
            && (int) round((float) ($res['amount'] ?? 0)) === $payload['expected_amount'];
        if ($ok) {
            $payload['txn'] = (string) ($res['issuerPaymentRefNo'] ?? $payload['session']);
        }
        return $ok;
    }
}
