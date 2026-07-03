-- X Memory Hub — initial schema. Idempotent: safe to run at every boot.
-- pgvector must already be installed in the database (postgresql.svc.plus ships it):
--   CREATE EXTENSION vector;  -- run once as superuser
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS memories (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project     text NOT NULL,
  kind        text NOT NULL DEFAULT 'project'
              CHECK (kind IN ('user', 'feedback', 'project', 'reference')),
  title       text NOT NULL DEFAULT '',
  content     text NOT NULL,
  hash        text NOT NULL,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  source      text NOT NULL DEFAULT 'rest',
  -- Lexical signal. 'english' degrades on Chinese text; the vector signal
  -- carries Chinese queries (same trade-off qmd makes without pg_jieba).
  tsv         tsvector GENERATED ALWAYS AS
              (to_tsvector('english', left(title || ' ' || content, 100000))) STORED,
  -- Unconstrained until the embedding dimension is known; the HNSW index is
  -- built lazily once the first embedding lands (see ensureVectorIndex).
  embedding   vector,
  embedding_model text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (project, hash)
);

CREATE INDEX IF NOT EXISTS memories_tsv_idx ON memories USING gin (tsv);
CREATE INDEX IF NOT EXISTS memories_project_active_idx ON memories (project, active);
CREATE INDEX IF NOT EXISTS memories_created_idx ON memories (created_at DESC);
-- Backfill queue: rows still waiting for an embedding.
CREATE INDEX IF NOT EXISTS memories_embed_pending_idx ON memories (id)
  WHERE active AND embedding IS NULL;

CREATE TABLE IF NOT EXISTS xmh_config (
  key   text PRIMARY KEY,
  value text
);
