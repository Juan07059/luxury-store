/**
 * ORDER SERVICE — LuxuryStore SaaS v2.0
 * Multi-tenancy · Estados avanzados · Métricas
 */

const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

const MONGO_URL   = process.env.MONGO_URL   || 'mongodb://mongo:27017/luxurystore';
const CATALOG_URL = process.env.CATALOG_URL || 'http://catalog-service:4002';
const PORT        = process.env.PORT        || 4003;

// ── Métricas ──────────────────────────────────────────────────────────────
const metrics = { requests: 0, errors: 0, orders_created: 0, revenue_total: 0 };
app.use((req, res, next) => {
  metrics.requests++;
  res.on('finish', () => { if (res.statusCode >= 400) metrics.errors++; });
  next();
});

// ── MongoDB ───────────────────────────────────────────────────────────────
let dbReady = false;
async function connectWithRetry(attempt = 1) {
  const maxAttempts = 10;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    dbReady = true;
    console.log(`✅ Order conectado a MongoDB (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ MongoDB error (${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts)
      setTimeout(() => connectWithRetry(attempt + 1), Math.min(attempt * 2000, 15000));
  }
}
connectWithRetry();
mongoose.connection.on('disconnected', () => { dbReady = false; connectWithRetry(); });

// ── Schema con tenant_id ──────────────────────────────────────────────────
const orderItemSchema = new mongoose.Schema({
  productId:   { type: String, required: true },
  productName: { type: String, default: '' },
  brand:       { type: String, default: '' },
  price:       { type: Number, required: true, min: 0 },
  quantity:    { type: Number, required: true, min: 1 },
  subtotal:    { type: Number, required: true, min: 0 },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  tenantId:  { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  userId:    { type: String, required: true, index: true },
  orderNumber: { type: String, unique: true },
  items:     [orderItemSchema],
  // Legacy: single product (backward compat)
  productId: { type: String },
  product:   { type: Object, default: {} },
  quantity:  { type: Number, min: 1 },
  subtotal:  { type: Number, min: 0, default: 0 },
  tax:       { type: Number, min: 0, default: 0 },
  total:     { type: Number, required: true, min: 0 },
  status:    { type: String, default: 'pending', enum: ['pending','confirmed','processing','shipped','delivered','cancelled','refunded'] },
  notes:     { type: String, default: '' },
  address: {
    street:  { type: String, default: '' },
    city:    { type: String, default: '' },
    country: { type: String, default: '' },
    zip:     { type: String, default: '' },
  },
  paymentStatus: { type: String, enum: ['pending','paid','failed','refunded'], default: 'pending' },
  paymentMethod: { type: String, default: '' },
  metadata: { type: Map, of: String, default: {} },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const Order = mongoose.model('Order', orderSchema);

// Generar número de orden legible (DESPUÉS de definir el modelo)
orderSchema.pre('save', async function(next) {
  if (!this.orderNumber) {
    const count = await Order.countDocuments({ tenantId: this.tenantId });
    const prefix = Date.now().toString(36).toUpperCase().slice(-4);
    this.orderNumber = `ORD-${prefix}-${String(count + 1).padStart(4, '0')}`;
  }
  next();
});

// ── Middleware ─────────────────────────────────────────────────────────────
function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible' });
  next();
}

function extractTenant(req, res, next) {
  const rawId    = req.headers['x-tenant-id'];
  req.tenantPlan = req.headers['x-tenant-plan'] || 'free';
  req.userId     = req.headers['x-user-id'];
  req.userRole   = req.headers['x-user-role'] || 'customer';
  if (!rawId) return res.status(400).json({ error: 'X-Tenant-Id header requerido' });
  try {
    req.tenantId = new mongoose.Types.ObjectId(rawId);
  } catch (_) {
    req.tenantId = rawId;
  }
  next();
}

// ── RUTAS ──────────────────────────────────────────────────────────────────

// GET /orders — lista pedidos (filtrado por tenant + usuario si es customer)
app.get('/orders', requireDb, extractTenant, async (req, res) => {
  try {
    const filter = { tenantId: req.tenantId };
    // Los clientes solo ven sus propios pedidos
    if (req.userRole === 'customer' && req.userId) filter.userId = req.userId;
    else if (req.query.userId) filter.userId = req.query.userId;

    if (req.query.status) filter.status = req.query.status;

    const page  = Number(req.query.page  || 1);
    const limit = Number(req.query.limit || 20);
    const skip  = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.countDocuments(filter),
    ]);

    res.json({ orders, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener pedidos', detail: err.message });
  }
});

// POST /orders — crear pedido
app.post('/orders', requireDb, extractTenant, async (req, res) => {
  try {
    const { userId, productId, quantity = 1, items, notes, address, paymentMethod } = req.body;
    const effectiveUserId = userId || req.userId;

    if (!effectiveUserId) return res.status(400).json({ error: 'userId requerido' });

    let orderItems = [];
    let total = 0;

    // Modo multi-item (nuevo)
    if (items && Array.isArray(items) && items.length > 0) {
      for (const item of items) {
        let productData = {};
        try {
          const r = await fetch(`${CATALOG_URL}/products/${item.productId}`, {
            headers: { 'X-Tenant-Id': req.tenantId, 'X-Tenant-Plan': req.tenantPlan, 'X-User-Role': 'staff' }
          });
          if (r.ok) productData = await r.json();
        } catch (_) {}

        const price    = productData.price || item.price || 0;
        const qty      = item.quantity || 1;
        const subtotal = price * qty;
        total += subtotal;

        orderItems.push({
          productId:   item.productId,
          productName: productData.name || item.productName || '',
          brand:       productData.brand || item.brand || '',
          price,
          quantity:    qty,
          subtotal,
        });
      }
    } else if (productId) {
      // Modo legacy (un solo producto)
      let productData = {};
      try {
        const r = await fetch(`${CATALOG_URL}/products/${productId}`, {
          headers: { 'X-Tenant-Id': req.tenantId, 'X-Tenant-Plan': req.tenantPlan, 'X-User-Role': 'staff' }
        });
        if (r.ok) productData = await r.json();
      } catch (_) {}

      const price = productData.price || 0;
      total = price * quantity;
      orderItems = [{
        productId,
        productName: productData.name || '',
        brand:       productData.brand || '',
        price, quantity, subtotal: total,
      }];
    } else {
      return res.status(400).json({ error: 'Se requiere items[] o productId' });
    }

    const tax = total * 0.19; // 19% IVA Colombia ejemplo

    const order = new Order({
      tenantId: req.tenantId,
      userId:   effectiveUserId,
      items:    orderItems,
      // Legacy fields
      productId: productId || orderItems[0]?.productId,
      quantity:  quantity || orderItems[0]?.quantity,
      subtotal:  total,
      tax:       Math.round(tax * 100) / 100,
      total:     Math.round((total + tax) * 100) / 100,
      notes:     notes || '',
      address:   address || {},
      paymentMethod: paymentMethod || '',
      updatedAt: new Date(),
    });

    await order.save();

    metrics.orders_created++;
    metrics.revenue_total += order.total;

    console.log(`✅ Pedido ${order.orderNumber} — tenant ${req.tenantId} — $${order.total}`);
    res.status(201).json({ message: 'Pedido creado', order });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear pedido', detail: err.message });
  }
});

// GET /orders/:id
app.get('/orders/:id', requireDb, extractTenant, async (req, res) => {
  try {
    const filter = { _id: req.params.id, tenantId: req.tenantId };
    // Clientes solo ven sus pedidos
    if (req.userRole === 'customer' && req.userId) filter.userId = req.userId;

    const order = await Order.findOne(filter);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: 'ID inválido', detail: err.message });
  }
});

// PATCH /orders/:id/status
app.patch('/orders/:id/status', requireDb, extractTenant, async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['pending','confirmed','processing','shipped','delivered','cancelled','refunded'];
    if (!validStatuses.includes(status)) return res.status(400).json({ error: 'Estado inválido' });

    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { status, updatedAt: new Date() },
      { new: true }
    );
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    console.log(`📦 Pedido ${order.orderNumber} → ${status}`);
    res.json({ message: 'Estado actualizado', order });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar estado', detail: err.message });
  }
});

// PATCH /orders/:id/payment
app.patch('/orders/:id/payment', requireDb, extractTenant, async (req, res) => {
  try {
    const { paymentStatus, paymentMethod } = req.body;
    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { paymentStatus, paymentMethod, updatedAt: new Date() },
      { new: true }
    );
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    res.json({ message: 'Pago actualizado', order });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar pago', detail: err.message });
  }
});

// GET /orders/stats — estadísticas del tenant
app.get('/stats', requireDb, extractTenant, async (req, res) => {
  try {
    const tenantObjId = new mongoose.Types.ObjectId(req.tenantId);
    const [totalOrders, byStatus, revenue] = await Promise.all([
      Order.countDocuments({ tenantId: req.tenantId }),
      Order.aggregate([
        { $match: { tenantId: tenantObjId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { tenantId: tenantObjId, status: { $in: ['confirmed','processing','shipped','delivered'] } } },
        { $group: { _id: null, total: { $sum: '$total' }, avg: { $avg: '$total' } } },
      ]),
    ]);
    res.json({
      totalOrders,
      byStatus: Object.fromEntries(byStatus.map(s => [s._id, s.count])),
      revenue: revenue[0] || { total: 0, avg: 0 },
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener estadísticas' });
  }
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  let orderCount = 0;
  try { orderCount = await Order.countDocuments({}); } catch (_) {}
  const mem = process.memoryUsage();
  res.status(dbReady ? 200 : 503).json({
    status:         dbReady ? 'ok' : 'degraded',
    service:        'order-service',
    version:        '2.0.0',
    database:       dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
    memory_mb:      Math.round(mem.rss / 1024 / 1024),
    metrics:        { ...metrics, orders_total: orderCount },
  });
});

// ── Metrics ────────────────────────────────────────────────────────────────
app.get('/metrics', (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send(`
# HELP order_requests_total Total requests
order_requests_total ${metrics.requests}
# HELP order_errors_total Total errors
order_errors_total ${metrics.errors}
# HELP order_created_total Orders created
order_created_total ${metrics.orders_created}
# HELP order_revenue_total Total revenue
order_revenue_total ${metrics.revenue_total}
# HELP order_uptime_seconds Uptime
order_uptime_seconds ${Math.floor(process.uptime())}
  `.trim());
});

app.listen(PORT, () => console.log(`🛒 Order Service v2.0 corriendo en puerto ${PORT}`));
