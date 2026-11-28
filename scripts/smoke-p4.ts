/**
 * P4 end-to-end: evening briefing + loan readiness score, against a RUNNING API on freshly seeded data:
 *   npm run seed -- --reset
 *   npm run dev:api:mock            (or npm run dev:api for real Gemini + Sarvam audio)
 *   npm run smoke:p4
 * Writes only briefings / loan_scores rows (+ their audit rows); the demo data itself is unchanged.
 */
import { briefingAudioResponse, briefingResponse } from "../apps/api/src/contracts/briefing";
import { envelope, type Schema } from "../apps/api/src/contracts/common";
import { loanScoreResponse } from "../apps/api/src/contracts/loanScore";
import { createSql } from "../apps/api/src/lib/db";
import { io } from "../apps/api/src/lib/realtimeClient";
import type { StoredLoanScore } from "../apps/api/src/services/loanScore/build";
import { improve, scoreFeatures } from "../apps/api/src/services/loanScore/scorecard";
import { adminHeaders } from "./lib/envFile";

const BASE = (process.argv[2] ?? "http://localhost:4000").replace(/\/+$/, "");
type Res = { status: number; ms: number; data?: any; meta?: unknown; error?: { code: string; message: string } };

const rows: Array<{ step: string; ok: boolean; detail: string }> = [];
function check(step: string, ok: boolean, detail = ""): boolean {
  rows.push({ step, ok, detail });
  console.log(`  ${ok ? "✅" : "❌"} ${step}${detail ? `  (${detail})` : ""}`);
  return ok;
}

async function api(method: string, url: string, body?: unknown): Promise<Res> {
  const started = Date.now();
  const res = await fetch(BASE + url, {
    method, headers: { "content-type": "application/json", ...adminHeaders() }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as object;
  return { status: res.status, ms: Date.now() - started, ...json };
}

function validates(r: Res, schema: Schema): string {
  const parsed = envelope(schema).safeParse({ data: r.data, ...(r.meta ? { meta: r.meta } : {}) });
  return parsed.success ? "" : parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const firstSentences = (t: string, n: number) => t.split(/(?<=[।!?.])\s+/).filter(Boolean).slice(0, n).join(" ");
const NAV = ["home", "khata", "suggestions", "stock", "restock", "regulars", "loan"];

function waitForEvent(event: string, merchantId: string, ms: number): { promise: Promise<any>; close: () => void } {
  const socket = io(BASE, { transports: ["websocket"], query: { merchantId }, reconnection: false });
  let timer: NodeJS.Timeout;
  const promise = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    socket.on(event, (payload: unknown) => { clearTimeout(timer); resolve(payload); });
  });
  const joined = new Promise((r) => socket.on("joined", r));
  return { promise: joined.then(() => promise), close: () => { clearTimeout(timer); socket.close(); } };
}

async function main(): Promise<void> {
  console.log(`P4 smoke → ${BASE}`);
  const health = await api("GET", "/health");
  if (health.status !== 200) {
    console.error("❌ API not reachable. Start it with: npm run dev:api:mock");
    process.exit(1);
  }
  const merchantId: string = health.data?.demoMerchantId;
  const mockVoice = Boolean(health.data?.mocks?.MOCK_VOICE);
  const sql = createSql({ max: 1 });
  const briefingRow = async () => {
    const [r] = await sql<{ updated_at: Date; audio_url: string | null }[]>`
      select updated_at, audio_url from briefings where merchant_id = ${merchantId} order by for_date desc limit 1`;
    return r;
  };

  try {
    console.log("\n1) GET /briefing/today?refresh=true (facts reuse home / khata / restock)");
    const b = await api("GET", "/briefing/today?refresh=true");
    const bIssue = validates(b, briefingResponse);
    check("validates (zod), no meta.stub", b.status === 200 && !bIssue && b.meta === undefined, bIssue || `${b.ms} ms`);
    const d = b.data ?? {};
    const [home, khata, restock, pending] = await Promise.all([
      api("GET", "/home/summary"), api("GET", "/khata"), api("GET", "/restock"), api("GET", "/proposals?status=pending"),
    ]);
    const salesPoint = (d.points ?? []).find((p: any) => p.icon === "sales");
    const todaySales: number = home.data?.todaySales;
    check("todaySales == /home/summary todaySales", Boolean(salesPoint?.value?.startsWith(`${rupees(todaySales)}`)),
      `briefing "${salesPoint?.value}" vs home ${rupees(todaySales)}`);
    const old = (khata.data?.customers ?? []).filter((c: any) => c.daysOverdue > 15);
    const oldSum = old.reduce((s: number, c: any) => s + c.balance, 0);
    const udhaarPoint = (d.points ?? []).find((p: any) => p.icon === "udhaar");
    check("udhaarToCollect == Σ khata balances with daysOverdue > 15", Boolean(udhaarPoint?.value?.startsWith(`${rupees(oldSum)} · ${old.length} `)),
      `"${udhaarPoint?.labelEn}: ${udhaarPoint?.value}" vs ${rupees(oldSum)} (${old.map((c: any) => c.name).join(", ")})`);
    check("old dues = ₹6,750 on a fresh seed (Deepak + Sunita + Mohanlal)", oldSum === 6750, rupees(oldSum));
    check("labelled 'Old dues', not total due", /old dues/i.test(udhaarPoint?.labelEn ?? "") && /पुराना/.test(udhaarPoint?.labelHi ?? ""));
    check("4–5 points", (d.points?.length ?? 0) >= 4 && d.points.length <= 5, `${d.points?.length}`);
    check("spoken text has the real sales + old udhaar, no placeholders",
      d.text?.includes(todaySales.toLocaleString("en-IN")) && d.text?.includes(oldSum.toLocaleString("en-IN")) && !/\{\{|\}\}/.test(d.text),
      d.text);
    check("≤ 4 sentences, ≤ 2,500 chars (Sarvam limit)", d.text?.split(/(?<=[।!?.])\s+/).filter(Boolean).length <= 4 && d.text.length <= 2500,
      `${d.text?.length} chars`);

    const action = d.tomorrowAction ?? {};
    const restockNames: string[] = (restock.data?.suppliers ?? []).flatMap((s: any) => s.items.map((i: any) => i.name));
    let actionOk = NAV.includes(action.navigateTo);
    // a restock action may only name an item that is on the restock list
    if (action.navigateTo === "restock") actionOk &&= restockNames.some((n) => action.textEn.includes(n));
    if (action.navigateTo === "suggestions") actionOk &&= (pending.data?.proposals ?? []).some((p: any) => p.title === action.textHi);
    if (action.navigateTo === "khata") actionOk &&= old.length > 0 && action.textEn === `Remind ${old[0].name} (${rupees(old[0].balance)})`;
    check("tomorrowAction matches real data", actionOk, `${action.navigateTo}: ${action.textEn}`);

    console.log("\n2) cache");
    const row1 = await briefingRow();
    const b2 = await api("GET", "/briefing/today");
    const row2 = await briefingRow();
    check("second GET served from cache (row not rebuilt, fast)", b2.data?.text === d.text && row2?.updated_at.getTime() === row1?.updated_at.getTime(),
      `${b2.ms} ms vs ${b.ms} ms on refresh`);
    const b3 = await api("GET", "/briefing/today?refresh=true");
    const row3 = await briefingRow();
    check("?refresh=true regenerates", b3.status === 200 && (row3?.updated_at.getTime() ?? 0) > (row2?.updated_at.getTime() ?? 0), `${b3.ms} ms`);

    console.log(`\n3) GET /briefing/today/audio (${mockVoice ? "MOCK_VOICE: expect null" : "Sarvam TTS + storage"})`);
    const a1 = await api("GET", "/briefing/today/audio");
    const aIssue = validates(a1, briefingAudioResponse);
    if (mockVoice) {
      check("MOCK_VOICE → audioBase64 null", a1.status === 200 && !aIssue && a1.data?.audioBase64 === null, aIssue);
    } else {
      check("returns MP3 audio", a1.status === 200 && !aIssue && (a1.data?.audioBase64?.length ?? 0) > 1000,
        aIssue || a1.error?.message || `${Math.round((a1.data?.audioBase64?.length ?? 0) * 0.75 / 1024)} KB, ${a1.ms} ms`);
      const stored = (await briefingRow())?.audio_url;
      check("audio_url saved (Storage or local cache)", Boolean(stored), stored ?? "none");
      const a2 = await api("GET", "/briefing/today/audio");
      check("second call returns the stored file", a2.data?.cached === true && a2.data?.audioBase64 === a1.data?.audioBase64, `${a2.ms} ms`);
    }

    console.log("\n4) POST /dev/jobs/briefing/run → socket briefing:ready");
    const waiter = waitForEvent("briefing:ready", merchantId, 15000);
    await new Promise((r) => setTimeout(r, 300));
    const job = await api("POST", "/dev/jobs/briefing/run");
    const event = await waiter.promise;
    waiter.close();
    check("job rebuilds + emits briefing:ready", job.status === 200 && event?.date === d.date, `${job.data?.audio ?? job.error?.code}, event ${event ? "received" : "missing"}`);

    console.log("\n5) GET /loan-score");
    const l = await api("GET", "/loan-score?refresh=true");
    const lIssue = validates(l, loanScoreResponse);
    check("validates (zod), no meta.stub", l.status === 200 && !lIssue && l.meta === undefined, lIssue || `${l.ms} ms`);
    const ld = l.data ?? {};
    check("score 0–100", Number.isInteger(ld.score) && ld.score >= 0 && ld.score <= 100, `${ld.score} ${ld.label} / ${ld.labelHi}`);
    const [saved] = await sql<{ features: StoredLoanScore; score: number }[]>`
      select features, score from loan_scores where merchant_id = ${merchantId} order by computed_at desc limit 1`;
    const st = saved?.features;
    check("saved to loan_scores with features", Boolean(st?.features) && saved?.score === ld.score);
    const pointsSum = (st?.points ?? []).reduce((s, p) => s + p.points, 0);
    check("factor points add up to the score", pointsSum === ld.score, (st?.points ?? []).map((p) => `${p.key} ${p.points}/${p.max}`).join(", "));
    check("scorecard re-run on saved features gives the same score", st ? scoreFeatures(st.features).score === ld.score : false);
    check("monthlyIncome has 12 entries", ld.monthlyIncome?.length === 12, `${ld.monthlyIncome?.[0]?.month} … ${ld.monthlyIncome?.[11]?.month}`);
    check("eligibleAmount is a multiple of ₹5,000 (≤ ₹5,00,000)", ld.eligibleAmount % 5000 === 0 && ld.eligibleAmount <= 500000, rupees(ld.eligibleAmount));
    const claimed = Number(/score \+(\d+)/.exec(ld.tip ?? "")?.[1] ?? 0);
    let recomputed = 0;
    if (st?.whatIf) {
      const again = improve(st.whatIf.key, st.features);
      recomputed = again ? scoreFeatures(again).score - ld.score : NaN;
    }
    check("tip's claimed improvement == re-computed score difference", claimed === recomputed, `${ld.tip} (recomputed +${recomputed})`);
    check("factors: 5 with level + explanation", ld.factors?.length === 5 && ld.factors.every((f: any) => f.level && f.explanation),
      (ld.factors ?? []).map((f: any) => `${f.name}=${f.value} ${f.level}`).join("; "));
    const countScores = async () => (await sql<{ n: number }[]>`select count(*)::int as n from loan_scores where merchant_id = ${merchantId}`)[0]?.n;
    const before = await countScores();
    const l2 = await api("GET", "/loan-score");
    const after = await countScores();
    check("second GET cached (1 hour)", after === before && l2.data?.score === ld.score, `${l2.ms} ms`);

    console.log("\n6) voice");
    const v = await api("POST", "/voice/command", { text: "aaj ka hisaab sunao", tts: false });
    const latest = (await api("GET", "/briefing/today")).data?.text ?? "";
    check("\"aaj ka hisaab sunao\" → first 2 briefing sentences + navigateTo briefing",
      v.data?.navigateTo === "briefing" && v.data?.replyText === firstSentences(latest, 2), v.data?.replyText ?? v.error?.message);
  } finally {
    await sql.end();
  }

  const failed = rows.filter((x) => !x.ok);
  console.log("\n| # | Check | Result |\n| --- | --- | --- |");
  rows.forEach((x, i) => console.log(`| ${i + 1} | ${x.step} | ${x.ok ? "PASS" : "FAIL"} |`));
  console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
  console.log("✅ P4 smoke passed");
}

main().catch((err: unknown) => {
  console.error(`\n❌ P4 smoke crashed: ${err instanceof Error ? err.stack : err}`);
  process.exit(1);
});
