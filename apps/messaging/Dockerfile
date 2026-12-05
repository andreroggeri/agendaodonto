FROM node:22

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npx prisma generate && npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV WHATSAPP_AUTH_DIR=/data/whatsapp-session

EXPOSE 3000

ENTRYPOINT [ "./scripts/entrypoint.sh" ]
