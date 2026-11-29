/** Isolated DB fixture, no sends. Validates status persistence, duplicates, ordering, tenant scope and inbound Hi. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getDb } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { installConsoleRedaction } from "../apps/api/src/lib/redact";
import { latestWhatsappDelivery, processWhatsappWebhook } from "../apps/api/src/services/whatsappStatus";

installConsoleRedaction();
const db = getDb();
const merchant = randomUUID();
const other = randomUUID();
const wamid = "SM" + randomUUID().replace(/-/g, "");
async function main() {
  const originalMerchant = env.DEMO_MERCHANT_ID;
  const originalAccount = env.TWILIO_ACCOUNT_SID;
  env.TWILIO_ACCOUNT_SID = "AC" + "a".repeat(32);
  try {
    await db`insert into merchants (id, shop_name, owner_name) values
      (${merchant}, 'Webhook test', 'Test'), (${other}, 'Other webhook test', 'Test')`;
    await db`insert into customers (merchant_id, name, phone) values (${merchant}, 'Test', '919000000000')`;
    const [m] = await db`insert into messages (merchant_id, to_phone, body, status, wa_message_id, mock)
      values (${merchant}, '919000000000', 'Test fixture', 'sent', ${wamid}, false) returning id`;
    const wrap = (params: Record<string, string>, kind = "status") => ({ provider: "twilio", kind,
      params: { AccountSid: env.TWILIO_ACCOUNT_SID!, MessageSid: wamid, ...params } });
    await processWhatsappWebhook(wrap({ MessageStatus: "queued" }));
    const [queued] = await db`select status from messages where merchant_id = ${merchant} and id = ${m!.id}`;
    assert.equal(queued!.status, "sent", "Provider queue progress must never requeue the app's send");
    const failure = wrap({ MessageStatus: "undelivered", ErrorCode: "63016", ErrorMessage: "Template needed", ChannelStatusMessage: "Outside messaging window" });
    await processWhatsappWebhook(failure);
    await processWhatsappWebhook(failure);
    let [row] = await db`select status, error_code, error from messages where merchant_id = ${merchant} and id = ${m!.id}`;
    assert.equal(row!.status, "failed"); assert.equal(row!.error_code, "63016"); assert.match(row!.error, /24 ghante/);
    const [audit] = await db`select count(*)::int as n from audit_log where merchant_id = ${merchant} and action = 'whatsapp_status'`;
    assert.equal(audit!.n, 1);
    const [detail] = await db`select details from audit_log where merchant_id = ${merchant} and entity_id = ${m!.id} and action = 'whatsapp_status'`;
    assert.equal(detail!.details.providerStatus, "undelivered");
    assert.equal(detail!.details.providerError.errorMessage, "Template needed");
    assert.equal(detail!.details.providerError.channelStatusMessage, "Outside messaging window");
    for (const status of ["delivered", "read", "sent", "delivered", "failed"]) {
      await processWhatsappWebhook(wrap({ MessageStatus: status }));
    }
    [row] = await db`select status, error from messages where merchant_id = ${merchant} and id = ${m!.id}`;
    assert.equal(row!.status, "read"); assert.equal(row!.error, null);
    env.DEMO_MERCHANT_ID = merchant;
    const latest = await latestWhatsappDelivery();
    assert.equal(latest?.status, "read");
    assert.equal(latest?.messageId, m!.id);
    await processWhatsappWebhook(wrap({ MessageSid: "SM" + randomUUID().replace(/-/g, ""),
      From: "whatsapp:+919000000000", To: "whatsapp:+14155238886", Body: "Hi", NumMedia: "0" }, "incoming"));
    const [incoming] = await db`select details from audit_log where merchant_id = ${merchant} and action = 'whatsapp_incoming'`;
    assert.equal(incoming!.details.isHi, true);
    const [foreign] = await db`select count(*)::int as n from audit_log where merchant_id = ${other}`;
    assert.equal(foreign!.n, 0);
    console.log("PASS: callback persistence, full error audit, duplicates, out-of-order statuses, tenant scope, incoming Hi (synthetic fixtures only)");
  } finally {
    env.DEMO_MERCHANT_ID = originalMerchant;
    env.TWILIO_ACCOUNT_SID = originalAccount;
    await db`delete from merchants where id in (${merchant}, ${other})`;
    await db.end();
  }
}
main().catch(() => { console.error("WhatsApp DB smoke failed"); process.exitCode = 1; });
