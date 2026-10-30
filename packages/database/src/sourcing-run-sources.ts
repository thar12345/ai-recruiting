/**
 * PRO-462. The source and requester of sourcing runs, read through
 * `private.load_sourcing_run_sources`. The review reads (the run picker's
 * unfinished runs and the results page) cannot carry these on their own
 * answers without changing a shape an older web build decodes, so the
 * repositories that serve them add this one read.
 */
export type SourcingRunSourceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingRunSource = Readonly<{
  requestedByName: string | null;
  source: "crust_search" | "exa_search" | "linkedin_url_import";
}>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumRunIds = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

/**
 * Reads the source and requester of the given runs of one Role, keyed by run
 * id. A run the door does not name (another Role's, or neither a search nor
 * an import) is absent from the map. Throws on any answer but `loaded`: the
 * caller has already been admitted for this Role by the read it serves, so
 * anything else is an inconsistent read, not a refusal to show.
 */
export async function readSourcingRunSources(
  execute: SourcingRunSourceQueryExecutor,
  input: Readonly<{
    actorAuthUserId: string;
    actorMemberId: string;
    roleId: string;
    runIds: readonly string[];
  }>,
): Promise<ReadonlyMap<string, SourcingRunSource>> {
  if (
    input.runIds.length < 1 ||
    input.runIds.length > maximumRunIds ||
    ![
      input.actorAuthUserId,
      input.actorMemberId,
      input.roleId,
      ...input.runIds,
    ].every((value) => canonicalUuidPattern.test(value))
  ) {
    throw new Error("Invalid sourcing run sources request.");
  }
  const rows = await execute`
    select outcome, sources_json as "sourcesJson"
    from private.load_sourcing_run_sources(
      ${input.actorMemberId}::pg_catalog.uuid,
      ${input.actorAuthUserId}::pg_catalog.uuid,
      ${input.roleId}::pg_catalog.uuid,
      ${[...input.runIds]}::pg_catalog.uuid[]
    )
  `;
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Invalid sourcing run sources result.");
  }
  const row: unknown = rows[0];
  if (
    !isRecord(row) ||
    !hasExactKeys(row, ["outcome", "sourcesJson"]) ||
    row.outcome !== "loaded" ||
    !Array.isArray(row.sourcesJson)
  ) {
    throw new Error("Invalid sourcing run sources result.");
  }
  const sources = new Map<string, SourcingRunSource>();
  for (const entry of row.sourcesJson as unknown[]) {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, ["requestedByName", "runId", "source"]) ||
      typeof entry.runId !== "string" ||
      !canonicalUuidPattern.test(entry.runId) ||
      (entry.source !== "crust_search" &&
        entry.source !== "exa_search" &&
        entry.source !== "linkedin_url_import") ||
      (entry.requestedByName !== null &&
        (typeof entry.requestedByName !== "string" ||
          entry.requestedByName.length === 0))
    ) {
      throw new Error("Invalid sourcing run source.");
    }
    sources.set(
      entry.runId.toLowerCase(),
      Object.freeze({
        requestedByName: entry.requestedByName,
        source: entry.source,
      }),
    );
  }
  return sources;
}
