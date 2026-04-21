@echo off
REM ═══════════════════════════════════════════════════════════════
REM  LUXURY STORE SAAS - Script de Prueba para Windows CMD
REM  Requiere: curl instalado (incluido en Windows 10+)
REM ═══════════════════════════════════════════════════════════════

set GW=http://localhost:3000
set AK=luxury-api-key-2024

echo.
echo ============================================================
echo   LUXURY STORE SAAS - Pruebas de API
echo ============================================================

echo.
echo [1] Health del Gateway...
curl -s %GW%/health
echo.

echo.
echo [2] Ver planes disponibles (sin autenticacion)...
curl -s %GW%/api/subscriptions/plans
echo.

echo.
echo [3] Login como admin de Luxury Boutique...
curl -s -X POST %GW%/api/auth/login -H "Content-Type: application/json" -H "x-api-key: %AK%" -d "{\"email\":\"admin@luxuryboutique.com\",\"password\":\"Admin2026!\"}"
echo.
echo COPIA el valor de "token" de la respuesta anterior
echo.

echo.
echo [4] Ver productos (SIN login - muestra catalogo publico)...
curl -s "%GW%/api/products?limit=5" -H "x-api-key: %AK%"
echo.

echo.
echo [5] Productos CON login (reemplaza TOKEN_AQUI con el token del paso 3)...
echo curl -s %GW%/api/products -H "x-api-key: %AK%" -H "Authorization: Bearer TOKEN_AQUI"
echo.

echo ============================================================
echo   FIN DE PRUEBAS
echo ============================================================
pause


Prueba de actualización
