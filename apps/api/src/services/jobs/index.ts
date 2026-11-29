/**
 * Detection jobs. They only PROPOSE (createProposal → pending); nothing is sent until the merchant
 * approves. Scheduled with node-cron in Asia/Kolkata for every merchant; also runnable on demand
 * in dev via POST /dev/jobs/:name/run (including POST /dev/jobs/scan-all/run).
 */
import cron from "node-cron";
import { getDb } from "../../lib/db";
import { IST_TIMEZONE } from "../../lib/time";
import { loadMerchant, type MerchantContext } from "../../lib/merchant";
import { areJobsPaused } from "../../lib/runtimeFlags";
import { runBriefingJob, runSummaryJob } from "../briefing";
import { reindexMerchant } from "../rag/indexer";
import { clearanceScan } from "./clearanceScan";
import { paymentScan } from "./paymentScan";
import { regularsScan } from "./regularsScan";
import { restockScan } from "./restockScan";
import { udhaarScan } from "./udhaarScan";

export async function scanAll(merchant: MerchantContext) {
  const restock = await restockScan(merchant);
  const udhaar = await udhaarScan(merchant);
  const payment = await paymentScan(merchant);
  const clearance = await clearanceScan(merchant);
  return { job: "scan-all", restock, udhaar, payment, clearance };
}

export const JOBS = {
  restockScan: { schedule: "0 9 * * *", run: restockScan },
  udhaarScan: { schedule: "0 10 * * *", run: udhaarScan },
  paymentScan: { schedule: "*/15 * * * *", run: paymentScan },
  clearanceScan: { schedule: "0 11 * * *", run: clearanceScan },
  "scan-all": { schedule: "*/15 * * * *", run: scanAll },
  ragReindex: { schedule: "*/15 * * * *", run: (m: MerchantContext) => reindexMerchant(m.id) },
  regularsScan: { schedule: "0 18 * * *", run: regularsScan },
  // 19:00 IST daily summary + socket "summary:ready" + WhatsApp if merchant phone is allowlisted
  summary: { schedule: "0 19 * * *", run: runSummaryJob },
  // not a detection job: rebuilds the evening briefing (+ audio) and emits "briefing:ready" / "summary:ready"
  briefing: { schedule: "0 21 * * *", run: runBriefingJob },
} as const satisfies Record<string, { schedule: string; run: (m: MerchantContext) => Promise<unknown> }>;

export type JobName = keyof typeof JOBS;
export const JOB_NAMES = Object.keys(JOBS) as JobName[];

export function runJob(name: JobName, merchant: MerchantContext) {
  return JOBS[name].run(merchant);
}

async function runForAllMerchants(name: JobName): Promise<void> {
  if (areJobsPaused()) return;
  const rows = await getDb()<{ id: string }[]>`select id from merchants order by created_at`;
  for (const { id } of rows) {
    try {
      const merchant = await loadMerchant(id);
      if (merchant) console.log(`[jobs] ${name} ${merchant.shopName}:`, JSON.stringify(await runJob(name, merchant)));
    } catch (err) {
      console.error(`[jobs] ${name} failed for merchant ${id}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

let started = false;

export function startJobs(): void {
  if (started) return;
  started = true;
  // Unified 15-minute runner for all suggestion scans + incremental RAG reindex, plus 19:00 summary & 21:00 briefing
  cron.schedule("*/15 * * * *", () => runForAllMerchants("scan-all"), { timezone: IST_TIMEZONE, name: "scan-all" });
  cron.schedule("*/15 * * * *", () => runForAllMerchants("ragReindex"), { timezone: IST_TIMEZONE, name: "ragReindex" });
  cron.schedule(JOBS.summary.schedule, () => runForAllMerchants("summary"), { timezone: IST_TIMEZONE, name: "summary" });
  cron.schedule(JOBS.briefing.schedule, () => runForAllMerchants("briefing"), { timezone: IST_TIMEZONE, name: "briefing" });
  console.log(`  jobs: scan-all & ragReindex every 15m, summary 19:00, briefing 21:00 (${IST_TIMEZONE})`);
}
