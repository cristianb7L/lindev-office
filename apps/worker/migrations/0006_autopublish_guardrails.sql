-- Fase 1: guard rails para la automatización autónoma 24/7 (solo aditivo).
--
-- - `origin`: separa el CI (cron autónomo) del trabajo manual/humano.
--   * manual: trabajos creados desde AutoPublish/Marketing Studio;
--   * test:   las pruebas de publicación del panel (publish-test-now);
--   * autonomous: únicamente los creados por el pipeline autónomo (ingest).
--   El cron SOLO procesa origin='autonomous': ningún trabajo histórico
--   pendiente/manual se ejecuta jamás al activar la automatización.
-- - `origin_ref`: clave de idempotencia persistente del pipeline (fecha por
--   defecto, p. ej. "2026-11-03"). La misma pieza nunca se programa dos veces:
--   UNIQUE(owner_id, origin) WHERE ... no existe en SQLite, así que el
--   dedupe_key persistente + índice cubren el caso; ingest deduplica por
--   origin_ref explícitamente a nivel de columna.
-- - `permalink`/`published_at`: confirmación real de publicación (Graph API),
--   no solo el meta_post_id devuelto en el POST de commit.
--
-- Los registros históricos NO se tocan: quedan origin='manual' sin cambiar.

ALTER TABLE auto_publish_jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE auto_publish_jobs ADD COLUMN origin_ref TEXT;
ALTER TABLE auto_publish_jobs ADD COLUMN permalink TEXT;
ALTER TABLE auto_publish_jobs ADD COLUMN published_at TEXT;
CREATE INDEX IF NOT EXISTS idx_autopublish_due_origin
  ON auto_publish_jobs(owner_id, origin, status, scheduled_at, next_attempt_at);
