import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { candidateCompensationViewSchema } from "@/features/roles/compensation-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const querySchema = z.strictObject({
  result: z.uuid(),
  source: z.enum(["regular", "autonomous"]),
});
const headers = { "Cache-Control": "private, no-store" } as const;
const refusal = (status: number) => new Response(null, { headers, status });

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

/** Reads only the saved estimate; refreshing it never changes the review queue or starts inference. */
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
    const outcome = await database.loadCandidateCompensations({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: params.data.roleId,
      resultIds: [query.result],
      source: query.source,
    });
    if (outcome.outcome === "actor_forbidden") return refusal(403);
    if (outcome.outcome === "not_found") return refusal(404);
    if (outcome.outcome !== "loaded") return refusal(503);
    const row = outcome.rows.find((entry) => entry.resultId === query.result);
    if (row === undefined) return refusal(404);
    return Response.json(
      candidateCompensationViewSchema.parse({
        status: row.status,
        estimate: row.estimate,
        estimatedAt: row.estimatedAt,
      }),
      { headers },
    );
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
