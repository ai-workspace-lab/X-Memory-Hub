import fs from "node:fs";
import readline from "node:readline";
import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db/client.js";
import { MemoryService } from "../src/service/memories.js";
import { Embedder } from "../src/embedding.js";

async function runImport() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("Usage: bun run scripts/import.ts <backup-file.jsonl>");
    process.exit(1);
  }

  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl);
  const embedder = new Embedder(pool, cfg);
  const service = new MemoryService(pool, embedder);
  await service.init();

  let imported = 0;
  let deduped = 0;

  const fileStream = fs.createReadStream(filePath);
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  console.log(`Starting import from ${filePath}...`);

  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const memory = JSON.parse(line);
      const res = await service.create({
        project: memory.project,
        title: memory.title,
        content: memory.content,
        kind: memory.kind || "reference",
        source: memory.source || "import",
        metadata: memory.metadata,
      });

      if (res.deduped) {
        deduped++;
      } else {
        imported++;
      }
    } catch (err) {
      console.error("Failed to import line:", err);
    }
  }

  console.log(`Import complete! Imported: ${imported}, Deduped/Skipped: ${deduped}`);
  
  await pool.end();
}

runImport().catch(console.error);
