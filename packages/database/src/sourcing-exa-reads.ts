/**
 * PRO-481. Readers for the keys `private.load_sourcing_workspace_v2` and
 * `private.load_sourcing_status_v2` add to the v1 doors: the version's prompt
 * text and query plan, each turn's intent, envelope, components and dollar
 * cost, the latest run's budget and source (`provider` is the run's source),
 * each thread's newest search source, and the status door's appended run
 * columns. The workspace and status repositories read the v2 doors and decode
 * those keys through these functions, so a value this adapter was not written
 * for is refused rather than half-read.
 */
export type SearchRunSource = "crust_search" | "exa_search";

export type SourcingTurnIntent =
  "acknowledge" | "answer" | "clarify" | "proposal" | "system";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(): never {
  throw new Error("Invalid sourcing workspace result.");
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

export const sourcingExaVersionKeys = Object.freeze([
  "promptText",
  "queryPlan",
] as const);

export const sourcingExaTurnKeys = Object.freeze([
  "components",
  "costMicroUsd",
  "envelopeVersion",
  "turnIntent",
] as const);

export const sourcingExaLatestRunKeys = Object.freeze([
  "costCapMicroUsd",
  "costMicroUsd",
  "provider",
  "queryVariantCap",
  "source",
] as const);

export const sourcingExaThreadKeys = Object.freeze([
  "newestRunSource",
] as const);

/** The version's persona text and the query plan stored beside its spec. */
export function readSourcingVersionExaKeys(value: Record<string, unknown>) {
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

/** A turn's intent, envelope version, components and cost. The components stay
 * opaque beyond a `kind`: the application layer parses each against the
 * component contract. */
export function readSourcingTurnExaKeys(entry: Record<string, unknown>) {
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
  return Object.freeze({
    components: components as readonly Readonly<{ kind: string }>[] | null,
    costMicroUsd: readCount(entry.costMicroUsd),
    envelopeVersion: readNullableCount(entry.envelopeVersion),
    turnIntent: entry.turnIntent as SourcingTurnIntent | null,
  });
}

/** A system turn is the only turn no Member wrote, so only it may carry no
 * message. */
export function requireMemberMessageUnlessSystem(
  memberMessage: unknown,
  turnIntent: SourcingTurnIntent | null,
): void {
  if (memberMessage === null && turnIntent !== "system") fail();
}

/** The latest run's dollar cost, caps and source. The provider of a run is its
 * source. */
export function readSourcingLatestRunExaKeys(value: Record<string, unknown>) {
  const source = readSource(value.source);
  const provider = readSource(value.provider);
  if (provider !== source) fail();
  return Object.freeze({
    costCapMicroUsd: readNullableCount(value.costCapMicroUsd),
    costMicroUsd: readCount(value.costMicroUsd),
    provider,
    queryVariantCap: readNullableCount(value.queryVariantCap),
    source,
  });
}

/** The source of the thread's newest search run, or null before any search. */
export function readSourcingThreadExaKeys(entry: Record<string, unknown>) {
  return Object.freeze({
    newestRunSource: readNullableSource(entry.newestRunSource),
  });
}

export const sourcingStatusExaColumns = Object.freeze([
  "activeRunSource",
  "threadRunCostCapMicroUsd",
  "threadRunCostMicroUsd",
  "threadRunProvider",
  "threadRunQueryVariantCap",
  "threadRunSource",
] as const);

export type SourcingStatusExaColumns = Readonly<{
  activeRunSource: SearchRunSource | null;
  threadRun: Readonly<{
    costCapMicroUsd: number | null;
    costMicroUsd: number;
    provider: SearchRunSource;
    queryVariantCap: number | null;
    source: SearchRunSource;
  }> | null;
}>;

/** The columns the v2 status door appends: the active run's source and, for
 * the viewed thread's newest search run, its source, provider, dollar cost and
 * caps. A thread run's columns are all null exactly when there is no thread
 * run. */
export function readSourcingStatusExaColumns(
  row: Record<string, unknown>,
): SourcingStatusExaColumns {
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
  let threadRun: SourcingStatusExaColumns["threadRun"] = null;
  if (hasThreadRun) {
    const source = readSource(row.threadRunSource);
    const provider = readSource(row.threadRunProvider);
    if (provider !== source) fail();
    threadRun = Object.freeze({
      // A bigint column arrives as a string or a bigint, never past 2^53 for
      // a dollar cost in millionths.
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
    activeRunSource: readNullableSource(row.activeRunSource),
    threadRun,
  });
}
