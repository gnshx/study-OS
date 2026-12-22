-- StudyOS ecosystem modules migration (Radar, Skill Exchange, Knowledge Studio,
-- Research Lab, and Concept Mastery).
-- Additive migration on top of 0001_initial_schema.sql and 0002_hardening.sql.
-- NOTE: Executed inside a transaction by db/src/migrate.ts; do not add BEGIN/COMMIT here.

-- =============================================================================
-- 1. Study Radar (opt-in active presence beacons)
-- =============================================================================
CREATE TABLE radar_presence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_label text NOT NULL CHECK (char_length(topic_label) BETWEEN 1 AND 120),
  topic_slug text NOT NULL CHECK (char_length(topic_slug) BETWEEN 1 AND 80),
  mode text NOT NULL
    CHECK (mode IN ('silent_cowork', 'active_discussion', 'exam_prep', 'research')),
  focus_session_id uuid REFERENCES focus_sessions(id) ON DELETE SET NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 280),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT radar_presence_user_uq UNIQUE (user_id)
);

CREATE INDEX radar_presence_expires_topic_idx
  ON radar_presence (expires_at, topic_slug);

-- =============================================================================
-- 2. Skill Exchange (peer teach/learn offers)
-- =============================================================================
CREATE TABLE skill_exchange_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('teach', 'learn')),
  topic_slug text NOT NULL CHECK (char_length(topic_slug) BETWEEN 1 AND 80),
  topic_label text NOT NULL CHECK (char_length(topic_label) BETWEEN 1 AND 120),
  level text NOT NULL CHECK (level IN ('beginner', 'intermediate', 'advanced')),
  note text CHECK (note IS NULL OR char_length(note) <= 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skill_exchange_user_kind_topic_uq UNIQUE (user_id, kind, topic_slug)
);

CREATE INDEX skill_exchange_kind_topic_idx
  ON skill_exchange_entries (kind, topic_slug);

-- =============================================================================
-- 3. Knowledge Studio (grounded artifacts & SM-2 flashcard reviews)
-- =============================================================================
CREATE TABLE study_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notebook_id uuid NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL
    CHECK (kind IN ('summary', 'flashcards', 'quiz', 'mind_map', 'study_guide')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content_json jsonb NOT NULL,
  source_version_ids uuid[] NOT NULL DEFAULT '{}',
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX study_artifacts_notebook_created_idx
  ON study_artifacts (notebook_id, created_at DESC);

CREATE TABLE flashcard_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artifact_id uuid NOT NULL REFERENCES study_artifacts(id) ON DELETE CASCADE,
  card_index integer NOT NULL CHECK (card_index >= 0),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ease_factor numeric(4,2) NOT NULL DEFAULT 2.50 CHECK (ease_factor >= 1.30),
  interval_days integer NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  repetitions integer NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  due_at timestamptz NOT NULL DEFAULT now(),
  last_rating text
    CHECK (last_rating IS NULL OR last_rating IN ('again', 'hard', 'good', 'easy')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT flashcard_reviews_artifact_card_user_uq UNIQUE (artifact_id, card_index, user_id)
);

CREATE INDEX flashcard_reviews_user_due_idx
  ON flashcard_reviews (user_id, due_at);

-- =============================================================================
-- 4. Research Lab (projects, papers, hypotheses, and experiments)
-- =============================================================================
CREATE TABLE research_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 4000),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'published', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX research_projects_owner_updated_idx
  ON research_projects (owner_id, updated_at DESC);

CREATE INDEX research_projects_space_idx
  ON research_projects (space_id);

CREATE TABLE research_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  authors text NOT NULL DEFAULT '' CHECK (char_length(authors) <= 1000),
  year integer CHECK (year IS NULL OR (year >= 1900 AND year <= 2100)),
  venue text CHECK (venue IS NULL OR char_length(venue) <= 200),
  doi_or_arxiv text CHECK (doi_or_arxiv IS NULL OR char_length(doi_or_arxiv) <= 160),
  methodology text NOT NULL DEFAULT '' CHECK (char_length(methodology) <= 4000),
  key_findings text NOT NULL DEFAULT '' CHECK (char_length(key_findings) <= 4000),
  limitations text NOT NULL DEFAULT '' CHECK (char_length(limitations) <= 4000),
  status text NOT NULL DEFAULT 'to_read'
    CHECK (status IN ('to_read', 'reading', 'synthesized')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX research_papers_project_created_idx
  ON research_papers (project_id, created_at DESC);

CREATE TABLE research_hypotheses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  statement text NOT NULL CHECK (char_length(statement) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'testing', 'supported', 'refuted', 'inconclusive')),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX research_hypotheses_project_idx
  ON research_hypotheses (project_id, updated_at DESC);

CREATE TABLE research_experiments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  hypothesis_id uuid REFERENCES research_hypotheses(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'running', 'completed', 'failed')),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX research_experiments_project_idx
  ON research_experiments (project_id, updated_at DESC);

-- =============================================================================
-- 5. Concept Mastery (evidence-based personal understanding tracker)
-- =============================================================================
CREATE TABLE concept_mastery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_slug text NOT NULL CHECK (char_length(topic_slug) BETWEEN 1 AND 80),
  concept_label text NOT NULL CHECK (char_length(concept_label) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'not_assessed'
    CHECK (status IN ('not_assessed', 'needs_practice', 'partial', 'understood')),
  evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count >= 0),
  correct_count integer NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  misconception_note text CHECK (misconception_note IS NULL OR char_length(misconception_note) <= 1000),
  last_assessed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT concept_mastery_user_topic_concept_uq UNIQUE (user_id, topic_slug, concept_label),
  CONSTRAINT concept_mastery_correct_lte_evidence_chk CHECK (correct_count <= evidence_count)
);

CREATE INDEX concept_mastery_user_status_idx
  ON concept_mastery (user_id, status);

-- =============================================================================
-- 6. Attach set_updated_at() triggers to mutable ecosystem tables
-- =============================================================================
DO $$
DECLARE
  tbl text;
  mutable_tables text[] := ARRAY[
    'study_artifacts',
    'flashcard_reviews',
    'research_projects',
    'research_hypotheses',
    'research_experiments',
    'concept_mastery'
  ];
BEGIN
  FOREACH tbl IN ARRAY mutable_tables LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      tbl || '_set_updated_at_trg',
      tbl
    );
  END LOOP;
END;
$$;
