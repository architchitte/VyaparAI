/**
 * Runs every supabase/migrations/*.sql file in name order.
 * Migrations must be idempotent (ON CONFLICT DO NOTHING / IF NOT EXISTS); there is no
 * tracking table, each file runs on every call. Run: npm run migrate
 */
import fs from "node:fs";
import path from "node:path";
import { createSql } from "../apps/api/src/lib/db";

const MIGRATIONS_DIR = path.join(__dirname, "..", "supabase", "migrations");

async function main(): Promise<void> {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    console.log("No migrations found.");
    return;
  }

  const sql = createSql({ max: 1 });
  try {
    for (const file of files) {
      const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      process.stdout.write(`→ ${file} ... `);
      await sql.begin(async (tx) => {
        await tx.unsafe(text);
      });
      console.log("ok");
    }
  } finally {
    await sql.end();
  }
}

main().catch((err: unknown) => {
  console.error("\nMigration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
