/**
 * P3 end-to-end: festival-aware restock, against a RUNNING API in mock mode on freshly seeded data:
 *   npm run seed -- --reset
 *   npm run dev:api:mock            (MOCK_WHATSAPP=true, MOCK_LLM=true)
 *   npm run smoke:p3
 * It changes demo data (an order is received, stock goes up): re-seed before the demo.
 */
import { createSql } from "../apps/api/src/lib/db";
import { envelope, type Schema } from "../apps/api/src/contracts/common";
import { restockProposeResponse, restockResponse } from "../apps/api/src/contracts/restock";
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
const isMultiple = (q: number, p: number) => Math.abs(q / p - Math.round(q / p)) < 1e-9;
const cents = (n: number) => Math.round(n * 100);

async function main(): Promise<void> {
  console.log(`P3 smoke → ${BASE}`);
  const health = await api("GET", "/health");
  if (!health.data?.mocks?.MOCK_WHATSAPP) {
    console.error("❌ Needs MOCK_WHATSAPP=true. Start the API with: npm run dev:api:mock");
    process.exit(1);
  }
  const delay = Number(health.data?.whatsapp?.sendDelaySeconds ?? 20);
  const sql = createSql({ max: 1 });
  const stockOf = async (itemId: string) => {
    const [r] = await sql<{ current_qty: number; on_order_qty: number }[]>`select current_qty, on_order_qty from stock where item_id = ${itemId}`;
    return { current: Number(r?.current_qty), onOrder: Number(r?.on_order_qty) };
  };

  try {
    const pending0 = await api("GET", "/proposals?status=pending&type=restock_order");
    if ((pending0.data?.proposals?.length ?? 0) > 0) console.warn("⚠ pending restock proposals exist: run npm run seed -- --reset first");

    console.log("\n1) GET /restock");
    const r = await api("GET", "/restock");
    const issue = validates(r, restockResponse);
    check("validates (zod), no meta.stub", r.status === 200 && !issue && r.meta === undefined, issue || "live");
    const d = r.data ?? {};
    check("festival = Makar Sankranti 2027-01-14", /Sankranti/.test(d.festival?.name ?? "") && d.festival?.date === "2027-01-14",
      `${d.festival?.name}, ${d.festival?.daysLeft} days, order by ${d.festival?.orderBy}`);
    const items: any[] = (d.suppliers ?? []).flatMap((s: any) => s.items.map((i: any) => ({ ...i, supplier: s.name })));
    const find = (re: RegExp) => items.find((i) => re.test(i.name));
    const til = find(/Til/), gud = find(/Gud/), moong = find(/Moongfali/), thread = find(/Kite Thread/);
    check("til, gud, moongfali, kite thread suggestedQty > 0", [til, gud, moong, thread].every((i) => i?.suggestedQty > 0),
      [til, gud, moong, thread].map((i) => `${i?.name ?? "?"} ${i?.suggestedQty}`).join(", "));
    check("til uses the learned boost from last Sankranti", /pichhli Sankranti/.test(til?.reason ?? "") && til?.boost >= 1.5 && til?.boost <= 5,
      `×${til?.boost}: ${til?.reason}`);
    const dead = (d.deadStock ?? []).map((x: any) => x.name);
    check("deadStock has Oats + Olive Oil", dead.includes("Oats (500g)") && dead.includes("Olive Oil (1L)"), dead.join(", "));
    const sumsOk = (d.suppliers ?? []).every((s: any) =>
      s.items.every((i: any) => cents(i.lineTotal) === cents(i.suggestedQty * i.unitCost))
      && cents(s.subtotal) === s.items.reduce((a: number, i: any) => a + cents(i.lineTotal), 0))
      && cents(d.total) === (d.suppliers ?? []).reduce((a: number, s: any) => a + cents(s.subtotal), 0);
    check("lineTotal / subtotal / total add up exactly", sumsOk, `total ₹${d.total}, cash ₹${d.cashAvailable}`);
    check("all quantities are multiples of packSize", items.length > 0 && items.every((i) => isMultiple(i.suggestedQty, i.packSize)), `${items.length} lines`);
    const names = (d.suppliers ?? []).map((s: any) => s.name);
    check("grouped under Gupta Traders + Shree Patang Bhandar", names.join() === "Gupta Traders,Shree Patang Bhandar"
      && til?.supplier === "Gupta Traders" && thread?.supplier === "Shree Patang Bhandar", names.join(", "));

    console.log("\n2) POST /restock/propose");
    const bad = await api("POST", "/restock/propose", { items: [{ itemId: til?.itemId, qty: 2.5 }] });
    check("qty not a multiple of packSize → 400", bad.status === 400 && bad.error?.code === "INVALID_QTY", bad.error?.message);
    const prop = await api("POST", "/restock/propose", { items: items.map((i) => ({ itemId: i.itemId, qty: i.suggestedQty })) });
    const propIssue = validates(prop, restockProposeResponse);
    check("valid list → 201, 2 proposals (one per supplier)", prop.status === 201 && !propIssue && prop.data?.proposalIds?.length === 2,
      propIssue || `${prop.data?.proposalIds?.length} ids`);
    const cards = await Promise.all((prop.data?.proposalIds ?? []).map((id: string) => api("GET", `/proposals/${id}`)));
    const gupta = cards.map((c) => c.data).find((p: any) => p?.supplier?.name === "Gupta Traders");
    check("proposal payload has items, total, festival, orderBy; reason with the math summary",
      gupta?.status === "pending" && Array.isArray(gupta?.payload?.items) && typeof gupta?.payload?.total === "number"
        && gupta?.payload?.festival?.name === "Makar Sankranti" && /^\d{4}-\d{2}-\d{2}$/.test(gupta?.payload?.orderBy ?? "")
        && /Sankranti \d+ din mein — \d+ items?, ₹/.test(gupta?.reason ?? ""),
      gupta?.reason);

    console.log("\n3) approve Gupta Traders → queued → undo within grace");
    const tilBefore = await stockOf(til?.itemId);
    const tilQty = gupta?.payload?.items?.find((i: any) => i.item_id === til?.itemId)?.qty ?? 0;
    const appr = await api("POST", `/proposals/${gupta?.id}/approve`);
    const [msg] = await sql<{ status: string; body: string }[]>`select status, body from messages where proposal_id = ${gupta?.id}`;
    const tilOn = await stockOf(til?.itemId);
    check("approve → sent, WhatsApp queued with numbered list", appr.data?.proposal?.status === "sent" && msg?.status === "queued" && /1\. .+ — \d+/.test(msg?.body ?? ""),
      msg?.body?.split("\n").slice(0, 2).join(" / "));
    check("on_order_qty increased by the ordered qty", tilOn.onOrder === tilBefore.onOrder + tilQty, `til on order ${tilBefore.onOrder} → ${tilOn.onOrder}`);
    const undo = await api("POST", `/proposals/${gupta?.id}/undo`);
    const [msgU] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${gupta?.id}`;
    const tilU = await stockOf(til?.itemId);
    check("undo → message cancelled, on_order reverted, proposal undone",
      undo.data?.proposal?.status === "undone" && msgU?.status === "cancelled" && tilU.onOrder === tilBefore.onOrder,
      `${undo.data?.undo?.details?.notice}; on order ${tilU.onOrder}`);

    console.log("\n4) propose + approve again → sent → received");
    const prop2 = await api("POST", "/restock/propose", { items: items.filter((i) => i.supplier === "Gupta Traders").map((i) => ({ itemId: i.itemId, qty: i.suggestedQty })) });
    const gid: string = prop2.data?.proposalIds?.[0];
    await api("POST", `/proposals/${gid}/approve`);
    const end = Date.now() + (delay + 20) * 1000;
    let sent: string | undefined;
    while (Date.now() < end) {
      const [m] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${gid}`;
      if (m && m.status !== "queued") { sent = m.status; break; }
      await sleep(1000);
    }
    check(`order message sent after ≈${delay} s (mock)`, sent === "sent", sent);
    const rec = await api("POST", `/restock/${gid}/received`);
    const tilR = await stockOf(til?.itemId);
    check("received → stock increased, on order back, proposal done",
      rec.status === 200 && rec.data?.proposal?.status === "done" && tilR.current === tilBefore.current + tilQty && tilR.onOrder === tilBefore.onOrder,
      `til stock ${tilBefore.current} → ${tilR.current}`);
    const rec2 = await api("POST", `/restock/${gid}/received`);
    check("received twice → 409", rec2.status === 409, rec2.error?.code);

    console.log("\n5) restockScan twice (Chai Patti dropped to 2 packs → regular low stock at Gupta Traders)");
    await sql`update stock set current_qty = 2 where item_id = (select id from items where merchant_id = ${health.data?.demoMerchantId} and name = 'Chai Patti (250g)')`;
    const s1 = await api("POST", "/dev/jobs/restockScan/run");
    const s2 = await api("POST", "/dev/jobs/restockScan/run");
    const pend = await api("GET", "/proposals?status=pending&type=restock_order");
    const perSupplierCategory = new Map<string, number>();
    for (const p of pend.data?.proposals ?? []) {
      const k = `${p.supplier?.name}|${p.category}`;
      perSupplierCategory.set(k, (perSupplierCategory.get(k) ?? 0) + 1);
    }
    const guptaRegular = (pend.data?.proposals ?? []).find((p: any) => p.supplier?.name === "Gupta Traders" && p.category === "stock_order");
    check("scan 1 creates the Gupta stock_order, scan 2 only updates it", s1.data?.created >= 1 && s2.data?.created === 0 && s2.data?.updated >= 1
      && guptaRegular?.payload?.items?.some((i: any) => /Chai Patti/.test(i.name)),
      `run 1 created ${s1.data?.created}/updated ${s1.data?.updated}, run 2 created ${s2.data?.created}/updated ${s2.data?.updated}; low: ${s1.data?.lowStock?.join(", ")}`);
    check("at most one pending proposal per supplier + category", [...perSupplierCategory.values()].every((n) => n === 1) && perSupplierCategory.get("Gupta Traders|stock_order") === 1,
      [...perSupplierCategory].map(([k, v]) => `${k}: ${v}`).join(", "));

    console.log("\n6) voice");
    const v = await api("POST", "/voice/command", { text: "kal ke liye kya mangwana hai" });
    const vt: string = v.data?.replyText ?? "";
    check("\"kal ke liye kya mangwana hai\" → festival items + order-by date, navigate restock",
      /(til|moongfali|gud|manja)/i.test(vt) && /\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) tak|aaj hi/.test(vt) && v.data?.navigateTo === "restock", vt);
  } finally {
    await sql.end();
  }

  const failed = rows.filter((x) => !x.ok);
  console.log("\n| # | Check | Result |\n| --- | --- | --- |");
  rows.forEach((x, i) => console.log(`| ${i + 1} | ${x.step} | ${x.ok ? "PASS" : "FAIL"} |`));
  console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
  console.log("✅ P3 smoke passed (demo data changed: run npm run seed -- --reset before the demo)");
}

main().catch((err: unknown) => {
  console.error(`\n❌ P3 smoke crashed: ${err instanceof Error ? err.stack : err}`);
  process.exit(1);
});
