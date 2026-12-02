# Phase 2 — Database Design

Grocery Mart Management System · CS2134 · MySQL 8.0

This document is the **blueprint** for Phase 3. Phase 3 turns it into `database/schema.sql`.
Visual version: open [`er-diagram.html`](er-diagram.html) in a browser.

---

## 1. How to read this

| Symbol | Meaning |
|--------|---------|
| **PK** | Primary key: identifies one row |
| **FK** | Foreign key: points to a row in another table |
| **UK** | Unique: no two rows can have the same value |
| `\|\|--o{` | One to many (one category has many products) |
| `\|\|--\|{` | One to one-or-more (a sale has at least one line) |
| `\|o--o{` | Optional one to many (a sale may or may not have a customer) |

**Naming rules:** table names are plural `snake_case`; every PK is `<thing>_id`.
**Data types:** money is `DECIMAL(12,2)`, quantities are `DECIMAL(14,3)`, cost per base unit is `DECIMAL(12,4)`. We never use FLOAT (NFR-01).

---

## 2. The big picture

47 tables in 8 modules:

| # | Module | Tables | SRS |
|---|--------|--------|-----|
| A | Users & access | roles, permissions, role_permissions, users, counters, settings, activity_log, audit_log | 3.1 |
| B | Products & pricing | categories, tax_classes, products, product_units, unit_prices, promotions | 3.2, 3.8 |
| C | Inventory | batches, stock_movements, reason_codes, stock_counts, stock_count_lines, markdown_rules, batch_markdowns | 3.3 |
| D | Suppliers & purchasing | suppliers, supplier_products, purchase_orders, po_lines, grns, grn_lines, supplier_returns, supplier_return_lines, supplier_payments | 3.4, 3.10 |
| E | Point of sale | shifts, payment_methods, sales, sale_lines, sale_line_batches, sale_payments | 3.5, 3.6 |
| F | Returns | sale_returns, sale_return_lines, refunds | 3.7 |
| G | Customers & loyalty | customers, loyalty_tiers, loyalty_point_lots, loyalty_redemptions | 3.9 |
| H | Finance, alerts, seasons | expense_categories, expenses, alerts, seasonal_events | 3.10, 3.11, 3.12 |

**The key idea: how one sale flows through the database**

```
product_units (barcode) ──► sale_lines ──► sale_line_batches ──► batches (FEFO, stock goes down)
                                │                                     │
                                ▼                                     ▼
                        sales ◄── sale_payments               stock_movements (log)
```

---

## 3. ER diagrams

### A. Users & access

```mermaid
erDiagram
    roles ||--o{ users : "has"
    roles ||--o{ role_permissions : "grants"
    permissions ||--o{ role_permissions : "granted in"
    users ||--o{ activity_log : "does"
    users ||--o{ audit_log : "changes"
    roles {
        int role_id PK
        varchar name UK
    }
    permissions {
        int permission_id PK
        varchar code UK
        varchar description
    }
    role_permissions {
        int role_id PK, FK
        int permission_id PK, FK
    }
    users {
        int user_id PK
        varchar username UK
        varchar password_hash
        varchar full_name
        int role_id FK
        bool is_active
    }
    counters {
        int counter_id PK
        varchar name UK
        bool is_active
    }
    settings {
        varchar setting_key PK
        varchar setting_value
    }
    activity_log {
        bigint log_id PK
        int user_id FK
        varchar action
        json details
        datetime created_at
    }
    audit_log {
        bigint audit_id PK
        varchar table_name
        bigint record_id
        json old_value
        json new_value
        int user_id FK
        datetime changed_at
    }
```

### B. Products & pricing

```mermaid
erDiagram
    categories ||--o{ categories : "parent of"
    categories ||--o{ products : "contains"
    tax_classes ||--o{ products : "taxes"
    products ||--|{ product_units : "sold as"
    product_units ||--o{ unit_prices : "priced over time"
    products |o--o{ promotions : "promoted"
    categories |o--o{ promotions : "promoted"
    categories {
        int category_id PK
        int parent_id FK
        varchar name
        bool is_returnable
        bool is_active
    }
    tax_classes {
        int tax_class_id PK
        varchar name UK
        decimal rate
    }
    products {
        int product_id PK
        varchar code UK
        varchar name
        varchar brand
        int category_id FK
        int tax_class_id FK
        enum base_unit "g, ml, pc"
        bool is_loose
        decimal reorder_level
        decimal safety_stock
        decimal target_stock
        bool is_active
    }
    product_units {
        int product_unit_id PK
        int product_id FK
        varchar unit_name
        decimal conversion_factor
        varchar barcode UK
        varchar internal_code UK
        decimal printed_price
        bool is_active
    }
    unit_prices {
        int price_id PK
        int product_unit_id FK
        decimal price
        date start_date
        date end_date
    }
    promotions {
        int promotion_id PK
        varchar name
        enum promo_type
        decimal value
        int buy_qty
        int get_qty
        int product_id FK
        int category_id FK
        date start_date
        date end_date
        bool is_stackable
    }
```

### C. Inventory

```mermaid
erDiagram
    products ||--o{ batches : "stocked in"
    grn_lines ||--o| batches : "creates"
    batches ||--o{ stock_movements : "changed by"
    reason_codes |o--o{ stock_movements : "explains"
    users ||--o{ stock_movements : "records"
    stock_counts ||--|{ stock_count_lines : "contains"
    batches ||--o{ stock_count_lines : "counted in"
    batches ||--o{ batch_markdowns : "marked down"
    batches {
        int batch_id PK
        int product_id FK
        int grn_line_id FK, UK
        date expiry_date
        decimal cost_per_base_unit
        decimal qty_received
        decimal qty_remaining
        datetime received_at
    }
    stock_movements {
        bigint movement_id PK
        int batch_id FK
        enum movement_type
        decimal quantity "+ in / - out"
        int reason_code_id FK
        int user_id FK
        datetime created_at
    }
    reason_codes {
        int reason_code_id PK
        varchar code UK
        enum applies_to
    }
    stock_counts {
        int stock_count_id PK
        int counted_by FK
        int approved_by FK
        enum status
    }
    stock_count_lines {
        int stock_count_id PK, FK
        int batch_id PK, FK
        decimal system_qty
        decimal counted_qty
    }
    markdown_rules {
        int rule_id PK
        int days_left_from
        int days_left_to
        decimal discount_pct
    }
    batch_markdowns {
        int markdown_id PK
        int batch_id FK
        decimal recommended_pct
        decimal approved_pct
        enum status
        int approved_by FK
    }
```

### D. Suppliers & purchasing

```mermaid
erDiagram
    suppliers ||--o{ supplier_products : "supplies"
    products ||--o{ supplier_products : "supplied by"
    suppliers ||--o{ purchase_orders : "receives"
    purchase_orders ||--|{ po_lines : "contains"
    product_units ||--o{ po_lines : "ordered as"
    purchase_orders ||--o{ grns : "delivered in"
    grns ||--|{ grn_lines : "contains"
    po_lines ||--o{ grn_lines : "received in"
    suppliers ||--o{ supplier_returns : "gets back"
    supplier_returns ||--|{ supplier_return_lines : "contains"
    batches ||--o{ supplier_return_lines : "returned from"
    suppliers ||--o{ supplier_payments : "paid by"
    suppliers {
        int supplier_id PK
        varchar name UK
        varchar contact_person
        varchar phone
        int payment_terms_days
        int lead_time_days
        bool is_active
    }
    supplier_products {
        int supplier_id PK, FK
        int product_id PK, FK
        int purchase_unit_id FK
        decimal unit_cost
        decimal min_order_qty
        decimal max_order_qty
    }
    purchase_orders {
        int po_id PK
        int supplier_id FK
        int created_by FK
        date order_date
        date expected_date
        enum status
    }
    po_lines {
        int po_line_id PK
        int po_id FK
        int product_unit_id FK
        decimal qty_ordered
        decimal unit_cost
    }
    grns {
        int grn_id PK
        int po_id FK
        varchar supplier_invoice_no
        int received_by FK
        datetime received_at
    }
    grn_lines {
        int grn_line_id PK
        int grn_id FK
        int po_line_id FK
        decimal qty_received
        decimal qty_accepted
        date expiry_date
        decimal unit_cost
    }
    supplier_returns {
        int supplier_return_id PK
        int supplier_id FK
        int created_by FK
        datetime created_at
    }
    supplier_return_lines {
        int supplier_return_line_id PK
        int supplier_return_id FK
        int batch_id FK
        decimal base_quantity
        decimal credit_amount
    }
    supplier_payments {
        int supplier_payment_id PK
        int supplier_id FK
        decimal amount
        varchar method_code FK
        varchar reference_no
        int reverses_payment_id FK
        datetime paid_at
    }
```

### E. Point of sale

```mermaid
erDiagram
    users ||--o{ shifts : "works"
    counters ||--o{ shifts : "hosts"
    shifts ||--o{ sales : "bills"
    customers |o--o{ sales : "buys"
    sales ||--|{ sale_lines : "contains"
    product_units ||--o{ sale_lines : "sold as"
    promotions |o--o{ sale_lines : "applied to"
    sale_lines ||--|{ sale_line_batches : "taken from"
    batches ||--o{ sale_line_batches : "supplies"
    sales ||--o{ sale_payments : "paid by"
    payment_methods ||--o{ sale_payments : "used in"
    shifts {
        int shift_id PK
        int cashier_id FK
        int counter_id FK
        datetime opened_at
        decimal opening_cash
        datetime closed_at
        decimal counted_cash
    }
    payment_methods {
        varchar method_code PK
        varchar name
        bool is_online
    }
    sales {
        int sale_id PK
        varchar bill_no UK
        int shift_id FK
        int customer_id FK
        enum status
        decimal grand_total
        datetime completed_at
        int void_approved_by FK
    }
    sale_lines {
        int sale_line_id PK
        int sale_id FK
        int product_unit_id FK
        decimal quantity
        decimal base_quantity
        decimal unit_price
        decimal tax_rate
        decimal discount_amount
        int promotion_id FK
        decimal line_total
    }
    sale_line_batches {
        int sale_line_id PK, FK
        int batch_id PK, FK
        decimal base_quantity
        decimal unit_cost
    }
    sale_payments {
        int sale_payment_id PK
        int sale_id FK
        varchar method_code FK
        decimal amount
        decimal amount_received
        decimal change_given
        varchar reference_no UK
    }
```

### F. Returns

```mermaid
erDiagram
    sales ||--o{ sale_returns : "returned on"
    sale_returns ||--|{ sale_return_lines : "contains"
    sale_line_batches ||--o{ sale_return_lines : "returned from"
    sale_returns ||--|{ refunds : "refunded by"
    payment_methods ||--o{ refunds : "used in"
    sale_returns {
        int sale_return_id PK
        int sale_id FK
        int shift_id FK
        int processed_by FK
        int approved_by FK
        datetime created_at
    }
    sale_return_lines {
        int sale_return_line_id PK
        int sale_return_id FK
        int sale_line_id FK
        int batch_id FK
        decimal base_quantity
        decimal refund_amount
        enum item_condition
    }
    refunds {
        int refund_id PK
        int sale_return_id FK
        varchar method_code FK
        decimal amount
        varchar reference_no
    }
```

### G. Customers & loyalty

```mermaid
erDiagram
    customers ||--o{ loyalty_point_lots : "earns"
    sales ||--o| loyalty_point_lots : "gives"
    loyalty_point_lots ||--o{ loyalty_redemptions : "spent in"
    sales ||--o{ loyalty_redemptions : "uses"
    customers {
        int customer_id PK
        varchar phone UK
        varchar name
        datetime created_at
    }
    loyalty_tiers {
        int tier_id PK
        varchar name UK
        decimal min_spend_3m
    }
    loyalty_point_lots {
        int lot_id PK
        int customer_id FK
        int sale_id FK, UK
        int points_earned
        int points_remaining
        date expires_on
    }
    loyalty_redemptions {
        int redemption_id PK
        int sale_id FK
        int lot_id FK
        int points
    }
```

### H. Finance, alerts, seasons

```mermaid
erDiagram
    expense_categories ||--o{ expenses : "groups"
    payment_methods ||--o{ expenses : "paid by"
    expenses |o--o| expenses : "reverses"
    products |o--o{ alerts : "about"
    batches |o--o{ alerts : "about"
    expense_categories {
        int expense_category_id PK
        varchar name UK
    }
    expenses {
        int expense_id PK
        int expense_category_id FK
        decimal amount
        varchar method_code FK
        date expense_date
        int recorded_by FK
        int reverses_expense_id FK
    }
    alerts {
        bigint alert_id PK
        enum alert_type
        enum severity
        varchar message
        int product_id FK
        int batch_id FK
        int supplier_id FK
        int user_id FK
        enum status
        datetime created_at
    }
    seasonal_events {
        int event_id PK
        varchar name
        date start_date
        date end_date
    }
```

---

## 4. Data dictionary (every table, every column)

Every table also gets `created_at DATETIME DEFAULT CURRENT_TIMESTAMP` unless it already has a time column.

### A. Users & access

**roles**: Admin, Manager, Cashier
| Column | Type | Rules |
|---|---|---|
| role_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(30) | NOT NULL, UNIQUE |

**permissions**: one row per page or action, e.g. `pos.sell`, `products.edit` (FR-USR-08)
| Column | Type | Rules |
|---|---|---|
| permission_id | INT AUTO_INCREMENT | PK |
| code | VARCHAR(60) | NOT NULL, UNIQUE |
| description | VARCHAR(200) | NOT NULL |

**role_permissions**: which role can do what
| Column | Type | Rules |
|---|---|---|
| role_id | INT | PK, FK → roles |
| permission_id | INT | PK, FK → permissions |

**users**: staff accounts (FR-USR-01..03)
| Column | Type | Rules |
|---|---|---|
| user_id | INT AUTO_INCREMENT | PK |
| username | VARCHAR(40) | NOT NULL, UNIQUE |
| password_hash | CHAR(60) | NOT NULL (bcrypt) |
| full_name | VARCHAR(100) | NOT NULL |
| role_id | INT | NOT NULL, FK → roles |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE; staff are deactivated, never deleted |
| last_login_at | DATETIME | NULL |

**counters**: billing counters
| Column | Type | Rules |
|---|---|---|
| counter_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(30) | NOT NULL, UNIQUE |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |

**settings**: values the admin can change (return days, near-expiry days, refund approval limit, discount alert %, points per Rs 100, point value, points expiry days, dead-stock days, ranking weights, forecast period)
| Column | Type | Rules |
|---|---|---|
| setting_key | VARCHAR(60) | PK |
| setting_value | VARCHAR(200) | NOT NULL |
| description | VARCHAR(200) | NOT NULL |

**activity_log**: what users did (FR-USR-07)
| Column | Type | Rules |
|---|---|---|
| log_id | BIGINT AUTO_INCREMENT | PK |
| user_id | INT | NULL (failed login), FK → users |
| action | VARCHAR(40) | NOT NULL, e.g. LOGIN, SALE, VOID, REFUND, PRICE_CHANGE |
| entity | VARCHAR(40) | NULL, e.g. `sales` |
| entity_id | BIGINT | NULL |
| details | JSON | NULL |
| ip_address | VARCHAR(45) | NULL |
| created_at | DATETIME | NOT NULL, indexed |

**audit_log**: old and new values, written by **triggers** (NFR-06)
| Column | Type | Rules |
|---|---|---|
| audit_id | BIGINT AUTO_INCREMENT | PK |
| table_name | VARCHAR(40) | NOT NULL |
| record_id | BIGINT | NOT NULL |
| action | ENUM('INSERT','UPDATE','DELETE') | NOT NULL |
| old_value | JSON | NULL |
| new_value | JSON | NULL |
| user_id | INT | NULL, FK → users (the app sets `@app_user_id` before each query) |
| changed_at | DATETIME | NOT NULL |

### B. Products & pricing

**categories**: departments and nested categories in one table (top level = department)
| Column | Type | Rules |
|---|---|---|
| category_id | INT AUTO_INCREMENT | PK |
| parent_id | INT | NULL = department, FK → categories, ON DELETE RESTRICT |
| name | VARCHAR(80) | NOT NULL, UNIQUE (parent_id, name) |
| is_returnable | BOOLEAN | NOT NULL DEFAULT TRUE (frozen and meat = FALSE) |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |

**tax_classes**
| Column | Type | Rules |
|---|---|---|
| tax_class_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(40) | NOT NULL, UNIQUE |
| rate | DECIMAL(5,2) | NOT NULL, CHECK 0–100 |

**products**
| Column | Type | Rules |
|---|---|---|
| product_id | INT AUTO_INCREMENT | PK |
| code | VARCHAR(20) | NOT NULL, UNIQUE |
| name | VARCHAR(120) | NOT NULL |
| brand | VARCHAR(60) | NULL |
| category_id | INT | NOT NULL, FK → categories |
| tax_class_id | INT | NOT NULL, FK → tax_classes |
| base_unit | ENUM('g','ml','pc') | NOT NULL |
| is_loose | BOOLEAN | NOT NULL; TRUE = decimal quantities allowed |
| reorder_level | DECIMAL(14,3) | NOT NULL, ≥ 0 (base units) |
| safety_stock | DECIMAL(14,3) | NOT NULL, ≥ 0 |
| target_stock | DECIMAL(14,3) | NOT NULL, ≥ reorder_level |
| shelf_life_days | INT | NULL = does not expire; CHECK > 0 |
| shelf_location | VARCHAR(30) | NULL |
| image_url | VARCHAR(255) | NULL |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |

**product_units**: the ways a product is sold or bought (kg, dozen, carton…)
| Column | Type | Rules |
|---|---|---|
| product_unit_id | INT AUTO_INCREMENT | PK |
| product_id | INT | NOT NULL, FK → products |
| unit_name | VARCHAR(30) | NOT NULL, UNIQUE (product_id, unit_name) |
| conversion_factor | DECIMAL(12,3) | NOT NULL, CHECK > 0 (1 kg = 1000 g) |
| barcode | VARCHAR(32) | NULL, UNIQUE |
| internal_code | VARCHAR(10) | NULL, UNIQUE (for items without a barcode) |
| printed_price | DECIMAL(12,2) | NULL; the selling price can never be higher (BR-15) |
| is_sellable | BOOLEAN | NOT NULL DEFAULT TRUE |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |
| | | CHECK at least one of barcode or internal_code is not NULL |

**unit_prices**: price history (FR-PRC-01)
| Column | Type | Rules |
|---|---|---|
| price_id | INT AUTO_INCREMENT | PK |
| product_unit_id | INT | NOT NULL, FK → product_units |
| price | DECIMAL(12,2) | NOT NULL, CHECK > 0 |
| start_date | DATE | NOT NULL |
| end_date | DATE | NULL = still valid; CHECK end_date ≥ start_date |
| set_by | INT | NOT NULL, FK → users |
| | | UNIQUE (product_unit_id, start_date); a trigger blocks overlapping periods (BR-06) |

**promotions** (FR-PRC-03)
| Column | Type | Rules |
|---|---|---|
| promotion_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(80) | NOT NULL |
| promo_type | ENUM('PERCENT','FIXED','BUY_X_GET_Y') | NOT NULL |
| value | DECIMAL(12,2) | NULL; CHECK PERCENT 0–100, FIXED > 0 |
| buy_qty / get_qty | INT | NULL; required when BUY_X_GET_Y |
| product_id | INT | NULL, FK → products |
| category_id | INT | NULL, FK → categories |
| start_date / end_date | DATE | NOT NULL, CHECK end ≥ start |
| is_stackable | BOOLEAN | NOT NULL DEFAULT FALSE |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |
| | | CHECK exactly one of product_id / category_id is set |

### C. Inventory

**batches**: one delivery of one product (FR-INV-01)
| Column | Type | Rules |
|---|---|---|
| batch_id | INT AUTO_INCREMENT | PK |
| product_id | INT | NOT NULL, FK → products |
| grn_line_id | INT | NULL (opening stock), UNIQUE, FK → grn_lines |
| expiry_date | DATE | NULL = does not expire; indexed |
| cost_per_base_unit | DECIMAL(12,4) | NOT NULL, CHECK ≥ 0 |
| qty_received | DECIMAL(14,3) | NOT NULL, CHECK > 0 |
| qty_remaining | DECIMAL(14,3) | NOT NULL, **CHECK ≥ 0** (BR-03) |
| received_at | DATETIME | NOT NULL |

**stock_movements**: every stock change (FR-INV-02). Instead of a vague "ref_id", each movement points to its real source with a proper FK.
| Column | Type | Rules |
|---|---|---|
| movement_id | BIGINT AUTO_INCREMENT | PK |
| batch_id | INT | NOT NULL, FK → batches |
| movement_type | ENUM('PURCHASE','SALE','CUSTOMER_RETURN','SUPPLIER_RETURN','DAMAGE','EXPIRY','ADJUSTMENT') | NOT NULL |
| quantity | DECIMAL(14,3) | NOT NULL, CHECK ≠ 0; + in, − out (base units) |
| grn_line_id | INT | NULL, FK (PURCHASE) |
| sale_line_id | INT | NULL, FK (SALE) |
| sale_return_line_id | INT | NULL, FK (CUSTOMER_RETURN) |
| supplier_return_line_id | INT | NULL, FK (SUPPLIER_RETURN) |
| stock_count_id | INT | NULL, FK (ADJUSTMENT) |
| reason_code_id | INT | NULL, FK; required for DAMAGE / EXPIRY / ADJUSTMENT |
| note | VARCHAR(200) | NULL |
| user_id | INT | NOT NULL, FK → users |
| created_at | DATETIME | NOT NULL |
| | | CHECK the right source column is filled for each type |

**reason_codes**
| Column | Type | Rules |
|---|---|---|
| reason_code_id | INT AUTO_INCREMENT | PK |
| code | VARCHAR(30) | NOT NULL, UNIQUE (DAMAGED, EXPIRED, MISSING, COUNT_DIFF…) |
| description | VARCHAR(120) | NOT NULL |
| applies_to | ENUM('WRITE_OFF','ADJUSTMENT','RETURN') | NOT NULL |

**stock_counts**: a physical count session (FR-INV-05)
| Column | Type | Rules |
|---|---|---|
| stock_count_id | INT AUTO_INCREMENT | PK |
| counted_by | INT | NOT NULL, FK → users |
| counted_at | DATETIME | NOT NULL |
| status | ENUM('DRAFT','POSTED','REJECTED') | NOT NULL |
| approved_by | INT | NULL, FK → users |
| approved_at | DATETIME | NULL |

**stock_count_lines**
| Column | Type | Rules |
|---|---|---|
| stock_count_id | INT | PK, FK |
| batch_id | INT | PK, FK |
| system_qty | DECIMAL(14,3) | NOT NULL (snapshot at count time) |
| counted_qty | DECIMAL(14,3) | NOT NULL, CHECK ≥ 0 |

**markdown_rules**: e.g. 4–7 days left → 15%, 0–3 days → 30% (FR-DSS-07)
| Column | Type | Rules |
|---|---|---|
| rule_id | INT AUTO_INCREMENT | PK |
| days_left_from / days_left_to | INT | NOT NULL, CHECK from ≤ to |
| discount_pct | DECIMAL(5,2) | NOT NULL, CHECK 0–90 |

**batch_markdowns**: recommended near-expiry discounts waiting for approval
| Column | Type | Rules |
|---|---|---|
| markdown_id | INT AUTO_INCREMENT | PK |
| batch_id | INT | NOT NULL, FK |
| recommended_pct | DECIMAL(5,2) | NOT NULL |
| approved_pct | DECIMAL(5,2) | NULL |
| status | ENUM('PENDING','APPROVED','REJECTED','EXPIRED') | NOT NULL |
| approved_by / approved_at | INT / DATETIME | NULL |

### D. Suppliers & purchasing

**suppliers** (FR-PUR-01)
| Column | Type | Rules |
|---|---|---|
| supplier_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(100) | NOT NULL, UNIQUE |
| contact_person, phone, email, address | VARCHAR | NULL |
| payment_terms_days | INT | NOT NULL, CHECK ≥ 0 |
| lead_time_days | INT | NOT NULL, CHECK > 0 |
| is_active | BOOLEAN | NOT NULL DEFAULT TRUE |

**supplier_products**: who supplies what, and at what price (used for ranking)
| Column | Type | Rules |
|---|---|---|
| supplier_id | INT | PK, FK |
| product_id | INT | PK, FK |
| purchase_unit_id | INT | NOT NULL, FK → product_units (the carton, sack…) |
| unit_cost | DECIMAL(12,2) | NOT NULL, CHECK > 0 |
| min_order_qty | DECIMAL(14,3) | NOT NULL DEFAULT 1 |
| max_order_qty | DECIMAL(14,3) | NULL (capacity); CHECK ≥ min |

**purchase_orders** (FR-PUR-02)
| Column | Type | Rules |
|---|---|---|
| po_id | INT AUTO_INCREMENT | PK |
| supplier_id | INT | NOT NULL, FK |
| created_by | INT | NOT NULL, FK → users |
| order_date | DATE | NOT NULL |
| expected_date | DATE | NOT NULL, CHECK ≥ order_date |
| status | ENUM('DRAFT','SENT','PARTIAL','RECEIVED','CLOSED','CANCELLED') | NOT NULL |

**po_lines**
| Column | Type | Rules |
|---|---|---|
| po_line_id | INT AUTO_INCREMENT | PK |
| po_id | INT | NOT NULL, FK |
| product_unit_id | INT | NOT NULL, FK; UNIQUE (po_id, product_unit_id) |
| qty_ordered | DECIMAL(14,3) | NOT NULL, CHECK > 0 (purchase units) |
| unit_cost | DECIMAL(12,2) | NOT NULL, CHECK > 0 |

**grns**: goods received notes (FR-PUR-03)
| Column | Type | Rules |
|---|---|---|
| grn_id | INT AUTO_INCREMENT | PK |
| po_id | INT | NOT NULL, FK |
| supplier_invoice_no | VARCHAR(40) | NULL |
| received_by | INT | NOT NULL, FK → users |
| received_at | DATETIME | NOT NULL |

**grn_lines**: what arrived. Accepted quantity creates a batch.
| Column | Type | Rules |
|---|---|---|
| grn_line_id | INT AUTO_INCREMENT | PK |
| grn_id | INT | NOT NULL, FK |
| po_line_id | INT | NOT NULL, FK |
| qty_received | DECIMAL(14,3) | NOT NULL, CHECK > 0 |
| qty_accepted | DECIMAL(14,3) | NOT NULL, CHECK 0 ≤ accepted ≤ received |
| qty_rejected | DECIMAL(14,3) | GENERATED = received − accepted (EC-08) |
| rejection_reason | VARCHAR(120) | NULL |
| expiry_date | DATE | NULL |
| unit_cost | DECIMAL(12,2) | NOT NULL |

**supplier_returns** / **supplier_return_lines** (FR-PUR-05)
| Column | Type | Rules |
|---|---|---|
| supplier_return_id | INT AUTO_INCREMENT | PK |
| supplier_id | INT | NOT NULL, FK |
| created_by | INT | NOT NULL, FK → users |
| reason | VARCHAR(200) | NOT NULL |
| supplier_return_line_id | INT AUTO_INCREMENT | PK (lines table) |
| batch_id | INT | NOT NULL, FK |
| base_quantity | DECIMAL(14,3) | NOT NULL, CHECK > 0 |
| credit_amount | DECIMAL(12,2) | NOT NULL, CHECK ≥ 0 |

**supplier_payments**: money out to suppliers (FR-FIN-03). Never edited; mistakes get a reversing row.
| Column | Type | Rules |
|---|---|---|
| supplier_payment_id | INT AUTO_INCREMENT | PK |
| supplier_id | INT | NOT NULL, FK |
| amount | DECIMAL(12,2) | NOT NULL, CHECK ≠ 0 (negative only when reversing) |
| method_code | VARCHAR(20) | NOT NULL, FK → payment_methods |
| reference_no | VARCHAR(60) | NULL |
| reverses_payment_id | INT | NULL, UNIQUE, FK → supplier_payments |
| paid_by | INT | NOT NULL, FK → users |
| paid_at | DATETIME | NOT NULL |

### E. Point of sale

**shifts** (FR-PAY-04)
| Column | Type | Rules |
|---|---|---|
| shift_id | INT AUTO_INCREMENT | PK |
| cashier_id | INT | NOT NULL, FK → users |
| counter_id | INT | NOT NULL, FK → counters |
| opened_at | DATETIME | NOT NULL |
| opening_cash | DECIMAL(12,2) | NOT NULL, CHECK ≥ 0 |
| closed_at | DATETIME | NULL = still open |
| counted_cash | DECIMAL(12,2) | NULL, required when closed |
| is_open | TINYINT | GENERATED: 1 if open, else NULL. UNIQUE (counter_id, is_open) and UNIQUE (cashier_id, is_open) mean one open shift per counter and per cashier |

**payment_methods**: CASH, CARD, JAZZCASH, EASYPAISA, BANK_TRANSFER, POINTS
| Column | Type | Rules |
|---|---|---|
| method_code | VARCHAR(20) | PK (a readable code so CHECK rules can use it) |
| name | VARCHAR(40) | NOT NULL |
| is_online | BOOLEAN | NOT NULL |

**sales**: one bill
| Column | Type | Rules |
|---|---|---|
| sale_id | INT AUTO_INCREMENT | PK |
| bill_no | VARCHAR(24) | NOT NULL, UNIQUE (e.g. C1-20261120-0042) |
| shift_id | INT | NOT NULL, FK (gives the cashier and counter) |
| customer_id | INT | NULL, FK |
| status | ENUM('OPEN','HELD','COMPLETED','VOIDED') | NOT NULL |
| subtotal, discount_total, tax_total, grand_total | DECIMAL(12,2) | NOT NULL, CHECK ≥ 0 |
| created_at | DATETIME | NOT NULL |
| completed_at | DATETIME | NULL; indexed (reports) |
| void_reason | VARCHAR(200) | NULL |
| void_approved_by | INT | NULL, FK → users |

**sale_lines**: price, tax and discount are copied at sale time (BR-05)
| Column | Type | Rules |
|---|---|---|
| sale_line_id | INT AUTO_INCREMENT | PK |
| sale_id | INT | NOT NULL, FK |
| product_unit_id | INT | NOT NULL, FK |
| quantity | DECIMAL(12,3) | NOT NULL, CHECK > 0 (selling units) |
| base_quantity | DECIMAL(14,3) | NOT NULL = quantity × factor (BR-02) |
| unit_price | DECIMAL(12,2) | NOT NULL (copied) |
| tax_rate | DECIMAL(5,2) | NOT NULL (copied) |
| promotion_id | INT | NULL, FK |
| discount_amount | DECIMAL(12,2) | NOT NULL DEFAULT 0 |
| manual_discount | DECIMAL(12,2) | NOT NULL DEFAULT 0 |
| discount_approved_by | INT | NULL, FK → users (FR-USR-05) |
| tax_amount | DECIMAL(12,2) | NOT NULL |
| line_total | DECIMAL(12,2) | NOT NULL |

**sale_line_batches**: which batches the line came from (FEFO, EC-01). Gives exact profit (BR-10).
| Column | Type | Rules |
|---|---|---|
| sale_line_id | INT | PK, FK |
| batch_id | INT | PK, FK |
| base_quantity | DECIMAL(14,3) | NOT NULL, CHECK > 0 |
| unit_cost | DECIMAL(12,4) | NOT NULL (copy of the batch cost, for fast profit reports) |

**sale_payments**: money in (FR-PAY-01..03)
| Column | Type | Rules |
|---|---|---|
| sale_payment_id | INT AUTO_INCREMENT | PK |
| sale_id | INT | NOT NULL, FK |
| method_code | VARCHAR(20) | NOT NULL, FK |
| amount | DECIMAL(12,2) | NOT NULL, CHECK > 0 |
| amount_received | DECIMAL(12,2) | NULL; cash only, CHECK ≥ amount |
| change_given | DECIMAL(12,2) | NULL; CHECK = received − amount |
| reference_no | VARCHAR(60) | NULL, **UNIQUE**; required for online methods |
| created_at | DATETIME | NOT NULL |

### F. Returns

**sale_returns**
| Column | Type | Rules |
|---|---|---|
| sale_return_id | INT AUTO_INCREMENT | PK |
| sale_id | INT | NOT NULL, FK (original bill, FR-RET-01) |
| shift_id | INT | NOT NULL, FK |
| processed_by | INT | NOT NULL, FK → users |
| approved_by | INT | NULL, FK; required above the refund limit |
| reason | VARCHAR(200) | NOT NULL |
| created_at | DATETIME | NOT NULL |

**sale_return_lines**: points to the exact (sale line, batch) it came from, so stock goes back to its **original batch** (FR-RET-03)
| Column | Type | Rules |
|---|---|---|
| sale_return_line_id | INT AUTO_INCREMENT | PK |
| sale_return_id | INT | NOT NULL, FK |
| sale_line_id, batch_id | INT, INT | NOT NULL, composite FK → sale_line_batches |
| base_quantity | DECIMAL(14,3) | NOT NULL, CHECK > 0; trigger: ≤ bought − already returned (BR-08) |
| refund_amount | DECIMAL(12,2) | NOT NULL; uses price paid (BR-09) |
| item_condition | ENUM('RESELLABLE','DAMAGED') | NOT NULL |

**refunds**: money out to customers, by method (FR-RET-05)
| Column | Type | Rules |
|---|---|---|
| refund_id | INT AUTO_INCREMENT | PK |
| sale_return_id | INT | NOT NULL, FK |
| method_code | VARCHAR(20) | NOT NULL, FK |
| amount | DECIMAL(12,2) | NOT NULL, CHECK > 0 |
| reference_no | VARCHAR(60) | NULL |
| created_at | DATETIME | NOT NULL |

### G. Customers & loyalty

**customers** (FR-CUS-01)
| Column | Type | Rules |
|---|---|---|
| customer_id | INT AUTO_INCREMENT | PK |
| phone | VARCHAR(15) | NOT NULL, UNIQUE |
| name | VARCHAR(100) | NULL |

**loyalty_tiers**: Silver, Gold, Platinum
| Column | Type | Rules |
|---|---|---|
| tier_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(20) | NOT NULL, UNIQUE |
| min_spend_3m | DECIMAL(12,2) | NOT NULL, UNIQUE |

**loyalty_point_lots**: points earned per bill. Spending takes from the oldest lot first (BR-14).
| Column | Type | Rules |
|---|---|---|
| lot_id | INT AUTO_INCREMENT | PK |
| customer_id | INT | NOT NULL, FK |
| sale_id | INT | NOT NULL, UNIQUE, FK |
| points_earned | INT | NOT NULL, CHECK > 0 |
| points_remaining | INT | NOT NULL, CHECK 0 ≤ remaining ≤ earned |
| earned_on / expires_on | DATE | NOT NULL; indexed |

**loyalty_redemptions**
| Column | Type | Rules |
|---|---|---|
| redemption_id | INT AUTO_INCREMENT | PK |
| sale_id | INT | NOT NULL, FK |
| lot_id | INT | NOT NULL, FK |
| points | INT | NOT NULL, CHECK > 0 |

The rupee value of redeemed points is a `sale_payments` row with method `POINTS`, so payments still add up to the bill total (BR-07).

### H. Finance, alerts, seasons

**expense_categories**: Rent, Salaries, Electricity, Maintenance…
| Column | Type | Rules |
|---|---|---|
| expense_category_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(40) | NOT NULL, UNIQUE |

**expenses** (FR-FIN-04)
| Column | Type | Rules |
|---|---|---|
| expense_id | INT AUTO_INCREMENT | PK |
| expense_category_id | INT | NOT NULL, FK |
| amount | DECIMAL(12,2) | NOT NULL, CHECK ≠ 0 |
| method_code | VARCHAR(20) | NOT NULL, FK |
| expense_date | DATE | NOT NULL |
| description | VARCHAR(200) | NULL |
| recorded_by | INT | NOT NULL, FK |
| reverses_expense_id | INT | NULL, UNIQUE, FK → expenses |

**alerts** (FR-ALR, FR-DSS-08)
| Column | Type | Rules |
|---|---|---|
| alert_id | BIGINT AUTO_INCREMENT | PK |
| alert_type | ENUM('LOW_STOCK','OUT_OF_STOCK','NEAR_EXPIRY','EXPIRED','SUPPLIER_DUE','COUNT_DIFF','CASH_SHORT','SUSPICIOUS') | NOT NULL |
| severity | ENUM('INFO','WARNING','CRITICAL') | NOT NULL |
| message | VARCHAR(255) | NOT NULL |
| product_id, batch_id, supplier_id, user_id, shift_id | INT | NULL, FKs (what it is about) |
| status | ENUM('OPEN','REVIEWED','DISMISSED') | NOT NULL DEFAULT 'OPEN' |
| reviewed_by | INT | NULL, FK |
| created_at | DATETIME | NOT NULL |

**seasonal_events**: Ramadan and Eid move every year, so they are stored as dated periods (BR-16)
| Column | Type | Rules |
|---|---|---|
| event_id | INT AUTO_INCREMENT | PK |
| name | VARCHAR(40) | NOT NULL |
| start_date / end_date | DATE | NOT NULL, CHECK end ≥ start; UNIQUE (name, start_date) |

---

## 5. Normalization

**1NF**: every column holds one value. A sale can have many payments, so they go in their own table (`sale_payments`) and not in columns like `payment1`, `payment2`.

**2NF**: in tables with a composite key, every column depends on the *whole* key. Example: in `stock_count_lines (stock_count_id, batch_id)`, `counted_qty` depends on both the count and the batch. The counter's name depends only on the count, so it lives in `stock_counts`.

**3NF**: no column depends on another non-key column. Example: `sales` does **not** store the cashier name or counter name. Both come from `shift_id → shifts → users / counters`.

**BCNF**: every determinant is a candidate key. Example: `product_units` has two candidate keys, `product_unit_id` and `(product_id, unit_name)`. `barcode` is also unique, so each one decides the whole row.

### Deliberate copies (and why they are allowed)

| Copied value | Why we keep it | How it stays correct |
|---|---|---|
| `sale_lines.unit_price, tax_rate` | Old bills must never change when prices change (BR-05) | It is a historical snapshot, not a duplicate |
| `sale_line_batches.unit_cost` | Fast profit reports over 12 months (NFR-04) | Batch cost never changes after receiving |
| `batches.qty_remaining` | Checkout must lock and update one row per batch (NFR-02) | Changed only inside the same transaction as the `stock_movements` row; a check view compares it to the movement total |
| `sales.subtotal … grand_total` | Fast receipts and reports | Calculated once by the checkout procedure; the bill is locked after completion |

---

## 6. How each business rule is enforced

| Rule | Enforced by |
|---|---|
| BR-01 FEFO | `sp_checkout` picks batches `ORDER BY expiry_date` |
| BR-02 Base units | `sale_lines.base_quantity` = quantity × conversion_factor in `sp_checkout` |
| BR-03 No negative stock | `CHECK (qty_remaining >= 0)` on `batches` |
| BR-04 All or nothing | `sp_checkout` runs in one transaction with ROLLBACK on error |
| BR-05 Price snapshot | Price and tax are copied into `sale_lines` |
| BR-06 No overlapping prices | `BEFORE INSERT/UPDATE` trigger on `unit_prices` |
| BR-07 Payments = total | `sp_checkout` checks the sum before setting status COMPLETED |
| BR-08 Return ≤ bought | `BEFORE INSERT` trigger on `sale_return_lines` |
| BR-09 Refund at price paid | `refund_amount` is calculated from `sale_lines.line_total` |
| BR-10 Exact cost profit | `sale_line_batches.unit_cost` |
| BR-11 Deactivate, never delete | FKs use `ON DELETE RESTRICT` plus `is_active` flags |
| BR-12 Money never edited | `BEFORE UPDATE/DELETE` triggers raise an error on money tables |
| BR-13 Supplier balance | View `v_supplier_balance` = GRNs − returns − payments |
| BR-14 Points oldest first | Redeem from `loyalty_point_lots ORDER BY expires_on` |
| BR-15 Printed price cap | Trigger on `unit_prices` checks `printed_price` |
| BR-16 Moving festivals | `seasonal_events` table with dates per year |

---

## 7. What Phase 3 will add on top of the tables

**Views** (saved queries for reports)
- `v_product_stock`: current stock per product (sum of unexpired batches)
- `v_sellable_batches`: unexpired batches with stock, in FEFO order
- `v_current_prices`: today's price for each selling unit
- `v_low_stock`, `v_near_expiry`, `v_expired_batches`: alerts
- `v_supplier_balance`, `v_supplier_performance`: on-time %, short and rejected quantities
- `v_cash_book`: every money in/out row from all money tables in one list
- `v_sale_profit`: revenue, COGS and profit per sale line
- `v_shift_summary`: expected cash vs counted cash
- `v_customer_tier`: tier from last 3 months' spending

**Stored procedures** (multi-step jobs in one transaction)
- `sp_checkout`: locks batches `FOR UPDATE` in `batch_id` order (no deadlocks), allocates FEFO, saves the sale, lines, batches, payments and movements, then awards points
- `sp_receive_grn`: GRN lines → batches → movements → PO status
- `sp_process_return`, `sp_close_shift`, `sp_post_stock_count`, `sp_expire_points`

**Triggers**: price overlap, printed-price cap, return limit, money-table lock, audit log for `batches` and `unit_prices`

**Indexes** (NFR-03, NFR-04): `product_units.barcode`, `product_units.internal_code`, `products.name`, `batches (product_id, expiry_date)`, `sales.completed_at`, `sale_lines.product_unit_id`, `stock_movements (batch_id, created_at)`, `po_lines.po_id`, `supplier_payments.supplier_id`

---

## 8. Decisions confirmed by the group

| # | Decision | Value | Stored in |
|---|---|---|---|
| 1 | Return period | **7 days** | `settings.return_days` |
| 1 | Non-returnable categories | **Frozen, Meat & Poultry** | `categories.is_returnable` |
| 2 | Near-expiry window | **7 days** | `settings.near_expiry_days` |
| 2 | Markdowns | **4–7 days left 15%, 0–3 days left 30%** | `markdown_rules` |
| 3 | Loyalty | **1 point per Rs 100**, **1 point = Rs 1**, expire after **180 days** | `settings` |
| 4 | Refund approval limit | **Rs 2,000** | `settings.refund_approval_limit` |
| 5 | Database | **MySQL 8.0** (approved by our instructor; no Oracle) | — |

## 9. Changes made while building Phase 3

- `products.shelf_life_days` (INT, NULL = does not expire): suggests the expiry date when a delivery is received.
- `purchase_orders.status` gains **CLOSED**: a partly delivered PO that the manager closes because the rest will not come (EC-08).
- `batch_markdowns.active_flag` (generated): only one PENDING or APPROVED markdown per batch.
- **Prices include tax** (as on printed Pakistani price tags). `tax_amount = line_total × rate ÷ (100 + rate)`, so the customer never pays above the printed price (BR-15).
- **EC-06:** prices are stored per date, so a new price starts **tomorrow at the earliest**. Every bill on the current day (including one open on the screen) keeps the current price; bills from the next day use the new price.
- Extra views: `v_category_paths` (recursive CTE), `v_on_order`, `v_supplier_grn_dues`, `v_stock_check`, `v_daily_sales`, `v_pending_approvals`.
