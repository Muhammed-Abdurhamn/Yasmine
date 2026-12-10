# ---- Trendlix Project Portal: one container = API + built React client + LibreOffice (PDF output) ----
FROM node:22-bookworm-slim AS client
WORKDIR /app/client
COPY client/package*.json ./
RUN npm install --no-audit --no-fund
COPY client/ ./
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production DATA_DIR=/data CLIENT_DIST=/app/client/dist SOFFICE_BIN=soffice PORT=3000 HOME=/tmp
# LibreOffice (headless) converts Excel/Word to PDF. Carlito/Caladea are metric-compatible with Calibri/Cambria,
# so exported PDFs keep the workbook's layout; Noto covers Arabic names in data.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-calc-nogui libreoffice-writer-nogui fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core fonts-liberation fonts-noto-core tini \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server
COPY server/package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "index.js"]
