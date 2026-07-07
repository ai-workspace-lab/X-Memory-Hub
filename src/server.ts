import Fastify from "fastify";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db/client.js";
import { Embedder } from "./embedding.js";
import { MemoryService, type CreateMemoryInput, type SearchInput } from "./service/memories.js";
import { AutoSyncService } from "./service/autosync.js";

const KINDS = ["user", "feedback", "project", "reference"] as const;

async function main() {
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl);
  await migrate(pool);

  const embedder = new Embedder(pool, cfg);
  const service = new MemoryService(pool, embedder);
  await service.init();
  const backfill = embedder.startBackfillLoop();
  
  const autosync = new AutoSyncService(cfg, service);
  autosync.start();

  const app = Fastify({ logger: true });

  // Bearer auth on everything except /healthz.
  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/healthz") return;
    const auth = req.headers.authorization ?? "";
    if (auth !== `Bearer ${cfg.authToken}`) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.get("/healthz", async () => {
    const h = await service.health();
    return { status: "ok", ...h };
  });

  app.post<{ Body: CreateMemoryInput }>(
    "/memories",
    {
      schema: {
        body: {
          type: "object",
          required: ["project", "content"],
          properties: {
            project: { type: "string", minLength: 1 },
            content: { type: "string", minLength: 1 },
            kind: { type: "string", enum: [...KINDS] },
            title: { type: "string" },
            metadata: { type: "object" },
            source: { type: "string" },
          },
        },
      },
    },
    async (req) => service.create(req.body),
  );

  app.post<{ Body: SearchInput }>(
    "/search",
    {
      schema: {
        body: {
          type: "object",
          required: ["query"],
          properties: {
            query: { type: "string", minLength: 1 },
            project: { type: "string" },
            kind: { type: "string", enum: [...KINDS] },
            limit: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
      },
    },
    async (req) => ({ results: await service.search(req.body) }),
  );

  const shutdown = async () => {
    clearInterval(backfill);
    await autosync.stop();
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ port: cfg.port, host: cfg.host });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
