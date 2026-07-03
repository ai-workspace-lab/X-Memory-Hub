/**
 * Embedding via the AI workspace LiteLLM gateway (/v1/embeddings).
 *
 * Writes never block on this: memories are stored first, embeddings are
 * attempted immediately and retried by a backfill loop for rows where
 * `embedding IS NULL`. A gateway outage or a misregistered model id therefore
 * degrades search to lexical-only instead of failing writes.
 */
import type pg from "pg";
import type { Config } from "./config.js";
import { toVectorLiteral } from "./db/client.js";

export class Embedder {
  private indexEnsured = false;

  constructor(
    private pool: pg.Pool,
    private cfg: Config,
  ) {}

  /** Returns one embedding per input, or null if the gateway call failed. */
  async embed(texts: string[]): Promise<number[][] | null> {
    try {
      const res = await fetch(`${this.cfg.litellmBaseUrl}/v1/embeddings`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.cfg.litellmApiKey}`,
        },
        body: JSON.stringify({ model: this.cfg.embedModel, input: texts }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        console.warn(`[embed] gateway ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const json = (await res.json()) as { data: { index: number; embedding: number[] }[] };
      const out: number[][] = new Array(texts.length);
      for (const d of json.data) out[d.index] = d.embedding;
      return out;
    } catch (err) {
      console.warn(`[embed] gateway unreachable: ${String(err)}`);
      return null;
    }
  }

  /** Embed rows still missing a vector. Returns how many rows were updated. */
  async backfillPending(batchSize = 16): Promise<number> {
    const { rows } = await this.pool.query<{ id: string; title: string; content: string }>(
      `SELECT id, title, content FROM memories
       WHERE active AND embedding IS NULL
       ORDER BY id LIMIT $1`,
      [batchSize],
    );
    if (rows.length === 0) return 0;

    const embeddings = await this.embed(rows.map((r) => `${r.title}\n${r.content}`.trim()));
    if (!embeddings) return 0;

    let updated = 0;
    for (let i = 0; i < rows.length; i++) {
      const emb = embeddings[i];
      if (!emb) continue;
      await this.pool.query(
        `UPDATE memories SET embedding = $1::vector, embedding_model = $2 WHERE id = $3`,
        [toVectorLiteral(emb), this.cfg.embedModel, rows[i]!.id],
      );
      updated++;
    }
    const dim = embeddings.find(Boolean)?.length;
    if (dim) await this.ensureVectorIndex(dim);
    return updated;
  }

  /**
   * Once the embedding dimension is known, fix the column type and build the
   * HNSW cosine index. Best-effort (qmd's ensureVectorIndex): exact <=> search
   * works without it.
   */
  private async ensureVectorIndex(dim: number): Promise<void> {
    if (this.indexEnsured) return;
    const { rows } = await this.pool.query<{ value: string }>(
      `SELECT value FROM xmh_config WHERE key = 'vector_dim'`,
    );
    if (rows[0]?.value === String(dim)) {
      this.indexEnsured = true;
      return;
    }
    try {
      await this.pool.query(`ALTER TABLE memories ALTER COLUMN embedding TYPE vector(${dim})`);
      await this.pool.query(
        `CREATE INDEX IF NOT EXISTS memories_embedding_hnsw_idx
         ON memories USING hnsw (embedding vector_cosine_ops)`,
      );
      await this.pool.query(
        `INSERT INTO xmh_config (key, value) VALUES ('vector_dim', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [String(dim)],
      );
      this.indexEnsured = true;
      console.log(`[embed] HNSW index ready (dim=${dim})`);
    } catch (err) {
      console.warn(`[embed] ensureVectorIndex failed (search stays exact): ${String(err)}`);
    }
  }

  startBackfillLoop(): NodeJS.Timeout {
    const tick = async () => {
      try {
        const n = await this.backfillPending();
        if (n > 0) console.log(`[embed] backfilled ${n} embeddings`);
      } catch (err) {
        console.warn(`[embed] backfill error: ${String(err)}`);
      }
    };
    void tick();
    return setInterval(tick, this.cfg.backfillIntervalMs);
  }
}
