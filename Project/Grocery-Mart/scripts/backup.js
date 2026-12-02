// Daily backup (NFR-07): mysqldump of the whole database (tables, data, views, triggers and
// procedures) into backups/grocery_mart_YYYY-MM-DD_HHMM.sql, plus a .json file with the row
// count of every table so the restore can be checked. Backups older than 14 days are deleted.
//
//   npm run db:backup
//
// The backups/ folder is in .gitignore: backups hold real data and must never go to GitHub.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mysql = require('mysql2/promise');
const { findMysql } = require('./db-reset');

const KEEP_DAYS = 14;
const dir = path.join(__dirname, '..', 'backups');

async function rowCounts(database) {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database,
  });
  const [tables] = await conn.query(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name", [database]);
  const counts = {};
  for (const { t } of tables) counts[t] = (await conn.query(`SELECT COUNT(*) AS n FROM \`${t}\``))[0][0].n;
  const [[objects]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM information_schema.views WHERE table_schema = ?) AS views,
            (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema = ?) AS triggers,
            (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema = ?) AS routines`,
    [database, database, database]);
  await conn.end();
  return { tables: counts, objects };
}

function dump(database, file) {
  const mysqldump = findMysql().replace(/mysql(\.exe)?$/i, (m, ext) => `mysqldump${ext || ''}`);
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    const child = spawn(mysqldump, [
      `--host=${process.env.DB_HOST || 'localhost'}`, `--port=${process.env.DB_PORT || 3306}`, `--user=${process.env.DB_USER}`,
      '--single-transaction', // consistent snapshot without stopping the tills
      '--routines', '--triggers', '--no-tablespaces', '--set-gtid-purged=OFF',
      '--default-character-set=utf8mb4', database,
    ], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' }, stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.pipe(out);
    child.on('error', reject);
    child.on('close', (code) => out.end(() => (code === 0 ? resolve() : reject(new Error(`mysqldump failed (exit ${code})`)))));
  });
}

async function backup(database = process.env.DB_NAME || 'grocery_mart') {
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const name = `${database}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  const file = path.join(dir, `${name}.sql`);
  const started = Date.now();
  const counts = await rowCounts(database); // counted just before the dump; a busy till may add a few rows after
  await dump(database, file);
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ database, createdAt: d.toISOString(), ...counts }, null, 2));
  for (const f of fs.readdirSync(dir)) { // remove old backups
    const full = path.join(dir, f);
    if (/\.(sql|json)$/.test(f) && Date.now() - fs.statSync(full).mtimeMs > KEEP_DAYS * 86400000) fs.unlinkSync(full);
  }
  const mb = (fs.statSync(file).size / 1048576).toFixed(1);
  console.log(`Backup saved: backups/${name}.sql (${mb} MB, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
  return file;
}

module.exports = { backup, rowCounts };

if (require.main === module) {
  backup().catch((err) => { console.error(err.message); process.exit(1); });
}
