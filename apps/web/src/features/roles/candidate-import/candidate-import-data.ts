import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import { loadCandidateImports } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export async function loadCandidateImportPanelData(roleId: string) {
  const actor = await requireActiveMember();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
    readDiagnostics: await sourcingReadReporter(),
  });
  try {
    const result = await loadCandidateImports(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (result.outcome === "forbidden") redirect("/not-authorized");
    if (result.outcome !== "ready") return result;
    return Object.freeze({
      outcome: "ready" as const,
      repairIdempotencyKeys: Object.freeze(
        Object.fromEntries(
          result.workspace.imports.flatMap((item) =>
            item.rows.map((row) => [row.id, randomUUID()]),
          ),
        ),
      ),
      workspace: result.workspace,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  } finally {
    await database.close().catch(() => undefined);
  }
}
