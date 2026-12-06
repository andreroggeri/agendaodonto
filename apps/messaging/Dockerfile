FROM node:22

WORKDIR /app
RUN chown node:node /app

# Run as the image's built-in non-root user.
USER node

COPY --chown=node:node package*.json ./
RUN npm ci --ignore-scripts

COPY --chown=node:node . .
RUN npx prisma generate && npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

ENTRYPOINT [ "./scripts/entrypoint.sh" ]
