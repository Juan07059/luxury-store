const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cors());

const AUTH_URL    = process.env.AUTH_URL    || 'http://localhost:4001';
const CATALOG_URL = process.env.CATALOG_URL || 'http://localhost:4002';
const ORDER_URL   = process.env.ORDER_URL   || 'http://localhost:4003';
const JWT_SECRET  = process.env.JWT_SECRET  || 'luxurystore_secret_key_2024';
const API_KEY     = process.env.API_KEY     || 'luxury-api-key-2024';

// ── API Key middleware ─────────────────────────────────────────────────────
function requireApiKey(req, res, next) {
  const key = req.headers['x-api-key'];
  if (key !== API_KEY) return res.status(401).json({ error: 'API key inválida' });
  next();
}

// ── JWT optional middleware ────────────────────────────────────────────────
function optionalAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    try { req.user = jwt.verify(auth.slice(7), JWT_SECRET); } catch (_) {}
  }
  next();
}

// ── Generic proxy ──────────────────────────────────────────────────────────
async function proxy(url, req, res) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (req.headers.authorization) headers['Authorization'] = req.headers.authorization;

    const opts = { method: req.method, headers };
    if (!['GET', 'HEAD', 'DELETE'].includes(req.method) && req.body && Object.keys(req.body).length)
      opts.body = JSON.stringify(req.body);

    const r = await fetch(url, opts);
    const ct = r.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const d = await r.json();
      res.status(r.status).json(d);
    } else {
      const t = await r.text();
      res.status(r.status).send(t);
    }
  } catch (err) {
    console.error('Proxy error →', url, err.message);
    res.status(502).json({ error: 'Servicio no disponible', detail: err.message });
  }
}

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({
  status: 'ok', service: 'gateway',
  uptime: Math.floor(process.uptime()),
  routes: ['/api/auth/*', '/api/products/*', '/api/orders/*']
}));

// ── Auth routes ────────────────────────────────────────────────────────────
app.post('/api/auth/register', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/register`, req, res));

app.post('/api/auth/login', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/login`, req, res));

app.get('/api/auth/verify', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/verify`, req, res));

app.get('/api/auth/health', (req, res) =>
  proxy(`${AUTH_URL}/health`, req, res));

// ── Auth routes (legacy — without /api prefix, for seed.js compatibility) ─
app.post('/auth/register', (req, res) =>
  proxy(`${AUTH_URL}/auth/register`, req, res));
app.post('/auth/login', (req, res) =>
  proxy(`${AUTH_URL}/auth/login`, req, res));

// ── Catalog routes ─────────────────────────────────────────────────────────
app.get('/api/products', requireApiKey, (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  proxy(`${CATALOG_URL}/products${qs ? '?' + qs : ''}`, req, res);
});

app.get('/api/products/:id', requireApiKey, (req, res) =>
  proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.post('/api/products', requireApiKey, (req, res) =>
  proxy(`${CATALOG_URL}/products`, req, res));

app.put('/api/products/:id', requireApiKey, (req, res) =>
  proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.delete('/api/products/:id', requireApiKey, (req, res) =>
  proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.get('/api/catalog/health', (req, res) =>
  proxy(`${CATALOG_URL}/health`, req, res));

// Legacy routes for seed.js
app.post('/products', (req, res) =>
  proxy(`${CATALOG_URL}/products`, req, res));
app.get('/products', (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  proxy(`${CATALOG_URL}/products${qs ? '?' + qs : ''}`, req, res);
});

// ── Order routes ───────────────────────────────────────────────────────────
app.get('/api/orders', requireApiKey, optionalAuth, (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  proxy(`${ORDER_URL}/orders${qs ? '?' + qs : ''}`, req, res);
});

app.post('/api/orders', requireApiKey, optionalAuth, (req, res) =>
  proxy(`${ORDER_URL}/orders`, req, res));

app.get('/api/orders/:id', requireApiKey, optionalAuth, (req, res) =>
  proxy(`${ORDER_URL}/orders/${req.params.id}`, req, res));

app.patch('/api/orders/:id/status', requireApiKey, (req, res) =>
  proxy(`${ORDER_URL}/orders/${req.params.id}/status`, req, res));

app.get('/api/order/health', (req, res) =>
  proxy(`${ORDER_URL}/health`, req, res));

// ── Start ──────────────────────────────────────────────────────────────────
app.listen(3000, () => console.log('🚪 Gateway corriendo en puerto 3000'));
