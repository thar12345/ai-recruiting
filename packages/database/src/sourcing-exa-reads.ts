/**
 * PRO-481. The keys `private.load_sourcing_workspace_v2` and
 * `private.load_sourcing_status_v2` add to the v1 doors the deployed web
 * decodes: the version's prompt text and query plan, each turn's intent,
 * envelope, components and dollar cost, the latest run's budget and source
 * (`provider` is the run's source) and each thread's newest search source.
 * Each reader checks the keys it was written for exactly, so a database
 * revision this adapter was not written for is refused rather than half-read.
 * The v1 readers keep decoding the v1 keys; these read only what is new.
 */
export type SourcingExaReadQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingExaReadActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type SearchRunSource = "crust_search" | "exa_search";

export type SourcingWorkspaceExaExtras = Readonly<{
  latestRun: Readonly<{
    costCapMicroUsd: number | null;
    costMicroUsd: number;
    provider: SearchRunSource;
    queryVariantCap: number | null;
    source: SearchRunSource;
  }> | null;
  threads: ReadonlyMap<
    string,
    Readonly<{ newestRunSource: SearchRunSource | null }>
  >;
  turns: ReadonlyMap<
    string,
    Readonly<{
      components: readonly Readonly<{ kind: string }>[] | null;
      costMicroUsd: number;
      envelopeVersion: number | null;
      turnIntent:
        "acknowledge" | "answer" | "clarify" | "proposal" | "system" | null;
    }>
  >;
  version: Readonly<{
    promptText: string | null;
    queryPlan: Readonly<Record<string, unknown>> | null;
  }> | null;
}>;

export type SourcingWorkspaceExaReadResult =
  | Readonly<{ extras: SourcingWorkspaceExaExtras; outcome: "loaded" }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "thread_not_found";
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(): never {
  throw new Error("Invalid sourcing workspace result.");
}

function requireKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): void {
  for (const key of keys) {
    if (!(key in value)) fail();
  }
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail();
  }
  return value;
}

function readNullableCount(value: unknown): number | null {
  return value === null ? null : readCount(value);
}

function readSource(value: unknown): SearchRunSource {
  if (value !== "crust_search" && value !== "exa_search") fail();
  return value;
}

function readNullableSource(value: unknown): SearchRunSource | null {
  return value === null ? null : readSource(value);
}

const turnIntents: ReadonlySet<unknown> = new Set([
  "acknowledge",
  "answer",
  "clarify",
  "proposal",
  "system",
]);

function readVersion(value: unknown): SourcingWorkspaceExaExtras["version"] {
  if (value === null) return null;
  if (!isRecord(value)) fail();
  requireKeys(value, ["promptText", "queryPlan"]);
  if (
    (value.promptText !== null && typeof value.promptText !== "string") ||
    (value.queryPlan !== null && !isRecord(value.queryPlan))
  ) {
    fail();
  }
  return Object.freeze({
    promptText: value.promptText,
    queryPlan: value.queryPlan,
  });
}

function readTurns(value: unknown): SourcingWorkspaceExaExtras["turns"] {
  if (!Array.isArray(value)) fail();
  const turns = new Map<string, ReturnType<typeof readTurn>>();
  for (const entry of value) {
    if (!isRecord(entry)) fail();
    const id = entry.id;
    if (typeof id !== "string" || !canonicalUuidPattern.test(id)) fail();
    turns.set(id, readTurn(entry));
  }
  return turns;
}

function readTurn(entry: Record<string, unknown>) {
  requireKeys(entry, [
    "components",
    "costMicroUsd",
    "envelopeVersion",
    "turnIntent",
  ]);
  const components = entry.components;
  if (
    components !== null &&
    (!Array.isArray(components) ||
      components.some(
        (component) =>
          !isRecord(component) || typeof component.kind !== "string",
      ))
  ) {
    fail();
  }
  if (entry.turnIntent !== null && !turnIntents.has(entry.turnIntent)) fail();
  const envelopeVersion = readNullableCount(entry.envelopeVersion);
  return Object.freeze({
    components: components as readonly Readonly<{ kind: string }>[] | null,
    costMicroUsd: readCount(entry.costMicroUsd),
    envelopeVersion,
    turnIntent: entry.turnIntent as
      "acknowledge" | "answer" | "clarify" | "proposal" | "system" | null,
  });
}

function readLatestRun(
  value: unknown,
): SourcingWorkspaceExaExtras["latestRun"] {
  if (value === null) return null;
  if (!isRecord(value)) fail();
  requireKeys(value, [
    "costCapMicroUsd",
    "costMicroUsd",
    "provider",
    "queryVariantCap",
    "source",
  ]);
  const source = readSource(value.source);
  const provider = readSource(value.provider);
  // The provider of a run is its source.
  if (provider !== source) fail();
  return Object.freeze({
    costCapMicroUsd: readNullableCount(value.costCapMicroUsd),
    costMicroUsd: readCount(value.costMicroUsd),
    provider,
    queryVariantCap: readNullableCount(value.queryVariantCap),
    source,
  });
}

function readThreads(value: unknown): SourcingWorkspaceExaExtras["threads"] {
  if (!Array.isArray(value)) fail();
  const threads = new Map<
    string,
    { newestRunSource: SearchRunSource | null }
  >();
  for (const entry of value) {
    if (!isRecord(entry)) fail();
    requireKeys(entry, ["newestRunSource"]);
    const id = entry.id;
    if (typeof id !== "string" || !canonicalUuidPattern.test(id)) fail();
    threads.set(
      id,
      Object.freeze({
        newestRunSource: readNullableSource(entry.newestRunSource),
      }),
    );
  }
  return threads;
}

const workspaceRefusals: ReadonlySet<unknown> = new Set([
  "actor_forbidden",
  "role_not_found",
  "thread_not_found",
]);

/** Reads the keys the v2 workspace door adds. A Role with no thread has no
 * turns, version or run to read, so each of those comes back empty. */
export async function readSourcingWorkspaceExaExtras(
  execute: SourcingExaReadQueryExecutor,
  input: SourcingExaReadActor &
    Readonly<{ roleId: string; strategyId: string | null }>,
): Promise<SourcingWorkspaceExaReadResult> {
  const ids = [input.actorMemberId, input.actorAuthUserId, input.roleId];
  if (
    !ids.every((value) => uuidPattern.test(value)) ||
    (input.strategyId !== null && !uuidPattern.test(input.strategyId))
  ) {
    throw new Error("Invalid sourcing workspace request.");
  }
  const rows = await execute`
    select loaded.outcome, loaded.current_version_json as "version",
      loaded.turns_json as "turns", loaded.latest_run_json as "latestRun",
      loaded.threads_json as "threads"
    from private.load_sourcing_workspace_v2(
      ${input.actorMemberId}::pg_catalog.uuid,
      ${input.actorAuthUserId}::pg_catalog.uuid,
      ${input.roleId}::pg_catalog.uuid,
      ${input.strategyId}::pg_catalog.uuid
    ) as loaded
  `;
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const row: unknown = rows[0];
  if (
    !isRecord(row) ||
    Object.keys(row).sort().join() !==
      ["latestRun", "outcome", "threads", "turns", "version"].join()
  ) {
    fail();
  }
  if (row.outcome === "loaded") {
    return Object.freeze({
      extras: Object.freeze({
        latestRun: readLatestRun(row.latestRun),
        threads: readThreads(row.threads),
        turns: readTurns(row.turns),
        version: readVersion(row.version),
      }),
      outcome: "loaded" as const,
    });
  }
  if (!workspaceRefusals.has(row.outcome)) fail();
  return Object.freeze({
    outcome: row.outcome as
      "actor_forbidden" | "role_not_found" | "thread_not_found",
  });
}

export type SourcingStatusExaExtras = Readonly<{
  activeRunSource: SearchRunSource | null;
  threadRun: Readonly<{
    costCapMicroUsd: number | null;
    costMicroUsd: number;
    provider: SearchRunSource;
    queryVariantCap: number | null;
    source: SearchRunSource;
  }> | null;
}>;

export type SourcingStatusExaReadResult =
  | Readonly<{ extras: SourcingStatusExaExtras; outcome: "loaded" }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "thread_not_found";
    }>;

const statusKeys = [
  "activeRunSource",
  "outcome",
  "threadRunCostCapMicroUsd",
  "threadRunCostMicroUsd",
  "threadRunId",
  "threadRunProvider",
  "threadRunQueryVariantCap",
  "threadRunSource",
] as const;

const statusRefusals: ReadonlySet<unknown> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "thread_not_found",
]);

/** Reads the columns the v2 status door appends: the active run's source and
 * the viewed thread's newest search run's source, provider, cost and caps. */
export async function readSourcingStatusExaExtras(
  execute: SourcingExaReadQueryExecutor,
  input: SourcingExaReadActor &
    Readonly<{
      roleId: string;
      runId: string | null;
      strategyId: string | null;
    }>,
): Promise<SourcingStatusExaReadResult> {
  const ids = [input.actorMemberId, input.actorAuthUserId, input.roleId];
  if (
    !ids.every((value) => uuidPattern.test(value)) ||
    (input.strategyId !== null && !uuidPattern.test(input.strategyId)) ||
    (input.runId !== null && !uuidPattern.test(input.runId))
  ) {
    throw new Error("Invalid sourcing status request.");
  }
  const rows = await execute`
    select outcome, thread_run_id as "threadRunId",
      active_run_source as "activeRunSource",
      thread_run_source as "threadRunSource",
      thread_run_provider as "threadRunProvider",
      thread_run_cost_micro_usd as "threadRunCostMicroUsd",
      thread_run_cost_cap_micro_usd as "threadRunCostCapMicroUsd",
      thread_run_query_variant_cap as "threadRunQueryVariantCap"
    from private.load_sourcing_status_v2(
      ${input.actorMemberId}::pg_catalog.uuid,
      ${input.actorAuthUserId}::pg_catalog.uuid,
      ${input.roleId}::pg_catalog.uuid,
      ${input.strategyId}::pg_catalog.uuid,
      ${input.runId}::pg_catalog.uuid
    )
  `;
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const row: unknown = rows[0];
  if (
    !isRecord(row) ||
    Object.keys(row).sort().join() !== [...statusKeys].sort().join()
  ) {
    fail();
  }
  if (row.outcome !== "loaded") {
    if (!statusRefusals.has(row.outcome)) fail();
    for (const key of statusKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({
      outcome: row.outcome as
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "thread_not_found",
    });
  }
  const hasThreadRun = row.threadRunId !== null;
  const threadRunColumns = [
    row.threadRunSource,
    row.threadRunProvider,
    row.threadRunCostMicroUsd,
    row.threadRunCostCapMicroUsd,
    row.threadRunQueryVariantCap,
  ];
  if (!hasThreadRun && threadRunColumns.some((column) => column !== null)) {
    fail();
  }
  let threadRun: SourcingStatusExaExtras["threadRun"] = null;
  if (hasThreadRun) {
    const source = readSource(row.threadRunSource);
    const provider = readSource(row.threadRunProvider);
    if (provider !== source) fail();
    threadRun = Object.freeze({
      costCapMicroUsd: readNullableCount(
        row.threadRunCostCapMicroUsd === null
          ? null
          : Number(row.threadRunCostCapMicroUsd),
      ),
      costMicroUsd: readCount(Number(row.threadRunCostMicroUsd)),
      provider,
      queryVariantCap: readNullableCount(row.threadRunQueryVariantCap),
      source,
    });
  }
  return Object.freeze({
    extras: Object.freeze({
      activeRunSource: readNullableSource(row.activeRunSource),
      threadRun,
    }),
    outcome: "loaded" as const,
  });
}
