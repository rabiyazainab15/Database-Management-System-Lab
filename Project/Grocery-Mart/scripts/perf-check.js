// Speed check (NFR-03, NFR-04) against the running app and its full 12-month database.
//   1. start the app:   npm start        (or npm run dev)
//   2. in a second terminal:   npm run perf
// Each request is timed 3 times and the slowest time is reported. Uses the demo admin account
// unless PERF_USER / PERF_PASSWORD are set.
require('dotenv').config({ quiet: true });

const BASE = process.env.PERF_URL || `http://localhost:${process.env.PORT || 5050}`;
const RUNS = 3;
let cookie = '';

async function call(path, body) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 120)}`);
  return { res, json: text ? JSON.parse(text) : null };
}

async function time(fn) {
  let worst = 0;
  for (let i = 0; i < RUNS; i++) {
    const t = process.hrtime.bigint();
    await fn();
    worst = Math.max(worst, Number(process.hrtime.bigint() - t) / 1e6);
  }
  return worst;
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.PERF_USER || 'admin', password: process.env.PERF_PASSWORD || 'Admin@123' }),
  }).catch(() => { throw new Error(`Cannot reach ${BASE}. Start the app first (npm start).`); });
  if (!login.ok) throw new Error(`Login failed (HTTP ${login.status}).`);
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];

  const today = new Date();
  const yearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate() + 1);
  const monthStart = ymd(new Date(today.getFullYear(), today.getMonth(), 1));
  const year = `from=${ymd(yearAgo)}&to=${ymd(today)}`;

  // barcodes to scan: real ones from the price list
  const { json: products } = await call('/api/products?limit=50');
  const list = Array.isArray(products) ? products : products.rows || products.products || [];
  const codes = [];
  for (const p of list.slice(0, 10)) {
    const { json: detail } = await call(`/api/products/${p.id || p.productId}`);
    for (const u of detail.units || []) if (u.barcode && u.isSellable && u.isActive !== false) codes.push(u.barcode);
  }

  const checks = [
    ['NFR-03', 'Barcode lookup, whole batch of scans (billing screen)', 1000, async () => {
      for (const c of codes.length ? codes : ['P001']) await call(`/api/products/lookup?code=${encodeURIComponent(c)}`);
    }, codes.length ? `${codes.length} scans per run` : 'short code P001'],
    ['NFR-03', 'Unknown barcode (not found)', 1000, () => call('/api/products/lookup?code=0000000000000').catch(() => {})],
    ['NFR-04', 'Report: this month', 5000, () => call(`/api/reports/summary?from=${monthStart}&to=${ymd(today)}`)],
    ['NFR-04', 'Report: full 12 months (vs last period and last year)', 5000, () => call(`/api/reports/summary?${year}`)],
    ['NFR-04', 'Profit & loss month by month (12 months)', 5000, () => call('/api/reports/pnl-monthly?months=12')],
    ['NFR-04', 'Sales by category (12 months)', 5000, () => call(`/api/reports/breakdown?by=category&${year}`)],
    ['NFR-04', 'Product performance (12 months)', 5000, () => call(`/api/reports/products?${year}`)],
    ['NFR-04', 'Seasonal comparison', 5000, () => call('/api/reports/seasonal')],
    ['NFR-04', 'Stock value report', 5000, () => call('/api/reports/stock')],
    ['FR-DSS-01', 'Reorder suggestions (90-day demand, all products)', 5000, () => call('/api/smart/reorder')],
  ];

  console.log(`Speed check against ${BASE} (slowest of ${RUNS} runs)\n`);
  let fails = 0;
  for (const [id, name, limit, fn, note] of checks) {
    let ms;
    try { ms = await time(fn); } catch (err) { console.log(`\x1b[31mERROR\x1b[0m ${id.padEnd(9)} ${name}: ${err.message}`); fails++; continue; }
    const ok = ms < limit;
    if (!ok) fails++;
    console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mSLOW\x1b[0m'}  ${id.padEnd(9)} ${name.padEnd(54)} ${String(Math.round(ms)).padStart(5)} ms  (limit ${limit / 1000} s)${note ? `  ${note}` : ''}`);
  }
  console.log(`\n${checks.length - fails} of ${checks.length} within the limit.`);
  process.exit(fails ? 1 : 0);
})().catch((err) => { console.error(err.message); process.exit(1); });
