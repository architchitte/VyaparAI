// Installs dependencies for each app (apps/api, apps/mobile). Runs after `npm install` at the
// repo root (postinstall) and via `npm run install:all`. Plain Node, works on Windows,
// macOS and Linux.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apps = ["api", "mobile"];

for (const app of apps) {
  const cwd = path.join(root, "apps", app);
  console.log(`\n> npm install (apps/${app})`);
  // shell: true lets Windows resolve npm.cmd; the arguments are fixed, nothing user-supplied.
  const result = spawnSync("npm", ["install"], { cwd, stdio: "inherit", shell: true });
  if (result.status !== 0) {
    console.error(`npm install failed in apps/${app}`);
    process.exit(result.status ?? 1);
  }
}
