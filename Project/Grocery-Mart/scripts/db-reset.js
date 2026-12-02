// Rebuilds a database from zero: creates it, runs database/schema.sql, then database/seed.sql.
//
//   npm run db:reset                         grocery_mart with 12 months of history (~10-15 min)
//   npm run db:reset -- --days=30            shorter history (faster)
//   npm run db:reset -- --schema-only        tables etc. only, no data
//   npm run db:reset -- --db=grocery_mart_test --days=5
//   npm run db:procs                         re-create only the stored procedures (keeps all data)
//
// Reads DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME from .env.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : undefined;
};

// Finds the mysql command-line client: MYSQL_BIN in .env first, then any
// "C:\Program Files\MySQL\MySQL Server x.y" folder (8.x preferred), then mysql on the PATH.
function findMysql() {
  if (process.env.MYSQL_BIN && fs.existsSync(process.env.MYSQL_BIN)) return process.env.MYSQL_BIN;
  const base = 'C:\\Program Files\\MySQL';
  let folders = [];
  try { folders = fs.readdirSync(base).filter((f) => /^MySQL Server /i.test(f)); } catch { /* not Windows or not installed there */ }
  folders.sort((a, b) => (/Server 8\./.test(b) - /Server 8\./.test(a)) || b.localeCompare(a, undefined, { numeric: true }));
  const hit = folders.map((f) => path.join(base, f, 'bin', 'mysql.exe')).find((p) => fs.existsSync(p));
  return hit || 'mysql';
}

// Runs SQL text through the mysql command-line client (it understands DELIMITER).
function runSql(label, sql, database) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    process.stdout.write(`> ${label} ... `);
    const args = [
      `--host=${process.env.DB_HOST || 'localhost'}`,
      `--port=${process.env.DB_PORT || 3306}`,
      `--user=${process.env.DB_USER}`,
      '--default-character-set=utf8mb4',
    ];
    if (database) args.push(database);
    const child = spawn(findMysql(), args, {
      env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stdin.end(sql);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`${label} failed (exit ${code})`));
      console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      resolve(output);
    });
  });
}

async function reset({ db, days = 365, schemaOnly = false, quiet = false } = {}) {
  if (!process.env.DB_USER) throw new Error('No DB_USER found. Copy .env.example to .env and fill it in first.');
  if (!/^[A-Za-z0-9_]+$/.test(db)) throw new Error(`Bad database name: ${db}`);
  await runSql(`create database ${db}`,
    `DROP DATABASE IF EXISTS \`${db}\`; CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
  await runSql('database/schema.sql', fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8'), db);
  if (schemaOnly) return '';
  let seed = fs.readFileSync(path.join(root, 'database/seed.sql'), 'utf8');
  seed = seed.replace(/CALL sp_seed_history\(\d+\);/, `CALL sp_seed_history(${Number(days)});`);
  const out = await runSql(`database/seed.sql (${days} days of history)`, seed, db);
  if (!quiet) console.log('\n' + out.trim());
  return out;
}

// Re-creates only PART 4 (stored procedures) of schema.sql. Every procedure starts with
// DROP PROCEDURE IF EXISTS, so this is safe on a database full of data.
async function reloadProcedures(db) {
  const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
  const at = schema.indexOf('--  PART 4');
  if (at < 0) throw new Error('PART 4 not found in schema.sql');
  const part4 = schema.slice(schema.lastIndexOf('\n', at - 2) + 1);
  await runSql(`stored procedures -> ${db}`, part4, db);
}

module.exports = { reset, reloadProcedures, findMysql, runSql };

if (require.main === module) {
  const db = arg('db') || process.env.DB_NAME || 'grocery_mart';
  if (process.argv.includes('--procs-only')) {
    reloadProcedures(db).then(() => console.log('Procedures updated.')).catch((err) => { console.error(`\n${err.message}`); process.exit(1); });
    return;
  }
  reset({ db, days: arg('days') || 365, schemaOnly: process.argv.includes('--schema-only') })
    .then(() => console.log(`\nDatabase "${db}" is ready.`))
    .catch((err) => { console.error('\n' + err.message); process.exit(1); });
}
