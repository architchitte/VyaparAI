/**
 * Detection jobs. They only PROPOSE (createProposal → pending); nothing is sent until the merchant
 * approves. Scheduled with node-cron in Asia/Kolkata for every merchant; also runnable on demand
 * in dev via POST /dev/jobs/:name/run.
 */
import cron from "node-cron";
import { getDb } from "../../lib/db";
import { IST_TIMEZONE } from "../../lib/time";
import { loadMerchant, type MerchantContext } from "../../lib/merchant";
import { runBriefingJob } from "../briefing";
import { regularsScan } from "./regularsScan";
import { restockScan } from "./restockScan";
import { udhaarScan } from "./udhaarScan";

export const JOBS = {
  restockScan: { schedule: "0 9 * * *", run: restockScan },
  udhaarScan: { schedule: "0 10 * * *", run: udhaarScan },
  regularsScan: { schedule: "0 18 * * *", run: regularsScan },
  // not a detection job: rebuilds the evening briefing (+ audio) and emits "briefing:ready"
  briefing: { schedule: "0 21 * * *", run: runBriefingJob },
} as const satisfies Record<string, { schedule: string; run: (m: MerchantContext) => Promise<unknown> }>;

export type JobName = keyof typeof JOBS;
export const JOB_NAMES = Object.keys(JOBS) as JobName[];

export function runJob(name: JobName, merchant: MerchantContext) {
  return JOBS[name].run(merchant);
}

async function runForAllMerchants(name: JobName): Promise<void> {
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
  for (const name of JOB_NAMES) {
    cron.schedule(JOBS[name].schedule, () => runForAllMerchants(name), { timezone: IST_TIMEZONE, name });
  }
  console.log(`  jobs: restockScan 09:00, udhaarScan 10:00, regularsScan 18:00, briefing 21:00 (${IST_TIMEZONE})`);
}
