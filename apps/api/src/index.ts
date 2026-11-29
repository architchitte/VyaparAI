import http from "node:http";
import os from "node:os";
import { env } from "./lib/env";
import { watchEnvFile } from "./lib/envReload";
import { installConsoleRedaction } from "./lib/redact";
import { createApp } from "./app";
import { keepDbWarm } from "./lib/db";
import { apiBaseUrl, isLocalBaseUrl } from "./lib/publicUrl";
import { initRealtime } from "./lib/realtime";
import { loadModules } from "./lib/modules";
import { prewarmSpeech } from "./lib/elevenlabs";
import { fixedSpeech } from "./services/agent/replies";
import { startJobs } from "./services/jobs";
import { startDispatcher } from "./services/messageQueue";
import { startWhatsappInbox } from "./services/whatsappInbox";

installConsoleRedaction(); // no secrets / full phone numbers in the console

const HOST = "0.0.0.0"; // reachable from a phone on the same Wi-Fi

async function main() {
  const plugins = await loadModules();
  const server = http.createServer(createApp(plugins));
  initRealtime(server); // Socket.IO on the same port: rooms merchant:<id>

  // A second copy (port already in use) must exit instead of staying alive holding DB
  // connections — the Supabase session pooler allows only 15 clients in total.
  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(err.code === "EADDRINUSE"
      ? `Port ${env.PORT} is already in use (is another API running?). Exiting.`
      : `Server error: ${err.code ?? ""} ${err.message}`);
    process.exit(1);
  });

  server.listen(env.PORT, HOST, () => {
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === "IPv4" && !i.internal)
      .map((i) => `http://${i!.address}:${env.PORT}`);
    console.log(`VyaparAI API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
    if (lan.length) console.log(`  on your Wi-Fi: ${lan.join("  ")}  (use as EXPO_PUBLIC_API_BASE_URL)`);
    console.log(`  Paytm: ${env.MOCK_PAYTM ? "MOCK (test cashier)" : `${env.PAYTM_ENV}, webhook ${apiBaseUrl()}/paytm/webhook/link`}`);
    if (!env.MOCK_PAYTM && isLocalBaseUrl()) {
      console.warn("  ⚠ MOCK_PAYTM=false but API_BASE_URL is localhost: Paytm cannot reach the webhook. Run cloudflared and set API_BASE_URL.");
    }
    if (env.DATABASE_URL) {
      keepDbWarm(); // no connection setup inside requests
      startDispatcher(); // queued WhatsApp messages go out after SEND_DELAY_SECONDS (undo grace period)
      startWhatsappInbox(); // replay durably queued delivery callbacks after restarts
      startJobs(); // restockScan 09:00, udhaarScan 10:00, regularsScan 18:00 IST
    }
    console.log(`  WhatsApp (Twilio): ${env.MOCK_WHATSAPP ? "MOCK (all mock-sent)" : "live for DEMO_PHONES only, others mock-sent"}, send delay ${env.SEND_DELAY_SECONDS}s`);
    prewarmSpeech(fixedSpeech()); // fixed voice replies become instant
    watchEnvFile(); // API_BASE_URL (npm run tunnel) and DEV_ADMIN_TOKEN hot-reload from .env
    if (!env.DEV_ADMIN_TOKEN) console.warn("  ⚠ DEV_ADMIN_TOKEN not set: /dev/* answers 503 (npm run demo:prepare creates one)");
    console.log(`  LLM: Groq ${env.GROQ_MODEL ?? "(GROQ_MODEL not set)"}${env.GROQ_FALLBACK_MODEL ? ` → fallback ${env.GROQ_FALLBACK_MODEL}` : ""} → rules; guard ${env.LLM_MAX_PER_MINUTE}/min per model`);
    console.log(`  demo merchant: ${env.DEMO_MERCHANT_ID ?? "not set (run npm run seed)"}  ·  projector: http://localhost:${env.PORT}/demo/live`);
  });
}

main().catch((err: unknown) => {
  console.error("API startup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
