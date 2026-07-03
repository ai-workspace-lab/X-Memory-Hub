-- X Memory Hub — initial schema. Idempotent: safe to run at every boot.
-- Extensions are best-effort here (a non-superuser role may lack privileges;
-- postgresql.svc.plus creates them via init-scripts anyway). pgvector is
-- required; pg_jieba upgrades the lexical signal to proper Chinese
-- segmentation and is picked up automatically when present.
DO $$ BEGIN
  BEGIN CREATE EXTENSION IF NOT EXISTS vector; EXCEPTION WHEN OTHERS THEN NULL; END;
  BEGIN CREATE EXTENSION IF NOT EXISTS pg_jieba; EXCEPTION WHEN OTHERS THEN NULL; END;
  BEGIN CREATE EXTENSION IF NOT EXISTS pg_trgm; EXCEPTION WHEN OTHERS THEN NULL; END;
END $$;

-- The tsv generated column bakes in a ts config chosen at first boot:
-- jiebacfg (中文) when pg_jieba is installed, else english — same detection
-- qmd's bootstrapSchema does. Changing the config later means dropping and
-- re-adding the column (embeddings are unaffected).
DO $$
DECLARE
  cfg text := CASE
    WHEN EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'jiebacfg')
    THEN 'jiebacfg' ELSE 'english' END;
BEGIN
  EXECUTE format($ddl$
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
      tsv         tsvector GENERATED ALWAYS AS
                  (to_tsvector(%L::regconfig, left(title || ' ' || content, 100000))) STORED,
      -- Unconstrained until the embedding dimension is known; the HNSW index
      -- is built lazily once the first embedding lands (see ensureVectorIndex).
      embedding   vector,
      embedding_model text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      active      boolean NOT NULL DEFAULT true,
      UNIQUE (project, hash)
    )
  $ddl$, cfg);
END $$;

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

-- Record which ts config the table was created with (search must match it).
DO $$
DECLARE
  cfg text := CASE
    WHEN EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'jiebacfg')
    THEN 'jiebacfg' ELSE 'english' END;
BEGIN
  INSERT INTO xmh_config (key, value) VALUES ('ts_config', cfg)
  ON CONFLICT (key) DO NOTHING;
END $$;
