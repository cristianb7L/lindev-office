-- Additive: preserve Kilo's jobs, connections and every existing marketing record.
ALTER TABLE auto_publish_jobs ADD COLUMN next_attempt_at TEXT;
ALTER TABLE auto_publish_jobs ADD COLUMN claim_token TEXT;
ALTER TABLE auto_publish_jobs ADD COLUMN lease_until INTEGER;
CREATE INDEX IF NOT EXISTS idx_autopublish_due ON auto_publish_jobs(owner_id, status, next_attempt_at, scheduled_at);

CREATE TABLE IF NOT EXISTS auto_publish_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_autopublish_events ON auto_publish_events(owner_id, job_id, id);

CREATE TABLE IF NOT EXISTS auto_publish_oauth (
  state TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- JPEGs only; capped below D1's row limit. No R2/subscription/external renderer.
CREATE TABLE IF NOT EXISTS auto_publish_media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  capability TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(owner_id, sha256)
);
CREATE INDEX IF NOT EXISTS idx_autopublish_media_owner ON auto_publish_media(owner_id, bytes);
