# Build the SPA with Node, then serve the static files with unprivileged nginx on port 8080.
# Build on the runner's own platform: the output is static files, so no slow arm64 emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# The API origin is baked into the bundle at build time (Vite inlines VITE_* vars).
# Empty means same origin, as with the dev proxy.
ARG VITE_API_URL=https://api.agendaodonto.com
ENV VITE_API_URL=$VITE_API_URL

COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
