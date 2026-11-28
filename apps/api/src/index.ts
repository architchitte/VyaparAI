import os from "node:os";
import { env } from "./lib/env";
import { createApp } from "./app";
import { keepDbWarm } from "./lib/db";
import { prewarmSpeech } from "./lib/sarvam";
import { fixedSpeech } from "./services/agent/replies";

const HOST = "0.0.0.0"; // reachable from a phone on the same Wi-Fi

// Express 5 calls the listen callback with an error instead of throwing (e.g. port already in
// use). Exit in that case: a second copy must not stay alive holding DB connections — the
// Supabase session pooler allows only 15 clients in total.
const server = createApp().listen(env.PORT, HOST, (err?: Error) => {
  if (err) {
    const busy = (err as NodeJS.ErrnoException).code === "EADDRINUSE";
    console.error(busy ? `Port ${env.PORT} is already in use (is another API running?). Exiting.` : `Could not start: ${err.message}`);
    process.exit(1);
  }
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i!.address}:${env.PORT}`);
  console.log(`VyaparAI API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (lan.length) console.log(`  on your Wi-Fi: ${lan.join("  ")}  (use as EXPO_PUBLIC_API_BASE_URL)`);
  if (env.DATABASE_URL) keepDbWarm(); // no connection setup inside requests
  prewarmSpeech(fixedSpeech()); // fixed voice replies become instant
  console.log(`  demo merchant: ${env.DEMO_MERCHANT_ID ?? "not set (run npm run seed)"}`);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(`Server error: ${err.code ?? ""} ${err.message}`);
  process.exit(1);
});
