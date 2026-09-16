import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import {
  loadSourcingRunHistory,
  type LoadSourcingRunHistoryResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import type { SourcingRunHistorySlotState } from "@/features/roles/sourcing-results/sourcing-results-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

export async function loadSourcingRunHistoryData(
  roleId: string,
): Promise<SourcingRunHistorySlotState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let result: LoadSourcingRunHistoryResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    result = await loadSourcingRunHistory(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_run_history_load_failed",
    );
    return Object.freeze({ correlationId, status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (result.outcome === "not_found") {
    return Object.freeze({ status: "not_found" as const });
  }
  if (result.outcome !== "ready") {
    return Object.freeze({ correlationId, status: "unavailable" as const });
  }
  return Object.freeze({
    history: result.history,
    status: "loaded" as const,
  });
}
