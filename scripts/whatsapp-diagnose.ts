/** Explicit Twilio diagnostic sends; --check-only is read-only. Bypasses MOCK_WHATSAPP, retains allowlist. */
import { createSql } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { logAudit } from "../apps/api/src/lib/audit";
import { installConsoleRedaction, maskPhone, redact } from "../apps/api/src/lib/redact";
import { isAllowlisted, reasonFor } from "../apps/api/src/lib/whatsapp";
import { parseTwilioContentVariables, sendTwilioMessage, twilioConfigProblem, twilioRequest, whatsappAddress, whatsappCallbackUrl, TwilioWhatsappError } from "../apps/api/src/lib/twilioWhatsapp";
installConsoleRedaction();
const rows: Array<{ Step: string; Result: string; Detail: string }> = [];
const record = (Step: string, ok: boolean, detail: string) => rows.push({ Step, Result: ok ? "PASS" : "FAIL", Detail: redact(detail) });
async function main() {
  const problem = twilioConfigProblem();
  record("Twilio configuration", !problem, problem ?? "Account SID, Auth Token and WhatsApp sender set (values hidden)");
  record("Status callback", new URL(whatsappCallbackUrl()).protocol === "https:", whatsappCallbackUrl());
  if (problem) return;
  const account = await twilioRequest<{ status: string; type: string }>(".json");
  record("Twilio account", account.status === "active", `status=${account.status}, type=${account.type}; sender enrollment verified by delivery`);
  console.log("Incoming webhook (POST):", whatsappCallbackUrl("/whatsapp/webhook"));
  if (process.argv.includes("--check-only")) return;
  const to = process.argv.find((s) => s.startsWith("--to="))?.slice(5) ?? env.DEMO_PHONES?.split(",")[0] ?? "";
  const address = whatsappAddress(to);
  record("Recipient allowlist", isAllowlisted(to), maskPhone(address));
  if (!isAllowlisted(to) || account.status !== "active") return;
  if (!env.DEMO_MERCHANT_ID || !env.DATABASE_URL) throw new Error("DEMO_MERCHANT_ID and DATABASE_URL are required to persist diagnostic delivery");
  const template = process.argv.includes("--template");
  if (template && !env.TWILIO_WHATSAPP_CONTENT_SID) throw new Error("Set TWILIO_WHATSAPP_CONTENT_SID to an approved HX... template for --template");
  const variables = template ? parseTwilioContentVariables(env.TWILIO_WHATSAPP_CONTENT_VARIABLES ?? "{}") : {};
  const body = "VyaparAI Twilio delivery diagnostic. Please reply Hi to open the 24-hour window.";
  const db = createSql({ max: 1 });
  try {
    const sid = await db.begin(async (tx) => {
      const [m] = await tx<{ id: string }[]>`insert into messages (merchant_id, to_phone, body, template_name, status, mock, note)
        values (${env.DEMO_MERCHANT_ID!}, ${address.replace(/^whatsapp:\+/, "")}, ${template ? "Twilio diagnostic template" : body},
          ${template ? "diagnostic_template" : "diagnostic_text"}, 'queued', false, 'Twilio diagnostic') returning id`;
      const sent = await sendTwilioMessage(address, template ? { contentSid: env.TWILIO_WHATSAPP_CONTENT_SID!, variables } : { body });
      const failed = ["failed", "undelivered", "canceled"].includes(sent.status);
      const code = sent.error_code == null ? null : String(sent.error_code);
      await tx`update messages set status = ${failed ? "failed" : "sent"}, sent_at = now(), wa_message_id = ${sent.sid},
        error_code = ${code}, error = ${failed ? reasonFor(code ?? undefined, sent.error_message ?? sent.status) : null}
        where merchant_id = ${env.DEMO_MERCHANT_ID!} and id = ${m!.id}`;
      await logAudit(env.DEMO_MERCHANT_ID!, "merchant", "whatsapp_diagnostic_accepted", "message", m!.id,
        { provider: "twilio", providerMessageId: sent.sid, providerStatus: sent.status, template }, tx);
      record(template ? "Template send" : "Text send", !failed, `Twilio ${sent.status}; SID=${sent.sid}${code ? `; error=${code}` : ""}. Acceptance is not delivery.`);
      return sent.sid;
    });
    const delivered = await twilioRequest<{ status: string; error_code: number | null; error_message: string | null }>(`/Messages/${sid}.json`);
    record("Provider status snapshot", !["failed", "undelivered", "canceled"].includes(delivered.status),
      `${delivered.status}${delivered.error_code ? `: ${reasonFor(String(delivered.error_code), delivered.error_message ?? "failed")}` : "; webhook will record subsequent delivery"}`);
  } finally { await db.end(); }
}
main().catch((err: unknown) => record("Diagnostic", false,
  err instanceof TwilioWhatsappError ? reasonFor(err.code, err.message) : err instanceof Error ? err.message : "Diagnostic failed"))
  .finally(() => {
    console.table(rows);
    console.log("Sandbox: send your join code to the Twilio sender, then Hi. 63015 = not joined; 63016 = outside 24-hour window; use an approved template or open the chat window.");
    if (rows.some((r) => r.Result === "FAIL")) process.exitCode = 1;
  });
