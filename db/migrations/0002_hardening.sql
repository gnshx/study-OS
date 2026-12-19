-- StudyOS additive security & reliability hardening migration.
-- Runs cleanly on top of 0001_initial_schema.sql inside a transaction managed by db/src/migrate.ts.
-- Do NOT add BEGIN/COMMIT statements here.

-- =============================================================================
-- 1. Production RLS & Least-Privilege Role Requirement (Documentation Only)
-- =============================================================================
-- Row-Level Security (RLS) is intentionally NOT enabled yet because local/dev/CI
-- currently run API, job-runner, and migrations under a single PostgreSQL role.
-- Before any staging/production deployment:
--   1. Split DB roles into: studyos_migrator (DDL owner), studyos_api (DML only),
--      and studyos_job_runner (scoped job/outbox/ledger/resource ingest DML).
--   2. Grant studyos_api only INSERT and SELECT on audit_log (no UPDATE/DELETE/TRUNCATE).
--   3. Enable and FORCE ROW LEVEL SECURITY on user/space-scoped tables with
--      tenant/role policies bound to transaction-local settings (SET LOCAL).
--   4. Add composite foreign keys tying resources.current_version_id,
--      ai_citations(chunk_id, version_id), and notebook_resources(resource_id, pinned_version_id)
--      to their parent entities during a dedicated data-backfill + constraint migration.

-- =============================================================================
-- 2. Append-only immutability trigger on audit_log
-- =============================================================================
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Allow only FK ON DELETE SET NULL anonymization of actor_id when the referenced
  -- user row no longer exists and every other audit_log column is unchanged.
  IF TG_OP = 'UPDATE'
     AND OLD.actor_id IS NOT NULL
     AND NEW.actor_id IS NULL
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.action IS NOT DISTINCT FROM OLD.action
     AND NEW.target_type IS NOT DISTINCT FROM OLD.target_type
     AND NEW.target_id IS NOT DISTINCT FROM OLD.target_id
     AND NEW.scope_metadata IS NOT DISTINCT FROM OLD.scope_metadata
     AND NEW.reason IS NOT DISTINCT FROM OLD.reason
     AND NEW.request_id IS NOT DISTINCT FROM OLD.request_id
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
     AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.actor_id)
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'audit_log is append-only; % operations are forbidden', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_immutable_trg ON audit_log;
CREATE TRIGGER audit_log_immutable_trg
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- =============================================================================
-- 3. Outbox retry bounds, exponential backoff scheduling, and dead-lettering
-- =============================================================================
ALTER TABLE outbox
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS dead_lettered_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_error_code text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'outbox_max_attempts_chk'
      AND conrelid = 'outbox'::regclass
  ) THEN
    ALTER TABLE outbox
      ADD CONSTRAINT outbox_max_attempts_chk CHECK (max_attempts >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'outbox_last_error_code_chk'
      AND conrelid = 'outbox'::regclass
  ) THEN
    ALTER TABLE outbox
      ADD CONSTRAINT outbox_last_error_code_chk
      CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{1,64}$');
  END IF;
END;
$$;

-- Partial index for active unpublished, non-dead-lettered rows ordered by due time.
-- Note: PostgreSQL requires immutable index predicates, so `next_attempt_at <= now()`
-- is evaluated at query time against this index.
CREATE INDEX IF NOT EXISTS outbox_due_unpublished_idx
  ON outbox (next_attempt_at ASC, created_at ASC)
  WHERE published_at IS NULL AND dead_lettered_at IS NULL;

-- =============================================================================
-- 4. Jobs claim and expired-lease reaper partial indexes
-- =============================================================================
CREATE INDEX IF NOT EXISTS jobs_queued_created_idx
  ON jobs (state, created_at ASC)
  WHERE state = 'queued';

CREATE INDEX IF NOT EXISTS jobs_running_lease_idx
  ON jobs (lease_until ASC)
  WHERE state = 'running' AND lease_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS usage_ledger_reserved_idx
  ON usage_ledger (user_id, status)
  WHERE status = 'reserved';

-- =============================================================================
-- 5. Vector similarity index on resource_chunks.embedding (pgvector HNSW cosine)
-- =============================================================================
CREATE INDEX IF NOT EXISTS resource_chunks_embedding_hnsw_idx
  ON resource_chunks
  USING hnsw (embedding vector_cosine_ops);
