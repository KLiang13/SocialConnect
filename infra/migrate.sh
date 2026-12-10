#!/bin/sh
# Execute one checked-in baseline in an atomic psql transaction. Never reset DB.
set -eu
file=/migrations/000001_baseline.sql
checksum=$(sha256sum "$file" | cut -d ' ' -f 1)
# psql reads PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE from environment.
psql -X -v ON_ERROR_STOP=1 --single-transaction -f - -v checksum="$checksum" <<'SQL'
SELECT pg_advisory_xact_lock(742601, 2);
CREATE TABLE IF NOT EXISTS sc_schema_migrations (
 version bigint PRIMARY KEY,
 checksum text NOT NULL,
 applied_at timestamptz NOT NULL DEFAULT now()
);
SELECT EXISTS(SELECT 1 FROM sc_schema_migrations WHERE version=1) AS applied,
       EXISTS(SELECT 1 FROM sc_schema_migrations WHERE version=1 AND checksum=:'checksum') AS matching \gset
\if :applied
  \if :matching
    \echo Baseline already applied; checksum matches.
  \else
    \echo Migration checksum mismatch. Stop and review, never modify an applied migration.
    SELECT 1 / 0;
  \endif
\else
  \i /migrations/000001_baseline.sql
  INSERT INTO sc_schema_migrations(version,checksum) VALUES (1,:'checksum');
\endif
SQL
