import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import { loadStrategyExpansion } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export async function loadStrategyExpansionPanelData(roleId: string) {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const result = await loadStrategyExpansion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.outcome === "forbidden") redirect("/not-authorized");
    if (result.outcome !== "ready") return result;
    return Object.freeze({
      actionIdempotencyKeys: Object.freeze(
        Object.fromEntries(
          result.workspace.proposals.map(({ proposalId }) => [
            proposalId,
            randomUUID(),
          ]),
        ),
      ),
      outcome: "ready" as const,
      requestIdempotencyKey: randomUUID(),
      workspace: result.workspace,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
