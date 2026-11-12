# Forked Frigate web UI (v0.18.2) — step 1 of the web-fork migration.
#
# Builds the SPA with base "/" (Frigate's `e2e:build` script) and serves it
# from nginx. All API/stream paths are proxied to the upstream Frigate
# container, so the SPA and its API share one origin and Frigate's session
# cookie works unchanged.
FROM --platform=$BUILDPLATFORM node:20 AS build
WORKDIR /work
# Vite + tsc on a 100k-LOC tree aborts at Node's default heap ceiling.
ENV NODE_OPTIONS=--max-old-space-size=4096
# Sentinel backend is same-origin behind this nginx (see nginx.conf).
ARG VITE_API_URL=/sentinel-api
ENV VITE_API_URL=$VITE_API_URL
COPY package.json package-lock.json ./
RUN npm install
COPY . .
RUN npm run e2e:build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /work/dist /usr/share/nginx/html
EXPOSE 80
