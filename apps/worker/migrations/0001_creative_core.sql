-- LinDev Office — esquema D1 (Fase 2). USD 0: Free plan de D1 (5 GB, sin billing).
--
-- Principios:
-- - Cada tabla lleva owner_id: TODA query del repositorio filtra por owner_id,
--   además del gate de sesión del Worker (defensa en profundidad).
-- - La columna `data` guarda el JSON EXACTO del registro (lossless): la
--   importación conserva la subcadena original de localStorage y la exportación
--   la re-ensambla byte a byte. Los campos extra (passthrough) nunca se pierden.
-- - Sin FOREIGN KEY estrictas a propósito: los datos calamados de localStorage
--   pueden tener referencias huérfanas y una FK endurecería la importación.
--   La integridad se detecta con reportes (api/v1/integrity), nunca se borra.
-- - La deduplicación del historial usa dedupe_key (format|family|timestamp)
--   con UNIQUE — el historial no tiene id en el formato de respaldo.

CREATE TABLE IF NOT EXISTS lindev_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'api', -- 'backup' | 'api'
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE IF NOT EXISTS designs (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  campaign_id TEXT, -- opcional; huérfanos permitidos, detectados en integridad
  title TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  visual_family_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'api',
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX IF NOT EXISTS idx_designs_campaign ON designs (owner_id, campaign_id);

CREATE TABLE IF NOT EXISTS contents (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  campaign_id TEXT, -- opcional; huérfanos permitidos, detectados en integridad
  design_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'api',
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX IF NOT EXISTS idx_contents_campaign ON contents (owner_id, campaign_id);
CREATE INDEX IF NOT EXISTS idx_contents_design ON contents (owner_id, design_id);

CREATE TABLE IF NOT EXISTS creative_history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  format TEXT NOT NULL,
  family_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  -- id compuesto irremplazable: doble inserción exacta queda prohibida por
  -- la UNIQUE (prevención de duplicados a nivel de motor).
  dedupe_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'api',
  data TEXT NOT NULL,
  UNIQUE (owner_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_history_time ON creative_history (owner_id, timestamp DESC);
