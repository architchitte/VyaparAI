import postgres from "postgres";
import { env } from "./env";

export type Sql = postgres.Sql;
/** A connection or an open transaction: anything you can run queries on. */
export type Queryable = postgres.Sql | postgres.TransactionSql;

/**
 * Direct Postgres connection (Supabase session pooler) for scripts, migrations and
 * heavy SQL. App code normally uses the supabase-js client in ./supabase.ts.
 */
export function createSql(options: { max?: number } = {}): Sql {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Add the Supabase session pooler URL to apps/api/.env");
  }
  return postgres(env.DATABASE_URL, {
    ssl: "require",
    max: options.max ?? 5,
    prepare: false, // safe with Supabase poolers
    onnotice: () => {},
  });
}
