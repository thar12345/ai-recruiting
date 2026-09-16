import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import {
  loadSourcingRunEmployerFactsSummary,
  type SourcingRunEmployerFactsReadStore,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import type { EmployerFactRequestCounts } from "@provena/contracts";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export type EmployerFactsSummaryView =
  | Readonly<{ status: "none" }>
  | Readonly<{
      status: "ready";
      counts: EmployerFactRequestCounts;
      runNumber: number;
    }>
  | Readonly<{ status: "unavailable" }>;

export type EmployerFactsSummaryStore = SourcingRunEmployerFactsReadStore &
  Readonly<{ close(): Promise<void> }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * The latest Crust Run's persisted employer-facts requests. A Run that never
 * registered employer facts renders nothing rather than a zero.
 */
export async function loadEmployerFactsSummaryData(
  roleId: string,
  createStore: () =>
    EmployerFactsSummaryStore | Promise<EmployerFactsSummaryStore> = async () =>
    createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    }),
): Promise<EmployerFactsSummaryView> {
  const actor = await requireActiveMember();
  if (!uuidPattern.test(roleId)) return Object.freeze({ status: "none" });
  let store: EmployerFactsSummaryStore | undefined;
  try {
    store = await createStore();
    const result = await loadSourcingRunEmployerFactsSummary(store, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.outcome === "not_found")
      return Object.freeze({ status: "none" });
    if (result.outcome !== "ready")
      return Object.freeze({ status: "unavailable" });
    if (
      result.latestRun === null ||
      result.latestRun.counts.employerCount === 0
    )
      return Object.freeze({ status: "none" });
    return Object.freeze({
      counts: result.latestRun.counts,
      runNumber: result.latestRun.runNumber,
      status: "ready",
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await store?.close().catch(() => undefined);
  }
}
