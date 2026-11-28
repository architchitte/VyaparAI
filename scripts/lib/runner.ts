/**
 * Shared helpers for smoke:all and demo:prepare: run a root npm script with live output,
 * call the local API with the admin token, print a table. Windows-safe (no bash).
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { adminHeaders, readEnvFile } from "./envFile";

export const ROOT = path.join(__dirname, "..", "..");

/** Always this machine: never a tunnel URL from API_BASE_URL. */
export function localBase(): string {
  const port = process.env.PORT || readEnvFile().PORT || "4000";
  return `http://localhost:${port}`;
}

export type ApiRes<T = any> = { status: number; data?: T; error?: { code: string; message: string } };

export async function localApi<T = any>(method: string, url: string, body?: unknown, timeoutMs = 30_000): Promise<ApiRes<T>> {
  const res = await fetch(localBase() + url, {
    method,
    headers: { "content-type": "application/json", ...adminHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as object;
  return { status: res.status, ...json };
}

export type RunResult = { code: number; output: string; seconds: number };

/** `npm run <script> -- <args>` from the repo root; output is streamed and captured. */
export function runNpm(script: string, args: string[] = []): Promise<RunResult> {
  const started = Date.now();
  const env = { ...process.env };
  delete env.API_BASE_URL; // smoke scripts fall back to it: keep them on localhost
  return new Promise((resolve) => {
    // shell: true resolves npm.cmd on Windows; script names and args are fixed by our code.
    const child = spawn("npm", ["run", script, ...(args.length ? ["--", ...args] : [])], { cwd: ROOT, env, shell: true });
    let output = "";
    const onData = (chunk: Buffer, stream: NodeJS.WriteStream) => {
      output += chunk.toString();
      stream.write(chunk);
    };
    child.stdout.on("data", (c: Buffer) => onData(c, process.stdout));
    child.stderr.on("data", (c: Buffer) => onData(c, process.stderr));
    child.on("close", (code) => resolve({ code: code ?? 1, output, seconds: Math.round((Date.now() - started) / 1000) }));
    child.on("error", (err) => resolve({ code: 1, output: output + String(err), seconds: Math.round((Date.now() - started) / 1000) }));
  });
}

/** "12 passed, 0 failed" (last one printed), if the suite printed it. */
export function countsFrom(output: string): { passed: number; failed: number } | null {
  const all = [...output.replace(/\x1b\[[0-9;]*m/g, "").matchAll(/(\d+) passed, (\d+) failed/g)];
  const last = all.at(-1);
  return last ? { passed: Number(last[1]), failed: Number(last[2]) } : null;
}

export function printTable(headers: string[], rows: string[][]): void {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => `| ${cells.map((c, i) => (c ?? "").padEnd(widths[i]!)).join(" | ")} |`;
  console.log(line(headers));
  console.log(`|${widths.map((w) => "-".repeat(w + 2)).join("|")}|`);
  for (const r of rows) console.log(line(r));
}
