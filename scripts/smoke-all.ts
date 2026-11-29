/**
 * Every smoke suite in one go, against the RUNNING API on this machine (npm run dev:api):
 *   npm run smoke:all                 seed → voice, payments, p4, smoke → seed → p2 → seed → p3 → seed
 *   npm run smoke:all -- --live-llm   keep the real LLM (Groq) on (~15 of ~1,000 free requests/day)
 *   npm run smoke:all -- --no-seed    skip the re-seeds (only if the data is already fresh)
 *
 * No restart needed: the suites switch the API to test mode with the panic switch POST /dev/mode
 * (mock Paytm + mock WhatsApp, mock LLM unless --live-llm; Sarvam stays as in .env) and the
 * original flags are restored at the end. smoke / p2 / p3 change demo data, so the data is
 * re-seeded after each of them: the demo morning is intact when this finishes. The merchant id never changes.
 */
import { ensureDevAdminToken } from "./lib/envFile";
import { countsFrom, localApi, localBase, printTable, runNpm } from "./lib/runner";

type Flags = { mockPaytm: boolean; mockWhatsapp: boolean; mockVoice: boolean; mockLlm: boolean };
export type SuiteRow = { suite: string; ok: boolean; passed: string; failed: string; seconds: number; note: string };

// Order matters: smoke, p2 and p3 change demo data (smoke reminds Deepak, so udhaarScan would skip
// him in p2), so each is followed by a re-seed. The read-only suites run first on the first seed.
const SUITES: Array<{ script: string; args?: string[]; reseedAfter?: boolean; reindexBefore?: boolean; note: string }> = [
  { script: "smoke:voice", note: "10 phrases + TTS→STT loop" },
  { script: "smoke:payments", note: "mock Paytm link → webhook → socket" },
  { script: "smoke:p4", note: "briefing + loan score" },
  { script: "smoke:bc", reindexBefore: true, note: "RAG Q&A, summary, 7pm cron, isolation" },
  { script: "smoke:ba", note: "inventory, vendors, cash sale, TTS" },
  { script: "smoke:bb", reseedAfter: true, note: "4-cat suggestions, WhatsApp, live payments" },
  { script: "smoke", reseedAfter: true, note: "contracts, safety layer, security" },
  { script: "smoke:p2", reseedAfter: true, note: "reminders, regulars, WhatsApp queue" },
  { script: "smoke:p3", reseedAfter: true, note: "festival restock" },
];

async function seed(rows: SuiteRow[], why: string): Promise<boolean> {
  console.log(`\n━━━ npm run seed -- --reset (${why}) ━━━`);
  const r = await runNpm("seed", ["--reset"]);
  rows.push({ suite: "seed --reset", ok: r.code === 0, passed: "-", failed: "-", seconds: r.seconds, note: why });
  return r.code === 0;
}

async function reindex(rows: SuiteRow[], why: string): Promise<boolean> {
  console.log(`\n━━━ npm run rag:reindex (${why}) ━━━`);
  const r = await runNpm("rag:reindex");
  rows.push({ suite: "rag:reindex", ok: r.code === 0, passed: "-", failed: "-", seconds: r.seconds, note: why });
  return r.code === 0;
}

export async function runSmokeAll(opts: { liveLlm?: boolean; seed?: boolean } = {}): Promise<SuiteRow[]> {
  const rows: SuiteRow[] = [];
  const base = localBase();
  const { created } = ensureDevAdminToken();
  if (created) {
    console.log("Created DEV_ADMIN_TOKEN in apps/api/.env (the API picks it up within ~2 s).");
    await new Promise((r) => setTimeout(r, 3000));
  }

  const health = await localApi("GET", "/health").catch(() => null);
  if (!health || !health.data) throw new Error(`API not reachable at ${base}. Start it first: npm run dev:api`);
  const mode = await localApi<{ flags: Flags; pauseJobs?: boolean }>("GET", "/dev/mode");
  if (mode.status !== 200 || !mode.data) {
    throw new Error(`GET /dev/mode → ${mode.status} ${mode.error?.code ?? ""}: ${mode.error?.message ?? ""} (restart the API after pulling P5)`);
  }
  const original = { ...mode.data.flags, pauseJobs: mode.data.pauseJobs ?? false };
  const testMode = { mockPaytm: true, mockWhatsapp: true, mockLlm: !opts.liveLlm, pauseJobs: true };
  console.log(`smoke:all → ${base}\n  flags now: ${JSON.stringify(original)}\n  test mode: ${JSON.stringify(testMode)} (restored at the end)`);

  try {
    if (opts.seed !== false && !(await seed(rows, "fresh demo data"))) return rows;
    for (const suite of SUITES) {
      if (suite.reindexBefore) await reindex(rows, "index seeded docs for RAG");
      await localApi("POST", "/dev/mode", testMode);
      console.log(`\n━━━ npm run ${suite.script} ━━━`);
      const r = await runNpm(suite.script, [base, ...(suite.args ?? [])]);
      const counts = countsFrom(r.output);
      rows.push({
        suite: suite.script,
        ok: r.code === 0,
        passed: counts ? String(counts.passed) : "-",
        failed: counts ? String(counts.failed) : r.code === 0 ? "0" : "?",
        seconds: r.seconds,
        note: suite.note,
      });
      if (suite.reseedAfter && opts.seed !== false) await seed(rows, `${suite.script} changed demo data`);
    }
    if (opts.seed !== false) await reindex(rows, "warm RAG vectors for demo");
  } finally {
    await localApi("POST", "/dev/mode", original).catch(() => undefined);
  }
  return rows;
}

export function printSmokeTable(rows: SuiteRow[]): void {
  printTable(["Suite", "Result", "Passed", "Failed", "Time", "Covers"],
    rows.map((r) => [r.suite, r.ok ? "PASS" : "FAIL", r.passed, r.failed, `${r.seconds}s`, r.note]));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const rows = await runSmokeAll({ liveLlm: args.includes("--live-llm"), seed: !args.includes("--no-seed") });
  console.log("\n══════════ smoke:all ══════════");
  printSmokeTable(rows);
  const failed = rows.filter((r) => !r.ok);
  console.log(failed.length ? `\n❌ ${failed.length} failed: ${failed.map((r) => r.suite).join(", ")}` : "\n✅ All smoke suites passed");
  process.exit(failed.length ? 1 : 0);
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(`\n❌ smoke:all crashed: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
