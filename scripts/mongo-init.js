// scripts/mongo-init.js
// Se ejecuta al crear el contenedor por primera vez
// Crea índices y datos base en la DB compartida luxurystore

db = db.getSiblingDB('luxurystore');

// Índices para tenants
db.tenants.createIndex({ slug: 1 }, { unique: true });
db.tenants.createIndex({ status: 1 });
db.tenants.createIndex({ plan: 1 });

// Índices para usuarios
db.users.createIndex({ email: 1, tenantId: 1 }, { unique: true });
db.users.createIndex({ tenantId: 1 });
db.users.createIndex({ role: 1 });

// Índices para productos
db.products.createIndex({ tenantId: 1, category: 1 });
db.products.createIndex({ tenantId: 1, available: 1 });
db.products.createIndex({ tenantId: 1, price: 1 });

// Índices para órdenes
db.orders.createIndex({ tenantId: 1, userId: 1 });
db.orders.createIndex({ tenantId: 1, status: 1 });
db.orders.createIndex({ orderNumber: 1 }, { unique: true, sparse: true });
db.orders.createIndex({ createdAt: -1 });

// Índices para refresh tokens
db.refreshtokens.createIndex({ token: 1 }, { unique: true });
db.refreshtokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
db.refreshtokens.createIndex({ userId: 1 });

// Índices para audit log
db.auditlogs.createIndex({ createdAt: -1 });
db.auditlogs.createIndex({ tenantId: 1 });
db.auditlogs.createIndex({ action: 1 });

print('✅ MongoDB luxurystore inicializada con índices SaaS');
