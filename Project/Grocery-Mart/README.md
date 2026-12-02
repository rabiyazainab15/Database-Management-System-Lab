# Grocery Mart Management System

CS2134 Database Systems project. A web system for a supermarket: inventory, billing (POS), suppliers, customers, finance and reports.

- Requirements: [docs/srs.docx](docs/srs.docx)
- Phase plan: [docs/PHASES.md](docs/PHASES.md)
- Database design: [docs/database-design.md](docs/database-design.md) · ER diagram: open `docs/er-diagram.html` in a browser (rebuild with `npm run er`)
- **New to the group? Start here:** [docs/SETUP-NEW-MEMBER.md](docs/SETUP-NEW-MEMBER.md) (full setup from zero, with the group's data)
- Testing and results: [docs/TESTING.md](docs/TESTING.md) · Demo script: [docs/DEMO.md](docs/DEMO.md) · Final report: [docs/REPORT.md](docs/REPORT.md)

**Stack:** Node.js + Express · MySQL 8.0 · HTML/CSS/JavaScript

## Folder layout

```
.env.example  copy to .env (your passwords, never committed)
database/   schema.sql (tables, triggers, views, procedures) and seed.sql (sample data)
docs/       SRS, phase plan, database design, ER diagram, testing, demo script, final report
public/     web pages: css/app.css (design system), js/ui.js + js/layout.js (shared), js/pages/*.js (one per page)
scripts/    database tools: reset, seed generator, tests, backup/restore, speed check, ER page builder
src/        Express API: auth.js (login, role checks), dss.js (smart formulas), routes/*.js (one file per area)
```

## Setup (do this once on your PC)

### 1. Install the tools

- [Node.js LTS](https://nodejs.org) (v20 or newer)
- [MySQL 8.0 Community Server + Workbench](https://dev.mysql.com/downloads/installer/)
- [Git](https://git-scm.com)
- VS Code

Check they work (in a terminal):

```
node -v
mysql --version
git --version
```

### 2. Get the code

```
git clone https://github.com/ayeshamumtaz88/grocery-mart.git
cd grocery-mart
npm install
```

### 3. Create the database user (MySQL root, once)

Open MySQL Workbench (or `mysql -u root -p`) and run this, choosing your own password:

```sql
CREATE USER 'grocery_app'@'localhost' IDENTIFIED BY 'your_password_here';
```

Then, from the project folder, run the root setup file. It grants access and allows triggers:

```
mysql -u root -p -e "source database/root-setup.sql"
```

It should print **Root setup done**.

### 4. Create your `.env` file

Copy `.env.example` to `.env` and put your password in it:

```
copy .env.example .env
```

**Never commit `.env`.** It is already in `.gitignore`.

### 5. Build the database

```
npm run db:reset
```

This creates `grocery_mart`, loads all tables, then simulates **12 months of trading**. It takes about 10–15 minutes. For a quick 30-day version, run `npm run db:reset -- --days=30`.

Check everything works:

```
npm test
```

All tests should pass. They run on a separate `grocery_mart_test` database, so your data is safe.

### 6. Run the app

```
npm run dev
```

Open http://localhost:5050. It should say **Database status: connected**.

### Demo accounts (local only)

| Username | Password | Role |
|---|---|---|
| admin | Admin@123 | Admin |
| manager | Manager@123 | Manager |
| cashier1, cashier2, cashier3 | Cashier@123 | Cashier |

## Database commands

| Command | What it does |
|---|---|
| `npm run db:reset` | Rebuild the database with 12 months of history |
| `npm run db:reset -- --days=30` | Faster rebuild with 30 days |
| `npm test` | Formula unit tests + all business rules on a test copy |
| `npm run test:unit` | Only the smart-formula tests (no database needed) |
| `npm run perf` | Speed check of barcode lookup and reports (start the app first) |
| `npm run db:backup` | Back up the database into `backups/` (never committed) |
| `npm run db:restore` | Restore the newest backup into `grocery_mart_test` and check every table |
| `npm run db:procs` | Reload only the stored procedures after editing PART 4 of `schema.sql` (keeps all data) |
| `npm run db:seed:build` | Regenerate `seed.sql` after editing `scripts/generate-seed.js` |
| `npm run er` | Rebuild the ER diagram page after editing the design doc |

## Team workflow

1. `git pull` before you start work.
2. Make a branch for your task: `git checkout -b phase5-products`
3. Commit small changes with clear messages.
4. `git push` and open a Pull Request; a teammate reviews it.
5. Schema changes only in `database/schema.sql`, agreed with the group.

## Daily backup

Set up a daily Windows Task Scheduler job on the shop PC. The steps are in [docs/TESTING.md](docs/TESTING.md#daily-backup-with-windows-task-scheduler-set-up-once-on-the-shop-pc). Run `npm run db:restore` once a week to prove the backups work.
