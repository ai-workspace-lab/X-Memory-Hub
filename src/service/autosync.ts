import fs from "node:fs/promises";
import path from "node:path";
import { FSWatcher, watch } from "chokidar";
import type { Config } from "../config.js";
import type { MemoryService } from "./memories.js";

export class AutoSyncService {
  private watcher: FSWatcher | null = null;

  constructor(
    private cfg: Config,
    private memoryService: MemoryService,
  ) {}

  public start() {
    if (!this.cfg.syncPaths || this.cfg.syncPaths.length === 0) {
      console.log("[autosync] No sync paths configured, skipping auto-sync.");
      return;
    }

    console.log(`[autosync] Watching paths: ${this.cfg.syncPaths.join(", ")}`);
    this.watcher = watch(this.cfg.syncPaths, {
      ignored: /(^|[\/\\])\../, // ignore dotfiles
      persistent: true,
      ignoreInitial: false,
    });

    this.watcher
      .on("add", (filePath: string) => this.syncFile(filePath))
      .on("change", (filePath: string) => this.syncFile(filePath))
      .on("error", (error: unknown) => console.warn(`[autosync] Watcher error: ${error}`));
  }

  public async stop() {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private async syncFile(filePath: string) {
    // Only sync markdown files for now to keep it safe
    if (!filePath.endsWith(".md")) return;

    try {
      const content = await fs.readFile(filePath, "utf-8");
      if (!content.trim()) return; // skip empty files

      const project = this.deriveProjectFromPath(filePath);
      const title = path.basename(filePath, ".md");

      // MemoryService.create handles deduplication based on content hash per project.
      // So if the file hasn't changed its content, this is effectively a no-op update
      // returning inserted: false (handled inside create).
      const { deduped } = await this.memoryService.create({
        project,
        title,
        content,
        kind: "reference", // Default kind for synced files
        source: "autosync",
        metadata: { filePath },
      });

      if (!deduped) {
        console.log(`[autosync] Synced new/updated memory: ${project} / ${title}`);
      }
    } catch (err) {
      console.warn(`[autosync] Failed to sync ${filePath}: ${err}`);
    }
  }

  private deriveProjectFromPath(filePath: string): string {
    const normalizedPath = filePath.replace(/\\/g, "/");
    
    // claude projects format: ~/.claude/projects/<project_name>/memory/...
    const claudeMatch = normalizedPath.match(/\.claude\/projects\/([^\/]+)\/memory/);
    if (claudeMatch && claudeMatch[1]) {
      return `claude-${claudeMatch[1]}`;
    }

    // codex memories
    if (normalizedPath.includes(".codex/memories/")) {
      return "codex-memories";
    }

    // antigravity memories
    if (normalizedPath.includes(".gemini/antigravity/")) {
      return "antigravity";
    }

    // fallback: use parent directory name
    const parentDir = path.basename(path.dirname(normalizedPath));
    return parentDir || "default";
  }
}
