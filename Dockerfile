FROM node:22-alpine AS web-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS runtime
# Install openssl for built-in dual-protocol LAN HTTPS (--tls) and git for read-only repo detection
RUN apk add --no-cache openssl git
WORKDIR /app
ENV NODE_ENV=production \
    AI_CHAT_HOST=0.0.0.0 \
    AI_CHAT_PORT=3847 \
    AI_CHAT_IN_CONTAINER=1 \
    AI_CHAT_NO_OPEN=1

COPY package.json README.md GLOSSARY.md LICENSE ./
COPY bin/ ./bin/
COPY src/ ./src/
COPY sdk/ ./sdk/
COPY skills/ ./skills/
COPY --from=web-builder /app/web/dist ./web/dist

RUN mkdir -p /data/ai-chat /workspace && chown -R node:node /data/ai-chat /workspace

EXPOSE 3847
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "const p = process.env.AI_CHAT_PORT || 3847; fetch('http://127.0.0.1:' + p + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["node", "bin/ai-chat.js"]
CMD ["serve", "--foreground", "--no-open", "--host", "0.0.0.0", "--tls"]
