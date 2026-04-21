/**
 * ADMIN SERVICE — LuxuryStore SaaS v2.0
 * Panel superadmin: métricas globales, gestión de tenants, logs
 */

const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const jwt      = require('jsonwebtoken');

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

const MONGO_URL  = process.env.MONGO_URL  || 'mongodb://mongo:27017/luxurystore';
const JWT_SECRET = process.env.JWT_SECRET || 'CHANGE_ME_IN_PRODUCTION';
const PORT       = process.env.PORT       || 4005;

let dbReady = false;
async function connectWithRetry(attempt = 1) {
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    dbReady = true;
    console.log(`✅ Admin conectado a MongoDB (intento ${attempt})`);
  } catch (err) {
    if (attempt < 10) setTimeout(() => connectWithRetry(attempt + 1), Math.min(attempt * 2000, 15000));
  }
}
connectWithRetry();
mongoose.connection.on('disconnected', () => { dbReady = false; connectWithRetry(); });

// ── Modelos (misma DB compartida) — con guard contra redefinición ─────────
const Tenant  = mongoose.models.Tenant  || mongoose.model('Tenant',  new mongoose.Schema({}, { strict: false }));
const User    = mongoose.models.User    || mongoose.model('User',    new mongoose.Schema({}, { strict: false }));
const Order   = mongoose.models.Order   || mongoose.model('Order',   new mongoose.Schema({}, { strict: false }));
const Product = mongoose.models.Product || mongoose.model('Product', new mongoose.Schema({}, { strict: false }));

// ── Audit log ─────────────────────────────────────────────────────────────
const auditLogSchema = new mongoose.Schema({
  action:    { type: String, required: true },
  actorId:   { type: String },
  actorEmail:{ type: String },
  tenantId:  { type: String },
  targetId:  { type: String },
  metadata:  { type: Object, default: {} },
  ip:        { type: String },
  createdAt: { type: Date, default: Date.now },
});
const AuditLog = mongoose.model('AuditLog', auditLogSchema);

// ── Middleware ─────────────────────────────────────────────────────────────
function requireSuperAdmin(req, res, next) {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'superadmin')
      return res.status(403).json({ error: 'Solo superadmin puede acceder al panel de administración' });
    req.user = decoded;
    next();
  } catch { res.status(401).json({ error: 'Token inválido' }); }
}

function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible' });
  next();
}

async function logAudit(action, req, extra = {}) {
  try {
    await new AuditLog({
      action, actorId: req.user?.userId, actorEmail: req.user?.email,
      tenantId: extra.tenantId, targetId: extra.targetId,
      metadata: extra, ip: req.ip,
    }).save();
  } catch (_) {}
}

// ════════════════════════════════════════════════════════════════════════════
//  DASHBOARD GLOBAL
// ════════════════════════════════════════════════════════════════════════════

// GET /admin/dashboard — métricas globales
app.get('/admin/dashboard', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const [
      totalTenants, activeTenants, totalUsers, totalProducts,
      totalOrders, revenueAgg, tenantsByPlan, recentTenants,
    ] = await Promise.all([
      Tenant.countDocuments({}),
      Tenant.countDocuments({ status: 'active' }),
      User.countDocuments({}),
      Product.countDocuments({}),
      Order.countDocuments({}),
      Order.aggregate([
        { $match: { status: { $in: ['confirmed','processing','shipped','delivered'] } } },
        { $group: { _id: null, total: { $sum: '$total' }, avg: { $avg: '$total' } } },
      ]),
      Tenant.aggregate([{ $group: { _id: '$plan', count: { $sum: 1 } } }]),
      Tenant.find({}).sort({ createdAt: -1 }).limit(5).select('name slug plan status createdAt'),
    ]);

    const revenue = revenueAgg[0] || { total: 0, avg: 0 };

    res.json({
      overview: {
        totalTenants, activeTenants,
        suspendedTenants: totalTenants - activeTenants,
        totalUsers, totalProducts, totalOrders,
        totalRevenue:   Math.round(revenue.total * 100) / 100,
        avgOrderValue:  Math.round(revenue.avg   * 100) / 100,
      },
      tenantsByPlan: Object.fromEntries(tenantsByPlan.map(p => [p._id || 'free', p.count])),
      recentTenants,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener dashboard', detail: err.message });
  }
});

// GET /admin/tenants — listar todos los tenants
app.get('/admin/tenants', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const { plan, status, page = 1, limit = 20, search } = req.query;
    const filter = {};
    if (plan)   filter.plan   = plan;
    if (status) filter.status = status;
    if (search) filter.$or = [
      { name: { $regex: search, $options: 'i' } },
      { slug: { $regex: search, $options: 'i' } },
    ];

    const skip = (Number(page) - 1) * Number(limit);
    const [tenants, total] = await Promise.all([
      Tenant.find(filter).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)),
      Tenant.countDocuments(filter),
    ]);

    // Enriquecer con conteos
    const enriched = await Promise.all(tenants.map(async t => {
      const [users, products, orders] = await Promise.all([
        User.countDocuments({ tenantId: t._id }),
        Product.countDocuments({ tenantId: t._id }),
        Order.countDocuments({ tenantId: t._id }),
      ]);
      return { ...t.toObject(), stats: { users, products, orders } };
    }));

    res.json({ tenants: enriched, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al listar tenants', detail: err.message });
  }
});

// GET /admin/tenants/:id — detalle de un tenant
app.get('/admin/tenants/:id', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    const [users, products, orders, revenue] = await Promise.all([
      User.find({ tenantId: tenant._id }).select('-password -verificationToken -resetToken'),
      Product.countDocuments({ tenantId: tenant._id }),
      Order.countDocuments({ tenantId: tenant._id }),
      Order.aggregate([
        { $match: { tenantId: tenant._id } },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]),
    ]);

    res.json({
      tenant,
      stats: {
        users:    users.length,
        products,
        orders,
        revenue:  revenue[0]?.total || 0,
      },
      userList: users,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener tenant', detail: err.message });
  }
});

// PATCH /admin/tenants/:id — editar tenant (plan, status, settings)
app.patch('/admin/tenants/:id', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const allowed = ['plan','status','settings'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    update.updatedAt = new Date();

    const tenant = await Tenant.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    await logAudit('tenant_updated', req, { tenantId: req.params.id, changes: update });
    res.json({ message: 'Tenant actualizado', tenant });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar tenant', detail: err.message });
  }
});

// DELETE /admin/tenants/:id — eliminar tenant (soft delete)
app.delete('/admin/tenants/:id', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const tenant = await Tenant.findByIdAndUpdate(req.params.id,
      { status: 'cancelled', updatedAt: new Date() }, { new: true });
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });
    await logAudit('tenant_cancelled', req, { tenantId: req.params.id });
    res.json({ message: 'Tenant cancelado', tenant });
  } catch (err) {
    res.status(500).json({ error: 'Error al cancelar tenant' });
  }
});

// GET /admin/users — todos los usuarios del sistema
app.get('/admin/users', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const { tenantId, role, status, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (tenantId) filter.tenantId = tenantId;
    if (role)     filter.role     = role;
    if (status)   filter.status   = status;

    const skip = (Number(page) - 1) * Number(limit);
    const [users, total] = await Promise.all([
      User.find(filter).select('-password -verificationToken -resetToken')
        .sort({ createdAt: -1 }).skip(skip).limit(Number(limit)),
      User.countDocuments(filter),
    ]);

    res.json({ users, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al listar usuarios' });
  }
});

// PATCH /admin/users/:id/status — banear/activar usuario
app.patch('/admin/users/:id/status', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status, updatedAt: new Date() },
      { new: true }
    ).select('-password');
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    await logAudit('user_status_changed', req, { targetId: req.params.id, status: req.body.status });
    res.json({ message: 'Estado de usuario actualizado', user });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar usuario' });
  }
});

// GET /admin/audit-log — log de auditoría
app.get('/admin/audit-log', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const { action, tenantId, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (action)   filter.action   = action;
    if (tenantId) filter.tenantId = tenantId;

    const skip = (Number(page) - 1) * Number(limit);
    const [logs, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)),
      AuditLog.countDocuments(filter),
    ]);
    res.json({ logs, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener audit log' });
  }
});

// GET /admin/revenue — reporte de ingresos por período
app.get('/admin/revenue', requireDb, requireSuperAdmin, async (req, res) => {
  try {
    const { from, to } = req.query;
    const match = { status: { $in: ['confirmed','processing','shipped','delivered'] } };
    if (from || to) {
      match.createdAt = {};
      if (from) match.createdAt.$gte = new Date(from);
      if (to)   match.createdAt.$lte = new Date(to);
    }

    const [byDay, byTenant] = await Promise.all([
      Order.aggregate([
        { $match: match },
        { $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$total' },
          orders:  { $sum: 1 },
        }},
        { $sort: { _id: 1 } },
      ]),
      Order.aggregate([
        { $match: match },
        { $group: { _id: '$tenantId', revenue: { $sum: '$total' }, orders: { $sum: 1 } } },
        { $sort: { revenue: -1 } },
        { $limit: 10 },
      ]),
    ]);

    res.json({ byDay, byTenant });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener reporte de ingresos' });
  }
});

// GET /admin/create-superadmin — SOLO en desarrollo para crear el primer superadmin
app.post('/admin/create-superadmin', requireDb, async (req, res) => {
  if (process.env.NODE_ENV === 'production')
    return res.status(403).json({ error: 'No disponible en producción' });

  try {
    const bcrypt = require('bcryptjs');
    const { email, password, name } = req.body;

    // Buscar o crear tenant superadmin
    let tenant = await Tenant.findOne({ slug: 'platform-admin' });
    if (!tenant) {
      tenant = await new Tenant({
        name: 'Platform Admin', slug: 'platform-admin',
        plan: 'enterprise', status: 'active',
        settings: { maxUsers: 9999, maxProducts: 9999999 },
      }).save();
    }

    const hashed = await bcrypt.hash(password || 'Admin2026!', 12);
    const existing = await User.findOne({ email: email?.toLowerCase() });
    if (existing) return res.status(409).json({ error: 'Superadmin ya existe' });

    const user = await new User({
      tenantId: tenant._id,
      name:  name  || 'Super Admin',
      email: email?.toLowerCase() || 'superadmin@luxurystore.com',
      password: hashed,
      role:   'superadmin',
      status: 'active',
      emailVerified: true,
    }).save();

    res.status(201).json({
      message: 'Superadmin creado',
      user: { id: user._id, email: user.email, role: user.role },
      tenant: { id: tenant._id, slug: tenant.slug },
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear superadmin', detail: err.message });
  }
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  const mem = process.memoryUsage();
  res.status(dbReady ? 200 : 503).json({
    status:         dbReady ? 'ok' : 'degraded',
    service:        'admin-service',
    version:        '2.0.0',
    database:       dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
    memory_mb:      Math.round(mem.rss / 1024 / 1024),
  });
});

app.listen(PORT, () => console.log(`🛡️  Admin Service v2.0 corriendo en puerto ${PORT}`));
