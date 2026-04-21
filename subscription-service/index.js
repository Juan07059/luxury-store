/**
 * SUBSCRIPTION SERVICE — LuxuryStore SaaS v2.0
 * Gestión de planes · Stripe webhook · Upgrade/Downgrade
 */

const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const jwt      = require('jsonwebtoken');

const app = express();
app.use(cors());

// Raw body para webhooks de Stripe
app.use('/subscriptions/webhook', express.raw({ type: 'application/json' }));
app.use(express.json());

const MONGO_URL  = process.env.MONGO_URL  || 'mongodb://mongo:27017/luxurystore';
const JWT_SECRET = process.env.JWT_SECRET || 'CHANGE_ME_IN_PRODUCTION';
const STRIPE_SECRET = process.env.STRIPE_SECRET || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const PORT       = process.env.PORT       || 4004;

// ── Planes disponibles ────────────────────────────────────────────────────
const PLANS = {
  free: {
    name:        'Free',
    price:       0,
    currency:    'usd',
    interval:    'month',
    maxUsers:    3,
    maxProducts: 50,
    maxOrders:   100,
    features:    ['Catálogo básico', 'Soporte por email', '1 administrador'],
    stripePriceId: '', // no aplica
  },
  pro: {
    name:        'Pro',
    price:       4900, // centavos = $49.00
    currency:    'usd',
    interval:    'month',
    maxUsers:    20,
    maxProducts: 500,
    maxOrders:   9999,
    features:    ['Catálogo ilimitado', 'Soporte prioritario', '20 usuarios', 'Analytics avanzados', 'Personalización'],
    stripePriceId: process.env.STRIPE_PRICE_PRO || 'price_pro_placeholder',
  },
  enterprise: {
    name:        'Enterprise',
    price:       14900, // $149.00
    currency:    'usd',
    interval:    'month',
    maxUsers:    999,
    maxProducts: 999999,
    maxOrders:   999999,
    features:    ['Todo en Pro', 'SLA 99.9%', 'Usuarios ilimitados', 'API dedicada', 'Soporte 24/7', 'Onboarding personalizado'],
    stripePriceId: process.env.STRIPE_PRICE_ENTERPRISE || 'price_enterprise_placeholder',
  },
};

// ── MongoDB ───────────────────────────────────────────────────────────────
let dbReady = false;
async function connectWithRetry(attempt = 1) {
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    dbReady = true;
    console.log(`✅ Subscription conectado a MongoDB (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ MongoDB error (${attempt}): ${err.message}`);
    if (attempt < 10) setTimeout(() => connectWithRetry(attempt + 1), Math.min(attempt * 2000, 15000));
  }
}
connectWithRetry();
mongoose.connection.on('disconnected', () => { dbReady = false; connectWithRetry(); });

// Reutilizamos el modelo Tenant (misma DB)
const tenantSchema = new mongoose.Schema({
  name:  String, slug: String,
  plan:  { type: String, default: 'free' },
  status:{ type: String, default: 'active' },
  settings: {
    maxUsers: Number, maxProducts: Number,
    logo: String, primaryColor: String, currency: String,
  },
  billing: {
    stripeCustomerId:     String,
    stripeSubscriptionId: String,
    currentPeriodEnd:     Date,
    cancelAtPeriodEnd:    Boolean,
  },
  createdAt: Date, updatedAt: { type: Date, default: Date.now },
}, { strict: false });
// Usar modelo existente si ya fue compilado (evita error en hot-reload)
const Tenant = mongoose.models.Tenant || mongoose.model('Tenant', tenantSchema);

// ── Auth middleware ────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Token inválido' }); }
}

function requireDb(req, res, next) {
  if (!dbReady) return res.status(503).json({ error: 'Base de datos no disponible' });
  next();
}

// ── RUTAS ──────────────────────────────────────────────────────────────────

// GET /subscriptions/plans — ver planes disponibles (público)
app.get('/subscriptions/plans', (req, res) => {
  res.json({
    plans: Object.entries(PLANS).map(([key, p]) => ({
      id:          key,
      name:        p.name,
      price:       p.price / 100,
      currency:    p.currency,
      interval:    p.interval,
      maxUsers:    p.maxUsers,
      maxProducts: p.maxProducts,
      features:    p.features,
    }))
  });
});

// GET /subscriptions/current — plan actual del tenant
app.get('/subscriptions/current', requireDb, requireAuth, async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.user.tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    const plan = PLANS[tenant.plan] || PLANS.free;
    res.json({
      tenantId: tenant._id,
      tenantName: tenant.name,
      plan:     tenant.plan,
      planDetails: {
        name:        plan.name,
        price:       plan.price / 100,
        maxUsers:    plan.maxUsers,
        maxProducts: plan.maxProducts,
        features:    plan.features,
      },
      billing: tenant.billing,
      status:  tenant.status,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener suscripción', detail: err.message });
  }
});

// POST /subscriptions/upgrade — cambiar plan (simulado sin Stripe si no hay clave)
app.post('/subscriptions/upgrade', requireDb, requireAuth, async (req, res) => {
  try {
    if (!['superadmin','tenant_admin'].includes(req.user.role))
      return res.status(403).json({ error: 'Solo administradores pueden cambiar el plan' });

    const { plan } = req.body;
    if (!PLANS[plan]) return res.status(400).json({ error: 'Plan inválido. Opciones: free, pro, enterprise' });

    const tenant = await Tenant.findById(req.user.tenantId);
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    const planDetails = PLANS[plan];
    tenant.plan = plan;
    tenant.settings.maxUsers    = planDetails.maxUsers;
    tenant.settings.maxProducts = planDetails.maxProducts;
    tenant.updatedAt = new Date();

    if (plan !== 'free') {
      tenant.billing.currentPeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    }

    await tenant.save();

    console.log(`✅ Tenant ${tenant.slug} → plan ${plan}`);
    res.json({
      message: `Plan actualizado a ${planDetails.name}`,
      plan,
      planDetails: {
        name:        planDetails.name,
        price:       planDetails.price / 100,
        maxUsers:    planDetails.maxUsers,
        maxProducts: planDetails.maxProducts,
        features:    planDetails.features,
      },
      billing: tenant.billing,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al cambiar plan', detail: err.message });
  }
});

// POST /subscriptions/cancel — cancelar al final del periodo
app.post('/subscriptions/cancel', requireDb, requireAuth, async (req, res) => {
  try {
    if (!['superadmin','tenant_admin'].includes(req.user.role))
      return res.status(403).json({ error: 'Solo administradores pueden cancelar' });

    const tenant = await Tenant.findByIdAndUpdate(
      req.user.tenantId,
      { 'billing.cancelAtPeriodEnd': true, updatedAt: new Date() },
      { new: true }
    );
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    res.json({
      message: 'Suscripción marcada para cancelar al final del período',
      cancelAt: tenant.billing.currentPeriodEnd,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al cancelar suscripción' });
  }
});

// POST /subscriptions/webhook — Stripe webhook (placeholder)
app.post('/subscriptions/webhook', (req, res) => {
  try {
    // Aquí irá la verificación real con stripe.webhooks.constructEvent()
    const event = JSON.parse(req.body.toString());
    console.log(`📩 Webhook Stripe: ${event.type}`);

    switch (event.type) {
      case 'invoice.payment_succeeded':
        console.log('✅ Pago exitoso', event.data.object.id);
        break;
      case 'invoice.payment_failed':
        console.log('❌ Pago fallido', event.data.object.id);
        break;
      case 'customer.subscription.deleted':
        console.log('🔴 Suscripción cancelada', event.data.object.id);
        break;
    }

    res.json({ received: true });
  } catch (err) {
    res.status(400).json({ error: 'Webhook error', detail: err.message });
  }
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.status(dbReady ? 200 : 503).json({
    status:         dbReady ? 'ok' : 'degraded',
    service:        'subscription-service',
    version:        '2.0.0',
    database:       dbReady ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
    plans:          Object.keys(PLANS),
  });
});

app.listen(PORT, () => console.log(`💳 Subscription Service v2.0 corriendo en puerto ${PORT}`));
