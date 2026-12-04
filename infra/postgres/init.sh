#!/bin/sh
# Runs once, the first time the Postgres container starts with an empty volume.
# Creates:
#   eigen_owner  - owns the databases and tables; used ONLY for migrations.
#   eigen_app    - used by the API and worker. No BYPASSRLS, owns nothing,
#                  so Row-Level Security always applies to it.
# and the databases in $EIGEN_DATABASES, each with the pgvector extension
# and a "pgboss" schema for the job queue.
# Keep in sync with packages/db/scripts/setup-roles.ts (same steps, for non-Docker setups).
set -eu

psql -v ON_ERROR_STOP=1 --username postgres --dbname postgres \
  -v owner_pw="$EIGEN_OWNER_PASSWORD" -v app_pw="$EIGEN_APP_PASSWORD" <<'SQL'
CREATE ROLE eigen_owner LOGIN CREATEDB NOBYPASSRLS PASSWORD :'owner_pw';
CREATE ROLE eigen_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';
SQL

for db in $EIGEN_DATABASES; do
  psql -v ON_ERROR_STOP=1 --username postgres --dbname postgres \
    -c "CREATE DATABASE $db OWNER eigen_owner"
  psql -v ON_ERROR_STOP=1 --username postgres --dbname "$db" <<SQL
REVOKE ALL ON DATABASE $db FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE $db TO eigen_app;
CREATE SCHEMA IF NOT EXISTS extensions AUTHORIZATION eigen_owner;
CREATE EXTENSION IF NOT EXISTS vector SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO eigen_app;
-- Job queue tables (pg-boss). Owned by the app role; holds no company data.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION eigen_app;
SQL
done
