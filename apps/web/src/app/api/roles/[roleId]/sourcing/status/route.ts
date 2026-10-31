import "server-only";

import {
  loadLinkedInImportStatus,
  loadSourcingStatus,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import {
  sourcingStatusResponseSchema,
  type SourcingStatusResponse,
} from "@/features/roles/sourcing-status-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const querySchema = z.strictObject({
  run: z.uuid().optional(),
  thread: z.uuid().optional(),
});
const privateHeaders = { "Cache-Control": "private, no-store" } as const;
const refusal = (status: number) =>
  new Response(null, { headers: privateHeaders, status });

/** A repeated key is refused rather than resolved to one of its values. */
function readQuery(url: string) {
  const { searchParams } = new URL(url);
  const entries: [string, string][] = [];
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key);
    if (values.length !== 1) return null;
    entries.push([key, values[0] ?? ""]);
  }
  const parsed = querySchema.safeParse(Object.fromEntries(entries));
  return parsed.success ? parsed.data : null;
}

/**
 * The Sourcing tab's poll: one small read of the facts whose change means the
 * rendered route is out of date. It is read-only and applies the Member and
 * Role scope the page loaders do, in the database door.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ roleId: string }> },
) {
  const actor = await requireActiveMember();
  const params = paramsSchema.safeParse(await context.params);
  const query = readQuery(request.url);
  if (!params.success) return refusal(404);
  if (query === null) return refusal(400);

  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadSourcingStatus(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      {
        roleId: params.data.roleId,
        runId: query.run ?? null,
        strategyId: query.thread ?? null,
      },
    );
    if (result.outcome === "actor_forbidden") return refusal(403);
    if (result.outcome !== "loaded") return refusal(404);
    const imports = await loadLinkedInImportStatus(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: params.data.roleId,
    });
    if (!imports.ok) {
      return refusal(imports.error.code === "forbidden" ? 403 : 404);
    }

    const { status } = result;
    const body: SourcingStatusResponse = sourcingStatusResponseSchema.parse({
      activeImport:
        imports.active === null
          ? null
          : {
              id: imports.active.importId,
              rowCount: imports.active.rowCount,
              runId: imports.active.runId,
              settledRowCount: imports.active.settledRowCount,
              status: imports.active.runStatus,
            },
      activeRun: status.activeRun,
      otherThreadTurnActive: status.otherThreadTurnActive,
      run:
        status.run === null
          ? null
          : {
              ...status.run,
              completedAt: status.run.completedAt?.toISOString() ?? null,
            },
      threadRun:
        status.threadRun === null
          ? null
          : {
              id: status.threadRun.id,
              matchCount: status.threadRun.matchCount,
              nearMissCount: status.threadRun.nearMissCount,
              notRecheckedCount: status.threadRun.notRecheckedCount,
              pendingJudgementCount: status.threadRun.pendingJudgementCount,
              persistedPages: status.threadRun.persistedPages,
              poolTotalCount: status.threadRun.poolTotalCount,
              recheckedCount: status.threadRun.recheckedCount,
              scannedCount: status.threadRun.scannedCount,
              status: status.threadRun.status,
            },
      viewedThreadCurrentVersionId: status.viewedThreadCurrentVersionId,
      viewedThreadRun:
        status.threadRun === null
          ? null
          : {
              cardCount:
                status.threadRun.matchCount === null ||
                status.threadRun.nearMissCount === null
                  ? null
                  : status.threadRun.matchCount +
                    status.threadRun.nearMissCount,
              costCapMicroUsd: status.threadRun.costCapMicroUsd,
              costMicroUsd: status.threadRun.costMicroUsd,
              id: status.threadRun.id,
              source: status.threadRun.source,
              status: status.threadRun.status,
            },
      viewedTurn:
        status.viewedTurn === null
          ? null
          : {
              ...status.viewedTurn,
              updatedAt: status.viewedTurn.updatedAt.toISOString(),
            },
    });
    return Response.json(body, { headers: privateHeaders });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
