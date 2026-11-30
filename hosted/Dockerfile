FROM node:22-bookworm-slim
WORKDIR /app
COPY --chown=node:node server.mjs ./
COPY --chown=node:node web/ ./web/
USER node
EXPOSE 14920
CMD ["node","server.mjs"]
