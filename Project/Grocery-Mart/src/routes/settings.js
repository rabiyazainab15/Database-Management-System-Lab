// /api/settings: values the admin can change (return days, limits, loyalty, ranking weights)
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('settings.manage'));

// How each setting is shown and checked
const RULES = {
  mart_name: { group: 'Receipt', type: 'text' },
  mart_address: { group: 'Receipt', type: 'text' },
  mart_phone: { group: 'Receipt', type: 'text' },
  currency: { group: 'Receipt', type: 'text', readOnly: true },
  return_days: { group: 'Sales & returns', type: 'int', min: 0, max: 60, unit: 'days' },
  refund_approval_limit: { group: 'Sales & returns', type: 'number', min: 0, unit: 'Rs' },
  near_expiry_days: { group: 'Stock', type: 'int', min: 1, max: 60, unit: 'days' },
  dead_stock_days: { group: 'Stock', type: 'int', min: 7, max: 365, unit: 'days' },
  count_diff_alert_value: { group: 'Alerts', type: 'number', min: 0, unit: 'Rs' },
  discount_alert_pct: { group: 'Alerts', type: 'number', min: 0, max: 100, unit: '%' },
  void_alert_count: { group: 'Alerts', type: 'int', min: 1, max: 50, unit: 'voids' },
  refund_alert_count: { group: 'Alerts', type: 'int', min: 1, max: 50, unit: 'refunds' },
  points_per_100: { group: 'Loyalty', type: 'number', min: 0, max: 100, unit: 'points' },
  point_value: { group: 'Loyalty', type: 'number', min: 0, max: 100, unit: 'Rs' },
  points_expiry_days: { group: 'Loyalty', type: 'int', min: 1, max: 1000, unit: 'days' },
  forecast_period_days: { group: 'Forecast & ranking', type: 'int', min: 2, max: 90, unit: 'days' },
  rank_weight_price: { group: 'Forecast & ranking', type: 'number', min: 0, max: 1, unit: 'weight' },
  rank_weight_delivery: { group: 'Forecast & ranking', type: 'number', min: 0, max: 1, unit: 'weight' },
  rank_weight_reliability: { group: 'Forecast & ranking', type: 'number', min: 0, max: 1, unit: 'weight' },
};

router.get('/', async (req, res) => {
  const [rows] = await pool.query('SELECT setting_key AS `key`, setting_value AS value, description FROM settings');
  res.json(rows.map((r) => ({ ...r, ...(RULES[r.key] || { group: 'Other', type: 'text' }) })));
});

router.put('/', async (req, res) => {
  const values = req.body.values;
  if (!values || typeof values !== 'object') throw new HttpError(400, 'values is required.');
  const [rows] = await pool.query('SELECT setting_key, setting_value FROM settings');
  const current = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));

  const changes = {};
  for (const [key, raw] of Object.entries(values)) {
    if (!(key in current)) throw new HttpError(400, `Unknown setting: ${key}`);
    const rule = RULES[key] || { type: 'text' };
    if (rule.readOnly) continue;
    let value = String(raw).trim();
    if (rule.type === 'text') {
      if (!value || value.length > 200) throw new HttpError(400, `${key} must be 1–200 characters.`);
    } else {
      const n = Number(value);
      if (value === '' || !Number.isFinite(n) || (rule.type === 'int' && !Number.isInteger(n))) {
        throw new HttpError(400, `${key} must be a ${rule.type === 'int' ? 'whole ' : ''}number.`);
      }
      if ((rule.min !== undefined && n < rule.min) || (rule.max !== undefined && n > rule.max)) {
        throw new HttpError(400, `${key} must be between ${rule.min} and ${rule.max ?? 'any'}.`);
      }
      value = String(n);
    }
    if (value !== current[key]) changes[key] = [current[key], value];
  }

  const merged = { ...current, ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v[1]])) };
  const weights = ['rank_weight_price', 'rank_weight_delivery', 'rank_weight_reliability'].map((k) => Number(merged[k]));
  if (Math.abs(weights.reduce((a, b) => a + b, 0) - 1) > 0.001) {
    throw new HttpError(400, 'The three supplier ranking weights must add up to 1.');
  }

  if (Object.keys(changes).length) {
    await require('../db').inTransaction(req.user.id, async (conn) => {
      for (const [key, [, value]] of Object.entries(changes)) {
        await conn.query('UPDATE settings SET setting_value = ? WHERE setting_key = ?', [value, key]);
      }
      await logActivity(req, { action: 'SETTINGS_CHANGED', entity: 'settings', details: changes }, conn);
    });
  }
  res.json({ ok: true, changed: Object.keys(changes) });
});

module.exports = router;
