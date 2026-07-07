# X-Memory-Hub: Unified Memory Workflow

## Architecture Overview

X-Memory-Hub serves as the central hub for aggregating, indexing, and serving AI agent memory. The workflow consists of three main stages: **Ingestion (Auto Sync)**, **Storage (QMD Schema + pgvector)**, and **Distribution (MCP Server)**.

```mermaid
graph TD
    A[Codex Local Memories<br/>~/.codex/memories] -->|Auto Sync| D(X-Memory-Hub)
    B[Claude Local Memories<br/>~/.claude/projects/*/memory] -->|Auto Sync| D
    C[Antigravity Local Memories<br/>~/.gemini/antigravity] -->|Auto Sync| D
    
    D -->|QMD Schema| E[(PostgreSQL DB<br/>+ pgvector)]
    
    E -->|Search/Retrieve| D
    D -->|MCP Server| F[All AI Workspace Agents]
```

## 1. Ingestion (Auto Sync)
The Auto Sync service (`src/service/autosync.ts`) continuously monitors predefined paths on the local file system. It relies on `chokidar` for efficient file watching.

- **Codex**: Watches `~/.codex/memories/**/*.md`. Tagged with project `codex-memories`.
- **Claude**: Watches `~/.claude/projects/*/memory/**/*.md`. Extracts project name from the path.
- **Antigravity**: Watches `~/.gemini/antigravity/knowledge/**/*.md`. Tagged with project `antigravity`.

When a file is modified, the service reads its content and pushes it to `MemoryService`. Unchanged content is gracefully ignored using `hash` deduplication (`ON CONFLICT (project, hash)`).

## 2. Storage & Indexing (QMD -> PG DB)
X-Memory-Hub follows the **QMD** design philosophy, separating memory writes from the slower process of generating embeddings.

- **Storage**: Memories are immediately persisted in the PostgreSQL `memories` table.
- **Vector Embedding**: If possible, text is embedded synchronously. If the gateway fails, an asynchronous backfill loop (`src/embedding.ts`) picks up the missing embeddings and calculates vectors using the AI Gateway.
- **Search**: `MemoryService` performs hybrid searches, fusing exact lexical matching (`tsvector`) with semantic matching (`pgvector` cosine similarity) via Reciprocal Rank Fusion (RRF).

## 3. Distribution (MCP Server)
To complete the loop, X-Memory-Hub provides an implementation of the Model Context Protocol (MCP) in `src/mcp.ts`.

All agents in the AI workspace can configure X-Memory-Hub as an MCP tool server. Through the standard `xmh_search` tool, agents can query across the shared memories originally authored by Codex, Claude, or Antigravity, breaking down memory silos.
