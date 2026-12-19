-- StudyOS initial relational schema (PostgreSQL 16 + pgvector)
-- Source: docs/04-LLD.md §1 + corrections in docs/adr/README.md
-- NOTE: Executed inside a transaction by db/src/migrate.ts; do not add BEGIN/COMMIT here.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- Shared trigger helper to keep updated_at current on mutable tables.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Prevent cycles in topics(parent_id) hierarchy.
CREATE OR REPLACE FUNCTION prevent_topic_cycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id
      FROM topics
      WHERE id = NEW.parent_id
      UNION
      SELECT t.id, t.parent_id
      FROM topics t
      JOIN ancestors a ON t.id = a.parent_id
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Topic hierarchy cycle detected for topic %', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- =============================================================================
-- 1. Identity, relationships, and spaces
-- =============================================================================

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_issuer text NOT NULL,
  external_subject text NOT NULL,
  normalized_email text,
  email_verified boolean NOT NULL DEFAULT false,
  platform_role text NOT NULL DEFAULT 'user'
    CHECK (platform_role IN ('user', 'moderator', 'admin')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'deleting', 'deleted')),
  adult_attested_at timestamptz,
  terms_version text,
  terms_accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT users_external_identity_uq UNIQUE (external_issuer, external_subject)
);

CREATE UNIQUE INDEX users_verified_email_uq
  ON users (normalized_email)
  WHERE normalized_email IS NOT NULL AND email_verified = true AND status <> 'deleted';

CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 80),
  -- FK to resources(id) added after resources table is created.
  avatar_resource_id uuid,
  university_label text CHECK (university_label IS NULL OR char_length(university_label) <= 120),
  field_of_study text CHECK (field_of_study IS NULL OR char_length(field_of_study) <= 120),
  declared_level text
    CHECK (declared_level IS NULL OR declared_level IN ('beginner', 'intermediate', 'advanced', 'researcher')),
  bio text CHECK (bio IS NULL OR char_length(bio) <= 500),
  timezone text NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  style text
    CHECK (style IS NULL OR style IN ('deep_solo', 'silent_cowork', 'active_discussion', 'mixed')),
  discoverable boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profiles_discoverable_idx
  ON profiles (user_id)
  WHERE discoverable = true;

CREATE TABLE profile_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_type text NOT NULL
    CHECK (goal_type IN ('exam_prep', 'coursework', 'self_study', 'research', 'project', 'skill_building')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  intent text CHECK (intent IS NULL OR char_length(intent) <= 500),
  active boolean NOT NULL DEFAULT true,
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'discoverable')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profile_goals_user_active_idx
  ON profile_goals (user_id, active);

CREATE INDEX profile_goals_discoverable_type_idx
  ON profile_goals (goal_type, user_id)
  WHERE active = true AND visibility = 'discoverable';

CREATE TABLE topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  discipline text NOT NULL CHECK (char_length(discipline) BETWEEN 1 AND 100),
  parent_id uuid REFERENCES topics(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT topics_no_self_parent_chk CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TRIGGER topics_prevent_cycle_trg
  BEFORE INSERT OR UPDATE OF parent_id ON topics
  FOR EACH ROW
  EXECUTE FUNCTION prevent_topic_cycle();

CREATE INDEX topics_parent_idx
  ON topics (parent_id)
  WHERE parent_id IS NOT NULL;

CREATE TABLE profile_topics (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id uuid NOT NULL REFERENCES topics(id) ON DELETE RESTRICT,
  declared_level text NOT NULL DEFAULT 'intermediate'
    CHECK (declared_level IN ('beginner', 'intermediate', 'advanced', 'researcher')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, topic_id)
);

CREATE INDEX profile_topics_topic_user_idx
  ON profile_topics (topic_id, user_id);

CREATE TABLE profile_languages (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language_tag text NOT NULL CHECK (language_tag ~ '^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, language_tag)
);

CREATE INDEX profile_languages_tag_user_idx
  ON profile_languages (language_tag, user_id);

CREATE TABLE availability_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  local_start time NOT NULL,
  local_end time NOT NULL,
  timezone text NOT NULL CHECK (char_length(timezone) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_windows_range_chk CHECK (local_start < local_end)
);

CREATE INDEX availability_windows_user_day_idx
  ON availability_windows (user_id, weekday);

CREATE TABLE preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notification_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  quiet_hours_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  memory_consent boolean NOT NULL DEFAULT false,
  memory_consent_version text,
  timezone text NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intro_note text CHECK (intro_note IS NULL OR char_length(intro_note) <= 500),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'disconnected')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connections_ordered_pair_chk CHECK (user_low_id < user_high_id),
  CONSTRAINT connections_requester_in_pair_chk CHECK (requester_id IN (user_low_id, user_high_id)),
  CONSTRAINT connections_pair_uq UNIQUE (user_low_id, user_high_id)
);

CREATE INDEX connections_low_status_idx
  ON connections (user_low_id, status);

CREATE INDEX connections_high_status_idx
  ON connections (user_high_id, status);

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT blocks_distinct_chk CHECK (blocker_id <> blocked_id)
);

CREATE INDEX blocks_blocked_idx
  ON blocks (blocked_id, blocker_id);

CREATE TABLE spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 4000),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  join_policy text NOT NULL DEFAULT 'invite' CHECK (join_policy IN ('open', 'invite', 'approval')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX spaces_discover_idx
  ON spaces (visibility, status, created_at DESC)
  WHERE visibility = 'public' AND status = 'active';

CREATE TABLE space_members (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left', 'removed', 'banned')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);

CREATE UNIQUE INDEX space_members_one_active_owner_uq
  ON space_members (space_id)
  WHERE role = 'owner' AND status = 'active';

CREATE INDEX active_space_member_by_user
  ON space_members (user_id, space_id)
  WHERE status = 'active';

CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  -- SHA-256 hex digest of a 256-bit random base64url token; raw token is never stored.
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  intended_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL CHECK (max_uses > 0),
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invites_uses_within_max_chk CHECK (uses <= max_uses)
);

CREATE INDEX invites_space_active_idx
  ON invites (space_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX join_requests_one_pending_uq
  ON join_requests (space_id, user_id)
  WHERE status = 'pending';

CREATE INDEX join_requests_space_status_idx
  ON join_requests (space_id, status, created_at);

CREATE TABLE channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES connections(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('discussion', 'resources', 'dm')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  next_sequence bigint NOT NULL DEFAULT 1 CHECK (next_sequence >= 1),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT channels_parent_scope_chk CHECK (
    (space_id IS NOT NULL AND connection_id IS NULL AND type IN ('discussion', 'resources'))
    OR (connection_id IS NOT NULL AND space_id IS NULL AND type = 'dm')
  )
);

CREATE UNIQUE INDEX channels_dm_connection_uq
  ON channels (connection_id)
  WHERE connection_id IS NOT NULL AND type = 'dm';

CREATE INDEX channels_space_idx
  ON channels (space_id, type)
  WHERE space_id IS NOT NULL;

CREATE TABLE channel_reads (
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_seq bigint NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  sequence bigint NOT NULL CHECK (sequence >= 1),
  client_message_id uuid NOT NULL,
  body_text text NOT NULL CHECK (char_length(body_text) <= 4000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_channel_seq_uq UNIQUE (channel_id, sequence),
  CONSTRAINT messages_idempotency_uq UNIQUE (channel_id, author_id, client_message_id)
);

CREATE INDEX messages_channel_seq_desc
  ON messages (channel_id, sequence DESC);

CREATE INDEX messages_author_idx
  ON messages (author_id, created_at DESC);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (char_length(type) BETWEEN 1 AND 80),
  object_type text NOT NULL CHECK (char_length(object_type) BETWEEN 1 AND 80),
  object_id uuid NOT NULL,
  read_at timestamptz,
  payload_minimal jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE INDEX notifications_user_unread_idx
  ON notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX notifications_user_created_idx
  ON notifications (user_id, created_at DESC);

CREATE TABLE push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_token_encrypted bytea NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX push_devices_user_active_idx
  ON push_devices (user_id)
  WHERE active = true;

-- =============================================================================
-- 2. Missions, tasks, and focus sessions
-- =============================================================================

CREATE TABLE missions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('personal', 'space')),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  outcome text NOT NULL DEFAULT '' CHECK (char_length(outcome) <= 1000),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'completed', 'archived')),
  start_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missions_scope_parent_check CHECK (
    (scope = 'personal' AND space_id IS NULL)
    OR (scope = 'space' AND space_id IS NOT NULL)
  ),
  CONSTRAINT missions_due_after_start_chk CHECK (due_at IS NULL OR due_at >= start_at)
);

CREATE INDEX missions_owner_status_idx
  ON missions (owner_id, status);

CREATE INDEX missions_space_status_idx
  ON missions (space_id, status)
  WHERE space_id IS NOT NULL;

CREATE TABLE mission_members (
  mission_id uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mission_id, user_id)
);

CREATE INDEX mission_members_user_active_idx
  ON mission_members (user_id, mission_id)
  WHERE status = 'active';

CREATE TABLE milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  order_index integer NOT NULL CHECK (order_index >= 0),
  due_at timestamptz,
  required boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT milestones_mission_order_uq UNIQUE (mission_id, order_index)
);

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id uuid NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  order_index integer NOT NULL CHECK (order_index >= 0),
  due_at timestamptz,
  required boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_milestone_order_uq UNIQUE (milestone_id, order_index)
);

CREATE INDEX tasks_due_at_idx
  ON tasks (due_at)
  WHERE due_at IS NOT NULL;

CREATE TABLE task_progress (
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'in_progress', 'done')),
  completed_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, user_id)
);

CREATE INDEX task_progress_user_state_idx
  ON task_progress (user_id, state);

CREATE TABLE focus_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scope text NOT NULL CHECK (scope IN ('personal', 'space', 'mission')),
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  mission_id uuid REFERENCES missions(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  goal text NOT NULL DEFAULT '' CHECK (char_length(goal) <= 500),
  state text NOT NULL DEFAULT 'scheduled'
    CHECK (state IN ('scheduled', 'running', 'paused', 'completed', 'cancelled')),
  planned_start_at timestamptz NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 60 AND 14400),
  started_at timestamptz,
  running_since timestamptz,
  accumulated_seconds integer NOT NULL DEFAULT 0 CHECK (accumulated_seconds >= 0),
  finished_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- ADR correction #2: mission scope stores mission_id only (space_id is NULL);
  -- authorization traverses mission_id -> missions.space_id.
  CONSTRAINT focus_sessions_scope_parent_check CHECK (
    (scope = 'personal' AND space_id IS NULL AND mission_id IS NULL)
    OR (scope = 'space' AND space_id IS NOT NULL AND mission_id IS NULL)
    OR (scope = 'mission' AND mission_id IS NOT NULL AND space_id IS NULL)
  )
);

CREATE INDEX focus_due_idx
  ON focus_sessions (state, planned_start_at);

CREATE INDEX focus_sessions_creator_idx
  ON focus_sessions (creator_id, planned_start_at DESC);

CREATE INDEX focus_sessions_space_idx
  ON focus_sessions (space_id, planned_start_at DESC)
  WHERE space_id IS NOT NULL;

CREATE INDEX focus_sessions_mission_idx
  ON focus_sessions (mission_id, planned_start_at DESC)
  WHERE mission_id IS NOT NULL;

CREATE TABLE session_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CHECK (event_type IN ('created', 'started', 'paused', 'resumed', 'completed', 'cancelled', 'expired')),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  session_version integer NOT NULL CHECK (session_version >= 1),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_events_version_uq UNIQUE (session_id, session_version)
);

CREATE TABLE session_participants (
  session_id uuid NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  completion_state text NOT NULL DEFAULT 'joined'
    CHECK (completion_state IN ('joined', 'left', 'reflected')),
  individual_goal text CHECK (individual_goal IS NULL OR char_length(individual_goal) <= 500),
  reflection_private text CHECK (reflection_private IS NULL OR char_length(reflection_private) <= 2000),
  self_report text
    CHECK (self_report IS NULL OR self_report IN ('completed', 'partial', 'blocked', 'skipped')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);

CREATE INDEX session_participants_user_idx
  ON session_participants (user_id, joined_at DESC);

CREATE TABLE session_attendance_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  CONSTRAINT session_attendance_order_chk CHECK (left_at IS NULL OR left_at >= joined_at)
);

CREATE UNIQUE INDEX session_attendance_open_uq
  ON session_attendance_segments (session_id, user_id)
  WHERE left_at IS NULL;

CREATE INDEX session_attendance_session_user_idx
  ON session_attendance_segments (session_id, user_id, joined_at);

-- =============================================================================
-- 3. Resources, notebooks, and AI
-- =============================================================================

CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scope text NOT NULL CHECK (scope IN ('personal', 'space')),
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  -- Copy-on-share provenance per ADR-004 (never mutate personal record into space scope).
  source_provenance_resource_id uuid REFERENCES resources(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('pdf', 'link', 'image')),
  source_url text CHECK (source_url IS NULL OR source_url ~ '^https?://'),
  lifecycle text NOT NULL DEFAULT 'pending_upload'
    CHECK (lifecycle IN ('pending_upload', 'scanning', 'processing', 'ready', 'rejected', 'deleted')),
  -- FK to resource_versions(id) added after resource_versions table is created.
  current_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT resource_scope_check CHECK (
    (scope = 'personal' AND space_id IS NULL)
    OR (scope = 'space' AND space_id IS NOT NULL)
  ),
  CONSTRAINT resource_link_url_chk CHECK (kind <> 'link' OR source_url IS NOT NULL)
);

CREATE INDEX resources_uploader_lifecycle_idx
  ON resources (uploader_id, lifecycle);

CREATE INDEX resources_space_lifecycle_idx
  ON resources (space_id, lifecycle)
  WHERE space_id IS NOT NULL;

CREATE TABLE resource_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
  version_num integer NOT NULL CHECK (version_num >= 1),
  storage_key text UNIQUE,
  mime text NOT NULL CHECK (char_length(mime) BETWEEN 1 AND 128),
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'pending_upload'
    CHECK (state IN ('pending_upload', 'scanning', 'processing', 'ready', 'rejected', 'deleted')),
  page_count integer CHECK (page_count IS NULL OR page_count >= 0),
  extraction_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT resource_versions_num_uq UNIQUE (resource_id, version_num)
);

CREATE INDEX resource_versions_resource_state_idx
  ON resource_versions (resource_id, state);

-- Resolve deferred circular FKs cleanly.
ALTER TABLE profiles
  ADD CONSTRAINT profiles_avatar_resource_fk
  FOREIGN KEY (avatar_resource_id) REFERENCES resources(id) ON DELETE SET NULL;

ALTER TABLE resources
  ADD CONSTRAINT resources_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES resource_versions(id) ON DELETE SET NULL;

CREATE TABLE mission_resources (
  mission_id uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mission_id, resource_id)
);

CREATE TABLE session_resources (
  session_id uuid NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, resource_id)
);

CREATE TABLE resource_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES resource_versions(id) ON DELETE RESTRICT,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  page_start integer CHECK (page_start IS NULL OR page_start >= 1),
  page_end integer CHECK (page_end IS NULL OR page_end >= 1),
  char_start integer CHECK (char_start IS NULL OR char_start >= 0),
  char_end integer CHECK (char_end IS NULL OR char_end >= 0),
  heading text,
  text text NOT NULL,
  text_search tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(heading, '') || ' ' || text)
  ) STORED,
  -- ADR-012: D=384 for local deterministic adapter; embedding_model_id in unique key enables safe swaps.
  embedding vector(384) NOT NULL,
  embedding_model_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT resource_chunks_version_idx_model_uq UNIQUE (version_id, chunk_index, embedding_model_id),
  CONSTRAINT resource_chunks_page_range_chk CHECK (page_start IS NULL OR page_end IS NULL OR page_start <= page_end),
  CONSTRAINT resource_chunks_char_range_chk CHECK (char_start IS NULL OR char_end IS NULL OR char_start <= char_end)
);

CREATE INDEX chunks_by_version
  ON resource_chunks (version_id, chunk_index);

CREATE INDEX chunks_text_search_gin_idx
  ON resource_chunks USING gin (text_search);

CREATE TABLE private_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES resources(id) ON DELETE SET NULL,
  page_number integer CHECK (page_number IS NULL OR page_number >= 1),
  mission_id uuid REFERENCES missions(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) <= 20000),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX private_notes_author_resource_idx
  ON private_notes (author_id, resource_id);

CREATE TABLE notebooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scope text NOT NULL CHECK (scope IN ('personal', 'space')),
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notebooks_scope_parent_check CHECK (
    (scope = 'personal' AND space_id IS NULL)
    OR (scope = 'space' AND space_id IS NOT NULL)
  )
);

CREATE INDEX notebooks_owner_idx
  ON notebooks (owner_id, updated_at DESC);

CREATE INDEX notebooks_space_idx
  ON notebooks (space_id, updated_at DESC)
  WHERE space_id IS NOT NULL;

CREATE TABLE notebook_resources (
  notebook_id uuid NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
  pinned_version_id uuid REFERENCES resource_versions(id) ON DELETE RESTRICT,
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notebook_id, resource_id)
);

CREATE TABLE ai_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- ADR correction #1: nullable for StudyBuddy threads before a notebook exists.
  notebook_id uuid REFERENCES notebooks(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('qa', 'buddy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_threads_purpose_notebook_chk CHECK (
    (purpose = 'qa' AND notebook_id IS NOT NULL) OR purpose = 'buddy'
  )
);

CREATE INDEX ai_threads_owner_purpose_idx
  ON ai_threads (owner_id, purpose, created_at DESC);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('ingest', 'ai_answer', 'export', 'delete')),
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  input_refs jsonb NOT NULL DEFAULT '{}'::jsonb,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  lease_until timestamptz,
  worker_id text,
  error_code text,
  reserved_cost_units integer NOT NULL DEFAULT 0 CHECK (reserved_cost_units >= 0),
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX jobs_state_lease_idx
  ON jobs (state, lease_until);

CREATE INDEX jobs_requester_state_idx
  ON jobs (requested_by, state, created_at DESC);

CREATE TABLE ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES ai_threads(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  answer_status text
    CHECK (answer_status IS NULL OR answer_status IN ('grounded', 'abstained', 'failed')),
  model_id text,
  prompt_version text,
  job_id uuid UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_messages_thread_created_idx
  ON ai_messages (thread_id, created_at);

CREATE TABLE ai_citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
  chunk_id uuid NOT NULL REFERENCES resource_chunks(id) ON DELETE RESTRICT,
  version_id uuid NOT NULL REFERENCES resource_versions(id) ON DELETE RESTRICT,
  page_range text,
  excerpt_hash text NOT NULL CHECK (excerpt_hash ~ '^[a-f0-9]{64}$'),
  ordinal integer NOT NULL CHECK (ordinal >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_citations_message_ordinal_uq UNIQUE (message_id, ordinal)
);

CREATE INDEX ai_citations_version_idx
  ON ai_citations (version_id);

CREATE TABLE usage_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE RESTRICT,
  provider_model text NOT NULL,
  operation text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  reserved_units integer NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  actual_units integer NOT NULL DEFAULT 0 CHECK (actual_units >= 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'settled', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX usage_ledger_user_created_idx
  ON usage_ledger (user_id, created_at DESC);

CREATE TABLE buddy_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 120),
  value_json jsonb NOT NULL,
  source_ref text,
  consent_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  CONSTRAINT buddy_memory_user_key_uq UNIQUE (user_id, key)
);

CREATE TABLE buddy_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (char_length(action_type) BETWEEN 1 AND 80),
  input_json jsonb NOT NULL,
  expected_version integer CHECK (expected_version IS NULL OR expected_version >= 1),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'applied', 'rejected', 'expired')),
  result_ref jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX buddy_proposals_user_status_idx
  ON buddy_proposals (user_id, status, expires_at);

-- =============================================================================
-- 4. Security, moderation, audit, and infrastructure
-- =============================================================================

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_type text NOT NULL CHECK (target_type IN ('user', 'message', 'space')),
  target_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  context_note text CHECK (context_note IS NULL OR char_length(context_note) <= 2000),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed')),
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  resolution_reason text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX reports_status_created_idx
  ON reports (status, created_at);

CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  moderator_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  report_id uuid REFERENCES reports(id) ON DELETE RESTRICT,
  action_type text NOT NULL CHECK (char_length(action_type) BETWEEN 1 AND 80),
  target_type text NOT NULL CHECK (char_length(target_type) BETWEEN 1 AND 80),
  target_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
  before_state_minimal jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_state_minimal jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX moderation_actions_target_idx
  ON moderation_actions (target_type, target_id, created_at DESC);

CREATE TABLE appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action_id uuid NOT NULL REFERENCES moderation_actions(id) ON DELETE RESTRICT,
  explanation text NOT NULL CHECK (char_length(explanation) BETWEEN 1 AND 2000),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'reviewed')),
  resolution text,
  reviewer_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX appeals_state_created_idx
  ON appeals (state, created_at);

-- Append-only restricted audit log (enforce INSERT/SELECT-only DB role grants in prod).
-- ADR correction #3: normalized target_type, target_id columns.
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 120),
  target_type text NOT NULL CHECK (char_length(target_type) BETWEEN 1 AND 80),
  target_id uuid,
  scope_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_target_idx
  ON audit_log (target_type, target_id, created_at DESC);

CREATE INDEX audit_log_actor_idx
  ON audit_log (actor_id, created_at DESC);

CREATE TABLE idempotency_keys (
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (char_length(operation) BETWEEN 1 AND 120),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 255),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  status text NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status integer,
  response_ref jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, operation, key)
);

CREATE INDEX idempotency_keys_expires_idx
  ON idempotency_keys (expires_at);

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (char_length(type) BETWEEN 1 AND 100),
  aggregate_type text NOT NULL CHECK (char_length(aggregate_type) BETWEEN 1 AND 80),
  aggregate_id uuid NOT NULL,
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 120),
  version bigint,
  payload_minimal jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

CREATE INDEX unpublished_outbox_idx
  ON outbox (created_at)
  WHERE published_at IS NULL;

CREATE TABLE analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_pseudonymous text NOT NULL CHECK (char_length(subject_pseudonymous) BETWEEN 1 AND 128),
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 100),
  safe_dimensions jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX analytics_events_type_time_idx
  ON analytics_events (event_type, occurred_at DESC);

CREATE TABLE data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('export', 'delete')),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'processing', 'complete', 'failed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completion_at timestamptz,
  export_object_key text,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX data_requests_user_state_idx
  ON data_requests (user_id, state, requested_at DESC);

-- =============================================================================
-- 5. Attach set_updated_at() triggers to all mutable tables
-- =============================================================================

DO $$
DECLARE
  tbl text;
  mutable_tables text[] := ARRAY[
    'users',
    'profiles',
    'profile_goals',
    'topics',
    'profile_topics',
    'availability_windows',
    'preferences',
    'connections',
    'spaces',
    'space_members',
    'invites',
    'join_requests',
    'channels',
    'channel_reads',
    'messages',
    'push_devices',
    'missions',
    'mission_members',
    'milestones',
    'tasks',
    'task_progress',
    'focus_sessions',
    'session_participants',
    'resources',
    'resource_versions',
    'private_notes',
    'notebooks',
    'ai_threads',
    'jobs',
    'usage_ledger',
    'buddy_memory',
    'buddy_proposals',
    'reports',
    'appeals',
    'data_requests'
  ];
BEGIN
  FOREACH tbl IN ARRAY mutable_tables LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_set_updated_at_trg BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      tbl,
      tbl
    );
  END LOOP;
END;
$$;
