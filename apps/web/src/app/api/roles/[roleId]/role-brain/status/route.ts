import "server-only";

import {
  loadRoleBrainDiffWorkspace,
  loadRoleBrainWorkspace,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import {
  roleBrainStatusResponseSchema,
  type RoleBrainStatusResponse,
} from "@/features/chat/role-brain-status-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const privateHeaders = { "Cache-Control": "private, no-store" } as const;
const errorTokenPattern = /^[a-z0-9_]{1,64}$/u;
/** A stored error code is a token; anything else is reported as no code. */
const safeErrorCode = (code: string | null) =>
  code !== null && errorTokenPattern.test(code) ? code : null;
const refusal = (status: number) =>
  new Response(null, { headers: privateHeaders, status });

/**
 * The chat transcript card's poll: where the Role's extraction stands, as
 * tokens and counts only. It is read-only and projects what the Role page reads,
 * so the database doors apply the same Member and Role scope, and it carries no
 * transcript line, Role Brain text or provider message.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ roleId: string }> },
) {
  const actor = await requireActiveMember();
  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return refusal(404);

  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const query = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: params.data.roleId,
    };
    const [workspace, diff] = await Promise.all([
      loadRoleBrainWorkspace(database, query),
      loadRoleBrainDiffWorkspace(database, query),
    ]);
    if (
      (!workspace.ok && workspace.error.kind === "forbidden") ||
      (!diff.ok && diff.error.kind === "forbidden")
    ) {
      return refusal(403);
    }
    if (!workspace.ok || !diff.ok) return refusal(404);

    const { currentVersion, currentVersionId, latestApprovedVersionId } =
      workspace.workspace;
    const { generation } = workspace.workspace;
    const changeSet = diff.workspace.latestChangeSet;
    const body: RoleBrainStatusResponse = roleBrainStatusResponseSchema.parse({
      approval:
        currentVersionId === null
          ? "none"
          : latestApprovedVersionId === null
            ? "not_approved"
            : latestApprovedVersionId === currentVersionId
              ? "approved"
              : "changed_since_approval",
      currentVersionNumber: currentVersion?.versionNumber ?? null,
      diff:
        changeSet === null
          ? null
          : {
              changeSetId: changeSet.changeSetId,
              errorCode: safeErrorCode(changeSet.errorCode),
              proposalCount: changeSet.proposals.length,
              status: changeSet.status,
              transcriptId: changeSet.transcriptId,
            },
      generation:
        generation === null
          ? null
          : {
              errorCode: safeErrorCode(generation.errorCode),
              jobId: generation.jobId,
              status: generation.status,
              transcriptId: generation.transcriptId,
            },
      itemCount: currentVersion?.items.length ?? 0,
    });
    return Response.json(body, { headers: privateHeaders });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
