/**
 * Voice agent smoke test against a RUNNING API on freshly seeded data (npm run seed -- --reset).
 *   npm run smoke:voice [-- http://host:4000] [--pace=13]
 * 1) the 10 example phrases in text mode → intent + key fields (table)
 * 2) full audio loop: Sarvam TTS "सुरेश का दो सौ उधार लिख दो" → /voice/command as audio → draft (not saved)
 * 3) "340 aaya kya" → received from Priya Nair
 * Nothing is written: khata drafts are never saved.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ffmpegBinary } from "../apps/api/src/lib/audio";
import { adminHeaders } from "./lib/envFile";

const args = process.argv.slice(2);
const BASE = (args.find((a) => !a.startsWith("--")) ?? process.env.API_BASE_URL ?? "http://localhost:4000").replace(/\/+$/, "");
/** --pace=13 waits 13 s between commands (Groq free tier: ~30 requests/minute; the API guard defaults to 25). */
const PACE_MS = Number(args.find((a) => a.startsWith("--pace="))?.split("=")[1] ?? 0) * 1000;
const pause = () => (PACE_MS ? new Promise((r) => setTimeout(r, PACE_MS)) : Promise.resolve());

// Same bundled ffmpeg as the API (ffmpeg.exe on Windows), with a clear error if it is missing.
const ffmpegPath = ffmpegBinary();

/** Re-encode audio with ffmpeg via temp files (m4a needs a seekable output). */
function encode(input: Buffer, args: string[]): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vy-smoke-"));
  try {
    const src = path.join(dir, "in.mp3");
    const out = path.join(dir, "out.bin");
    fs.writeFileSync(src, input);
    execFileSync(ffmpegPath, ["-loglevel", "error", "-y", "-i", src, ...args, out]);
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

type Timings = { sttMs: number; llmMs: number; actionMs: number; ttsMs: number; totalMs: number };
type VoiceData = {
  transcript: string;
  sttConverted: boolean;
  language: string;
  intent: { intent: string; customerName?: string; amount?: number; entryType?: string; language: string };
  intentSource: "llm" | "fallback";
  llmError?: { kind: string; message: string };
  result: any;
  replyText: string;
  replyAudioBase64: string | null;
  navigateTo?: string;
  timings: Timings;
};

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data?: T; error?: { code: string; message: string } }> {
  const init: RequestInit = { method, headers: adminHeaders() };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json", ...adminHeaders() };
  }
  const res = await fetch(BASE + path, init);
  return { status: res.status, ...((await res.json()) as object) };
}

const rows: Array<{ n: string; phrase: string; got: string; source: string; ms: number; ok: boolean; why: string }> = [];
const allTimings: Timings[] = [];

function record(n: string, phrase: string, res: { status: number; data?: VoiceData; error?: { message: string } }, expect: (d: VoiceData) => string | null) {
  const d = res.data;
  if (!d) {
    rows.push({ n, phrase, got: `HTTP ${res.status}`, source: "-", ms: 0, ok: false, why: res.error?.message ?? "no data" });
    return;
  }
  allTimings.push(d.timings);
  const problem = expect(d);
  const i = d.intent;
  const fields = [i.entryType, i.customerName, i.amount !== undefined ? `₹${i.amount}` : undefined, d.navigateTo ? `→${d.navigateTo}` : undefined]
    .filter(Boolean).join(" ");
  rows.push({
    n, phrase, got: `${i.intent}${fields ? ` (${fields})` : ""} [${i.language}]`,
    source: d.intentSource + (d.llmError ? `:${d.llmError.kind}` : ""),
    ms: d.timings.totalMs, ok: problem === null, why: problem ?? d.replyText,
  });
}

const is = (cond: boolean, msg: string) => (cond ? null : msg);
const draftFor = (d: VoiceData, type: string, amount: number) =>
  is(d.intent.intent === "khata_entry", `intent ${d.intent.intent}`) ??
  is(d.result?.kind === "khata_draft", `result ${d.result?.kind}`) ??
  is(d.result?.customer?.name === "Suresh Patil", `customer ${d.result?.customer?.name}`) ??
  is(d.result?.entryType === type, `entryType ${d.result?.entryType}`) ??
  is(d.result?.amount === amount, `amount ${d.result?.amount}`);

const TEXT_CASES: Array<[string, (d: VoiceData) => string | null]> = [
  ["Suresh ka 200 udhaar likh do", (d) => draftFor(d, "credit", 200) ?? is(d.result.newBalancePreview === 650, `preview ${d.result.newBalancePreview}`)],
  ["Suresh ne 500 de diye", (d) => draftFor(d, "payment", 500)],
  ["Sureshla don sho udhari lihi", (d) => draftFor(d, "credit", 200) ?? is(d.language === "mr", `language ${d.language}`)],
  ["500 aaya kya?", (d) => is(d.intent.intent === "payment_check" && d.intent.amount === 500, "intent/amount") ?? is(d.result?.status === "not_received", `status ${d.result?.status}`)],
  ["paanch sau aaye kya", (d) => is(d.intent.intent === "payment_check" && d.intent.amount === 500, `intent ${d.intent.intent} ₹${d.intent.amount}`)],
  ["Deepak ka kitna baaki hai?", (d) => is(d.intent.intent === "khata_query", `intent ${d.intent.intent}`) ??
    is(d.result?.customer?.name === "Deepak Tiwari" && d.result?.balance === 2100 && d.result?.daysOverdue === 21, `result ${d.result?.customer?.name} ${d.result?.balance} ${d.result?.daysOverdue}d`)],
  ["aaj kitna bika?", (d) => is(d.intent.intent === "sales_query", `intent ${d.intent.intent}`) ?? is(d.result?.todaySales === 8450, `sales ${d.result?.todaySales}`)],
  ["kal ke liye kya mangwana hai?", (d) => is(d.intent.intent === "restock_query" && d.navigateTo === "restock", `intent ${d.intent.intent} nav ${d.navigateTo}`)],
  ["kaun customer nahi aa raha?", (d) => is(d.intent.intent === "regulars_query" && d.navigateTo === "regulars", `intent ${d.intent.intent} nav ${d.navigateTo}`)],
  ["aaj ka hisaab sunao", (d) => is(d.intent.intent === "briefing" && d.navigateTo === "briefing", `intent ${d.intent.intent} nav ${d.navigateTo}`)],
];

async function main(): Promise<void> {
  console.log(`Voice smoke test → ${BASE}\n`);
  const health = await call<{ mocksOn: string[]; config: Record<string, string> }>("GET", "/health");
  console.log(`LLM: ${health.data?.config.llm}, voice: ${health.data?.config.voice}, mocks on: ${health.data?.mocksOn.join(", ") || "none"}\n`);

  // 1) text mode
  for (const [i, [phrase, expect]] of TEXT_CASES.entries()) {
    if (i > 0) await pause();
    record(`T${i + 1}`, phrase, await call<VoiceData>("POST", "/voice/command", { text: phrase }), expect);
  }

  // 2) full audio loop, no microphone
  const spoken = "सुरेश का दो सौ उधार लिख दो";
  const tts = await call<{ audioBase64: string | null; mimeType: string | null }>("POST", "/voice/tts", { text: spoken, language: "hi" });
  if (!tts.data?.audioBase64) {
    rows.push({ n: "A1", phrase: `(audio) ${spoken}`, got: "no TTS audio", source: "-", ms: 0, ok: false, why: tts.error?.message ?? "MOCK_VOICE on?" });
  } else {
    const form = new FormData();
    form.append("audio", new Blob([Buffer.from(tts.data.audioBase64, "base64")], { type: tts.data.mimeType ?? "audio/mpeg" }), "command.mp3");
    await pause();
    const res = await call<VoiceData>("POST", "/voice/command", form);
    record("A1", `(audio) ${spoken}`, res, (d) =>
      is(d.timings.sttMs > 0, "STT did not run") ?? draftFor(d, "credit", 200) ?? is(d.result.newBalancePreview === 650, `preview ${d.result.newBalancePreview}`));
    if (res.data) console.log(`Audio loop transcript: "${res.data.transcript}" (${res.data.language})`);
    const customerId = res.data?.result?.customer?.customerId;
    if (customerId) {
      const khata = await call<{ balance: number }>("GET", `/khata/${customerId}`);
      rows.push({ n: "A2", phrase: "draft NOT saved (Suresh still ₹450)", got: `balance ₹${khata.data?.balance}`, source: "-", ms: 0, ok: khata.data?.balance === 450, why: "" });
    }

    // Phone formats: Expo m4a uploaded as "audio/m4a" must go through WITHOUT conversion;
    // a format Sarvam rejects (CAF) must be converted by ffmpeg and still work.
    const mp3 = Buffer.from(tts.data.audioBase64, "base64");
    for (const [n, label, ffArgs, mime, filename, expectConverted] of [
      ["A3", "(audio m4a as audio/m4a, Expo default)", ["-ac", "1", "-ar", "44100", "-c:a", "aac", "-f", "ipod"], "audio/m4a", "rec.m4a", false],
      ["A4", "(audio CAF → ffmpeg fallback)", ["-ac", "1", "-c:a", "pcm_s16le", "-f", "caf"], "audio/x-caf", "rec.caf", true],
    ] as const) {
      await pause();
      const form = new FormData();
      form.append("audio", new Blob([new Uint8Array(encode(mp3, [...ffArgs]))], { type: mime }), filename);
      record(n, label, await call<VoiceData>("POST", "/voice/command", form), (d) =>
        is(d.sttConverted === expectConverted, `sttConverted ${d.sttConverted}`) ?? draftFor(d, "credit", 200));
    }
  }

  // 3) payment check by voice text
  await pause();
  record("P1", "340 aaya kya", await call<VoiceData>("POST", "/voice/command", { text: "340 aaya kya" }), (d) =>
    is(d.intent.intent === "payment_check", `intent ${d.intent.intent}`) ??
    is(d.result?.status === "received" && d.result?.matches?.[0]?.name === "Priya Nair", `status ${d.result?.status} ${d.result?.matches?.[0]?.name}`));

  const khata = await call<{ totalDue: number }>("GET", "/khata");
  rows.push({ n: "DB", phrase: "nothing written (totalDue ₹14,050)", got: `₹${khata.data?.totalDue}`, source: "-", ms: 0, ok: khata.data?.totalDue === 14050, why: "" });

  // table
  const w = { n: 3, phrase: 40, got: 46, source: 18, ms: 6 };
  const line = (r: (typeof rows)[number]) =>
    `${r.ok ? "✅" : "❌"} ${r.n.padEnd(w.n)} ${r.phrase.slice(0, w.phrase).padEnd(w.phrase)} ${r.got.slice(0, w.got).padEnd(w.got)} ${r.source.padEnd(w.source)} ${String(r.ms || "").padStart(w.ms)}  ${r.why}`;
  console.log(`\n   ${"#".padEnd(w.n)} ${"phrase".padEnd(w.phrase)} ${"intent (fields) [lang]".padEnd(w.got)} ${"source".padEnd(w.source)} ${"ms".padStart(w.ms)}  reply / problem`);
  for (const r of rows) console.log(line(r));

  // timings
  const avg = (k: keyof Timings) => Math.round(allTimings.reduce((s, t) => s + t[k], 0) / Math.max(1, allTimings.length));
  const max = Math.max(...allTimings.map((t) => t.totalMs));
  const under4 = allTimings.filter((t) => t.totalMs < 4000).length;
  const audio = allTimings.find((t) => t.sttMs > 0);
  if (audio) console.log(`\nAudio command: stt ${audio.sttMs} ms · llm ${audio.llmMs} ms · action ${audio.actionMs} ms · tts ${audio.ttsMs} ms · total ${audio.totalMs} ms`);
  console.log(`Average timings over ${allTimings.length} commands: stt ${avg("sttMs")} ms · llm ${avg("llmMs")} ms · action ${avg("actionMs")} ms · tts ${avg("ttsMs")} ms · total ${avg("totalMs")} ms (max ${max} ms, ${under4}/${allTimings.length} under 4 s)`);
  const llmCount = rows.filter((r) => r.source === "llm").length;
  console.log(`Intent source: ${llmCount} from the LLM (Groq), ${rows.filter((r) => r.source.startsWith("fallback")).length} from the rule parser`);

  const failed = rows.filter((r) => !r.ok);
  console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.error(`❌ VOICE SMOKE FAILED: ${failed.map((f) => f.n).join(", ")}`);
    process.exit(1);
  }
  console.log("✅ Voice smoke test passed");
}

main().catch((err: unknown) => {
  console.error(`\n❌ Voice smoke test crashed: ${err instanceof Error ? err.message : err}`);
  console.error(`   Is the API running at ${BASE}? Start it with: npm run dev:api`);
  process.exit(1);
});
