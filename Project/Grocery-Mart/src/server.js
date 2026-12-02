// Main entry point: starts the Express web server.
require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const pool = require('./db');
const { sessionUser, requireAuth } = require('./auth');
const { errorHandler, HttpError } = require('./http');

const app = express();
const PUBLIC = path.join(__dirname, '..', 'public');

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], // inline style attributes only; scripts stay strict
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:'],
      'upgrade-insecure-requests': null, // the app runs on plain http://localhost
    },
  },
}));
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

// ---------- Pages: log in first, and only pages your role may open ----------
// (The API checks permissions again on every call; this just keeps people out of pages.)
const PAGE_PERMISSIONS = {
  '/dashboard.html': 'dashboard.view',
  '/staff.html': 'users.manage',
  '/roles.html': 'permissions.manage',
  '/activity.html': 'activity.view',
  '/settings.html': 'settings.manage',
  '/products.html': 'products.view',
  '/product.html': 'products.view',
  '/categories.html': 'categories.edit',
  '/promotions.html': 'promotions.edit',
  '/stock.html': 'inventory.view',
  '/stock-counts.html': 'stockcount.manage',
  '/suppliers.html': 'suppliers.manage',
  '/supplier.html': 'suppliers.manage',
  '/purchase-orders.html': 'purchasing.manage',
  '/purchase-order.html': 'purchasing.manage',
  '/pos.html': 'pos.sell',
  '/bills.html': 'pos.sell',
  '/receipt.html': 'pos.sell',
  '/customers.html': 'customers.manage',
  '/customer.html': 'customers.manage',
  '/finance.html': 'finance.view',
  '/alerts.html': 'alerts.view',
  '/reports.html': 'reports.view',
  '/smart.html': 'reports.view',
};
app.get(['/', '/index.html'], (req, res) => res.redirect('/dashboard.html'));
app.use(async (req, res, next) => {
  if (req.method !== 'GET' || !req.path.endsWith('.html') || req.path === '/login.html') return next();
  const user = await sessionUser(req);
  if (!user) return res.redirect(`/login.html?next=${encodeURIComponent(req.path)}`);
  const needed = PAGE_PERMISSIONS[req.path];
  if (needed && !user.permissions.has(needed)) return res.redirect('/dashboard.html?denied=1');
  next();
});
app.use(express.static(PUBLIC, { extensions: ['html'] }));

// ---------- API ----------
app.get('/api/health', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT VERSION() AS mysql_version, DATABASE() AS db');
    res.json({ status: 'ok', ...rows[0] });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api', requireAuth);                       // everything below needs a login
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/users', require('./routes/users'));
app.use('/api/roles', require('./routes/roles'));
app.use('/api/activity', require('./routes/activity'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api', require('./routes/categories'));      // /api/categories, /api/tax-classes
app.use('/api', require('./routes/products'));        // /api/products, /api/units
app.use('/api/promotions', require('./routes/promotions'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/stock-counts', require('./routes/stockcounts'));
app.use('/api/suppliers', require('./routes/suppliers'));
app.use('/api/purchase-orders', require('./routes/purchasing'));
app.use('/api/pos', require('./routes/pos'));
app.use('/api/customers', require('./routes/customers'));
app.use('/api/finance', require('./routes/finance'));
app.use('/api/alerts', require('./routes/alerts'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/smart', require('./routes/smart'));
app.use('/api', (req, res, next) => next(new HttpError(404, 'Unknown API route.')));
app.use(errorHandler);

const PORT = Number(process.env.PORT) || 5050;
app.listen(PORT, () => {
  console.log(`Grocery Mart running at http://localhost:${PORT}`);
});
