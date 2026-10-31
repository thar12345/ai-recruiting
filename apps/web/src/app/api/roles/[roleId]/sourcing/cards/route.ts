import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import {
  sourcingCardsBands,
  sourcingCardsPageResponseSchema,
  type SourcingCardsPageResponse,
} from "@/features/roles/sourcing-cards-contract";
import {
  readSourcingCardsPage,
  requirementLabelsForRun,
  versionOfRows,
} from "@/features/roles/sourcing-chat-cards-data";
import { requirementLabelsOf } from "@/features/roles/sourcing-view-model";
import { readSourcingWorkspace } from "@/features/roles/sourcing-data";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const paramsSchema = z.strictObject({ roleId: z.uuid() });
const querySchema = z.strictObject({
  band: z.enum(sourcingCardsBands),
  page: z.string().regex(/^[1-9][0-9]{0,5}$/u),
  run: z.uuid(),
  thread: z.uuid(),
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
 * One page of one band of a run's candidate cards, for the chat's "Show more".
 * It is the read the page makes for the first hundred, through the same Member-
 * and Role-scoped doors, so a Member sees here exactly what the chat shows.
 * It is read-only and answers with stored state: no provider is called.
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
    const read = await readSourcingCardsPage(database, actor, {
      band: query.band,
      page: Number(query.page),
      roleId: params.data.roleId,
      runId: query.run,
      strategyId: query.thread,
    });
    if (!read.ok) {
      if (read.refusal === "forbidden") return refusal(403);
      return refusal(read.refusal === "not_found" ? 404 : 503);
    }
    const workspace = await readSourcingWorkspace(
      params.data.roleId,
      query.thread,
    );
    const snapshot =
      workspace.status === "read" && workspace.result.ok
        ? workspace.result.snapshot
        : null;
    // Only the chat's current version has requirement labels the web can read;
    // a run pinned to another version gets none, and the browser draws no
    // cards rather than label them from a version they were not judged against.
    const requirementLabels =
      read.rows.length === 0
        ? {}
        : requirementLabelsForRun(read.run, versionOfRows(read.rows), {
            currentVersionId: snapshot?.currentVersionId ?? null,
            labels: requirementLabelsOf(snapshot?.currentVersion?.spec ?? null),
          });
    const body: SourcingCardsPageResponse =
      sourcingCardsPageResponseSchema.parse({
        band: query.band,
        pagination: read.pagination,
        requirementLabels,
        review: read.review,
        rows: read.rows,
        run: read.run,
      });
    return Response.json(body, { headers: privateHeaders });
  } catch {
    return refusal(503);
  } finally {
    await database?.close().catch(() => undefined);
  }
}
