# New member setup guide: Grocery Mart Management System

This guide takes you from nothing to the full project running on your laptop, with the same code and the same data as the rest of the group. It takes about 45 minutes. Do the steps in order and check each ✅ before moving on.

> **If you are Claude (or another AI assistant) reading this for a group member:**
> The member is a beginner. Explain simply, one step at a time, and wait for their screenshot before the next step.
> - The app runs on **port 5050** (port 3000 is used by something else on our laptops).
> - **Never commit** `.env`, `backups/` or any password. They are already in `.gitignore`.
> - Commits must **not** contain `Co-Authored-By` or any Claude/AI attribution lines.
> - Database changes go only in `database/schema.sql`, agreed by the group (NFR-09).
> - Read `README.md`, `docs/PHASES.md` and `docs/database-design.md` to understand the project. All 10 phases are done; `docs/TESTING.md` lists every test, `docs/DEMO.md` is the demo script.

---

## What you will have at the end

- The code from GitHub in a folder on your laptop, opened in VS Code
- A MySQL database `grocery_mart` with the group's data (12 months of sales, 47 tables)
- The app at **http://localhost:5050**, where you can log in as admin, manager or cashier

## What you need from the group first

1. **A GitHub invite.** Ayesha adds you as a collaborator. Accept it from the email "invited you to collaborate", or open https://github.com/ayeshamumtaz88/grocery-mart/invitations and click **Accept**. The invite expires after 7 days.
2. **The data file `grocery-mart-data.zip`** (about 4.5 MB). A group member sends it to you on **WhatsApp (as a Document)** or Google Drive. It is **not on GitHub** on purpose, because it holds the database. Save it in your **Downloads** folder. Never upload it anywhere public.

---

## Step 1. Install the programs (one time)

| Program | Link | Notes |
|---|---|---|
| **Node.js** (LTS, v20 or newer) | https://nodejs.org/en/download | Click **Windows Installer (.msi)**. Next → Next → Install. npm comes with it. |
| **Git** | https://git-scm.com/download/win | Keep all the defaults. |
| **MySQL** (8.0 or newer) | https://dev.mysql.com/downloads/installer/ | Take the big installer, then **"No thanks, just start my download"**. Choose **Server** + **Workbench**. **Write down the root password** you set. |
| **VS Code** | https://code.visualstudio.com | Keep all the defaults. |

If the Node.js download is very slow, open PowerShell and run `winget install OpenJS.NodeJS.LTS` instead, or ask a group member to send you the `.msi` file.

**After installing, close PowerShell and open a new one.** Then check:

```powershell
node -v
```
```powershell
npm -v
```
```powershell
git --version
```
```powershell
Get-ChildItem "C:\Program Files\MySQL"
```

✅ You should see a Node version like `v22...` or `v26...`, an npm number, a Git version, and a folder named like `MySQL Server 8.0`.

**If `npm -v` says "running scripts is disabled on this system",** run this once, type `Y`, and try again:
```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

**Check that MySQL is running:** Start → type `services` → find the service whose name starts with **MySQL** (for example `MySQL80`). Its status should be **Running**. If it is not, right-click → **Start**.

---

## Step 2. Get the code from GitHub

```powershell
cd Desktop
```
```powershell
git clone https://github.com/ayeshamumtaz88/grocery-mart.git
```
A GitHub login window may open. Log in with **your own** GitHub account (the one that was invited).
```powershell
cd grocery-mart
```
```powershell
npm install
```
✅ It ends with something like **"added 96 packages, found 0 vulnerabilities"**. Yellow "new version of npm" notices are fine.

`npm install` downloads every library the project needs, all listed in `package.json`. You do not install them one by one.

| Library | What it does in our project |
|---|---|
| `express` | Web server and API routes |
| `mysql2` | Talks to the MySQL database |
| `dotenv` | Reads settings from the `.env` file |
| `bcryptjs` | Hashes passwords (they are never stored as plain text) |
| `jsonwebtoken` | Login sessions and manager approvals |
| `cookie-parser` | Reads the login cookie |
| `helmet` | Security headers for the web pages |
| `express-rate-limit` | Blocks password guessing on login |

Now open the project in VS Code:
```powershell
code .
```
From now on you can use the terminal inside VS Code: menu **Terminal → New Terminal**.

---

## Step 3. Tell Git who you are (one time, inside the project folder)

```powershell
git config user.name "Your Name"
```
```powershell
git config user.email "the-email-of-your-github-account@example.com"
```
Your commits will then show your name on GitHub. If the group has decided that all commits use one name, use the name and email the group agreed instead.

---

## Step 4. Create the database user

The app logs in to MySQL as a user called `grocery_app`. You create it once, as MySQL's `root` user.

First, save the path of your `mysql.exe` in a variable. Run this in the **same terminal** you use for this step:
```powershell
$mysql = (Get-ChildItem "C:\Program Files\MySQL\MySQL Server *\bin\mysql.exe" | Select-Object -Last 1).FullName; $mysql
```
✅ It prints a path like `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe`.

**a) Create the user.** It asks for the **MySQL root password**. Nothing shows while you type; that is normal.
```powershell
"CREATE USER 'grocery_app'@'localhost' IDENTIFIED BY 'mart12345';" | & $mysql -u root -p
```
✅ No message means it worked. `ERROR 1396` means the user already exists, which is also fine.

**b) Give it access and allow triggers.**
```powershell
Get-Content database\root-setup.sql | & $mysql -u root -p
```
✅ It prints:
```
result
Root setup done
```

You can choose a different password than `mart12345`. Just use the same one in Step 5.

---

## Step 5. Create your `.env` settings file

```powershell
copy .env.example .env
```
Make a random secret for login sessions:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Copy the long text it prints. Then open `.env` (click it in VS Code, or run `notepad .env`) and change these two lines:
```
DB_PASSWORD=mart12345
SESSION_SECRET=<paste the long text here>
```
Save with **Ctrl + S**.

✅ `.env` has your password and a 64-character secret. Never commit or share this file.

---

## Step 6. Load the group's data

```powershell
mkdir backups
```
```powershell
Copy-Item "$env:USERPROFILE\Downloads\grocery-mart-data.zip" backups\
```
```powershell
Expand-Archive backups\grocery-mart-data.zip -DestinationPath backups
```
```powershell
dir backups
```
✅ You see a `.sql` file and a `.json` file with the same name, for example `grocery_mart_2026-11-21_1537.sql`.

Load it. Use the real file name from `dir backups`:
```powershell
npm run db:restore -- --file=backups/grocery_mart_2026-11-21_1537.sql --db=grocery_mart --yes
```
✅ After about a minute: **"Restore check passed: 47 tables, 423,… rows, 18 views, 28 triggers, 11 procedures."**

**No data file?** You can build the same kind of data yourself instead. It takes about 15 minutes and gives a full year of simulated sales, but not exactly the same bills as the group:
```powershell
npm run db:reset
```

---

## Step 7. Run the app

```powershell
npm run dev
```
✅ **"Grocery Mart running at http://localhost:5050"**

Open **http://localhost:5050** in Chrome and log in:

| Username | Password | Role |
|---|---|---|
| admin | Admin@123 | Everything: staff, settings, roles, activity log |
| manager | Manager@123 | Products, stock, suppliers, purchasing, finance, reports, approvals |
| cashier1, cashier2, cashier3 | Cashier@123 | Billing counter, returns, customers |

Keep the terminal open while you use the app. Closing it stops the app. Next time, just open VS Code → **Terminal → New Terminal** → `npm run dev`.

**Optional check:** open a second terminal and run:
```powershell
npm test
```
✅ **10 of 10 unit tests passed** and **33 of 33 tests passed**. The tests use a separate `grocery_mart_test` database, so the real data is safe.

---

## Working together with Git (every day)

```powershell
git pull
```
**Always pull first**, before you change anything, to get everyone's latest work.

Make your change and test it with `npm run dev`. Then upload it:
```powershell
git add .
```
```powershell
git commit -m "Short note of what you changed"
```
```powershell
git push
```

- If `git push` says **rejected**, someone pushed before you. Run `git pull`, then `git push` again.
- If `git pull` says **CONFLICT**, two people changed the same lines. Do not guess: send a screenshot to the group or ask Claude to help merge it.
- Agree in the group chat **who works on which file**, so two people don't edit the same file at once.
- Never commit `.env`, `backups/`, `node_modules/` or passwords. `.gitignore` already blocks them.
- If someone changed `database/schema.sql`, rebuild your database with `npm run db:reset`, or ask that person for a fresh data zip.

### Sharing your data with someone else

```powershell
npm run db:backup
```
This saves `backups/grocery_mart_<date>.sql` and `.json`. Zip **both** files together and send them privately (WhatsApp Document, Google Drive). Never put them on GitHub.

---

## Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app (restarts by itself when code changes) |
| `npm test` | All tests: formulas + database rules |
| `npm run test:unit` | Only the formula tests (no database needed) |
| `npm run db:reset` | Rebuild the database with 12 months of simulated history (~15 min) |
| `npm run db:reset -- --days=30` | Faster rebuild with 30 days |
| `npm run db:backup` | Back up the database into `backups/` |
| `npm run db:restore` | Restore the newest backup into the **test** database and check it |
| `npm run db:procs` | Reload only the stored procedures after editing `schema.sql` (keeps data) |
| `npm run perf` | Speed check of barcode lookup and reports (the app must be running) |

## Project map

```
database/   schema.sql (47 tables, triggers, views, procedures), seed.sql, root-setup.sql
docs/       srs.docx (requirements), PHASES.md, database-design.md, er-diagram.html,
            TESTING.md (all tests and results), DEMO.md (demo script), REPORT.md (final report)
public/     the web pages: css/app.css, js/ui.js, js/layout.js, js/pages/*.js
scripts/    reset, seed generator, tests, backup/restore, speed check
src/        server.js, db.js, auth.js (login, roles), dss.js (smart formulas), routes/*.js
```

---

## Problems we already met, and their fixes

| Problem | Fix |
|---|---|
| `node` / `npm` / `git` is not recognized | Install it, then **close and reopen** PowerShell or VS Code. Still not working? Restart the laptop. |
| `npm.ps1 cannot be loaded because running scripts is disabled` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then `Y` |
| Node.js download takes hours | `winget install OpenJS.NodeJS.LTS`, or ask a group member to send the `.msi` file |
| `ERROR 1064 ... near 'source database/root-setup.sql'` | Newer MySQL versions block `source` in `-e`. Use the `Get-Content ... \| & $mysql -u root -p` command from Step 4. |
| `cmd /c ... '\' is not recognized` | Don't use `cmd /c`. Use the `Get-Content` command from Step 4. |
| Forgot the MySQL root password | See *Resetting the root password* below |
| `net stop ...` says **Access is denied** | Open PowerShell with right-click → **Run as administrator** |
| `The service name is invalid` | Your MySQL service has another name. Run `Get-Service *mysql*` and use the name it shows. |
| `Access denied for user 'grocery_app'` | The password in `.env` doesn't match Step 4a. Make them the same. |
| `ECONNREFUSED` / "Database status: not connected" | MySQL is not running. Start its service in **Services**. |
| `Error 1419 ... SUPER privilege` | Step 4b (`root-setup.sql`) was not run. Run it again. |
| `mysql not found` during `db:restore` / `db:reset` | Add `MYSQL_BIN=` with the full path of `mysql.exe` (from Step 4) to `.env` |
| Login fails with "Something went wrong", and the terminal shows "Set SESSION_SECRET in .env" | Step 5: replace `change_me...` with the long random text, save, and restart `npm run dev` |
| `Port 5050 already in use` | The app is already running in another terminal. Close that one first. |
| "Too many attempts" at login | Wait 15 minutes, or stop and start `npm run dev` again |

### Resetting the MySQL root password (only if you forgot it)

1. Open PowerShell **as Administrator**.
2. Find the service name and its settings file:
   ```powershell
   Get-Service *mysql*
   ```
   ```powershell
   (Get-CimInstance Win32_Service -Filter "Name='MySQL80'").PathName
   ```
   Replace `MySQL80` with the name from the first command. The output shows the path of `mysqld.exe` and of `my.ini`. Use those two paths below.
3. Stop MySQL:
   ```powershell
   net stop MySQL80
   ```
4. Write the new password into a small file:
   ```powershell
   Set-Content -Path C:\mysql-init.txt -Value "ALTER USER 'root'@'localhost' IDENTIFIED BY 'Root@1234';" -Encoding ascii
   ```
5. Start MySQL once with that file (use your paths from step 2):
   ```powershell
   & "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe" --defaults-file="C:\ProgramData\MySQL\MySQL Server 8.0\my.ini" --init-file="C:\mysql-init.txt" --console
   ```
   Wait for **"ready for connections"**, press **Ctrl + C**, and wait for the prompt to come back.
6. Start it normally and delete the file:
   ```powershell
   net start MySQL80
   ```
   ```powershell
   Remove-Item C:\mysql-init.txt
   ```
7. The root password is now `Root@1234`.

---

## Checklist

- [ ] GitHub invite accepted
- [ ] Node, npm, Git and MySQL show versions
- [ ] `git clone` and `npm install` done
- [ ] `git config user.name` / `user.email` set
- [ ] `grocery_app` user created and **Root setup done**
- [ ] `.env` has the DB password and a long SESSION_SECRET
- [ ] **Restore check passed**
- [ ] `npm run dev` → log in at http://localhost:5050
- [ ] `npm test` all passed (optional)
