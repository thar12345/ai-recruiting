import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { heyReachExportFileNameV1 } from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { createHeyReachExportStorage } from "@/server/heyreach-export-storage";

const paramsSchema = z.strictObject({ roleId: z.uuid(), exportId: z.uuid() });
const refusal = (status: number) =>
  new Response(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function GET(
  _request: Request,
  context: { params: Promise<{ roleId: string; exportId: string }> },
) {
  const actor = await requireActiveMember();
  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) return refusal(404);
  const { roleId, exportId } = parsed.data;
  const pair = { actorAuthUserId: actor.authUserId, actorMemberId: actor.id };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    // Filename operands are protected persisted facts, never query parameters or
    // arbitrary object metadata. Exports and their created time are immutable.
    const role = await database.loadRoleIdentity({ ...pair, roleId });
    if (role.outcome !== "loaded")
      return refusal(role.outcome === "actor_forbidden" ? 403 : 404);
    if (role.identity.roleId !== roleId) return refusal(404);
    const history = await database.loadExportHistory({ ...pair, roleId });
    if (history.kind !== "available") return refusal(503);
    const original = history.value.find((row) => row.exportId === exportId);
    if (original === undefined) return refusal(404);
    const result = await createHeyReachExportStorage().downloadExportObject(
      { actor: pair, roleId, exportId },
      database.loadCommittedExport,
    );
    if (result.outcome !== "downloaded")
      return refusal(
        result.outcome === "not_found"
          ? 404
          : result.outcome === "actor_forbidden"
            ? 403
            : 503,
      );
    return new Response(result.body.stream(), {
      headers: {
        ...result.headers,
        "Content-Disposition": `attachment; filename="${heyReachExportFileNameV1(
          role.identity.title,
          original.createdAt,
        )}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
