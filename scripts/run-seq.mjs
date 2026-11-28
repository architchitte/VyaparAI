// Runs root npm scripts one after another, stopping at the first failure:
//   node scripts/run-seq.mjs typecheck:api typecheck:mobile
// The root package.json has no dependencies (each app has its own package.json + lockfile),
// so this replaces run-s here. Plain Node, works on Windows, macOS and Linux.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

for (const script of process.argv.slice(2)) {
  console.log(`\n> npm run ${script}`);
  // shell: true lets Windows resolve npm.cmd; script names come from package.json, not users.
  const result = spawnSync("npm", ["run", script], { cwd: root, stdio: "inherit", shell: true });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
