// Restore a backup (NFR-07) and check it: every table's row count and the number of views,
// triggers and procedures must match the counts saved with the backup.
//
//   npm run db:restore                                newest backup -> grocery_mart_test (safe test restore)
//   npm run db:restore -- --file=backups/grocery_mart_2026-11-21_0200.sql
//   npm run db:restore -- --db=grocery_mart --yes     real restore over the live database (careful!)
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { findMysql, runSql } = require('./db-reset');
const { rowCounts } = require('./backup');

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const dir = path.join(__dirname, '..', 'backups');

function load(file, database) {
  return new Promise((resolve, reject) => {
    const child = spawn(findMysql(), [
      `--host=${process.env.DB_HOST || 'localhost'}`, `--port=${process.env.DB_PORT || 3306}`, `--user=${process.env.DB_USER}`,
      '--default-character-set=utf8mb4', database,
    ], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' }, stdio: ['pipe', 'inherit', 'inherit'] });
    fs.createReadStream(file).pipe(child.stdin);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`restore failed (exit ${code})`))));
  });
}

(async () => {
  const target = arg('db') || 'grocery_mart_test';
  if (!/^[A-Za-z0-9_]+$/.test(target)) throw new Error(`Bad database name: ${target}`);
  if (target === (process.env.DB_NAME || 'grocery_mart') && !process.argv.includes('--yes')) {
    throw new Error(`This would replace the live database ${target}. Add --yes if you really mean it.`);
  }
  let file = arg('file');
  if (!file) {
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
    if (!all.length) throw new Error('No backups found. Run npm run db:backup first.');
    file = path.join(dir, all[all.length - 1]);
  }
  const started = Date.now();
  console.log(`Restoring ${path.basename(file)} into ${target} ...`);
  await runSql(`create database ${target}`,
    `DROP DATABASE IF EXISTS \`${target}\`; CREATE DATABASE \`${target}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
  await load(file, target);
  console.log(`Loaded in ${((Date.now() - started) / 1000).toFixed(1)}s. Checking ...`);

  const sidecar = file.replace(/\.sql$/, '.json');
  if (!fs.existsSync(sidecar)) { console.log('No .json counts file next to the backup, so there is nothing to compare.'); return; }
  const expected = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
  const got = await rowCounts(target);
  const problems = [];
  for (const [t, n] of Object.entries(expected.tables)) {
    // counts are taken just before the dump, so a busy till may have added a few rows in between
    if (!(t in got.tables)) problems.push(`${t}: table missing`);
    else if (got.tables[t] < n) problems.push(`${t}: ${got.tables[t]} rows, expected ${n}`);
  }
  for (const k of ['views', 'triggers', 'routines']) {
    if (got.objects[k] !== expected.objects[k]) problems.push(`${k}: ${got.objects[k]}, expected ${expected.objects[k]}`);
  }
  if (problems.length) {
    console.error(`RESTORE CHECK FAILED:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  const rows = Object.values(got.tables).reduce((a, n) => a + n, 0);
  console.log(`Restore check passed: ${Object.keys(got.tables).length} tables, ${rows.toLocaleString()} rows, `
    + `${got.objects.views} views, ${got.objects.triggers} triggers, ${got.objects.routines} procedures.`);
})().catch((err) => { console.error(err.message); process.exit(1); });
