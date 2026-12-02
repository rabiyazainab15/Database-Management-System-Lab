# Grocery Mart Management System — Phase Plan

CS2134 Database Systems project · 3 members · Full requirements: [srs.docx](srs.docx)

Stack: Node.js + Express (API) · MySQL 8.0 (database) · HTML/CSS/JavaScript (pages)

| # | Phase | What we build | Main SRS sections | Status |
|---|-------|---------------|-------------------|--------|
| 1 | Setup | Project folder, Express server, MySQL connection, `.gitignore`, `.env.example`, README, GitHub repo | 2 (environment) | Done |
| 2 | Database design | ER diagram, list of tables and keys, normalization to 3NF/BCNF — see [database-design.md](database-design.md) and [er-diagram.html](er-diagram.html) | 2, 4, NFR-01 | Done (group to confirm section 8) |
| 3 | Database build | `database/schema.sql` (tables, constraints, triggers, views, indexes) + `database/seed.sql` (sample data, 12 months of sales) — 47 tables, 28 triggers, 18 views, 9 procedures, 26 automated tests | 4, 5 | Done |
| 4 | Login & Admin | Login with bcrypt, roles (Admin/Manager/Cashier), staff accounts, permissions, activity log, dashboard — plus the shared design system (`public/css/app.css`) | 3.1 | Done |
| 5 | Products & Pricing | Categories, products, selling units, barcodes, price history, tax classes, promotions | 3.2, 3.8 | Done |
| 6 | Inventory & Suppliers | Batches, FEFO, stock movements, counts, write-offs, suppliers, purchase orders, GRN, supplier returns | 3.3, 3.4 | Done |
| 7 | Billing POS | Billing screen, barcode scan, checkout transaction with locking, payments, receipts, returns, cashier shifts | 3.5, 3.6, 3.7 | Done |
| 8 | Customers / Finance / Alerts | Customers and loyalty points, supplier payments, expenses, cash book, alerts | 3.9, 3.10, 3.11 | Done |
| 9 | Reports & Smart features | Sales reports, profit & loss, charts, reorder point, forecast, supplier ranking, expiry markdowns, suspicious-activity alerts | 3.12, 3.13 | Done |
| 10 | Testing & Demo | Test all edge cases (EC-01 to EC-13), demo scenarios (6.4), backup/restore, final report — see [TESTING.md](TESTING.md), [DEMO.md](DEMO.md), [REPORT.md](REPORT.md) | 5, 6 | Done |

## Rules for the team

- All schema changes go through `database/schema.sql` on GitHub (NFR-09).
- Never commit `.env` or any password.
- Data rules live in the database (keys, CHECK, UNIQUE, NOT NULL, foreign keys), not only in JavaScript.
