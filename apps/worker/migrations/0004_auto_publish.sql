-- Migración aditiva: AutoPublish (publicación automática en Meta).
-- USD 0: tablas adicionales en D1 Free plan.
--
-- Principios:
-- - owner_id en TODA tabla: filtro por propietario + gate de sesión del Worker.
-- - `data` guarda JSON completo (lossless): campos extra nunca se pierden.
-- - dedupe_key evita publicaciones duplicadas a nivel de motor (UNIQUE).
-- - Sin FK estrictas: huérfanos permitidos, detectados en integridad.
-- - Estados: pending | published | failed | skipped | cancelled.
-- - Plataformas: instagram | facebook.
-- - Formatos: post | carousel | reel | historia.
-- - Intentos (retry_count) y bloqueo por job para evitar duplicación en red.

CREATE TABLE IF NOT EXISTS meta_connections (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  platform TEXT NOT NULL, -- 'instagram' | 'facebook'
  page_id TEXT,           -- ID de página de Facebook (para Facebook)
  instagram_account_id TEXT, -- ID de cuenta de Instagram (para Instagram)
  token_encrypted TEXT NOT NULL, -- token cifrado con clave secreta del Worker
  token_expires_at INTEGER, -- epoch ms de expiración del token
  scopes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE IF NOT EXISTS auto_publish_jobs (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  platform TEXT NOT NULL, -- 'instagram' | 'facebook'
  content_type TEXT NOT NULL, -- 'post' | 'carousel' | 'reel' | 'historia'
  content_id TEXT,        -- referencia a contents.id (opcional)
  design_id TEXT,         -- referencia a designs.id (opcional)
  scheduled_at TEXT NOT NULL, -- ISO 8601 datetime UTC
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'published' | 'failed' | 'skipped' | 'cancelled'
  meta_post_id TEXT,      -- ID devuelto por Meta tras publicar
  error_message TEXT,     -- último mensaje de error
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  dedupe_key TEXT NOT NULL, -- hash(contenido + plataforma + fecha) para idempotencia
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'api',
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, dedupe_key) -- prevención de duplicados a nivel de motor
);
CREATE INDEX IF NOT EXISTS idx_autopublish_jobs_scheduled ON auto_publish_jobs (owner_id, scheduled_at, status);
CREATE INDEX IF NOT EXISTS idx_autopublish_jobs_dedupe ON auto_publish_jobs (owner_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_meta_connections_platform ON meta_connections (owner_id, platform);
