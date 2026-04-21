/**
 * API GATEWAY — LuxuryStore SaaS v2.0
 * JWT verification · Tenant injection · Rate limiting · Plan enforcement
 */

const express = require('express');
const cors    = require('cors');
const jwt     = require('jsonwebtoken');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','x-api-key','X-Tenant-Id'],
}));

const AUTH_URL    = process.env.AUTH_URL    || 'http://auth-service:4001';
const CATALOG_URL = process.env.CATALOG_URL || 'http://catalog-service:4002';
const ORDER_URL   = process.env.ORDER_URL   || 'http://order-service:4003';
const SUB_URL     = process.env.SUB_URL     || 'http://subscription-service:4004';
const ADMIN_URL   = process.env.ADMIN_URL   || 'http://admin-service:4005';
const JWT_SECRET  = process.env.JWT_SECRET  || 'CHANGE_ME_IN_PRODUCTION';
const API_KEY     = process.env.API_KEY     || 'luxury-api-key-2024';
const PORT        = process.env.PORT        || 3000;

// ── Métricas ──────────────────────────────────────────────────────────────
const metrics = { requests: 0, errors: 0, blocked: 0 };
const requestLog = []; // últimas 1000 requests

app.use((req, res, next) => {
  metrics.requests++;
  const entry = { method: req.method, path: req.path, ip: req.ip, ts: Date.now() };
  res.on('finish', () => {
    entry.status = res.statusCode;
    entry.ms     = Date.now() - entry.ts;
    requestLog.push(entry);
    if (requestLog.length > 1000) requestLog.shift();
    if (res.statusCode >= 400) metrics.errors++;
  });
  next();
});

// ── Rate limiting por IP ───────────────────────────────────────────────────
const ipRateMap = new Map();
function rateLimitByIp(windowMs = 60000, max = 100) {
  // En desarrollo, desactivar rate limiting para facilitar pruebas y seed
  if (process.env.NODE_ENV === 'development') return (req, res, next) => next();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const rec = ipRateMap.get(key) || { count: 0, start: now };
    if (now - rec.start > windowMs) { rec.count = 0; rec.start = now; }
    rec.count++;
    ipRateMap.set(key, rec);
    res.setHeader('X-RateLimit-Limit',     max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - rec.count));
    if (rec.count > max) {
      metrics.blocked++;
      return res.status(429).json({ error: 'Rate limit excedido. Intenta en 1 minuto.' });
    }
    next();
  };
}

// ── API Key middleware ─────────────────────────────────────────────────────
function requireApiKey(req, res, next) {
  const key = req.headers['x-api-key'];
  if (key !== API_KEY) return res.status(401).json({ error: 'API key inválida' });
  next();
}

// ── JWT Auth + Tenant injection ────────────────────────────────────────────
function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer '))
    return res.status(401).json({ error: 'Token de autorización requerido' });
  try {
    const decoded = jwt.verify(auth.slice(7), JWT_SECRET);
    req.user = decoded;
    // Inyectar headers de contexto para los servicios
    req.tenantHeaders = {
      'X-Tenant-Id':   decoded.tenantId || '',
      'X-Tenant-Plan': decoded.plan     || 'free',
      'X-User-Id':     decoded.userId   || '',
      'X-User-Role':   decoded.role     || 'customer',
      'X-User-Email':  decoded.email    || '',
    };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido o expirado', detail: err.message });
  }
}

function optionalAuth(req, res, next) {
  const auth = req.headers.authorization;
  req.tenantHeaders = {};
  if (auth && auth.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(auth.slice(7), JWT_SECRET);
      req.user = decoded;
      req.tenantHeaders = {
        'X-Tenant-Id':   decoded.tenantId || '',
        'X-Tenant-Plan': decoded.plan     || 'free',
        'X-User-Id':     decoded.userId   || '',
        'X-User-Role':   decoded.role     || 'customer',
        'X-User-Email':  decoded.email    || '',
      };
    } catch (_) {}
  }
  next();
}

// ── Role guard ─────────────────────────────────────────────────────────────
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'No autenticado' });
    if (!roles.includes(req.user.role))
      return res.status(403).json({ error: `Requiere rol: ${roles.join(' o ')}` });
    next();
  };
}

// ── Generic proxy ──────────────────────────────────────────────────────────
async function proxy(url, req, res, extraHeaders = {}) {
  try {
    const headers = {
      'Content-Type':  'application/json',
      ...req.tenantHeaders,
      ...extraHeaders,
    };
    if (req.headers.authorization) headers['Authorization'] = req.headers.authorization;

    const opts = { method: req.method, headers };
    if (!['GET','HEAD','DELETE'].includes(req.method) && req.body && Object.keys(req.body).length)
      opts.body = JSON.stringify(req.body);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    opts.signal = controller.signal;

    const r = await fetch(url, opts);
    clearTimeout(timeout);

    const ct = r.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const d = await r.json();
      res.status(r.status).json(d);
    } else {
      const t = await r.text();
      res.status(r.status).send(t);
    }
  } catch (err) {
    if (err.name === 'AbortError')
      return res.status(504).json({ error: 'Timeout — el servicio tardó demasiado' });
    console.error('Proxy error →', url, err.message);
    res.status(502).json({ error: 'Servicio no disponible', detail: err.message });
  }
}

const rl = rateLimitByIp(60000, 120);
const rlAuth = rateLimitByIp(60000, 20);

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS AUTH
// ════════════════════════════════════════════════════════════════════════════

// Onboarding: registrar nueva empresa (crea tenant + admin)
app.post('/api/auth/tenant/register', requireApiKey, rlAuth, (req, res) =>
  proxy(`${AUTH_URL}/auth/tenant/register`, req, res));

// Registro de usuario — si viene tenantId usa /auth/register, si no usa /auth/register-simple
app.post('/api/auth/register', requireApiKey, rlAuth, (req, res) => {
  if (req.body && req.body.tenantId) {
    return proxy(`${AUTH_URL}/auth/register`, req, res);
  }
  return proxy(`${AUTH_URL}/auth/register-simple`, req, res);
});

app.post('/api/auth/login', requireApiKey, rlAuth, (req, res) =>
  proxy(`${AUTH_URL}/auth/login`, req, res));

app.post('/api/auth/refresh', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/refresh`, req, res));

app.get('/api/auth/verify', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/verify`, req, res));

app.get('/api/auth/me', requireApiKey, requireAuth, (req, res) =>
  proxy(`${AUTH_URL}/auth/me`, req, res));

app.post('/api/auth/forgot-password', requireApiKey, rlAuth, (req, res) =>
  proxy(`${AUTH_URL}/auth/forgot-password`, req, res));

app.post('/api/auth/reset-password', requireApiKey, (req, res) =>
  proxy(`${AUTH_URL}/auth/reset-password`, req, res));

app.get('/api/auth/verify-email/:token', (req, res) =>
  proxy(`${AUTH_URL}/auth/verify-email/${req.params.token}`, req, res));

// Gestión de usuarios (solo admins)
app.get('/api/auth/users', requireApiKey, requireAuth, requireRole('superadmin','tenant_admin','manager'), (req, res) =>
  proxy(`${AUTH_URL}/auth/users`, req, res));

// Admin: listar tenants
app.get('/api/auth/tenants', requireApiKey, requireAuth, requireRole('superadmin'), (req, res) =>
  proxy(`${AUTH_URL}/auth/tenants`, req, res));

app.patch('/api/auth/tenant/:id/status', requireApiKey, requireAuth, requireRole('superadmin'), (req, res) =>
  proxy(`${AUTH_URL}/auth/tenant/${req.params.id}/status`, req, res));

// Legacy (backward compat seed.js)
app.post('/auth/register', (req, res) => proxy(`${AUTH_URL}/auth/register`, req, res));
app.post('/auth/login', (req, res) => proxy(`${AUTH_URL}/auth/login`, req, res));

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS CATALOG
// ════════════════════════════════════════════════════════════════════════════

// GET /api/products — público con auth opcional
// Sin login: usa /products/public (devuelve el tenant principal)
// Con login: usa /products con filtro por tenantId del JWT
app.get('/api/products', requireApiKey, rl, optionalAuth, (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  if (req.tenantHeaders && req.tenantHeaders['X-Tenant-Id']) {
    // Usuario logueado — ver productos de su tenant
    return proxy(`${CATALOG_URL}/products${qs ? '?' + qs : ''}`, req, res);
  }
  // Sin login — productos públicos del tenant principal
  return proxy(`${CATALOG_URL}/products/public${qs ? '?' + qs : ''}`, req, res);
});

app.get('/api/products/:id', requireApiKey, rl, requireAuth, (req, res) =>
  proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.post('/api/products', requireApiKey, rl, requireAuth,
  requireRole('superadmin','tenant_admin','manager'), (req, res) =>
    proxy(`${CATALOG_URL}/products`, req, res));

app.put('/api/products/:id', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin','manager'), (req, res) =>
    proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.patch('/api/products/:id/stock', requireApiKey, requireAuth, (req, res) =>
  proxy(`${CATALOG_URL}/products/${req.params.id}/stock`, req, res));

app.delete('/api/products/:id', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin'), (req, res) =>
    proxy(`${CATALOG_URL}/products/${req.params.id}`, req, res));

app.get('/api/catalog/stats', requireApiKey, requireAuth, (req, res) =>
  proxy(`${CATALOG_URL}/stats`, req, res));

app.get('/api/categories', requireApiKey, requireAuth, (req, res) =>
  proxy(`${CATALOG_URL}/categories`, req, res));

app.post('/api/categories', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin'), (req, res) =>
    proxy(`${CATALOG_URL}/categories`, req, res));

// Legacy
app.post('/products', optionalAuth, (req, res) => proxy(`${CATALOG_URL}/products`, req, res));
app.get('/products', optionalAuth, (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  proxy(`${CATALOG_URL}/products${qs ? '?' + qs : ''}`, req, res);
});

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS ORDERS
// ════════════════════════════════════════════════════════════════════════════

app.get('/api/orders', requireApiKey, requireAuth, (req, res) => {
  const qs = new URLSearchParams(req.query).toString();
  proxy(`${ORDER_URL}/orders${qs ? '?' + qs : ''}`, req, res);
});

app.post('/api/orders', requireApiKey, requireAuth, (req, res) =>
  proxy(`${ORDER_URL}/orders`, req, res));

app.get('/api/orders/stats', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin','manager'), (req, res) =>
    proxy(`${ORDER_URL}/stats`, req, res));

app.get('/api/orders/:id', requireApiKey, requireAuth, (req, res) =>
  proxy(`${ORDER_URL}/orders/${req.params.id}`, req, res));

app.patch('/api/orders/:id/status', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin','manager','staff'), (req, res) =>
    proxy(`${ORDER_URL}/orders/${req.params.id}/status`, req, res));

app.patch('/api/orders/:id/payment', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin'), (req, res) =>
    proxy(`${ORDER_URL}/orders/${req.params.id}/payment`, req, res));

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS SUBSCRIPTIONS
// ════════════════════════════════════════════════════════════════════════════

app.get('/api/subscriptions/plans', (req, res) =>
  proxy(`${SUB_URL}/subscriptions/plans`, req, res));

app.get('/api/subscriptions/current', requireApiKey, requireAuth, (req, res) =>
  proxy(`${SUB_URL}/subscriptions/current`, req, res));

app.post('/api/subscriptions/upgrade', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin'), (req, res) =>
    proxy(`${SUB_URL}/subscriptions/upgrade`, req, res));

app.post('/api/subscriptions/cancel', requireApiKey, requireAuth,
  requireRole('superadmin','tenant_admin'), (req, res) =>
    proxy(`${SUB_URL}/subscriptions/cancel`, req, res));

app.post('/api/subscriptions/webhook', (req, res) =>
  proxy(`${SUB_URL}/subscriptions/webhook`, req, res));

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS ADMIN (solo superadmin, acceso directo al admin-service)
// ════════════════════════════════════════════════════════════════════════════

app.get('/api/admin/dashboard', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) =>
    proxy(`${ADMIN_URL}/admin/dashboard`, req, res));

app.get('/api/admin/tenants', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    proxy(`${ADMIN_URL}/admin/tenants${qs ? '?' + qs : ''}`, req, res);
  });

app.get('/api/admin/tenants/:id', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) =>
    proxy(`${ADMIN_URL}/admin/tenants/${req.params.id}`, req, res));

app.patch('/api/admin/tenants/:id', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) =>
    proxy(`${ADMIN_URL}/admin/tenants/${req.params.id}`, req, res));

app.delete('/api/admin/tenants/:id', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) =>
    proxy(`${ADMIN_URL}/admin/tenants/${req.params.id}`, req, res));

app.get('/api/admin/users', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    proxy(`${ADMIN_URL}/admin/users${qs ? '?' + qs : ''}`, req, res);
  });

app.patch('/api/admin/users/:id/status', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) =>
    proxy(`${ADMIN_URL}/admin/users/${req.params.id}/status`, req, res));

app.get('/api/admin/audit-log', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    proxy(`${ADMIN_URL}/admin/audit-log${qs ? '?' + qs : ''}`, req, res);
  });

app.get('/api/admin/revenue', requireApiKey, requireAuth,
  requireRole('superadmin'), (req, res) => {
    const qs = new URLSearchParams(req.query).toString();
    proxy(`${ADMIN_URL}/admin/revenue${qs ? '?' + qs : ''}`, req, res);
  });

// ════════════════════════════════════════════════════════════════════════════
//  HEALTH + MÉTRICAS
// ════════════════════════════════════════════════════════════════════════════

app.get('/health', (req, res) => res.json({
  status:   'ok',
  service:  'gateway',
  version:  '2.0.0',
  uptime:   Math.floor(process.uptime()),
  metrics,
  routes: [
    '/api/auth/*',
    '/api/products/*',
    '/api/orders/*',
    '/api/categories/*',
  ],
}));

app.get('/api/health/auth',         (req, res) => proxy(`${AUTH_URL}/health`,    req, res));
app.get('/api/health/catalog',      (req, res) => proxy(`${CATALOG_URL}/health`, req, res));
app.get('/api/health/orders',       (req, res) => proxy(`${ORDER_URL}/health`,   req, res));
app.get('/api/health/subscription', (req, res) => proxy(`${SUB_URL}/health`,     req, res));
app.get('/api/health/admin',        (req, res) => proxy(`${ADMIN_URL}/health`,   req, res));

// Alias legacy
app.get('/api/auth/health',         (req, res) => proxy(`${AUTH_URL}/health`,    req, res));
app.get('/api/catalog/health',      (req, res) => proxy(`${CATALOG_URL}/health`, req, res));
app.get('/api/order/health',        (req, res) => proxy(`${ORDER_URL}/health`,   req, res));
app.get('/api/subscription/health', (req, res) => proxy(`${SUB_URL}/health`,     req, res));
app.get('/api/admin/health',        (req, res) => proxy(`${ADMIN_URL}/health`,   req, res));

// Métricas agregadas (para Prometheus)
app.get('/metrics', (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send(`
# HELP gateway_requests_total Total requests through gateway
gateway_requests_total ${metrics.requests}
# HELP gateway_errors_total Total errors
gateway_errors_total ${metrics.errors}
# HELP gateway_blocked_total Requests blocked by rate limit
gateway_blocked_total ${metrics.blocked}
# HELP gateway_uptime_seconds Gateway uptime
gateway_uptime_seconds ${Math.floor(process.uptime())}
  `.trim());
});

// Request log (admin)
app.get('/api/admin/request-log', requireApiKey, requireAuth, requireRole('superadmin'), (req, res) => {
  res.json({ log: requestLog.slice(-100), total: requestLog.length });
});

app.listen(PORT, () => console.log(`🚪 Gateway SaaS v2.0 corriendo en puerto ${PORT}`));
