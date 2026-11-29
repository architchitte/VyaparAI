/**
 * Full RAG reindex for all merchants (or --merchant=<uuid>):
 *   npm run rag:reindex
 */
import { getDb } from "../apps/api/src/lib/db";
import { reindexAllMerchants, reindexMerchant } from "../apps/api/src/services/rag/indexer";

async function main(): Promise<void> {
  const merchantArg = process.argv.slice(2).find((a) => a.startsWith("--merchant="))?.split("=")[1];
  try {
    const results = merchantArg
      ? [await reindexMerchant(merchantArg, { maxRateLimitWaitMs: 65_000 })]
      : await reindexAllMerchants({ maxRateLimitWaitMs: 65_000 });
    for (const r of results) {
      console.log(
        `[rag:reindex] merchant=${r.merchantId} total=${r.docsTotal} changed=${r.changed} unchanged=${r.unchanged} deleted=${r.deleted} embedded=${r.embedded} (${r.ms} ms)`,
      );
    }
  } finally {
    await getDb().end({ timeout: 5 });
  }
}

main().catch((err: unknown) => {
  console.error("❌ rag:reindex failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
