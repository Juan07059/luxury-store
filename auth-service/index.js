/**
 * AUTH SERVICE — LuxuryStore SaaS v2.0
 * Multi-tenancy · Roles · bcrypt · Email verification · Rate limiting
 */

const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const jwt      = require('jsonwebtoken');
const bcrypt   = require('bcryptjs');
const crypto   = require('crypto');

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

// ── Variables de entorno ───────────────────────────────────────────────────
const MONGO_URL       = process.env.MONGO_URL       || 'mongodb://mongo:27017/luxurystore';
const JWT_SECRET      = process.env.JWT_SECRET      || 'CHANGE_ME_IN_PRODUCTION';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'REFRESH_CHANGE_ME';
const PORT            = process.env.PORT            || 4001;
const NODE_ENV        = process.env.NODE_ENV        || 'development';

// ── Métricas simples ──────────────────────────────────────────────────────
const metrics = { requests: 0, errors: 0, logins: 0, registrations: 0 };
app.use((req, res, next) => {
  metrics.requests++;
  res.on('finish', () => { if (res.statusCode >= 400) metrics.errors++; });
  next();
});

// ── Rate limiting simple en memoria ──────────────────────────────────────
const rateLimitMap = new Map();
function rateLimit(windowMs = 60000, max = 10) {
  // En desarrollo, desactivar rate limiting para facilitar pruebas y seed
  if (NODE_ENV === 'development') return (req, res, next) => next();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const record = rateLimitMap.get(key) || { count: 0, start: now };
    if (now - record.start > windowMs) { record.count = 0; record.start = now; }
    record.count++;
    rateLimitMap.set(key, record);
    if (record.count > max) {
      return res.status(429).json({ error: 'Demasiadas peticiones. Intente en un minuto.' });
    }
    next();
  };
}

// ── Conexión MongoDB ──────────────────────────────────────────────────────
let dbConnected = false;
async function connectWithRetry(attempt = 1) {
  const maxAttempts = 10;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    dbConnected = true;
    console.log(`✅ Auth conectada a MongoDB (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ MongoDB error (${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts) {
      setTimeout(() => connectWithRetry(attempt + 1), Math.min(attempt * 2000, 15000));
    }
  }
}
connectWithRetry();
mongoose.connection.on('disconnected', () => { dbConnected = false; connectWithRetry(); });

// ════════════════════════════════════════════════════════════════════════════
//  SCHEMAS — MULTI-TENANT
// ════════════════════════════════════════════════════════════════════════════

// Tenant (empresa/cliente del SaaS)
const tenantSchema = new mongoose.Schema({
  name:        { type: String, required: true },
  slug:        { type: String, required: true, unique: true, lowercase: true },
  plan:        { type: String, enum: ['free', 'pro', 'enterprise'], default: 'free' },
  status:      { type: String, enum: ['active', 'suspended', 'cancelled'], default: 'active' },
  settings: {
    logo:       { type: String, default: '' },
    primaryColor: { type: String, default: '#1a1a1a' },
    currency:   { type: String, default: 'USD' },
    maxUsers:   { type: Number, default: 3 },
    maxProducts:{ type: Number, default: 50 },
  },
  billing: {
    stripeCustomerId:     { type: String, default: '' },
    stripeSubscriptionId: { type: String, default: '' },
    currentPeriodEnd:     { type: Date },
    cancelAtPeriodEnd:    { type: Boolean, default: false },
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
const Tenant = mongoose.model('Tenant', tenantSchema);

// Usuario
const userSchema = new mongoose.Schema({
  tenantId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
  name:        { type: String, required: true },
  email:       { type: String, required: true, lowercase: true },
  password:    { type: String, required: true },
  role:        { type: String, enum: ['superadmin', 'tenant_admin', 'manager', 'staff', 'customer'], default: 'customer' },
  status:      { type: String, enum: ['active', 'inactive', 'banned', 'pending_verification'], default: 'pending_verification' },
  emailVerified:    { type: Boolean, default: false },
  verificationToken:{ type: String },
  verificationExpires: { type: Date },
  resetToken:   { type: String },
  resetExpires: { type: Date },
  lastLogin:    { type: Date },
  loginCount:   { type: Number, default: 0 },
  createdAt:    { type: Date, default: Date.now },
  updatedAt:    { type: Date, default: Date.now },
});

userSchema.index({ email: 1, tenantId: 1 }, { unique: true });

const User = mongoose.model('User', userSchema);

// Refresh tokens
const refreshTokenSchema = new mongoose.Schema({
  userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  tenantId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  token:     { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  revoked:   { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});
const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);

// ── Helpers ───────────────────────────────────────────────────────────────
function generateTokens(user, tenant) {
  const payload = {
    userId:   user._id.toString(),
    tenantId: user.tenantId.toString(),
    email:    user.email,
    name:     user.name,
    role:     user.role,
    plan:     tenant?.plan || 'free',
  };
  const accessToken  = jwt.sign(payload, JWT_SECRET, { expiresIn: '15m' });
  const refreshToken = jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: '7d' });
  return { accessToken, refreshToken, payload };
}

function requireDb(req, res, next) {
  if (!dbConnected) return res.status(503).json({ error: 'Base de datos no disponible' });
  next();
}

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS — TENANT REGISTRATION (Onboarding SaaS)
// ════════════════════════════════════════════════════════════════════════════

// POST /auth/tenant/register — crea empresa + admin
app.post('/auth/tenant/register', requireDb, rateLimit(60000, 5), async (req, res) => {
  try {
    const { companyName, adminName, adminEmail, adminPassword, plan = 'free' } = req.body;
    if (!companyName || !adminName || !adminEmail || !adminPassword)
      return res.status(400).json({ error: 'Todos los campos son requeridos' });
    if (adminPassword.length < 8)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });

    const slug = companyName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') + '-' + Date.now().toString(36);

    // Crear tenant
    const tenant = new Tenant({
      name: companyName,
      slug,
      plan,
      settings: {
        maxUsers:    plan === 'free' ? 3 : plan === 'pro' ? 20 : 9999,
        maxProducts: plan === 'free' ? 50 : plan === 'pro' ? 500 : 9999,
      }
    });
    await tenant.save();

    // Crear admin del tenant
    const hashed = await bcrypt.hash(adminPassword, 12);
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const user = new User({
      tenantId: tenant._id,
      name:     adminName,
      email:    adminEmail.toLowerCase(),
      password: hashed,
      role:     'tenant_admin',
      status:   NODE_ENV === 'development' ? 'active' : 'pending_verification',
      emailVerified: NODE_ENV === 'development',
      verificationToken,
      verificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await user.save();

    const { accessToken, refreshToken } = generateTokens(user, tenant);

    // Guardar refresh token
    await new RefreshToken({
      userId:    user._id,
      tenantId:  tenant._id,
      token:     refreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save();

    metrics.registrations++;
    console.log(`✅ Nuevo tenant registrado: ${companyName} (${slug}) — plan: ${plan}`);

    res.status(201).json({
      message:  'Empresa registrada exitosamente',
      tenant:   { id: tenant._id, name: tenant.name, slug: tenant.slug, plan: tenant.plan },
      user:     { id: user._id, name: user.name, email: user.email, role: user.role },
      tokens:   { accessToken, refreshToken },
      verificationToken: NODE_ENV === 'development' ? verificationToken : undefined,
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Email ya registrado en este tenant' });
    console.error('❌ tenant/register error:', err.message);
    res.status(500).json({ error: 'Error al registrar empresa', detail: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
//  RUTAS — USER REGISTER / LOGIN
// ════════════════════════════════════════════════════════════════════════════

// POST /auth/register — usuario dentro de un tenant existente
app.post('/auth/register', requireDb, rateLimit(60000, 10), async (req, res) => {
  try {
    const { name, email, password, tenantId, role = 'customer' } = req.body;
    if (!name || !email || !password || !tenantId)
      return res.status(400).json({ error: 'name, email, password y tenantId son requeridos' });

    const tenant = await Tenant.findById(tenantId);
    if (!tenant || tenant.status !== 'active')
      return res.status(404).json({ error: 'Tenant no encontrado o inactivo' });

    // Verificar límite de usuarios por plan
    const userCount = await User.countDocuments({ tenantId });
    if (userCount >= tenant.settings.maxUsers)
      return res.status(403).json({ error: `Límite de usuarios alcanzado (plan ${tenant.plan}: ${tenant.settings.maxUsers} usuarios)` });

    const hashed = await bcrypt.hash(password, 12);
    const verificationToken = crypto.randomBytes(32).toString('hex');

    const user = new User({
      tenantId,
      name,
      email: email.toLowerCase(),
      password: hashed,
      role: ['customer', 'staff', 'manager'].includes(role) ? role : 'customer',
      status: NODE_ENV === 'development' ? 'active' : 'pending_verification',
      emailVerified: NODE_ENV === 'development',
      verificationToken,
      verificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await user.save();

    const { accessToken, refreshToken } = generateTokens(user, tenant);
    await new RefreshToken({
      userId: user._id, tenantId,
      token: refreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save();

    metrics.registrations++;
    res.status(201).json({
      message: 'Usuario registrado exitosamente',
      user:    { id: user._id, name: user.name, email: user.email, role: user.role },
      tokens:  { accessToken, refreshToken },
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Email ya registrado en este tenant' });
    res.status(500).json({ error: 'Error al registrar usuario', detail: err.message });
  }
});

// POST /auth/login
app.post('/auth/login', requireDb, rateLimit(60000, 20), async (req, res) => {
  try {
    const { email, password, tenantId } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email y password son requeridos' });

    const filter = { email: email.toLowerCase() };
    if (tenantId) filter.tenantId = tenantId;

    const user = await User.findOne(filter);
    if (!user) return res.status(401).json({ error: 'Credenciales incorrectas' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Credenciales incorrectas' });

    if (user.status === 'banned') return res.status(403).json({ error: 'Cuenta suspendida. Contacta soporte.' });
    if (user.status === 'pending_verification') return res.status(403).json({ error: 'Verifica tu email antes de iniciar sesión' });

    const tenant = await Tenant.findById(user.tenantId);
    if (!tenant || tenant.status !== 'active') return res.status(403).json({ error: 'Tenant inactivo o suspendido' });

    const { accessToken, refreshToken } = generateTokens(user, tenant);

    // Revocar refresh tokens viejos del usuario
    await RefreshToken.updateMany({ userId: user._id, revoked: false }, { revoked: true });
    await new RefreshToken({
      userId: user._id, tenantId: user.tenantId,
      token: refreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save();

    // Actualizar stats
    await User.findByIdAndUpdate(user._id, {
      lastLogin: new Date(),
      updatedAt: new Date(),
      $inc: { loginCount: 1 },
    });

    metrics.logins++;
    console.log(`✅ Login: ${email} [tenant: ${tenant.slug}]`);

    res.json({
      message: 'Login exitoso',
      // Campos SaaS v2
      user:    { id: user._id, name: user.name, email: user.email, role: user.role },
      tenant:  { id: tenant._id, name: tenant.name, slug: tenant.slug, plan: tenant.plan },
      tokens:  { accessToken, refreshToken },
      // Campos legacy (compatibilidad con frontend v1)
      userId:  user._id.toString(),
      name:    user.name,
      email:   user.email,
      token:   accessToken,
    });
  } catch (err) {
    console.error('❌ Login error:', err.message);
    res.status(500).json({ error: 'Error al iniciar sesión', detail: err.message });
  }
});

// POST /auth/refresh
app.post('/auth/refresh', requireDb, async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ error: 'refreshToken requerido' });

    const stored = await RefreshToken.findOne({ token: refreshToken, revoked: false });
    if (!stored || stored.expiresAt < new Date()) return res.status(401).json({ error: 'Refresh token inválido o expirado' });

    jwt.verify(refreshToken, JWT_REFRESH_SECRET);
    const user   = await User.findById(stored.userId);
    const tenant = await Tenant.findById(stored.tenantId);
    if (!user || !tenant) return res.status(404).json({ error: 'Usuario o tenant no encontrado' });

    const { accessToken, refreshToken: newRefresh } = generateTokens(user, tenant);

    stored.revoked = true;
    await stored.save();
    await new RefreshToken({
      userId: user._id, tenantId: tenant._id,
      token: newRefresh,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save();

    res.json({ tokens: { accessToken, refreshToken: newRefresh } });
  } catch (err) {
    res.status(401).json({ error: 'Token inválido', detail: err.message });
  }
});

// GET /auth/verify
app.get('/auth/verify', (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ valid: true, user: decoded });
  } catch (err) {
    res.status(401).json({ valid: false, error: 'Token inválido o expirado' });
  }
});

// GET /auth/verify-email/:token
app.get('/auth/verify-email/:token', requireDb, async (req, res) => {
  try {
    const user = await User.findOne({
      verificationToken: req.params.token,
      verificationExpires: { $gt: new Date() },
    });
    if (!user) return res.status(400).json({ error: 'Token inválido o expirado' });
    user.emailVerified    = true;
    user.status           = 'active';
    user.verificationToken   = undefined;
    user.verificationExpires = undefined;
    await user.save();
    res.json({ message: 'Email verificado exitosamente' });
  } catch (err) {
    res.status(500).json({ error: 'Error al verificar email' });
  }
});

// POST /auth/forgot-password
app.post('/auth/forgot-password', requireDb, rateLimit(60000, 3), async (req, res) => {
  try {
    const { email, tenantId } = req.body;
    const filter = { email: email?.toLowerCase() };
    if (tenantId) filter.tenantId = tenantId;
    const user = await User.findOne(filter);
    // Siempre responder ok por seguridad
    if (user) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      user.resetToken   = resetToken;
      user.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();
      // En producción aquí enviarías el email
      console.log(`🔑 Reset token para ${email}: ${resetToken}`);
    }
    res.json({ message: 'Si el email existe, recibirás instrucciones para restablecer tu contraseña' });
  } catch (err) {
    res.status(500).json({ error: 'Error al procesar solicitud' });
  }
});

// POST /auth/reset-password
app.post('/auth/reset-password', requireDb, async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ error: 'Token y nueva contraseña requeridos' });
    if (newPassword.length < 8) return res.status(400).json({ error: 'La contraseña debe tener mínimo 8 caracteres' });

    const user = await User.findOne({ resetToken: token, resetExpires: { $gt: new Date() } });
    if (!user) return res.status(400).json({ error: 'Token inválido o expirado' });

    user.password     = await bcrypt.hash(newPassword, 12);
    user.resetToken   = undefined;
    user.resetExpires = undefined;
    await user.save();

    // Revocar todos los refresh tokens
    await RefreshToken.updateMany({ userId: user._id }, { revoked: true });

    res.json({ message: 'Contraseña restablecida exitosamente' });
  } catch (err) {
    res.status(500).json({ error: 'Error al restablecer contraseña' });
  }
});

// GET /auth/me — perfil propio
app.get('/auth/me', requireDb, async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await User.findById(decoded.userId).select('-password -verificationToken -resetToken');
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
    const tenant = await Tenant.findById(user.tenantId);
    res.json({ user, tenant });
  } catch (err) {
    res.status(401).json({ error: 'Token inválido' });
  }
});

// GET /auth/users — listar usuarios del tenant (requiere tenant_admin+)
app.get('/auth/users', requireDb, async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!['superadmin', 'tenant_admin', 'manager'].includes(decoded.role))
      return res.status(403).json({ error: 'Sin permisos suficientes' });

    const users = await User.find({ tenantId: decoded.tenantId })
      .select('-password -verificationToken -resetToken')
      .sort({ createdAt: -1 });
    res.json({ users, total: users.length });
  } catch (err) {
    res.status(401).json({ error: 'Token inválido' });
  }
});

// GET /auth/tenants — solo superadmin
app.get('/auth/tenants', requireDb, async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'Token requerido' });
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'superadmin') return res.status(403).json({ error: 'Solo superadmin' });

    const tenants = await Tenant.find().sort({ createdAt: -1 });
    res.json({ tenants, total: tenants.length });
  } catch (err) {
    res.status(401).json({ error: 'Token inválido' });
  }
});

// PATCH /auth/tenant/:id/status — superadmin bloquea tenant
app.patch('/auth/tenant/:id/status', requireDb, async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'superadmin') return res.status(403).json({ error: 'Solo superadmin' });

    const tenant = await Tenant.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });
    res.json({ message: 'Estado actualizado', tenant });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar tenant' });
  }
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  let userCount = 0, tenantCount = 0;
  try {
    userCount   = await User.countDocuments({});
    tenantCount = await Tenant.countDocuments({});
  } catch (_) {}
  const mem = process.memoryUsage();
  res.status(dbConnected ? 200 : 503).json({
    status:          dbConnected ? 'ok' : 'degraded',
    service:         'auth-service',
    version:         '2.0.0',
    database:        dbConnected ? 'connected' : 'disconnected',
    uptime_seconds:  Math.floor(process.uptime()),
    memory_mb:       Math.round(mem.rss / 1024 / 1024),
    metrics:         { ...metrics, users: userCount, tenants: tenantCount },
  });
});

// ── Metrics (para Prometheus) ──────────────────────────────────────────────
app.get('/metrics', (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send(`
# HELP auth_requests_total Total requests
# TYPE auth_requests_total counter
auth_requests_total ${metrics.requests}

# HELP auth_errors_total Total errors
# TYPE auth_errors_total counter
auth_errors_total ${metrics.errors}

# HELP auth_logins_total Total logins
# TYPE auth_logins_total counter
auth_logins_total ${metrics.logins}

# HELP auth_registrations_total Total registrations
# TYPE auth_registrations_total counter
auth_registrations_total ${metrics.registrations}

# HELP auth_uptime_seconds Service uptime
# TYPE auth_uptime_seconds gauge
auth_uptime_seconds ${Math.floor(process.uptime())}
  `.trim());
});

// POST /auth/register-simple — registro sin tenantId (compatible con frontend v1)
// Crea un tenant personal automáticamente para el usuario
app.post('/auth/register-simple', requireDb, rateLimit(60000, 10), async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ error: 'name, email y password son requeridos' });
    if (password.length < 6)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });

    // Buscar si ya existe un tenant "público" (default) o crear uno
    let tenant = await Tenant.findOne({ slug: 'luxury-boutique' });
    if (!tenant) {
      // Si no hay tenant principal, usar el primero activo que exista
      tenant = await Tenant.findOne({ status: 'active' });
    }
    if (!tenant) {
      return res.status(503).json({ error: 'Sistema no inicializado. Ejecuta node seed.js primero.' });
    }

    // Verificar que el email no exista ya en ese tenant
    const exists = await User.findOne({ email: email.toLowerCase(), tenantId: tenant._id });
    if (exists) return res.status(409).json({ error: 'El email ya está registrado' });

    const hashed = await bcrypt.hash(password, 12);
    const user = new User({
      tenantId: tenant._id,
      name,
      email: email.toLowerCase(),
      password: hashed,
      role:   'customer',
      status: 'active',
      emailVerified: true,
    });
    await user.save();

    const { accessToken, refreshToken } = generateTokens(user, tenant);
    await new RefreshToken({
      userId: user._id, tenantId: tenant._id,
      token: refreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }).save();

    metrics.registrations++;
    console.log(`✅ Registro simple: ${email} en tenant ${tenant.slug}`);

    res.status(201).json({
      message: 'Usuario registrado exitosamente',
      // SaaS v2
      user:   { id: user._id, name: user.name, email: user.email, role: user.role },
      tenant: { id: tenant._id, name: tenant.name, slug: tenant.slug },
      tokens: { accessToken, refreshToken },
      // Legacy v1
      userId: user._id.toString(),
      name:   user.name,
      email:  user.email,
      token:  accessToken,
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'El email ya está registrado' });
    res.status(500).json({ error: 'Error al registrar usuario', detail: err.message });
  }
});

app.listen(PORT, () => console.log(`🚀 Auth Service v2.0 corriendo en puerto ${PORT}`));
