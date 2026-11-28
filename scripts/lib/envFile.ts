/**
 * Read / update apps/api/.env from scripts WITHOUT loading it into process.env (so a tunnel
 * API_BASE_URL never redirects smoke tests away from localhost). Keeps the file's CRLF/LF endings.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const API_ENV_FILE = path.join(__dirname, "..", "..", "apps", "api", ".env");

/** Minimal dotenv-style parser: KEY=value, '...' / "..." quotes, " # comment" after unquoted values. */
export function readEnvFile(file = API_ENV_FILE): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2]!.trim();
    const q = value[0];
    if ((q === '"' || q === "'") && value.indexOf(q, 1) > 0) value = value.slice(1, value.indexOf(q, 1));
    else value = value.replace(/\s+#.*$/, "").trim();
    out[m[1]!] = value;
  }
  return out;
}

/** Sets KEY=value (replacing the existing line, else appending one). */
export function setEnvValue(key: string, value: string, comment?: string, file = API_ENV_FILE): void {
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const line = `${key}=${value}`;
  const existing = new RegExp(`^${key}=[^\\r\\n]*`, "m");
  const updated = existing.test(text)
    ? text.replace(existing, line)
    : `${text.replace(/\s*$/, "")}${eol}${eol}${comment ? `# ${comment}${eol}` : ""}${line}${eol}`;
  fs.writeFileSync(file, updated);
}

/** DEV_ADMIN_TOKEN from the environment or apps/api/.env. */
export function devAdminToken(): string | undefined {
  return process.env.DEV_ADMIN_TOKEN || readEnvFile().DEV_ADMIN_TOKEN || undefined;
}

/** Creates DEV_ADMIN_TOKEN in apps/api/.env if missing (the running API hot-reloads it). */
export function ensureDevAdminToken(): { token: string; created: boolean } {
  const existing = readEnvFile().DEV_ADMIN_TOKEN;
  if (existing) return { token: existing, created: false };
  const token = randomBytes(24).toString("base64url");
  setEnvValue("DEV_ADMIN_TOKEN", token, "Header x-admin-token for /dev/* and POST /dev/mode (created by demo:prepare)");
  return { token, created: true };
}

/** Header for /dev/* calls (harmless on every other route). */
export function adminHeaders(): Record<string, string> {
  const token = devAdminToken();
  return token ? { "x-admin-token": token } : {};
}
