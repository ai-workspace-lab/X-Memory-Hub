/**
 * Service layer — the single implementation behind both REST routes and the
 * MCP tools (M2). Hybrid search follows qmd's memory-store.ts: lexical
 * (tsvector) and semantic (pgvector cosine) candidate lists fused with
 * Reciprocal Rank Fusion.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Embedder } from "../embedding.js";
import { toVectorLiteral } from "../db/client.js";

export type MemoryKind = "user" | "feedback" | "project" | "reference";

export interface CreateMemoryInput {
  project: string;
  content: string;
  kind?: MemoryKind;
  title?: string;
  metadata?: Record<string, unknown>;
  source?: string;
}

export interface SearchInput {
  query: string;
  project?: string;
  kind?: MemoryKind;
  limit?: number;
}

export interface SearchResult {
  id: number;
  project: string;
  kind: MemoryKind;
  title: string;
  content: string;
  metadata: Record<string, unknown>;
  score: number;
  lexRank: number | null;
  vecRank: number | null;
  createdAt: string;
}

const RRF_K = 60;
const SNIPPET_CHARS = 600;
const CANDIDATE_LIMIT = 50;

export class MemoryService {
  /** ts config the memories.tsv column was created with (jiebacfg or english). */
  private tsConfig = "english";

  constructor(
    private pool: pg.Pool,
    private embedder: Embedder,
  ) {}

  /** Read the ts config recorded by the boot migration; call once at startup. */
  async init(): Promise<void> {
    const { rows } = await this.pool.query<{ value: string }>(
      `SELECT value FROM xmh_config WHERE key = 'ts_config'`,
    );
    if (rows[0]?.value) this.tsConfig = rows[0].value;
  }

  async create(input: CreateMemoryInput): Promise<{ id: number; deduped: boolean; embedded: boolean }> {
    const hash = createHash("sha256").update(input.content).digest("hex");
    const { rows } = await this.pool.query<{ id: string; inserted: boolean }>(
      `INSERT INTO memories (project, kind, title, content, hash, metadata, source)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (project, hash)
       DO UPDATE SET kind = EXCLUDED.kind,
                     title = EXCLUDED.title,
                     metadata = EXCLUDED.metadata,
                     updated_at = now(),
                     active = true
       RETURNING id, (xmax = 0) AS inserted`,
      [
        input.project,
        input.kind ?? "project",
        input.title ?? "",
        input.content,
        hash,
        JSON.stringify(input.metadata ?? {}),
        input.source ?? "rest",
      ],
    );
    const row = rows[0]!;

    // Try to embed right away; the backfill loop retries on failure.
    let embedded = false;
    const emb = (await this.embedder.embed([`${input.title ?? ""}\n${input.content}`.trim()]))?.[0];
    if (emb) {
      await this.pool.query(`UPDATE memories SET embedding = $1::vector WHERE id = $2`, [
        toVectorLiteral(emb),
        row.id,
      ]);
      embedded = true;
    }
    return { id: Number(row.id), deduped: !row.inserted, embedded };
  }

  async search(input: SearchInput): Promise<SearchResult[]> {
    const limit = input.limit ?? 10;
    const filters: string[] = ["m.active"];
    const params: unknown[] = [];
    if (input.project) {
      params.push(input.project);
      filters.push(`m.project = $${params.length}`);
    }
    if (input.kind) {
      params.push(input.kind);
      filters.push(`m.kind = $${params.length}`);
    }
    const where = filters.join(" AND ");

    // Signal 1 — lexical, using the same ts config the tsv column was built with.
    const lexParams = [...params, this.tsConfig, input.query];
    const cfgIdx = lexParams.length - 1;
    const lex = await this.pool.query<{ id: string }>(
      `SELECT m.id FROM memories m
       WHERE ${where} AND m.tsv @@ websearch_to_tsquery($${cfgIdx}::regconfig, $${lexParams.length})
       ORDER BY ts_rank_cd(m.tsv, websearch_to_tsquery($${cfgIdx}::regconfig, $${lexParams.length})) DESC
       LIMIT ${CANDIDATE_LIMIT}`,
      lexParams,
    );
    const lexRank = new Map<string, number>();
    lex.rows.forEach((r, i) => lexRank.set(r.id, i + 1));

    // Signal 2 — semantic (skipped if the gateway can't embed the query).
    const vecRank = new Map<string, number>();
    const qEmb = (await this.embedder.embed([input.query]))?.[0];
    if (qEmb) {
      const vecParams = [...params, toVectorLiteral(qEmb)];
      const vec = await this.pool.query<{ id: string }>(
        `SELECT m.id FROM memories m
         WHERE ${where} AND m.embedding IS NOT NULL
         ORDER BY m.embedding <=> $${vecParams.length}::vector
         LIMIT ${CANDIDATE_LIMIT}`,
        vecParams,
      );
      vec.rows.forEach((r, i) => vecRank.set(r.id, i + 1));
    }

    // Reciprocal Rank Fusion.
    const fused = new Map<string, number>();
    for (const ranking of [lexRank, vecRank]) {
      for (const [id, rank] of ranking) {
        fused.set(id, (fused.get(id) ?? 0) + 1 / (RRF_K + rank));
      }
    }
    if (fused.size === 0) return [];
    const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);

    const { rows } = await this.pool.query<{
      id: string;
      project: string;
      kind: MemoryKind;
      title: string;
      content: string;
      metadata: Record<string, unknown>;
      created_at: string;
    }>(
      `SELECT id, project, kind, title, content, metadata, created_at
       FROM memories WHERE id = ANY($1)`,
      [ranked.map(([id]) => id)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));

    return ranked.flatMap(([id, score]) => {
      const row = byId.get(id);
      if (!row) return [];
      return [
        {
          id: Number(row.id),
          project: row.project,
          kind: row.kind,
          title: row.title,
          content:
            row.content.length > SNIPPET_CHARS
              ? row.content.slice(0, SNIPPET_CHARS) + "…"
              : row.content,
          metadata: row.metadata,
          score,
          lexRank: lexRank.get(id) ?? null,
          vecRank: vecRank.get(id) ?? null,
          createdAt: row.created_at,
        },
      ];
    });
  }

  async health(): Promise<{ memories: number; pendingEmbeddings: number }> {
    const { rows } = await this.pool.query<{ total: string; pending: string }>(
      `SELECT count(*) FILTER (WHERE active) AS total,
              count(*) FILTER (WHERE active AND embedding IS NULL) AS pending
       FROM memories`,
    );
    return {
      memories: Number(rows[0]?.total ?? 0),
      pendingEmbeddings: Number(rows[0]?.pending ?? 0),
    };
  }
}
