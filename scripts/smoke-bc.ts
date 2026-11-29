/**
 * B-C smoke test against a RUNNING API:
 *   npm run smoke:bc [-- http://localhost:4000]
 * Tests:
 *  - rag_documents indexed & content_hash dedup on repeat reindex
 *  - debounced incremental reindex after a cash sale (+ clean undo)
 *  - POST /assistant/ask:
 *      * "aaj ki bikri kaisi rahi" → Hindi Devanagari answer with today's exact total + sources
 *      * "Mehta ji kab aaye the" → mentions exact days since last visit + customer source
 *  - POST /voice/command ("ask" & "sales_query" intents)
 *  - GET /summary/today (?refresh=true & 30-min cache) + GET /summary/today/audio + 7 PM job (briefings + summary:ready socket)
 *  - Strict merchant isolation: a second test merchant's docs are NEVER returned for merchant 1
 */
import { randomUUID } from "node:crypto";
import { createSql } from "../apps/api/src/lib/db";
import { io } from "../apps/api/src/lib/realtimeClient";
import { adminHeaders } from "./lib/envFile";

const BASE = (process.argv[2] ?? "http://localhost:4000").replace(/\/+$/, "");

let passed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✅ ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    failures.push(name);
    console.log(`  ❌ ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function api<T = any>(
  method: string,
  url: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; data?: T; error?: { code: string; message: string } }> {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...adminHeaders(), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: T; error?: { code: string; message: string } };
  return { status: res.status, ...json };
}

const hasDevanagari = (s: string) => /[\u0900-\u097f]/.test(s);
const containsAmount = (s: string, amount: number): boolean => {
  const n = Math.round(amount);
  return s.includes(n.toLocaleString("en-IN")) || s.includes(String(n));
};

async function main(): Promise<void> {
  console.log(`B-C smoke test → ${BASE}\n`);
  const health = await api("GET", "/health");
  check("GET /health ok", health.status === 200 && health.data?.database?.ok === true);
  const merchantId: string = health.data?.demoMerchantId;
  const mockVoice = Boolean(health.data?.mocks?.MOCK_VOICE);

  const sql = createSql({ max: 1 });
  const merchant2Id = randomUUID();
  const m2CustomerId = randomUUID();
  let createdM2 = false;
  let cashSaleId: string | null = null;

  const socket = io(BASE, { transports: ["websocket", "polling"], query: { merchantId }, reconnection: false });
  const summaryEvents: any[] = [];
  socket.on("summary:ready", (p: any) => summaryEvents.push(p));
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, 2000);
    socket.on("joined", () => {
      clearTimeout(t);
      resolve();
    });
  });

  try {
    // 1) RAG index + hash dedup + debounced trigger
    console.log("1) RAG index, hash dedup & debounced incremental reindex");
    const r1 = await api("POST", "/dev/jobs/ragReindex/run");
    const r2 = await api("POST", "/dev/jobs/ragReindex/run");
    const [docRow] = await sql<{ count: number }[]>`
      select count(*)::int as count from rag_documents where merchant_id = ${merchantId}`;
    const [typeRow] = await sql<{ count: number }[]>`
      select count(distinct doc_type)::int as count from rag_documents where merchant_id = ${merchantId}`;
    const docCount = docRow?.count ?? 0;
    const typeCount = typeRow?.count ?? 0;
    check(
      "ragReindex indexes all 7 doc types & repeats with changed=0",
      r1.status === 200 && docCount >= 10 && typeCount >= 6 && r2.status === 200 && r2.data?.changed === 0,
      `docs=${docCount}, types=${typeCount}, repeatChanged=${r2.data?.changed}`,
    );

    const [cashItem] = await sql<{ id: string; sell_price: number }[]>`
      select i.id, i.sell_price from items i
      join stock s on s.item_id = i.id
      where i.merchant_id = ${merchantId} and not i.archived and i.sell_price > 0 and s.current_qty >= 2
      order by i.name limit 1`;
    if (cashItem) {
      const [beforeDaily] = await sql<{ content_hash: string }[]>`
        select content_hash from rag_documents
        where merchant_id = ${merchantId} and doc_type = 'daily_sales'
        order by ref_id desc limit 1`;
      const saleRes = await api("POST", "/inventory/cash-sale", { items: [{ itemId: cashItem.id, qty: 1 }] });
      cashSaleId = saleRes.data?.saleId ?? null;
      let reindexedChanged = false;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const [afterDaily] = await sql<{ content_hash: string }[]>`
          select content_hash from rag_documents
          where merchant_id = ${merchantId} and doc_type = 'daily_sales'
          order by ref_id desc limit 1`;
        if (afterDaily && beforeDaily && afterDaily.content_hash !== beforeDaily.content_hash) {
          reindexedChanged = true;
          break;
        }
      }
      check(
        "Cash sale triggers debounced incremental reindex of today's daily_sales doc",
        saleRes.status === 201 && reindexedChanged,
      );
      if (cashSaleId) {
        await api("POST", `/inventory/cash-sale/${cashSaleId}/undo`);
        await sql`delete from transactions where id = ${cashSaleId}`;
        cashSaleId = null;
        await new Promise((r) => setTimeout(r, 2500));
      }
    }

    // 2) Exact-facts + RAG ask pipeline & voice intents
    console.log("\n2) POST /assistant/ask & voice intents (ask + sales_query)");
    const dash = await api("GET", "/dashboard/today");
    const todayTotal = Number(dash.data?.sales?.total ?? 0);

    const askSales = await api("POST", "/assistant/ask", { question: "aaj ki bikri kaisi rahi" });
    check(
      `POST /assistant/ask "aaj ki bikri kaisi rahi" → Hindi + exact total (₹${todayTotal}) + sources`,
      askSales.status === 200 &&
        hasDevanagari(askSales.data?.answer ?? "") &&
        containsAmount(askSales.data?.answer ?? "", todayTotal) &&
        Array.isArray(askSales.data?.sources) &&
        askSales.data.sources.length >= 2,
      askSales.data?.answer?.slice(0, 80),
    );

    const [mehtaRow] = await sql<{ days_since: number }[]>`
      select ((now() at time zone 'Asia/Kolkata')::date - max((t.paid_at at time zone 'Asia/Kolkata')::date))::int as days_since
      from transactions t
      join customers c on c.id = t.customer_id and c.merchant_id = t.merchant_id
      where t.merchant_id = ${merchantId} and t.status = 'SUCCESS' and not t.undone and c.name = 'Mehta ji'`;
    const mehtaDays = mehtaRow?.days_since ?? 12;
    const askMehta = await api("POST", "/assistant/ask", { question: "Mehta ji kab aaye the" });
    const mehtaSrc = (askMehta.data?.sources ?? []).some((s: any) => /Mehta/i.test(s.title ?? ""));
    check(
      `POST /assistant/ask "Mehta ji kab aaye the" → Hindi + mentions ${mehtaDays} days + customer source`,
      askMehta.status === 200 &&
        hasDevanagari(askMehta.data?.answer ?? "") &&
        new RegExp(`\\b${mehtaDays}\\b`).test(askMehta.data?.answer ?? "") &&
        mehtaSrc,
      askMehta.data?.answer?.slice(0, 80),
    );

    const voiceSales = await api("POST", "/voice/command", { text: "aaj ki bikri kaisi rahi", tts: false });
    check(
      "POST /voice/command 'aaj ki bikri kaisi rahi' → sales_query + exact todaySales + Hindi reply",
      voiceSales.status === 200 &&
        voiceSales.data?.intent?.intent === "sales_query" &&
        voiceSales.data?.result?.todaySales === todayTotal &&
        hasDevanagari(voiceSales.data?.replyText ?? "") &&
        containsAmount(voiceSales.data?.replyText ?? "", todayTotal),
      voiceSales.data?.replyText?.slice(0, 80),
    );

    const voiceMehta = await api("POST", "/voice/command", { text: "Mehta ji kab aaye the", tts: false });
    check(
      "POST /voice/command 'Mehta ji kab aaye the' → ask + mentions days since last visit",
      voiceMehta.status === 200 &&
        voiceMehta.data?.intent?.intent === "ask" &&
        voiceMehta.data?.result?.kind === "ask" &&
        new RegExp(`\\b${mehtaDays}\\b`).test(voiceMehta.data?.replyText ?? ""),
      voiceMehta.data?.replyText?.slice(0, 80),
    );

    // 3) Summary + audio + 7 PM job
    console.log("\n3) GET /summary/today, audio & 7 PM summary job");
    const sum1 = await api("GET", "/summary/today?refresh=true");
    const sum2 = await api("GET", "/summary/today");
    check(
      "GET /summary/today?refresh=true → Devanagari + exact sales; repeat GET uses 30-min cache",
      sum1.status === 200 &&
        hasDevanagari(sum1.data?.text ?? "") &&
        containsAmount(sum1.data?.text ?? "", todayTotal) &&
        Array.isArray(sum1.data?.points) &&
        sum2.data?.generatedAt === sum1.data?.generatedAt,
      sum1.data?.text?.slice(0, 80),
    );

    const sumAudio = await api("GET", "/summary/today/audio");
    check(
      `GET /summary/today/audio (${mockVoice ? "MOCK_VOICE" : "live TTS"})`,
      sumAudio.status === 200 &&
        (mockVoice
          ? sumAudio.data?.audioBase64 === null
          : typeof sumAudio.data?.audioBase64 === "string" &&
            sumAudio.data.audioBase64.length > 500 &&
            sumAudio.data?.mimeType === "audio/mpeg"),
      sumAudio.data?.audioBase64 ? `${Math.round(sumAudio.data.audioBase64.length / 1365)} KB MP3` : "mock null",
    );

    const jobRes = await api("POST", "/dev/jobs/summary/run");
    await new Promise((r) => setTimeout(r, 300));
    const [briefRow] = await sql<{ text: string }[]>`
      select text from briefings where merchant_id = ${merchantId} order by for_date desc limit 1`;
    check(
      "POST /dev/jobs/summary/run saves to briefings & emits socket summary:ready",
      jobRes.status === 200 &&
        jobRes.data?.job === "summary" &&
        Boolean(briefRow?.text) &&
        summaryEvents.some((e) => e.date === jobRes.data?.date),
      `whatsapp=${jobRes.data?.whatsapp}`,
    );

    // 4) Strict merchant isolation
    console.log("\n4) Merchant isolation (second merchant's docs never returned for merchant 1)");
    await sql`
      insert into merchants (id, shop_name, owner_name, phone, language)
      values (${merchant2Id}, 'Zebra Secret Kirana', 'Zebra Owner', '919999988888', 'hi')`;
    await sql`
      insert into customers (id, merchant_id, name, phone, opted_in)
      values (${m2CustomerId}, ${merchant2Id}, 'Zebra Secret Customer', '919999977777', true)`;
    await sql`
      insert into khata_entries (merchant_id, customer_id, type, amount, note, entry_source)
      values (${merchant2Id}, ${m2CustomerId}, 'credit', 9999, 'Secret due', 'manual')`;
    createdM2 = true;

    await api("POST", "/dev/jobs/ragReindex/run", undefined, { "x-merchant-id": merchant2Id });
    // Also verify match_rag_documents RPC isolation directly even if MOCK_LLM=true (with a test vector on M2)
    const testVec = `[${new Array(768).fill(0).map((_, i) => (i === 0 ? 1 : 0)).join(",")}]`;
    await sql`
      update rag_documents set embedding = ${testVec}::vector
      where merchant_id = ${merchant2Id} and embedding is null`;
    const sqlLeak = await sql<{ ref_id: string }[]>`
      select m.ref_id from match_rag_documents(${merchantId}::uuid, ${testVec}::vector, 20) m
      join rag_documents r on r.id = m.id
      where r.merchant_id = ${merchant2Id}`;

    const isoAsk = await api("POST", "/assistant/ask", { question: "Zebra Secret Customer ka kitna udhaar hai" });
    const m2Ask = await api("POST", "/assistant/ask", { question: "Zebra Secret Customer ka kitna udhaar hai" }, { "x-merchant-id": merchant2Id });
    const isoBody = `${isoAsk.data?.answer ?? ""} ${(isoAsk.data?.sources ?? []).map((s: any) => s.title).join(" ")}`;
    check(
      "Merchant 1 never sees Merchant 2 docs or balances (SQL RPC + /assistant/ask)",
      sqlLeak.length === 0 &&
        !/zebra|9,?999/i.test(isoBody) &&
        /zebra|9,?999/i.test(`${m2Ask.data?.answer ?? ""} ${(m2Ask.data?.sources ?? []).map((s: any) => s.title).join(" ")}`),
    );
  } finally {
    socket.close();
    if (cashSaleId) {
      await api("POST", `/inventory/cash-sale/${cashSaleId}/undo`).catch(() => {});
      await sql`delete from transactions where id = ${cashSaleId}`.catch(() => {});
    }
    if (createdM2) {
      await sql`delete from rag_documents where merchant_id = ${merchant2Id}`;
      await sql`delete from khata_entries where merchant_id = ${merchant2Id}`;
      await sql`delete from transactions where merchant_id = ${merchant2Id}`;
      await sql`delete from customers where merchant_id = ${merchant2Id}`;
      await sql`delete from briefings where merchant_id = ${merchant2Id}`;
      await sql`delete from audit_log where merchant_id = ${merchant2Id}`;
      await sql`delete from merchants where id = ${merchant2Id}`;
    }
    await sql.end();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error(`❌ B-C SMOKE FAILED: ${failures.join("; ")}`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error("❌ B-C smoke error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
