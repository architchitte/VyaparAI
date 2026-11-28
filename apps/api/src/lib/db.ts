import postgres from "postgres";
import { env } from "./env";

export type Sql = postgres.Sql;
/** A connection or an open transaction: anything you can run queries on. */
export type Queryable = postgres.Sql | postgres.TransactionSql;

/**
 * Direct Postgres connection (Supabase session pooler). Used by the API services and by the
 * scripts (migrate / seed / smoke). Numbers come back as JS numbers (numeric is parsed).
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
    types: {
      // numeric (oid 1700) → number. Amounts are ₹ with 2 decimals, well inside float precision.
      numeric: { to: 1700, from: [1700], serialize: (v: number) => String(v), parse: (v: string) => Number(v) },
    },
  });
}

let shared: Sql | undefined;

/** Shared pool for the API process. */
export function getDb(): Sql {
  shared ??= createSql({ max: 5 });
  return shared;
}
