/**
 * seed.js — LUXURY STORE · Collection 2026
 * Coloca este archivo en la raíz del proyecto (junto a docker-compose.yml)
 * Uso: node seed.js
 *
 * REQUISITO PREVIO: docker compose up --build debe estar corriendo.
 */

const BASE_URL = 'http://localhost:3000';
const API_KEY  = 'luxury-api-key-2024';
const TIMEOUT  = 8000;

// ── Fetch con timeout ──────────────────────────────────────────────────────
async function ft(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    clearTimeout(timer);
    return r;
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error(`Timeout — ¿Docker está corriendo?`);
    throw e;
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Esperar gateway ────────────────────────────────────────────────────────
async function waitGateway(max = 20, delay = 3000) {
  console.log(`\n⏳ Esperando gateway en ${BASE_URL} ...`);
  for (let i = 1; i <= max; i++) {
    try {
      const r = await ft(`${BASE_URL}/health`, {}, 3000);
      if (r.status < 500) { console.log('✅ Gateway listo.\n'); return; }
    } catch (_) {}
    process.stdout.write(`   Intento ${i}/${max}... `);
    await sleep(delay);
  }
  throw new Error('❌ Gateway no responde. Ejecuta: docker compose up --build');
}

// ── Datos ──────────────────────────────────────────────────────────────────
const PRODUCTS = [
  // ACCESORIOS
  { name:'Bolso Birkin 35',    brand:'Hermès',       price:12500, category:'accesorios', stock:3,  description:'Bolso icónico en cuero togo negro con herrajes dorados' },
  { name:'Bolso Kelly 28',     brand:'Hermès',       price:9800,  category:'accesorios', stock:2,  description:'Bolso semirígido en cuero epsom rouge casaque' },
  { name:'Monedero Zippy',     brand:'Louis Vuitton',price:780,   category:'accesorios', stock:15, description:'Monedero en lona Monogram con cierre perimetral' },
  { name:'Bolso Neverfull MM', brand:'Louis Vuitton',price:1950,  category:'accesorios', stock:8,  description:'Tote reversible en Damier Ebène' },
  { name:'Clutch Minaudière',  brand:'Chanel',       price:3200,  category:'accesorios', stock:4,  description:'Minaudière en metal dorado con cadena' },
  { name:'Cinturón GG 35mm',   brand:'Gucci',        price:490,   category:'accesorios', stock:20, description:'Cinturón en cuero liso con hebilla GG dorada' },
  { name:'Gafas Aviator',      brand:'Ray-Ban',      price:185,   category:'accesorios', stock:30, description:'Montura dorada con cristales verdes G-15' },
  { name:'Bufanda Cachemira',  brand:'Loro Piana',   price:620,   category:'accesorios', stock:12, description:'Bufanda en cachemira baby 100% color marfil' },
  { name:'Pañuelo Carré 90',   brand:'Hermès',       price:440,   category:'accesorios', stock:18, description:'Pañuelo de seda estampado Jungle Love' },
  { name:'Cartera Slender',    brand:'Dior',         price:690,   category:'accesorios', stock:10, description:'Cartera en cuero granulado con relieve cannage' },
  // ROPA
  { name:'Traje Slim Clásico', brand:'Tom Ford',     price:4800,  category:'ropa', stock:5,  description:'Traje de lana y mohair en navy, corte slim fit' },
  { name:'Blazer Oversize',    brand:'Bottega Veneta',price:2900, category:'ropa', stock:7,  description:'Blazer en lana virgen color camel' },
  { name:'Camisa Oxford',      brand:'Brunello Cucinelli',price:680,category:'ropa',stock:14,description:'Camisa en algodón pima egipcio blanco' },
  { name:'Vestido Midi Plisado',brand:'Valentino',   price:3400,  category:'ropa', stock:6,  description:'Vestido en seda plisada color nude con escote V' },
  { name:'Pantalón Palazzo',   brand:'Max Mara',     price:890,   category:'ropa', stock:9,  description:'Pantalón de pernera ancha en crepé de lana' },
  { name:'Abrigo Teddy',       brand:'Stella McCartney',price:1650,category:'ropa',stock:4,  description:'Abrigo efecto pelo en mezcla de lana sintética' },
  { name:'Camiseta Pima',      brand:'Zegna',        price:310,   category:'ropa', stock:25, description:'Camiseta en algodón pima de cuello redondo' },
  { name:'Jersey Cachemira V', brand:'Loro Piana',   price:1200,  category:'ropa', stock:8,  description:'Jersey en cachemira 2 ply color burdeos' },
  { name:'Chaqueta Moto',      brand:'Balenciaga',   price:3800,  category:'ropa', stock:3,  description:'Chaqueta en piel de cordero negro con tachuelas' },
  { name:'Shorts Bermuda',     brand:'Brunello Cucinelli',price:540,category:'ropa',stock:11,description:'Shorts de algodón pesado con bolsillos laterales' },
  // CALZADO
  { name:'Oxford Brogues',     brand:'Edward Green', price:1100,  category:'calzado', stock:6,  description:'Zapato oxford brogue en piel de becerro marrón' },
  { name:'Mocasín Horsebit',   brand:'Gucci',        price:820,   category:'calzado', stock:10, description:'Mocasín en cuero negro con horsebit dorado' },
  { name:'Botín Chelsea',      brand:'Saint Laurent', price:950,  category:'calzado', stock:8,  description:'Botín en cuero liso negro con elásticos laterales' },
  { name:'Sandalia Stiletto',  brand:'Manolo Blahnik',price:740,  category:'calzado', stock:7,  description:'Sandalia de tiras con tacón 100mm en raso nude' },
  { name:'Sneaker Chunky',     brand:'Balenciaga',   price:690,   category:'calzado', stock:15, description:'Zapatilla chunky en nylon y cuero blanco-negro' },
  { name:'Bota Cowboy',        brand:'Celine',       price:1450,  category:'calzado', stock:5,  description:'Bota western en cuero de becerro color cognac' },
  { name:'Espadrille Flatform',brand:'Castañer',     price:220,   category:'calzado', stock:20, description:'Espadrille con plataforma de yute y lona beige' },
  { name:'Derby Patinado',     brand:'Berluti',      price:1680,  category:'calzado', stock:4,  description:'Derby de cuero patinado a mano color Venezia' },
  { name:'Mule Satin GG',      brand:'Gucci',        price:580,   category:'calzado', stock:9,  description:'Mule en raso color blanco con logo GG' },
  { name:'Bota Alta Cuero',    brand:'The Row',      price:2100,  category:'calzado', stock:4,  description:'Bota de caña alta en cuero liso color tan' },
  // JOYERÍA
  { name:'Collar Perlas Akoya',brand:'Mikimoto',     price:4200,  category:'joyeria', stock:3, description:'Collar de perlas Akoya 7mm con cierre de oro blanco' },
  { name:'Pulsera Love',       brand:'Cartier',      price:6800,  category:'joyeria', stock:2, description:'Pulsera Love en oro amarillo 18k con tornillos' },
  { name:'Anillo Solitario 1ct',brand:'Tiffany & Co.',price:11500,category:'joyeria', stock:2, description:'Anillo solitario en platino con diamante 1ct' },
  { name:'Pendientes Creole',  brand:'Boucheron',    price:3100,  category:'joyeria', stock:5, description:'Aros en oro amarillo 18k de 40mm' },
  { name:'Collar Tennis',      brand:'Bulgari',      price:18000, category:'joyeria', stock:1, description:'Collar tennis en oro blanco 18k con diamantes VS1' },
  { name:'Brazalete Manchette',brand:'Van Cleef & Arpels',price:22000,category:'joyeria',stock:1,description:'Brazalete en oro amarillo 18k con esmeraldas' },
  { name:'Anillo Chevalière',  brand:'Hermès',       price:890,   category:'joyeria', stock:8, description:'Anillo Chevalière en plata 925 con motivo equestre' },
  { name:'Pendientes Perla Barroca',brand:'Yvel',    price:2800,  category:'joyeria', stock:4, description:'Pendientes de perla barroca tahitiana con oro 18k' },
  { name:'Reloj Submariner',   brand:'Rolex',        price:14000, category:'joyeria', stock:2, description:'Submariner Date Oystersteel con esfera negra' },
  { name:'Cadena Brick 5mm',   brand:'Pomellato',    price:3600,  category:'joyeria', stock:5, description:'Cadena en oro rosa 18k estilo brick link' },
  // PERFUMES
  { name:'Chanel N°5 EDP',     brand:'Chanel',       price:185,   category:'perfumes', stock:30, description:'Eau de Parfum floral aldehídico, icono atemporal' },
  { name:'Sauvage EDP',        brand:'Dior',         price:160,   category:'perfumes', stock:25, description:'EDP amaderado especiado con bergamota calabresa' },
  { name:'Oud Wood 50ml',      brand:'Tom Ford',     price:290,   category:'perfumes', stock:15, description:'EDP con oud, sándalo y vetiver ahumado' },
  { name:'Acqua di Giò EDP',   brand:'Giorgio Armani',price:130,  category:'perfumes', stock:20, description:'EDP marino fresco con notas de incienso' },
  { name:'Baccarat Rouge 540', brand:'MFK',          price:480,   category:'perfumes', stock:8,  description:'EDP amberwood con cedro y jazmín' },
  { name:'Black Orchid EDP',   brand:'Tom Ford',     price:270,   category:'perfumes', stock:12, description:'EDP oriental oscuro con orquídea negra y trufa' },
  { name:'Miss Dior EDP',      brand:'Dior',         price:175,   category:'perfumes', stock:18, description:'EDP floral romántico con rosa de Grasse' },
  { name:'Aventus EDP',        brand:'Creed',        price:520,   category:'perfumes', stock:7,  description:'EDP con piña, abedul y musgo de roble' },
  { name:'Flowerbomb EDP',     brand:'Viktor & Rolf', price:145,  category:'perfumes', stock:22, description:'EDP floral-goloso con jazmín, rosa y patchouli' },
  { name:'Shalimar EDP',       brand:'Guerlain',     price:155,   category:'perfumes', stock:16, description:'EDP oriental clásico con bergamota y vainilla' },
];

// ── MAIN ───────────────────────────────────────────────────────────────────
(async () => {
  console.log('\n' + '='.repeat(60));
  console.log('  LUXURY STORE — Collection 2026  (50 productos de lujo)');
  console.log('='.repeat(60));

  // Paso 0: esperar gateway
  try { await waitGateway(); }
  catch (e) { console.error(e.message); process.exit(1); }

  const H = { 'Content-Type': 'application/json', 'x-api-key': API_KEY };

  // Paso 1: registrar usuario de prueba
  console.log('[1/3] Registrando cuenta de prueba...');
  try {
    const r = await ft(`${BASE_URL}/api/auth/register`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ name: 'Admin Luxury', email: 'admin@luxurystore.com', password: 'Admin2026!' })
    });
    const d = await r.json();
    if (r.status === 201)     console.log('   ✅ Usuario creado: admin@luxurystore.com');
    else if (r.status === 409) console.log('   ℹ️  Usuario ya existe (OK)');
    else                       console.warn('   ⚠️  HTTP', r.status, d);
  } catch (e) {
    console.error('   ❌', e.message);
    process.exit(1);
  }

  // Paso 2: cargar productos
  console.log('\n[2/3] Cargando 50 productos...');
  let ok = 0, fail = 0;
  for (const p of PRODUCTS) {
    try {
      const r = await ft(`${BASE_URL}/api/products`, {
        method: 'POST', headers: H, body: JSON.stringify(p)
      });
      if (r.status === 201 || r.status === 200) { process.stdout.write('.'); ok++; }
      else { const b = await r.json().catch(() => ({})); process.stdout.write('W'); fail++; }
    } catch (e) { process.stdout.write('E'); fail++; }
  }
  console.log(`\n   ✅ ${ok} cargados  |  ❌ ${fail} errores`);

  // Paso 3: verificar servicios
  console.log('\n[3/3] Estado de servicios:');
  const checks = [
    ['Gateway',  `${BASE_URL}/health`],
    ['Auth',     `${BASE_URL}/api/auth/health`],
    ['Catalog',  `${BASE_URL}/api/catalog/health`],
    ['Orders',   `${BASE_URL}/api/order/health`],
  ];
  for (const [name, url] of checks) {
    try {
      const r = await ft(url, {}, 4000);
      const d = await r.json().catch(() => ({}));
      console.log(`   ${r.ok ? '✅' : '⚠️ '} ${name}: ${d.status || (r.ok ? 'ok' : 'error')}`);
    } catch (e) { console.log(`   ❌ ${name}: ${e.message}`); }
  }

  console.log('\n' + '='.repeat(60));
  console.log('  ¡Listo! Abre http://localhost:4200 en tu navegador.');
  console.log('='.repeat(60) + '\n');
})();
