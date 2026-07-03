import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

export type Db = NodePgDatabase;

export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 10 });
}

export function createDb(pool: pg.Pool): Db {
  return drizzle(pool);
}

/**
 * Run every drizzle/*.sql file in name order. All statements are written to be
 * idempotent (IF NOT EXISTS), so this is safe at each boot — same approach as
 * qmd's bootstrapSchema.
 */
export async function migrate(pool: pg.Pool): Promise<void> {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await readFile(path.join(dir, file), "utf8");
    await pool.query(sql);
  }
}

/** pgvector literal: '[1,2,3]' */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}
