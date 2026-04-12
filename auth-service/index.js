const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json());
app.use(cors());

const MONGO_URL  = process.env.MONGO_URL  || 'mongodb://localhost:27017/authdb';
const JWT_SECRET = process.env.JWT_SECRET || 'luxurystore_secret_key_2024';

// ── Conexión MongoDB con reintentos ────────────────────────────────────────
// OPTIMIZACIÓN: en lugar de conectar una sola vez y fallar si Mongo no está
// listo, reintentamos hasta 5 veces con espera incremental.
let dbConnected = false;

async function connectWithRetry(attempt = 1) {
  const maxAttempts = 5;
  try {
    await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 3000 });
    dbConnected = true;
    console.log(`✅ Auth DB conectada (intento ${attempt})`);
  } catch (err) {
    console.error(`❌ Error DB (intento ${attempt}/${maxAttempts}): ${err.message}`);
    if (attempt < maxAttempts) {
      const wait = attempt * 2000;
      console.log(`   Reintentando en ${wait / 1000}s...`);
      setTimeout(() => connectWithRetry(attempt + 1), wait);
    } else {
      console.error('❌ No se pudo conectar a MongoDB tras 5 intentos. El servicio continuará pero las operaciones fallarán.');
    }
  }
}

connectWithRetry();

// Escuchar desconexiones en tiempo real
mongoose.connection.on('disconnected', () => {
  dbConnected = false;
  console.warn('⚠️  Auth DB desconectada — reintentando...');
  connectWithRetry();
});

// Hash simple — suficiente para demo académica
function hashPassword(plain) {
  let hash = 0;
  const str = plain + 'luxury_salt_2024';
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return 'hs_' + Math.abs(hash).toString(16) + '_' + Buffer.from(plain).toString('base64');
}

function verifyPassword(plain, hashed) {
  return hashPassword(plain) === hashed;
}

const userSchema = new mongoose.Schema({
  name:      { type: String, required: true },
  email:     { type: String, required: true, unique: true, lowercase: true },
  password:  { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);

// POST /auth/register
app.post('/auth/register', async (req, res) => {
  if (!dbConnected)
    return res.status(503).json({ error: 'Base de datos no disponible. Intente en unos segundos.' });
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ error: 'name, email y password son requeridos' });

    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists)
      return res.status(409).json({ error: 'El email ya está registrado' });

    const hashed = hashPassword(password);
    const user = new User({ name, email: email.toLowerCase(), password: hashed });
    await user.save();

    const token = jwt.sign(
      { userId: user._id.toString(), email: user.email, name: user.name },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    console.log(`✅ Usuario registrado: ${email}`);
    res.status(201).json({
      message: 'Usuario registrado exitosamente',
      token,
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      user: { _id: user._id, name: user.name, email: user.email }
    });
  } catch (err) {
    console.error('❌ Register error:', err.message);
    res.status(500).json({ error: 'Error al registrar usuario', detail: err.message });
  }
});

// POST /auth/login
app.post('/auth/login', async (req, res) => {
  if (!dbConnected)
    return res.status(503).json({ error: 'Base de datos no disponible. Intente en unos segundos.' });
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ error: 'email y password son requeridos' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user)
      return res.status(401).json({ error: 'Credenciales incorrectas' });

    if (!verifyPassword(password, user.password))
      return res.status(401).json({ error: 'Credenciales incorrectas' });

    const token = jwt.sign(
      { userId: user._id.toString(), email: user.email, name: user.name },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    console.log(`✅ Login exitoso: ${email}`);
    res.json({
      message: 'Login exitoso',
      token,
      userId: user._id.toString(),
      name: user.name,
      email: user.email
    });
  } catch (err) {
    console.error('❌ Login error:', err.message);
    res.status(500).json({ error: 'Error al iniciar sesión', detail: err.message });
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

// GET /health — incluye estado de la DB
app.get('/health', (req, res) => {
  const status = dbConnected ? 'ok' : 'degraded';
  res.status(dbConnected ? 200 : 503).json({
    status,
    service: 'auth-service',
    database: dbConnected ? 'connected' : 'disconnected',
    uptime_seconds: Math.floor(process.uptime()),
  });
});

app.listen(4001, () => console.log('🚀 Auth Service corriendo en puerto 4001'));
