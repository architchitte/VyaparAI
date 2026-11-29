// Keep the root npm command portable; TypeScript and dependencies belong to apps/api.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const directory = path.dirname(fileURLToPath(import.meta.url));
const requireApi = createRequire(path.join(directory, "..", "apps", "api", "package.json"));
const runner = path.join(path.dirname(requireApi.resolve("tsx/package.json")), "dist", "cli.mjs");
const child = spawnSync(process.execPath, [runner, path.join(directory, "whatsapp-diagnose.ts"), ...process.argv.slice(2)], { stdio: "inherit", windowsHide: true });
process.exitCode = child.status ?? 1;
