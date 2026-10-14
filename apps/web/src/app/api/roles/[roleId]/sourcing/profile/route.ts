import "server-only";

import { loadSourcingRunReviewFacets } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const querySchema = z.strictObject({ result: z.uuid(), run: z.uuid() });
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
 * One candidate's saved profile for the Review step's Focus view, which loads
 * its list without profiles and reads the selected candidate's as it is
 * chosen. It is the same read, through the same Member- and Role-scoped door,
 * the page makes for the candidate it opens on.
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
    const outcome = await loadSourcingRunReviewFacets(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      includeCriteria: false,
      includeProfiles: true,
      resultIds: [query.result],
      roleId: params.data.roleId,
      runId: query.run,
    });
    if (outcome.outcome === "actor_forbidden") return refusal(403);
    if (outcome.outcome === "invalid_request") return refusal(400);
    if (outcome.outcome !== "loaded") return refusal(404);

    const profile = outcome.rows.find(
      (row) => row.resultId === query.result,
    )?.profile;
    if (profile === null || profile === undefined) return refusal(404);

    return Response.json(sourcingProfileResponseSchema.parse(profile), {
      headers: privateHeaders,
    });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
