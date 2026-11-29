/**
 * One command before the judges arrive (the API must be running: npm run dev:api):
 *   npm run demo:prepare                 env + DB + migrations → smoke:all (re-seeds) → cleanup → warm caches → checklist
 *   npm run demo:prepare -- --skip-smoke just re-seed + cleanup + warm (≈1 min)
 *   npm run demo:prepare -- --live-llm   smoke tests use the real LLM (Groq) too (costs free-tier quota)
 * Re-seeding keeps the same DEMO_MERCHANT_ID, so the app keeps working.
 */
import { logAudit } from "../apps/api/src/lib/audit";
import { createSql, type Sql } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { ensureDevAdminToken, readEnvFile } from "./lib/envFile";
import { localApi, localBase, printTable, runNpm } from "./lib/runner";
import { printSmokeTable, runSmokeAll, type SuiteRow } from "./smoke-all";

type Step = { step: string; ok: boolean | null; detail: string };
const steps: Step[] = [];
function record(step: string, ok: boolean | null, detail = ""): boolean {
  steps.push({ step, ok, detail });
  console.log(`  ${ok === null ? "⚠️ " : ok ? "✅" : "❌"} ${step}${detail ? `  (${detail})` : ""}`);
  return ok !== false;
}

const maskPhone = (p: string) => {
  const d = p.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `${d.slice(0, 2)}xxxxxx${d.slice(-2)}` : "xxxxxx";
};

/** 15 most common demo replies: running them through /voice/command fills the API's TTS cache. */
const WARM_PHRASES = [
  "Suresh ka 200 udhaar likh do", "Suresh ne 500 de diye", "Sureshla don sho udhari lihi",
  "500 aaya kya?", "340 aaya kya?", "685 aaya kya?", "190 aaya kya?",
  "Deepak ka kitna baaki hai?", "Sunita ka kitna baaki hai?", "Mohanlal ka kitna baaki hai?", "Kavita ka kitna baaki hai?",
  "aaj kitna bika?", "kal ke liye kya mangwana hai?", "kaun customer nahi aa raha?", "aaj ka hisaab sunao",
];

/** One probe per migration: if any is missing, `npm run migrate` (idempotent) is run. */
const MIGRATION_PROBES: Array<[string, string]> = [
  ["003 khata_balances()", "select 1 from pg_proc where proname = 'khata_balances'"],
  ["004 payment_links.proposal_id", "select 1 from information_schema.columns where table_name = 'payment_links' and column_name = 'proposal_id'"],
  ["005 messages.send_at", "select 1 from information_schema.columns where table_name = 'messages' and column_name = 'send_at'"],
  ["006 merchants.cash_available", "select 1 from information_schema.columns where table_name = 'merchants' and column_name = 'cash_available'"],
  ["007 briefings.facts", "select 1 from information_schema.columns where table_name = 'briefings' and column_name = 'facts'"],
  ["007 loan_scores", "select 1 from information_schema.tables where table_name = 'loan_scores'"],
  ["009 payment_followup", "select 1 from pg_constraint where conname = 'proposals_type_check' and pg_get_constraintdef(oid) like '%payment_followup%'"],
  ["010 rag_documents", "select 1 from information_schema.tables where table_schema = 'public' and table_name = 'rag_documents'"],
  ["010 match_rag_documents()", "select 1 from pg_proc where proname = 'match_rag_documents'"],
];

function checkEnv(): boolean {
  console.log("\n1) Environment (apps/api/.env)");
  const file = readEnvFile();
  const need: Array<[string, boolean]> = [
    ["SUPABASE_URL", true], ["SUPABASE_SERVICE_ROLE_KEY", true], ["DATABASE_URL", true], ["DEMO_MERCHANT_ID", true],
    ["GROQ_API_KEY", !env.MOCK_LLM], ["GROQ_MODEL", !env.MOCK_LLM],
    ["SARVAM_API_KEY", !env.MOCK_VOICE],
    ["PAYTM_MID", !env.MOCK_PAYTM], ["PAYTM_KEY", !env.MOCK_PAYTM],
    ["TWILIO_ACCOUNT_SID", !env.MOCK_WHATSAPP], ["TWILIO_AUTH_TOKEN", !env.MOCK_WHATSAPP], ["TWILIO_WHATSAPP_FROM", !env.MOCK_WHATSAPP],
  ];
  const missing = need.filter(([k, required]) => required && !file[k]).map(([k]) => k);
  const allOk = record("required keys present", missing.length === 0, missing.length ? `missing: ${missing.join(", ")}` : `${need.filter(([, r]) => r).length} keys`);

  const { created } = ensureDevAdminToken();
  record("DEV_ADMIN_TOKEN", true, created ? "created now (hot-reloaded by the running API)" : "set");

  const recommended = ["GROQ_FALLBACK_MODEL", "DEMO_PHONES"].filter((k) => !file[k]);
  if (recommended.length) record("recommended keys", null, `not set: ${recommended.join(", ")}`);

  const mocks = (["MOCK_LLM", "MOCK_VOICE", "MOCK_PAYTM", "MOCK_WHATSAPP"] as const).filter((k) => env[k]);
  record("MOCK_* flags in .env", null, mocks.length ? `ON: ${mocks.join(", ")}` : "all off (everything real)");
  return allOk;
}

async function checkDb(sql: Sql): Promise<boolean> {
  console.log("\n2) Supabase");
  const started = Date.now();
  try {
    await Promise.race([sql`select 1`, new Promise((_, reject) => setTimeout(() => reject(new Error("no answer in 15 s")), 15_000))]);
    record("Supabase reachable", true, `${Date.now() - started} ms`);
  } catch (err) {
    record("Supabase reachable", false, `${err instanceof Error ? err.message : err} — paused? Supabase dashboard → Restore project`);
    return false;
  }
  const missing: string[] = [];
  for (const [name, query] of MIGRATION_PROBES) if ((await sql.unsafe(query)).length === 0) missing.push(name);
  if (missing.length) {
    console.log(`  migrations missing (${missing.join(", ")}) → npm run migrate`);
    const r = await runNpm("migrate");
    return record("schema + migrations", r.code === 0, r.code === 0 ? `applied (${missing.length} were missing)` : "npm run migrate failed");
  }
  return record("schema + migrations", true, `003–010 applied`);
}

async function cleanup(sql: Sql, merchantId: string): Promise<void> {
  console.log("\n5) Leftovers from earlier runs");
  const { msgs, props } = await sql.begin(async (tx) => {
    const msgs = await tx<{ id: string }[]>`
      update messages set status = 'cancelled', cancelled_at = now()
      where merchant_id = ${merchantId} and status = 'queued' returning id`;
    const props = await tx<{ id: string }[]>`
      update proposals set status = 'rejected'
      where merchant_id = ${merchantId} and status = 'pending' and payload->>'test' = 'true' returning id`;
    for (const m of msgs) await logAudit(merchantId, "system", "message_cancelled", "message", m.id, { reason: "demo:prepare cleanup" }, tx);
    for (const p of props) await logAudit(merchantId, "system", "proposal_rejected", "proposal", p.id, { reason: "demo:prepare cleanup (test proposal)" }, tx);
    return { msgs, props };
  });
  record("queued WhatsApp messages cancelled", true, String(msgs.length));
  record("pending test proposals rejected", true, String(props.length));
}

async function warm(): Promise<void> {
  console.log("\n6) Warm caches (in the running API)");
  // First (the briefing's tomorrowAction reads pending proposals). Suggestions screen: today's udhaarScan proposes Deepak / Sunita / Mohanlal (pending only, nothing sent).
  const scan = await localApi("POST", "/dev/jobs/udhaarScan/run");
  record("udhaarScan → Suggestions", scan.status === 200 && scan.data?.created === 3,
    scan.status === 200 ? `${scan.data?.created} pending: ${(scan.data?.customers ?? []).join(", ")}` : scan.error?.message ?? String(scan.status));
  const mode = await localApi("GET", "/dev/mode");
  const original = mode.data?.flags;
  if (original?.mockVoice) {
    record("TTS replies", null, "MOCK_VOICE on: the app speaks on-device, nothing to warm");
  } else {
    // Intents come from the rule parser here (mockLlm) so warming costs no LLM quota; the
    // replies (and their speech) are the same templates either way.
    await localApi("POST", "/dev/mode", { mockLlm: true });
    let audio = 0;
    let skipped = 0;
    try {
      for (const text of WARM_PHRASES) {
        const r = await localApi("POST", "/voice/command", { text, tts: true });
        if (r.data?.replyAudioBase64) audio++;
        else skipped++;
      }
    } finally {
      await localApi("POST", "/dev/mode", { mockLlm: original?.mockLlm ?? false });
    }
    record("TTS for the 15 most common replies", audio > 0, `${audio} cached${skipped ? `, ${skipped} without audio (long replies use on-device speech)` : ""}`);
  }

  const briefing = await localApi("GET", "/briefing/today?refresh=true", undefined, 60_000);
  record("today's briefing", briefing.status === 200, briefing.status === 200 ? `${briefing.data?.points?.length ?? 0} points, audio ${briefing.data?.audioAvailable ? "available" : "off"}` : briefing.error?.message ?? String(briefing.status));
  const audio = await localApi("GET", "/briefing/today/audio", undefined, 60_000);
  record("briefing audio", audio.status === 200 && (audio.data?.audioBase64 !== null || Boolean(original?.mockVoice)),
    audio.data?.audioBase64 ? `${Math.round(audio.data.audioBase64.length / 1365)} KB MP3${audio.data.cached ? " (cached)" : ""}` : "none (MOCK_VOICE?)");
  for (const [name, url] of [["restock", "/restock"], ["loan score", "/loan-score?refresh=true"], ["regulars", "/regulars"], ["home summary", "/home/summary"]] as const) {
    const r = await localApi("GET", url, undefined, 60_000);
    record(name, r.status === 200, r.status === 200 ? "ok" : r.error?.message ?? String(r.status));
  }
}

async function checklist(): Promise<void> {
  const file = readEnvFile(); // fresh: npm run tunnel may have changed API_BASE_URL
  const full = await localApi("GET", "/health/full?refresh=true").catch(() => null);
  const services = (full?.data?.services ?? {}) as Record<string, { ok: boolean; mode: string; detail: string }>;
  const base = (file.API_BASE_URL || localBase()).replace(/\/+$/, "");
  let publicOk = "local only";
  if (/^https:/.test(base)) {
    publicOk = await fetch(`${base}/health`, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? "reachable ✅" : `HTTP ${r.status} ❌`), () => "NOT reachable ❌ (tunnel down? npm run tunnel)");
  }
  const phones = (file.DEMO_PHONES ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const roles = ["Sunita Devi", "Mehta ji", "Gupta Traders (supplier)"];
  const llm = full?.data?.llm as { order: string[]; models: Array<{ model: string; callsToday: number }> } | undefined;

  console.log("\n══════════ Demo checklist ══════════");
  console.log(`  API_BASE_URL   ${base}  (${publicOk})`);
  console.log(`  /demo/live     ${base}/demo/live   (projector; local: ${localBase()}/demo/live)`);
  console.log(`  Paytm          ${full?.data?.paytmEnv ?? "?"}${services.paytm ? ` · ${services.paytm.ok ? "🟢" : "🔴"} ${services.paytm.detail}` : ""}`);
  console.log(`  WhatsApp       ${services.whatsapp ? `${services.whatsapp.mode} · ${services.whatsapp.ok ? "🟢" : "🔴"} ${services.whatsapp.detail}` : "?"}`);
  if (phones.length) {
    phones.forEach((p, i) => console.log(`  DEMO_PHONES ${i + 1}  ${maskPhone(p)} → ${roles[i] ?? "next opted-in customer"}`));
    console.log("  👉 Every demo phone must join the Twilio Sandbox (if used), then send 'Hi' to the Twilio WhatsApp sender (opens the 24-hour window).");
  } else {
    console.log("  DEMO_PHONES    not set: every WhatsApp message is mock-sent (set it + re-seed to receive real ones)");
  }
  console.log(`  Sarvam         ${services.sarvam ? `${services.sarvam.mode} · ${services.sarvam.ok ? "🟢" : "🔴"} ${services.sarvam.detail}` : "?"}`);
  console.log(`  LLM (Groq)     ${services.llm ? `${services.llm.mode} · ${services.llm.ok ? "🟢" : "🔴"} ${services.llm.detail}` : "?"}`);
  if (llm?.order.length) {
    console.log(`                 order: ${llm.order.join(" → ")} → rule parser`);
    for (const m of llm.models) console.log(`                 ${m.model}: ${m.callsToday} calls today by this API process → ~${Math.max(0, 20 - m.callsToday)} of 20/day left (free tier; AI Studio has the real count)`);
  }
  console.log(`  DB             ${services.db ? `${services.db.ok ? "🟢" : "🔴"} ${services.db.detail}` : "?"}`);
  console.log(`  Panic switch   npm run mode -- paytm=mock   (also whatsapp= voice= llm=; "npm run mode" shows the flags)`);
  console.log(`  Merchant       ${file.DEMO_MERCHANT_ID ?? "?"} (unchanged by re-seeding)`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const skipSmoke = args.includes("--skip-smoke");
  console.log(`demo:prepare → ${localBase()}`);
  const envOk = checkEnv();
  const sql = createSql({ max: 1 });
  let smokeRows: SuiteRow[] = [];
  try {
    const dbOk = await checkDb(sql);
    if (!envOk || !dbOk) throw new Error("fix the ❌ above, then run npm run demo:prepare again");

    console.log("\n3) API");
    const health = await localApi("GET", "/health").catch(() => null);
    if (!record("API running", Boolean(health?.data), health?.data ? `${localBase()}, mocks on: ${health.data.mocksOn?.join(", ") || "none"}` : "start it: npm run dev:api")) {
      throw new Error("start the API (npm run dev:api) in another terminal, then run npm run demo:prepare again");
    }
    // DEV_ADMIN_TOKEN may have just been created: give the API's .env watcher a moment.
    for (let i = 0; i < 5 && (await localApi("GET", "/dev/mode")).status !== 200; i++) await new Promise((r) => setTimeout(r, 1000));

    if (skipSmoke) {
      console.log("\n4) Re-seed & RAG reindex");
      const r = await runNpm("seed", ["--reset"]);
      record("npm run seed -- --reset", r.code === 0, `${r.seconds}s`);
      const rx = await runNpm("rag:reindex");
      record("npm run rag:reindex", rx.code === 0, `${rx.seconds}s`);
    } else {
      console.log("\n4) Smoke tests (they re-seed + reindex; the final seed leaves a fresh demo morning)");
      smokeRows = await runSmokeAll({ liveLlm: args.includes("--live-llm") });
      const failed = smokeRows.filter((r) => !r.ok).map((r) => r.suite);
      record("smoke:all", failed.length === 0, failed.length ? `failed: ${failed.join(", ")}` : `${smokeRows.length} steps passed`);
    }

    await cleanup(sql, env.DEMO_MERCHANT_ID!);
    await warm();
  } finally {
    await sql.end({ timeout: 5 });
  }

  console.log("\n══════════ demo:prepare ══════════");
  printTable(["Step", "Result", "Detail"], steps.map((s) => [s.step, s.ok === null ? "NOTE" : s.ok ? "PASS" : "FAIL", s.detail]));
  if (smokeRows.length) {
    console.log("");
    printSmokeTable(smokeRows);
  }
  await checklist();
  const failed = steps.filter((s) => s.ok === false);
  console.log(failed.length ? `\n❌ ${failed.length} step(s) failed: see above` : "\n✅ Ready for the demo");
  process.exit(failed.length ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(`\n❌ demo:prepare stopped: ${err instanceof Error ? err.message : err}`);
  if (steps.length) printTable(["Step", "Result", "Detail"], steps.map((s) => [s.step, s.ok === null ? "NOTE" : s.ok ? "PASS" : "FAIL", s.detail]));
  process.exit(1);
});
