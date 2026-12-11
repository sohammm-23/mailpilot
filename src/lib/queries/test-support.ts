import type { Database } from "@/lib/db";

/**
 * Minimal Drizzle query-builder mock for the read-only query tests.
 *
 * The builder records every call and resolves to `rows` when awaited, so a
 * helper can be tested without a Postgres connection. `collectSqlParams` walks
 * a Drizzle SQL condition to recover the bound parameters, which lets tests
 * assert that a query really was scoped to the signed-in user.
 */

type BuilderMethod =
  | "from"
  | "leftJoin"
  | "innerJoin"
  | "where"
  | "orderBy"
  | "limit"
  | "offset";

export type QueryCall = {
  method: BuilderMethod | "select";
  args: unknown[];
};

type Builder = {
  [K in BuilderMethod]: (...args: unknown[]) => Builder;
} & {
  then: (
    onFulfilled?: (value: unknown[]) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

export type QueryDbMock = {
  db: Database;
  calls: QueryCall[];
  builder: Builder;
  setRows: (rows: unknown[]) => void;
};

export function createQueryDbMock(initialRows: unknown[] = []): QueryDbMock {
  let rows = initialRows;
  const calls: QueryCall[] = [];

  const builder = {} as Builder;

  for (const method of [
    "from",
    "leftJoin",
    "innerJoin",
    "where",
    "orderBy",
    "limit",
    "offset",
  ] as const) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }

  builder.then = (onFulfilled, onRejected) =>
    Promise.resolve(rows).then(onFulfilled, onRejected);

  const select = (...args: unknown[]) => {
    calls.push({ method: "select", args });
    return builder;
  };

  return {
    db: { select } as unknown as Database,
    calls,
    builder,
    setRows(next) {
      rows = next;
    },
  };
}

type SqlChunk = {
  constructor?: { name?: string };
  value?: unknown;
  queryChunks?: SqlChunk[];
};

/** Recover the bound parameters from a Drizzle SQL expression. */
export function collectSqlParams(value: unknown): unknown[] {
  const params: unknown[] = [];

  function walk(chunk: unknown): void {
    if (!chunk || typeof chunk !== "object") return;
    const sql = chunk as SqlChunk;
    if (sql.constructor?.name === "Param") {
      params.push(sql.value);
    }
    if (Array.isArray(sql.queryChunks)) {
      for (const nested of sql.queryChunks) walk(nested);
    }
  }

  walk(value);
  return params;
}

/** The first argument passed to the mock builder's `where`. */
export function whereArgument(mock: QueryDbMock): unknown {
  return mock.calls.find((call) => call.method === "where")?.args[0];
}
