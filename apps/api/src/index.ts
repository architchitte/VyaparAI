import os from "node:os";
import { env } from "./lib/env";
import { createApp } from "./app";

const HOST = "0.0.0.0"; // reachable from a phone on the same Wi-Fi

createApp().listen(env.PORT, HOST, () => {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i!.address}:${env.PORT}`);
  console.log(`VyaparAI API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (lan.length) console.log(`  on your Wi-Fi: ${lan.join("  ")}  ← use as EXPO_PUBLIC_API_BASE_URL`);
  console.log(`  demo merchant: ${env.DEMO_MERCHANT_ID ?? "not set (run npm run seed)"}`);
});
