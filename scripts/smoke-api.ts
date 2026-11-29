/**
 * Smoke test against a RUNNING API (npm run dev:api), on freshly seeded demo data.
 *   npm run smoke                 → http://localhost:4000 (or API_BASE_URL)
 *   npm run smoke -- http://192.168.1.10:4000
 * Exits 1 on the first failed expectation group. Leaves data as it found it (entries are undone).
 */
import fs from "node:fs";
import path from "node:path";
import { briefingAudioResponse, briefingResponse } from "../apps/api/src/contracts/briefing";
import { envelope, type Schema } from "../apps/api/src/contracts/common";
import { khataOverviewResponse } from "../apps/api/src/contracts/khata";
import { loanScoreResponse } from "../apps/api/src/contracts/loanScore";
import { regularsProposeResponse, regularsResponse } from "../apps/api/src/contracts/regulars";
import { remindAllResponse, remindResponse } from "../apps/api/src/contracts/reminders";
import { restockProposeResponse, restockResponse } from "../apps/api/src/contracts/restock";
import { io } from "../apps/api/src/lib/realtimeClient";
import { adminHeaders, readEnvFile } from "./lib/envFile";

const BASE = (process.argv[2] ?? process.env.API_BASE_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const SRC = path.join(__dirname, "..", "apps", "api", "src");

type ApiResult<T = any> = { status: number; data?: T; meta?: { stub?: boolean }; error?: { code: string; message: string } };

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed++;
    console.log(`  ✅ ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    failures.push(name);
    console.log(`  ❌ ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function api<T = any>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult<T>> {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...adminHeaders(), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: T; meta?: { stub?: boolean }; error?: { code: string; message: string } };
  return { status: res.status, ...json };
}

/** Status + full envelope validated against the contract schema (docs/api.md). */
function checkContract(name: string, result: ApiResult, status: number, schema: Schema): void {
  const parsed = envelope(schema).safeParse({ data: result.data, ...(result.meta ? { meta: result.meta } : {}) });
  const issue = parsed.success ? "" : parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  check(name, result.status === status && parsed.success,
    result.status !== status ? `status ${result.status} ${result.error?.code ?? ""}` : issue || (result.meta?.stub ? "stub" : "live"));
}

/** Connect with one Socket.IO transport and wait for the "joined" ack (room merchant:<id>). */
function socketJoins(transport: "websocket" | "polling"): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = io(BASE, { transports: [transport], reconnection: false, timeout: 5000 });
    const timer = setTimeout(() => { socket.close(); reject(new Error("no joined event in 5 s")); }, 5000);
    socket.on("joined", (e: { room: string }) => { clearTimeout(timer); socket.close(); resolve(e.room); });
    socket.on("connect_error", (err: Error) => { clearTimeout(timer); socket.close(); reject(err); });
  });
}

function section(title: string): void {
  console.log(`\n${title}`);
}

/** Static safety check: only the proposals service (and executors themselves) may import executors. */
function executorImportViolations(): string[] {
  const allowed = new Set([path.join(SRC, "services", "proposals.ts")]);
  const executorsDir = path.join(SRC, "services", "executors");
  const bad: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.ts$/.test(entry.name) && !full.startsWith(executorsDir) && !allowed.has(full)) {
        const text = fs.readFileSync(full, "utf8");
        // type-only imports (e.g. ProposalType) are fine; anything that can reach executor code is not
        const imports = text.match(/^import\s+(?!type\b)[^;]*from\s+["'][^"']*executors(\/(?!types)[^"']*)?["']/gm);
        if (imports) bad.push(`${path.relative(SRC, full)}: ${imports.join(" | ")}`);
      }
    }
  };
  walk(SRC);
  return bad;
}

async function main(): Promise<void> {
  console.log(`Smoke test → ${BASE}`);

  section("Safety rule");
  const violations = executorImportViolations();
  check("executors imported only by services/proposals.ts", violations.length === 0, violations.join("; ") || "ok");

  section("Health");
  const health = await api("GET", "/health");
  check("GET /health → database ok", health.status === 200 && health.data?.database?.ok === true, `mocks on: ${health.data?.mocksOn?.join(", ") || "none"}`);

  section("Errors & merchant context");
  const missing = await api("GET", "/nope");
  check("unknown route → 404 ROUTE_NOT_FOUND", missing.status === 404 && missing.error?.code === "ROUTE_NOT_FOUND");
  const invalid = await api("GET", "/payments/check?amount=abc");
  check("bad query → 400 VALIDATION_ERROR", invalid.status === 400 && invalid.error?.code === "VALIDATION_ERROR");
  const badMerchant = await api("GET", "/home/summary", undefined, { "x-merchant-id": "not-a-uuid" });
  check("bad x-merchant-id → 400", badMerchant.status === 400 && badMerchant.error?.code === "INVALID_MERCHANT_ID");

  section("Home");
  const home = await api("GET", "/home/summary");
  const first = home.data?.latestPayments?.[0];
  check("todaySales = 8450", home.data?.todaySales === 8450, `got ${home.data?.todaySales}`);
  check("latestPayments[0] = Priya Nair ₹340", first?.name === "Priya Nair" && first?.amount === 340, `${first?.name} ₹${first?.amount}, ${first?.ago}`);
  check("changeVsSameWeekdayLastWeek ≈ +12%", Math.abs((home.data?.changeVsSameWeekdayLastWeek ?? 0) - 12) <= 1, `${home.data?.changeVsSameWeekdayLastWeek}%`);
  check("pendingSuggestions is a number", typeof home.data?.pendingSuggestions === "number", `${home.data?.pendingSuggestions}`);

  section("Khata");
  const khata = await api("GET", "/khata?sort=oldest");
  const top = khata.data?.customers?.[0];
  check("totalDue = 14050", khata.data?.totalDue === 14050, `got ${khata.data?.totalDue}`);
  check("recoveredThisMonth = 6800", khata.data?.recoveredThisMonth === 6800, `got ${khata.data?.recoveredThisMonth}`);
  check("oldest first = Deepak Tiwari, 21 days", top?.name === "Deepak Tiwari" && top?.daysOverdue === 21 && top?.isOld === true,
    `${top?.name} ${top?.daysOverdue}d isOld=${top?.isOld}`);
  const highest = await api("GET", "/khata?sort=highest");
  check("highest first = Mohanlal Yadav ₹3450", highest.data?.customers?.[0]?.name === "Mohanlal Yadav");

  section("Customers + voice khata entry");
  const search = await api("GET", "/customers/search?name=suresh");
  const suresh = search.data?.candidates?.find((c: any) => c.name === "Suresh Patil");
  check("search 'suresh' → Suresh Patil ₹450", suresh?.balance === 450, search.data?.candidates?.map((c: any) => c.name).join(", "));
  const typo = await api("GET", "/customers/search?name=sursh");
  check("fuzzy 'sursh' → Suresh Patil", typo.data?.candidates?.[0]?.name === "Suresh Patil", typo.data?.candidates?.map((c: any) => c.name).join(", "));

  const credit = await api("POST", "/khata/entries", { customerId: suresh?.customerId, type: "credit", amount: 200, note: "Suresh ka 200 udhaar", source: "voice" });
  check("credit ₹200 → newBalance 650", credit.status === 201 && credit.data?.newBalance === 650, `got ${credit.data?.newBalance}`);
  const afterCredit = await api("GET", "/khata");
  check("totalDue now 14250", afterCredit.data?.totalDue === 14250, `got ${afterCredit.data?.totalDue}`);
  const undo = await api("POST", `/khata/entries/${credit.data?.entry?.id}/undo`);
  check("undo → back to 450", undo.status === 200 && undo.data?.newBalance === 450, `got ${undo.data?.newBalance}`);
  const undoAgain = await api("POST", `/khata/entries/${credit.data?.entry?.id}/undo`);
  check("undo twice → 409 ALREADY_UNDONE", undoAgain.status === 409 && undoAgain.error?.code === "ALREADY_UNDONE");
  const over = await api("POST", "/khata/entries", { customerId: suresh?.customerId, type: "payment", amount: 9999, source: "manual" });
  check("payment above balance → 400", over.status === 400 && over.error?.code === "PAYMENT_EXCEEDS_BALANCE");

  section("Paisa aaya kya?");
  const no = await api("GET", "/payments/check?amount=500");
  check("₹500 → not_received", no.data?.status === "not_received" && no.data?.recent?.length === 4);
  const yes = await api("GET", "/payments/check?amount=340");
  check("₹340 → received from Priya Nair", yes.data?.status === "received" && yes.data?.matches?.[0]?.name === "Priya Nair",
    `${yes.data?.matches?.[0]?.name}, ${yes.data?.matches?.[0]?.ago}`);

  section("Proposals (safety layer)");
  const created = await api("POST", "/dev/proposals/test", { offerAmount: 10 });
  const id: string | undefined = created.data?.id;
  check("dev test proposal created as pending", created.status === 201 && created.data?.status === "pending");
  const fetched = await api("GET", `/proposals/${id}`);
  check("fetched by GET /proposals/:id while pending", fetched.status === 200 && fetched.data?.id === id && fetched.data?.status === "pending");
  const tooHigh = await api("POST", `/proposals/${id}/approve`, { edits: { offerAmount: 999 } });
  check("offer above max_offer_amount → 400 OFFER_TOO_HIGH", tooHigh.status === 400 && tooHigh.error?.code === "OFFER_TOO_HIGH");
  const badEdit = await api("POST", `/proposals/${id}/approve`, { edits: { customerId: "x" } });
  check("unknown edit field → 400", badEdit.status === 400);
  const approved = await api("POST", `/proposals/${id}/approve`, { edits: { offerAmount: 15 } });
  check("approve (offer 15) → executed, status sent", approved.status === 200 && approved.data?.proposal?.status === "sent" && approved.data?.proposal?.payload?.offer_amount === 15,
    `status ${approved.data?.proposal?.status}, message "${approved.data?.proposal?.preview?.message}"`);
  const again = await api("POST", `/proposals/${id}/approve`);
  check("approve twice → 409", again.status === 409 && again.error?.code === "PROPOSAL_NOT_PENDING");

  const audit = await api("GET", "/audit?limit=50");
  const trail = (audit.data?.entries ?? []).filter((e: any) => e.entityId === id).reverse().map((e: any) => `${e.actor}:${e.action}`);
  check("audit: created → approved → executed", trail.join(" → ") === "agent:proposal_created → merchant:proposal_approved → system:proposal_executed", trail.join(" → "));

  const undone = await api("POST", `/proposals/${id}/undo`);
  check("undo → status undone", undone.status === 200 && undone.data?.proposal?.status === "undone");
  const audit2 = await api("GET", "/audit?limit=10");
  check("audit has proposal_undone", (audit2.data?.entries ?? []).some((e: any) => e.entityId === id && e.action === "proposal_undone"),
    audit2.data?.entries?.[0]?.text);

  section("Stock");
  const stock = await api("GET", "/stock");
  const dead = (stock.data?.items ?? []).filter((i: any) => i.deadStock).map((i: any) => i.name);
  check("dead stock = Oats + Olive Oil", dead.includes("Oats (500g)") && dead.includes("Olive Oil (1L)"), dead.join(", "));

  section("Real-time (Socket.IO)");
  for (const transport of ["websocket", "polling"] as const) {
    const room = await socketJoins(transport).catch((err: Error) => `error: ${err.message}`);
    check(`${transport} → joined merchant room`, room.startsWith("merchant:"), room);
  }

  section("Regulars Radar + reminders (real; cleaned up afterwards)");
  checkContract("GET /khata", await api("GET", "/khata"), 200, khataOverviewResponse);
  const regulars = await api("GET", "/regulars");
  checkContract("GET /regulars", regulars, 200, regularsResponse);
  const regularNames = (regulars.data?.customers ?? []).map((c: any) => c.name);
  check("regulars: 5 missing incl. Mehta ji", regulars.data?.summary?.missing === 5 && regularNames.includes("Mehta ji"), regularNames.join(", "));
  const regularIds = (regulars.data?.customers ?? []).slice(0, 2).map((c: any) => c.customerId);
  const proposeRegulars = await api("POST", "/regulars/propose", { customerIds: regularIds });
  checkContract("POST /regulars/propose → 201", proposeRegulars, 201, regularsProposeResponse);
  check("one proposal per customer", proposeRegulars.data?.proposalIds?.length === regularIds.length);
  const proposeAgain = await api("POST", "/regulars/propose", { customerIds: regularIds });
  check("propose again → same proposals (no duplicates)",
    JSON.stringify(proposeAgain.data?.proposalIds) === JSON.stringify(proposeRegulars.data?.proposalIds));
  for (const pid of proposeRegulars.data?.proposalIds ?? []) await api("POST", `/proposals/${pid}/reject`, { reason: "smoke cleanup" });
  const badPropose = await api("POST", "/regulars/propose", { customerIds: [] });
  check("POST /regulars/propose with no ids → 400", badPropose.status === 400);

  const deepak = (khata.data?.customers ?? []).find((c: any) => c.name === "Deepak Tiwari");
  const remind = await api("POST", `/khata/${deepak?.customerId}/remind`);
  checkContract("POST /khata/:customerId/remind", remind, 200, remindResponse);
  check("reminder preview names Deepak Tiwari ₹2,100", /Deepak Tiwari/.test(remind.data?.messagePreview ?? "") && /2,100/.test(remind.data?.messagePreview ?? ""),
    remind.data?.messagePreview);
  const remindUndo = await api("POST", `/proposals/${remind.data?.proposalId}/undo`);
  check("undo reminder within grace → message cancelled", remindUndo.data?.undo?.details?.messageCancelled === true, remindUndo.data?.undo?.details?.notice);
  const remindAll = await api("POST", "/khata/remind-all");
  checkContract("POST /khata/remind-all", remindAll, 200, remindAllResponse);
  check("remind-all = 3 customers overdue > 15 days", remindAll.data?.count === 3, `count ${remindAll.data?.count}`);
  for (const pid of remindAll.data?.proposalIds ?? []) await api("POST", `/proposals/${pid}/undo`);

  section("Festival restock (real, P3)");

  const restock = await api("GET", "/restock");
  checkContract("GET /restock", restock, 200, restockResponse);
  const restockSuppliers = (restock.data?.suppliers ?? []).map((s: any) => s.name);
  check("restock: Gupta Traders + Shree Patang Bhandar, Sankranti",
    restockSuppliers.join() === "Gupta Traders,Shree Patang Bhandar" && /Sankranti/.test(restock.data?.festival?.name ?? ""),
    `${restockSuppliers.join(", ")}; total ₹${restock.data?.total}`);
  const restockItems = (restock.data?.suppliers ?? []).flatMap((s: any) => s.items).map((i: any) => ({ itemId: i.itemId, qty: i.suggestedQty }));
  const proposeRestock = await api("POST", "/restock/propose", { items: restockItems });
  checkContract("POST /restock/propose → 201", proposeRestock, 201, restockProposeResponse);
  check("one proposal per supplier", proposeRestock.data?.proposalIds?.length === 2, `${proposeRestock.data?.proposalIds?.length}`);
  // real proposals now (P3): reject them so the smoke leaves nothing pending
  for (const pid of proposeRestock.data?.proposalIds ?? []) await api("POST", `/proposals/${pid}/reject`, { reason: "smoke test" });

  section("Briefing + loan score (P4, contracts)");

  checkContract("GET /briefing/today", await api("GET", "/briefing/today"), 200, briefingResponse);
  checkContract("GET /briefing/today/audio", await api("GET", "/briefing/today/audio"), 200, briefingAudioResponse);
  checkContract("GET /loan-score", await api("GET", "/loan-score"), 200, loanScoreResponse);

  section("Security + panic switches (P5)");

  const noToken = await fetch(`${BASE}/dev/proposals/test`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("POST /dev/* without x-admin-token → 401", noToken.status === 401, `status ${noToken.status}`);
  const mode = await api("GET", "/dev/mode");
  check("GET /dev/mode with token → flags", mode.status === 200 && typeof mode.data?.flags?.mockPaytm === "boolean",
    mode.status === 200 ? JSON.stringify(mode.data.flags) : `status ${mode.status} ${mode.error?.code ?? ""}`);
  const full = await api("GET", "/health/full");
  const svc = Object.keys(full.data?.services ?? {}).sort().join(",");
  check("GET /health/full → 5 services", full.status === 200 && svc === "db,llm,paytm,sarvam,whatsapp",
    Object.entries(full.data?.services ?? {}).map(([k, v]: [string, any]) => `${k} ${v.ok ? "ok" : "DOWN"} ${v.mode}`).join(", "));

  // No secret from apps/api/.env may appear in any response body.
  const envValues = readEnvFile();
  const secretKeys = ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY", "GROQ_API_KEY", "SARVAM_API_KEY", "PAYTM_KEY", "WHATSAPP_TOKEN", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "DEV_ADMIN_TOKEN", "DATABASE_URL"];
  const secrets = secretKeys.map((k) => [k, envValues[k]] as const).filter(([, v]) => v && v.length >= 6);
  const leaks: string[] = [];
  for (const url of ["/health", "/health/full", "/dev/mode", "/home/summary", "/khata", "/proposals", "/audit", "/demo/live", "/regulars", "/briefing/today", "/loan-score"]) {
    const body = await fetch(BASE + url, { headers: adminHeaders() }).then((r) => r.text());
    for (const [k, v] of secrets) if (body.includes(v!)) leaks.push(`${k} in ${url}`);
  }
  check("no secret (service-role key, Paytm key, tokens) in responses", leaks.length === 0, leaks.join("; ") || `${secrets.length} secrets × 11 endpoints`);

  const pendingAfter = await api("GET", "/proposals?status=pending");
  check("smoke left no pending proposals", (pendingAfter.data?.proposals ?? []).length === 0,
    `${pendingAfter.data?.proposals?.length ?? 0} pending`);

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error(`❌ SMOKE FAILED: ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("✅ Smoke test passed");
}

main().catch((err: unknown) => {
  console.error(`\n❌ Smoke test crashed: ${err instanceof Error ? err.message : err}`);
  console.error(`   Is the API running at ${BASE}? Start it with: npm run dev:api`);
  process.exit(1);
});
