/**
 * seed.js — LUXURY STORE SAAS v2.0
 * Crea: superadmin + 2 tenants de demo + 50 productos por tenant
 * Uso: node seed.js
 * Requisito: docker compose up --build debe estar corriendo
 */

const BASE_URL = 'http://localhost:3000';
const API_KEY  = 'luxury-api-key-2024';
const TIMEOUT  = 10000;

async function ft(url, opts = {}) {
  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    clearTimeout(timer);
    return r;
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error(`Timeout — ¿Docker está corriendo? (${url})`);
    throw e;
  }
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitGateway(max = 25, delay = 3000) {
  console.log(`\n⏳ Esperando gateway en ${BASE_URL} ...`);
  for (let i = 1; i <= max; i++) {
    try {
      const r = await ft(`${BASE_URL}/health`);
      if (r.status < 500) { console.log('✅ Gateway listo.\n'); return; }
    } catch (_) {}
    process.stdout.write(`   Intento ${i}/${max}... `);
    await sleep(delay);
  }
  throw new Error('❌ Gateway no responde. Ejecuta: docker compose up --build');
}

// ── Productos de demo ──────────────────────────────────────────────────────
const PRODUCTS = [
  { name:'Bolso Birkin 35',    brand:'Hermès',       price:12500, category:'accesorios', stock:3,  description:'Bolso icónico en cuero togo negro con herrajes dorados' },
  { name:'Bolso Kelly 28',     brand:'Hermès',       price:9800,  category:'accesorios', stock:2,  description:'Bolso semirígido en cuero epsom rouge casaque' },
  { name:'Monedero Zippy',     brand:'Louis Vuitton',price:780,   category:'accesorios', stock:15, description:'Monedero en lona Monogram' },
  { name:'Bolso Neverfull MM', brand:'Louis Vuitton',price:1950,  category:'accesorios', stock:8,  description:'Tote reversible en Damier Ebène' },
  { name:'Clutch Minaudière',  brand:'Chanel',       price:3200,  category:'accesorios', stock:4,  description:'Minaudière en metal dorado con cadena' },
  { name:'Cinturón GG 35mm',   brand:'Gucci',        price:490,   category:'accesorios', stock:20, description:'Cinturón en cuero liso con hebilla GG dorada' },
  { name:'Gafas Aviator',      brand:'Ray-Ban',      price:185,   category:'accesorios', stock:30, description:'Montura dorada con cristales verdes G-15' },
  { name:'Bufanda Cachemira',  brand:'Loro Piana',   price:620,   category:'accesorios', stock:12, description:'Bufanda en cachemira baby 100% color marfil' },
  { name:'Pañuelo Carré 90',   brand:'Hermès',       price:440,   category:'accesorios', stock:18, description:'Pañuelo de seda estampado Jungle Love' },
  { name:'Cartera Slender',    brand:'Dior',         price:690,   category:'accesorios', stock:10, description:'Cartera en cuero granulado con relieve cannage' },
  { name:'Traje Slim Clásico', brand:'Tom Ford',     price:4800,  category:'ropa', stock:5,  description:'Traje de lana y mohair en navy, corte slim fit' },
  { name:'Blazer Oversize',    brand:'Bottega Veneta',price:2900, category:'ropa', stock:7,  description:'Blazer en lana virgen color camel' },
  { name:'Camisa Oxford',      brand:'Brunello Cucinelli',price:680,category:'ropa',stock:14,description:'Camisa en algodón pima egipcio blanco' },
  { name:'Vestido Midi Plisado',brand:'Valentino',   price:3400,  category:'ropa', stock:6,  description:'Vestido en seda plisada color nude' },
  { name:'Pantalón Palazzo',   brand:'Max Mara',     price:890,   category:'ropa', stock:9,  description:'Pantalón de pernera ancha en crepé de lana' },
  { name:'Abrigo Teddy',       brand:'Stella McCartney',price:1650,category:'ropa',stock:4,  description:'Abrigo efecto pelo en mezcla de lana sintética' },
  { name:'Camiseta Pima',      brand:'Zegna',        price:310,   category:'ropa', stock:25, description:'Camiseta en algodón pima de cuello redondo' },
  { name:'Jersey Cachemira V', brand:'Loro Piana',   price:1200,  category:'ropa', stock:8,  description:'Jersey en cachemira 2 ply color burdeos' },
  { name:'Chaqueta Moto',      brand:'Balenciaga',   price:3800,  category:'ropa', stock:3,  description:'Chaqueta en piel de cordero negro' },
  { name:'Shorts Bermuda',     brand:'Brunello Cucinelli',price:540,category:'ropa',stock:11,description:'Shorts de algodón pesado' },
  { name:'Oxford Brogues',     brand:'Edward Green', price:1100,  category:'calzado', stock:6,  description:'Zapato oxford brogue en piel de becerro marrón' },
  { name:'Mocasín Horsebit',   brand:'Gucci',        price:820,   category:'calzado', stock:10, description:'Mocasín en cuero negro con horsebit dorado' },
  { name:'Botín Chelsea',      brand:'Saint Laurent', price:950,  category:'calzado', stock:8,  description:'Botín en cuero liso negro' },
  { name:'Sandalia Stiletto',  brand:'Manolo Blahnik',price:740,  category:'calzado', stock:7,  description:'Sandalia de tiras con tacón 100mm' },
  { name:'Sneaker Chunky',     brand:'Balenciaga',   price:690,   category:'calzado', stock:15, description:'Zapatilla chunky en nylon y cuero blanco-negro' },
  { name:'Bota Cowboy',        brand:'Celine',       price:1450,  category:'calzado', stock:5,  description:'Bota western en cuero de becerro color cognac' },
  { name:'Espadrille Flatform',brand:'Castañer',     price:220,   category:'calzado', stock:20, description:'Espadrille con plataforma de yute' },
  { name:'Derby Patinado',     brand:'Berluti',      price:1680,  category:'calzado', stock:4,  description:'Derby de cuero patinado a mano' },
  { name:'Mule Satin GG',      brand:'Gucci',        price:580,   category:'calzado', stock:9,  description:'Mule en raso color blanco con logo GG' },
  { name:'Bota Alta Cuero',    brand:'The Row',      price:2100,  category:'calzado', stock:4,  description:'Bota de caña alta en cuero liso color tan' },
  { name:'Collar Perlas Akoya',brand:'Mikimoto',     price:4200,  category:'joyeria', stock:3, description:'Collar de perlas Akoya 7mm' },
  { name:'Pulsera Love',       brand:'Cartier',      price:6800,  category:'joyeria', stock:2, description:'Pulsera Love en oro amarillo 18k' },
  { name:'Anillo Solitario 1ct',brand:'Tiffany & Co.',price:11500,category:'joyeria', stock:2, description:'Anillo solitario en platino con diamante 1ct' },
  { name:'Pendientes Creole',  brand:'Boucheron',    price:3100,  category:'joyeria', stock:5, description:'Aros en oro amarillo 18k de 40mm' },
  { name:'Collar Tennis',      brand:'Bulgari',      price:18000, category:'joyeria', stock:1, description:'Collar tennis en oro blanco 18k' },
  { name:'Brazalete Manchette',brand:'Van Cleef & Arpels',price:22000,category:'joyeria',stock:1,description:'Brazalete en oro amarillo 18k' },
  { name:'Anillo Chevalière',  brand:'Hermès',       price:890,   category:'joyeria', stock:8, description:'Anillo Chevalière en plata 925' },
  { name:'Pendientes Perla Barroca',brand:'Yvel',    price:2800,  category:'joyeria', stock:4, description:'Pendientes de perla barroca tahitiana' },
  { name:'Reloj Submariner',   brand:'Rolex',        price:14000, category:'joyeria', stock:2, description:'Submariner Date Oystersteel con esfera negra' },
  { name:'Cadena Brick 5mm',   brand:'Pomellato',    price:3600,  category:'joyeria', stock:5, description:'Cadena en oro rosa 18k estilo brick link' },
  { name:'Chanel N°5 EDP',     brand:'Chanel',       price:185,   category:'perfumes', stock:30, description:'Eau de Parfum floral aldehídico' },
  { name:'Sauvage EDP',        brand:'Dior',         price:160,   category:'perfumes', stock:25, description:'EDP amaderado especiado' },
  { name:'Oud Wood 50ml',      brand:'Tom Ford',     price:290,   category:'perfumes', stock:15, description:'EDP con oud, sándalo y vetiver' },
  { name:'Acqua di Giò EDP',   brand:'Giorgio Armani',price:130,  category:'perfumes', stock:20, description:'EDP marino fresco' },
  { name:'Baccarat Rouge 540', brand:'MFK',          price:480,   category:'perfumes', stock:8,  description:'EDP amberwood' },
  { name:'Black Orchid EDP',   brand:'Tom Ford',     price:270,   category:'perfumes', stock:12, description:'EDP oriental oscuro' },
  { name:'Miss Dior EDP',      brand:'Dior',         price:175,   category:'perfumes', stock:18, description:'EDP floral romántico' },
  { name:'Aventus EDP',        brand:'Creed',        price:520,   category:'perfumes', stock:7,  description:'EDP con piña, abedul y musgo de roble' },
  { name:'Flowerbomb EDP',     brand:'Viktor & Rolf', price:145,  category:'perfumes', stock:22, description:'EDP floral-goloso' },
  { name:'Shalimar EDP',       brand:'Guerlain',     price:155,   category:'perfumes', stock:16, description:'EDP oriental clásico' },
];

// ── MAIN ───────────────────────────────────────────────────────────────────
(async () => {
  console.log('\n' + '='.repeat(65));
  console.log('  LUXURY STORE SAAS — Seed v2.0 (Multi-tenant)');
  console.log('='.repeat(65));

  try { await waitGateway(); }
  catch (e) { console.error(e.message); process.exit(1); }

  // Esperar que el admin-service también esté listo
  console.log('⏳ Verificando admin-service...');
  for (let i = 0; i < 15; i++) {
    try {
      const r = await ft('http://localhost:4005/health');
      if (r.ok) { console.log('✅ Admin-service listo.\n'); break; }
    } catch (_) {}
    if (i < 14) { process.stdout.write(`   Intento ${i+1}/15... `); await sleep(2000); }
    else { console.log('\n⚠️  Admin-service tardó mucho, continuando de todas formas...'); }
  }

  const H = { 'Content-Type': 'application/json', 'x-api-key': API_KEY };

  // ── PASO 1: Crear superadmin ──────────────────────────────────────────
  console.log('[1/5] Creando superadmin del sistema...');
  try {
    const r = await ft(`http://localhost:4005/admin/create-superadmin`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ name: 'Super Admin', email: 'superadmin@luxurystore.com', password: 'SuperAdmin2026!' })
    });
    const d = await r.json();
    if (r.status === 201)    console.log('   ✅ Superadmin: superadmin@luxurystore.com / SuperAdmin2026!');
    else if (r.status === 409) console.log('   ℹ️  Superadmin ya existe (OK)');
    else console.warn('   ⚠️ ', r.status, d);
  } catch (e) { console.error('   ❌', e.message); }

  // Pequeña pausa para evitar rate limiting
  await sleep(1500);

  // ── PASO 2: Crear Tenant 1 — Luxury Boutique ──────────────────────────
  console.log('\n[2/5] Registrando Tenant 1: Luxury Boutique (plan: pro)...');
  let tenant1Token = null, tenant1Id = null;
  try {
    const r = await ft(`${BASE_URL}/api/auth/tenant/register`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        companyName:   'Luxury Boutique',
        adminName:     'Admin Luxury',
        adminEmail:    'admin@luxuryboutique.com',
        adminPassword: 'Admin2026!',
        plan:          'pro',
      })
    });
    const d = await r.json();
    if (r.status === 201) {
      tenant1Token = d.tokens.accessToken;
      tenant1Id    = d.tenant.id;
      console.log(`   ✅ Tenant 1: ${d.tenant.slug} | Admin: admin@luxuryboutique.com / Admin2026!`);
    } else if (r.status === 409) {
      console.log('   ℹ️  Tenant 1 ya existe, haciendo login...');
      try {
        const lr = await ft(`${BASE_URL}/api/auth/login`, {
          method: 'POST', headers: H,
          body: JSON.stringify({ email: 'admin@luxuryboutique.com', password: 'Admin2026!' })
        });
        const ld = await lr.json();
        if (lr.ok) { tenant1Token = ld.tokens.accessToken; console.log('   ✅ Login exitoso'); }
      } catch(e) { console.error('   ❌ Login fallido:', e.message); }
    } else {
      console.warn('   ⚠️ ', r.status, JSON.stringify(d).slice(0, 100));
    }
  } catch (e) { console.error('   ❌', e.message); }

  await sleep(1500);

  // ── PASO 3: Crear Tenant 2 — Fashion House ────────────────────────────
  console.log('\n[3/5] Registrando Tenant 2: Fashion House (plan: free)...');
  let tenant2Token = null, tenant2Id = null;
  try {
    const r = await ft(`${BASE_URL}/api/auth/tenant/register`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        companyName:   'Fashion House',
        adminName:     'Admin Fashion',
        adminEmail:    'admin@fashionhouse.com',
        adminPassword: 'Fashion2026!',
        plan:          'free',
      })
    });
    const d = await r.json();
    if (r.status === 201) {
      tenant2Token = d.tokens.accessToken;
      tenant2Id    = d.tenant.id;
      console.log(`   ✅ Tenant 2: ${d.tenant.slug} | Admin: admin@fashionhouse.com / Fashion2026!`);
    } else if (r.status === 409) {
      console.log('   ℹ️  Tenant 2 ya existe, haciendo login...');
      try {
        const lr = await ft(`${BASE_URL}/api/auth/login`, {
          method: 'POST', headers: H,
          body: JSON.stringify({ email: 'admin@fashionhouse.com', password: 'Fashion2026!' })
        });
        const ld = await lr.json();
        if (lr.ok) { tenant2Token = ld.tokens.accessToken; console.log('   ✅ Login exitoso'); }
      } catch(e) { console.error('   ❌ Login fallido:', e.message); }
    } else {
      console.warn('   ⚠️ ', r.status, JSON.stringify(d).slice(0, 100));
    }
  } catch (e) { console.error('   ❌', e.message); }

  // ── PASO 4: Cargar productos en Tenant 1 ──────────────────────────────
  if (tenant1Token) {
    console.log('\n[4/5] Cargando 50 productos en Luxury Boutique...');
    let ok = 0, fail = 0;
    for (const p of PRODUCTS) {
      try {
        const r = await ft(`${BASE_URL}/api/products`, {
          method: 'POST',
          headers: { ...H, Authorization: `Bearer ${tenant1Token}` },
          body: JSON.stringify(p),
        });
        if (r.status === 201) { process.stdout.write('.'); ok++; }
        else { process.stdout.write('W'); fail++; }
      } catch { process.stdout.write('E'); fail++; }
    }
    console.log(`\n   ✅ ${ok} cargados | ❌ ${fail} errores`);
  }

  // ── PASO 5: Cargar productos en Tenant 2 (solo 10 — plan free) ────────
  if (tenant2Token) {
    console.log('\n[5/5] Cargando 10 productos en Fashion House (plan free)...');
    let ok = 0, fail = 0;
    for (const p of PRODUCTS.slice(0, 10)) {
      try {
        const r = await ft(`${BASE_URL}/api/products`, {
          method: 'POST',
          headers: { ...H, Authorization: `Bearer ${tenant2Token}` },
          body: JSON.stringify(p),
        });
        if (r.status === 201) { process.stdout.write('.'); ok++; }
        else { process.stdout.write('W'); fail++; }
      } catch { process.stdout.write('E'); fail++; }
    }
    console.log(`\n   ✅ ${ok} cargados | ❌ ${fail} errores`);
  }

  // ── Estado de servicios ───────────────────────────────────────────────
  console.log('\n📊 Estado de servicios:');
  const checks = [
    ['Gateway',      `${BASE_URL}/health`],
    ['Auth',         `${BASE_URL}/api/auth/health`],
    ['Catalog',      `${BASE_URL}/api/catalog/health`],
    ['Orders',       `${BASE_URL}/api/order/health`],
    ['Subscription', `${BASE_URL}/api/subscription/health`],
    ['Admin',        `${BASE_URL}/api/admin/health`],
    ['Prometheus',   `http://localhost:9090/-/healthy`],
    ['Grafana',      `http://localhost:3001/api/health`],
  ];
  for (const [name, url] of checks) {
    try {
      const r = await ft(url);
      const d = await r.json().catch(() => ({}));
      console.log(`   ${r.ok ? '✅' : '⚠️ '} ${name}: ${d.status || (r.ok ? 'ok' : 'error')}`);
    } catch (e) { console.log(`   ❌ ${name}: ${e.message}`); }
  }

  console.log('\n' + '='.repeat(65));
  console.log('  ¡Seed completado! Accesos:');
  console.log('  🌐 Frontend:      http://localhost:4200');
  console.log('  🚪 API Gateway:   http://localhost:3000');
  console.log('  📊 Grafana:       http://localhost:3001  (admin / luxuryAdmin2026)');
  console.log('  🔍 Prometheus:    http://localhost:9090');
  console.log('  🛡️  Superadmin:    superadmin@luxurystore.com / SuperAdmin2026!');
  console.log('  🏪 Luxury Boutique: admin@luxuryboutique.com / Admin2026!');
  console.log('  👗 Fashion House:   admin@fashionhouse.com / Fashion2026!');
  console.log('='.repeat(65) + '\n');
})();
