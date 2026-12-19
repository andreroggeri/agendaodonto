FROM node:25

WORKDIR /app
RUN chown node:node /app

# Run as the image's built-in non-root user.
USER node

# npm ci runs `prisma generate` (postinstall), which needs the schema and config.
COPY --chown=node:node package*.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
RUN npm ci

COPY --chown=node:node . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

ENTRYPOINT [ "./scripts/entrypoint.sh" ]
