-- Additive, owner-scoped chat storage. No changes to department records.
CREATE TABLE IF NOT EXISTS ai_turns (
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS ai_turns_conversation
  ON ai_turns (owner_id, conversation_id, created_at);

CREATE TABLE IF NOT EXISTS ai_requests (
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  PRIMARY KEY (owner_id, request_id)
);

-- Atomic reservations survive restarts and concurrent Worker instances.
-- Failed/uncertain calls retain their reservation: never silently retry a billable request.
CREATE TABLE IF NOT EXISTS ai_quota (
  owner_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  tokens INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL,
  lock_id TEXT NOT NULL
);
