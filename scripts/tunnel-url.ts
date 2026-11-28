/**
 * Called by scripts/tunnel.ps1 with the new cloudflared URL:
 *   writes API_BASE_URL=<url> into apps/api/.env (keeps CRLF; the running API hot-reloads it within
 *   ~2 s, no restart), then prints the URL big plus a terminal QR code for the app's /dev screen.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { readEnvFile, setEnvValue } from "./lib/envFile";

// The root has no node_modules: load qrcode from apps/api (it is an API dependency).
const QRCode = createRequire(path.join(__dirname, "..", "apps", "api", "package.json"))("qrcode") as {
  toString(text: string, options: { type: "terminal"; small?: boolean }): Promise<string>;
};

async function main(): Promise<void> {
  const url = (process.argv[2] ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(url)) throw new Error(`Not a cloudflared quick-tunnel URL: "${url}"`);
  const before = readEnvFile().API_BASE_URL;
  setEnvValue("API_BASE_URL", url, "Public URL of this API (cloudflared, written by npm run tunnel)");

  const bar = "█".repeat(Math.min(url.length + 8, 100));
  console.log(`\n${bar}\n\n    ${url}\n\n${bar}`);
  console.log(await QRCode.toString(url, { type: "terminal", small: true }));
  console.log(`  API_BASE_URL ${before === url ? "unchanged" : "written to apps/api/.env"} (the running API picks it up in ~2 s, no restart).`);
  console.log("  Paytm webhook:  " + url + "/paytm/webhook/link");
  console.log("  Projector:      " + url + "/demo/live");
  console.log("  Harshvardhan: scan or paste this URL in the app's /dev screen.\n");
}

main().catch((err: unknown) => {
  console.error(`❌ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
