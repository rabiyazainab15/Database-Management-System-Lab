// Decision support formulas (FR-DSS-01..05, FR-PRC-05) as plain functions with no database access,
// so they can be unit tested with the SRS examples (scripts/test-dss.js).

// FR-DSS-01: ROP = average daily demand x seasonal factor x supplier lead time + safety stock
function reorderPoint({ avgDaily, factor = 1, leadDays, safety = 0 }) {
  return Number(avgDaily) * Number(factor) * Number(leadDays || 0) + Number(safety);
}

// FR-DSS-01: flag on usable stock alone (ROP 55, stock 45 -> flagged). Items that never sell are not flagged.
function needsReorder(stock, rop, avgDaily) {
  return Number(avgDaily) > 0 && Number(stock) <= rop;
}

// FR-DSS-02: order up to the target stock, minus what is already on open orders
function suggestedOrder({ target, stock, onOrder = 0, factor = 1 }) {
  const base = Math.max(0, Number(target) - Number(stock) - Number(onOrder));
  return { base, units: factor ? Math.ceil(base / factor) : 0 };
}

// FR-DSS-03: simple moving average of the last n values (30, 35, 40 -> 35)
function sma(values, n = values.length) {
  const last = values.slice(-n);
  if (!last.length) return 0;
  return last.reduce((a, v) => a + Number(v), 0) / last.length;
}

// FR-DSS-04: forecast for each day = average of the n days before it (the first n days get none)
function smaSeries(actuals, n) {
  return actuals.map((_, i) => (i < n ? null : sma(actuals.slice(i - n, i), n)));
}

// FR-DSS-04: mean absolute percentage error; days with zero sales are skipped (% error undefined there)
function accuracy(pairs) {
  const tested = pairs.filter((p) => Number(p.actual) > 0 && p.forecast !== null && p.forecast !== undefined);
  if (!tested.length) return { tested: 0, mape: null, accuracy: null };
  const mape = (tested.reduce((a, p) => a + Math.abs(p.forecast - p.actual) / p.actual, 0) / tested.length) * 100;
  return { tested: tested.length, mape, accuracy: Math.max(0, 100 - mape) };
}

// FR-DSS-05: final = price score x w.price + delivery score x w.delivery + reliability x w.reliability
// price score = lowest price / supplier price x 100; delivery score = fastest lead time / supplier lead time x 100;
// reliability = on-time %. Rows with eligible === false are not ranked (score null).
// Each row needs costPerBase, leadDays, deliveries and onTimePct.
function rankSuppliers(rows, w = { price: 0.5, delivery: 0.3, reliability: 0.2 }) {
  const ok = rows.filter((r) => r.eligible !== false);
  const lowest = Math.min(...ok.map((r) => Number(r.costPerBase)));
  const fastest = Math.min(...ok.map((r) => Number(r.leadDays)));
  return rows.map((r) => {
    if (r.eligible === false) return { ...r, score: null };
    const priceScore = (lowest / Number(r.costPerBase)) * 100;
    const deliveryScore = (fastest / Number(r.leadDays)) * 100;
    const reliability = r.deliveries ? Number(r.onTimePct) : 100; // a new supplier is not punished
    return { ...r, priceScore, deliveryScore, reliability, noHistory: !r.deliveries,
      score: priceScore * w.price + deliveryScore * w.delivery + reliability * w.reliability };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

// FR-PRC-05: the deepest markdown that still covers cost, rounded down to 0.1%
function maxMarkdownPct(cost, price) {
  // (price - cost) / price, worked out in whole tenths so 80/100 gives 20%, not 19.9% from float error
  return price > 0 ? Math.max(0, Math.floor(((price - cost) * 1000) / price + 1e-9) / 10) : 0;
}

// FR-DSS-07: rule % for the days left, capped so the price never falls below cost
function suggestedMarkdown(rulePct, cost, price) {
  return rulePct === null || rulePct === undefined ? 0 : Math.min(Number(rulePct), maxMarkdownPct(cost, price));
}

module.exports = { reorderPoint, needsReorder, suggestedOrder, sma, smaSeries, accuracy, rankSuppliers, maxMarkdownPct, suggestedMarkdown };
