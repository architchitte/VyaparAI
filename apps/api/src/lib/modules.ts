/**
 * Auto-imports optional plugin modules from apps/api/src/modules/<name>/index.ts (or index.js).
 * Each module may export registerChannels(registry) and/or registerRoutes(app).
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Express } from "express";
import { channelRegistry, type ChannelRegistry } from "./channels";

export type LoadedPlugin = {
  name: string;
  registerRoutes?: (app: Express) => void;
  registerChannels?: (registry: ChannelRegistry) => void;
};

let cachedPlugins: LoadedPlugin[] | undefined;

export async function loadModules(): Promise<LoadedPlugin[]> {
  if (cachedPlugins) return cachedPlugins;

  const modulesDir = path.join(__dirname, "..", "modules");
  if (!fs.existsSync(modulesDir)) {
    cachedPlugins = [];
    return cachedPlugins;
  }

  const dirs = fs.readdirSync(modulesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  const loaded: LoadedPlugin[] = [];

  for (const dir of dirs) {
    const entry = ["index.ts", "index.js", "index.mjs"]
      .map((f) => path.join(modulesDir, dir.name, f))
      .find((p) => fs.existsSync(p));
    if (!entry) continue;

    try {
      const mod = (await import(pathToFileURL(entry).href)) as Partial<LoadedPlugin>;
      if (typeof mod.registerChannels === "function") {
        mod.registerChannels(channelRegistry);
      }
      loaded.push({
        name: dir.name,
        registerRoutes: typeof mod.registerRoutes === "function" ? mod.registerRoutes : undefined,
        registerChannels: typeof mod.registerChannels === "function" ? mod.registerChannels : undefined,
      });
      console.log(`[modules] loaded "${dir.name}" (channels: ${channelRegistry.list().join(", ")})`);
    } catch (err) {
      console.error(`[modules] failed to load "${dir.name}": ${err instanceof Error ? err.message : err}`);
    }
  }

  cachedPlugins = loaded;
  return loaded;
}

export function registerModuleRoutes(app: Express, plugins: LoadedPlugin[]): void {
  for (const plugin of plugins) {
    plugin.registerRoutes?.(app);
  }
}
