import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db/client.js";
import { Embedder } from "./embedding.js";
import { MemoryService, type MemoryKind } from "./service/memories.js";

async function main() {
  const cfg = loadConfig();
  const pool = createPool(cfg.databaseUrl);
  await migrate(pool);

  const embedder = new Embedder(pool, cfg);
  const memoryService = new MemoryService(pool, embedder);
  await memoryService.init();

  const server = new Server(
    {
      name: "x-memory-hub",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "xmh_search",
          description: "Search across all AI agent memories stored in X-Memory-Hub using hybrid search (lexical + semantic).",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "The search query." },
              project: { type: "string", description: "Optional project filter (e.g. codex-memories, claude-xyz)." },
              limit: { type: "number", description: "Max results to return (default 10)." },
            },
            required: ["query"],
          },
        },
        {
          name: "xmh_store",
          description: "Store a new memory or update an existing one in X-Memory-Hub.",
          inputSchema: {
            type: "object",
            properties: {
              project: { type: "string", description: "The project this memory belongs to." },
              title: { type: "string", description: "A short title for the memory." },
              content: { type: "string", description: "The memory content (markdown supported)." },
              kind: { 
                type: "string", 
                enum: ["user", "feedback", "project", "reference"],
                description: "The kind of memory."
              },
            },
            required: ["project", "title", "content"],
          },
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      if (request.params.name === "xmh_search") {
        const { query, project, limit } = request.params.arguments as any;
        const results = await memoryService.search({ query, project, limit: limit ?? 10 });
        
        return {
          content: [
            {
              type: "text",
              text: results.length === 0 
                ? "No memories found." 
                : JSON.stringify(results, null, 2),
            },
          ],
        };
      }

      if (request.params.name === "xmh_store") {
        const { project, title, content, kind } = request.params.arguments as any;
        const result = await memoryService.create({
          project,
          title,
          content,
          kind: (kind as MemoryKind) ?? "reference",
          source: "mcp",
        });

        return {
          content: [
            {
              type: "text",
              text: `Memory stored successfully. ID: ${result.id}, Deduped: ${result.deduped}`,
            },
          ],
        };
      }

      throw new Error(`Unknown tool: ${request.params.name}`);
    } catch (err: any) {
      return {
        content: [
          {
            type: "text",
            text: `Error: ${err.message}`,
          },
        ],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("X-Memory-Hub MCP Server running on stdio");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
