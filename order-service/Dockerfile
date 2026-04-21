FROM node:20-alpine

# Crear usuario no-root por seguridad
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app

# Instalar dependencias primero (capa cacheada)
COPY package*.json ./
RUN npm install --only=production && npm cache clean --force

# Copiar código
COPY --chown=appuser:appgroup . .

# Cambiar a usuario no-root
USER appuser

# Healthcheck genérico (cada servicio expone /health)
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 4000) + '/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

EXPOSE ${PORT:-4000}

CMD ["node", "index.js"]
