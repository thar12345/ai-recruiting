import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import {
  loadStrategyWorkspace,
  type StrategyWorkspaceSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

export type StrategyWorkspaceDataState =
  | Readonly<{
      status: "ready";
      workspace: StrategyWorkspaceSnapshot;
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>;

/** Load the persisted Strategy projection without coupling it to A5 preview. */
export async function loadStrategyWorkspaceData(
  roleId: string,
): Promise<StrategyWorkspaceDataState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadStrategyWorkspace>>;
  let failureStage: "close" | "configuration" | "load" = "configuration";
  const correlationId = randomUUID();

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    failureStage = "load";
    result = await loadStrategyWorkspace(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    failureStage = "close";
    await database.close();
  } catch {
    webLogger.error(
      { correlation_id: correlationId, failure_stage: failureStage },
      "strategy_workspace_load_failed",
    );
    await database?.close().catch(() => undefined);
    return Object.freeze({ correlationId, status: "unavailable" });
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "not_found" });
  }

  return Object.freeze({ status: "ready", workspace: result.workspace });
}
