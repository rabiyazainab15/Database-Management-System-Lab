// Builds database/seed.sql: master data, 12 months of trading history and demo scenarios.
// Run:  npm run db:seed:build      (then  npm run db:reset  to load it)
// The output is deterministic, so every teammate gets the same master data.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

// ---------- small helpers --------------------------------------------
let seed = 20261121;
function rand() { // mulberry32: same numbers every run
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`);
const row = (vals) => `(${vals.map(q).join(', ')})`;
const insert = (table, cols, rows) =>
  `INSERT INTO ${table} (${cols.join(', ')}) VALUES\n  ${rows.map(row).join(',\n  ')};\n`;
let eanSeq = 1000;
function ean13() {
  const base = '20' + String(eanSeq++).padStart(10, '0'); // 20x = in-store range, not a real brand
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(base[i]) * (i % 2 ? 3 : 1);
  return base + ((10 - (sum % 10)) % 10);
}

// ---------- people & places ------------------------------------------
const demoPasswords = { admin: 'Admin@123', manager: 'Manager@123', cashier: 'Cashier@123' };
const roles = ['Admin', 'Manager', 'Cashier'];
const users = [
  [1, 'admin', demoPasswords.admin, 'Store Admin', 1],
  [2, 'manager', demoPasswords.manager, 'Usman Tariq', 2],
  [3, 'cashier1', demoPasswords.cashier, 'Sana Iqbal', 3],
  [4, 'cashier2', demoPasswords.cashier, 'Bilal Ahmed', 3],
  [5, 'cashier3', demoPasswords.cashier, 'Hira Khan', 3],
];

const permissions = [
  ['dashboard.view', 'See the dashboard', ['Admin', 'Manager', 'Cashier']],
  ['users.manage', 'Add, edit and deactivate staff', ['Admin']],
  ['permissions.manage', 'Change what each role may do', ['Admin']],
  ['settings.manage', 'Change system settings', ['Admin']],
  ['activity.view', 'View the activity log', ['Admin']],
  ['products.view', 'View products and prices', ['Admin', 'Manager']],
  ['products.edit', 'Add and edit products and units', ['Admin', 'Manager']],
  ['categories.edit', 'Manage departments and categories', ['Admin', 'Manager']],
  ['prices.edit', 'Change prices and tax classes', ['Admin', 'Manager']],
  ['promotions.edit', 'Manage promotions', ['Admin', 'Manager']],
  ['inventory.view', 'View stock and batches', ['Admin', 'Manager']],
  ['inventory.adjust', 'Stock adjustments', ['Admin', 'Manager']],
  ['inventory.writeoff', 'Write off damaged or expired stock', ['Admin', 'Manager']],
  ['stockcount.manage', 'Record and post stock counts', ['Admin', 'Manager']],
  ['markdowns.approve', 'Approve near-expiry discounts', ['Admin', 'Manager']],
  ['suppliers.manage', 'Manage suppliers', ['Admin', 'Manager']],
  ['purchasing.manage', 'Create purchase orders', ['Admin', 'Manager']],
  ['grn.receive', 'Receive deliveries (GRN)', ['Admin', 'Manager']],
  ['supplier_payments.manage', 'Record supplier payments', ['Admin', 'Manager']],
  ['pos.sell', 'Bill customers', ['Admin', 'Manager', 'Cashier']],
  ['pos.return', 'Process returns', ['Admin', 'Manager', 'Cashier']],
  ['pos.approve', 'Approve voids, big refunds and extra discounts', ['Admin', 'Manager']],
  ['shifts.manage', 'Open and close own shift', ['Admin', 'Manager', 'Cashier']],
  ['customers.manage', 'Manage customers and loyalty', ['Admin', 'Manager', 'Cashier']],
  ['finance.view', 'View cash book and supplier accounts', ['Admin', 'Manager']],
  ['expenses.manage', 'Record operating expenses', ['Admin', 'Manager']],
  ['reports.view', 'View reports and analytics', ['Admin', 'Manager']],
  ['alerts.view', 'View and review alerts', ['Admin', 'Manager']],
];

const settings = [
  ['mart_name', 'Grocery Mart', 'Name printed on receipts'],
  ['mart_address', 'Main Boulevard, Lahore', 'Address printed on receipts'],
  ['mart_phone', '042-111-000-000', 'Phone printed on receipts'],
  ['currency', 'PKR', 'Currency code'],
  ['return_days', '7', 'Days after purchase that a return is accepted'],
  ['near_expiry_days', '7', 'Batches expiring within this many days are near expiry'],
  ['refund_approval_limit', '2000', 'Refunds above this amount (Rs) need a manager'],
  ['discount_alert_pct', '10', 'Extra discounts above this % raise a suspicious-activity alert'],
  ['void_alert_count', '3', 'Voids by one cashier in 7 days that raise an alert'],
  ['refund_alert_count', '5', 'Refunds by one user in 7 days that raise an alert'],
  ['points_per_100', '1', 'Loyalty points earned per Rs 100 spent'],
  ['point_value', '1', 'Rupee value of one loyalty point'],
  ['points_expiry_days', '180', 'Days after which unused points expire'],
  ['dead_stock_days', '60', 'No sale for this many days = dead stock'],
  ['forecast_period_days', '7', 'Default moving-average period for forecasts'],
  ['rank_weight_price', '0.50', 'Supplier ranking weight: price'],
  ['rank_weight_delivery', '0.30', 'Supplier ranking weight: delivery speed'],
  ['rank_weight_reliability', '0.20', 'Supplier ranking weight: on-time %'],
  ['count_diff_alert_value', '1000', 'Stock-count differences worth more than this (Rs) raise an alert'],
];

// lead time, payment terms, % of deliveries that arrive late (history only)
const suppliers = [
  [1, 'Al-Noor Traders', 'Imran Saleem', '0300-1111001', 'sales@alnoor.example', 'Shah Alam Market, Lahore', 15, 3, 10],
  [2, 'Fresh Valley Produce', 'Kashif Mehmood', '0300-1111002', 'orders@freshvalley.example', 'Badami Bagh Sabzi Mandi, Lahore', 7, 1, 5],
  [3, 'Metro Dairy Distributors', 'Nadia Farooq', '0300-1111003', 'supply@metrodairy.example', 'Kot Lakhpat, Lahore', 15, 2, 15],
  [4, 'Rehman Wholesale', 'Abdul Rehman', '0300-1111004', 'info@rehmanwholesale.example', 'Akbari Mandi, Lahore', 30, 5, 25],
  [5, 'City Beverages Co.', 'Faisal Javed', '0300-1111005', 'dispatch@citybev.example', 'Sundar Industrial Estate, Lahore', 15, 2, 8],
  [6, 'Punjab Rice Mills', 'Tahir Naveed', '0300-1111006', 'rice@punjabmills.example', 'Muridke, Sheikhupura', 10, 2, 5],
];
const supId = { S1: 1, S2: 2, S3: 3, S4: 4, S5: 5, S6: 6 };
const supLead = Object.fromEntries(suppliers.map((s) => [s[0], s[7]]));

// ---------- product catalogue ----------------------------------------
// u: [unit name, factor, price (null = not sold), printed price, qty spec [min,max,step], mix weight, flags]
//    flags: 'buy' = purchase unit, 'int:XXX' = internal code instead of barcode
// w: share of daily bill lines (0 = demo item, no history)
// s: seasonal multipliers  r = Ramadan, e = Eid, s = summer, w = winter
const P = (code, name, brand, cat, tax, base, loose, life, w, s, margin, sup, u) =>
  ({ code, name, brand, cat, tax, base, loose, life, w, s, margin, sup, u });
const catalog = [
  P('P001', 'UHT Milk 1 L', 'DairyFresh', 'Dairy > Milk > UHT Milk', 'EXEMPT', 'pc', false, 120, 14, { r: 1.2 }, 0.10, [['S3', 1], ['S4', 1.03]],
    [['Pack 1 L', 1, 290, 300, [1, 3, 1], 10], ['Carton (12)', 12, 3380, null, [1, 1, 1], 1, 'buy']]),
  P('P002', 'UHT Milk 250 ml', 'DairyFresh', 'Dairy > Milk > UHT Milk', 'EXEMPT', 'pc', false, 120, 6, {}, 0.10, [['S3', 1]],
    [['Pack 250 ml', 1, 85, 90, [1, 4, 1], 10], ['Carton (27)', 27, 2200, null, [1, 1, 1], 1, 'buy']]),
  P('P003', 'Fresh Milk (loose)', null, 'Dairy > Milk > Fresh Milk', 'EXEMPT', 'ml', true, 3, 8, { r: 1.2 }, 0.15, [['S2', 1]],
    [['Litre', 1000, 220, null, [0.5, 3, 0.5], 1, 'int:MLK'], ['Can (40 L)', 40000, null, null, null, 0, 'buy']]),
  P('P004', 'Plain Yogurt 500 g', 'DairyFresh', 'Dairy > Yogurt', 'EXEMPT', 'pc', false, 14, 9, { r: 1.3, s: 1.2 }, 0.12, [['S3', 1]],
    [['Cup 500 g', 1, 180, 190, [1, 2, 1], 10], ['Tray (10)', 10, 1750, null, [1, 1, 1], 1, 'buy']]),
  P('P005', 'Eggs', 'Farm Gold', 'Dairy > Eggs', 'EXEMPT', 'pc', false, 21, 10, { w: 1.3 }, 0.12, [['S2', 1], ['S3', 1.02]],
    [['Piece', 1, 30, null, [1, 6, 1], 3, 'int:EGG'], ['Dozen', 12, 340, null, [1, 2, 1], 6], ['Tray (30)', 30, 820, null, [1, 1, 1], 1, 'buy']]),
  P('P006', 'Butter 200 g', 'DairyFresh', 'Dairy > Butter & Cheese', 'STANDARD', 'pc', false, 90, 3, {}, 0.12, [['S3', 1], ['S4', 0.98]],
    [['Pack 200 g', 1, 520, 550, [1, 2, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),
  P('P007', 'Cheese Slices 200 g', 'DairyFresh', 'Dairy > Butter & Cheese', 'STANDARD', 'pc', false, 60, 2, {}, 0.12, [['S3', 1]],
    [['Pack 200 g', 1, 650, 690, [1, 2, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),

  P('P010', 'Tomatoes', null, 'Fruits & Vegetables > Vegetables', 'EXEMPT', 'g', true, 7, 12, { e: 1.6, r: 1.2 }, 0.25, [['S2', 1]],
    [['Kilogram', 1000, 160, null, [0.25, 2, 0.25], 1, 'int:TOM'], ['Crate (20 kg)', 20000, null, null, null, 0, 'buy']]),
  P('P011', 'Potatoes', null, 'Fruits & Vegetables > Vegetables', 'EXEMPT', 'g', true, 30, 12, {}, 0.25, [['S2', 1]],
    [['Kilogram', 1000, 90, null, [0.5, 3, 0.5], 1, 'int:POT'], ['Sack (50 kg)', 50000, null, null, null, 0, 'buy']]),
  P('P012', 'Onions', null, 'Fruits & Vegetables > Vegetables', 'EXEMPT', 'g', true, 30, 12, { e: 1.6 }, 0.25, [['S2', 1]],
    [['Kilogram', 1000, 120, null, [0.5, 3, 0.5], 1, 'int:ONI'], ['Sack (40 kg)', 40000, null, null, null, 0, 'buy']]),
  P('P013', 'Green Chillies', null, 'Fruits & Vegetables > Vegetables', 'EXEMPT', 'g', true, 5, 5, {}, 0.30, [['S2', 1]],
    [['Kilogram', 1000, 240, null, [0.25, 0.5, 0.25], 1, 'int:CHL'], ['Crate (10 kg)', 10000, null, null, null, 0, 'buy']]),
  P('P014', 'Bananas', null, 'Fruits & Vegetables > Fruits', 'EXEMPT', 'pc', false, 6, 7, { r: 1.5 }, 0.25, [['S2', 1]],
    [['Piece', 1, 15, null, [1, 6, 1], 1, 'int:BAN'], ['Dozen', 12, 170, null, [1, 2, 1], 4], ['Crate (120)', 120, null, null, null, 0, 'buy']]),
  P('P015', 'Apples', null, 'Fruits & Vegetables > Fruits', 'EXEMPT', 'g', true, 30, 6, { w: 1.2 }, 0.25, [['S2', 1]],
    [['Kilogram', 1000, 350, null, [0.5, 2, 0.5], 1, 'int:APL'], ['Crate (20 kg)', 20000, null, null, null, 0, 'buy']]),
  P('P016', 'Dates (Khajoor)', null, 'Fruits & Vegetables > Fruits', 'EXEMPT', 'g', true, 180, 1, { r: 8 }, 0.25, [['S2', 1], ['S1', 1.04]],
    [['Kilogram', 1000, 900, null, [0.25, 1, 0.25], 1, 'int:DAT'], ['Box (5 kg)', 5000, null, null, null, 0, 'buy']]),

  P('P020', 'Basmati Rice', 'Kisan Gold', 'Grocery Staples > Rice', 'EXEMPT', 'g', true, 365, 7, { r: 1.2, e: 1.3 }, 0.10, [['S1', 1], ['S4', 0.97], ['S6', 1.02]],
    [['Kilogram', 1000, 380, null, [1, 3, 1], 6, 'int:RBA'], ['Bag (5 kg)', 5000, 1800, 1850, [1, 1, 1], 2], ['Sack (50 kg)', 50000, null, null, null, 0, 'buy']]),
  P('P021', 'Sella Rice', 'Kisan Gold', 'Grocery Staples > Rice', 'EXEMPT', 'g', true, 365, 4, {}, 0.10, [['S1', 1], ['S6', 0.98]],
    [['Kilogram', 1000, 320, null, [1, 3, 1], 4, 'int:RSE'], ['Bag (5 kg)', 5000, 1550, 1600, [1, 1, 1], 1], ['Sack (25 kg)', 25000, null, null, null, 0, 'buy']]),
  P('P022', 'Wheat Flour (Atta) 10 kg', 'Chakki Fresh', 'Grocery Staples > Flour', 'EXEMPT', 'pc', false, 90, 5, { r: 1.2 }, 0.08, [['S1', 1], ['S4', 0.98]],
    [['Bag 10 kg', 1, 1250, 1300, [1, 1, 1], 1], ['Bundle (5 bags)', 5, null, null, null, 0, 'buy']]),
  P('P023', 'Masoor Daal', null, 'Grocery Staples > Pulses', 'EXEMPT', 'g', true, 270, 4, {}, 0.12, [['S1', 1], ['S4', 0.97]],
    [['Kilogram', 1000, 340, null, [0.5, 2, 0.5], 1, 'int:DMA'], ['Sack (25 kg)', 25000, null, null, null, 0, 'buy']]),
  P('P024', 'Chana Daal', null, 'Grocery Staples > Pulses', 'EXEMPT', 'g', true, 270, 4, { r: 1.6 }, 0.12, [['S1', 1], ['S4', 0.98]],
    [['Kilogram', 1000, 300, null, [0.5, 2, 0.5], 1, 'int:DCH'], ['Sack (25 kg)', 25000, null, null, null, 0, 'buy']]),
  P('P025', 'Cooking Oil 1 L Pouch', 'Golden Drop', 'Grocery Staples > Cooking Oil', 'STANDARD', 'pc', false, 270, 7, { r: 1.3 }, 0.08, [['S1', 1], ['S4', 0.98]],
    [['Pouch 1 L', 1, 560, 580, [1, 3, 1], 10], ['Carton (12)', 12, 6600, null, [1, 1, 1], 1, 'buy']]),
  P('P026', 'Cooking Oil 5 L Tin', 'Golden Drop', 'Grocery Staples > Cooking Oil', 'STANDARD', 'pc', false, 270, 2, { r: 1.3 }, 0.08, [['S1', 1], ['S4', 0.98]],
    [['Tin 5 L', 1, 2700, 2780, [1, 1, 1], 1], ['Carton (4)', 4, null, null, null, 0, 'buy']]),
  P('P027', 'Sugar', null, 'Grocery Staples > Sugar & Salt', 'STANDARD', 'g', true, null, 8, { r: 1.4 }, 0.07, [['S1', 1], ['S4', 0.98]],
    [['Kilogram', 1000, 155, null, [0.5, 3, 0.5], 1, 'int:SUG'], ['Sack (50 kg)', 50000, null, null, null, 0, 'buy']]),
  P('P028', 'Iodized Salt 800 g', 'Sea Pure', 'Grocery Staples > Sugar & Salt', 'EXEMPT', 'pc', false, null, 3, {}, 0.15, [['S1', 1], ['S4', 0.97]],
    [['Pack 800 g', 1, 70, 75, [1, 2, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),
  P('P029', 'Red Chilli Powder 200 g', 'Spice Route', 'Grocery Staples > Spices', 'STANDARD', 'pc', false, 365, 3, { e: 1.4 }, 0.15, [['S1', 1], ['S4', 0.97]],
    [['Pack 200 g', 1, 260, 270, [1, 2, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),

  P('P030', 'Mango Juice 200 ml', 'Sunny Sip', 'Beverages > Juices', 'STANDARD', 'pc', false, 180, 6, { r: 1.6, s: 1.5 }, 0.15, [['S5', 1], ['S4', 1.02]],
    [['Pack 200 ml', 1, 60, 65, [1, 6, 1], 10], ['Carton (24)', 24, 1350, null, [1, 1, 1], 1, 'buy']]),
  P('P031', 'Orange Juice 1 L', 'Sunny Sip', 'Beverages > Juices', 'STANDARD', 'pc', false, 180, 3, { r: 1.5, s: 1.3 }, 0.15, [['S5', 1]],
    [['Pack 1 L', 1, 380, 400, [1, 2, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),
  P('P032', 'Cola 1.5 L', 'Fizzup', 'Beverages > Soft Drinks', 'STANDARD', 'pc', false, 180, 7, { s: 1.6, r: 1.4, e: 1.5, w: 0.7 }, 0.15, [['S5', 1], ['S4', 1.03]],
    [['Bottle 1.5 L', 1, 220, 230, [1, 2, 1], 6], ['Pack (6)', 6, 1250, null, [1, 1, 1], 1, 'buy']]),
  P('P033', 'Cola 345 ml Can', 'Fizzup', 'Beverages > Soft Drinks', 'STANDARD', 'pc', false, 270, 5, { s: 1.7, w: 0.7 }, 0.15, [['S5', 1]],
    [['Can 345 ml', 1, 120, 125, [1, 4, 1], 1], ['Tray (24)', 24, null, null, null, 0, 'buy']]),
  P('P034', 'Mineral Water 1.5 L', 'Pure Spring', 'Beverages > Water', 'STANDARD', 'pc', false, 365, 6, { s: 1.8, w: 0.8 }, 0.18, [['S5', 1], ['S4', 1.02]],
    [['Bottle 1.5 L', 1, 100, 110, [1, 3, 1], 4], ['Pack (6)', 6, 570, null, [1, 1, 1], 1, 'buy']]),
  P('P035', 'Black Tea 950 g', 'Chai Time', 'Beverages > Tea & Coffee', 'STANDARD', 'pc', false, 540, 3, { w: 1.3 }, 0.10, [['S1', 1], ['S4', 0.98]],
    [['Pack 950 g', 1, 1650, 1700, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),
  P('P036', 'Instant Coffee 100 g', 'Brew Co', 'Beverages > Tea & Coffee', 'STANDARD', 'pc', false, 540, 1, { w: 1.5 }, 0.15, [['S4', 1]],
    [['Jar 100 g', 1, 1100, 1150, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),

  P('P040', 'Sandwich Bread', 'Daily Bake', 'Bakery > Bread', 'EXEMPT', 'pc', false, 4, 8, {}, 0.15, [['S3', 1]],
    [['Loaf', 1, 220, 230, [1, 2, 1], 1], ['Tray (20)', 20, null, null, null, 0, 'buy']]),
  P('P041', 'Rusk 300 g', 'Daily Bake', 'Bakery > Biscuits', 'STANDARD', 'pc', false, 90, 3, { r: 1.2 }, 0.15, [['S4', 1], ['S1', 1.02]],
    [['Pack 300 g', 1, 260, 270, [1, 2, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),
  P('P042', 'Chocolate Cream Biscuits', 'Crunchy', 'Bakery > Biscuits', 'STANDARD', 'pc', false, 180, 5, {}, 0.18, [['S4', 1], ['S1', 1.02]],
    [['Pack', 1, 50, 50, [1, 4, 1], 6], ['Box (12)', 12, 580, 600, [1, 1, 1], 1], ['Carton (72)', 72, null, null, null, 0, 'buy']]),

  P('P045', 'Potato Chips 75 g', 'Crispo', 'Snacks > Chips', 'STANDARD', 'pc', false, 120, 6, { e: 1.3 }, 0.20, [['S4', 1]],
    [['Pack 75 g', 1, 100, 100, [1, 3, 1], 1], ['Carton (36)', 36, null, null, null, 0, 'buy']]),
  P('P046', 'Milk Chocolate 50 g', 'Cocoa Joy', 'Snacks > Chocolates', 'STANDARD', 'pc', false, 240, 4, { w: 1.2, e: 1.5 }, 0.20, [['S4', 1]],
    [['Bar 50 g', 1, 180, 190, [1, 3, 1], 1], ['Box (24)', 24, null, null, null, 0, 'buy']]),

  P('P050', 'Chicken Nuggets 1 kg', 'FrostBite', 'Frozen > Frozen Snacks', 'STANDARD', 'pc', false, 180, 2, { r: 2 }, 0.18, [['S3', 1]],
    [['Pack 1 kg', 1, 1450, 1500, [1, 1, 1], 1], ['Carton (10)', 10, null, null, null, 0, 'buy']]),
  P('P051', 'Frozen Paratha (20)', 'FrostBite', 'Frozen > Frozen Snacks', 'STANDARD', 'pc', false, 120, 2, { r: 1.8 }, 0.18, [['S3', 1]],
    [['Pack of 20', 1, 650, 680, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),
  P('P052', 'Vegetable Samosa (24)', 'FrostBite', 'Frozen > Frozen Snacks', 'STANDARD', 'pc', false, 120, 1, { r: 4 }, 0.18, [['S3', 1]],
    [['Pack of 24', 1, 750, 780, [1, 1, 1], 1], ['Carton (10)', 10, null, null, null, 0, 'buy']]),

  P('P055', 'Chicken Boneless', null, 'Meat & Poultry > Chicken', 'EXEMPT', 'g', true, 3, 4, { e: 0.6 }, 0.15, [['S2', 1]],
    [['Kilogram', 1000, 1150, null, [0.5, 2, 0.5], 1, 'int:CBL'], ['Crate (10 kg)', 10000, null, null, null, 0, 'buy']]),
  P('P056', 'Whole Chicken', null, 'Meat & Poultry > Chicken', 'EXEMPT', 'g', true, 3, 4, { e: 0.6 }, 0.15, [['S2', 1]],
    [['Kilogram', 1000, 620, null, [1, 2.5, 0.5], 1, 'int:CWH'], ['Crate (15 kg)', 15000, null, null, null, 0, 'buy']]),

  P('P060', 'Bath Soap 115 g', 'Fresh Bloom', 'Personal Care > Soap', 'STANDARD', 'pc', false, null, 4, {}, 0.20, [['S4', 1], ['S1', 1.03]],
    [['Bar', 1, 140, 145, [1, 3, 1], 5], ['Pack of 3', 3, 390, 410, [1, 1, 1], 2], ['Carton (72)', 72, null, null, null, 0, 'buy']]),
  P('P061', 'Shampoo 360 ml', 'Silk Shine', 'Personal Care > Hair Care', 'STANDARD', 'pc', false, null, 2, {}, 0.20, [['S4', 1]],
    [['Bottle 360 ml', 1, 780, 820, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),
  P('P062', 'Toothpaste 150 g', 'Bright Smile', 'Personal Care > Oral Care', 'STANDARD', 'pc', false, null, 2, {}, 0.20, [['S4', 1], ['S1', 1.02]],
    [['Tube 150 g', 1, 340, 350, [1, 2, 1], 1], ['Carton (48)', 48, null, null, null, 0, 'buy']]),

  P('P065', 'Washing Powder 1 kg', 'Spotless', 'Household > Laundry', 'STANDARD', 'pc', false, null, 3, { e: 1.3 }, 0.18, [['S4', 1], ['S1', 1.02]],
    [['Pack 1 kg', 1, 520, 540, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),
  P('P066', 'Dishwash Bar', 'Spotless', 'Household > Dishwash', 'STANDARD', 'pc', false, null, 3, {}, 0.18, [['S4', 1]],
    [['Bar', 1, 95, 100, [1, 3, 1], 1], ['Carton (48)', 48, null, null, null, 0, 'buy']]),
  P('P067', 'Toilet Tissue (4 rolls)', 'Softy', 'Household > Tissue', 'STANDARD', 'pc', false, null, 2, {}, 0.18, [['S4', 1]],
    [['Pack of 4', 1, 420, 440, [1, 1, 1], 1], ['Carton (12)', 12, null, null, null, 0, 'buy']]),

  // Demo items (no history): FEFO, last unit, expired-only stock
  P('P080', 'Mango Yogurt 400 g', 'DairyFresh', 'Dairy > Yogurt', 'EXEMPT', 'pc', false, 14, 0, {}, 0.12, [['S3', 1]],
    [['Cup 400 g', 1, 220, 230, [1, 1, 1], 1], ['Tray (10)', 10, null, null, null, 0, 'buy']]),
  P('P081', 'Salted Crackers Family Pack', 'Crunchy', 'Bakery > Biscuits', 'STANDARD', 'pc', false, 180, 0, {}, 0.18, [['S4', 1]],
    [['Pack', 1, 280, 290, [1, 1, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),
  P('P082', 'Fresh Cream 200 ml', 'DairyFresh', 'Dairy > Butter & Cheese', 'STANDARD', 'pc', false, 30, 0, {}, 0.12, [['S3', 1]],
    [['Pack 200 ml', 1, 330, 340, [1, 1, 1], 1], ['Carton (24)', 24, null, null, null, 0, 'buy']]),
];

// ---------- build categories -----------------------------------------
const nonReturnable = new Set(['Frozen', 'Meat & Poultry']);
const categories = []; // [id, parent, name, returnable]
const catIndex = new Map();
function categoryId(pathStr) {
  const parts = pathStr.split(' > ');
  let parent = null;
  let key = '';
  for (const name of parts) {
    key = key ? `${key} > ${name}` : name;
    if (!catIndex.has(key)) {
      const id = categories.length + 1;
      categories.push([id, parent, name, parent === null && nonReturnable.has(name) ? 0 : 1]);
      catIndex.set(key, id);
    }
    parent = catIndex.get(key);
  }
  return parent;
}

// ---------- build products, units, prices, supplier links ------------
const taxId = { EXEMPT: 1, REDUCED: 2, STANDARD: 3 };
const taxRate = { EXEMPT: 0, REDUCED: 10, STANDARD: 18 };
const MARGIN_SCALE = 1.15; // tune all margins at once (net profit target ~5% of sales)
const BILLS_PER_DAY = 58;
const LINES_PER_BILL = 4;
const totalWeight = catalog.reduce((n, p) => n + p.w, 0);
const products = [], units = [], prices = [], supplierProducts = [], histProducts = [], histUnits = [];
const unitIdByKey = {};
let estRevenue = 0, estCost = 0;

catalog.forEach((p, i) => {
  const pid = i + 1;
  p.id = pid;
  const sellable = p.u.filter((u) => u[2] !== null);
  const baseUnit = sellable.reduce((a, b) => (b[1] < a[1] ? b : a));
  const pricePerBase = baseUnit[2] / baseUnit[1];
  // Shelf prices include GST, which belongs to the government, not the mart.
  // The margin is earned on the price WITHOUT tax, so cost = net price x (1 - margin).
  const netPerBase = pricePerBase / (1 + taxRate[p.tax] / 100);

  // expected demand per day in base units
  const mixTotal = sellable.reduce((n, u) => n + u[5], 0);
  const linesPerDay = (p.w / totalWeight) * BILLS_PER_DAY * LINES_PER_BILL;
  let basePerLine = 0, revenuePerLine = 0;
  sellable.forEach((u) => {
    const avgQty = (u[4][0] + u[4][1]) / 2;
    basePerLine += (u[5] / mixTotal) * avgQty * u[1];
    revenuePerLine += (u[5] / mixTotal) * avgQty * u[2];
  });
  const demand = linesPerDay * basePerLine;
  estRevenue += linesPerDay * revenuePerLine / (1 + taxRate[p.tax] / 100);   // net of tax
  estCost += linesPerDay * basePerLine * netPerBase * (1 - p.margin * MARGIN_SCALE);

  const lead = Math.max(...p.sup.map(([s]) => supLead[supId[s]]));
  let safety, reorder, target;
  if (p.life !== null && p.life <= 7) {
    // fresh food: keep only what sells before it expires (less waste, a few sell-outs)
    safety = Math.ceil(demand * 0.3);
    reorder = Math.ceil(demand * lead) + safety;
    target = Math.max(reorder + Math.ceil(demand * 0.5), Math.ceil(demand * p.life * 0.75));
  } else {
    safety = Math.ceil(demand * 1.5);
    reorder = Math.ceil(demand * (lead + 1)) + safety;
    const cover = p.life === null ? 12 : Math.max(1, Math.min(12, Math.floor(p.life * 0.4)));
    target = reorder + Math.ceil(demand * cover);
  }

  products.push([pid, p.code, p.name, p.brand, categoryId(p.cat), taxId[p.tax], p.base, p.loose ? 1 : 0,
    p.w ? reorder : 5, p.w ? safety : 2, p.w ? target : 20, p.life]);
  histProducts.push([pid, p.w, p.s.r || 1, p.s.e || 1, p.s.s || 1, p.s.w || 1, p.life]);

  let cum = 0;
  p.u.forEach(([name, factor, price, mrp, qty, mix, flag]) => {
    const uid = units.length + 1;
    const internal = flag && flag.startsWith('int:') ? flag.slice(4) : null;
    units.push([uid, pid, name, factor, internal ? null : ean13(), internal, mrp, price !== null ? 1 : 0]);
    unitIdByKey[`${p.code}|${name}`] = uid;
    if (price !== null) {
      prices.push([uid, price]);
      if (p.w) {
        cum += mix / mixTotal;
        histUnits.push([uid, pid, Math.min(1, Number(cum.toFixed(6))), qty[0], qty[1], qty[2]]);
      }
    }
    if (flag === 'buy') {
      p.buyUnit = uid;
      p.buyFactor = factor;
    }
  });
  p.sup.forEach(([s, mult]) => {
    const cost = Math.round(netPerBase * p.buyFactor * (1 - p.margin * MARGIN_SCALE) * mult);
    supplierProducts.push([supId[s], pid, p.buyUnit, cost, 1]);
  });
});

// ---------- customers ------------------------------------------------
const first = ['Ahmed', 'Fatima', 'Ali', 'Ayesha', 'Hassan', 'Zainab', 'Omar', 'Maryam', 'Usman', 'Hira', 'Bilal', 'Sana',
  'Hamza', 'Amna', 'Saad', 'Iqra', 'Fahad', 'Mahnoor', 'Zeeshan', 'Rabia', 'Waleed', 'Noor', 'Talha', 'Komal',
  'Danish', 'Sadia', 'Asad', 'Maham', 'Junaid', 'Kiran'];
const last = ['Khan', 'Ahmed', 'Malik', 'Butt', 'Chaudhry', 'Sheikh', 'Qureshi', 'Siddiqui', 'Raza', 'Hussain',
  'Mirza', 'Javed', 'Rana', 'Shah', 'Akhtar', 'Aslam', 'Bashir', 'Iqbal', 'Nawaz', 'Zafar'];
const customers = [];
const phones = new Set();
for (let i = 1; i <= 80; i++) {
  let phone;
  do { phone = '03' + String(Math.floor(rand() * 1e9)).padStart(9, '0'); } while (phones.has(phone));
  phones.add(phone);
  customers.push([i, phone, `${first[Math.floor(rand() * first.length)]} ${last[Math.floor(rand() * last.length)]}`]);
}

// ---------- write seed.sql -------------------------------------------
const hash = (pw) => bcrypt.hashSync(pw, 10);
const id = (code, unit) => unitIdByKey[`${code}|${unit}`];
const pid = (code) => catalog.find((p) => p.code === code).id;
const out = [];
out.push(`-- =====================================================================
--  Grocery Mart Management System  ·  seed.sql
--  GENERATED by scripts/generate-seed.js; do not edit by hand.
--  1. Master data   2. 12 months of trading history (real procedures)   3. Demo scenarios
--
--  Demo logins (local development only):
--    admin / ${demoPasswords.admin}     manager / ${demoPasswords.manager}     cashier1..3 / ${demoPasswords.cashier}
-- =====================================================================
SET @app_user_id = NULL;
`);

out.push('-- ---------- Users & access ----------');
out.push(insert('roles', ['role_id', 'name'], roles.map((r, i) => [i + 1, r])));
out.push(insert('permissions', ['permission_id', 'code', 'description'], permissions.map((p, i) => [i + 1, p[0], p[1]])));
const rp = [];
permissions.forEach((p, i) => p[2].forEach((r) => rp.push([roles.indexOf(r) + 1, i + 1])));
out.push(insert('role_permissions', ['role_id', 'permission_id'], rp));
out.push(insert('users', ['user_id', 'username', 'password_hash', 'full_name', 'role_id'],
  users.map(([uid, un, pw, name, role]) => [uid, un, hash(pw), name, role])));
out.push(insert('counters', ['counter_id', 'name'], [[1, 'Counter 1'], [2, 'Counter 2'], [3, 'Counter 3']]));
out.push(insert('settings', ['setting_key', 'setting_value', 'description'], settings));

out.push('-- ---------- Products & pricing ----------');
out.push(insert('tax_classes', ['tax_class_id', 'name', 'rate'],
  [[1, 'Exempt (basic food)', 0], [2, 'Reduced rate', 10], [3, 'Standard GST', 18]]));
out.push(insert('categories', ['category_id', 'parent_id', 'name', 'is_returnable'], categories));
out.push(insert('products', ['product_id', 'code', 'name', 'brand', 'category_id', 'tax_class_id', 'base_unit',
  'is_loose', 'reorder_level', 'safety_stock', 'target_stock', 'shelf_life_days'], products));
out.push(insert('product_units', ['product_unit_id', 'product_id', 'unit_name', 'conversion_factor', 'barcode',
  'internal_code', 'printed_price', 'is_sellable'], units));
out.push(`-- First prices start before the history period\n` +
  `INSERT INTO unit_prices (product_unit_id, price, start_date, set_by) VALUES\n  ` +
  prices.map(([uid, price]) => `(${uid}, ${price}, CURDATE() - INTERVAL 400 DAY, 1)`).join(',\n  ') + ';\n');
out.push(insert('payment_methods', ['method_code', 'name', 'is_online'], [
  ['CASH', 'Cash', 0], ['CARD', 'Debit/Credit card', 1], ['JAZZCASH', 'JazzCash', 1],
  ['EASYPAISA', 'Easypaisa', 1], ['BANK_TRANSFER', 'Bank transfer', 1], ['POINTS', 'Loyalty points', 0]]));
const cat = (pathStr) => catIndex.get(pathStr);
out.push(`INSERT INTO promotions (name, promo_type, value, buy_qty, get_qty, product_id, category_id, start_date, end_date, is_stackable) VALUES
  ('Ramadan drinks 10% off', 'PERCENT', 10, NULL, NULL, NULL, ${cat('Beverages')}, '2026-02-18', '2026-03-19', 0),
  ('Summer cans: buy 2 get 1 free', 'BUY_X_GET_Y', NULL, 2, 1, ${pid('P033')}, NULL, '2026-05-01', '2026-08-31', 0),
  ('Eid ul Adha vegetables 8% off', 'PERCENT', 8, NULL, NULL, NULL, ${cat('Fruits & Vegetables > Vegetables')}, '2026-05-24', '2026-05-29', 0),
  ('Chips Rs 10 off', 'FIXED', 10, NULL, NULL, ${pid('P045')}, NULL, CURDATE() - INTERVAL 40 DAY, CURDATE() + INTERVAL 20 DAY, 0),
  ('Biscuit week 5% off', 'PERCENT', 5, NULL, NULL, NULL, ${cat('Bakery > Biscuits')}, CURDATE() - INTERVAL 5 DAY, CURDATE() + INTERVAL 10 DAY, 1),
  ('Bakery loyalty 3% off', 'PERCENT', 3, NULL, NULL, NULL, ${cat('Bakery')}, CURDATE() - INTERVAL 5 DAY, CURDATE() + INTERVAL 10 DAY, 1);
`);

out.push('-- ---------- Suppliers ----------');
out.push(insert('suppliers', ['supplier_id', 'name', 'contact_person', 'phone', 'email', 'address', 'payment_terms_days', 'lead_time_days'],
  suppliers.map((s) => s.slice(0, 8))));
out.push(insert('supplier_products', ['supplier_id', 'product_id', 'purchase_unit_id', 'unit_cost', 'min_order_qty'], supplierProducts));

out.push('-- ---------- Inventory, customers, finance lookups ----------');
out.push(insert('reason_codes', ['reason_code_id', 'code', 'description', 'applies_to'], [
  [1, 'DAMAGED', 'Damaged or broken', 'WRITE_OFF'], [2, 'EXPIRED', 'Past expiry date', 'WRITE_OFF'],
  [3, 'MISSING', 'Missing / theft', 'WRITE_OFF'], [4, 'COUNT_DIFF', 'Difference found in physical count', 'ADJUSTMENT'],
  [5, 'CORRECTION', 'Correction of a recording mistake', 'ADJUSTMENT'], [6, 'CUSTOMER_RETURN', 'Returned by customer', 'RETURN']]));
out.push(insert('markdown_rules', ['days_left_from', 'days_left_to', 'discount_pct'], [[4, 7, 15], [0, 3, 30]]));
out.push(insert('loyalty_tiers', ['name', 'min_spend_3m'], [['Silver', 5000], ['Gold', 15000], ['Platinum', 30000]]));
out.push(insert('customers', ['customer_id', 'phone', 'name'], customers));
out.push(insert('expense_categories', ['expense_category_id', 'name'],
  [[1, 'Rent'], [2, 'Salaries'], [3, 'Electricity'], [4, 'Maintenance'], [5, 'Other']]));
// Ramadan / Eid dates move every year (BR-16); dates are approximate (moon sighting)
out.push(insert('seasonal_events', ['name', 'start_date', 'end_date'], [
  ['Ramadan', '2025-03-01', '2025-03-30'], ['Eid ul Fitr', '2025-03-31', '2025-04-02'], ['Eid ul Adha', '2025-06-07', '2025-06-09'],
  ['Summer', '2025-05-01', '2025-08-31'], ['Winter', '2025-12-01', '2026-02-28'],
  ['Ramadan', '2026-02-18', '2026-03-19'], ['Eid ul Fitr', '2026-03-20', '2026-03-22'], ['Eid ul Adha', '2026-05-27', '2026-05-29'],
  ['Summer', '2026-05-01', '2026-08-31'], ['Winter', '2026-12-01', '2027-02-28'],
  ['Ramadan', '2027-02-08', '2027-03-09'], ['Eid ul Fitr', '2027-03-10', '2027-03-12'], ['Eid ul Adha', '2027-05-16', '2027-05-18'],
  ['Summer', '2027-05-01', '2027-08-31']]));

out.push(`-- =====================================================================
--  History profile (temporary tables, used only while seeding)
-- =====================================================================
DROP TEMPORARY TABLE IF EXISTS hist_products, hist_units, hist_suppliers, hist_price_changes,
  hist_queue, hist_need, hist_grn, hist_weights, hist_shifts, hist_errors;
CREATE TEMPORARY TABLE hist_products (product_id INT PRIMARY KEY, weight DOUBLE, ramadan DOUBLE, eid DOUBLE,
  summer DOUBLE, winter DOUBLE, life INT);
CREATE TEMPORARY TABLE hist_units (product_unit_id INT PRIMARY KEY, product_id INT, cum_share DOUBLE,
  qty_min DECIMAL(12,3), qty_max DECIMAL(12,3), step DECIMAL(12,3), INDEX (product_id, cum_share));
CREATE TEMPORARY TABLE hist_suppliers (supplier_id INT PRIMARY KEY, late_pct DOUBLE);
CREATE TEMPORARY TABLE hist_price_changes (product_unit_id INT PRIMARY KEY, pct DECIMAL(5,2));
CREATE TEMPORARY TABLE hist_queue (po_id INT PRIMARY KEY, receive_on DATE, INDEX (receive_on));
CREATE TEMPORARY TABLE hist_need (product_id INT PRIMARY KEY, need_base DECIMAL(14,3), supplier_id INT,
  unit_id INT, qty DECIMAL(14,3));
CREATE TEMPORARY TABLE hist_grn (po_line_id INT PRIMARY KEY, qty_received DECIMAL(14,3), qty_accepted DECIMAL(14,3), life INT);
CREATE TEMPORARY TABLE hist_weights (product_id INT PRIMARY KEY, cum DOUBLE, INDEX (cum));
CREATE TEMPORARY TABLE hist_shifts (counter_id INT PRIMARY KEY, shift_id INT);
CREATE TEMPORARY TABLE hist_errors (msg VARCHAR(60) PRIMARY KEY, n INT NOT NULL DEFAULT 1);
`);
out.push(insert('hist_products', ['product_id', 'weight', 'ramadan', 'eid', 'summer', 'winter', 'life'], histProducts));
out.push(insert('hist_units', ['product_unit_id', 'product_id', 'cum_share', 'qty_min', 'qty_max', 'step'], histUnits));
out.push(insert('hist_suppliers', ['supplier_id', 'late_pct'], suppliers.map((s) => [s[0], s[8]])));
out.push(insert('hist_price_changes', ['product_unit_id', 'pct'], [
  [id('P001', 'Pack 1 L'), 7], [id('P001', 'Carton (12)'), 7], [id('P022', 'Bag 10 kg'), 5],
  [id('P025', 'Pouch 1 L'), 6], [id('P025', 'Carton (12)'), 6], [id('P026', 'Tin 5 L'), 6]]));

out.push(fs.readFileSync(path.join(__dirname, 'seed-history.sql'), 'utf8'));

// ---------- demo scenarios (SRS 6.4) ---------------------------------
out.push(`
-- =====================================================================
--  DEMO SCENARIOS (dates are relative to the day the seed is loaded)
-- =====================================================================
SET @app_user_id = 2;

-- Demo 1 · FEFO across batches: Mango Yogurt A = 20 (expires tomorrow), B = 30 (+5 days), C = 50 (+10 days).
--          Selling 25 takes 20 from A and 5 from B.
CALL sp_create_po(3, 2, JSON_ARRAY(JSON_OBJECT('product_unit_id', ${id('P080', 'Tray (10)')}, 'qty', 10)), CURDATE() - INTERVAL 3 DAY, @po);
SELECT po_line_id INTO @pl FROM po_lines WHERE po_id = @po;
CALL sp_receive_grn(@po, 2, 'INV-DEMO-FEFO', JSON_ARRAY(
  JSON_OBJECT('po_line_id', @pl, 'qty_received', 2, 'expiry_date', CURDATE() + INTERVAL 1 DAY),
  JSON_OBJECT('po_line_id', @pl, 'qty_received', 3, 'expiry_date', CURDATE() + INTERVAL 5 DAY),
  JSON_OBJECT('po_line_id', @pl, 'qty_received', 5, 'expiry_date', CURDATE() + INTERVAL 10 DAY)),
  CURDATE() - INTERVAL 1 DAY + INTERVAL 8 HOUR, @grn);

-- Demo 1b · near-expiry markdown waiting for a manager (FR-PRC-05): batch A has 1 day left -> 30%
INSERT INTO batch_markdowns (batch_id, recommended_pct, status, recommended_at)
SELECT b.batch_id, 30, 'PENDING', NOW() FROM batches b
WHERE b.product_id = ${pid('P080')} AND b.expiry_date = CURDATE() + INTERVAL 1 DAY;

-- Demo 2 · two counters, last unit: exactly ONE pack of crackers in stock
CALL sp_create_po(4, 2, JSON_ARRAY(JSON_OBJECT('product_unit_id', ${id('P081', 'Pack')}, 'qty', 1, 'unit_cost', 230)), CURDATE() - INTERVAL 6 DAY, @po);
SELECT po_line_id INTO @pl FROM po_lines WHERE po_id = @po;
CALL sp_receive_grn(@po, 2, 'INV-DEMO-LAST', JSON_ARRAY(JSON_OBJECT('po_line_id', @pl, 'qty_received', 1,
  'expiry_date', CURDATE() + INTERVAL 90 DAY)), CURDATE() - INTERVAL 1 DAY + INTERVAL 9 HOUR, @grn);

-- Demo 3 · only expired stock left (EC-05): Fresh Cream cannot be sold and shows in the expired alert
CALL sp_create_po(3, 2, JSON_ARRAY(JSON_OBJECT('product_unit_id', ${id('P082', 'Pack 200 ml')}, 'qty', 6, 'unit_cost', 280)), CURDATE() - INTERVAL 40 DAY, @po);
SELECT po_line_id INTO @pl FROM po_lines WHERE po_id = @po;
CALL sp_receive_grn(@po, 2, 'INV-DEMO-EXP', JSON_ARRAY(JSON_OBJECT('po_line_id', @pl, 'qty_received', 6,
  'expiry_date', CURDATE() - INTERVAL 2 DAY)), CURDATE() - INTERVAL 38 DAY + INTERVAL 8 HOUR, @grn);

-- Demo 4 · partial delivery (EC-08): PO for 100 packs of water is still open, to receive live in the app
CALL sp_create_po(5, 2, JSON_ARRAY(JSON_OBJECT('product_unit_id', ${id('P034', 'Pack (6)')}, 'qty', 100)), CURDATE() - INTERVAL 2 DAY, @po_demo_partial);

-- Demo 5 · supplier return (FR-PUR-05): 6 damaged juice packs sent back to City Beverages
SELECT b.batch_id, b.cost_per_base_unit INTO @rb, @rc FROM batches b
WHERE b.product_id = ${pid('P030')} AND b.qty_remaining >= 6 ORDER BY b.batch_id DESC LIMIT 1;
START TRANSACTION;
INSERT INTO supplier_returns (supplier_id, created_by, reason, created_at) VALUES (5, 2, 'Leaking packs', NOW() - INTERVAL 1 DAY);
SET @sr = LAST_INSERT_ID();
INSERT INTO supplier_return_lines (supplier_return_id, batch_id, base_quantity, credit_amount) VALUES (@sr, @rb, 6, ROUND(6 * @rc, 2));
SET @srl = LAST_INSERT_ID();
UPDATE batches SET qty_remaining = qty_remaining - 6 WHERE batch_id = @rb;
INSERT INTO stock_movements (batch_id, movement_type, quantity, supplier_return_line_id, note, user_id, created_at)
VALUES (@rb, 'SUPPLIER_RETURN', -6, @srl, 'Leaking packs', 2, NOW() - INTERVAL 1 DAY);
COMMIT;

-- Demo 6 · suspicious activity (FR-DSS-08): a cashier adjusts stock without a stock count
SELECT b.batch_id INTO @ab FROM batches b
WHERE b.product_id = ${pid('P045')} AND b.qty_remaining >= 3 ORDER BY b.batch_id DESC LIMIT 1;
SET @app_user_id = 4;
START TRANSACTION;
UPDATE batches SET qty_remaining = qty_remaining - 2 WHERE batch_id = @ab;
INSERT INTO stock_movements (batch_id, movement_type, quantity, reason_code_id, note, user_id, created_at)
VALUES (@ab, 'ADJUSTMENT', -2, 5, 'Shelf correction', 4, NOW() - INTERVAL 3 HOUR);
COMMIT;

-- A manager has already reviewed flags older than two weeks; recent ones wait for review
UPDATE alerts SET status = 'REVIEWED', reviewed_by = 2 WHERE status = 'OPEN' AND created_at < CURDATE() - INTERVAL 14 DAY;

SET @app_user_id = NULL;

-- =====================================================================
--  Summary
-- =====================================================================
SELECT
  (SELECT COUNT(*) FROM products)                         AS products,
  (SELECT COUNT(*) FROM sales WHERE status = 'COMPLETED') AS bills,
  (SELECT COUNT(*) FROM sale_lines)                       AS bill_lines,
  (SELECT COUNT(*) FROM grns)                             AS deliveries,
  (SELECT COUNT(*) FROM sale_returns)                     AS returns,
  (SELECT COUNT(*) FROM alerts)                           AS alerts,
  (SELECT ROUND(SUM(grand_total)) FROM sales WHERE status = 'COMPLETED') AS total_sales_rs,
  (SELECT COUNT(*) FROM v_stock_check)                    AS stock_mismatches,
  @seed_failed                                            AS bills_skipped;
SELECT msg AS skipped_reason, n AS times FROM hist_errors ORDER BY n DESC;
`);

const file = path.join(__dirname, '..', 'database', 'seed.sql');
fs.writeFileSync(file, out.join('\n'));
const month = 30.4;
console.log(`Wrote database/seed.sql (${products.length} products, ${units.length} units, ${customers.length} customers)`);
console.log(`Estimate: sales Rs ${Math.round(estRevenue * month / 1000)}k/month, ` +
  `gross profit Rs ${Math.round((estRevenue - estCost) * month / 1000)}k/month (sales net of tax; before promotions and waste)`);
