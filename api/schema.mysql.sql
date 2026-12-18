-- Notun Haat schema for MySQL 8 (InnoDB, utf8mb4). Same tables as schema.sql.
-- Timestamps are ISO-8601 UTC strings (YYYY-MM-DDTHH:MM:SSZ) so they compare as text on every engine.

CREATE TABLE settings (
  name  VARCHAR(40)  NOT NULL,
  value VARCHAR(255) NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE categories (
  id         VARCHAR(40)  NOT NULL,
  name       VARCHAR(120) NOT NULL,
  sort_order INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE products (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  sku        VARCHAR(40)  NOT NULL,
  slug       VARCHAR(160) NOT NULL,
  name       VARCHAR(120) NOT NULL,
  bn         VARCHAR(160) NOT NULL DEFAULT '',
  cat        VARCHAR(40)  NOT NULL,
  unit       VARCHAR(40)  NOT NULL,
  price      INT          NOT NULL,
  stock      INT          NOT NULL DEFAULT 0,
  tag        VARCHAR(60)  NOT NULL DEFAULT '',
  img        VARCHAR(255) NOT NULL DEFAULT '',
  fit        VARCHAR(20)  NOT NULL DEFAULT 'cover',
  active     TINYINT      NOT NULL DEFAULT 1,
  created_at VARCHAR(20)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_products_sku (sku),
  UNIQUE KEY uq_products_slug (slug),
  KEY idx_products_cat (cat, active),
  CONSTRAINT fk_products_cat FOREIGN KEY (cat) REFERENCES categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  role         ENUM('customer', 'admin', 'rider') NOT NULL,
  name         VARCHAR(120) NOT NULL,
  phone        VARCHAR(20)  NOT NULL,
  pin_hash     VARCHAR(255) NOT NULL,
  address_line VARCHAR(255) NOT NULL DEFAULT '',
  address_area VARCHAR(120) NOT NULL DEFAULT '',
  address_note VARCHAR(255) NOT NULL DEFAULT '',
  vehicle      VARCHAR(40)  NOT NULL DEFAULT '',
  zone         VARCHAR(120) NOT NULL DEFAULT '',
  availability VARCHAR(10)  NOT NULL DEFAULT 'available',
  active       TINYINT      NOT NULL DEFAULT 1,
  created_at   VARCHAR(20)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
  token      VARCHAR(64)  NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  created_at VARCHAR(20)  NOT NULL,
  expires_at VARCHAR(20)  NOT NULL,
  PRIMARY KEY (token),
  KEY idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE orders (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code          VARCHAR(20)  NOT NULL,
  customer_id   INT UNSIGNED NOT NULL,
  rider_id      INT UNSIGNED NULL,
  status        VARCHAR(12)  NOT NULL DEFAULT 'placed',
  method        VARCHAR(8)   NOT NULL,
  slot          VARCHAR(60)  NOT NULL,
  address_line  VARCHAR(255) NOT NULL,
  address_area  VARCHAR(120) NOT NULL,
  address_note  VARCHAR(255) NOT NULL DEFAULT '',
  subtotal      INT          NOT NULL,
  delivery_fee  INT          NOT NULL,
  total         INT          NOT NULL,
  tip           INT          NOT NULL DEFAULT 0,
  rider_fee     INT          NOT NULL DEFAULT 0,
  otp           VARCHAR(4)   NOT NULL,
  cod_collected INT          NULL,
  cash_counted  TINYINT      NOT NULL DEFAULT 0 COMMENT '1 when the COD cash counts towards the rider cash_in_hand',
  created_at    VARCHAR(20)  NOT NULL,
  delivered_at  VARCHAR(20)  NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_code (code),
  KEY idx_orders_customer (customer_id, created_at),
  KEY idx_orders_rider (rider_id, status),
  KEY idx_orders_status (status, created_at),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES users (id),
  CONSTRAINT fk_orders_rider FOREIGN KEY (rider_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_items (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id   INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL COMMENT 'snapshot: no foreign key so products can be deleted',
  name       VARCHAR(120) NOT NULL,
  unit       VARCHAR(40)  NOT NULL,
  price      INT          NOT NULL,
  qty        INT          NOT NULL,
  img        VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_events (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id   INT UNSIGNED NOT NULL,
  status     VARCHAR(12)  NOT NULL,
  created_at VARCHAR(20)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_order_events_order (order_id),
  CONSTRAINT fk_order_events_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payments (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id   INT UNSIGNED NOT NULL,
  gateway    VARCHAR(12)  NOT NULL COMMENT 'sslcommerz | bkash | nagad | cod',
  status     VARCHAR(12)  NOT NULL COMMENT 'pending | paid | failed | refunded | cod_due | cod_collected | cancelled',
  session    VARCHAR(120) NULL,
  txn        VARCHAR(60)  NULL,
  amount     INT          NOT NULL,
  created_at VARCHAR(20)  NOT NULL,
  updated_at VARCHAR(20)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payments_order (order_id),
  UNIQUE KEY uq_payments_session (session),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payouts (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  ref          VARCHAR(20)  NOT NULL,
  rider_id     INT UNSIGNED NOT NULL,
  amount       INT          NOT NULL,
  cash_applied TINYINT      NOT NULL DEFAULT 1 COMMENT '1 = reduces cash_in_hand; 0 = historical record',
  paid_at      VARCHAR(20)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payouts_ref (ref),
  KEY idx_payouts_rider (rider_id, paid_at),
  CONSTRAINT fk_payouts_rider FOREIGN KEY (rider_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
