const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const app = express();
app.use(express.json());
app.use(cors());

const MONGO_URL  = process.env.MONGO_URL  || 'mongodb://localhost:27017/orderdb';
const CATALOG_URL = process.env.CATALOG_URL || 'http://catalog-service:4002';

let dbReady = false;

async function connectWithRetry(attempt = 1) {
  const maxAttempts = 5;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 3000 });
    dbReady = true;
    console.log(`✅ Order DB conectada (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ Error DB (intento ${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts) {
      const wait = attempt * 2000;
      setTimeout(() => connectWithRetry(attempt + 1), wait);
    } else {
      console.error('❌ No se pudo conectar a MongoDB tras 5 intentos.');
    }
  }
}
connectWithRetry();

mongoose.connection.on('disconnected', () => {
  dbReady = false;
  console.warn('⚠️  Order DB desconectada, reintentando...');
  connectWithRetry();
});

const orderSchema = new mongoose.Schema({
  userId:    { type: String, required: true, index: true },
  productId: { type: String, required: true },
  product:   { type: Object, default: {} },
  quantity:  { type: Number, required: true, min: 1 },
  total:     { type: Number, required: true, min: 0 },
  status:    { type: String, default: 'pending', enum: ['pending','confirmed','shipped','delivered','cancelled'] },
  createdAt: { type: Date, default: Date.now }
});

const Order = mongoose.model('Order', orderSchema);

function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible.' });
  next();
}

// GET /orders?userId=...
app.get('/orders', requireDb, async (req, res) => {
  try {
    const filter = {};
    if (req.query.userId) filter.userId = req.query.userId;
    const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(100);
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener pedidos', detail: err.message });
  }
});

// POST /orders
app.post('/orders', requireDb, async (req, res) => {
  try {
    const { userId, productId, quantity = 1 } = req.body;
    if (!userId || !productId) return res.status(400).json({ error: 'userId y productId son requeridos' });

    // Fetch product details from catalog
    let productData = {};
    let total = 0;
    try {
      const r = await fetch(`${CATALOG_URL}/products/${productId}`);
      if (r.ok) {
        productData = await r.json();
        total = (productData.price || 0) * quantity;
      }
    } catch (_) {
      // Continue even if catalog is unreachable
    }

    const order = new Order({ userId, productId, product: productData, quantity, total });
    await order.save();
    console.log(`✅ Pedido creado: ${order._id} — usuario ${userId}`);
    res.status(201).json({ message: 'Pedido creado', order });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear pedido', detail: err.message });
  }
});

// GET /orders/:id
app.get('/orders/:id', requireDb, async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: 'ID inválido', detail: err.message });
  }
});

// PATCH /orders/:id/status
app.patch('/orders/:id/status', requireDb, async (req, res) => {
  try {
    const { status } = req.body;
    const order = await Order.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    res.json({ message: 'Estado actualizado', order });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar estado', detail: err.message });
  }
});

app.get('/health', (req, res) => {
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ok' : 'degraded',
    service: 'order-service',
    database: dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
  });
});

app.listen(4003, () => console.log('📦 Order Service corriendo en puerto 4003'));
