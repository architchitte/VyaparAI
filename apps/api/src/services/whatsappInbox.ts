/** Acknowledge callbacks after durable local enqueue; retry DB writes without delaying Meta. */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redact } from "../lib/redact";
import { processWhatsappWebhook } from "./whatsappStatus";

const directory = path.join(__dirname, "..", "..", ".cache", "whatsapp-webhooks");
let running = false;
let timer: NodeJS.Timeout | undefined;

export async function enqueueWhatsappWebhook(raw: Buffer): Promise<void> {
  await fs.mkdir(directory, { recursive: true });
  const name = createHash("sha256").update(raw).digest("hex") + ".json";
  // Publish only complete files so a crash during a write cannot leave a truncated JSON callback.
  const temporary = path.join(directory, name + "." + randomUUID() + ".tmp");
  await fs.writeFile(temporary, raw, { flag: "wx", mode: 0o600 });
  await fs.rename(temporary, path.join(directory, name));
  startWhatsappInbox();
  void drain();
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const names = await fs.readdir(directory).catch(() => [] as string[]);
    for (const name of names.filter((n) => /^[a-f0-9]{64}\.json$/.test(n)).slice(0, 50)) {
      const file = path.join(directory, name);
      try {
        await processWhatsappWebhook(JSON.parse(await fs.readFile(file, "utf8")));
        await fs.unlink(file);
      } catch (err) {
        console.error(redact(`[whatsapp] callback retained for retry: ${err instanceof Error ? err.message : String(err)}`));
      }
    }
  } finally { running = false; }
}

export function startWhatsappInbox(): void {
  if (timer) return;
  timer = setInterval(() => void drain(), 5000);
  timer.unref();
  void drain();
}
