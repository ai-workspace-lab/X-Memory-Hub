![X Memory Hub promotional poster](./assets/product.png)

[![License](https://img.shields.io/badge/license-not%20declared-6b7280.svg)](https://github.com/ai-workspace-lab/X-Memory-Hub) [![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/) [![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1.svg?logo=postgresql&logoColor=white)](https://www.postgresql.org/) [![MCP](https://img.shields.io/badge/protocol-MCP-7c3aed.svg)](https://modelcontextprotocol.io/)

# X Memory Hub

A lightweight, PostgreSQL-first, MCP-compatible memory hub for AI coding agents.

```
OpenClaw Ext · Claude Code MCP · Codex MCP · OpenCode MCP · XWorkmate Bridge/CLI/App
                                   │
                             X Memory Hub
                          (REST + MCP, one service layer)
                                   │
                        PostgreSQL + pgvector
                                   │
                     AI Gateway / LiteLLM (embeddings)
```

## V1 API (5 capabilities)

| Endpoint | Status | Purpose |
|---|---|---|
| `POST /memories` | ✅ | write a memory (dedup by content hash per project) |
| `POST /search`   | ✅ | hybrid search: tsvector + pgvector cosine, RRF-fused |
| `POST /context`  | M3 | assemble injectable context for a task |
| `GET /projects`  | M3 | aggregate by project |
| `GET /timeline`  | M3 | chronological view |

All endpoints except `GET /healthz` require `Authorization: Bearer $XMH_AUTH_TOKEN`.

Writes never block on embeddings: rows are stored immediately; embeddings are
attempted inline and retried by a backfill loop (`embedding IS NULL`). If the
gateway is down, search degrades to lexical-only.

## Stack

Node.js ≥22 · Fastify · Drizzle/pg · PostgreSQL + pgvector · LiteLLM embeddings

## Local development

Reuses the AI workspace suite already on the machine:

- PostgreSQL: `postgresql.svc.plus` core instance (`127.0.0.1:15432`, pgvector installed)
- Embeddings: LiteLLM gateway (`127.0.0.1:4000`)

```bash
# one-time DB setup (as the instance superuser)
psql -p 15432 -c "CREATE ROLE x_memory_hub LOGIN PASSWORD '...'"
psql -p 15432 -c "CREATE DATABASE x_memory_hub OWNER x_memory_hub"
psql -p 15432 -d x_memory_hub -c "CREATE EXTENSION vector"

cp .env.example .env   # fill in DATABASE_URL / XMH_AUTH_TOKEN / LITELLM_API_KEY
npm install            # or bun install
npm run dev            # http://127.0.0.1:8790
```

Smoke test:

```bash
TOKEN=$(grep XMH_AUTH_TOKEN .env | cut -d= -f2)
curl -s localhost:8790/healthz
curl -s -X POST localhost:8790/memories \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"project":"demo","kind":"project","title":"hello","content":"pgvector hybrid search works"}'
curl -s -X POST localhost:8790/search \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"query":"hybrid search","project":"demo"}'
```

## Roadmap

1. **M1** — skeleton + `/memories` + `/search` ✅
2. **M2** — MCP server + Claude Code integration (dogfooding)
3. **M3** — `/context`, `/projects`, `/timeline`
4. **M4** — OpenClaw extension, Codex/OpenCode MCP configs
5. **M5** — deploy: `setup-x-memory-hub-all-in-one.sh` → install.svc.plus, `memory.svc.plus`
