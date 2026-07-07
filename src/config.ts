import fs from "node:fs";
import yaml from "yaml";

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

function loadSyncPaths(): string[] {
  const yamlPath = process.env.XMH_SYNC_PATHS_FILE ?? "sync-paths.yaml";
  let paths: string[] = [];
  
  try {
    if (fs.existsSync(yamlPath)) {
      const content = fs.readFileSync(yamlPath, "utf-8");
      const parsed = yaml.parse(content);
      if (parsed && Array.isArray(parsed.paths)) {
        paths = parsed.paths;
      }
    }
  } catch (err) {
    console.warn(`[config] Failed to load sync paths from ${yamlPath}: ${err}`);
  }

  if (paths.length === 0) {
    paths = [
      "${HOME}/.codex/memories/**/*.md",
      "${HOME}/.claude/projects/*/memory/**/*.md",
      "${HOME}/.gemini/config/AGENTS.md",
      "${HOME}/.gemini/config/skills/**/*.md",
      "${HOME}/workspaces/*/.agents/AGENTS.md",
    ];
  }

  const home = process.env.HOME || "";
  return paths.map(p => p.replace(/\$\{HOME\}/g, home).trim());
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
    syncPaths: loadSyncPaths(),
  };
}
