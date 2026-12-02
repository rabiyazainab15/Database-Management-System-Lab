// Small helpers for errors and input checking.

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Turns database and app errors into clear JSON answers.
// Business-rule errors come from SIGNAL in triggers/procedures (SQLSTATE 45000).
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.sqlState === '45000') return res.status(400).json({ error: err.sqlMessage });
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That value already exists.' });
  if (err.errno === 3819) return res.status(400).json({ error: 'A data rule was broken: ' + err.sqlMessage });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
}

// Input checks. Each returns the clean value or throws a 400.
const check = {
  text(value, name, { min = 1, max = 200 } = {}) {
    if (typeof value !== 'string') throw new HttpError(400, `${name} is required.`);
    const v = value.trim();
    if (v.length < min) throw new HttpError(400, `${name} must be at least ${min} characters.`);
    if (v.length > max) throw new HttpError(400, `${name} must be at most ${max} characters.`);
    return v;
  },
  int(value, name, { min = 1, optional = false } = {}) {
    if (optional && (value === undefined || value === null || value === '')) return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min) throw new HttpError(400, `${name} must be a whole number.`);
    return n;
  },
  bool(value, name) {
    if (typeof value !== 'boolean') throw new HttpError(400, `${name} must be true or false.`);
    return value;
  },
  date(value, name, { optional = true } = {}) {
    if (optional && !value) return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, `${name} must be a date (YYYY-MM-DD).`);
    return value;
  },
  password(value) {
    const v = check.text(value, 'Password', { min: 8, max: 72 });
    if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) throw new HttpError(400, 'Password needs at least one letter and one number.');
    return v;
  },
};

module.exports = { HttpError, errorHandler, check };
