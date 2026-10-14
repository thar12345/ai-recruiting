import { attachDatabasePool } from "@vercel/functions";

import type { PrismaClient } from "./generated/prisma/client.ts";
import type { ReadDiagnosticPool } from "./read-diagnostic-pool.ts";

/** One Prisma client and the pool beneath it, retained for a server instance. */
export interface SharedDatabaseRuntime {
  readonly client: PrismaClient;
  readonly pool: ReadDiagnosticPool | undefined;
}

interface SharedDatabaseRuntimeRegistry {
  readonly runtimes: Map<string, SharedDatabaseRuntime>;
  constructions: number;
  poolErrors: number;
}

declare global {
  var __provenaSharedDatabaseRuntimes:
    SharedDatabaseRuntimeRegistry | undefined;
}

// The registry lives on globalThis because Next transpiles this package and
// development hot reloads re-evaluate its modules; a module constant would
// build a second pool beside the one still holding connections.
function registry(): SharedDatabaseRuntimeRegistry {
  globalThis.__provenaSharedDatabaseRuntimes ??= {
    runtimes: new Map(),
    constructions: 0,
    poolErrors: 0,
  };
  return globalThis.__provenaSharedDatabaseRuntimes;
}

export function sharedRuntimeKey(
  runtime: string,
  executionProfile: string | undefined,
  connectionString: string,
): string {
  return `${runtime}|${executionProfile ?? ""}|${connectionString}`;
}

/**
 * Return the retained runtime for `key`, building it on first use. A
 * construction that throws is never retained, so the next call retries.
 */
export function acquireSharedDatabaseRuntime(
  key: string,
  construct: () => SharedDatabaseRuntime,
): SharedDatabaseRuntime {
  const state = registry();
  const existing = state.runtimes.get(key);
  if (existing !== undefined) return existing;
  const runtime = construct();
  state.runtimes.set(key, runtime);
  state.constructions += 1;
  if (runtime.pool !== undefined) {
    try {
      attachDatabasePool(runtime.pool);
    } catch {
      // Keeping the function alive for idle-connection cleanup is an
      // optimisation; it must never fail a data read.
    }
  }
  return runtime;
}

/**
 * Count an idle-connection error on a shared pool. The error itself carries
 * connection details, so only the count is kept and this never throws.
 */
export function recordSharedPoolError(): void {
  const state = registry();
  state.poolErrors += 1;
}

/** Content-free counters for tests and diagnostics; no key or credential. */
export function sharedDatabaseRuntimeStatistics(): {
  readonly constructions: number;
  readonly poolErrors: number;
  readonly runtimes: number;
  readonly totalConnections: number;
  readonly idleConnections: number;
} {
  const state = registry();
  let totalConnections = 0;
  let idleConnections = 0;
  for (const { pool } of state.runtimes.values()) {
    totalConnections += pool?.totalCount ?? 0;
    idleConnections += pool?.idleCount ?? 0;
  }
  return {
    constructions: state.constructions,
    poolErrors: state.poolErrors,
    runtimes: state.runtimes.size,
    totalConnections,
    idleConnections,
  };
}

/** Test-only: disconnect, end the pool of and forget every retained runtime. */
export async function resetSharedDatabaseRuntimes(): Promise<void> {
  const state = registry();
  const runtimes = [...state.runtimes.values()];
  state.runtimes.clear();
  state.constructions = 0;
  state.poolErrors = 0;
  await Promise.allSettled(
    runtimes.flatMap(({ client, pool }) => [
      client.$disconnect(),
      pool?.end() ?? Promise.resolve(),
    ]),
  );
}
