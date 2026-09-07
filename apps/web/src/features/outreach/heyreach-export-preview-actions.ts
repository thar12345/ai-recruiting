"use server";

import "server-only";

import {
  parseHeyReachExportSnapshot,
  prepareHeyReachExportRequest,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { parseHeyReachExportScope } from "@provena/domain";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import type { HeyReachExportPreview } from "./heyreach-export-preview";

const inputSchema = z.object({ roleId: z.uuid(), scope: z.unknown() }).strict();
const resultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("loaded"), snapshot: z.unknown() }).strict(),
  z
    .object({
      outcome: z.enum(["actor_forbidden", "role_not_found", "invalid_request"]),
    })
    .strict(),
]);

/** On-open protected preview. Confirmation independently reloads and rechecks
 * the complete scope; this read never uploads bytes or establishes export intent. */
export async function loadHeyReachExportPreviewAction(
  input: unknown,
): Promise<HeyReachExportPreview> {
  const actor = await requireActiveMember();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { outcome: "unavailable" };
  const scope = parseHeyReachExportScope(parsed.data.scope);
  if (scope === null) return { outcome: "unavailable" };
  let database: Database | undefined;
  let forbidden = false;
  let preview: HeyReachExportPreview = { outcome: "unavailable" };
  try {
    const prepared = await prepareHeyReachExportRequest({
      roleId: parsed.data.roleId,
      scope,
      idempotencyKey: crypto.randomUUID(),
    });
    if (!prepared.ok) return preview;
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const query = {
      actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      ...prepared.value,
    };
    const parsedResult = resultSchema.safeParse(
      await database.loadExportCandidates(query),
    );
    if (!parsedResult.success) return preview;
    const result = parsedResult.data;
    forbidden = result.outcome === "actor_forbidden";
    const snapshot =
      result.outcome === "loaded"
        ? parseHeyReachExportSnapshot(result.snapshot, query)
        : null;
    if (snapshot !== null)
      preview = {
        outcome: "loaded",
        roleId: snapshot.roleId,
        scope: snapshot.scope,
        candidates: snapshot.candidates.map((candidate) => ({
          membershipId: candidate.membershipId,
          fullName: candidate.fullName,
          kind:
            candidate.kind === "exportable" ? "exportable" : "no_linkedin_url",
        })),
      };
  } catch {
    // No fallback people or mutation authority is derived from a failed read.
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (forbidden) redirect("/not-authorized");
  return preview;
}
