import fs from "node:fs";
import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db/client.js";

async function runExport() {
  const filePath = process.argv[2] || "memories-backup.jsonl";
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl);

  console.log(`Starting export to ${filePath}...`);
  const stream = fs.createWriteStream(filePath, { flags: "w" });

  try {
    // Export all active memories, excluding embeddings to save space.
    // Embeddings will be re-generated on import.
    const { rows } = await pool.query(
      `SELECT project, kind, title, content, metadata, source, created_at 
       FROM memories 
       WHERE active = true 
       ORDER BY id ASC`
    );

    let count = 0;
    for (const row of rows) {
      stream.write(JSON.stringify(row) + "\n");
      count++;
    }

    console.log(`Export complete! Successfully wrote ${count} memories.`);
  } catch (err) {
    console.error("Failed to export memories:", err);
  } finally {
    stream.end();
    await pool.end();
  }
}

runExport().catch(console.error);
