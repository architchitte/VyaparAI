/** Read the tester's recent Twilio messages without sending or exposing credentials. */
import { env } from "../apps/api/src/lib/env";
import { installConsoleRedaction, maskPhone } from "../apps/api/src/lib/redact";
import { twilioRequest, whatsappAddress } from "../apps/api/src/lib/twilioWhatsapp";
installConsoleRedaction();
async function main() {
  const to = whatsappAddress(env.DEMO_PHONES?.split(",")[0] ?? "");
  const data = await twilioRequest<{ messages: Array<{ sid: string; status: string; from: string; to: string; error_code: number | null; error_message: string | null; date_created: string }> }>(
    `/Messages.json?PageSize=5`);
  console.log("Tester:", maskPhone(to));
  console.table(data.messages.map((m) => ({ sid: m.sid, status: m.status, from: maskPhone(m.from), to: maskPhone(m.to), code: m.error_code, error: m.error_message, created: m.date_created })));
}
main().catch((err: unknown) => { console.error(err instanceof Error ? err.message : "Twilio status check failed"); process.exitCode = 1; });
