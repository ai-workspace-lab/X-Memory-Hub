export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  authToken: string;
  litellmBaseUrl: string;
  litellmApiKey: string;
  embedModel: string;
  /** Backfill loop interval for rows missing embeddings (ms). */
  backfillIntervalMs: number;
  /** Glob patterns or paths for local memories auto-sync */
  syncPaths: string[];
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export function loadConfig(): Config {
  return {
    port: Number(process.env.PORT ?? 8790),
    host: process.env.HOST ?? "127.0.0.1",
    databaseUrl: required("DATABASE_URL"),
    authToken: required("XMH_AUTH_TOKEN"),
    litellmBaseUrl: process.env.LITELLM_BASE_URL ?? "http://127.0.0.1:4000",
    litellmApiKey: process.env.LITELLM_API_KEY ?? "",
    embedModel: process.env.XMH_EMBED_MODEL ?? "text-embedding-3-small",
    backfillIntervalMs: Number(process.env.XMH_BACKFILL_INTERVAL_MS ?? 30_000),
    syncPaths: process.env.XMH_SYNC_PATHS
      ? process.env.XMH_SYNC_PATHS.split(",").map((p) => p.trim())
      : [
          // Codex memories
          `${process.env.HOME}/.codex/memories/**/*.md`,
          // Claude memories
          `${process.env.HOME}/.claude/projects/*/memory/**/*.md`,
          // Antigravity (Gemini) Explicit Memories (Rules & Skills)
          `${process.env.HOME}/.gemini/config/AGENTS.md`,
          `${process.env.HOME}/.gemini/config/skills/**/*.md`,
          // Antigravity Workspace Rules
          `${process.env.HOME}/workspaces/*/.agents/AGENTS.md`,
        ],
  };
}
