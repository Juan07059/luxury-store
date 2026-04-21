/**
 * CATALOG SERVICE — LuxuryStore SaaS v2.0
 * Multi-tenancy · Plan limits · Métricas Prometheus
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
const PORT       = process.env.PORT       || 4002;

// ── Métricas ──────────────────────────────────────────────────────────────
const metrics = { requests: 0, errors: 0, creates: 0, queries: 0 };
app.use((req, res, next) => {
  metrics.requests++;
  res.on('finish', () => { if (res.statusCode >= 400) metrics.errors++; });
  next();
});

// ── Conexión MongoDB ──────────────────────────────────────────────────────
let dbReady = false;
async function connectWithRetry(attempt = 1) {
  const maxAttempts = 10;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    dbReady = true;
    console.log(`✅ Catalog conectado a MongoDB (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ MongoDB error (${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts)
      setTimeout(() => connectWithRetry(attempt + 1), Math.min(attempt * 2000, 15000));
  }
}
connectWithRetry();
mongoose.connection.on('disconnected', () => { dbReady = false; connectWithRetry(); });

// ── Plan limits (inline — mismos valores que auth-service) ────────────────
const PLAN_LIMITS = {
  free:       { maxProducts: 50 },
  pro:        { maxProducts: 500 },
  enterprise: { maxProducts: 999999 },
};

// ── Schemas ───────────────────────────────────────────────────────────────

// Categoría configurable por tenant
const categorySchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  name:     { type: String, required: true },
  slug:     { type: String, required: true },
  createdAt:{ type: Date, default: Date.now },
});
categorySchema.index({ tenantId: 1, slug: 1 }, { unique: true });
const Category = mongoose.model('Category', categorySchema);

// Producto con tenant_id
const productSchema = new mongoose.Schema({
  tenantId:    { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  name:        { type: String, required: true },
  brand:       { type: String, required: true },
  description: { type: String, default: '' },
  price:       { type: Number, required: true, min: 0 },
  category:    { type: String, required: true },
  stock:       { type: Number, required: true, min: 0, default: 0 },
  image:       { type: String, default: '' },
  available:   { type: Boolean, default: true },
  sku:         { type: String, default: '' },
  tags:        [{ type: String }],
  metadata:    { type: Map, of: String, default: {} },
  createdAt:   { type: Date, default: Date.now },
  updatedAt:   { type: Date, default: Date.now },
});

productSchema.index({ tenantId: 1, category: 1 });
productSchema.index({ tenantId: 1, available: 1 });
productSchema.index({ tenantId: 1, name: 'text', brand: 'text', description: 'text' });

const Product = mongoose.model('Product', productSchema);

// ── Middleware ─────────────────────────────────────────────────────────────
function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible' });
  next();
}

function extractTenant(req, res, next) {
  // El gateway inyecta X-Tenant-Id y X-Tenant-Plan tras verificar el JWT
  const rawId = req.headers['x-tenant-id'];
  req.tenantPlan = req.headers['x-tenant-plan'] || 'free';
  if (!rawId) return res.status(400).json({ error: 'X-Tenant-Id header requerido' });
  // Convertir a ObjectId si es válido, sino usar string (para compatibilidad)
  try {
    req.tenantId = new mongoose.Types.ObjectId(rawId);
  } catch (_) {
    req.tenantId = rawId;
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    const userRole = req.headers['x-user-role'] || 'customer';
    if (!roles.includes(userRole))
      return res.status(403).json({ error: `Rol requerido: ${roles.join(' o ')}` });
    next();
  };
}

// ── RUTAS PRODUCTOS ────────────────────────────────────────────────────────

// GET /products
app.get('/products', requireDb, extractTenant, async (req, res) => {
  try {
    metrics.queries++;
    const { category, minPrice, maxPrice, search, available, page = 1, limit = 20, sortBy = 'createdAt', sortDir = '-1' } = req.query;
    const filter = { tenantId: req.tenantId };

    if (category)  filter.category = category;
    if (available !== undefined) filter.available = available === 'true';
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice) filter.price.$gte = Number(minPrice);
      if (maxPrice) filter.price.$lte = Number(maxPrice);
    }
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { brand: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const sortObj = { [sortBy]: Number(sortDir) };

    const [products, total] = await Promise.all([
      Product.find(filter).skip(skip).limit(Number(limit)).sort(sortObj),
      Product.countDocuments(filter),
    ]);

    res.json({ products, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener productos', detail: err.message });
  }
});

// GET /products/:id
app.get('/products/:id', requireDb, extractTenant, async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json(product);
  } catch (err) {
    res.status(400).json({ error: 'ID inválido', detail: err.message });
  }
});

// POST /products
app.post('/products', requireDb, extractTenant, requireRole('superadmin', 'tenant_admin', 'manager'), async (req, res) => {
  try {
    metrics.creates++;
    const limit = PLAN_LIMITS[req.tenantPlan]?.maxProducts || 50;
    const count = await Product.countDocuments({ tenantId: req.tenantId });
    if (count >= limit)
      return res.status(403).json({ error: `Límite de productos alcanzado (plan ${req.tenantPlan}: ${limit} productos). Actualiza tu plan.` });

    const { name, brand, description, price, category, stock, image, sku, tags } = req.body;
    if (!name || !brand || price === undefined || !category)
      return res.status(400).json({ error: 'name, brand, price y category son requeridos' });

    const product = new Product({
      tenantId: req.tenantId,
      name, brand, description, price, category,
      stock: stock || 0,
      image: image || '',
      sku:   sku || '',
      tags:  tags || [],
      updatedAt: new Date(),
    });
    await product.save();
    res.status(201).json({ message: 'Producto creado', product });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear producto', detail: err.message });
  }
});

// PUT /products/:id
app.put('/products/:id', requireDb, extractTenant, requireRole('superadmin', 'tenant_admin', 'manager'), async (req, res) => {
  try {
    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { ...req.body, updatedAt: new Date() },
      { new: true, runValidators: true }
    );
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json({ message: 'Producto actualizado', product });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar producto', detail: err.message });
  }
});

// PATCH /products/:id/stock
app.patch('/products/:id/stock', requireDb, extractTenant, async (req, res) => {
  try {
    const { quantity } = req.body;
    const product = await Product.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    if (product.stock < quantity) return res.status(409).json({ error: 'Stock insuficiente' });
    product.stock -= quantity;
    if (product.stock === 0) product.available = false;
    product.updatedAt = new Date();
    await product.save();
    res.json({ message: 'Stock actualizado', stock: product.stock });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar stock', detail: err.message });
  }
});

// DELETE /products/:id
app.delete('/products/:id', requireDb, extractTenant, requireRole('superadmin', 'tenant_admin'), async (req, res) => {
  try {
    const product = await Product.findOneAndDelete({ _id: req.params.id, tenantId: req.tenantId });
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json({ message: 'Producto eliminado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar producto', detail: err.message });
  }
});

// ── CATEGORÍAS ─────────────────────────────────────────────────────────────

app.get('/categories', requireDb, extractTenant, async (req, res) => {
  const cats = await Category.find({ tenantId: req.tenantId });
  res.json({ categories: cats });
});

app.post('/categories', requireDb, extractTenant, requireRole('superadmin', 'tenant_admin'), async (req, res) => {
  try {
    const { name } = req.body;
    const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const cat = new Category({ tenantId: req.tenantId, name, slug });
    await cat.save();
    res.status(201).json({ message: 'Categoría creada', category: cat });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Categoría ya existe' });
    res.status(500).json({ error: 'Error al crear categoría' });
  }
});

// ── ESTADÍSTICAS del tenant ────────────────────────────────────────────────
app.get('/stats', requireDb, extractTenant, async (req, res) => {
  try {
    const [total, available, byCategory, lowStock] = await Promise.all([
      Product.countDocuments({ tenantId: req.tenantId }),
      Product.countDocuments({ tenantId: req.tenantId, available: true }),
      Product.aggregate([
        { $match: { tenantId: new mongoose.Types.ObjectId(req.tenantId) } },
        { $group: { _id: '$category', count: { $sum: 1 }, avgPrice: { $avg: '$price' } } },
      ]),
      Product.countDocuments({ tenantId: req.tenantId, stock: { $lte: 5 } }),
    ]);
    res.json({ total, available, byCategory, lowStock });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener estadísticas' });
  }
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  let productCount = 0;
  try { productCount = await Product.countDocuments({}); } catch (_) {}
  const mem = process.memoryUsage();
  res.status(dbReady ? 200 : 503).json({
    status:         dbReady ? 'ok' : 'degraded',
    service:        'catalog-service',
    version:        '2.0.0',
    database:       dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
    memory_mb:      Math.round(mem.rss / 1024 / 1024),
    metrics:        { ...metrics, products_total: productCount },
  });
});

// ── Metrics Prometheus ─────────────────────────────────────────────────────
app.get('/metrics', (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send(`
# HELP catalog_requests_total Total requests
catalog_requests_total ${metrics.requests}
# HELP catalog_errors_total Total errors
catalog_errors_total ${metrics.errors}
# HELP catalog_creates_total Products created
catalog_creates_total ${metrics.creates}
# HELP catalog_queries_total Product queries
catalog_queries_total ${metrics.queries}
# HELP catalog_uptime_seconds Uptime
catalog_uptime_seconds ${Math.floor(process.uptime())}
  `.trim());
});

// GET /products/public — devuelve productos del primer tenant activo (para frontend sin login)
app.get('/products/public', requireDb, async (req, res) => {
  try {
    metrics.queries++;
    // Buscar el tenant principal (el que tiene más productos o el primero creado)
    // Usamos una query directa a la colección products agrupando por tenant
    const tenantGroup = await Product.aggregate([
      { $match: { available: true } },
      { $group: { _id: '$tenantId', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 1 },
    ]);

    if (!tenantGroup.length) {
      return res.json({ products: [], total: 0, page: 1, pages: 0 });
    }

    const mainTenantId = tenantGroup[0]._id;
    const { category, search, page = 1, limit = 20 } = req.query;
    const filter = { tenantId: mainTenantId, available: true };
    if (category) filter.category = category;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { brand: { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const [products, total] = await Promise.all([
      Product.find(filter).skip(skip).limit(Number(limit)).sort({ createdAt: -1 }),
      Product.countDocuments(filter),
    ]);

    res.json({ products, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener productos', detail: err.message });
  }
});

app.listen(PORT, () => console.log(`📦 Catalog Service v2.0 corriendo en puerto ${PORT}`));
