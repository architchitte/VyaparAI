/**
 * Panic switches from the terminal (no restart, no JSON quoting in PowerShell):
 *   npm run mode                          show the current flags
 *   npm run mode -- paytm=mock            Paytm staging failing on stage → mock cashier
 *   npm run mode -- whatsapp=mock llm=mock voice=real
 *   npm run mode -- reset                 back to the .env values
 * Calls POST /dev/mode on this machine with DEV_ADMIN_TOKEN from apps/api/.env.
 */
import { localApi, localBase } from "./lib/runner";

const KEYS: Record<string, string> = {
  paytm: "mockPaytm", mockpaytm: "mockPaytm",
  whatsapp: "mockWhatsapp", wa: "mockWhatsapp", mockwhatsapp: "mockWhatsapp",
  voice: "mockVoice", sarvam: "mockVoice", mockvoice: "mockVoice",
  llm: "mockLlm", groq: "mockLlm", gemini: "mockLlm", mockllm: "mockLlm",
};
const VALUES: Record<string, boolean> = { mock: true, true: true, on: true, real: false, live: false, false: false, off: false };

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let patch: Record<string, boolean> = {};
  if (args.includes("reset")) {
    const now = await localApi("GET", "/dev/mode");
    patch = now.data?.envFile ?? {};
  }
  for (const arg of args.filter((a) => a !== "reset")) {
    const [k, v] = arg.toLowerCase().split("=");
    const key = KEYS[k ?? ""];
    const value = VALUES[v ?? ""];
    if (!key || value === undefined) throw new Error(`Bad argument "${arg}". Use paytm|whatsapp|voice|llm = mock|real`);
    patch[key] = value;
  }
  const res = Object.keys(patch).length ? await localApi("POST", "/dev/mode", patch) : await localApi("GET", "/dev/mode");
  if (res.status !== 200) throw new Error(`${res.status} ${res.error?.code ?? ""}: ${res.error?.message ?? "is the API running?"}`);
  const flags = res.data.flags as Record<string, boolean>;
  console.log(`API ${localBase()} (in memory until restart):`);
  for (const [k, on] of Object.entries(flags)) {
    const overridden = (res.data.overridden as string[]).includes(k) ? "  ← override" : "";
    console.log(`  ${k.replace("mock", "").padEnd(9)} ${on ? "MOCK" : "real"}${overridden}`);
  }
}

main().catch((err: unknown) => {
  console.error(`❌ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
