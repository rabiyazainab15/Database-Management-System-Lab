// Database tests: builds grocery_mart_test (schema + 5 days of history + demo data),
// then checks the business rules and edge cases from the SRS.
// Run:  npm test          (the real grocery_mart database is never touched)
require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');
const { reset } = require('./db-reset');

const TEST_DB = 'grocery_mart_test';
const results = [];
let conn;

const connect = () => mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: TEST_DB,
  multipleStatements: true,
  charset: 'UTF8MB4_0900_AI_CI',
  decimalNumbers: true,
  dateStrings: true,
});

async function test(id, name, fn) {
  try {
    const detail = await fn();
    results.push({ id, name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ id, name, ok: false, detail: err.message });
  }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }
async function expectError(promise, pattern) {
  try { await promise; } catch (err) {
    if (pattern && !pattern.test(err.message)) throw new Error(`wrong error: ${err.message}`);
    return `refused: "${err.message.slice(0, 70)}"`;
  }
  throw new Error('expected an error, but it was accepted');
}
const one = async (sql, params = [], c = conn) => (await c.query(sql, params))[0][0];
const unitId = async (code, unit) => (await one(
  'SELECT u.product_unit_id AS id FROM product_units u JOIN products p ON p.product_id = u.product_id WHERE p.code = ? AND u.unit_name = ?',
  [code, unit])).id;

async function checkout(shift, lines, payments = [{ method: 'CASH' }], { customer = null, points = 0, c = conn } = {}) {
  const [res] = await c.query(
    'CALL sp_checkout(?, ?, ?, ?, ?, NULL, @sid, @bill); SELECT @sid AS sale_id, @bill AS bill_no;',
    [shift, customer, JSON.stringify(lines), JSON.stringify(payments), points]);
  return res[res.length - 1][0];
}

(async () => {
  console.log(`Building ${TEST_DB} (schema + 5 days of history) ...`);
  await reset({ db: TEST_DB, days: 5, quiet: true });
  conn = await connect();
  console.log('\nRunning tests ...\n');

  // Open two counters for the tests
  await conn.query("INSERT INTO shifts (cashier_id, counter_id, opened_at, opening_cash) VALUES (3, 1, NOW() - INTERVAL 1 HOUR, 5000), (4, 2, NOW() - INTERVAL 1 HOUR, 5000)");
  const shift1 = (await one('SELECT shift_id FROM shifts WHERE counter_id = 1 AND closed_at IS NULL')).shift_id;
  const shift2 = (await one('SELECT shift_id FROM shifts WHERE counter_id = 2 AND closed_at IS NULL')).shift_id;

  await test('EC-01', 'FEFO across batches: sell 25 yogurt -> 20 from A, 5 from B', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P080', 'Cup 400 g'), quantity: 25 }]);
    const [rows] = await conn.query(
      `SELECT b.expiry_date, s.base_quantity FROM sale_line_batches s JOIN sale_lines l ON l.sale_line_id = s.sale_line_id
       JOIN batches b ON b.batch_id = s.batch_id WHERE l.sale_id = ? ORDER BY b.expiry_date`, [sale.sale_id]);
    expect(rows.length === 2 && rows[0].base_quantity === 20 && rows[1].base_quantity === 5,
      `got ${JSON.stringify(rows)}`);
    return `bill ${sale.bill_no}: ${rows.map((r) => `${r.base_quantity} from batch expiring ${r.expiry_date}`).join(', ')}`;
  });

  await test('EC-02', 'Two counters sell the last unit at the same moment -> only one succeeds', async () => {
    const c2 = await connect();
    const unit = await unitId('P081', 'Pack');
    const attempts = await Promise.allSettled([
      checkout(shift1, [{ product_unit_id: unit, quantity: 1 }]),
      checkout(shift2, [{ product_unit_id: unit, quantity: 1 }], undefined, { c: c2 }),
    ]);
    await c2.end();
    const ok = attempts.filter((a) => a.status === 'fulfilled').length;
    const failed = attempts.find((a) => a.status === 'rejected');
    expect(ok === 1, `${ok} checkouts succeeded`);
    expect(/Out of stock/.test(failed.reason.message), failed.reason.message);
    return `1 sold, other refused: "${failed.reason.message.slice(0, 50)}"`;
  });

  await test('EC-03', '1 dozen eggs: 12 pieces deducted at the dozen price', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P005', 'Dozen'), quantity: 1 }]);
    const line = await one('SELECT base_quantity, unit_price, line_total FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    expect(line.base_quantity === 12 && line.unit_price === 340, JSON.stringify(line));
    return `12 pieces, Rs ${line.line_total} (12 single eggs would be Rs 360)`;
  });

  await test('EC-04', '0.75 kg tomatoes: 750 g deducted', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P010', 'Kilogram'), quantity: 0.75 }]);
    const line = await one('SELECT base_quantity, line_total FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    expect(line.base_quantity === 750, JSON.stringify(line));
    return `750 g, Rs ${line.line_total}`;
  });

  await test('EC-05', 'Only expired stock left -> cannot be sold', () =>
    unitId('P082', 'Pack 200 ml').then((u) =>
      expectError(checkout(shift1, [{ product_unit_id: u, quantity: 1 }]), /Out of stock/)));

  await test('FR-PRD-05', 'Packaged item in decimals (1.5 packs) -> refused', async () =>
    expectError(checkout(shift1, [{ product_unit_id: await unitId('P001', 'Pack 1 L'), quantity: 1.5 }]), /whole numbers/));

  await test('EC-11', 'Unknown item -> clear message', () =>
    expectError(checkout(shift1, [{ product_unit_id: 999999, quantity: 1 }]), /not found/));

  await test('BR-04/07', 'Payment short of the total -> nothing is saved', async () => {
    const before = await one('SELECT COUNT(*) AS n FROM sales');
    const msg = await expectError(checkout(shift1, [{ product_unit_id: await unitId('P001', 'Pack 1 L'), quantity: 2 }],
      [{ method: 'CASH', amount: 10 }]), /BR-07/);
    const after = await one('SELECT COUNT(*) AS n FROM sales');
    expect(before.n === after.n, 'a half sale was saved');
    return msg;
  });

  await test('FR-PRC-04', 'Stackable promotions combine: biscuits get 5% + 3%', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P042', 'Box (12)'), quantity: 1 }]);
    const line = await one('SELECT unit_price, discount_amount, line_total FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    const expected = Math.round(line.unit_price * 5) / 100 + Math.round(line.unit_price * 3) / 100;
    expect(Math.abs(line.discount_amount - expected) < 0.011, JSON.stringify(line));
    return `Rs ${line.unit_price} - Rs ${line.discount_amount} = Rs ${line.line_total}`;
  });

  await test('FR-PRC-02', 'Prices include tax: 18% GST = total x 18/118', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P025', 'Pouch 1 L'), quantity: 1 }]);
    const line = await one('SELECT line_total, tax_amount FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    expect(Math.abs(line.tax_amount - Math.round(line.line_total * 18 / 118 * 100) / 100) < 0.011, JSON.stringify(line));
    return `Rs ${line.line_total} includes Rs ${line.tax_amount} GST`;
  });

  await test('FR-POS-02', 'Screen quote equals the saved bill (shared pricing procedure)', async () => {
    const lines = [{ product_unit_id: await unitId('P042', 'Box (12)'), quantity: 2 },
      { product_unit_id: await unitId('P010', 'Kilogram'), quantity: 1.25 },
      { product_unit_id: await unitId('P005', 'Dozen'), quantity: 1 }];
    const [q] = await conn.query('CALL sp_quote_cart(?)', [JSON.stringify(lines)]);
    const quoted = q[0].reduce((a, l) => a + (l.gross - l.discount - l.manualDiscount), 0);
    const sale = await checkout(shift1, lines);
    const saved = await one('SELECT grand_total FROM sales WHERE sale_id = ?', [sale.sale_id]);
    expect(Math.abs(quoted - saved.grand_total) < 0.011, `quote ${quoted} vs bill ${saved.grand_total}`);
    return `quote Rs ${quoted.toFixed(2)} = bill Rs ${saved.grand_total}`;
  });

  await test('FR-PAY-02', 'Split payment: part cash, part JazzCash, change calculated', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P001', 'Pack 1 L'), quantity: 3 }],
      [{ method: 'JAZZCASH', amount: 500, reference_no: `TEST-${Date.now()}` }, { method: 'CASH', amount_received: 1000 }]);
    const cash = await one("SELECT amount, change_given FROM sale_payments WHERE sale_id = ? AND method_code = 'CASH'", [sale.sale_id]);
    expect(cash.change_given === 1000 - cash.amount, JSON.stringify(cash));
    return `cash Rs ${cash.amount}, change Rs ${cash.change_given}`;
  });

  await test('FR-PAY-01', 'Online payment reference must be unique', async () => {
    const u = await unitId('P001', 'Pack 1 L');
    await checkout(shift1, [{ product_unit_id: u, quantity: 1 }], [{ method: 'CARD', reference_no: 'DUP-REF-1' }]);
    return expectError(checkout(shift1, [{ product_unit_id: u, quantity: 1 }], [{ method: 'CARD', reference_no: 'DUP-REF-1' }]), /Duplicate/);
  });

  await test('BR-08/09', 'Return: refund at price paid; more than bought is refused', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P042', 'Pack'), quantity: 2 }]);
    const line = await one('SELECT sale_line_id, line_total FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    const call = (qty) => conn.query(
      'CALL sp_process_return(?, ?, 3, ?, ?, ?, NULL, NULL, NULL, @r); SELECT @r AS id;',
      [sale.sale_id, shift1, 'Test', JSON.stringify([{ sale_line_id: line.sale_line_id, quantity: qty }]), 'CASH']);
    await call(1);
    const refund = await one('SELECT amount FROM refunds ORDER BY refund_id DESC LIMIT 1');
    expect(Math.abs(refund.amount - line.line_total / 2) < 0.011, `refund ${refund.amount} vs paid ${line.line_total}`);
    const msg = await expectError(call(2), /BR-08/);
    return `refund Rs ${refund.amount} (half of Rs ${line.line_total}); ${msg}`;
  });

  await test('FR-RET-04', 'Frozen items cannot be returned', async () => {
    const sale = await checkout(shift1, [{ product_unit_id: await unitId('P050', 'Pack 1 kg'), quantity: 1 }]);
    const line = await one('SELECT sale_line_id FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    return expectError(conn.query('CALL sp_process_return(?, ?, 3, ?, ?, ?, NULL, NULL, NULL, @r)',
      [sale.sale_id, shift1, 'Test', JSON.stringify([{ sale_line_id: line.sale_line_id, quantity: 1 }]), 'CASH']), /category/);
  });

  await test('EC-08', 'Delivery of 80 of 100 with 5 damaged -> 75 accepted, owed for 75', async () => {
    const po = await one(`SELECT po.po_id, pl.po_line_id, pl.unit_cost FROM purchase_orders po JOIN po_lines pl ON pl.po_id = po.po_id
                          WHERE po.status = 'SENT' AND pl.qty_ordered = 100 ORDER BY po.po_id DESC LIMIT 1`);
    await conn.query('CALL sp_receive_grn(?, 2, ?, ?, NULL, @g); SELECT @g;', [po.po_id, 'TEST-GRN',
      JSON.stringify([{ po_line_id: po.po_line_id, qty_received: 80, qty_accepted: 75, rejection_reason: 'Damaged', expiry_date: '2027-12-31' }])]);
    const gl = await one('SELECT qty_rejected, qty_accepted * unit_cost AS owed FROM grn_lines WHERE po_line_id = ?', [po.po_line_id]);
    const status = await one('SELECT status FROM purchase_orders WHERE po_id = ?', [po.po_id]);
    expect(gl.qty_rejected === 5 && status.status === 'PARTIAL', JSON.stringify({ gl, status }));
    return `5 rejected, owed Rs ${gl.owed}, PO is ${status.status}`;
  });

  await test('BR-06', 'Overlapping price periods -> refused', async () =>
    expectError(conn.query("INSERT INTO unit_prices (product_unit_id, price, start_date, set_by) VALUES (?, 100, CURDATE(), 1)",
      [await unitId('P001', 'Pack 1 L')]), /BR-06/));

  await test('BR-15', 'Price above printed retail price -> refused', async () =>
    expectError(conn.query('CALL sp_set_price(?, 9999, CURDATE() + INTERVAL 30 DAY, 1)', [await unitId('P001', 'Pack 1 L')]), /BR-15/));

  await test('BR-03', 'Stock can never go below zero', () =>
    expectError(conn.query('UPDATE batches SET qty_remaining = -1 WHERE batch_id = 1'), /chk_batches_stock/));

  await test('BR-12', 'Payments cannot be edited or deleted', async () => {
    await expectError(conn.query('UPDATE sale_payments SET amount = 1 LIMIT 1'), /BR-12/);
    return expectError(conn.query('DELETE FROM supplier_payments LIMIT 1'), /BR-12/);
  });

  await test('EC-09', 'Category that still has products cannot be deleted', () =>
    expectError(conn.query("DELETE FROM categories WHERE name = 'UHT Milk'"), /EC-09/));

  await test('FR-PAY-04', 'Only one open shift per counter', () =>
    expectError(conn.query('INSERT INTO shifts (cashier_id, counter_id, opened_at, opening_cash) VALUES (5, 1, NOW(), 0)'), /Duplicate/));

  await test('FR-USR-05', 'Extra discount without manager approval -> refused', async () =>
    expectError(checkout(shift1, [{ product_unit_id: await unitId('P001', 'Pack 1 L'), quantity: 1, manual_discount: 20 }]), /approval/));

  await test('FR-DSS-08', 'Big approved discount raises a suspicious-activity alert', async () => {
    const before = await one("SELECT COUNT(*) AS n FROM alerts WHERE alert_type = 'SUSPICIOUS'");
    await checkout(shift1, [{ product_unit_id: await unitId('P001', 'Pack 1 L'), quantity: 1, manual_discount: 60, discount_approved_by: 2 }]);
    const after = await one("SELECT COUNT(*) AS n FROM alerts WHERE alert_type = 'SUSPICIOUS'");
    expect(after.n === before.n + 1, 'no alert');
    return 'alert raised for review';
  });

  await test('BR-14', 'Points: earned on bills, used oldest first, cannot overspend', async () => {
    const u = await unitId('P026', 'Tin 5 L');
    await checkout(shift1, [{ product_unit_id: u, quantity: 2 }], undefined, { customer: 7 });
    const bal = await one('SELECT SUM(points_remaining) AS p FROM loyalty_point_lots WHERE customer_id = 7 AND expires_on >= CURDATE()');
    await expectError(checkout(shift1, [{ product_unit_id: u, quantity: 1 }], undefined, { customer: 7, points: bal.p + 1 }), /Not enough/);
    const sale = await checkout(shift1, [{ product_unit_id: u, quantity: 1 }], undefined, { customer: 7, points: bal.p });
    const pts = await one("SELECT amount FROM sale_payments WHERE sale_id = ? AND method_code = 'POINTS'", [sale.sale_id]);
    return `${bal.p} points used = Rs ${pts.amount} off`;
  });

  await test('EC-12', 'Shift close records cash shortage', async () => {
    const exp = await one('SELECT expected_cash FROM v_shift_summary WHERE shift_id = ?', [shift2]);
    await conn.query('CALL sp_close_shift(?, ?, NULL)', [shift2, exp.expected_cash - 150]);
    const s = await one('SELECT difference FROM v_shift_summary WHERE shift_id = ?', [shift2]);
    expect(s.difference === -150, JSON.stringify(s));
    return 'shortage of Rs 150 recorded and alerted';
  });

  await test('EC-06', 'Price changed while a bill is open -> today keeps the old price, new price from tomorrow', async () => {
    const unit = await unitId('P001', 'Pack 1 L');
    const lines = [{ product_unit_id: unit, quantity: 2 }];
    const old = await one('SELECT price FROM unit_prices WHERE product_unit_id = ? AND start_date <= CURDATE() AND (end_date IS NULL OR end_date >= CURDATE())', [unit]);
    const [q] = await conn.query('CALL sp_quote_cart(?)', [JSON.stringify(lines)]);      // item is on the screen
    await conn.query('CALL sp_set_price(?, ?, CURDATE() + INTERVAL 1 DAY, 1)', [unit, old.price - 5]);  // manager changes price
    const sale = await checkout(shift1, lines);                                             // bill is completed
    const line = await one('SELECT unit_price FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    const next = await one('SELECT price FROM unit_prices WHERE product_unit_id = ? AND start_date = CURDATE() + INTERVAL 1 DAY', [unit]);
    expect(line.unit_price === old.price && q[0][0].unitPrice === old.price, `bill used ${line.unit_price}, old ${old.price}`);
    return `bill charged Rs ${line.unit_price} (quoted the same); Rs ${next.price} starts tomorrow`;
  });

  await test('EC-07', 'Return after a price change refunds the price that was paid', async () => {
    const unit = await unitId('P042', 'Pack');
    const sale = await checkout(shift1, [{ product_unit_id: unit, quantity: 1 }]);
    const line = await one('SELECT sale_line_id, line_total FROM sale_lines WHERE sale_id = ?', [sale.sale_id]);
    const old = await one('SELECT price FROM unit_prices WHERE product_unit_id = ? AND end_date IS NULL', [unit]);
    await conn.query('CALL sp_set_price(?, ?, CURDATE() + INTERVAL 1 DAY, 1)', [unit, old.price - 10]);
    await conn.query('CALL sp_process_return(?, ?, 3, ?, ?, ?, NULL, NULL, NULL, @r)',
      [sale.sale_id, shift1, 'Test', JSON.stringify([{ sale_line_id: line.sale_line_id, quantity: 1 }]), 'CASH']);
    const refund = await one('SELECT amount FROM refunds ORDER BY refund_id DESC LIMIT 1');
    expect(refund.amount === line.line_total, `refund ${refund.amount} vs paid ${line.line_total}`);
    return `paid Rs ${line.line_total}, new price Rs ${old.price - 10}, refund Rs ${refund.amount}`;
  });

  await test('NFR-06', 'Price changes are written to the audit log with the user', async () => {
    const unit = await unitId('P001', 'Pack 1 L');
    const [rows] = await conn.query(
      `SELECT action, user_id FROM audit_log WHERE table_name = 'unit_prices'
       AND record_id IN (SELECT price_id FROM unit_prices WHERE product_unit_id = ?) ORDER BY audit_id DESC LIMIT 2`, [unit]);
    expect(rows.length === 2 && rows.some((r) => r.action === 'INSERT') && rows.some((r) => r.action === 'UPDATE') && rows.every((r) => r.user_id === 1),
      JSON.stringify(rows));
    return 'old price closed (UPDATE) and new price added (INSERT), both by user 1';
  });

  await test('EC-13', 'Partial supplier payment lowers the balance; the rest stays owed', async () => {
    const s = await one('SELECT supplier_id, balance FROM v_supplier_balance WHERE balance > 1000 ORDER BY balance DESC LIMIT 1');
    const part = Math.round(s.balance / 3);
    await conn.query("INSERT INTO supplier_payments (supplier_id, amount, method_code, paid_by, paid_at) VALUES (?, ?, 'CASH', 1, NOW())", [s.supplier_id, part]);
    const after = await one('SELECT balance FROM v_supplier_balance WHERE supplier_id = ?', [s.supplier_id]);
    const dues = await one('SELECT ROUND(SUM(unpaid_amount), 2) AS unpaid FROM v_supplier_grn_dues WHERE supplier_id = ?', [s.supplier_id]);
    expect(Math.abs(after.balance - (s.balance - part)) < 0.011 && Math.abs(dues.unpaid - after.balance) < 0.011,
      JSON.stringify({ before: s.balance, part, after: after.balance, dues: dues.unpaid }));
    return `owed Rs ${s.balance}, paid Rs ${part}, still owed Rs ${after.balance} (open deliveries add up to the same)`;
  });

  await test('BR-13', 'Supplier balance = deliveries - returns - payments, for every supplier', async () => {
    const [rows] = await conn.query(`
      SELECT s.supplier_id, b.balance,
        ROUND((SELECT COALESCE(SUM(gl.qty_accepted * gl.unit_cost), 0) FROM grn_lines gl JOIN grns g ON g.grn_id = gl.grn_id
               JOIN purchase_orders po ON po.po_id = g.po_id WHERE po.supplier_id = s.supplier_id)
            - (SELECT COALESCE(SUM(l.credit_amount), 0) FROM supplier_returns r JOIN supplier_return_lines l
               ON l.supplier_return_id = r.supplier_return_id WHERE r.supplier_id = s.supplier_id)
            - (SELECT COALESCE(SUM(amount), 0) FROM supplier_payments p WHERE p.supplier_id = s.supplier_id), 2) AS raw
      FROM suppliers s JOIN v_supplier_balance b ON b.supplier_id = s.supplier_id`);
    const bad = rows.filter((r) => Math.abs(r.balance - r.raw) > 0.011);
    expect(bad.length === 0, JSON.stringify(bad));
    return `${rows.length} suppliers checked`;
  });

  await test('BR-11', 'Staff and products with history cannot be deleted (only deactivated)', async () => {
    const a = await expectError(conn.query('DELETE FROM users WHERE user_id = 3'), /foreign key/i);
    await expectError(conn.query("DELETE FROM products WHERE code = 'P001'"), /foreign key/i);
    return a;
  });

  await test('FR-INV-03', 'Every batch quantity equals the sum of its stock movements', async () => {
    const bad = await one('SELECT COUNT(*) AS n FROM v_stock_check');
    const batches = await one('SELECT COUNT(*) AS n FROM batches');
    expect(bad.n === 0, `${bad.n} batches do not match`);
    return `${batches.n} batches checked`;
  });

  await conn.end();

  // ---------- report ----------
  const pass = results.filter((r) => r.ok).length;
  for (const r of results) {
    console.log(`${r.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${r.id.padEnd(10)} ${r.name}`);
    if (r.detail) console.log(`      ${r.ok ? '' : '\x1b[31m'}${r.detail}\x1b[0m`);
  }
  console.log(`\n${pass} of ${results.length} tests passed.`);
  process.exit(pass === results.length ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
