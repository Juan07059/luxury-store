const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const app = express();
app.use(express.json());
app.use(cors());

const MONGO_URL = process.env.MONGO_URL || 'mongodb://localhost:27017/catalogdb';

// ── Conexión MongoDB con reintentos ────────────────────────────────────────
let dbReady = false;

async function connectWithRetry(attempt = 1) {
  const maxAttempts = 5;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 3000 });
    dbReady = true;
    console.log(`Catalog DB conectada (intento ${attempt})`);
  } catch (err) {
    console.error(`Error DB (intento ${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts) {
      const wait = attempt * 2000;
      console.log(`   Reintentando en ${wait / 1000}s...`);
      setTimeout(() => connectWithRetry(attempt + 1), wait);
    } else {
      console.error('No se pudo conectar a MongoDB tras 5 intentos.');
    }
  }
}

connectWithRetry();

mongoose.connection.on('disconnected', () => {
  dbReady = false;
  console.warn('Catalog DB desconectada, reintentando...');
  connectWithRetry();
});

const productSchema = new mongoose.Schema({
  name:        { type: String, required: true },
  brand:       { type: String, required: true },
  description: { type: String, default: '' },
  price:       { type: Number, required: true, min: 0 },
  category:    { type: String, required: true, enum: ['accesorios', 'ropa', 'calzado', 'joyeria', 'perfumes'] },
  stock:       { type: Number, required: true, min: 0, default: 0 },
  image:       { type: String, default: '' },
  available:   { type: Boolean, default: true },
  createdAt:   { type: Date, default: Date.now }
});

productSchema.index({ name: 'text', brand: 'text', description: 'text' });
productSchema.index({ category: 1 });
productSchema.index({ price: 1 });

const Product = mongoose.model('Product', productSchema);

// Guardia de DB disponible
function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible. Intente en unos segundos.' });
  next();
}

// Listar productos
app.get('/products', requireDb, async (req, res) => {
  try {
    const { category, minPrice, maxPrice, search, page = 1, limit = 20 } = req.query;
    const filter = {};

    if (category) filter.category = category;
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice) filter.price.$gte = Number(minPrice);
      if (maxPrice) filter.price.$lte = Number(maxPrice);
    }

    if (search) {
      try {
        filter.$text = { $search: search };
      } catch (e) {
        filter.$or = [
          { name: { $regex: search, $options: 'i' } },
          { brand: { $regex: search, $options: 'i' } }
        ];
      }
    }

    const skip = (Number(page) - 1) * Number(limit);
    let products, total;

    try {
      total = await Product.countDocuments(filter);
      products = await Product.find(filter).skip(skip).limit(Number(limit)).sort({ createdAt: -1 });
    } catch (e) {
      delete filter.$text;
      if (search) {
        filter.$or = [
          { name: { $regex: search, $options: 'i' } },
          { brand: { $regex: search, $options: 'i' } }
        ];
      }
      total = await Product.countDocuments(filter);
      products = await Product.find(filter).skip(skip).limit(Number(limit)).sort({ createdAt: -1 });
    }

    res.json({ products, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener productos', detail: err.message });
  }
});

// Obtener producto por ID
app.get('/products/:id', requireDb, async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json(product);
  } catch (err) {
    res.status(400).json({ error: 'ID invalido o error al buscar producto', detail: err.message });
  }
});

// Crear producto
app.post('/products', requireDb, async (req, res) => {
  try {
    const { name, brand, description, price, category, stock, image } = req.body;
    if (!name || !brand || price === undefined || !category)
      return res.status(400).json({ error: 'name, brand, price y category son requeridos' });

    const product = new Product({ name, brand, description, price, category, stock: stock || 0, image: image || '' });
    await product.save();
    res.status(201).json({ message: 'Producto creado', product });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear producto', detail: err.message });
  }
});

// Actualizar stock
app.patch('/products/:id/stock', requireDb, async (req, res) => {
  try {
    const { quantity } = req.body;
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    if (product.stock < quantity) return res.status(409).json({ error: 'Stock insuficiente' });
    product.stock -= quantity;
    if (product.stock === 0) product.available = false;
    await product.save();
    res.json({ message: 'Stock actualizado', stock: product.stock });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar stock', detail: err.message });
  }
});

// Actualizar producto
app.put('/products/:id', requireDb, async (req, res) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json({ message: 'Producto actualizado', product });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar producto', detail: err.message });
  }
});

// Eliminar producto
app.delete('/products/:id', requireDb, async (req, res) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return res.status(404).json({ error: 'Producto no encontrado' });
    res.json({ message: 'Producto eliminado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar producto', detail: err.message });
  }
});

// Health check con metricas reales
let reqCount = 0; let errCount = 0;
app.use((req, res, next) => {
  reqCount++;
  res.on('finish', () => { if (res.statusCode >= 400) errCount++; });
  next();
});

app.get('/health', async (req, res) => {
  let productCount = 0;
  try { productCount = await Product.countDocuments({}); } catch(_) {}
  const mem = process.memoryUsage();
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ok' : 'degraded',
    service: 'catalog-service',
    database: dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
    memory_mb: Math.round(mem.rss / 1024 / 1024),
    requests_total: reqCount,
    errors_total: errCount,
    products_in_db: productCount,
  });
});

app.listen(4002, () => console.log('Catalog Service corriendo en puerto 4002'));
