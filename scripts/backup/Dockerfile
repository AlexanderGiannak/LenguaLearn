# The nightly backup job (scripts/backup.mts): Node plus the Postgres 18 client tools, which
# must be at least the server's version (Railway runs postgres-ssl:18). Built by Railway's
# "backup" cron service from the repository root.
FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-18 \
  && apt-get purge -y curl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY lib/aws/sigv4.ts lib/aws/sigv4.ts
COPY scripts/backup.mts scripts/backup.mts
CMD ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts/backup.mts"]
