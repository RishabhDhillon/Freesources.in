# FreeResources — web app + acquisition worker share this image.
# SQLite (WAL) and the acquired document store must live on a persistent volume.
FROM node:22-bookworm-slim

# Ghostscript powers the PDF optimisation stage. Without it the pipeline reports
# "unavailable" and keeps the original as the serving version.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ghostscript ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3100
EXPOSE 3100

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# The entrypoint seeds a fresh volume, then serves on $PORT. The worker service
# in docker-compose overrides this command.
CMD ["/usr/local/bin/docker-entrypoint.sh"]
