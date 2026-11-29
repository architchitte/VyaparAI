/**
 * P2 end-to-end: udhaar reminders + Regulars Radar + WhatsApp queue, against a RUNNING API in mock
 * mode on freshly seeded data:
 *   npm run seed -- --reset
 *   npm run dev:api:mock            (MOCK_WHATSAPP=true, MOCK_PAYTM=true, MOCK_LLM=true)
 *   npm run smoke:p2
 * It changes demo data (Sunita pays her udhaar, Mehta ji comes back): re-seed before the demo.
 */
import { createSql } from "../apps/api/src/lib/db";
import { envelope, type Schema } from "../apps/api/src/contracts/common";
import { khataOverviewResponse } from "../apps/api/src/contracts/khata";
import { regularsResponse } from "../apps/api/src/contracts/regulars";
import { remindResponse } from "../apps/api/src/contracts/reminders";
import { io } from "../apps/api/src/lib/realtimeClient";
import { adminHeaders } from "./lib/envFile";

const BASE = (process.argv[2] ?? "http://localhost:4000").replace(/\/+$/, "");
type Res = { status: number; data?: any; meta?: unknown; error?: { code: string; message: string } };

const rows: Array<{ step: string; ok: boolean; detail: string }> = [];
function check(step: string, ok: boolean, detail = ""): boolean {
  rows.push({ step, ok, detail });
  console.log(`  ${ok ? "✅" : "❌"} ${step}${detail ? `  (${detail})` : ""}`);
  return ok;
}

async function api(method: string, url: string, body?: unknown): Promise<Res> {
  const res = await fetch(BASE + url, {
    method, headers: { "content-type": "application/json", ...adminHeaders() }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...((await res.json()) as object) };
}

function validates(r: Res, schema: Schema): string {
  const parsed = envelope(schema).safeParse({ data: r.data, ...(r.meta ? { meta: r.meta } : {}) });
  return parsed.success ? "" : parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(what: () => Promise<T | undefined>, timeoutMs: number): Promise<T | undefined> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await what();
    if (v !== undefined) return v;
    await sleep(1000);
  }
  return undefined;
}

async function main(): Promise<void> {
  console.log(`P2 smoke → ${BASE}`);
  const health = await api("GET", "/health");
  const mocks = health.data?.mocks ?? {};
  if (!mocks.MOCK_WHATSAPP || !mocks.MOCK_PAYTM) {
    console.error("❌ Needs MOCK_WHATSAPP=true and MOCK_PAYTM=true. Start the API with: npm run dev:api:mock");
    process.exit(1);
  }
  const delay = Number(health.data?.whatsapp?.sendDelaySeconds ?? 20);
  const merchantId: string = health.data?.demoMerchantId;
  const sql = createSql({ max: 1 });
  const events: Array<{ event: string; payload: any }> = [];
  const socket = io(BASE, { query: { merchantId }, transports: ["websocket", "polling"] });
  for (const e of ["payment:new", "khata:updated", "proposal:updated"]) socket.on(e, (payload: any) => events.push({ event: e, payload }));

  try {
    const khata0 = await api("GET", "/khata");
    if (khata0.data?.totalDue !== 14050) console.warn(`⚠ totalDue is ₹${khata0.data?.totalDue}, expected 14050: run npm run seed -- --reset first`);
    const idOf = (name: string): string => khata0.data?.customers?.find((c: any) => c.name === name)?.customerId;
    const sunita = idOf("Sunita Devi");

    console.log("\n1) udhaarScan");
    const scan = await api("POST", "/dev/jobs/udhaarScan/run");
    const pending = await api("GET", "/proposals?status=pending&type=udhaar_reminder");
    const names = (pending.data?.proposals ?? []).map((p: any) => p.customer?.name).sort();
    check("udhaarScan → Deepak, Mohanlal, Sunita only", names.join(",") === "Deepak Tiwari,Mohanlal Yadav,Sunita Devi", names.join(", "));
    const reasons = Object.fromEntries((pending.data?.proposals ?? []).map((p: any) => [p.customer?.name, p.reason]));
    check("only the oldest says 'sabse purana'", /sabse purana/.test(reasons["Deepak Tiwari"] ?? "")
      && !/sabse purana/.test(reasons["Sunita Devi"] ?? "") && !/sabse purana/.test(reasons["Mohanlal Yadav"] ?? ""), reasons["Deepak Tiwari"]);
    const deepakP = (pending.data?.proposals ?? []).find((p: any) => p.customer?.name === "Deepak Tiwari");
    check("priority = balance × daysOverdue", deepakP?.priority === 2100 * 21 && typeof deepakP?.payload?.reasonEn === "string",
      `${deepakP?.priority}, reasonEn "${deepakP?.payload?.reasonEn}"`);
    const again = await api("POST", "/dev/jobs/udhaarScan/run");
    const pending2 = await api("GET", "/proposals?status=pending&type=udhaar_reminder");
    check("run again → no duplicates", again.data?.created === 0 && pending2.data?.proposals?.length === 3, `created ${again.data?.created} (first run ${scan.data?.created})`);

    console.log("\n2) approve Sunita → undo within the grace period");
    const sunitaP = (pending.data?.proposals ?? []).find((p: any) => p.customer?.name === "Sunita Devi");
    const approved = await api("POST", `/proposals/${sunitaP?.id}/approve`);
    const [queued] = await sql<{ status: string; secs: number }[]>`
      select status, extract(epoch from send_at - now())::float as secs from messages where proposal_id = ${sunitaP?.id}`;
    check("approve → proposal sent, message queued", approved.data?.proposal?.status === "sent" && queued?.status === "queued",
      `queued, sends in ${queued?.secs?.toFixed(0)} s`);
    const undo = await api("POST", `/proposals/${sunitaP?.id}/undo`);
    const [cancelled] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${sunitaP?.id}`;
    const [link1] = await sql<{ status: string }[]>`select status from payment_links where proposal_id = ${sunitaP?.id}`;
    check("undo → message cancelled, proposal undone, link cancelled",
      undo.data?.proposal?.status === "undone" && cancelled?.status === "cancelled" && link1?.status === "cancelled" && undo.data?.undo?.details?.alreadySent === false,
      `${undo.data?.undo?.details?.notice}`);
    await sleep((delay + 6) * 1000);
    const [still] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${sunitaP?.id}`;
    check(`nothing sent after ${delay} s`, still?.status === "cancelled", still?.status);

    console.log("\n3) POST /khata/:id/remind (merchant tap) → sent after the delay → paid");
    const remind = await api("POST", `/khata/${sunita}/remind`);
    const remindIssue = validates(remind, remindResponse);
    check("remind → status sent, preview has ₹1,200 + link", remind.status === 200 && !remindIssue && /1,200/.test(remind.data?.messagePreview ?? "")
      && /mock-paytm\/pay\//.test(remind.data?.messagePreview ?? ""), remindIssue || remind.data?.messagePreview);
    const pid: string = remind.data?.proposalId;
    const started = Date.now();
    const sentStatus = await waitFor(async () => {
      const [m] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${pid}`;
      return m && m.status !== "queued" ? m.status : undefined;
    }, (delay + 20) * 1000);
    const waited = Math.round((Date.now() - started) / 1000);
    check(`message sent after ≈${delay} s (mock)`, sentStatus === "sent" && waited >= delay - 1, `${sentStatus} after ${waited} s`);
    check("socket proposal:updated messageStatus sent", events.some((e) => e.event === "proposal:updated" && e.payload.proposalId === pid && e.payload.messageStatus === "sent"));
    const [link] = await sql<{ paytm_link_id: string; amount: number }[]>`select paytm_link_id, amount from payment_links where proposal_id = ${pid} and status = 'issued'`;
    const pay = await api("POST", `/mock-paytm/pay/${link?.paytm_link_id}/complete`, { outcome: "success" });
    await sleep(1500);
    const sunitaKhata = await api("GET", `/khata/${sunita}`);
    const proposalAfter = await api("GET", `/proposals/${pid}`);
    check("pay mock link → balance 0, proposal done", pay.status === 200 && sunitaKhata.data?.balance === 0 && proposalAfter.data?.status === "done",
      `link ₹${link?.amount}, balance ${sunitaKhata.data?.balance}, ${proposalAfter.data?.status}`);
    const got = (name: string, pred: (p: any) => boolean = () => true) => events.some((e) => e.event === name && pred(e.payload));
    check("socket payment:new + khata:updated + proposal:updated done",
      got("payment:new") && got("khata:updated", (p) => p.customerId === sunita && p.balance === 0) && got("proposal:updated", (p) => p.proposalId === pid && p.status === "done"));

    console.log("\n4) regularsScan → Mehta ji → won_back");
    const rscan = await api("POST", "/dev/jobs/regularsScan/run");
    const winIds: string[] = rscan.data?.proposalIds ?? [];
    const winCards = (await Promise.all(winIds.map((id) => api("GET", `/proposals/${id}`)))).map((r) => r.data).filter(Boolean);
    const hiddenCheck = await api("GET", "/proposals?status=pending");
    const mehta = winCards.find((p: any) => p.customer?.name === "Mehta ji");
    check("regularsScan → ≥ 5 win-backs incl. Mehta ji, offer ≤ ₹30 (hidden from list)",
      winCards.length >= 5 &&
        mehta &&
        mehta.payload.offer_amount <= 30 &&
        (hiddenCheck.data?.proposals ?? []).every((p: any) => p.type !== "winback_offer"),
      `${winCards.length} created; Mehta ₹${mehta?.payload?.offer_amount}, "${mehta?.reason}"`);
    const rscan2 = await api("POST", "/dev/jobs/regularsScan/run");
    check("regularsScan again → no duplicates", rscan2.data?.created === 0, `first ${rscan.data?.created}, second ${rscan2.data?.created}`);
    const ok2 = await api("POST", `/proposals/${mehta?.id}/approve`);
    check("approve Mehta → sent, code VYAPAR<offer>", ok2.data?.proposal?.status === "sent" && ok2.data?.proposal?.payload?.code === `VYAPAR${mehta?.payload?.offer_amount}`,
      ok2.data?.proposal?.preview?.message);
    const mehtaSent = await waitFor(async () => {
      const [m] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${mehta?.id}`;
      return m && m.status !== "queued" ? m.status : undefined;
    }, (delay + 20) * 1000);
    check("Mehta's offer message sent", mehtaSent === "sent", mehtaSent);
    const visit = await api("POST", "/dev/simulate-visit", { customerId: mehta?.customer?.id, amount: 160 });
    const mehtaAfter = await api("GET", `/proposals/${mehta?.id}`);
    check("simulate-visit → won_back", visit.status === 201 && visit.data?.wonBack?.includes(mehta?.id) && mehtaAfter.data?.status === "won_back", mehtaAfter.data?.status);
    check("socket proposal:updated won_back", got("proposal:updated", (p) => p.proposalId === mehta?.id && p.status === "won_back"));

    console.log("\n5) contracts");
    const regulars = await api("GET", "/regulars");
    const regIssue = validates(regulars, regularsResponse);
    const mehtaCard = (regulars.data?.customers ?? []).find((c: any) => c.name === "Mehta ji");
    check("GET /regulars validates (zod)", regulars.status === 200 && !regIssue && regulars.meta === undefined, regIssue || "no meta.stub");
    check("Mehta ji card won_back, winbackRate > 0", mehtaCard?.status === "won_back" && regulars.data?.summary?.winbackRate > 0,
      `${mehtaCard?.status}, winbackRate ${regulars.data?.summary?.winbackRate}%`);
    const khata = await api("GET", "/khata");
    const khataIssue = validates(khata, khataOverviewResponse);
    const deepakRow = (khata.data?.customers ?? []).find((c: any) => c.name === "Deepak Tiwari");
    check("GET /khata validates (zod), lastReminderAt set", khata.status === 200 && !khataIssue && Boolean(deepakRow?.lastReminderAt), khataIssue || `Deepak ${deepakRow?.lastReminderAt}`);
  } finally {
    socket.close();
    await sql.end();
  }

  const failed = rows.filter((r) => !r.ok);
  console.log("\n| # | Check | Result |\n| --- | --- | --- |");
  rows.forEach((r, i) => console.log(`| ${i + 1} | ${r.step} | ${r.ok ? "PASS" : "FAIL"} |`));
  console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
  console.log("✅ P2 smoke passed (demo data changed: run npm run seed -- --reset before the demo)");
}

main().catch((err: unknown) => {
  console.error(`\n❌ P2 smoke crashed: ${err instanceof Error ? err.stack : err}`);
  process.exit(1);
});
