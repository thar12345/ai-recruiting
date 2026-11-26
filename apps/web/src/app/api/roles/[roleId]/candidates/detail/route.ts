import "server-only";

import { loadRoleCandidateDetail } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { candidateDetailResponseSchema } from "@/features/roles/candidate-detail-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const querySchema = z.strictObject({ candidacy: z.uuid() });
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
 * One candidacy of the Role for the Candidates tab's slide-over: its saved
 * profile and where it stands in the pipeline. The tab lists candidacies
 * without either and reads the one a Member opens, through the Member- and
 * Role-scoped detail door, so a candidacy of another Role reads as not found.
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
    const outcome = await loadRoleCandidateDetail(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      candidacyId: query.candidacy,
      roleId: params.data.roleId,
    });
    if (outcome.outcome === "actor_forbidden") return refusal(403);
    if (outcome.outcome === "invalid_request") return refusal(400);
    if (outcome.outcome !== "loaded") return refusal(404);

    const { detail } = outcome;
    return Response.json(
      candidateDetailResponseSchema.parse({
        candidacyId: detail.candidacyId,
        currentCompanyName: detail.currentCompanyName,
        currentState: detail.currentState,
        currentTitle: detail.currentTitle,
        foundBy: detail.foundBy,
        fullName: detail.fullName,
        headline: detail.headline,
        history: detail.history.map((event) => ({
          actorDisplayName: event.actorDisplayName,
          actorKind: event.actorKind,
          fromState: event.fromState,
          occurredAt: event.occurredAt.toISOString(),
          sequenceNumber: event.sequenceNumber,
          toState: event.toState,
        })),
        linkedinOnly: detail.linkedinOnly,
        origin: detail.origin,
        profile: detail.profile,
        score: detail.score,
        stateSince: detail.stateSince.toISOString(),
        tier: detail.tier,
      }),
      { headers: privateHeaders },
    );
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
