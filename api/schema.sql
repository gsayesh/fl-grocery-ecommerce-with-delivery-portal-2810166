-- Notun Haat schema (SQLite flavour; see schema.mysql.sql for MySQL 8).
-- Timestamps are ISO-8601 UTC strings (YYYY-MM-DDTHH:MM:SSZ) so they sort and compare as text on every engine.
-- Statements are separated by semicolons at the end of a line; db.php runs them one by one.

CREATE TABLE settings (
  name  VARCHAR(40)  NOT NULL PRIMARY KEY,
  value VARCHAR(255) NOT NULL
);

CREATE TABLE categories (
  id         VARCHAR(40)  NOT NULL PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  sort_order INTEGER      NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        VARCHAR(40)  NOT NULL UNIQUE,
  slug       VARCHAR(160) NOT NULL UNIQUE,
  name       VARCHAR(120) NOT NULL,
  bn         VARCHAR(160) NOT NULL DEFAULT '',
  cat        VARCHAR(40)  NOT NULL REFERENCES categories(id),
  unit       VARCHAR(40)  NOT NULL,
  price      INTEGER      NOT NULL,
  stock      INTEGER      NOT NULL DEFAULT 0,
  tag        VARCHAR(60)  NOT NULL DEFAULT '',
  img        VARCHAR(255) NOT NULL DEFAULT '',
  fit        VARCHAR(20)  NOT NULL DEFAULT 'cover',
  active     INTEGER      NOT NULL DEFAULT 1,
  created_at VARCHAR(20)  NOT NULL
);
CREATE INDEX idx_products_cat ON products (cat, active);

CREATE TABLE users (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  role         VARCHAR(10)  NOT NULL CHECK (role IN ('customer', 'admin', 'rider')),
  name         VARCHAR(120) NOT NULL,
  phone        VARCHAR(20)  NOT NULL UNIQUE,
  pin_hash     VARCHAR(255) NOT NULL,
  address_line VARCHAR(255) NOT NULL DEFAULT '',
  address_area VARCHAR(120) NOT NULL DEFAULT '',
  address_note VARCHAR(255) NOT NULL DEFAULT '',
  vehicle      VARCHAR(40)  NOT NULL DEFAULT '',
  zone         VARCHAR(120) NOT NULL DEFAULT '',
  availability VARCHAR(10)  NOT NULL DEFAULT 'available',
  active       INTEGER      NOT NULL DEFAULT 1,
  created_at   VARCHAR(20)  NOT NULL
);

CREATE TABLE sessions (
  token      VARCHAR(64) NOT NULL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at VARCHAR(20) NOT NULL,
  expires_at VARCHAR(20) NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user_id);

CREATE TABLE orders (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         VARCHAR(20)  NOT NULL UNIQUE,
  customer_id  INTEGER      NOT NULL REFERENCES users(id),
  rider_id     INTEGER      NULL REFERENCES users(id),
  status       VARCHAR(12)  NOT NULL DEFAULT 'placed',
  method       VARCHAR(8)   NOT NULL,
  slot         VARCHAR(60)  NOT NULL,
  address_line VARCHAR(255) NOT NULL,
  address_area VARCHAR(120) NOT NULL,
  address_note VARCHAR(255) NOT NULL DEFAULT '',
  subtotal     INTEGER      NOT NULL,
  delivery_fee INTEGER      NOT NULL,
  total        INTEGER      NOT NULL,
  tip          INTEGER      NOT NULL DEFAULT 0,
  rider_fee    INTEGER      NOT NULL DEFAULT 0,
  otp          VARCHAR(4)   NOT NULL,
  cod_collected INTEGER     NULL,
  cash_counted INTEGER      NOT NULL DEFAULT 0, -- 1 when the COD cash counts towards the rider's cash_in_hand
  created_at   VARCHAR(20)  NOT NULL,
  delivered_at VARCHAR(20)  NULL
);
CREATE INDEX idx_orders_customer ON orders (customer_id, created_at);
CREATE INDEX idx_orders_rider ON orders (rider_id, status);
CREATE INDEX idx_orders_status ON orders (status, created_at);

CREATE TABLE order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER      NOT NULL, -- snapshot: no foreign key so products can be deleted
  name       VARCHAR(120) NOT NULL,
  unit       VARCHAR(40)  NOT NULL,
  price      INTEGER      NOT NULL,
  qty        INTEGER      NOT NULL,
  img        VARCHAR(255) NOT NULL DEFAULT ''
);
CREATE INDEX idx_order_items_order ON order_items (order_id);

CREATE TABLE order_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER     NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     VARCHAR(12) NOT NULL,
  created_at VARCHAR(20) NOT NULL
);
CREATE INDEX idx_order_events_order ON order_events (order_id);

CREATE TABLE payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER     NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  gateway    VARCHAR(12) NOT NULL, -- sslcommerz | bkash | nagad | cod
  status     VARCHAR(12) NOT NULL, -- pending | paid | failed | refunded | cod_due | cod_collected | cancelled
  session    VARCHAR(120) NULL UNIQUE,
  txn        VARCHAR(60) NULL,
  amount     INTEGER     NOT NULL,
  created_at VARCHAR(20) NOT NULL,
  updated_at VARCHAR(20) NOT NULL
);

CREATE TABLE payouts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          VARCHAR(20) NOT NULL UNIQUE,
  rider_id     INTEGER     NOT NULL REFERENCES users(id),
  amount       INTEGER     NOT NULL,
  cash_applied INTEGER     NOT NULL DEFAULT 1, -- 1 = reduces cash_in_hand; 0 = historical record
  paid_at      VARCHAR(20) NOT NULL
);
CREATE INDEX idx_payouts_rider ON payouts (rider_id, paid_at);
