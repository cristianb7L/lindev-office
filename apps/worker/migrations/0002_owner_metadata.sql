-- Migración aditiva: conserva lindev_meta y todos sus valores históricos.
-- Esa tabla no identifica al propietario: NO copiar sus datos a un owner
-- supuesto. El runtime nuevo usa exclusivamente esta tabla con PK compuesta.
CREATE TABLE IF NOT EXISTS lindev_owner_meta (
  owner_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, key)
);
