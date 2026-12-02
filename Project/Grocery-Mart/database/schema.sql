-- =====================================================================
--  Grocery Mart Management System  ·  schema.sql
--  CS2134 Database Systems  ·  MySQL 8.0
--
--  Creates the whole database from zero:
--    Part 1  Tables (47) with keys and CHECK / UNIQUE / NOT NULL rules
--    Part 2  Triggers (business rules, audit log, suspicious activity)
--    Part 3  Views (stock, prices, suppliers, cash book, reports)
--    Part 4  Stored procedures (checkout, GRN, returns, shifts, counts)
--
--  Run:  npm run db:reset      (creates the database, runs this file, then seed.sql)
--  Design: docs/database-design.md
-- =====================================================================

-- The database itself is created by scripts/db-reset.js (DB_NAME in .env),
-- so the same file builds both grocery_mart and grocery_mart_test.

-- =====================================================================
--  PART 1 · TABLES
-- =====================================================================

-- ---------- A. Users & access ----------------------------------------

CREATE TABLE roles (
  role_id INT AUTO_INCREMENT PRIMARY KEY,
  name    VARCHAR(30) NOT NULL,
  CONSTRAINT uq_roles_name UNIQUE (name)
);

CREATE TABLE permissions (
  permission_id INT AUTO_INCREMENT PRIMARY KEY,
  code          VARCHAR(60)  NOT NULL,
  description   VARCHAR(200) NOT NULL,
  CONSTRAINT uq_permissions_code UNIQUE (code)
);

CREATE TABLE role_permissions (
  role_id       INT NOT NULL,
  permission_id INT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_rp_role       FOREIGN KEY (role_id)       REFERENCES roles (role_id),
  CONSTRAINT fk_rp_permission FOREIGN KEY (permission_id) REFERENCES permissions (permission_id)
);

CREATE TABLE users (
  user_id       INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(40)  NOT NULL,
  password_hash CHAR(60)     NOT NULL,
  full_name     VARCHAR(100) NOT NULL,
  role_id       INT          NOT NULL,
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  last_login_at DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_users_username UNIQUE (username),
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles (role_id),
  CONSTRAINT chk_users_username CHECK (CHAR_LENGTH(username) >= 3),
  CONSTRAINT chk_users_bcrypt   CHECK (password_hash LIKE '$2_$%')
);

CREATE TABLE counters (
  counter_id INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(30) NOT NULL,
  is_active  BOOLEAN     NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_counters_name UNIQUE (name)
);

CREATE TABLE settings (
  setting_key   VARCHAR(60)  PRIMARY KEY,
  setting_value VARCHAR(200) NOT NULL,
  description   VARCHAR(200) NOT NULL
);

CREATE TABLE activity_log (
  log_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT          NULL,
  action     VARCHAR(40)  NOT NULL,
  entity     VARCHAR(40)  NULL,
  entity_id  BIGINT       NULL,
  details    JSON         NULL,
  ip_address VARCHAR(45)  NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_activity_user FOREIGN KEY (user_id) REFERENCES users (user_id),
  INDEX ix_activity_time (created_at),
  INDEX ix_activity_user (user_id, created_at),
  INDEX ix_activity_action (action, created_at)
);

CREATE TABLE audit_log (
  audit_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
  table_name VARCHAR(40) NOT NULL,
  record_id  BIGINT      NOT NULL,
  action     ENUM('INSERT','UPDATE','DELETE') NOT NULL,
  old_value  JSON        NULL,
  new_value  JSON        NULL,
  user_id    INT         NULL,
  changed_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (user_id),
  INDEX ix_audit_record (table_name, record_id),
  INDEX ix_audit_time (changed_at)
);

-- ---------- B. Products & pricing ------------------------------------

CREATE TABLE tax_classes (
  tax_class_id INT AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(40)  NOT NULL,
  rate         DECIMAL(5,2) NOT NULL,
  CONSTRAINT uq_tax_classes_name UNIQUE (name),
  CONSTRAINT chk_tax_rate CHECK (rate BETWEEN 0 AND 100)
);

CREATE TABLE categories (
  category_id   INT AUTO_INCREMENT PRIMARY KEY,
  parent_id     INT         NULL,             -- NULL = top-level department
  name          VARCHAR(80) NOT NULL,
  is_returnable BOOLEAN     NOT NULL DEFAULT TRUE,
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_categories_name UNIQUE (parent_id, name),
  CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES categories (category_id)
);

CREATE TABLE products (
  product_id      INT AUTO_INCREMENT PRIMARY KEY,
  code            VARCHAR(20)   NOT NULL,
  name            VARCHAR(120)  NOT NULL,
  brand           VARCHAR(60)   NULL,
  category_id     INT           NOT NULL,
  tax_class_id    INT           NOT NULL,
  base_unit       ENUM('g','ml','pc') NOT NULL,
  is_loose        BOOLEAN       NOT NULL DEFAULT FALSE,   -- TRUE = decimal quantities allowed
  reorder_level   DECIMAL(14,3) NOT NULL DEFAULT 0,
  safety_stock    DECIMAL(14,3) NOT NULL DEFAULT 0,
  target_stock    DECIMAL(14,3) NOT NULL DEFAULT 0,
  shelf_life_days INT           NULL,                     -- NULL = does not expire
  shelf_location  VARCHAR(30)   NULL,
  image_url       VARCHAR(255)  NULL,
  is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_products_code UNIQUE (code),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id)  REFERENCES categories (category_id),
  CONSTRAINT fk_products_tax      FOREIGN KEY (tax_class_id) REFERENCES tax_classes (tax_class_id),
  CONSTRAINT chk_products_levels  CHECK (reorder_level >= 0 AND safety_stock >= 0 AND target_stock >= reorder_level),
  CONSTRAINT chk_products_life    CHECK (shelf_life_days IS NULL OR shelf_life_days > 0),
  INDEX ix_products_name (name),
  INDEX ix_products_category (category_id)
);

CREATE TABLE product_units (
  product_unit_id   INT AUTO_INCREMENT PRIMARY KEY,
  product_id        INT           NOT NULL,
  unit_name         VARCHAR(30)   NOT NULL,
  conversion_factor DECIMAL(12,3) NOT NULL,   -- base units in one of this unit (1 kg = 1000 g)
  barcode           VARCHAR(32)   NULL,
  internal_code     VARCHAR(10)   NULL,       -- short code for items without a barcode
  printed_price     DECIMAL(12,2) NULL,       -- MRP printed on the pack
  is_sellable       BOOLEAN       NOT NULL DEFAULT TRUE,
  is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_units_name     UNIQUE (product_id, unit_name),
  CONSTRAINT uq_units_barcode  UNIQUE (barcode),
  CONSTRAINT uq_units_internal UNIQUE (internal_code),
  CONSTRAINT fk_units_product FOREIGN KEY (product_id) REFERENCES products (product_id),
  CONSTRAINT chk_units_factor CHECK (conversion_factor > 0),
  CONSTRAINT chk_units_code   CHECK (barcode IS NOT NULL OR internal_code IS NOT NULL),
  CONSTRAINT chk_units_mrp    CHECK (printed_price IS NULL OR printed_price > 0)
);

CREATE TABLE unit_prices (
  price_id        INT AUTO_INCREMENT PRIMARY KEY,
  product_unit_id INT           NOT NULL,
  price           DECIMAL(12,2) NOT NULL,
  start_date      DATE          NOT NULL,
  end_date        DATE          NULL,          -- NULL = still valid
  set_by          INT           NOT NULL,
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_prices_start UNIQUE (product_unit_id, start_date),
  CONSTRAINT fk_prices_unit FOREIGN KEY (product_unit_id) REFERENCES product_units (product_unit_id),
  CONSTRAINT fk_prices_user FOREIGN KEY (set_by) REFERENCES users (user_id),
  CONSTRAINT chk_prices_price  CHECK (price > 0),
  CONSTRAINT chk_prices_period CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE TABLE promotions (
  promotion_id INT AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(80)   NOT NULL,
  promo_type   ENUM('PERCENT','FIXED','BUY_X_GET_Y') NOT NULL,
  value        DECIMAL(12,2) NULL,
  buy_qty      INT           NULL,
  get_qty      INT           NULL,
  product_id   INT           NULL,
  category_id  INT           NULL,
  start_date   DATE          NOT NULL,
  end_date     DATE          NOT NULL,
  is_stackable BOOLEAN       NOT NULL DEFAULT FALSE,
  is_active    BOOLEAN       NOT NULL DEFAULT TRUE,
  CONSTRAINT fk_promo_product  FOREIGN KEY (product_id)  REFERENCES products (product_id),
  CONSTRAINT fk_promo_category FOREIGN KEY (category_id) REFERENCES categories (category_id),
  CONSTRAINT chk_promo_target  CHECK ((product_id IS NULL) <> (category_id IS NULL)),
  CONSTRAINT chk_promo_period  CHECK (end_date >= start_date),
  CONSTRAINT chk_promo_percent CHECK (promo_type <> 'PERCENT' OR (value > 0 AND value <= 100)),
  CONSTRAINT chk_promo_fixed   CHECK (promo_type <> 'FIXED' OR value > 0),
  CONSTRAINT chk_promo_bxgy    CHECK (promo_type <> 'BUY_X_GET_Y' OR (buy_qty >= 1 AND get_qty >= 1)),
  INDEX ix_promo_dates (start_date, end_date)
);

CREATE TABLE payment_methods (
  method_code VARCHAR(20) PRIMARY KEY,    -- CASH, CARD, JAZZCASH, EASYPAISA, BANK_TRANSFER, POINTS
  name        VARCHAR(40) NOT NULL,
  is_online   BOOLEAN     NOT NULL
);

-- ---------- D. Suppliers & purchasing --------------------------------

CREATE TABLE suppliers (
  supplier_id        INT AUTO_INCREMENT PRIMARY KEY,
  name               VARCHAR(100) NOT NULL,
  contact_person     VARCHAR(100) NULL,
  phone              VARCHAR(20)  NULL,
  email              VARCHAR(100) NULL,
  address            VARCHAR(200) NULL,
  payment_terms_days INT          NOT NULL,
  lead_time_days     INT          NOT NULL,
  is_active          BOOLEAN      NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_suppliers_name UNIQUE (name),
  CONSTRAINT chk_suppliers_terms CHECK (payment_terms_days >= 0),
  CONSTRAINT chk_suppliers_lead  CHECK (lead_time_days > 0)
);

CREATE TABLE supplier_products (
  supplier_id      INT           NOT NULL,
  product_id       INT           NOT NULL,
  purchase_unit_id INT           NOT NULL,
  unit_cost        DECIMAL(12,2) NOT NULL,
  min_order_qty    DECIMAL(14,3) NOT NULL DEFAULT 1,
  max_order_qty    DECIMAL(14,3) NULL,
  PRIMARY KEY (supplier_id, product_id),
  CONSTRAINT fk_sp_supplier FOREIGN KEY (supplier_id)      REFERENCES suppliers (supplier_id),
  CONSTRAINT fk_sp_product  FOREIGN KEY (product_id)       REFERENCES products (product_id),
  CONSTRAINT fk_sp_unit     FOREIGN KEY (purchase_unit_id) REFERENCES product_units (product_unit_id),
  CONSTRAINT chk_sp_cost CHECK (unit_cost > 0),
  CONSTRAINT chk_sp_qty  CHECK (min_order_qty > 0 AND (max_order_qty IS NULL OR max_order_qty >= min_order_qty)),
  INDEX ix_sp_product (product_id)
);

CREATE TABLE purchase_orders (
  po_id         INT AUTO_INCREMENT PRIMARY KEY,
  supplier_id   INT  NOT NULL,
  created_by    INT  NOT NULL,
  order_date    DATE NOT NULL,
  expected_date DATE NOT NULL,
  status        ENUM('DRAFT','SENT','PARTIAL','RECEIVED','CLOSED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_po_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id),
  CONSTRAINT fk_po_user     FOREIGN KEY (created_by)  REFERENCES users (user_id),
  CONSTRAINT chk_po_dates CHECK (expected_date >= order_date),
  INDEX ix_po_status (status),
  INDEX ix_po_supplier (supplier_id, order_date)
);

CREATE TABLE po_lines (
  po_line_id      INT AUTO_INCREMENT PRIMARY KEY,
  po_id           INT           NOT NULL,
  product_unit_id INT           NOT NULL,
  qty_ordered     DECIMAL(14,3) NOT NULL,     -- in purchase units (cartons, sacks…)
  unit_cost       DECIMAL(12,2) NOT NULL,
  CONSTRAINT uq_po_lines UNIQUE (po_id, product_unit_id),
  CONSTRAINT fk_pol_po   FOREIGN KEY (po_id)           REFERENCES purchase_orders (po_id),
  CONSTRAINT fk_pol_unit FOREIGN KEY (product_unit_id) REFERENCES product_units (product_unit_id),
  CONSTRAINT chk_pol_qty  CHECK (qty_ordered > 0),
  CONSTRAINT chk_pol_cost CHECK (unit_cost > 0)
);

CREATE TABLE grns (
  grn_id              INT AUTO_INCREMENT PRIMARY KEY,
  po_id               INT         NOT NULL,
  supplier_invoice_no VARCHAR(40) NULL,
  received_by         INT         NOT NULL,
  received_at         DATETIME    NOT NULL,
  CONSTRAINT fk_grn_po   FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id),
  CONSTRAINT fk_grn_user FOREIGN KEY (received_by) REFERENCES users (user_id),
  INDEX ix_grn_time (received_at)
);

CREATE TABLE grn_lines (
  grn_line_id      INT AUTO_INCREMENT PRIMARY KEY,
  grn_id           INT           NOT NULL,
  po_line_id       INT           NOT NULL,
  qty_received     DECIMAL(14,3) NOT NULL,
  qty_accepted     DECIMAL(14,3) NOT NULL,
  qty_rejected     DECIMAL(14,3) AS (qty_received - qty_accepted) STORED,   -- EC-08
  rejection_reason VARCHAR(120)  NULL,
  expiry_date      DATE          NULL,
  unit_cost        DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_grnl_grn    FOREIGN KEY (grn_id)     REFERENCES grns (grn_id),
  CONSTRAINT fk_grnl_poline FOREIGN KEY (po_line_id) REFERENCES po_lines (po_line_id),
  CONSTRAINT chk_grnl_qty CHECK (qty_received > 0 AND qty_accepted >= 0 AND qty_accepted <= qty_received)
);

-- ---------- C. Inventory ---------------------------------------------

CREATE TABLE batches (
  batch_id           INT AUTO_INCREMENT PRIMARY KEY,
  product_id         INT           NOT NULL,
  grn_line_id        INT           NULL,          -- NULL = opening stock
  expiry_date        DATE          NULL,          -- NULL = does not expire
  cost_per_base_unit DECIMAL(12,4) NOT NULL,
  qty_received       DECIMAL(14,3) NOT NULL,
  qty_remaining      DECIMAL(14,3) NOT NULL,
  received_at        DATETIME      NOT NULL,
  CONSTRAINT uq_batches_grn UNIQUE (grn_line_id),
  CONSTRAINT fk_batches_product FOREIGN KEY (product_id)  REFERENCES products (product_id),
  CONSTRAINT fk_batches_grnline FOREIGN KEY (grn_line_id) REFERENCES grn_lines (grn_line_id),
  CONSTRAINT chk_batches_cost     CHECK (cost_per_base_unit >= 0),
  CONSTRAINT chk_batches_received CHECK (qty_received > 0),
  CONSTRAINT chk_batches_stock    CHECK (qty_remaining >= 0),             -- BR-03
  INDEX ix_batches_fefo (product_id, expiry_date),
  INDEX ix_batches_expiry (expiry_date)
);

CREATE TABLE reason_codes (
  reason_code_id INT AUTO_INCREMENT PRIMARY KEY,
  code           VARCHAR(30)  NOT NULL,
  description    VARCHAR(120) NOT NULL,
  applies_to     ENUM('WRITE_OFF','ADJUSTMENT','RETURN') NOT NULL,
  CONSTRAINT uq_reason_code UNIQUE (code)
);

-- ---------- G. Customers ---------------------------------------------

CREATE TABLE customers (
  customer_id INT AUTO_INCREMENT PRIMARY KEY,
  phone       VARCHAR(15)  NOT NULL,
  name        VARCHAR(100) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_customers_phone UNIQUE (phone),
  CONSTRAINT chk_customers_phone CHECK (REGEXP_LIKE(phone, '^[+]?[0-9]{7,14}$'))
);

-- ---------- E. Point of sale -----------------------------------------

CREATE TABLE shifts (
  shift_id     INT AUTO_INCREMENT PRIMARY KEY,
  cashier_id   INT           NOT NULL,
  counter_id   INT           NOT NULL,
  opened_at    DATETIME      NOT NULL,
  opening_cash DECIMAL(12,2) NOT NULL,
  closed_at    DATETIME      NULL,
  counted_cash DECIMAL(12,2) NULL,
  -- 1 while open, NULL when closed: the UNIQUE keys below allow only one open shift per counter and per cashier
  is_open      TINYINT AS (IF(closed_at IS NULL, 1, NULL)) STORED,
  CONSTRAINT fk_shift_cashier FOREIGN KEY (cashier_id) REFERENCES users (user_id),
  CONSTRAINT fk_shift_counter FOREIGN KEY (counter_id) REFERENCES counters (counter_id),
  CONSTRAINT uq_shift_open_counter UNIQUE (counter_id, is_open),
  CONSTRAINT uq_shift_open_cashier UNIQUE (cashier_id, is_open),
  CONSTRAINT chk_shift_cash  CHECK (opening_cash >= 0 AND (counted_cash IS NULL OR counted_cash >= 0)),
  CONSTRAINT chk_shift_close CHECK (closed_at IS NULL OR (counted_cash IS NOT NULL AND closed_at >= opened_at)),
  INDEX ix_shift_opened (opened_at)
);

CREATE TABLE sales (
  sale_id          INT AUTO_INCREMENT PRIMARY KEY,
  bill_no          VARCHAR(24)   NOT NULL,
  shift_id         INT           NOT NULL,
  customer_id      INT           NULL,
  status           ENUM('OPEN','HELD','COMPLETED','VOIDED') NOT NULL DEFAULT 'OPEN',
  subtotal         DECIMAL(12,2) NOT NULL DEFAULT 0,
  discount_total   DECIMAL(12,2) NOT NULL DEFAULT 0,
  tax_total        DECIMAL(12,2) NOT NULL DEFAULT 0,   -- included in the prices
  grand_total      DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at     DATETIME      NULL,
  void_reason      VARCHAR(200)  NULL,
  void_approved_by INT           NULL,
  CONSTRAINT uq_sales_bill UNIQUE (bill_no),
  CONSTRAINT fk_sales_shift    FOREIGN KEY (shift_id)         REFERENCES shifts (shift_id),
  CONSTRAINT fk_sales_customer FOREIGN KEY (customer_id)      REFERENCES customers (customer_id),
  CONSTRAINT fk_sales_voidby   FOREIGN KEY (void_approved_by) REFERENCES users (user_id),
  CONSTRAINT chk_sales_amounts CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND grand_total >= 0),
  CONSTRAINT chk_sales_total   CHECK (grand_total = subtotal - discount_total),
  CONSTRAINT chk_sales_void    CHECK (status <> 'VOIDED' OR (void_approved_by IS NOT NULL AND void_reason IS NOT NULL)),
  CONSTRAINT chk_sales_done    CHECK (status NOT IN ('COMPLETED','VOIDED') OR completed_at IS NOT NULL),
  INDEX ix_sales_completed (completed_at),
  INDEX ix_sales_shift (shift_id),
  INDEX ix_sales_customer (customer_id, completed_at)
);

CREATE TABLE sale_lines (
  sale_line_id         INT AUTO_INCREMENT PRIMARY KEY,
  sale_id              INT           NOT NULL,
  product_unit_id      INT           NOT NULL,
  quantity             DECIMAL(12,3) NOT NULL,    -- selling units
  base_quantity        DECIMAL(14,3) NOT NULL,    -- quantity x conversion factor (BR-02)
  unit_price           DECIMAL(12,2) NOT NULL,    -- copied at sale time (BR-05)
  tax_rate             DECIMAL(5,2)  NOT NULL,    -- copied at sale time (BR-05)
  promotion_id         INT           NULL,
  discount_amount      DECIMAL(12,2) NOT NULL DEFAULT 0,   -- promotions + near-expiry markdowns
  manual_discount      DECIMAL(12,2) NOT NULL DEFAULT 0,   -- extra discount by cashier
  discount_approved_by INT           NULL,
  tax_amount           DECIMAL(12,2) NOT NULL DEFAULT 0,
  line_total           DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_sl_sale      FOREIGN KEY (sale_id)              REFERENCES sales (sale_id),
  CONSTRAINT fk_sl_unit      FOREIGN KEY (product_unit_id)      REFERENCES product_units (product_unit_id),
  CONSTRAINT fk_sl_promo     FOREIGN KEY (promotion_id)         REFERENCES promotions (promotion_id),
  CONSTRAINT fk_sl_approver  FOREIGN KEY (discount_approved_by) REFERENCES users (user_id),
  CONSTRAINT chk_sl_qty      CHECK (quantity > 0 AND base_quantity > 0),
  CONSTRAINT chk_sl_money    CHECK (unit_price >= 0 AND discount_amount >= 0 AND manual_discount >= 0 AND tax_amount >= 0 AND line_total >= 0),
  CONSTRAINT chk_sl_approval CHECK (manual_discount = 0 OR discount_approved_by IS NOT NULL),   -- FR-USR-05
  INDEX ix_sl_unit (product_unit_id)
);

CREATE TABLE sale_line_batches (
  sale_line_id  INT           NOT NULL,
  batch_id      INT           NOT NULL,
  base_quantity DECIMAL(14,3) NOT NULL,
  unit_cost     DECIMAL(12,4) NOT NULL,           -- exact batch cost for profit (BR-10)
  PRIMARY KEY (sale_line_id, batch_id),
  CONSTRAINT fk_slb_line  FOREIGN KEY (sale_line_id) REFERENCES sale_lines (sale_line_id),
  CONSTRAINT fk_slb_batch FOREIGN KEY (batch_id)     REFERENCES batches (batch_id),
  CONSTRAINT chk_slb_qty CHECK (base_quantity > 0),
  INDEX ix_slb_batch (batch_id)
);

CREATE TABLE sale_payments (
  sale_payment_id INT AUTO_INCREMENT PRIMARY KEY,
  sale_id         INT           NOT NULL,
  method_code     VARCHAR(20)   NOT NULL,
  amount          DECIMAL(12,2) NOT NULL,
  amount_received DECIMAL(12,2) NULL,
  change_given    DECIMAL(12,2) NULL,
  reference_no    VARCHAR(60)   NULL,
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_sp_reference UNIQUE (reference_no),                       -- FR-PAY-01
  CONSTRAINT fk_spay_sale   FOREIGN KEY (sale_id)     REFERENCES sales (sale_id),
  CONSTRAINT fk_spay_method FOREIGN KEY (method_code) REFERENCES payment_methods (method_code),
  CONSTRAINT chk_spay_amount   CHECK (amount > 0),
  CONSTRAINT chk_spay_noncash  CHECK (method_code = 'CASH' OR (amount_received IS NULL AND change_given IS NULL)),
  CONSTRAINT chk_spay_cash     CHECK (method_code <> 'CASH' OR (amount_received >= amount AND change_given = amount_received - amount)),
  CONSTRAINT chk_spay_ref      CHECK (method_code IN ('CASH','POINTS') OR reference_no IS NOT NULL),
  INDEX ix_spay_sale (sale_id),
  INDEX ix_spay_time (created_at)
);

-- ---------- F. Returns -----------------------------------------------

CREATE TABLE sale_returns (
  sale_return_id INT AUTO_INCREMENT PRIMARY KEY,
  sale_id        INT          NOT NULL,
  shift_id       INT          NOT NULL,
  processed_by   INT          NOT NULL,
  approved_by    INT          NULL,
  reason         VARCHAR(200) NOT NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ret_sale     FOREIGN KEY (sale_id)      REFERENCES sales (sale_id),
  CONSTRAINT fk_ret_shift    FOREIGN KEY (shift_id)     REFERENCES shifts (shift_id),
  CONSTRAINT fk_ret_user     FOREIGN KEY (processed_by) REFERENCES users (user_id),
  CONSTRAINT fk_ret_approver FOREIGN KEY (approved_by)  REFERENCES users (user_id),
  INDEX ix_ret_time (created_at)
);

CREATE TABLE sale_return_lines (
  sale_return_line_id INT AUTO_INCREMENT PRIMARY KEY,
  sale_return_id      INT           NOT NULL,
  sale_line_id        INT           NOT NULL,
  batch_id            INT           NOT NULL,
  base_quantity       DECIMAL(14,3) NOT NULL,
  refund_amount       DECIMAL(12,2) NOT NULL,
  item_condition      ENUM('RESELLABLE','DAMAGED') NOT NULL,
  CONSTRAINT fk_retl_return FOREIGN KEY (sale_return_id) REFERENCES sale_returns (sale_return_id),
  -- points at the exact (sale line, batch) pair, so stock goes back to its original batch (FR-RET-03)
  CONSTRAINT fk_retl_slb FOREIGN KEY (sale_line_id, batch_id) REFERENCES sale_line_batches (sale_line_id, batch_id),
  CONSTRAINT chk_retl_qty    CHECK (base_quantity > 0),
  CONSTRAINT chk_retl_refund CHECK (refund_amount >= 0)
);

CREATE TABLE refunds (
  refund_id      INT AUTO_INCREMENT PRIMARY KEY,
  sale_return_id INT           NOT NULL,
  method_code    VARCHAR(20)   NOT NULL,
  amount         DECIMAL(12,2) NOT NULL,
  reference_no   VARCHAR(60)   NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_refund_return FOREIGN KEY (sale_return_id) REFERENCES sale_returns (sale_return_id),
  CONSTRAINT fk_refund_method FOREIGN KEY (method_code)    REFERENCES payment_methods (method_code),
  CONSTRAINT chk_refund_amount CHECK (amount > 0),
  CONSTRAINT chk_refund_method CHECK (method_code <> 'POINTS'),
  INDEX ix_refund_time (created_at)
);

-- ---------- D (cont.). Supplier returns & payments -------------------

CREATE TABLE supplier_returns (
  supplier_return_id INT AUTO_INCREMENT PRIMARY KEY,
  supplier_id        INT          NOT NULL,
  created_by         INT          NOT NULL,
  reason             VARCHAR(200) NOT NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sret_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id),
  CONSTRAINT fk_sret_user     FOREIGN KEY (created_by)  REFERENCES users (user_id)
);

CREATE TABLE supplier_return_lines (
  supplier_return_line_id INT AUTO_INCREMENT PRIMARY KEY,
  supplier_return_id      INT           NOT NULL,
  batch_id                INT           NOT NULL,
  base_quantity           DECIMAL(14,3) NOT NULL,
  credit_amount           DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_sretl_return FOREIGN KEY (supplier_return_id) REFERENCES supplier_returns (supplier_return_id),
  CONSTRAINT fk_sretl_batch  FOREIGN KEY (batch_id)           REFERENCES batches (batch_id),
  CONSTRAINT chk_sretl CHECK (base_quantity > 0 AND credit_amount >= 0)
);

CREATE TABLE supplier_payments (
  supplier_payment_id INT AUTO_INCREMENT PRIMARY KEY,
  supplier_id         INT           NOT NULL,
  amount              DECIMAL(12,2) NOT NULL,     -- negative only for a reversing entry (BR-12)
  method_code         VARCHAR(20)   NOT NULL,
  reference_no        VARCHAR(60)   NULL,
  reverses_payment_id INT           NULL,
  paid_by             INT           NOT NULL,
  paid_at             DATETIME      NOT NULL,
  CONSTRAINT uq_supay_reverses UNIQUE (reverses_payment_id),
  CONSTRAINT fk_supay_supplier FOREIGN KEY (supplier_id)         REFERENCES suppliers (supplier_id),
  CONSTRAINT fk_supay_method   FOREIGN KEY (method_code)         REFERENCES payment_methods (method_code),
  CONSTRAINT fk_supay_reverses FOREIGN KEY (reverses_payment_id) REFERENCES supplier_payments (supplier_payment_id),
  CONSTRAINT fk_supay_user     FOREIGN KEY (paid_by)             REFERENCES users (user_id),
  CONSTRAINT chk_supay_amount  CHECK (amount <> 0 AND (amount > 0 OR reverses_payment_id IS NOT NULL)),
  CONSTRAINT chk_supay_method  CHECK (method_code <> 'POINTS'),
  INDEX ix_supay_supplier (supplier_id, paid_at),
  INDEX ix_supay_time (paid_at)
);

-- ---------- C (cont.). Stock counts, movements, markdowns ------------

CREATE TABLE stock_counts (
  stock_count_id INT AUTO_INCREMENT PRIMARY KEY,
  counted_by     INT      NOT NULL,
  counted_at     DATETIME NOT NULL,
  status         ENUM('DRAFT','POSTED','REJECTED') NOT NULL DEFAULT 'DRAFT',
  approved_by    INT      NULL,
  approved_at    DATETIME NULL,
  CONSTRAINT fk_sc_counter  FOREIGN KEY (counted_by)  REFERENCES users (user_id),
  CONSTRAINT fk_sc_approver FOREIGN KEY (approved_by) REFERENCES users (user_id),
  CONSTRAINT chk_sc_posted CHECK (status <> 'POSTED' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE stock_count_lines (
  stock_count_id INT           NOT NULL,
  batch_id       INT           NOT NULL,
  system_qty     DECIMAL(14,3) NOT NULL,
  counted_qty    DECIMAL(14,3) NOT NULL,
  PRIMARY KEY (stock_count_id, batch_id),
  CONSTRAINT fk_scl_count FOREIGN KEY (stock_count_id) REFERENCES stock_counts (stock_count_id),
  CONSTRAINT fk_scl_batch FOREIGN KEY (batch_id)       REFERENCES batches (batch_id),
  CONSTRAINT chk_scl_qty CHECK (system_qty >= 0 AND counted_qty >= 0)
);

CREATE TABLE stock_movements (
  movement_id             BIGINT AUTO_INCREMENT PRIMARY KEY,
  batch_id                INT           NOT NULL,
  movement_type           ENUM('PURCHASE','SALE','CUSTOMER_RETURN','SUPPLIER_RETURN','DAMAGE','EXPIRY','ADJUSTMENT') NOT NULL,
  quantity                DECIMAL(14,3) NOT NULL,   -- base units: + in, - out
  grn_line_id             INT           NULL,
  sale_line_id            INT           NULL,
  sale_return_line_id     INT           NULL,
  supplier_return_line_id INT           NULL,
  stock_count_id          INT           NULL,
  reason_code_id          INT           NULL,
  note                    VARCHAR(200)  NULL,
  user_id                 INT           NOT NULL,
  created_at              DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sm_batch   FOREIGN KEY (batch_id)                REFERENCES batches (batch_id),
  CONSTRAINT fk_sm_grnl    FOREIGN KEY (grn_line_id)             REFERENCES grn_lines (grn_line_id),
  CONSTRAINT fk_sm_sl      FOREIGN KEY (sale_line_id)            REFERENCES sale_lines (sale_line_id),
  CONSTRAINT fk_sm_retl    FOREIGN KEY (sale_return_line_id)     REFERENCES sale_return_lines (sale_return_line_id),
  CONSTRAINT fk_sm_sretl   FOREIGN KEY (supplier_return_line_id) REFERENCES supplier_return_lines (supplier_return_line_id),
  CONSTRAINT fk_sm_count   FOREIGN KEY (stock_count_id)          REFERENCES stock_counts (stock_count_id),
  CONSTRAINT fk_sm_reason  FOREIGN KEY (reason_code_id)          REFERENCES reason_codes (reason_code_id),
  CONSTRAINT fk_sm_user    FOREIGN KEY (user_id)                 REFERENCES users (user_id),
  CONSTRAINT chk_sm_qty    CHECK (quantity <> 0),
  CONSTRAINT chk_sm_sign   CHECK ((movement_type IN ('PURCHASE','CUSTOMER_RETURN') AND quantity > 0)
                               OR (movement_type IN ('SALE','SUPPLIER_RETURN','DAMAGE','EXPIRY') AND quantity < 0)
                               OR movement_type = 'ADJUSTMENT'),
  CONSTRAINT chk_sm_purchase CHECK (movement_type <> 'PURCHASE'        OR grn_line_id IS NOT NULL),
  CONSTRAINT chk_sm_sale     CHECK (movement_type <> 'SALE'            OR sale_line_id IS NOT NULL),
  CONSTRAINT chk_sm_return   CHECK (movement_type <> 'CUSTOMER_RETURN' OR sale_return_line_id IS NOT NULL),
  CONSTRAINT chk_sm_sreturn  CHECK (movement_type <> 'SUPPLIER_RETURN' OR supplier_return_line_id IS NOT NULL),
  CONSTRAINT chk_sm_reason   CHECK (movement_type NOT IN ('DAMAGE','EXPIRY','ADJUSTMENT') OR reason_code_id IS NOT NULL),
  INDEX ix_sm_batch (batch_id, created_at),
  INDEX ix_sm_type (movement_type, created_at)
);

CREATE TABLE markdown_rules (
  rule_id        INT AUTO_INCREMENT PRIMARY KEY,
  days_left_from INT          NOT NULL,
  days_left_to   INT          NOT NULL,
  discount_pct   DECIMAL(5,2) NOT NULL,
  CONSTRAINT chk_mdr_days CHECK (days_left_from >= 0 AND days_left_from <= days_left_to),
  CONSTRAINT chk_mdr_pct  CHECK (discount_pct > 0 AND discount_pct <= 90)
);

CREATE TABLE batch_markdowns (
  markdown_id     INT AUTO_INCREMENT PRIMARY KEY,
  batch_id        INT          NOT NULL,
  recommended_pct DECIMAL(5,2) NOT NULL,
  approved_pct    DECIMAL(5,2) NULL,
  status          ENUM('PENDING','APPROVED','REJECTED','EXPIRED') NOT NULL DEFAULT 'PENDING',
  recommended_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_by     INT          NULL,
  approved_at     DATETIME     NULL,
  active_flag     TINYINT AS (IF(status IN ('PENDING','APPROVED'), 1, NULL)) STORED,
  CONSTRAINT uq_bm_active UNIQUE (batch_id, active_flag),        -- one live markdown per batch
  CONSTRAINT fk_bm_batch    FOREIGN KEY (batch_id)    REFERENCES batches (batch_id),
  CONSTRAINT fk_bm_approver FOREIGN KEY (approved_by) REFERENCES users (user_id),
  CONSTRAINT chk_bm_pct      CHECK (recommended_pct > 0 AND recommended_pct <= 90 AND (approved_pct IS NULL OR (approved_pct > 0 AND approved_pct <= 90))),
  CONSTRAINT chk_bm_approved CHECK (status <> 'APPROVED' OR (approved_by IS NOT NULL AND approved_pct IS NOT NULL))
);

-- ---------- G (cont.). Loyalty ---------------------------------------

CREATE TABLE loyalty_tiers (
  tier_id      INT AUTO_INCREMENT PRIMARY KEY,
  name         VARCHAR(20)   NOT NULL,
  min_spend_3m DECIMAL(12,2) NOT NULL,
  CONSTRAINT uq_tiers_name  UNIQUE (name),
  CONSTRAINT uq_tiers_spend UNIQUE (min_spend_3m),
  CONSTRAINT chk_tiers_spend CHECK (min_spend_3m >= 0)
);

CREATE TABLE loyalty_point_lots (
  lot_id           INT AUTO_INCREMENT PRIMARY KEY,
  customer_id      INT  NOT NULL,
  sale_id          INT  NOT NULL,
  points_earned    INT  NOT NULL,
  points_remaining INT  NOT NULL,
  earned_on        DATE NOT NULL,
  expires_on       DATE NOT NULL,
  CONSTRAINT uq_lots_sale UNIQUE (sale_id),
  CONSTRAINT fk_lots_customer FOREIGN KEY (customer_id) REFERENCES customers (customer_id),
  CONSTRAINT fk_lots_sale     FOREIGN KEY (sale_id)     REFERENCES sales (sale_id),
  CONSTRAINT chk_lots_points CHECK (points_earned > 0 AND points_remaining BETWEEN 0 AND points_earned),
  CONSTRAINT chk_lots_dates  CHECK (expires_on > earned_on),
  INDEX ix_lots_customer (customer_id, expires_on)
);

CREATE TABLE loyalty_redemptions (
  redemption_id INT AUTO_INCREMENT PRIMARY KEY,
  sale_id       INT NOT NULL,
  lot_id        INT NOT NULL,
  points        INT NOT NULL,
  CONSTRAINT fk_red_sale FOREIGN KEY (sale_id) REFERENCES sales (sale_id),
  CONSTRAINT fk_red_lot  FOREIGN KEY (lot_id)  REFERENCES loyalty_point_lots (lot_id),
  CONSTRAINT chk_red_points CHECK (points > 0)
);

-- ---------- H. Finance, alerts, seasons ------------------------------

CREATE TABLE expense_categories (
  expense_category_id INT AUTO_INCREMENT PRIMARY KEY,
  name                VARCHAR(40) NOT NULL,
  CONSTRAINT uq_expcat_name UNIQUE (name)
);

CREATE TABLE expenses (
  expense_id          INT AUTO_INCREMENT PRIMARY KEY,
  expense_category_id INT           NOT NULL,
  amount              DECIMAL(12,2) NOT NULL,
  method_code         VARCHAR(20)   NOT NULL,
  expense_date        DATE          NOT NULL,
  description         VARCHAR(200)  NULL,
  recorded_by         INT           NOT NULL,
  reverses_expense_id INT           NULL,
  created_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_exp_reverses UNIQUE (reverses_expense_id),
  CONSTRAINT fk_exp_category FOREIGN KEY (expense_category_id) REFERENCES expense_categories (expense_category_id),
  CONSTRAINT fk_exp_method   FOREIGN KEY (method_code)         REFERENCES payment_methods (method_code),
  CONSTRAINT fk_exp_user     FOREIGN KEY (recorded_by)         REFERENCES users (user_id),
  CONSTRAINT fk_exp_reverses FOREIGN KEY (reverses_expense_id) REFERENCES expenses (expense_id),
  CONSTRAINT chk_exp_amount  CHECK (amount <> 0 AND (amount > 0 OR reverses_expense_id IS NOT NULL)),
  CONSTRAINT chk_exp_method  CHECK (method_code <> 'POINTS'),
  INDEX ix_exp_date (expense_date)
);

CREATE TABLE alerts (
  alert_id    BIGINT AUTO_INCREMENT PRIMARY KEY,
  alert_type  ENUM('LOW_STOCK','OUT_OF_STOCK','NEAR_EXPIRY','EXPIRED','SUPPLIER_DUE','COUNT_DIFF','CASH_SHORT','SUSPICIOUS') NOT NULL,
  severity    ENUM('INFO','WARNING','CRITICAL') NOT NULL DEFAULT 'WARNING',
  message     VARCHAR(255) NOT NULL,
  product_id  INT          NULL,
  batch_id    INT          NULL,
  supplier_id INT          NULL,
  user_id     INT          NULL,
  shift_id    INT          NULL,
  status      ENUM('OPEN','REVIEWED','DISMISSED') NOT NULL DEFAULT 'OPEN',
  reviewed_by INT          NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_alert_product  FOREIGN KEY (product_id)  REFERENCES products (product_id),
  CONSTRAINT fk_alert_batch    FOREIGN KEY (batch_id)    REFERENCES batches (batch_id),
  CONSTRAINT fk_alert_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id),
  CONSTRAINT fk_alert_user     FOREIGN KEY (user_id)     REFERENCES users (user_id),
  CONSTRAINT fk_alert_shift    FOREIGN KEY (shift_id)    REFERENCES shifts (shift_id),
  CONSTRAINT fk_alert_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (user_id),
  CONSTRAINT chk_alert_review  CHECK (status = 'OPEN' OR reviewed_by IS NOT NULL),
  INDEX ix_alert_status (status, alert_type),
  INDEX ix_alert_time (created_at)
);

CREATE TABLE seasonal_events (
  event_id   INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(40) NOT NULL,
  start_date DATE        NOT NULL,
  end_date   DATE        NOT NULL,
  CONSTRAINT uq_events UNIQUE (name, start_date),
  CONSTRAINT chk_events_dates CHECK (end_date >= start_date),
  INDEX ix_events_dates (start_date, end_date)
);

-- =====================================================================
--  PART 2 · TRIGGERS
--  The app runs  SET @app_user_id = <logged-in user>  before each change,
--  so the audit log knows who did it.
-- =====================================================================

DELIMITER $$

-- ---------- Prices: no overlapping periods (BR-06), never above MRP (BR-15)

CREATE TRIGGER trg_unit_prices_bi BEFORE INSERT ON unit_prices FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM unit_prices p
             WHERE p.product_unit_id = NEW.product_unit_id
               AND p.start_date <= COALESCE(NEW.end_date, '9999-12-31')
               AND COALESCE(p.end_date, '9999-12-31') >= NEW.start_date) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-06: this price period overlaps another price for the same unit';
  END IF;
  IF EXISTS (SELECT 1 FROM product_units u
             WHERE u.product_unit_id = NEW.product_unit_id
               AND u.printed_price IS NOT NULL AND NEW.price > u.printed_price) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-15: selling price cannot be higher than the printed retail price';
  END IF;
END$$

CREATE TRIGGER trg_unit_prices_bu BEFORE UPDATE ON unit_prices FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM unit_prices p
             WHERE p.product_unit_id = NEW.product_unit_id
               AND p.price_id <> NEW.price_id
               AND p.start_date <= COALESCE(NEW.end_date, '9999-12-31')
               AND COALESCE(p.end_date, '9999-12-31') >= NEW.start_date) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-06: this price period overlaps another price for the same unit';
  END IF;
  IF EXISTS (SELECT 1 FROM product_units u
             WHERE u.product_unit_id = NEW.product_unit_id
               AND u.printed_price IS NOT NULL AND NEW.price > u.printed_price) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-15: selling price cannot be higher than the printed retail price';
  END IF;
END$$

CREATE TRIGGER trg_unit_prices_ai AFTER INSERT ON unit_prices FOR EACH ROW
  INSERT INTO audit_log (table_name, record_id, action, new_value, user_id)
  VALUES ('unit_prices', NEW.price_id, 'INSERT',
          JSON_OBJECT('product_unit_id', NEW.product_unit_id, 'price', NEW.price,
                      'start_date', NEW.start_date, 'end_date', NEW.end_date),
          COALESCE(@app_user_id, NEW.set_by))$$

CREATE TRIGGER trg_unit_prices_au AFTER UPDATE ON unit_prices FOR EACH ROW
  INSERT INTO audit_log (table_name, record_id, action, old_value, new_value, user_id)
  VALUES ('unit_prices', NEW.price_id, 'UPDATE',
          JSON_OBJECT('price', OLD.price, 'start_date', OLD.start_date, 'end_date', OLD.end_date),
          JSON_OBJECT('price', NEW.price, 'start_date', NEW.start_date, 'end_date', NEW.end_date),
          @app_user_id)$$

-- Printed price cannot be lowered below a price that is still in use (BR-15)
CREATE TRIGGER trg_product_units_bu BEFORE UPDATE ON product_units FOR EACH ROW
BEGIN
  IF NEW.printed_price IS NOT NULL AND EXISTS (
       SELECT 1 FROM unit_prices p
       WHERE p.product_unit_id = NEW.product_unit_id
         AND (p.end_date IS NULL OR p.end_date >= CURDATE())
         AND p.price > NEW.printed_price) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-15: a current selling price is higher than this printed price';
  END IF;
END$$

CREATE TRIGGER trg_product_units_au AFTER UPDATE ON product_units FOR EACH ROW
BEGIN
  IF NOT (OLD.printed_price <=> NEW.printed_price) OR NOT (OLD.barcode <=> NEW.barcode)
     OR OLD.conversion_factor <> NEW.conversion_factor THEN
    INSERT INTO audit_log (table_name, record_id, action, old_value, new_value, user_id)
    VALUES ('product_units', NEW.product_unit_id, 'UPDATE',
            JSON_OBJECT('printed_price', OLD.printed_price, 'barcode', OLD.barcode, 'conversion_factor', OLD.conversion_factor),
            JSON_OBJECT('printed_price', NEW.printed_price, 'barcode', NEW.barcode, 'conversion_factor', NEW.conversion_factor),
            @app_user_id);
  END IF;
END$$

-- ---------- Stock audit (NFR-06)

CREATE TRIGGER trg_batches_ai AFTER INSERT ON batches FOR EACH ROW
  INSERT INTO audit_log (table_name, record_id, action, new_value, user_id)
  VALUES ('batches', NEW.batch_id, 'INSERT',
          JSON_OBJECT('product_id', NEW.product_id, 'qty', NEW.qty_remaining,
                      'cost', NEW.cost_per_base_unit, 'expiry', NEW.expiry_date),
          @app_user_id)$$

CREATE TRIGGER trg_batches_au AFTER UPDATE ON batches FOR EACH ROW
BEGIN
  IF OLD.qty_remaining <> NEW.qty_remaining OR OLD.cost_per_base_unit <> NEW.cost_per_base_unit
     OR NOT (OLD.expiry_date <=> NEW.expiry_date) THEN
    INSERT INTO audit_log (table_name, record_id, action, old_value, new_value, user_id)
    VALUES ('batches', NEW.batch_id, 'UPDATE',
            JSON_OBJECT('qty', OLD.qty_remaining, 'cost', OLD.cost_per_base_unit, 'expiry', OLD.expiry_date),
            JSON_OBJECT('qty', NEW.qty_remaining, 'cost', NEW.cost_per_base_unit, 'expiry', NEW.expiry_date),
            @app_user_id);
  END IF;
END$$

-- The stock-movement log is history: it is never edited or deleted
CREATE TRIGGER trg_stock_movements_bu BEFORE UPDATE ON stock_movements FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stock movements cannot be edited; post a new adjustment instead'$$
CREATE TRIGGER trg_stock_movements_bd BEFORE DELETE ON stock_movements FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stock movements cannot be deleted'$$

-- FR-DSS-08: a stock adjustment that did not come from an approved stock count
CREATE TRIGGER trg_stock_movements_ai AFTER INSERT ON stock_movements FOR EACH ROW
BEGIN
  IF NEW.movement_type = 'ADJUSTMENT' AND NEW.stock_count_id IS NULL THEN
    INSERT INTO alerts (alert_type, severity, message, batch_id, product_id, user_id, created_at)
    SELECT 'SUSPICIOUS', 'WARNING',
           CONCAT('Stock adjustment of ', NEW.quantity + 0, ' without an approved stock count'),
           NEW.batch_id, b.product_id, NEW.user_id, NEW.created_at
    FROM batches b WHERE b.batch_id = NEW.batch_id;
  END IF;
END$$

-- ---------- Money is never edited or deleted (BR-12, FR-FIN-06)

CREATE TRIGGER trg_sale_payments_bu BEFORE UPDATE ON sale_payments FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: payments cannot be edited; record a reversing entry'$$
CREATE TRIGGER trg_sale_payments_bd BEFORE DELETE ON sale_payments FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: payments cannot be deleted; record a reversing entry'$$
CREATE TRIGGER trg_refunds_bu BEFORE UPDATE ON refunds FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: refunds cannot be edited'$$
CREATE TRIGGER trg_refunds_bd BEFORE DELETE ON refunds FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: refunds cannot be deleted'$$
CREATE TRIGGER trg_supplier_payments_bu BEFORE UPDATE ON supplier_payments FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: supplier payments cannot be edited; record a reversing entry'$$
CREATE TRIGGER trg_supplier_payments_bd BEFORE DELETE ON supplier_payments FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: supplier payments cannot be deleted; record a reversing entry'$$
CREATE TRIGGER trg_expenses_bu BEFORE UPDATE ON expenses FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: expenses cannot be edited; record a reversing entry'$$
CREATE TRIGGER trg_expenses_bd BEFORE DELETE ON expenses FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-12: expenses cannot be deleted; record a reversing entry'$$

-- A reversing entry must cancel exactly one earlier payment of the same supplier
CREATE TRIGGER trg_supplier_payments_bi BEFORE INSERT ON supplier_payments FOR EACH ROW
BEGIN
  IF NEW.reverses_payment_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM supplier_payments p
       WHERE p.supplier_payment_id = NEW.reverses_payment_id
         AND p.supplier_id = NEW.supplier_id AND p.amount = -NEW.amount) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A reversing entry must be the exact negative of the original payment';
  END IF;
END$$

CREATE TRIGGER trg_expenses_bi BEFORE INSERT ON expenses FOR EACH ROW
BEGIN
  IF NEW.reverses_expense_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM expenses e
       WHERE e.expense_id = NEW.reverses_expense_id AND e.amount = -NEW.amount) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A reversing entry must be the exact negative of the original expense';
  END IF;
END$$

-- ---------- Bills

-- A completed bill is final; the only allowed change is COMPLETED -> VOIDED
CREATE TRIGGER trg_sales_bu BEFORE UPDATE ON sales FOR EACH ROW
BEGIN
  IF OLD.status IN ('COMPLETED','VOIDED') AND NOT (
       OLD.status = 'COMPLETED' AND NEW.status = 'VOIDED'
       AND NEW.subtotal = OLD.subtotal AND NEW.discount_total = OLD.discount_total
       AND NEW.tax_total = OLD.tax_total AND NEW.grand_total = OLD.grand_total
       AND NEW.shift_id = OLD.shift_id AND NEW.bill_no = OLD.bill_no) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A completed bill cannot be changed (only voided with approval)';
  END IF;
END$$

CREATE TRIGGER trg_sales_bd BEFORE DELETE ON sales FOR EACH ROW
BEGIN
  IF OLD.status IN ('COMPLETED','VOIDED') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A completed bill cannot be deleted';
  END IF;
END$$

-- FR-DSS-08: repeated bill cancellations by one cashier
CREATE TRIGGER trg_sales_au AFTER UPDATE ON sales FOR EACH ROW
BEGIN
  DECLARE v_cashier INT;
  DECLARE v_voids INT;
  DECLARE v_limit INT;
  IF NEW.status = 'VOIDED' AND OLD.status <> 'VOIDED' THEN
    SELECT cashier_id INTO v_cashier FROM shifts WHERE shift_id = NEW.shift_id;
    SELECT CAST(setting_value AS UNSIGNED) INTO v_limit FROM settings WHERE setting_key = 'void_alert_count';
    SELECT COUNT(*) INTO v_voids
    FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id
    WHERE sh.cashier_id = v_cashier AND s.status = 'VOIDED'
      AND s.completed_at >= NEW.completed_at - INTERVAL 7 DAY;
    IF v_voids >= COALESCE(v_limit, 3) THEN
      INSERT INTO alerts (alert_type, severity, message, user_id, shift_id)
      VALUES ('SUSPICIOUS', 'WARNING', CONCAT(v_voids, ' bills cancelled by this cashier in 7 days'), v_cashier, NEW.shift_id);
    END IF;
  END IF;
END$$

-- FR-DSS-08: extra discount above the alert threshold
CREATE TRIGGER trg_sale_lines_ai AFTER INSERT ON sale_lines FOR EACH ROW
BEGIN
  DECLARE v_pct DECIMAL(10,2);
  IF NEW.manual_discount > 0 THEN
    SELECT CAST(setting_value AS DECIMAL(10,2)) INTO v_pct FROM settings WHERE setting_key = 'discount_alert_pct';
    IF NEW.manual_discount * 100 > COALESCE(v_pct, 10) * NEW.quantity * NEW.unit_price THEN
      INSERT INTO alerts (alert_type, severity, message, user_id, shift_id, created_at)
      SELECT 'SUSPICIOUS', 'WARNING',
             CONCAT('Extra discount of Rs ', NEW.manual_discount, ' (',
                    ROUND(NEW.manual_discount * 100 / (NEW.quantity * NEW.unit_price), 1), '%) on bill ', s.bill_no),
             sh.cashier_id, s.shift_id, s.created_at
      FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id
      WHERE s.sale_id = NEW.sale_id;
    END IF;
  END IF;
END$$

-- ---------- Returns: never more than bought, counting earlier returns (BR-08)

CREATE TRIGGER trg_sale_return_lines_bi BEFORE INSERT ON sale_return_lines FOR EACH ROW
BEGIN
  DECLARE v_sold DECIMAL(14,3);
  DECLARE v_returned DECIMAL(14,3);
  SELECT base_quantity INTO v_sold FROM sale_line_batches
  WHERE sale_line_id = NEW.sale_line_id AND batch_id = NEW.batch_id;
  SELECT COALESCE(SUM(base_quantity), 0) INTO v_returned FROM sale_return_lines
  WHERE sale_line_id = NEW.sale_line_id AND batch_id = NEW.batch_id;
  IF v_returned + NEW.base_quantity > v_sold THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-08: cannot return more than was bought on this bill';
  END IF;
END$$

-- FR-DSS-08: repeated refunds by one staff member
CREATE TRIGGER trg_sale_returns_ai AFTER INSERT ON sale_returns FOR EACH ROW
BEGIN
  DECLARE v_count INT;
  DECLARE v_limit INT;
  SELECT CAST(setting_value AS UNSIGNED) INTO v_limit FROM settings WHERE setting_key = 'refund_alert_count';
  SELECT COUNT(*) INTO v_count FROM sale_returns
  WHERE processed_by = NEW.processed_by AND created_at >= NEW.created_at - INTERVAL 7 DAY;
  IF v_count >= COALESCE(v_limit, 5) THEN
    INSERT INTO alerts (alert_type, severity, message, user_id, shift_id, created_at)
    VALUES ('SUSPICIOUS', 'INFO', CONCAT(v_count, ' refunds processed by this user in 7 days'),
            NEW.processed_by, NEW.shift_id, NEW.created_at);
  END IF;
END$$

-- ---------- Categories: a category with products or sub-categories is never deleted (EC-09)

CREATE TRIGGER trg_categories_bd BEFORE DELETE ON categories FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE category_id = OLD.category_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'EC-09: this category still has products; move them or deactivate the category';
  END IF;
  IF EXISTS (SELECT 1 FROM categories WHERE parent_id = OLD.category_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This category has sub-categories; move or delete them first';
  END IF;
END$$

DELIMITER ;

-- =====================================================================
--  PART 3 · VIEWS  (saved queries the API and reports read from)
-- =====================================================================

-- Full category path, e.g. "Dairy > Milk > UHT Milk" (recursive CTE)
CREATE VIEW v_category_paths AS
WITH RECURSIVE tree AS (
  SELECT category_id, parent_id, name, CAST(name AS CHAR(400)) AS path,
         1 AS depth, category_id AS department_id, is_returnable AS returnable
  FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.category_id, c.parent_id, c.name, CONCAT(t.path, ' > ', c.name),
         t.depth + 1, t.department_id, (t.returnable AND c.is_returnable)
  FROM categories c JOIN tree t ON c.parent_id = t.category_id
)
SELECT category_id, parent_id, name, path, depth, department_id, returnable FROM tree;

-- Today's price for every selling unit
CREATE VIEW v_current_prices AS
SELECT u.product_unit_id, u.product_id, p.code, p.name AS product_name, u.unit_name,
       u.conversion_factor, u.barcode, u.internal_code, u.printed_price,
       pr.price, pr.start_date AS price_since, t.rate AS tax_rate, p.is_loose
FROM product_units u
JOIN products p     ON p.product_id = u.product_id
JOIN tax_classes t  ON t.tax_class_id = p.tax_class_id
JOIN unit_prices pr ON pr.product_unit_id = u.product_unit_id
                   AND pr.start_date <= CURDATE()
                   AND (pr.end_date IS NULL OR pr.end_date >= CURDATE())
WHERE u.is_sellable AND u.is_active AND p.is_active;

-- Batches that can be sold today, in FEFO order (fefo_rank 1 is sold first)
CREATE VIEW v_sellable_batches AS
SELECT b.batch_id, b.product_id, b.expiry_date, b.qty_remaining, b.cost_per_base_unit,
       DATEDIFF(b.expiry_date, CURDATE()) AS days_left,
       ROW_NUMBER() OVER (PARTITION BY b.product_id
                          ORDER BY b.expiry_date IS NULL, b.expiry_date, b.batch_id) AS fefo_rank
FROM batches b
WHERE b.qty_remaining > 0 AND (b.expiry_date IS NULL OR b.expiry_date >= CURDATE());

-- Stock per product (FR-INV-03, FR-ALR-01)
CREATE VIEW v_product_stock AS
SELECT p.product_id, p.code, p.name, p.base_unit, p.category_id, p.is_active,
       p.reorder_level, p.safety_stock, p.target_stock,
       COALESCE(SUM(b.qty_remaining), 0) AS total_qty,
       COALESCE(SUM(CASE WHEN b.expiry_date IS NULL OR b.expiry_date >= CURDATE() THEN b.qty_remaining END), 0) AS sellable_qty,
       COALESCE(SUM(CASE WHEN b.expiry_date < CURDATE() THEN b.qty_remaining END), 0) AS expired_qty,
       ROUND(COALESCE(SUM(b.qty_remaining * b.cost_per_base_unit), 0), 2) AS stock_value,
       CASE
         WHEN COALESCE(SUM(CASE WHEN b.expiry_date IS NULL OR b.expiry_date >= CURDATE() THEN b.qty_remaining END), 0) = 0 THEN 'OUT'
         WHEN COALESCE(SUM(CASE WHEN b.expiry_date IS NULL OR b.expiry_date >= CURDATE() THEN b.qty_remaining END), 0) <= p.reorder_level THEN 'LOW'
         ELSE 'OK'
       END AS stock_status
FROM products p
LEFT JOIN batches b ON b.product_id = p.product_id AND b.qty_remaining > 0
GROUP BY p.product_id;

CREATE VIEW v_low_stock AS
SELECT * FROM v_product_stock WHERE is_active AND stock_status IN ('OUT', 'LOW');

-- Batches expiring within settings.near_expiry_days (FR-ALR-02)
CREATE VIEW v_near_expiry AS
SELECT b.batch_id, b.product_id, p.code, p.name, b.expiry_date,
       DATEDIFF(b.expiry_date, CURDATE()) AS days_left, b.qty_remaining, p.base_unit,
       ROUND(b.qty_remaining * b.cost_per_base_unit, 2) AS value_at_cost
FROM batches b JOIN products p ON p.product_id = b.product_id
WHERE b.qty_remaining > 0 AND b.expiry_date >= CURDATE()
  AND DATEDIFF(b.expiry_date, CURDATE()) <=
      (SELECT CAST(setting_value AS UNSIGNED) FROM settings WHERE setting_key = 'near_expiry_days');

CREATE VIEW v_expired_batches AS
SELECT b.batch_id, b.product_id, p.code, p.name, b.expiry_date,
       DATEDIFF(CURDATE(), b.expiry_date) AS days_expired, b.qty_remaining, p.base_unit,
       ROUND(b.qty_remaining * b.cost_per_base_unit, 2) AS value_at_cost
FROM batches b JOIN products p ON p.product_id = b.product_id
WHERE b.qty_remaining > 0 AND b.expiry_date < CURDATE();

-- Health check: the stored batch quantity must equal the sum of its movements
CREATE VIEW v_stock_check AS
SELECT b.batch_id, b.product_id, b.qty_remaining, COALESCE(SUM(m.quantity), 0) AS movement_total,
       b.qty_remaining - COALESCE(SUM(m.quantity), 0) AS difference
FROM batches b LEFT JOIN stock_movements m ON m.batch_id = b.batch_id
GROUP BY b.batch_id
HAVING difference <> 0;

-- Quantity still to come on open purchase orders, in base units (FR-DSS-02)
CREATE VIEW v_on_order AS
SELECT u.product_id,
       SUM(GREATEST(pl.qty_ordered - COALESCE(r.received, 0), 0) * u.conversion_factor) AS on_order_qty
FROM po_lines pl
JOIN purchase_orders po ON po.po_id = pl.po_id AND po.status IN ('SENT', 'PARTIAL')
JOIN product_units u    ON u.product_unit_id = pl.product_unit_id
LEFT JOIN (SELECT po_line_id, SUM(qty_received) AS received FROM grn_lines GROUP BY po_line_id) r
       ON r.po_line_id = pl.po_line_id
GROUP BY u.product_id;

-- Each GRN with its due date and the part still unpaid (oldest paid first)
CREATE VIEW v_supplier_grn_dues AS
WITH grn_amounts AS (
  SELECT g.grn_id, po.supplier_id, g.received_at,
         DATE(g.received_at) + INTERVAL s.payment_terms_days DAY AS due_date,
         SUM(gl.qty_accepted * gl.unit_cost) AS amount
  FROM grns g
  JOIN purchase_orders po ON po.po_id = g.po_id
  JOIN suppliers s        ON s.supplier_id = po.supplier_id
  JOIN grn_lines gl       ON gl.grn_id = g.grn_id
  GROUP BY g.grn_id
),
settled AS (
  SELECT supplier_id, SUM(amount) AS amount FROM (
    SELECT supplier_id, amount FROM supplier_payments
    UNION ALL
    SELECT sr.supplier_id, srl.credit_amount
    FROM supplier_returns sr JOIN supplier_return_lines srl ON srl.supplier_return_id = sr.supplier_return_id
  ) x GROUP BY supplier_id
),
running AS (
  SELECT a.*, SUM(a.amount) OVER (PARTITION BY a.supplier_id ORDER BY a.received_at, a.grn_id) AS running_total
  FROM grn_amounts a
)
SELECT r.grn_id, r.supplier_id, r.received_at, r.due_date, ROUND(r.amount, 2) AS amount,
       ROUND(GREATEST(0, LEAST(r.amount, r.running_total - COALESCE(st.amount, 0))), 2) AS unpaid_amount
FROM running r LEFT JOIN settled st ON st.supplier_id = r.supplier_id;

-- Supplier account (BR-13, FR-FIN-03)
CREATE VIEW v_supplier_balance AS
SELECT s.supplier_id, s.name, s.payment_terms_days,
       ROUND(COALESCE(g.total, 0), 2) AS grn_total,
       ROUND(COALESCE(r.total, 0), 2) AS return_credits,
       ROUND(COALESCE(p.total, 0), 2) AS paid,
       ROUND(COALESCE(g.total, 0) - COALESCE(r.total, 0) - COALESCE(p.total, 0), 2) AS balance,
       d.next_due_date,
       ROUND(COALESCE(d.overdue_amount, 0), 2) AS overdue_amount
FROM suppliers s
LEFT JOIN (SELECT supplier_id, SUM(amount) AS total FROM v_supplier_grn_dues GROUP BY supplier_id) g
       ON g.supplier_id = s.supplier_id
LEFT JOIN (SELECT sr.supplier_id, SUM(l.credit_amount) AS total
           FROM supplier_returns sr JOIN supplier_return_lines l ON l.supplier_return_id = sr.supplier_return_id
           GROUP BY sr.supplier_id) r ON r.supplier_id = s.supplier_id
LEFT JOIN (SELECT supplier_id, SUM(amount) AS total FROM supplier_payments GROUP BY supplier_id) p
       ON p.supplier_id = s.supplier_id
LEFT JOIN (SELECT supplier_id, MIN(due_date) AS next_due_date,
                  SUM(CASE WHEN due_date < CURDATE() THEN unpaid_amount END) AS overdue_amount
           FROM v_supplier_grn_dues WHERE unpaid_amount > 0 GROUP BY supplier_id) d
       ON d.supplier_id = s.supplier_id;

-- Supplier performance from every GRN (FR-DSS-06)
CREATE VIEW v_supplier_performance AS
SELECT s.supplier_id, s.name, s.lead_time_days,
       COUNT(DISTINCT g.grn_id) AS deliveries,
       COUNT(DISTINCT CASE WHEN DATE(g.received_at) <= po.expected_date THEN g.grn_id END) AS on_time_deliveries,
       ROUND(100 * COUNT(DISTINCT CASE WHEN DATE(g.received_at) <= po.expected_date THEN g.grn_id END)
             / NULLIF(COUNT(DISTINCT g.grn_id), 0), 1) AS on_time_pct,
       ROUND(AVG(DATEDIFF(DATE(g.received_at), po.order_date)), 1) AS avg_actual_lead_days,
       COALESCE(SUM(gl.qty_received), 0) AS qty_received,
       COALESCE(SUM(gl.qty_rejected), 0) AS qty_rejected,
       ROUND(100 * SUM(gl.qty_rejected) / NULLIF(SUM(gl.qty_received), 0), 2) AS rejected_pct
FROM suppliers s
LEFT JOIN purchase_orders po ON po.supplier_id = s.supplier_id
LEFT JOIN grns g             ON g.po_id = po.po_id
LEFT JOIN grn_lines gl       ON gl.grn_id = g.grn_id
GROUP BY s.supplier_id;

-- Every rupee in or out, from all money tables, in one list (FR-FIN-01/02/05)
CREATE VIEW v_cash_book AS
SELECT sp.created_at AS entry_time, DATE(sp.created_at) AS entry_date, 'IN' AS direction,
       sp.method_code, pm.is_online, sp.amount, 'SALE' AS source, s.sale_id AS source_id,
       CONCAT('Bill ', s.bill_no) AS description
FROM sale_payments sp
JOIN sales s            ON s.sale_id = sp.sale_id AND s.status IN ('COMPLETED', 'VOIDED')
JOIN payment_methods pm ON pm.method_code = sp.method_code
WHERE sp.method_code <> 'POINTS'
UNION ALL
SELECT f.created_at, DATE(f.created_at), 'OUT', f.method_code, pm.is_online, f.amount,
       'REFUND', f.sale_return_id, CONCAT('Refund on return #', f.sale_return_id)
FROM refunds f JOIN payment_methods pm ON pm.method_code = f.method_code
UNION ALL
SELECT p.paid_at, DATE(p.paid_at), 'OUT', p.method_code, pm.is_online, p.amount,
       'SUPPLIER_PAYMENT', p.supplier_payment_id, CONCAT('Payment to ', s.name)
FROM supplier_payments p
JOIN suppliers s        ON s.supplier_id = p.supplier_id
JOIN payment_methods pm ON pm.method_code = p.method_code
UNION ALL
SELECT CAST(e.expense_date AS DATETIME), e.expense_date, 'OUT', e.method_code, pm.is_online, e.amount,
       'EXPENSE', e.expense_id, CONCAT(c.name, COALESCE(CONCAT(': ', e.description), ''))
FROM expenses e
JOIN expense_categories c ON c.expense_category_id = e.expense_category_id
JOIN payment_methods pm   ON pm.method_code = e.method_code;

-- Revenue, exact batch cost and profit per sale line (BR-10, FR-REP-04)
CREATE VIEW v_sale_profit AS
SELECT sl.sale_line_id, s.sale_id, s.bill_no, s.completed_at, DATE(s.completed_at) AS sale_date,
       sh.cashier_id, sh.counter_id, u.product_id, p.category_id, sl.product_unit_id,
       sl.quantity, sl.base_quantity, sl.discount_amount + sl.manual_discount AS discount,
       sl.line_total, sl.tax_amount,
       sl.line_total - sl.tax_amount AS net_revenue,
       ROUND(c.cogs, 2) AS cogs,
       ROUND(sl.line_total - sl.tax_amount - c.cogs, 2) AS gross_profit
FROM sale_lines sl
JOIN sales s          ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
JOIN shifts sh        ON sh.shift_id = s.shift_id
JOIN product_units u  ON u.product_unit_id = sl.product_unit_id
JOIN products p       ON p.product_id = u.product_id
JOIN (SELECT sale_line_id, SUM(base_quantity * unit_cost) AS cogs
      FROM sale_line_batches GROUP BY sale_line_id) c ON c.sale_line_id = sl.sale_line_id;

-- Daily sales summary (FR-REP-01)
CREATE VIEW v_daily_sales AS
SELECT DATE(completed_at) AS sale_date,
       COUNT(*) AS bills,
       SUM(subtotal) AS gross_sales,
       SUM(discount_total) AS discounts,
       SUM(tax_total) AS tax,
       SUM(grand_total) AS net_sales,
       ROUND(AVG(grand_total), 2) AS avg_bill
FROM sales WHERE status = 'COMPLETED'
GROUP BY DATE(completed_at);

-- Expected vs counted cash per shift (FR-PAY-04, EC-12)
CREATE VIEW v_shift_summary AS
SELECT sh.shift_id, sh.cashier_id, u.full_name AS cashier, sh.counter_id, c.name AS counter,
       sh.opened_at, sh.closed_at, sh.opening_cash,
       COALESCE(b.bills, 0) AS bills,
       COALESCE(b.sales_total, 0) AS sales_total,
       COALESCE(cs.cash_in, 0) AS cash_sales,
       COALESCE(cr.cash_out, 0) AS cash_refunds,
       sh.opening_cash + COALESCE(cs.cash_in, 0) - COALESCE(cr.cash_out, 0) AS expected_cash,
       sh.counted_cash,
       sh.counted_cash - (sh.opening_cash + COALESCE(cs.cash_in, 0) - COALESCE(cr.cash_out, 0)) AS difference
FROM shifts sh
JOIN users u    ON u.user_id = sh.cashier_id
JOIN counters c ON c.counter_id = sh.counter_id
LEFT JOIN (SELECT shift_id, COUNT(*) AS bills, SUM(grand_total) AS sales_total
           FROM sales WHERE status = 'COMPLETED' GROUP BY shift_id) b ON b.shift_id = sh.shift_id
LEFT JOIN (SELECT s.shift_id, SUM(p.amount) AS cash_in
           FROM sales s JOIN sale_payments p ON p.sale_id = s.sale_id
           WHERE p.method_code = 'CASH' AND s.status IN ('COMPLETED', 'VOIDED')
           GROUP BY s.shift_id) cs ON cs.shift_id = sh.shift_id
LEFT JOIN (SELECT r.shift_id, SUM(f.amount) AS cash_out
           FROM sale_returns r JOIN refunds f ON f.sale_return_id = r.sale_return_id
           WHERE f.method_code = 'CASH' GROUP BY r.shift_id) cr ON cr.shift_id = sh.shift_id;

-- Loyalty tier from the last 3 months' spending (FR-CUS-03)
CREATE VIEW v_customer_tier AS
SELECT c.customer_id, c.phone, c.name,
       COALESCE(x.spend, 0) AS spend_3m,
       COALESCE((SELECT t.name FROM loyalty_tiers t
                 WHERE t.min_spend_3m <= COALESCE(x.spend, 0)
                 ORDER BY t.min_spend_3m DESC LIMIT 1), 'Regular') AS tier,
       COALESCE(pts.points, 0) AS points_balance
FROM customers c
LEFT JOIN (SELECT customer_id, SUM(grand_total) AS spend FROM sales
           WHERE status = 'COMPLETED' AND completed_at >= CURDATE() - INTERVAL 3 MONTH
           GROUP BY customer_id) x ON x.customer_id = c.customer_id
LEFT JOIN (SELECT customer_id, SUM(points_remaining) AS points FROM loyalty_point_lots
           WHERE expires_on >= CURDATE() GROUP BY customer_id) pts ON pts.customer_id = c.customer_id;

-- Things waiting for a manager (dashboard, FR-USR-06)
CREATE VIEW v_pending_approvals AS
SELECT 'MARKDOWN' AS approval_type, m.markdown_id AS ref_id, m.recommended_at AS requested_at,
       CONCAT(p.name, ': ', m.recommended_pct + 0, '% off, expires ', b.expiry_date) AS description
FROM batch_markdowns m
JOIN batches b  ON b.batch_id = m.batch_id
JOIN products p ON p.product_id = b.product_id
WHERE m.status = 'PENDING'
UNION ALL
SELECT 'STOCK_COUNT', sc.stock_count_id, sc.counted_at,
       CONCAT('Stock count by ', u.full_name, ' (', COUNT(l.batch_id), ' lines)')
FROM stock_counts sc
JOIN users u ON u.user_id = sc.counted_by
LEFT JOIN stock_count_lines l ON l.stock_count_id = sc.stock_count_id
WHERE sc.status = 'DRAFT'
GROUP BY sc.stock_count_id;

-- =====================================================================
--  PART 4 · STORED PROCEDURES
--  Each one is a single transaction: everything is saved, or nothing (BR-04).
--  Times: pass NULL to use NOW(); a value is only used when loading history.
-- =====================================================================

DELIMITER $$

-- ---------------------------------------------------------------------
--  sp_price_cart: shared by sp_checkout and sp_quote_cart, so the screen total and the
--  saved bill always agree. Fills TEMPORARY TABLE tmp_cart: unit, today's price, tax,
--  base quantity (BR-02) and the best promotion combination (FR-PRC-03/04).
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_price_cart$$
CREATE PROCEDURE sp_price_cart(IN p_lines JSON, IN p_today DATE)
BEGIN
  DECLARE v_n INT;
  -- 2. Read the cart and look up unit, price and tax for today (FR-POS-02)
  DROP TEMPORARY TABLE IF EXISTS tmp_cart, tmp_promo, tmp_fefo;
  CREATE TEMPORARY TABLE tmp_cart (
    line_no              INT PRIMARY KEY,
    product_unit_id      INT,
    quantity             DECIMAL(12,3),
    manual_discount      DECIMAL(12,2) NOT NULL DEFAULT 0,
    discount_approved_by INT,
    product_id           INT,
    category_id          INT,
    factor               DECIMAL(12,3),
    is_loose             BOOLEAN,
    unit_price           DECIMAL(12,2),
    tax_rate             DECIMAL(5,2),
    base_qty             DECIMAL(14,3),
    gross                DECIMAL(12,2),
    nonstack_best        DECIMAL(12,2) NOT NULL DEFAULT 0,
    stack_sum            DECIMAL(12,2) NOT NULL DEFAULT 0,
    promo_disc           DECIMAL(12,2) NOT NULL DEFAULT 0,
    promo_id             INT,
    est_markdown         DECIMAL(12,2) NOT NULL DEFAULT 0,   -- used by sp_quote_cart only
    available_base       DECIMAL(14,3) NOT NULL DEFAULT 0    -- used by sp_quote_cart only
  );
  INSERT INTO tmp_cart (line_no, product_unit_id, quantity, manual_discount, discount_approved_by)
  SELECT j.line_no, j.product_unit_id, j.quantity, COALESCE(j.manual_discount, 0), j.approved_by
  FROM JSON_TABLE(p_lines, '$[*]' COLUMNS (
         line_no         FOR ORDINALITY,
         product_unit_id INT           PATH '$.product_unit_id',
         quantity        DECIMAL(12,3) PATH '$.quantity',
         manual_discount DECIMAL(12,2) PATH '$.manual_discount',
         approved_by     INT           PATH '$.discount_approved_by')) AS j;

  SELECT COUNT(*) INTO v_n FROM tmp_cart;
  IF v_n = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The bill has no items';
  END IF;

  UPDATE tmp_cart c
  JOIN product_units u ON u.product_unit_id = c.product_unit_id AND u.is_active AND u.is_sellable
  JOIN products p      ON p.product_id = u.product_id AND p.is_active
  JOIN tax_classes t   ON t.tax_class_id = p.tax_class_id
  JOIN unit_prices pr  ON pr.product_unit_id = u.product_unit_id
                      AND pr.start_date <= p_today
                      AND (pr.end_date IS NULL OR pr.end_date >= p_today)
  SET c.product_id  = p.product_id,
      c.category_id = p.category_id,
      c.factor      = u.conversion_factor,
      c.is_loose    = p.is_loose,
      c.unit_price  = pr.price,
      c.tax_rate    = t.rate,
      c.base_qty    = ROUND(c.quantity * u.conversion_factor, 3),          -- BR-02
      c.gross       = ROUND(c.quantity * pr.price, 2);

  IF EXISTS (SELECT 1 FROM tmp_cart WHERE product_id IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Item not found, inactive, or has no price today (EC-11)';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_cart WHERE quantity IS NULL OR quantity <= 0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Quantity must be more than zero';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_cart WHERE NOT is_loose AND quantity <> FLOOR(quantity)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FR-PRD-05: packaged items are sold in whole numbers only';
  END IF;
  -- 3. Promotions on the product or its category / parent category (FR-PRC-03/04)
  CREATE TEMPORARY TABLE tmp_promo AS
  SELECT c.line_no, pm.promotion_id, pm.is_stackable,
         LEAST(c.gross, ROUND(CASE pm.promo_type
                                WHEN 'PERCENT' THEN c.gross * pm.value / 100
                                WHEN 'FIXED'   THEN pm.value * c.quantity
                                ELSE FLOOR(c.quantity / (pm.buy_qty + pm.get_qty)) * pm.get_qty * c.unit_price
                              END, 2)) AS disc
  FROM tmp_cart c
  JOIN categories c1      ON c1.category_id = c.category_id
  LEFT JOIN categories c2 ON c2.category_id = c1.parent_id
  JOIN promotions pm      ON pm.is_active
                         AND p_today BETWEEN pm.start_date AND pm.end_date
                         AND (pm.product_id = c.product_id
                              OR pm.category_id IN (c1.category_id, c2.category_id, c2.parent_id));

  -- Best valid combination: the best single non-stackable offer, or all stackable offers together
  UPDATE tmp_cart c
  JOIN (SELECT line_no,
               COALESCE(MAX(CASE WHEN NOT is_stackable THEN disc END), 0) AS nb,
               COALESCE(SUM(CASE WHEN is_stackable THEN disc END), 0)     AS ss
        FROM tmp_promo GROUP BY line_no) x ON x.line_no = c.line_no
  SET c.nonstack_best = x.nb,
      c.stack_sum     = x.ss,
      c.promo_disc    = LEAST(c.gross - c.manual_discount, GREATEST(x.nb, x.ss));

  UPDATE tmp_cart c
  SET c.promo_id = (SELECT p.promotion_id FROM tmp_promo p
                    WHERE p.line_no = c.line_no AND p.is_stackable = (c.stack_sum > c.nonstack_best)
                    ORDER BY p.disc DESC, p.promotion_id LIMIT 1)
  WHERE c.promo_disc > 0;
END$$

-- ---------------------------------------------------------------------
--  sp_quote_cart: live bill preview for the billing screen (nothing is saved, no locks).
--  Returns one row per line with price, promotion, estimated near-expiry markdown
--  and how much sellable stock there is.
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_quote_cart$$
CREATE PROCEDURE sp_quote_cart(IN p_lines JSON)
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    DROP TEMPORARY TABLE IF EXISTS tmp_cart, tmp_promo, tmp_fefo;
    RESIGNAL;
  END;
  CALL sp_price_cart(p_lines, CURDATE());

  -- FEFO order of the sellable batches of the products in the cart (read only)
  CREATE TEMPORARY TABLE tmp_fefo AS
  SELECT b.batch_id, b.product_id, b.qty_remaining,
         SUM(b.qty_remaining) OVER (PARTITION BY b.product_id ORDER BY b.expiry_date IS NULL, b.expiry_date, b.batch_id) AS running_total
  FROM batches b
  WHERE b.product_id IN (SELECT product_id FROM tmp_cart) AND b.qty_remaining > 0
    AND (b.expiry_date IS NULL OR b.expiry_date >= CURDATE());

  -- (a temporary table can be read only once per statement, so two updates)
  UPDATE tmp_cart c
  SET c.available_base = (SELECT COALESCE(SUM(f.qty_remaining), 0) FROM tmp_fefo f WHERE f.product_id = c.product_id);
  UPDATE tmp_cart c
  SET c.est_markdown = (SELECT COALESCE(ROUND(SUM(LEAST(f.qty_remaining, c.base_qty - (f.running_total - f.qty_remaining))
                                                  * c.unit_price / c.factor * m.approved_pct / 100), 2), 0)
                        FROM tmp_fefo f JOIN batch_markdowns m ON m.batch_id = f.batch_id AND m.status = 'APPROVED'
                        WHERE f.product_id = c.product_id AND f.running_total - f.qty_remaining < c.base_qty);

  SELECT c.line_no AS lineNo, c.product_unit_id AS unitId, c.product_id AS productId, p.code, p.name,
         u.unit_name AS unitName, p.base_unit AS baseUnit, c.is_loose AS isLoose, c.factor,
         c.quantity, c.base_qty AS baseQty, c.unit_price AS unitPrice, u.printed_price AS printedPrice, c.tax_rate AS taxRate,
         c.gross, LEAST(c.gross - c.manual_discount, c.promo_disc + c.est_markdown) AS discount,
         c.promo_disc AS promoDiscount, c.est_markdown AS markdown, pm.name AS promotion,
         c.manual_discount AS manualDiscount, c.available_base AS availableBase
  FROM tmp_cart c
  JOIN product_units u ON u.product_unit_id = c.product_unit_id
  JOIN products p      ON p.product_id = c.product_id
  LEFT JOIN promotions pm ON pm.promotion_id = c.promo_id
  ORDER BY c.line_no;

  DROP TEMPORARY TABLE IF EXISTS tmp_cart, tmp_promo, tmp_fefo;
END$$

-- ---------------------------------------------------------------------
--  sp_checkout: complete one bill (FR-POS-04, BR-01..07, EC-01..03)
--
--  p_lines    [{"product_unit_id":12,"quantity":2},
--              {"product_unit_id":40,"quantity":0.75,"manual_discount":20,"discount_approved_by":2}]
--  p_payments [{"method":"CARD","amount":500,"reference_no":"TX123"},
--              {"method":"CASH","amount":null,"amount_received":1000}]
--             amount null = "the rest of the bill" (only one payment may do this)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_checkout$$
CREATE PROCEDURE sp_checkout(
  IN  p_shift_id      INT,
  IN  p_customer_id   INT,
  IN  p_lines         JSON,
  IN  p_payments      JSON,
  IN  p_redeem_points INT,
  IN  p_sale_time     DATETIME,
  OUT p_sale_id       INT,
  OUT p_bill_no       VARCHAR(24))
BEGIN
  DECLARE v_now         DATETIME DEFAULT COALESCE(p_sale_time, NOW());
  DECLARE v_today       DATE     DEFAULT DATE(COALESCE(p_sale_time, NOW()));
  DECLARE v_cashier     INT;
  DECLARE v_counter     INT;
  DECLARE v_prefix      VARCHAR(20);
  DECLARE v_seq         INT;
  DECLARE v_n           INT;
  DECLARE v_i           INT DEFAULT 1;
  DECLARE v_line_id     INT;
  DECLARE v_product     INT;
  DECLARE v_need        DECIMAL(14,3);
  DECLARE v_got         DECIMAL(14,3);
  DECLARE v_gross       DECIMAL(12,2);
  DECLARE v_promo       DECIMAL(12,2);
  DECLARE v_manual      DECIMAL(12,2);
  DECLARE v_markdown    DECIMAL(12,2);
  DECLARE v_disc        DECIMAL(12,2);
  DECLARE v_rate        DECIMAL(5,2);
  DECLARE v_subtotal    DECIMAL(12,2);
  DECLARE v_disc_total  DECIMAL(12,2);
  DECLARE v_tax_total   DECIMAL(12,2);
  DECLARE v_grand       DECIMAL(12,2);
  DECLARE v_points_rs   DECIMAL(12,2) DEFAULT 0;
  DECLARE v_point_value DECIMAL(12,2);
  DECLARE v_per_100     DECIMAL(10,2);
  DECLARE v_pts_days    INT;
  DECLARE v_avail       INT;
  DECLARE v_open_pay    INT;
  DECLARE v_fixed       DECIMAL(12,2);
  DECLARE v_paid        DECIMAL(12,2);
  DECLARE v_earn        INT;
  DECLARE v_msg         VARCHAR(255);

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    DROP TEMPORARY TABLE IF EXISTS tmp_cart, tmp_promo, tmp_pay;
    RESIGNAL;
  END;

  SET p_sale_id = NULL, p_bill_no = NULL;

  -- 1. The cashier's shift must be open
  SELECT cashier_id, counter_id INTO v_cashier, v_counter
  FROM shifts WHERE shift_id = p_shift_id AND closed_at IS NULL;
  IF v_cashier IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Shift is not open';
  END IF;
  SET @app_user_id = v_cashier;

  SELECT CAST(setting_value AS DECIMAL(12,2)) INTO v_point_value FROM settings WHERE setting_key = 'point_value';
  SELECT CAST(setting_value AS DECIMAL(10,2)) INTO v_per_100     FROM settings WHERE setting_key = 'points_per_100';
  SELECT CAST(setting_value AS UNSIGNED)      INTO v_pts_days    FROM settings WHERE setting_key = 'points_expiry_days';

  -- 2-3. Price the cart: unit, today's price, tax, best promotions (shared with sp_quote_cart)
  DROP TEMPORARY TABLE IF EXISTS tmp_pay;
  CALL sp_price_cart(p_lines, v_today);
  SELECT COUNT(*) INTO v_n FROM tmp_cart;
  IF EXISTS (SELECT 1 FROM tmp_cart c
             LEFT JOIN users u ON u.user_id = c.discount_approved_by AND u.is_active
             LEFT JOIN roles r ON r.role_id = u.role_id
             WHERE c.manual_discount > 0 AND (r.name IS NULL OR r.name NOT IN ('Admin', 'Manager'))) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FR-USR-05: an extra discount needs a manager''s approval';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_cart WHERE manual_discount > gross) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Extra discount is more than the line amount';
  END IF;


  -- 4. Payments (read now, checked after the total is known)
  CREATE TEMPORARY TABLE tmp_pay AS
  SELECT j.pay_no, UPPER(j.method) AS method, j.amount, j.amount_received, NULLIF(j.reference_no, '') AS reference_no
  FROM JSON_TABLE(COALESCE(p_payments, JSON_ARRAY()), '$[*]' COLUMNS (
         pay_no          FOR ORDINALITY,
         method          VARCHAR(20)   PATH '$.method',
         amount          DECIMAL(12,2) PATH '$.amount',
         amount_received DECIMAL(12,2) PATH '$.amount_received',
         reference_no    VARCHAR(60)   PATH '$.reference_no')) AS j;
  IF EXISTS (SELECT 1 FROM tmp_pay WHERE method = 'POINTS') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Use the points field to pay with loyalty points';
  END IF;

  -- 5. Transaction starts: lock this cart's batch rows, always in batch_id order (NFR-02, EC-02)
  START TRANSACTION;
  BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_bid  INT;
    DECLARE cur_lock CURSOR FOR
      SELECT b.batch_id FROM batches b
      WHERE b.product_id IN (SELECT product_id FROM tmp_cart) AND b.qty_remaining > 0
      ORDER BY b.batch_id
      FOR UPDATE;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    OPEN cur_lock;
    lock_loop: LOOP
      FETCH cur_lock INTO v_bid;
      IF v_done THEN LEAVE lock_loop; END IF;
    END LOOP;
    CLOSE cur_lock;
  END;

  -- 6. The bill header. Bill number: C<counter>-<yyyymmdd>-<seq>
  SET v_prefix = CONCAT('C', v_counter, '-', DATE_FORMAT(v_today, '%Y%m%d'), '-');
  SELECT COALESCE(MAX(CAST(SUBSTRING(bill_no, CHAR_LENGTH(v_prefix) + 1) AS UNSIGNED)), 0) + 1
    INTO v_seq FROM sales WHERE bill_no LIKE CONCAT(v_prefix, '%');
  SET p_bill_no = CONCAT(v_prefix, LPAD(v_seq, 4, '0'));

  INSERT INTO sales (bill_no, shift_id, customer_id, status, created_at)
  VALUES (p_bill_no, p_shift_id, p_customer_id, 'OPEN', v_now);
  SET p_sale_id = LAST_INSERT_ID();

  -- 7. Lines: copy price and tax (BR-05), take stock by FEFO (BR-01), log movements
  WHILE v_i <= v_n DO
    SELECT product_id, base_qty, gross, promo_disc, manual_discount, tax_rate
      INTO v_product, v_need, v_gross, v_promo, v_manual, v_rate
    FROM tmp_cart WHERE line_no = v_i;

    INSERT INTO sale_lines (sale_id, product_unit_id, quantity, base_quantity, unit_price, tax_rate,
                            promotion_id, discount_amount, manual_discount, discount_approved_by,
                            tax_amount, line_total)
    SELECT p_sale_id, product_unit_id, quantity, base_qty, unit_price, tax_rate,
           promo_id, promo_disc, manual_discount, discount_approved_by,
           0, gross - promo_disc - manual_discount
    FROM tmp_cart WHERE line_no = v_i;
    SET v_line_id = LAST_INSERT_ID();

    -- FEFO: running total over unexpired batches, earliest expiry first; take only what is needed
    INSERT INTO sale_line_batches (sale_line_id, batch_id, base_quantity, unit_cost)
    SELECT v_line_id, f.batch_id,
           LEAST(f.qty_remaining, v_need - (f.running_total - f.qty_remaining)),
           f.cost_per_base_unit
    FROM (SELECT b.batch_id, b.qty_remaining, b.cost_per_base_unit,
                 SUM(b.qty_remaining) OVER (ORDER BY b.expiry_date IS NULL, b.expiry_date, b.batch_id) AS running_total
          FROM batches b
          WHERE b.product_id = v_product AND b.qty_remaining > 0
            AND (b.expiry_date IS NULL OR b.expiry_date >= v_today)) AS f       -- BR / FR-INV-04
    WHERE f.running_total - f.qty_remaining < v_need;

    SELECT COALESCE(SUM(base_quantity), 0) INTO v_got FROM sale_line_batches WHERE sale_line_id = v_line_id;
    IF v_got < v_need THEN
      SELECT CONCAT('Out of stock: ', name, ' (need ', v_need + 0, ' ', base_unit, ', have ', v_got + 0, ')')
        INTO v_msg FROM products WHERE product_id = v_product;
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
    END IF;

    UPDATE batches b
    JOIN sale_line_batches s ON s.batch_id = b.batch_id
    SET b.qty_remaining = b.qty_remaining - s.base_quantity
    WHERE s.sale_line_id = v_line_id;

    INSERT INTO stock_movements (batch_id, movement_type, quantity, sale_line_id, user_id, created_at)
    SELECT batch_id, 'SALE', -base_quantity, v_line_id, v_cashier, v_now
    FROM sale_line_batches WHERE sale_line_id = v_line_id;

    -- Approved near-expiry markdowns apply to the units taken from that batch (FR-PRC-05)
    SELECT COALESCE(ROUND(SUM(s.base_quantity * c.unit_price / c.factor * m.approved_pct / 100), 2), 0)
      INTO v_markdown
    FROM sale_line_batches s
    JOIN batch_markdowns m ON m.batch_id = s.batch_id AND m.status = 'APPROVED'
    JOIN tmp_cart c        ON c.line_no = v_i
    WHERE s.sale_line_id = v_line_id;

    -- Prices include tax: tax = total x rate / (100 + rate)
    SET v_disc = LEAST(v_gross - v_manual, v_promo + v_markdown);
    UPDATE sale_lines
    SET discount_amount = v_disc,
        line_total      = v_gross - v_disc - v_manual,
        tax_amount      = ROUND((v_gross - v_disc - v_manual) * v_rate / (100 + v_rate), 2)
    WHERE sale_line_id = v_line_id;

    SET v_i = v_i + 1;
  END WHILE;

  SELECT SUM(line_total + discount_amount + manual_discount), SUM(discount_amount + manual_discount),
         SUM(tax_amount), SUM(line_total)
    INTO v_subtotal, v_disc_total, v_tax_total, v_grand
  FROM sale_lines WHERE sale_id = p_sale_id;

  -- 8. Loyalty points used, oldest lot first (BR-14)
  IF COALESCE(p_redeem_points, 0) > 0 THEN
    IF p_customer_id IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only a registered customer can use points';
    END IF;
    SELECT COALESCE(SUM(points_remaining), 0) INTO v_avail
    FROM loyalty_point_lots
    WHERE customer_id = p_customer_id AND expires_on >= v_today AND points_remaining > 0
    FOR UPDATE;
    IF v_avail < p_redeem_points THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not enough loyalty points';
    END IF;
    SET v_points_rs = ROUND(p_redeem_points * v_point_value, 2);
    IF v_points_rs > v_grand THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Points are worth more than the bill';
    END IF;
    INSERT INTO loyalty_redemptions (sale_id, lot_id, points)
    SELECT p_sale_id, f.lot_id, LEAST(f.points_remaining, p_redeem_points - (f.running_total - f.points_remaining))
    FROM (SELECT lot_id, points_remaining,
                 SUM(points_remaining) OVER (ORDER BY expires_on, lot_id) AS running_total
          FROM loyalty_point_lots
          WHERE customer_id = p_customer_id AND expires_on >= v_today AND points_remaining > 0) AS f
    WHERE f.running_total - f.points_remaining < p_redeem_points;
    UPDATE loyalty_point_lots l
    JOIN loyalty_redemptions r ON r.lot_id = l.lot_id
    SET l.points_remaining = l.points_remaining - r.points
    WHERE r.sale_id = p_sale_id;
    INSERT INTO sale_payments (sale_id, method_code, amount, created_at)
    VALUES (p_sale_id, 'POINTS', v_points_rs, v_now);
  END IF;

  -- 9. Payments must add up to the bill (BR-07, FR-PAY-01..03)
  SELECT SUM(amount IS NULL), COALESCE(SUM(amount), 0) INTO v_open_pay, v_fixed FROM tmp_pay;
  IF COALESCE(v_open_pay, 0) > 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only one payment can be "rest of the bill"';
  END IF;
  UPDATE tmp_pay SET amount = v_grand - v_points_rs - v_fixed WHERE amount IS NULL;
  DELETE FROM tmp_pay WHERE amount = 0;
  IF EXISTS (SELECT 1 FROM tmp_pay WHERE amount < 0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payments are more than the bill total';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_pay WHERE method = 'CASH' AND amount_received < amount) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cash received is less than the cash amount';
  END IF;

  INSERT INTO sale_payments (sale_id, method_code, amount, amount_received, change_given, reference_no, created_at)
  SELECT p_sale_id, method, amount,
         IF(method = 'CASH', COALESCE(amount_received, amount), NULL),
         IF(method = 'CASH', COALESCE(amount_received, amount) - amount, NULL),
         reference_no, v_now
  FROM tmp_pay ORDER BY pay_no;

  SELECT COALESCE(SUM(amount), 0) INTO v_paid FROM sale_payments WHERE sale_id = p_sale_id;
  IF v_paid <> v_grand THEN
    SET v_msg = CONCAT('BR-07: payments (Rs ', v_paid, ') must equal the bill total (Rs ', v_grand, ')');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- 10. Points earned on the amount paid with money (FR-CUS-02)
  IF p_customer_id IS NOT NULL THEN
    SET v_earn = FLOOR((v_grand - v_points_rs) / 100 * v_per_100);
    IF v_earn > 0 THEN
      INSERT INTO loyalty_point_lots (customer_id, sale_id, points_earned, points_remaining, earned_on, expires_on)
      VALUES (p_customer_id, p_sale_id, v_earn, v_earn, v_today, v_today + INTERVAL v_pts_days DAY);
    END IF;
  END IF;

  -- 11. Complete the bill
  UPDATE sales
  SET subtotal = v_subtotal, discount_total = v_disc_total, tax_total = v_tax_total,
      grand_total = v_grand, status = 'COMPLETED', completed_at = v_now
  WHERE sale_id = p_sale_id;

  INSERT INTO activity_log (user_id, action, entity, entity_id, details, created_at)
  VALUES (v_cashier, 'SALE', 'sales', p_sale_id, JSON_OBJECT('bill_no', p_bill_no, 'total', v_grand), v_now);

  COMMIT;
  DROP TEMPORARY TABLE IF EXISTS tmp_cart, tmp_promo, tmp_pay;
END$$

-- ---------------------------------------------------------------------
--  sp_create_po: a purchase order sent to a supplier (FR-PUR-02)
--  p_lines [{"product_unit_id":5,"qty":10,"unit_cost":null}]   cost NULL = supplier's agreed cost
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_create_po$$
CREATE PROCEDURE sp_create_po(
  IN  p_supplier_id INT,
  IN  p_user_id     INT,
  IN  p_lines       JSON,
  IN  p_order_date  DATE,
  OUT p_po_id       INT)
BEGIN
  DECLARE v_date DATE DEFAULT COALESCE(p_order_date, CURDATE());
  DECLARE v_lead INT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT lead_time_days INTO v_lead FROM suppliers WHERE supplier_id = p_supplier_id AND is_active;
  IF v_lead IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Supplier not found or inactive';
  END IF;
  SET @app_user_id = p_user_id;

  START TRANSACTION;
  INSERT INTO purchase_orders (supplier_id, created_by, order_date, expected_date, status)
  VALUES (p_supplier_id, p_user_id, v_date, v_date + INTERVAL v_lead DAY, 'SENT');
  SET p_po_id = LAST_INSERT_ID();

  INSERT INTO po_lines (po_id, product_unit_id, qty_ordered, unit_cost)
  SELECT p_po_id, j.product_unit_id, j.qty, COALESCE(j.unit_cost, sp.unit_cost)
  FROM JSON_TABLE(p_lines, '$[*]' COLUMNS (
         product_unit_id INT           PATH '$.product_unit_id',
         qty             DECIMAL(14,3) PATH '$.qty',
         unit_cost       DECIMAL(12,2) PATH '$.unit_cost')) AS j
  JOIN product_units u ON u.product_unit_id = j.product_unit_id
  LEFT JOIN supplier_products sp ON sp.supplier_id = p_supplier_id AND sp.product_id = u.product_id;
  IF ROW_COUNT() <> JSON_LENGTH(p_lines) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unknown product unit on the purchase order';
  END IF;

  INSERT INTO activity_log (user_id, action, entity, entity_id, created_at)
  VALUES (p_user_id, 'PO_CREATED', 'purchase_orders', p_po_id, v_date);
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_receive_grn: record a delivery; accepted quantity becomes a new batch (FR-PUR-03/04, EC-08)
--  p_lines [{"po_line_id":7,"qty_received":80,"qty_accepted":75,
--            "rejection_reason":"Damaged","expiry_date":"2026-12-31"}]
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_receive_grn$$
CREATE PROCEDURE sp_receive_grn(
  IN  p_po_id       INT,
  IN  p_user_id     INT,
  IN  p_invoice_no  VARCHAR(40),
  IN  p_lines       JSON,
  IN  p_received_at DATETIME,
  OUT p_grn_id      INT)
BEGIN
  DECLARE v_now    DATETIME DEFAULT COALESCE(p_received_at, NOW());
  DECLARE v_status VARCHAR(20);
  DECLARE v_open   INT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SET @app_user_id = p_user_id;
  START TRANSACTION;

  SELECT status INTO v_status FROM purchase_orders WHERE po_id = p_po_id FOR UPDATE;
  IF v_status IS NULL OR v_status NOT IN ('SENT', 'PARTIAL') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only a SENT or PARTIAL purchase order can be received';
  END IF;

  INSERT INTO grns (po_id, supplier_invoice_no, received_by, received_at)
  VALUES (p_po_id, p_invoice_no, p_user_id, v_now);
  SET p_grn_id = LAST_INSERT_ID();

  INSERT INTO grn_lines (grn_id, po_line_id, qty_received, qty_accepted, rejection_reason, expiry_date, unit_cost)
  SELECT p_grn_id, j.po_line_id, j.qty_received, COALESCE(j.qty_accepted, j.qty_received),
         j.reason, j.expiry_date, pl.unit_cost
  FROM JSON_TABLE(p_lines, '$[*]' COLUMNS (
         po_line_id   INT           PATH '$.po_line_id',
         qty_received DECIMAL(14,3) PATH '$.qty_received',
         qty_accepted DECIMAL(14,3) PATH '$.qty_accepted',
         reason       VARCHAR(120)  PATH '$.rejection_reason',
         expiry_date  DATE          PATH '$.expiry_date')) AS j
  JOIN po_lines pl ON pl.po_line_id = j.po_line_id AND pl.po_id = p_po_id;
  IF ROW_COUNT() <> JSON_LENGTH(p_lines) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A delivered line does not belong to this purchase order';
  END IF;

  IF EXISTS (SELECT 1 FROM po_lines pl
             JOIN (SELECT gl.po_line_id, SUM(gl.qty_received) AS received
                   FROM grn_lines gl JOIN grns g ON g.grn_id = gl.grn_id
                   WHERE g.po_id = p_po_id GROUP BY gl.po_line_id) r ON r.po_line_id = pl.po_line_id
             WHERE r.received > pl.qty_ordered) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Received quantity is more than ordered';
  END IF;

  -- Purchase units are converted to base units (FR-PRD-06): 1 sack of 50 kg = 50000 g
  INSERT INTO batches (product_id, grn_line_id, expiry_date, cost_per_base_unit, qty_received, qty_remaining, received_at)
  SELECT u.product_id, gl.grn_line_id, gl.expiry_date,
         ROUND(gl.unit_cost / u.conversion_factor, 4),
         gl.qty_accepted * u.conversion_factor, gl.qty_accepted * u.conversion_factor, v_now
  FROM grn_lines gl
  JOIN po_lines pl     ON pl.po_line_id = gl.po_line_id
  JOIN product_units u ON u.product_unit_id = pl.product_unit_id
  WHERE gl.grn_id = p_grn_id AND gl.qty_accepted > 0;

  INSERT INTO stock_movements (batch_id, movement_type, quantity, grn_line_id, user_id, created_at)
  SELECT b.batch_id, 'PURCHASE', b.qty_received, b.grn_line_id, p_user_id, v_now
  FROM batches b JOIN grn_lines gl ON gl.grn_line_id = b.grn_line_id
  WHERE gl.grn_id = p_grn_id;

  SELECT COUNT(*) INTO v_open
  FROM po_lines pl
  LEFT JOIN (SELECT gl.po_line_id, SUM(gl.qty_received) AS received
             FROM grn_lines gl JOIN grns g ON g.grn_id = gl.grn_id
             WHERE g.po_id = p_po_id GROUP BY gl.po_line_id) r ON r.po_line_id = pl.po_line_id
  WHERE pl.po_id = p_po_id AND COALESCE(r.received, 0) < pl.qty_ordered;
  UPDATE purchase_orders SET status = IF(v_open = 0, 'RECEIVED', 'PARTIAL') WHERE po_id = p_po_id;

  INSERT INTO activity_log (user_id, action, entity, entity_id, created_at)
  VALUES (p_user_id, 'GRN_RECEIVED', 'grns', p_grn_id, v_now);
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_process_return: customer return against the original bill (FR-RET-01..05, BR-08/09, EC-07)
--  p_lines [{"sale_line_id":10,"quantity":1,"condition":"RESELLABLE"}]   quantity in selling units
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_process_return$$
CREATE PROCEDURE sp_process_return(
  IN  p_sale_id       INT,
  IN  p_shift_id      INT,
  IN  p_user_id       INT,
  IN  p_reason        VARCHAR(200),
  IN  p_lines         JSON,
  IN  p_refund_method VARCHAR(20),
  IN  p_reference_no  VARCHAR(60),
  IN  p_approved_by   INT,
  IN  p_return_time   DATETIME,
  OUT p_return_id     INT)
BEGIN
  DECLARE v_now        DATETIME DEFAULT COALESCE(p_return_time, NOW());
  DECLARE v_status     VARCHAR(20);
  DECLARE v_done_at    DATETIME;
  DECLARE v_days       INT;
  DECLARE v_limit      DECIMAL(12,2);
  DECLARE v_n          INT;
  DECLARE v_i          INT DEFAULT 1;
  DECLARE v_sl         INT;
  DECLARE v_qty        DECIMAL(12,3);
  DECLARE v_cond       VARCHAR(12);
  DECLARE v_base       DECIMAL(14,3);
  DECLARE v_line_base  DECIMAL(14,3);
  DECLARE v_line_qty   DECIMAL(12,3);
  DECLARE v_line_total DECIMAL(12,2);
  DECLARE v_max_before INT;
  DECLARE v_got        DECIMAL(14,3);
  DECLARE v_total      DECIMAL(12,2);
  DECLARE v_damaged    INT;
  DECLARE v_lock       INT;
  DECLARE v_msg        VARCHAR(255);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    DROP TEMPORARY TABLE IF EXISTS tmp_ret;
    RESIGNAL;
  END;

  SELECT status, completed_at INTO v_status, v_done_at FROM sales WHERE sale_id = p_sale_id;
  IF v_status IS NULL OR v_status <> 'COMPLETED' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only a completed bill can be returned';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM shifts WHERE shift_id = p_shift_id AND closed_at IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Shift is not open';
  END IF;
  SELECT CAST(setting_value AS UNSIGNED) INTO v_days FROM settings WHERE setting_key = 'return_days';
  IF DATEDIFF(DATE(v_now), DATE(v_done_at)) > v_days THEN
    SET v_msg = CONCAT('FR-RET-04: returns are accepted within ', v_days, ' days of purchase');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  SET @app_user_id = p_user_id;

  DROP TEMPORARY TABLE IF EXISTS tmp_ret;
  CREATE TEMPORARY TABLE tmp_ret AS
  SELECT j.line_no, j.sale_line_id, j.quantity, UPPER(COALESCE(j.cond, 'RESELLABLE')) AS cond
  FROM JSON_TABLE(p_lines, '$[*]' COLUMNS (
         line_no      FOR ORDINALITY,
         sale_line_id INT           PATH '$.sale_line_id',
         quantity     DECIMAL(12,3) PATH '$.quantity',
         cond         VARCHAR(12)   PATH '$.condition')) AS j;
  SELECT COUNT(*) INTO v_n FROM tmp_ret;
  IF v_n = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No items to return';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_ret r
             LEFT JOIN sale_lines sl ON sl.sale_line_id = r.sale_line_id AND sl.sale_id = p_sale_id
             WHERE sl.sale_line_id IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FR-RET-01: this item is not on the original bill';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_ret WHERE cond NOT IN ('RESELLABLE', 'DAMAGED') OR quantity IS NULL OR quantity <= 0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Each line needs a quantity above zero and condition RESELLABLE or DAMAGED';
  END IF;
  IF EXISTS (SELECT 1 FROM tmp_ret r
             JOIN sale_lines sl       ON sl.sale_line_id = r.sale_line_id
             JOIN product_units u     ON u.product_unit_id = sl.product_unit_id
             JOIN products p          ON p.product_id = u.product_id
             JOIN v_category_paths cp ON cp.category_id = p.category_id
             WHERE NOT cp.returnable) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FR-RET-04: items from this category cannot be returned';
  END IF;
  SELECT reason_code_id INTO v_damaged FROM reason_codes WHERE code = 'DAMAGED';

  START TRANSACTION;
  INSERT INTO sale_returns (sale_id, shift_id, processed_by, approved_by, reason, created_at)
  VALUES (p_sale_id, p_shift_id, p_user_id, p_approved_by, COALESCE(p_reason, 'Customer return'), v_now);
  SET p_return_id = LAST_INSERT_ID();

  WHILE v_i <= v_n DO
    SELECT r.sale_line_id, r.quantity, r.cond, sl.base_quantity, sl.quantity, sl.line_total
      INTO v_sl, v_qty, v_cond, v_line_base, v_line_qty, v_line_total
    FROM tmp_ret r JOIN sale_lines sl ON sl.sale_line_id = r.sale_line_id
    WHERE r.line_no = v_i;
    SET v_base = ROUND(v_qty * v_line_base / v_line_qty, 3);

    SELECT COUNT(*) INTO v_lock FROM batches
    WHERE batch_id IN (SELECT batch_id FROM sale_line_batches WHERE sale_line_id = v_sl)
    FOR UPDATE;
    SELECT COALESCE(MAX(sale_return_line_id), 0) INTO v_max_before FROM sale_return_lines;

    -- Split over the batches this line came from, minus earlier returns.
    -- Refund = share of the price actually paid, including its discount (BR-09)
    INSERT INTO sale_return_lines (sale_return_id, sale_line_id, batch_id, base_quantity, refund_amount, item_condition)
    SELECT p_return_id, v_sl, f.batch_id,
           LEAST(f.avail, v_base - (f.running_total - f.avail)),
           ROUND(LEAST(f.avail, v_base - (f.running_total - f.avail)) * v_line_total / v_line_base, 2),
           v_cond
    FROM (SELECT s.batch_id, s.base_quantity - COALESCE(r.done, 0) AS avail,
                 SUM(s.base_quantity - COALESCE(r.done, 0)) OVER (ORDER BY s.batch_id DESC) AS running_total
          FROM sale_line_batches s
          LEFT JOIN (SELECT batch_id, SUM(base_quantity) AS done FROM sale_return_lines
                     WHERE sale_line_id = v_sl GROUP BY batch_id) r ON r.batch_id = s.batch_id
          WHERE s.sale_line_id = v_sl) AS f
    WHERE f.avail > 0 AND f.running_total - f.avail < v_base;

    SELECT COALESCE(SUM(base_quantity), 0) INTO v_got FROM sale_return_lines
    WHERE sale_return_id = p_return_id AND sale_line_id = v_sl AND sale_return_line_id > v_max_before;
    IF v_got < v_base THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BR-08: cannot return more than was bought on this bill';
    END IF;

    INSERT INTO stock_movements (batch_id, movement_type, quantity, sale_return_line_id, user_id, created_at)
    SELECT batch_id, 'CUSTOMER_RETURN', base_quantity, sale_return_line_id, p_user_id, v_now
    FROM sale_return_lines
    WHERE sale_return_id = p_return_id AND sale_line_id = v_sl AND sale_return_line_id > v_max_before;

    IF v_cond = 'RESELLABLE' THEN
      -- back on the shelf, in its original batch (FR-RET-03)
      UPDATE batches b
      JOIN sale_return_lines r ON r.batch_id = b.batch_id
      SET b.qty_remaining = b.qty_remaining + r.base_quantity
      WHERE r.sale_return_id = p_return_id AND r.sale_line_id = v_sl AND r.sale_return_line_id > v_max_before;
    ELSE
      -- damaged: comes in and is written off at once, so the loss is recorded
      INSERT INTO stock_movements (batch_id, movement_type, quantity, sale_return_line_id, reason_code_id, note, user_id, created_at)
      SELECT batch_id, 'DAMAGE', -base_quantity, sale_return_line_id, v_damaged, 'Damaged customer return', p_user_id, v_now
      FROM sale_return_lines
      WHERE sale_return_id = p_return_id AND sale_line_id = v_sl AND sale_return_line_id > v_max_before;
    END IF;

    SET v_i = v_i + 1;
  END WHILE;

  SELECT COALESCE(SUM(refund_amount), 0) INTO v_total FROM sale_return_lines WHERE sale_return_id = p_return_id;
  SELECT CAST(setting_value AS DECIMAL(12,2)) INTO v_limit FROM settings WHERE setting_key = 'refund_approval_limit';
  IF v_total > v_limit AND NOT EXISTS (
       SELECT 1 FROM users u JOIN roles r ON r.role_id = u.role_id
       WHERE u.user_id = p_approved_by AND u.is_active AND r.name IN ('Admin', 'Manager')) THEN
    SET v_msg = CONCAT('FR-USR-05: refunds above Rs ', v_limit, ' need a manager''s approval');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  IF v_total > 0 THEN
    INSERT INTO refunds (sale_return_id, method_code, amount, reference_no, created_at)
    VALUES (p_return_id, COALESCE(p_refund_method, 'CASH'), v_total, p_reference_no, v_now);
  END IF;

  INSERT INTO activity_log (user_id, action, entity, entity_id, details, created_at)
  VALUES (p_user_id, 'REFUND', 'sale_returns', p_return_id, JSON_OBJECT('sale_id', p_sale_id, 'amount', v_total), v_now);
  COMMIT;
  DROP TEMPORARY TABLE IF EXISTS tmp_ret;
END$$

-- ---------------------------------------------------------------------
--  sp_close_shift: counted cash vs expected cash (FR-PAY-04, EC-12, FR-ALR-04)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_close_shift$$
CREATE PROCEDURE sp_close_shift(IN p_shift_id INT, IN p_counted_cash DECIMAL(12,2), IN p_close_time DATETIME)
BEGIN
  DECLARE v_now      DATETIME DEFAULT COALESCE(p_close_time, NOW());
  DECLARE v_cashier  INT;
  DECLARE v_expected DECIMAL(12,2);
  DECLARE v_diff     DECIMAL(12,2);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT cashier_id INTO v_cashier FROM shifts WHERE shift_id = p_shift_id AND closed_at IS NULL;
  IF v_cashier IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Shift is not open';
  END IF;
  SET @app_user_id = v_cashier;

  START TRANSACTION;
  SELECT expected_cash INTO v_expected FROM v_shift_summary WHERE shift_id = p_shift_id;
  UPDATE shifts SET closed_at = v_now, counted_cash = p_counted_cash WHERE shift_id = p_shift_id;
  SET v_diff = p_counted_cash - v_expected;
  IF v_diff <> 0 THEN
    INSERT INTO alerts (alert_type, severity, message, user_id, shift_id, created_at)
    VALUES ('CASH_SHORT', IF(v_diff < 0, 'WARNING', 'INFO'),
            CONCAT(IF(v_diff < 0, 'Cash shortage of Rs ', 'Cash excess of Rs '), ABS(v_diff), ' at shift close'),
            v_cashier, p_shift_id, v_now);
  END IF;
  INSERT INTO activity_log (user_id, action, entity, entity_id, details, created_at)
  VALUES (v_cashier, 'SHIFT_CLOSE', 'shifts', p_shift_id,
          JSON_OBJECT('expected', v_expected, 'counted', p_counted_cash, 'difference', v_diff), v_now);
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_write_off: damaged, expired or missing stock (FR-INV-06)
--  p_reason_code: DAMAGED, EXPIRED or MISSING
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_write_off$$
CREATE PROCEDURE sp_write_off(
  IN p_batch_id    INT,
  IN p_base_qty    DECIMAL(14,3),
  IN p_reason_code VARCHAR(30),
  IN p_user_id     INT,
  IN p_note        VARCHAR(200),
  IN p_time        DATETIME)
BEGIN
  DECLARE v_now    DATETIME DEFAULT COALESCE(p_time, NOW());
  DECLARE v_reason INT;
  DECLARE v_qty    DECIMAL(14,3);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT reason_code_id INTO v_reason FROM reason_codes WHERE code = p_reason_code AND applies_to = 'WRITE_OFF';
  IF v_reason IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unknown write-off reason';
  END IF;
  SET @app_user_id = p_user_id;

  START TRANSACTION;
  SELECT qty_remaining INTO v_qty FROM batches WHERE batch_id = p_batch_id FOR UPDATE;
  IF v_qty IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Batch not found';
  END IF;
  IF p_base_qty <= 0 OR p_base_qty > v_qty THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Write-off quantity must be between 0 and the batch stock';
  END IF;
  UPDATE batches SET qty_remaining = qty_remaining - p_base_qty WHERE batch_id = p_batch_id;
  INSERT INTO stock_movements (batch_id, movement_type, quantity, reason_code_id, note, user_id, created_at)
  VALUES (p_batch_id, IF(p_reason_code = 'EXPIRED', 'EXPIRY', 'DAMAGE'), -p_base_qty, v_reason, p_note, p_user_id, v_now);
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_post_stock_count: post an approved physical count as adjustments (FR-INV-05, FR-ALR-04)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_post_stock_count$$
CREATE PROCEDURE sp_post_stock_count(IN p_stock_count_id INT, IN p_approved_by INT, IN p_time DATETIME)
BEGIN
  DECLARE v_now    DATETIME DEFAULT COALESCE(p_time, NOW());
  DECLARE v_status VARCHAR(20);
  DECLARE v_reason INT;
  DECLARE v_alert  DECIMAL(12,2);
  DECLARE v_lock   INT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  IF NOT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.role_id = u.role_id
                 WHERE u.user_id = p_approved_by AND u.is_active AND r.name IN ('Admin', 'Manager')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only a manager can approve a stock count';
  END IF;
  SELECT reason_code_id INTO v_reason FROM reason_codes WHERE code = 'COUNT_DIFF';
  SELECT CAST(setting_value AS DECIMAL(12,2)) INTO v_alert FROM settings WHERE setting_key = 'count_diff_alert_value';
  SET @app_user_id = p_approved_by;

  START TRANSACTION;
  SELECT status INTO v_status FROM stock_counts WHERE stock_count_id = p_stock_count_id FOR UPDATE;
  IF v_status IS NULL OR v_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only a DRAFT stock count can be posted';
  END IF;
  SELECT COUNT(*) INTO v_lock FROM batches
  WHERE batch_id IN (SELECT batch_id FROM stock_count_lines WHERE stock_count_id = p_stock_count_id)
  FOR UPDATE;

  UPDATE batches b
  JOIN stock_count_lines l ON l.batch_id = b.batch_id
  SET b.qty_remaining = b.qty_remaining + (l.counted_qty - l.system_qty)
  WHERE l.stock_count_id = p_stock_count_id AND l.counted_qty <> l.system_qty;

  INSERT INTO stock_movements (batch_id, movement_type, quantity, stock_count_id, reason_code_id, note, user_id, created_at)
  SELECT batch_id, 'ADJUSTMENT', counted_qty - system_qty, p_stock_count_id, v_reason, 'Physical count', p_approved_by, v_now
  FROM stock_count_lines
  WHERE stock_count_id = p_stock_count_id AND counted_qty <> system_qty;

  UPDATE stock_counts SET status = 'POSTED', approved_by = p_approved_by, approved_at = v_now
  WHERE stock_count_id = p_stock_count_id;

  INSERT INTO alerts (alert_type, severity, message, product_id, batch_id, user_id, created_at)
  SELECT 'COUNT_DIFF', 'WARNING',
         CONCAT('Count difference of ', l.counted_qty - l.system_qty + 0, ' ', p.base_unit, ' on ', p.name,
                ' (Rs ', ROUND(ABS((l.counted_qty - l.system_qty) * b.cost_per_base_unit)), ')'),
         b.product_id, b.batch_id, sc.counted_by, v_now
  FROM stock_count_lines l
  JOIN batches b      ON b.batch_id = l.batch_id
  JOIN products p     ON p.product_id = b.product_id
  JOIN stock_counts sc ON sc.stock_count_id = l.stock_count_id
  WHERE l.stock_count_id = p_stock_count_id
    AND ABS((l.counted_qty - l.system_qty) * b.cost_per_base_unit) >= v_alert;

  INSERT INTO activity_log (user_id, action, entity, entity_id, created_at)
  VALUES (p_approved_by, 'STOCK_COUNT_POSTED', 'stock_counts', p_stock_count_id, v_now);
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_set_price: a new price from a date; the old price period is closed (FR-PRC-01, BR-06)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_set_price$$
CREATE PROCEDURE sp_set_price(IN p_unit_id INT, IN p_price DECIMAL(12,2), IN p_start DATE, IN p_user_id INT)
BEGIN
  DECLARE v_start DATE DEFAULT COALESCE(p_start, CURDATE());
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
  SET @app_user_id = p_user_id;

  START TRANSACTION;
  IF EXISTS (SELECT 1 FROM unit_prices WHERE product_unit_id = p_unit_id AND start_date >= v_start FOR UPDATE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A price already starts on or after this date';
  END IF;
  UPDATE unit_prices SET end_date = v_start - INTERVAL 1 DAY
  WHERE product_unit_id = p_unit_id AND end_date IS NULL;
  INSERT INTO unit_prices (product_unit_id, price, start_date, set_by)
  VALUES (p_unit_id, p_price, v_start, p_user_id);
  INSERT INTO activity_log (user_id, action, entity, entity_id, details, created_at)
  VALUES (p_user_id, 'PRICE_CHANGE', 'product_units', p_unit_id, JSON_OBJECT('price', p_price, 'from', v_start), NOW());
  COMMIT;
END$$

-- ---------------------------------------------------------------------
--  sp_expire_points: points older than the expiry period are removed (BR-14)
-- ---------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_expire_points$$
CREATE PROCEDURE sp_expire_points(IN p_date DATE)
BEGIN
  UPDATE loyalty_point_lots SET points_remaining = 0
  WHERE expires_on < COALESCE(p_date, CURDATE()) AND points_remaining > 0;
END$$

DELIMITER ;
