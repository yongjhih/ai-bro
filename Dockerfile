FROM node:22-alpine AS web-builder
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    AI_CHAT_HOST=0.0.0.0 \
    AI_CHAT_PORT=3847
COPY package.json README.md GLOSSARY.md LICENSE ./
COPY bin/ ./bin/
COPY src/ ./src/
COPY skills/ ./skills/
COPY --from=web-builder /app/web/dist ./web/dist
EXPOSE 3847
USER node
ENTRYPOINT ["node", "bin/ai-chat.js"]
CMD ["serve", "--foreground", "--host", "0.0.0.0", "--port", "3847"]
