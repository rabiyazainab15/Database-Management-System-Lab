// Unit tests for the decision support formulas (src/dss.js), using the examples in the SRS.
// No database needed. Run:  npm run test:unit   (npm test runs these first, then the DB tests)
const dss = require('../src/dss');

const results = [];
function test(id, name, fn) {
  try { results.push({ id, name, ok: true, detail: fn() || '' }); } catch (err) { results.push({ id, name, ok: false, detail: err.message }); }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

test('FR-DSS-01', 'ROP = 10/day x 4 days + 15 = 55; stock 45 is flagged', () => {
  const rop = dss.reorderPoint({ avgDaily: 10, leadDays: 4, safety: 15 });
  expect(rop === 55, `ROP ${rop}`);
  expect(dss.needsReorder(45, rop, 10), 'stock 45 not flagged');
  expect(!dss.needsReorder(60, rop, 10), 'stock 60 flagged');
  return `ROP ${rop}; 45 flagged, 60 not`;
});

test('FR-DSS-01', 'Seasonal factor raises the ROP (Ramadan x1.5 -> 75)', () => {
  const rop = dss.reorderPoint({ avgDaily: 10, factor: 1.5, leadDays: 4, safety: 15 });
  expect(rop === 75, `ROP ${rop}`);
  return `ROP ${rop}`;
});

test('FR-DSS-01', 'A product that never sells is not flagged', () => {
  expect(!dss.needsReorder(0, dss.reorderPoint({ avgDaily: 0, leadDays: 4, safety: 0 }), 0), 'flagged');
});

test('FR-DSS-02', 'Suggested order = target - stock - already on order, in whole cartons', () => {
  const o = dss.suggestedOrder({ target: 200, stock: 45, onOrder: 60, factor: 24 });
  expect(o.base === 95 && o.units === 4, JSON.stringify(o));
  expect(dss.suggestedOrder({ target: 100, stock: 45, onOrder: 80, factor: 12 }).base === 0, 'negative order');
  return '95 units needed -> 4 cartons of 24';
});

test('FR-DSS-03', 'Moving average of 30, 35, 40 = 35', () => {
  const f = dss.sma([30, 35, 40], 3);
  expect(f === 35, `got ${f}`);
  expect(dss.sma([99, 30, 35, 40], 3) === 35, 'uses more than the last n');
  return `forecast ${f}`;
});

test('FR-DSS-04', 'Forecast series: each day = average of the n days before it', () => {
  const s = dss.smaSeries([30, 35, 40, 50], 3);
  expect(s[0] === null && s[2] === null && s[3] === 35, JSON.stringify(s));
});

test('FR-DSS-04', 'Accuracy (MAPE): forecast 35 vs actual 50 and 40 -> 78.75%', () => {
  const a = dss.accuracy([{ forecast: 35, actual: 50 }, { forecast: 35, actual: 40 }, { forecast: 20, actual: 0 }]);
  // errors 30% and 12.5% -> MAPE 21.25%; the zero-sales day is skipped
  expect(a.tested === 2 && near(a.mape, 21.25) && near(a.accuracy, 78.75), JSON.stringify(a));
  return `MAPE ${a.mape}%, accuracy ${a.accuracy}%`;
});

test('FR-DSS-05', 'Supplier ranking: price x0.5 + delivery x0.3 + reliability x0.2', () => {
  const ranked = dss.rankSuppliers([
    { name: 'A', costPerBase: 100, leadDays: 4, deliveries: 10, onTimePct: 90 },
    { name: 'B', costPerBase: 80, leadDays: 6, deliveries: 10, onTimePct: 70 },
    { name: 'C', costPerBase: 90, leadDays: 2, deliveries: 10, onTimePct: 95 },
  ]);
  // A: 80x.5 + 50x.3 + 90x.2 = 73;  B: 100x.5 + 33.3x.3 + 70x.2 = 74;  C: 88.9x.5 + 100x.3 + 95x.2 = 93.4
  const by = Object.fromEntries(ranked.map((r) => [r.name, r]));
  expect(near(by.A.score, 73) && near(by.B.score, 74) && near(by.C.score, 93.44), ranked.map((r) => `${r.name} ${r.score}`).join(', '));
  expect(ranked.map((r) => r.name).join('') === 'CBA', 'wrong order');
  return ranked.map((r) => `${r.name} ${r.score.toFixed(1)}`).join(' > ');
});

test('FR-DSS-05', 'A supplier that cannot supply the quantity is not ranked', () => {
  const ranked = dss.rankSuppliers([
    { name: 'A', costPerBase: 100, leadDays: 4, deliveries: 5, onTimePct: 100 },
    { name: 'X', costPerBase: 10, leadDays: 1, deliveries: 5, onTimePct: 100, eligible: false },
  ]);
  expect(ranked[0].name === 'A' && near(ranked[0].score, 100) && ranked[1].score === null, JSON.stringify(ranked));
  return 'X skipped; A scored 100 against itself';
});

test('FR-PRC-05', 'Markdown never takes the price below cost', () => {
  expect(dss.maxMarkdownPct(80, 100) === 20, 'max');
  expect(dss.suggestedMarkdown(30, 80, 100) === 20, 'capped to cost');
  expect(dss.suggestedMarkdown(15, 80, 100) === 15, 'rule kept');
  expect(dss.suggestedMarkdown(null, 80, 100) === 0, 'no rule');
  return 'rule 30% capped to 20% (cost 80, price 100)';
});

for (const r of results) {
  console.log(`${r.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${r.id.padEnd(10)} ${r.name}`);
  if (r.detail) console.log(`      ${r.ok ? '' : '\x1b[31m'}${r.detail}\x1b[0m`);
}
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass} of ${results.length} unit tests passed.\n`);
if (pass !== results.length) process.exit(1);
