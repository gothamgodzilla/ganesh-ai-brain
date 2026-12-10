-- Migration: governed agent runs for the Ganesh agent wrapper (idempotent)

CREATE TABLE IF NOT EXISTS brain_agent_runs (
  id TEXT PRIMARY KEY,
  agent TEXT,
  verdict TEXT NOT NULL DEFAULT 'RESEARCH_ONLY',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_brain_agent_runs_created_at ON brain_agent_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_brain_agent_runs_verdict ON brain_agent_runs (verdict);

-- Same posture as the other brain_* tables: RLS on, no public policies.
-- The server uses SUPABASE_SERVICE_ROLE_KEY, which bypasses RLS.
ALTER TABLE brain_agent_runs ENABLE ROW LEVEL SECURITY;
