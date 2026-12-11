import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getEnv } from "@/lib/env";
import * as schema from "@/lib/db/schema";

export type Database = PostgresJsDatabase<typeof schema>;

type GlobalWithDb = typeof globalThis & {
  __mailpilotSql?: ReturnType<typeof postgres>;
  __mailpilotDb?: Database;
};

const globalForDb = globalThis as GlobalWithDb;

function createDb(): Database {
  // `max: 10` keeps the long-running worker and the Next.js server from
  // exhausting Postgres connections; adjust per process if needed.
  const sql = postgres(getEnv().DATABASE_URL, { max: 10 });
  globalForDb.__mailpilotSql = sql;
  return drizzle(sql, { schema });
}

/** Lazily-created Drizzle client (survives HMR in dev via globalThis). */
export function getDb(): Database {
  if (!globalForDb.__mailpilotDb) {
    globalForDb.__mailpilotDb = createDb();
  }
  return globalForDb.__mailpilotDb;
}

/** Close the underlying postgres-js pool (used by the worker on shutdown). */
export async function closeDb(): Promise<void> {
  await globalForDb.__mailpilotSql?.end({ timeout: 5 });
  globalForDb.__mailpilotSql = undefined;
  globalForDb.__mailpilotDb = undefined;
}

/**
 * Proxy so `db.select()` works without connecting at import time. Importing
 * this module in tests is safe as long as nothing queries.
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, prop) {
    const real = getDb();
    const value = Reflect.get(real as object, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema };
