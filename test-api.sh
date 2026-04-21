#!/bin/bash
# ═══════════════════════════════════════════════════════════════
#  LUXURY STORE SAAS - Script de Prueba para Mac/Linux
# ═══════════════════════════════════════════════════════════════

GW="http://localhost:3000"
AK="luxury-api-key-2024"

echo ""
echo "============================================================"
echo "  LUXURY STORE SAAS - Pruebas de API"
echo "============================================================"

echo ""
echo "[1] Health del Gateway..."
curl -s $GW/health | python3 -m json.tool 2>/dev/null || curl -s $GW/health
echo ""

echo ""
echo "[2] Ver planes disponibles (sin autenticacion)..."
curl -s $GW/api/subscriptions/plans | python3 -m json.tool 2>/dev/null || curl -s $GW/api/subscriptions/plans
echo ""

echo ""
echo "[3] Login como admin de Luxury Boutique..."
RESPONSE=$(curl -s -X POST $GW/api/auth/login -H "Content-Type: application/json" -H "x-api-key: $AK" -d '{"email":"admin@luxuryboutique.com","password":"Admin2026!"}')
echo $RESPONSE | python3 -m json.tool 2>/dev/null || echo $RESPONSE
TOKEN=$(echo $RESPONSE | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('token','') or d.get('tokens',{}).get('accessToken',''))" 2>/dev/null)
echo ""
echo ">>> Token guardado: ${TOKEN:0:30}..."

echo ""
echo "[4] Ver 5 productos SIN login (catalogo publico)..."
curl -s "$GW/api/products?limit=5" -H "x-api-key: $AK" | python3 -c "import sys,json; d=json.load(sys.stdin); [print(f"  - {p['name']} ({p['brand']}) - $\${{p['price']}}") for p in d.get('products',[])]"
echo ""

echo ""
echo "[5] Ver productos CON login (catalogo del tenant)..."
curl -s "$GW/api/products?limit=5" -H "x-api-key: $AK" -H "Authorization: Bearer $TOKEN" | python3 -c "import sys,json; d=json.load(sys.stdin); print(f"Total: {d.get('total',0)} productos"); [print(f"  - {p['name']}") for p in d.get('products',[])]"
echo ""

echo ""
echo "[6] Dashboard del Superadmin..."
SUPER=$(curl -s -X POST $GW/api/auth/login -H "Content-Type: application/json" -H "x-api-key: $AK" -d '{"email":"superadmin@luxurystore.com","password":"SuperAdmin2026!"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('token','') or d.get('tokens',{}).get('accessToken',''))" 2>/dev/null)
curl -s $GW/api/admin/dashboard -H "x-api-key: $AK" -H "Authorization: Bearer $SUPER" | python3 -m json.tool 2>/dev/null
echo ""

echo "============================================================"
echo "  FIN DE PRUEBAS"
echo "============================================================"
