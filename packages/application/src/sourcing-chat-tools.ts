/**
 * F8 (PRO-258): the bounded executor behind the agent's `resolve` tool.
 * F9 (PRO-259) generalises it to a second tool, `preview_people`, F10
 * (PRO-260) to a third, `explore_values`, and to whatever subset of the
 * three is actually configured.
 *
 * Design split: the OpenAI adapter owns the round loop -- replay, `max_tool_calls`, the
 * deadline, forcing a final round. This module owns the rules a round must
 * obey no matter what the model or the adapter would otherwise allow: strict
 * argument validation per tool, the shared per-turn call and query caps, the
 * `preview_people`-only per-turn preview cap, admission through the shared
 * Crust pacing gate, writing progress once per round, the running tool-call
 * count and credits spent, and the set of company ids this turn's tool
 * results actually grounded. `runSourcingChatTurn` reads that grounded set,
 * the counts and whether the loop went stale after the agent returns;
 * nothing here decides what a saved spec may contain.
 *
 * A tool result is untrusted text that reaches only the model on its next
 * round -- it is JSON-stringified here and never crosses into an event, a
 * step result, or a log. `preview_people`'s own result additionally never
 * carries a sample's name, LinkedIn URL, photo or provider id (owner
 * decision): the Sourcing chat card shows those to the Member from
 * `preview_json`, but the model reads only display-neutral profile fields.
 *
 * F11 (PRO-261) adds a fourth function tool, `find_companies`. F12 (PRO-262)
 * adds a fifth and last tool of milestone C, the built-in `web_search`: it
 * never reaches `executeRound` (OpenAI runs it server-side inside one
 * response), so this module exposes only `hostedWebSearch.remainingCalls()`
 * and `recordHostedRound` -- the counting and consulted-source bookkeeping
 * rule the OpenAI adapter calls after each round, mirroring the same
 * shared-cap and progress-recording discipline every function tool follows.
 */

import {
  companyLookupToolArgumentsSchema,
  companyLookupToolJsonSchema,
  companyLookupToolName,
  estimateChecklistToolArgumentsSchema,
  estimateChecklistToolJsonSchema,
  estimateChecklistToolName,
  exploreValuesToolArgumentsSchema,
  exploreValuesToolJsonSchema,
  exploreValuesToolName,
  findCompaniesToolArgumentsSchema,
  findCompaniesToolJsonSchema,
  findCompaniesToolName,
  previewPeopleToolArgumentsSchema,
  previewPeopleToolJsonSchema,
  previewPeopleToolName,
  resolveToolArgumentsSchema,
  resolveToolJsonSchema,
  resolveToolName,
  sourcingChatEstimateCeilingMilli,
  sourcingChatEstimatesPerTurn,
  sourcingChatMaximumWebSources,
  sourcingChatToolMaximumCallsPerTurn,
  sourcingChatToolMaximumCallsPerTurnV6,
  sourcingChatToolMaximumCompanyLookupsPerTurn,
  sourcingChatToolMaximumCompanySearchesPerTurn,
  sourcingChatToolMaximumPreviewsPerTurn,
  sourcingChatToolMaximumQueriesPerTurn,
  sourcingChatToolMaximumWebSearchesPerTurn,
  isCanonicalWireLiteral,
  isSourcingChecklistSpec,
  isSourcingChecklistV2Spec,
  sourcingExplorableFieldKeys,
  sourcingCrustSearchSpecSchema,
  type SourcingChatTurnEstimate,
  type SourcingChatTurnPreview,
  type SourcingChatTurnPreviewSample,
  type SourcingChatWebSource,
  sourcingProviderCompanyIdMaximumLength,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
  type SourcingChecklistSpecV2,
  type SourcingResolveKind,
  type SourcingCrustSearchSpec,
  type SourcingSearchSpec,
} from "@provena/contracts";
import { normalizePublicSourceUrl } from "@provena/domain";

import { runSourcingChecklistEstimate } from "./sourcing-chat-estimate.ts";
import type { SourcingRunSearchCallContext } from "./sourcing-run-search-port.ts";
import {
  unavailableSourcingCompanyLookup,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";
import {
  unavailableSourcingExploreValues,
  type SourcingExploreValuesCallContext,
  type SourcingExploreValuesPort,
} from "./sourcing-explore-values-port.ts";
import {
  unavailableSourcingFindCompanies,
  type SourcingFindCompaniesCallContext,
  type SourcingFindCompaniesPort,
} from "./sourcing-find-companies-port.ts";
import {
  unavailableSourcingPeoplePreview,
  type SourcingPeoplePreviewCallContext,
  type SourcingPeoplePreviewPort,
} from "./sourcing-people-preview-port.ts";
import { normalizeSourcingSearchRows } from "./sourcing-run-normalizer.ts";
import { toModelPreviewSample } from "./sourcing-profile-projection.ts";
import type { SourcingRunScanCompanyFactsPorts } from "./sourcing-run-scan.ts";
import {
  unavailableSourcingResolve,
  type SourcingResolveCallContext,
  type SourcingResolvePort,
} from "./sourcing-resolve-port.ts";
import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";
import { compileSourcingCompanySearch } from "./sourcing-company-search-compiler.ts";
import {
  compileSourcingSearch,
  type CompiledSourcingWireNode,
} from "./sourcing-search-compiler.ts";

export type SourcingChatToolCall = Readonly<{
  /** The opaque id the adapter pairs this call's output to. */
  callId: string;
  /** The tool the model invoked; an unrecognised name still burns a call. */
  name: string;
  /** Raw, model-authored JSON text -- never trusted to match the schema. */
  rawArguments: string;
}>;

export type SourcingChatToolOutput = Readonly<{
  callId: string;
  output: string;
}>;

export type SourcingChatToolDefinition = Readonly<{
  description: string;
  name: string;
  parameters: Record<string, unknown>;
  strict: true;
}>;

export type SourcingChatToolExecutorResult =
  | Readonly<{
      outcome: "completed";
      outputs: readonly SourcingChatToolOutput[];
      toolCallCount: number;
    }>
  | Readonly<{ outcome: "stale" }>;

/** F12 (PRO-262): what the OpenAI adapter reads to decide whether the
 * built-in `web_search` tool may still be offered this round. `remainingCalls`
 * is a live function, not a snapshot, because the shared eight-call cap it
 * also respects keeps moving as function-tool rounds run. */
export type SourcingChatHostedWebSearchTool = Readonly<{
  remainingCalls: () => number;
}>;

export type SourcingChatHostedWebSearchRoundInput = Readonly<{
  /** Consulted pages this round's `web_search_call` items reported --
   * `openai-sourcing-chat.ts` has already read only `action.type === "search"`
   * sources, following `openai-company-brain.ts`'s own `consultedSources`
   * rule. Raw, unnormalized: this door normalizes, dedupes and caps them. */
  sources: readonly Readonly<{ title: string | null; url: string }>[];
  webSearchCalls: number;
}>;

export type SourcingChatHostedWebSearchRoundResult = Readonly<{
  outcome: "ok" | "stale";
  toolCallCount: number;
}>;

/** What the OpenAI adapter is handed as `request.tools`: zero to four
 * function tool definitions plus the one entry point it drives once per
 * round, and F12's (PRO-262) built-in `web_search` admission/recording pair. */
export type SourcingChatToolSet = Readonly<{
  definitions: readonly SourcingChatToolDefinition[];
  executeRound: (
    calls: readonly SourcingChatToolCall[],
  ) => Promise<SourcingChatToolExecutorResult>;
  /** Null exactly when `resolve` is unavailable -- a web-found name nothing
   * can confirm is useless (owner decision), and this keeps "no Crust key
   * -> byte-identical tool-free body" true when neither is configured. */
  hostedWebSearch: SourcingChatHostedWebSearchTool | null;
  /** The per-turn tool-call cap this set enforces; absent means the
   * Crust-era eight. The adapter reads it to bound `max_tool_calls` and to know
   * when to force the final round. */
  maximumCalls?: number;
  recordHostedRound: (
    input: SourcingChatHostedWebSearchRoundInput,
  ) => Promise<SourcingChatHostedWebSearchRoundResult>;
}>;

/** The three worker-only doors `private.record_sourcing_chat_turn_progress`
 * and `private.admit_sourcing_chat_lookup` adapt to. Both take the exact
 * job/claim fence explicitly, since the executor is constructed once per
 * attempt and this keeps it a thin adapter over the real `SourcingChatTurnPort`. */
/** The labels a tool round writes while it runs; `queued` is the request's own
 * and `reading_context`/`answering` are written by the turn, not a tool. */
export type SourcingChatToolProgressLabel =
  | "drafting_filters"
  | "drafting_proposal"
  | "estimating"
  | "exploring_values"
  | "finding_companies"
  | "looking_up"
  | "looking_up_companies"
  | "previewing_people"
  | "searching_web";

/** The shared Exa pacing gate, as the chat's company lookup needs it: the
 * database adapter over `private.admit_exa_request` and
 * `private.record_exa_rate_cooldown`, so a chat lookup and a scan page wait on
 * the one clock. The gate carries no claim fence, so the executor fences each
 * round by writing progress before it dispatches. */
export type SourcingChatExaAdmissionResult =
  | Readonly<{ admissionId: string; outcome: "admitted" }>
  | Readonly<{ outcome: "waiting"; retryAfterMs: number }>
  | Readonly<{ outcome: "unavailable" }>;

export interface SourcingChatExaAdmission {
  /** Admits one company search at the company-search rate. */
  readonly admitExaCompanyLookup: () => Promise<SourcingChatExaAdmissionResult>;
  /** Holds every Exa caller back after the provider said when to return. */
  readonly recordExaCompanyLookupCooldown: (
    command: Readonly<{ admissionId: string; retryAfterMs: number }>,
  ) => Promise<void>;
}

/**
 * Adds the dollars one company lookup spent to the turn. Not fenced by the
 * claim: the provider was paid when it answered, so a stopped, taken-over or
 * failed attempt keeps its spend and a retry adds to it.
 */
export type SourcingChatTurnSpendPort = Readonly<{
  readonly recordSourcingChatTurnSpend: (
    command: Readonly<{ costMicroUsd: number; jobId: string }>,
  ) => Promise<Readonly<{ outcome: "not_found" | "recorded" }>>;
}>;

export type SourcingChatToolExecutorPort = Readonly<{
  readonly admitSourcingChatLookup: (
    command: Readonly<{
      claimToken: string;
      endpoint: "autocomplete" | "identify" | "search";
      jobId: string;
    }>,
  ) => Promise<
    Readonly<{ outcome: "admitted" | "not_found" | "stale" | "waiting" }>
  >;
  readonly recordSourcingChatTurnProgress: (
    command: Readonly<{
      claimToken: string;
      creditsUsedMilli: number;
      jobId: string;
      progressDetail: string | null;
      progressLabel: SourcingChatToolProgressLabel;
      toolCallCount: number;
    }>,
  ) => Promise<Readonly<{ outcome: "not_found" | "recorded" | "stale" }>>;
}>;

export interface SourcingChatToolExecutor {
  /** Micro-USD the turn's Exa lookups reported, summed; zero on a Crust-era
   * turn. A call whose cost the provider did not report adds nothing. */
  readonly costMicroUsd: () => number;
  readonly creditsUsedMilli: () => number;
  /** Snapshot at call time: id -> the tool's own canonical name for it. */
  readonly groundedCompanies: () => ReadonlyMap<number, string>;
  /** Snapshot at call time: the provider company ids this turn's
   * `company_lookup` results returned, each with its canonical name. */
  readonly groundedProviderCompanies: () => ReadonlyMap<string, string>;
  /** True once a progress write or gate admission reported the claim is no
   * longer authoritative -- another attempt has taken over this job. */
  readonly isStale: () => boolean;
  /** S4 (PRO-304). The most recent `estimate_checklist` call that actually
   * ran (never a refused-without-dispatch `unchanged`/cap/ungrounded call),
   * or null if none this turn. `runSourcingChatTurn` persists it only when
   * its compiled filters still equal the final saved spec's own, mirroring
   * `lastPreview`'s own rule exactly. */
  readonly lastEstimate: () => SourcingChatTurnEstimateState | null;
  /** The most recent `preview_people` call whose provider search was
   * `accepted`, or null if none this turn. `runSourcingChatTurn` keeps its
   * samples only when its compiled filters still equal the final saved
   * spec's own. */
  readonly lastPreview: () => SourcingChatTurnPreviewState | null;
  readonly toolCallCount: () => number;
  readonly toolSet: SourcingChatToolSet;
  /** F12 (PRO-262). Every consulted web page across this turn's hosted
   * `web_search` rounds, normalized, deduped and capped at ten -- empty when
   * no search ran. */
  readonly webSources: () => readonly SourcingChatWebSource[];
}

/** The last successful preview's compiled filters, kept only to compare
 * against the final saved spec -- never persisted or serialized itself. */
export type SourcingChatTurnPreviewState = Readonly<{
  compiledFilters: CompiledSourcingWireNode;
  preview: SourcingChatTurnPreview;
}>;

/** S4 (PRO-304). The last successful estimate's compiled filters, kept only
 * to compare against the final saved spec -- never persisted or serialized
 * itself, mirroring `SourcingChatTurnPreviewState` exactly. */
export type SourcingChatTurnEstimateState = Readonly<{
  compiledFilters: CompiledSourcingWireNode;
  estimate: SourcingChatTurnEstimate;
}>;

/**
 * Structural equality over plain JSON-shaped values (nulls, numbers,
 * strings, booleans, arrays, plain objects) -- order-independent over object
 * keys, unlike a naive `JSON.stringify` comparison, since a spec read back
 * from `jsonb` can have its own object carries in a different key order than
 * one this executor just built with `deriveSafeNarrowing`. Used only for the
 * `estimate_checklist` "unchanged base" refusal below.
 */
function deepEqualJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => deepEqualJsonValue(item, right[index]))
    );
  }
  if (
    typeof left === "object" &&
    left !== null &&
    typeof right === "object" &&
    right !== null
  ) {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftRecord);
    const rightKeys = Object.keys(rightRecord);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(rightRecord, key) &&
        deepEqualJsonValue(leftRecord[key], rightRecord[key]),
    );
  }
  return false;
}

const maximumProgressDetailLength = 120;
/** A gate at most this far from open is waited for, up to this many times. */
const maximumExaAdmissionWaitMilliseconds = 2_000;
const maximumExaAdmissionAttempts = 3;
/** The shared gate holds a cooldown for at most an hour. */
const maximumExaCooldownMilliseconds = 3_600_000;
/** The pause recorded after a 429 that names no Retry-After, so the next
 * lookup (this turn's or another's) does not go straight back to a provider
 * that has just refused. */
const defaultExaRateLimitCooldownMilliseconds = 5_000;

/** Company lookups of one round in flight at once. The gate spaces admissions
 * by its qps interval and a lookup waits for it at most
 * `maximumExaAdmissionAttempts` times, so a wider wave would leave its tail
 * answering `unavailable` instead of waiting its turn. */
const sourcingChatCompanyLookupConcurrency = 3;

/** Runs `task` over `items` with at most `limit` in flight, starting them in
 * order, and returns the results in item order. When a task rejects, no
 * further item is started (those already in flight settle on their own) and
 * the rejection is returned, so a failed round does not go on to spend. */
async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let next = 0;
  let failed = false;
  async function worker(): Promise<void> {
    while (!failed && next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await task(items[index]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
const maximumPreviewSamplesKept = 5;

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function dedupedQueries(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const query of queries) {
    const normalized = query.normalize("NFC");
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function boundedProgressDetail(names: readonly string[]): string {
  const label = names.join(", ");
  if (label.length <= maximumProgressDetailLength) return label;
  // Cut on a code point boundary and leave room for the ellipsis.
  return `${[...label].slice(0, maximumProgressDetailLength - 3).join("")}...`;
}

/** A tool result the model reads next round; never an instruction. */
function toolResultText(body: unknown): string {
  return JSON.stringify({ untrustedToolResult: body });
}

/**
 * PRO-299 (P0b): the authoritative guard against grounding a company name
 * the filter-value schema will later refuse. `resolve` and `find_companies`
 * both ground a returned company id's name into `groundedCompanies`, and
 * `runSourcingChatTurn` copies that exact string into a filter's parallel
 * `values` array -- so a name failing `isCanonicalWireLiteral` (the same
 * rule `sourcingSearchSpecSchema` enforces) reached the model, got echoed
 * back as a company id the agent could use, and then failed the *whole*
 * turn as `spec_schema_invalid`/`spec_regrounded_invalid` once persisted
 * (the 2026-09-25 production case: Crustdata company 1257933, named
 * `"Zerocoder | All top AI models in one place l AI Academy l AI Experts"`).
 * The fix is to drop such a row here, before it is ever grounded or shown to
 * the model, and report how many were dropped so the model's reply can name
 * the gap. This never rewrites a name: a `past_company`/`current_company`
 * exclude filter compiles to `company_name not_in` on the exact grounded
 * string, so an edited name would silently stop excluding the real company.
 * The two Crust adapters (`company-identify.ts`,
 * `sourcing-chat-find-companies.ts`) apply the same rule independently, so
 * this is a backstop against a port that does not -- never the only guard.
 */
function withoutUngroundableNames<T extends Readonly<{ name: string }>>(
  rows: readonly T[],
): Readonly<{ droppedCount: number; kept: readonly T[] }> {
  const kept: T[] = [];
  let droppedCount = 0;
  for (const row of rows) {
    if (isCanonicalWireLiteral(row.name)) kept.push(row);
    else droppedCount += 1;
  }
  return Object.freeze({ droppedCount, kept: Object.freeze(kept) });
}

/**
 * S1 (PRO-300): a checklist requirement's rule tree can nest an `employer`
 * predicate inside `and`/`or`/`not` groups; every function below that walks
 * a spec's `filters`/`ranking` for company ids also walks every requirement's
 * rule tree through this one recursive traversal, so the grounding rule
 * covers a requirement's employer condition exactly as it covers a legacy
 * filter or a `company_set`/`named_company_experience` preference (the
 * latter two are already covered for free: a checklist's `ranking` array
 * reuses the identical criterion shape a legacy spec's does).
 */
function walkSourcingChecklistRuleEmployerPredicates(
  rule: SourcingChecklistRule,
  visit: (companyIds: readonly number[], values: readonly string[]) => void,
): void {
  if (rule.kind === "group") {
    for (const child of rule.rules) {
      walkSourcingChecklistRuleEmployerPredicates(child, visit);
    }
    return;
  }
  if (rule.kind === "employer") visit(rule.companyIds, rule.values);
}

/** Every non-null `companyIds` entry across a spec's filters and ranking
 * criteria. Shared by the final-spec grounding check in
 * `runSourcingChatTurn` and the `preview_people` grounding guard below, since
 * a name neither source confirms is exactly as fabricated in a preview draft
 * as it would be in the saved spec. */
export function knownSourcingSpecCompanyIds(
  spec: SourcingSearchSpec | null,
): ReadonlySet<number> {
  const ids = new Set<number>();
  // A checklist v2 spec names companies by string id, so it holds none of the
  // numeric ids this set is made of.
  if (spec === null || isSourcingChecklistV2Spec(spec)) return ids;
  for (const filter of spec.filters) {
    if (filter.companyIds === null) continue;
    for (const id of filter.companyIds) ids.add(id);
  }
  for (const criterion of spec.ranking) {
    if (criterion.companyIds === null) continue;
    for (const id of criterion.companyIds) ids.add(id);
  }
  if (isSourcingChecklistSpec(spec)) {
    for (const requirement of spec.requirements) {
      walkSourcingChecklistRuleEmployerPredicates(
        requirement.rule,
        (companyIds) => {
          for (const id of companyIds) ids.add(id);
        },
      );
    }
  }
  return ids;
}

/**
 * Every company id a spec carries must already exist in `known` -- the base
 * spec's own ids, or the ids this turn's `resolve` tool calls actually
 * returned (F8, PRO-258): a named company neither source confirms becomes a
 * judgement criterion and a stated assumption instead of a fabricated id.
 */
function everyChecklistRuleEmployerIdKnown(
  rule: SourcingChecklistRule,
  known: ReadonlySet<number>,
): boolean {
  if (rule.kind === "group") {
    return rule.rules.every((child) =>
      everyChecklistRuleEmployerIdKnown(child, known),
    );
  }
  if (rule.kind !== "employer") return true;
  return rule.companyIds.every((id) => known.has(id));
}

export function everySourcingSpecCompanyIdKnown(
  spec: SourcingCrustSearchSpec,
  known: ReadonlySet<number>,
): boolean {
  const filtersKnown = spec.filters.every(
    (filter) =>
      filter.companyIds === null ||
      filter.companyIds.every((id) => known.has(id)),
  );
  if (!filtersKnown) return false;
  const rankingKnown = spec.ranking.every(
    (criterion) =>
      criterion.companyIds === null ||
      criterion.companyIds.every((id) => known.has(id)),
  );
  if (!rankingKnown) return false;
  if (!isSourcingChecklistSpec(spec)) return true;
  return spec.requirements.every((requirement) =>
    everyChecklistRuleEmployerIdKnown(requirement.rule, known),
  );
}

/**
 * Every company id `everySourcingSpecCompanyIdKnown` would refuse `spec` for,
 * deduplicated in first-seen order and bounded to twenty -- enough for a
 * failure diagnostic to name the offending ids without re-walking the spec
 * itself, and never the id's display name (a name is not a closed-vocabulary
 * identifier).
 */
export function ungroundedSourcingSpecCompanyIds(
  spec: SourcingCrustSearchSpec,
  known: ReadonlySet<number>,
): readonly number[] {
  const maximumReportedIds = 20;
  const seen = new Set<number>();
  const ungrounded: number[] = [];
  const collect = (companyIds: readonly number[] | null): void => {
    if (companyIds === null) return;
    for (const id of companyIds) {
      if (known.has(id) || seen.has(id)) continue;
      seen.add(id);
      ungrounded.push(id);
    }
  };
  for (const filter of spec.filters) collect(filter.companyIds);
  for (const criterion of spec.ranking) collect(criterion.companyIds);
  if (isSourcingChecklistSpec(spec)) {
    for (const requirement of spec.requirements) {
      walkSourcingChecklistRuleEmployerPredicates(requirement.rule, collect);
    }
  }
  return Object.freeze(ungrounded.slice(0, maximumReportedIds));
}

/**
 * A tool-grounded company id's `values[i]` is overwritten with the resolve
 * tool's canonical name -- the model's own guess at the display string is
 * discarded -- because a company exclude compiles to `company_name not_in`
 * on this parallel literal (`sourcing-field-catalog.ts`'s `providerPath`
 * comment), so the exact literal matters. An id that was already known from
 * the base spec (not freshly grounded this turn) keeps whatever value the
 * model carried over unchanged.
 */
function regroundedChecklistRule(
  rule: SourcingChecklistRule,
  grounded: ReadonlyMap<number, string>,
): SourcingChecklistRule {
  if (rule.kind === "group") {
    return {
      ...rule,
      rules: rule.rules.map((child) =>
        regroundedChecklistRule(child, grounded),
      ),
    };
  }
  if (rule.kind !== "employer") return rule;
  return {
    ...rule,
    values: rule.values.map((value, index) => {
      const id = rule.companyIds[index];
      return id !== undefined && grounded.has(id) ? grounded.get(id)! : value;
    }),
  };
}

export function withGroundedSourcingSpecNames(
  spec: SourcingCrustSearchSpec,
  grounded: ReadonlyMap<number, string>,
): SourcingCrustSearchSpec {
  if (grounded.size === 0) return spec;
  const rewrite = (
    companyIds: readonly number[] | null,
    values: readonly string[] | null,
  ): string[] | null => {
    if (companyIds === null || values === null)
      return values === null ? null : [...values];
    return values.map((value, index) => {
      const id = companyIds[index];
      return id !== undefined && grounded.has(id) ? grounded.get(id)! : value;
    });
  };
  const withRewrittenFiltersAndRanking = {
    ...spec,
    filters: spec.filters.map((filter) =>
      filter.companyIds === null
        ? filter
        : { ...filter, values: rewrite(filter.companyIds, filter.values) },
    ),
    ranking: spec.ranking.map((criterion) =>
      criterion.companyIds === null
        ? criterion
        : {
            ...criterion,
            values: rewrite(criterion.companyIds, criterion.values),
          },
    ),
  };
  if (!isSourcingChecklistSpec(spec)) {
    return withRewrittenFiltersAndRanking as SourcingCrustSearchSpec;
  }
  return {
    ...withRewrittenFiltersAndRanking,
    requirements: spec.requirements.map((requirement) => ({
      ...requirement,
      rule: regroundedChecklistRule(requirement.rule, grounded),
    })),
  } as SourcingCrustSearchSpec;
}

function baseSpecCompanyNames(
  baseSpec: SourcingSearchSpec | null,
): ReadonlyMap<number, string> {
  const known = new Map<number, string>();
  if (baseSpec === null || isSourcingChecklistV2Spec(baseSpec)) return known;
  const collect = (
    companyIds: readonly number[] | null,
    values: readonly string[] | null,
  ): void => {
    if (companyIds === null || values === null) return;
    companyIds.forEach((id, index) => {
      const value = values[index];
      if (value !== undefined) known.set(id, value);
    });
  };
  for (const filter of baseSpec.filters)
    collect(filter.companyIds, filter.values);
  for (const criterion of baseSpec.ranking) {
    collect(criterion.companyIds, criterion.values);
  }
  if (isSourcingChecklistSpec(baseSpec)) {
    for (const requirement of baseSpec.requirements) {
      walkSourcingChecklistRuleEmployerPredicates(requirement.rule, collect);
    }
  }
  return known;
}

function filledSourcingSpecCompanyNameItem(
  item: unknown,
  known: ReadonlyMap<number, string>,
): unknown {
  if (item === null || typeof item !== "object" || Array.isArray(item)) {
    return item;
  }
  const record = item as Record<string, unknown>;
  const companyIds = record.companyIds;
  if (!Array.isArray(companyIds) || companyIds.length === 0) return item;
  // Already carries `values` (even an empty array): never overwrite what the
  // model itself supplied.
  if (record.values !== null && record.values !== undefined) return item;

  const names: string[] = [];
  for (const id of companyIds) {
    if (typeof id !== "number") return item;
    const name = known.get(id);
    // Any id neither source names leaves the whole item untouched, so the
    // existing grounding checks reject it by name exactly as they do today
    // rather than saving a partially-filled `values` array.
    if (name === undefined) return item;
    names.push(name);
  }
  return { ...record, values: names };
}

/**
 * S6 (PRO-305), Step 0. The model-facing `checklistRulePredicate` JSON
 * Schema sends every predicate as one flat object where every sibling key
 * (`quantifier`, `definitionId`, `companyIds`, `values`, `scope`, `min`,
 * `max`, `text`, `minMonths`, `value`) is required and nullable, because OpenAI Structured
 * Outputs' strict mode cannot express a discriminated union the way this
 * file's own per-kind zod schemas do -- each of those is its own narrow
 * `.strict()` object declaring only the keys its kind actually uses, so a
 * genuine model reply carrying the other kinds' keys at `null` fails that
 * `.strict()` check before validation ever gets a chance to look at the
 * value. This strips exactly the keys irrelevant to a predicate's own kind,
 * and only when they are `null` -- a non-null irrelevant key is left alone
 * so the schema still refuses it by name rather than silently discarding a
 * genuine model mistake. Runs on the raw, not-yet-validated spec, before
 * the first schema parse; never mutates its input.
 */
const sourcingChecklistPredicateKeysByKind: Readonly<
  Record<string, readonly string[]>
> = Object.freeze({
  employer: ["kind", "quantifier", "companyIds", "values"],
  employer_definition: ["kind", "quantifier", "definitionId", "minMonths"],
  role_tenure_months: ["kind", "min", "max"],
  company_tenure_months: ["kind", "min", "max"],
  years_of_experience: ["kind", "min", "max"],
  estimated_age: ["kind", "min", "max"],
  years_since_graduation: ["kind", "min", "max"],
  inferred_gender: ["kind", "value"],
  promotion_count: ["kind", "min", "max"],
  title_held: ["kind", "values", "scope"],
  school: ["kind", "values"],
  judgement: ["kind", "text"],
});

function normalizedSourcingChecklistPredicate(
  predicate: Record<string, unknown>,
): unknown {
  const kind = predicate.kind;
  if (typeof kind !== "string") return predicate;
  const allowedKeys = sourcingChecklistPredicateKeysByKind[kind];
  if (allowedKeys === undefined) return predicate;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(predicate)) {
    if (allowedKeys.includes(key) || value !== null) {
      next[key] = value;
      continue;
    }
    changed = true;
  }
  return changed ? next : predicate;
}

function normalizedSourcingChecklistRule(rule: unknown): unknown {
  if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
    return rule;
  }
  const record = rule as Record<string, unknown>;
  if (record.kind === "group" && Array.isArray(record.rules)) {
    let changed = false;
    const rules = record.rules.map((child) => {
      const normalized = normalizedSourcingChecklistRule(child);
      if (normalized !== child) changed = true;
      return normalized;
    });
    return changed ? { ...record, rules } : record;
  }
  return normalizedSourcingChecklistPredicate(record);
}

export function normalizeSourcingChecklistPredicateShape(
  spec: unknown,
): unknown {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    return spec;
  }
  const record = spec as Record<string, unknown>;
  if (!Array.isArray(record.requirements)) return spec;
  let changed = false;
  const requirements = record.requirements.map((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      return item;
    }
    const requirementRecord = item as Record<string, unknown>;
    const normalizedRule = normalizedSourcingChecklistRule(
      requirementRecord.rule,
    );
    if (normalizedRule === requirementRecord.rule) return item;
    changed = true;
    return { ...requirementRecord, rule: normalizedRule };
  });
  return changed ? { ...record, requirements } : spec;
}

function filledSourcingSpecCompanyNameArray(
  value: unknown,
  known: ReadonlyMap<number, string>,
): unknown {
  if (!Array.isArray(value)) return value;
  let changed = false;
  const next = value.map((item) => {
    const filled = filledSourcingSpecCompanyNameItem(item, known);
    if (filled !== item) changed = true;
    return filled;
  });
  return changed ? next : value;
}

/** S1 (PRO-300): the same fill, recursively, over a checklist requirement's
 * `rule` tree -- a raw `group` node's `rules` array is walked the same way
 * `filters`/`ranking` arrays are; a raw predicate node is handed straight to
 * `filledSourcingSpecCompanyNameItem`, which already no-ops on anything
 * without a `companyIds` array (every predicate kind but `employer`). */
function filledSourcingChecklistRule(
  rule: unknown,
  known: ReadonlyMap<number, string>,
): unknown {
  if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
    return rule;
  }
  const record = rule as Record<string, unknown>;
  if (record.kind === "group" && Array.isArray(record.rules)) {
    let changed = false;
    const rules = record.rules.map((child) => {
      const filled = filledSourcingChecklistRule(child, known);
      if (filled !== child) changed = true;
      return filled;
    });
    return changed ? { ...record, rules } : rule;
  }
  return filledSourcingSpecCompanyNameItem(rule, known);
}

function filledSourcingSpecRequirementsArray(
  value: unknown,
  known: ReadonlyMap<number, string>,
): unknown {
  if (!Array.isArray(value)) return value;
  let changed = false;
  const next = value.map((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      return item;
    }
    const record = item as Record<string, unknown>;
    const filledRule = filledSourcingChecklistRule(record.rule, known);
    if (filledRule === record.rule) return item;
    changed = true;
    return { ...record, rule: filledRule };
  });
  return changed ? next : value;
}

/**
 * The model-facing structured-output schema (strict mode) makes every field
 * nullable, so a grounded `companyIds` entry with `values: null` (or
 * omitted) is a legal model answer -- but `sourcingSearchSpecSchema`'s
 * company-field rule requires a parallel `values` array before either
 * `everySourcingSpecCompanyIdKnown` or `withGroundedSourcingSpecNames` ever
 * run, so that answer fails validation before either check gets a chance to
 * fix it. This fills the gap on the raw, not-yet-validated spec, before the
 * first schema parse: for every filter or ranking criterion carrying a
 * non-empty `companyIds` array and no `values`, each id's canonical name is
 * looked up -- this turn's own grounded map first, then the base spec's own
 * `companyIds`/`values` pairs (an id carried over from a previous version)
 * -- and filled in as a parallel array. An item with any id neither source
 * names is left exactly as the model wrote it, so the existing grounding
 * checks still reject it by name; an item that already carries `values`
 * (even an empty array), or carries no `companyIds`, is never touched.
 * Operates on `unknown` and is defensive by construction -- it runs before
 * any schema has looked at the shape -- and never mutates its input.
 */
export function fillGroundedSourcingSpecCompanyNames(
  spec: unknown,
  grounded: ReadonlyMap<number, string>,
  baseSpec: SourcingSearchSpec | null,
): unknown {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    return spec;
  }
  const known = new Map<number, string>([
    ...baseSpecCompanyNames(baseSpec),
    ...grounded,
  ]);
  if (known.size === 0) return spec;

  const record = spec as Record<string, unknown>;
  const filters = filledSourcingSpecCompanyNameArray(record.filters, known);
  const ranking = filledSourcingSpecCompanyNameArray(record.ranking, known);
  // A legacy spec never carries `requirements` at all; adding it as an own
  // `undefined`-valued key below would make the object fail the legacy
  // union member's `.strict()` check as an unrecognized key, so it is only
  // ever added back when the raw object already declared it (a checklist
  // candidate).
  const hasRequirements = "requirements" in record;
  const requirements = hasRequirements
    ? filledSourcingSpecRequirementsArray(record.requirements, known)
    : undefined;
  if (
    filters === record.filters &&
    ranking === record.ranking &&
    (!hasRequirements || requirements === record.requirements)
  ) {
    return spec;
  }
  return hasRequirements
    ? { ...record, filters, ranking, requirements }
    : { ...record, filters, ranking };
}

/**
 * Checklist v2 names a company by the string id the search provider gave it.
 * These mirror the numeric-id helpers above for a v2 spec: the same grounding
 * rule (every id the spec carries came from this turn's lookups or the base
 * spec it was built on) over `employer` rules, including inside groups, and
 * over ranking criteria.
 */
function walkSourcingChecklistV2RuleEmployerPredicates(
  rule: SourcingChecklistRule<string>,
  visit: (companyIds: readonly string[], values: readonly string[]) => void,
): void {
  if (rule.kind === "group") {
    for (const child of rule.rules) {
      walkSourcingChecklistV2RuleEmployerPredicates(child, visit);
    }
    return;
  }
  if (rule.kind === "employer") visit(rule.companyIds, rule.values);
}

function sourcingSpecV2CompanyIds(spec: SourcingChecklistSpecV2): string[] {
  const ids: string[] = [];
  for (const criterion of spec.ranking) {
    if (criterion.companyIds !== null) ids.push(...criterion.companyIds);
  }
  for (const requirement of spec.requirements) {
    walkSourcingChecklistV2RuleEmployerPredicates(
      requirement.rule,
      (companyIds) => {
        ids.push(...companyIds);
      },
    );
  }
  return ids;
}

/** Every company id a v2 spec carries: what the base spec of a turn already
 * names, which the model may carry over without looking it up again. */
export function knownSourcingSpecV2CompanyIds(
  spec: SourcingChecklistSpecV2 | null,
): ReadonlySet<string> {
  return new Set(spec === null ? [] : sourcingSpecV2CompanyIds(spec));
}

/** The display name a v2 spec carries for each company id it names: what a
 * turn may show for a company it carried over from its base spec without
 * looking it up again. An id with no value beside it has no name here. */
export function knownSourcingSpecV2CompanyNames(
  spec: SourcingChecklistSpecV2 | null,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  if (spec === null) return names;
  const add = (
    companyIds: readonly string[],
    values: readonly string[] | null,
  ): void => {
    companyIds.forEach((id, index) => {
      const value = values?.[index];
      if (value !== undefined && !names.has(id)) names.set(id, value);
    });
  };
  for (const criterion of spec.ranking) {
    if (criterion.companyIds !== null)
      add(criterion.companyIds, criterion.values);
  }
  for (const requirement of spec.requirements) {
    walkSourcingChecklistV2RuleEmployerPredicates(
      requirement.rule,
      (companyIds, values) => {
        add(companyIds, values);
      },
    );
  }
  return names;
}

export function everySourcingSpecV2CompanyIdKnown(
  spec: SourcingChecklistSpecV2,
  known: ReadonlySet<string>,
): boolean {
  return sourcingSpecV2CompanyIds(spec).every((id) => known.has(id));
}

/** The ids `everySourcingSpecV2CompanyIdKnown` would refuse `spec` for,
 * deduplicated in first-seen order and bounded to twenty. */
export function ungroundedSourcingSpecV2CompanyIds(
  spec: SourcingChecklistSpecV2,
  known: ReadonlySet<string>,
): readonly string[] {
  const maximumReportedIds = 20;
  const ungrounded: string[] = [];
  for (const id of sourcingSpecV2CompanyIds(spec)) {
    if (known.has(id) || ungrounded.includes(id)) continue;
    ungrounded.push(id);
  }
  return Object.freeze(ungrounded.slice(0, maximumReportedIds));
}

function regroundedChecklistV2Rule(
  rule: SourcingChecklistRule<string>,
  grounded: ReadonlyMap<string, string>,
): SourcingChecklistRule<string> {
  if (rule.kind === "group") {
    return {
      ...rule,
      rules: rule.rules.map((child) =>
        regroundedChecklistV2Rule(child, grounded),
      ),
    };
  }
  if (rule.kind !== "employer") return rule;
  return {
    ...rule,
    values: rule.values.map((value, index) => {
      const id = rule.companyIds[index];
      return id !== undefined && grounded.has(id) ? grounded.get(id)! : value;
    }),
  };
}

/** A grounded id's display value is overwritten with its canonical name; the
 * model's guess at the string is discarded. `grounded` is the lookups' names
 * with the base spec's own names under them, so an id carried over from the
 * base spec keeps the value it had there. */
export function withGroundedSourcingSpecV2Names(
  spec: SourcingChecklistSpecV2,
  grounded: ReadonlyMap<string, string>,
): SourcingChecklistSpecV2 {
  if (grounded.size === 0) return spec;
  return {
    ...spec,
    ranking: spec.ranking.map((criterion) => {
      const { companyIds, values } = criterion;
      if (companyIds === null || values === null) return criterion;
      return {
        ...criterion,
        values: values.map((value, index) => {
          const id = companyIds[index];
          return id !== undefined && grounded.has(id)
            ? grounded.get(id)!
            : value;
        }),
      };
    }),
    requirements: spec.requirements.map((requirement) => ({
      ...requirement,
      rule: regroundedChecklistV2Rule(requirement.rule, grounded),
    })),
  };
}

function toStoredPreviewSample(
  row: Readonly<{
    currentCompanyName: string | null;
    currentTitle: string | null;
    fullName: string;
    linkedinUrl: string | null;
  }>,
): SourcingChatTurnPreviewSample {
  return Object.freeze({
    currentCompanyName: row.currentCompanyName,
    currentTitle: row.currentTitle,
    fullName: row.fullName,
    linkedinUrl: row.linkedinUrl,
  });
}

/**
 * PRO-467. A spec without its `notes`, which record what the agent assumed
 * and answered and never change who a search finds. An analysis turn compares
 * the spec the model sends to the stored base through this, so a model that
 * copies the strategy faithfully but rewrites a note is still estimating the
 * current strategy rather than a different one.
 */
function withoutNotes(spec: SourcingChecklistSpec): unknown {
  return Object.fromEntries(
    Object.entries(spec).filter(([key]) => key !== "notes"),
  );
}

export function createSourcingChatToolExecutor(config: {
  /** PRO-467. True on an analysis turn: the executor offers only `resolve`,
   * `explore_values` and `estimate_checklist`, and `estimate_checklist` tests
   * the stored base spec and no other, so an estimate it persists is always
   * the base's own. */
  readonly analysis?: boolean;
  /** The turn's own base spec, parsed once by the caller -- null for a
   * Role's first turn. Used only to widen the `preview_people` grounding
   * guard's known-company-id set the same way the final-spec check does. */
  readonly baseSpec: SourcingSearchSpec | null;
  /** S4 (PRO-304). Whether the exact base version this turn stands on has
   * already been estimated by an earlier turn -- from the claim's own
   * `baseVersionEstimated`. Gates the `estimate_checklist` "unchanged base"
   * refusal below, alongside the narrowed spec deep-equaling `baseSpec`. */
  readonly baseVersionEstimated: boolean;
  readonly claim: Readonly<{ claimToken: string; jobId: string }>;
  readonly clock: Readonly<{ now: () => Date }>;
  /** The Exa company lookup a search-provider turn offers; absent or the
   * unavailable sentinel means `company_lookup` and `web_search` are not
   * offered at all. */
  readonly companyLookup?: SourcingCompanyLookupPort;
  /** The shared Exa pacing gate. Absent means every lookup answers
   * `unavailable` without a provider call. */
  readonly exaAdmission?: SourcingChatExaAdmission;
  /** Where a search-provider turn adds the dollars each lookup spent, one
   * write per lookup, so an attempt that is stopped or fails keeps its spend.
   * Absent means nothing is written. */
  readonly spend?: SourcingChatTurnSpendPort;
  /** Waits out a pacing gate that is a moment from open; tests pass a fake. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /** True on a search-provider (envelope v6) turn: the executor offers only
   * `company_lookup` and the hosted `web_search`, and the Crust-era ports
   * above are never offered whatever they are. */
  readonly v6?: boolean;
  /** S4 (PRO-304). Null exactly when company-facts ports are unconfigured --
   * `estimate_checklist` is offered only when this and `preview` are both
   * configured, following `hostedWebSearch`'s own `| null` "not offered"
   * convention (F12) rather than a sentinel-identity check, since this is a
   * bundle of ports rather than one the rest of this module already has an
   * "unavailable" sentinel for. */
  readonly companyFacts: SourcingRunScanCompanyFactsPorts | null;
  readonly explore: SourcingExploreValuesPort;
  readonly findCompanies: SourcingFindCompaniesPort;
  readonly port: SourcingChatToolExecutorPort;
  readonly preview: SourcingPeoplePreviewPort;
  readonly resolve: SourcingResolvePort;
}): SourcingChatToolExecutor {
  const groundedCompanies = new Map<number, string>();
  const webSources = new Map<string, SourcingChatWebSource>();
  let toolCallCount = 0;
  let queriesUsedThisTurn = 0;
  let previewsUsedThisTurn = 0;
  let estimatesUsedThisTurn = 0;
  let companySearchesUsedThisTurn = 0;
  let companyLookupsUsedThisTurn = 0;
  let webSearchesUsedThisTurn = 0;
  let creditsUsedMilli = 0;
  let costMicroUsd = 0;
  const v6 = config.v6 === true;
  const companyLookup =
    config.companyLookup ?? unavailableSourcingCompanyLookup;
  const companyLookupOffered =
    v6 && companyLookup !== unavailableSourcingCompanyLookup;
  const maximumCalls = v6
    ? sourcingChatToolMaximumCallsPerTurnV6
    : sourcingChatToolMaximumCallsPerTurn;
  const groundedProviderCompanies = new Map<string, string>();
  let lastPreview: SourcingChatTurnPreviewState | null = null;
  let lastEstimate: SourcingChatTurnEstimateState | null = null;
  let stale = false;

  function resolveCallContext(): SourcingResolveCallContext {
    // The Crust adapters themselves cap at ten seconds regardless; this just
    // gives every call in a round the same fixed, short budget rather than
    // threading the OpenAI adapter's own remaining-time budget through here.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 10_000),
    });
  }

  function previewCallContext(): SourcingPeoplePreviewCallContext {
    // The adapter caps at thirty seconds regardless; twenty leaves headroom
    // inside a tool round's own share of the overall deadline.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 20_000),
    });
  }

  function exploreCallContext(): SourcingExploreValuesCallContext {
    // Same fixed, short per-call budget as `resolveCallContext` -- the Crust
    // adapter itself caps at ten seconds regardless.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 10_000),
    });
  }

  function findCompaniesCallContext(): SourcingFindCompaniesCallContext {
    // The adapter caps at thirty seconds regardless, following
    // `previewCallContext`'s own reasoning exactly.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 20_000),
    });
  }

  async function admit(
    endpoint: "autocomplete" | "identify" | "search",
  ): Promise<"admitted" | "stale" | "unavailable"> {
    const admission = await config.port.admitSourcingChatLookup({
      claimToken: config.claim.claimToken,
      endpoint,
      jobId: config.claim.jobId,
    });
    if (admission.outcome === "not_found" || admission.outcome === "stale") {
      return "stale";
    }
    return admission.outcome === "admitted" ? "admitted" : "unavailable";
  }

  /** Resolve one `{kind, queries}` call. Returns `null` on a stale admission
   * or progress write, which aborts the whole round and turn. */
  async function resolveOneCall(
    kind: SourcingResolveKind,
    queries: readonly string[],
  ): Promise<string | null> {
    if (kind === "company") {
      const admission = await admit("identify");
      if (admission === "stale") return null;
      if (admission !== "admitted") {
        return toolResultText({ status: "unavailable" });
      }
      const outcome = await config.resolve.resolveCompanies(
        queries,
        resolveCallContext(),
      );
      if (outcome.outcome !== "answered") {
        return toolResultText({ status: "unavailable" });
      }
      const perQuery = outcome.results.map((result) => {
        const { droppedCount, kept } = withoutUngroundableNames(result.matches);
        for (const match of kept) {
          groundedCompanies.set(match.companyId, match.name);
        }
        return { droppedCount: droppedCount + result.droppedCount, kept };
      });
      return toolResultText({
        results: outcome.results.map((result, index) => ({
          droppedCount: perQuery[index]!.droppedCount,
          matches: perQuery[index]!.kept.map((match) => ({
            companyId: match.companyId,
            confidence: match.confidence,
            domain: match.domain,
            name: match.name,
          })),
          query: result.query,
        })),
      });
    }

    const results: Array<
      Readonly<{
        fields: readonly Readonly<{
          field: string;
          suggestions: readonly string[];
        }>[];
        query: string;
      }>
    > = [];
    for (const query of queries) {
      const admission = await admit("autocomplete");
      if (admission === "stale") return null;
      if (admission !== "admitted") {
        results.push(Object.freeze({ fields: [], query }));
        continue;
      }
      const outcome = await config.resolve.suggestValues(
        kind,
        query,
        resolveCallContext(),
      );
      results.push(
        Object.freeze({
          fields: outcome.outcome === "answered" ? outcome.results : [],
          query,
        }),
      );
    }
    return toolResultText({ results });
  }

  /** Fills a `preview_people` draft's `companyIds`-bearing, `values`-less
   * filters/criteria from this turn's grounded map (or the base spec) before
   * the strict tool-argument schema ever sees them -- the same gap
   * `fillGroundedSourcingSpecCompanyNames` closes for the final spec below. */
  function normalizedPreviewArguments(rawArguments: string): unknown {
    const raw = safeJsonParse(rawArguments);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return raw;
    }
    const record = raw as Record<string, unknown>;
    if (!("spec" in record)) return raw;
    return {
      ...record,
      spec: fillGroundedSourcingSpecCompanyNames(
        record.spec,
        groundedCompanies,
        config.baseSpec,
      ),
    };
  }

  /** Resolve one `preview_people` call. Returns `null` only on a stale
   * admission, which aborts the whole round and turn exactly like a resolve
   * call going stale. Every other refusal is a named status the model reads
   * and repairs from, never a thrown error. */
  async function previewOneCall(rawArguments: string): Promise<string | null> {
    if (previewsUsedThisTurn >= sourcingChatToolMaximumPreviewsPerTurn) {
      return toolResultText({ status: "cap_reached" });
    }

    const parsedArguments = previewPeopleToolArgumentsSchema.safeParse(
      normalizedPreviewArguments(rawArguments),
    );
    if (!parsedArguments.success) {
      return toolResultText({ status: "invalid_arguments" });
    }

    const known = new Set([
      ...knownSourcingSpecCompanyIds(config.baseSpec),
      ...groundedCompanies.keys(),
    ]);
    if (!everySourcingSpecCompanyIdKnown(parsedArguments.data.spec, known)) {
      return toolResultText({ status: "ungrounded_company" });
    }

    const regrounded = sourcingCrustSearchSpecSchema.safeParse(
      withGroundedSourcingSpecNames(
        parsedArguments.data.spec,
        groundedCompanies,
      ),
    );
    if (!regrounded.success) {
      return toolResultText({ status: "spec_invalid", code: "invalid_spec" });
    }

    const asOfDateUtc = config.clock.now().toISOString().slice(0, 10);
    const compiled = compileSourcingSearch(regrounded.data, { asOfDateUtc });
    if (!compiled.ok) {
      return toolResultText({
        code: compiled.error.code,
        status: "spec_invalid",
      });
    }

    const admission = await admit("search");
    if (admission === "stale") return null;
    if (admission !== "admitted") {
      return toolResultText({ status: "unavailable" });
    }

    // The preview slot is spent the moment the provider call is actually
    // issued -- a call refused earlier (cap, invalid arguments, ungrounded
    // company, an uncompilable spec, or pacing) never reaches this line.
    previewsUsedThisTurn += 1;
    const outcome = await config.preview.previewPeople(
      { compiled: compiled.value, limit: parsedArguments.data.sample },
      previewCallContext(),
    );

    if (outcome.creditsUsedMilli !== null) {
      creditsUsedMilli += outcome.creditsUsedMilli;
    }

    if (outcome.outcome !== "accepted") {
      return toolResultText({ status: "unavailable" });
    }

    const normalized = await normalizeSourcingSearchRows(outcome.profiles);
    const kept = normalized.accepted.slice(0, maximumPreviewSamplesKept);

    const preview: SourcingChatTurnPreview = Object.freeze({
      matchCount: outcome.totalCount,
      matchCountRelation: outcome.totalCountRelation,
      samples: kept.map(toStoredPreviewSample),
    });
    lastPreview = Object.freeze({
      compiledFilters: compiled.value.filters,
      preview,
    });

    return toolResultText({
      matchCount: outcome.totalCount,
      matchCountRelation: outcome.totalCountRelation,
      remarks: outcome.remarks,
      samples: kept.map((row) => toModelPreviewSample(row.profileJson)),
    });
  }

  /** Fills an `estimate_checklist` draft's `companyIds`-bearing, `values`-less
   * filters/requirements from this turn's grounded map (or the base spec)
   * before the strict tool-argument schema ever sees them, mirroring
   * `normalizedPreviewArguments`. The tool reuses the chat envelope's flat
   * predicate `$defs`, so a predicate also arrives with every sibling key
   * null and goes through the same normalisation the final spec does. */
  function normalizedEstimateArguments(rawArguments: string): unknown {
    const raw = safeJsonParse(rawArguments);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return raw;
    }
    const record = raw as Record<string, unknown>;
    if (!("spec" in record)) return raw;
    return {
      ...record,
      spec: fillGroundedSourcingSpecCompanyNames(
        normalizeSourcingChecklistPredicateShape(record.spec),
        groundedCompanies,
        config.baseSpec,
      ),
    };
  }

  function estimateCallContext(): SourcingPeoplePreviewCallContext {
    // Not the plan's own "min(60s, loop-remaining - 45s)": the executor has
    // no visibility into the adapter's own remaining-loop-time budget (the
    // adapter owns the deadline and forces a final, tool-free round once
    // fewer than 45s remain, so a tool round -- and this call -- is only
    // ever reached with at least that much still available). A fixed 40s
    // stays safely inside that guaranteed remainder.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 40_000),
    });
  }

  /** Resolve one `estimate_checklist` call. Returns `null` only on a stale
   * admission, which aborts the whole round and turn exactly like every
   * other tool call going stale. Mirrors `previewOneCall`'s ladder: the
   * per-turn cap is checked before parsing, grounding and safe narrowing run
   * before compiling, an unchanged base is refused without dispatch, and the
   * one-estimate slot is spent only after admission -- never retried. */
  async function estimateOneCall(rawArguments: string): Promise<string | null> {
    if (estimatesUsedThisTurn >= sourcingChatEstimatesPerTurn) {
      return toolResultText({ status: "cap_reached" });
    }
    if (config.companyFacts === null) {
      return toolResultText({ status: "unavailable" });
    }
    const companyFacts = config.companyFacts;

    const parsedArguments = estimateChecklistToolArgumentsSchema.safeParse(
      normalizedEstimateArguments(rawArguments),
    );
    if (!parsedArguments.success) {
      return toolResultText({ status: "invalid_arguments" });
    }

    const known = new Set([
      ...knownSourcingSpecCompanyIds(config.baseSpec),
      ...groundedCompanies.keys(),
    ]);
    if (!everySourcingSpecCompanyIdKnown(parsedArguments.data.spec, known)) {
      return toolResultText({ status: "ungrounded_company" });
    }

    const regrounded = sourcingCrustSearchSpecSchema.safeParse(
      withGroundedSourcingSpecNames(
        parsedArguments.data.spec,
        groundedCompanies,
      ),
    );
    if (!regrounded.success || !isSourcingChecklistSpec(regrounded.data)) {
      return toolResultText({ code: "invalid_spec", status: "spec_invalid" });
    }

    const narrowedSpec: SourcingChecklistSpec = deriveSafeNarrowing(
      regrounded.data,
    );

    const asOfDateUtc = config.clock.now().toISOString().slice(0, 10);
    const compiled = compileSourcingSearch(narrowedSpec, { asOfDateUtc });
    if (!compiled.ok) {
      return toolResultText({
        code: compiled.error.code,
        status: "spec_invalid",
      });
    }

    const baseSpec = config.baseSpec;
    const isBase =
      baseSpec !== null &&
      isSourcingChecklistSpec(baseSpec) &&
      (config.analysis === true
        ? deepEqualJsonValue(withoutNotes(narrowedSpec), withoutNotes(baseSpec))
        : deepEqualJsonValue(narrowedSpec, baseSpec));

    // An analysis estimates the strategy the Member is about to approve and
    // nothing else; a hypothetical spec would spend credits on a sample that
    // is never stored against any version.
    if (config.analysis === true && !isBase) {
      return toolResultText({ status: "not_current_strategy" });
    }

    if (config.baseVersionEstimated && isBase) {
      return toolResultText({ status: "unchanged" });
    }

    const admission = await admit("search");
    if (admission === "stale") return null;
    if (admission !== "admitted") {
      return toolResultText({ status: "unavailable" });
    }

    // The estimate slot is spent the moment the provider call is actually
    // issued -- a call refused earlier (cap, unconfigured ports, invalid
    // arguments, an ungrounded company, an uncompilable spec, an unchanged
    // base, or pacing) never reaches this line.
    estimatesUsedThisTurn += 1;

    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: sourcingChatEstimateCeilingMilli,
      claimToken: config.claim.claimToken,
      clock: companyFacts.clock,
      compiled: compiled.value,
      deadline: new Date(config.clock.now().getTime() + 40_000),
      jobId: config.claim.jobId,
      ports: {
        companyFactsProvider: companyFacts.provider,
        companyFactsStore: companyFacts.store,
        preview: config.preview,
      },
      previewContext: estimateCallContext(),
      spec: narrowedSpec,
    });

    if (
      result.outcome === "ceiling_too_small" ||
      result.outcome === "unavailable"
    ) {
      return toolResultText({ status: "unavailable" });
    }

    creditsUsedMilli +=
      result.estimate.peopleCreditsMilli + result.estimate.companyCreditsMilli;

    lastEstimate = Object.freeze({
      compiledFilters: compiled.value.filters,
      estimate: result.estimate,
    });

    return toolResultText({
      companyFacts: result.estimate.companyFacts,
      matchCount: result.estimate.matchCount,
      nearMissCount: result.estimate.nearMissCount,
      projection: result.estimate.projection,
      requirementPassCounts: result.estimate.requirementPassCounts,
      sampleSize: result.estimate.sampleSize,
      totalCount: result.estimate.totalCount,
      totalCountRelation: result.estimate.totalCountRelation,
    });
  }

  /** Resolve one `explore_values` call. Returns `null` only on a stale
   * admission, which aborts the whole round and turn exactly like a resolve
   * or preview call going stale. A field outside the provider's autocomplete
   * allowlist is refused with no provider call at all -- a readable tool
   * error the model reads and works around, never a turn failure. */
  async function exploreOneCall(rawArguments: string): Promise<string | null> {
    const parsedArguments = exploreValuesToolArgumentsSchema.safeParse(
      safeJsonParse(rawArguments),
    );
    if (!parsedArguments.success) {
      return toolResultText({ status: "invalid_arguments" });
    }

    const { field, query } = parsedArguments.data;
    if (!(sourcingExplorableFieldKeys as readonly string[]).includes(field)) {
      return toolResultText({
        status: "unsupported_field",
        supportedFields: sourcingExplorableFieldKeys,
      });
    }

    const admission = await admit("autocomplete");
    if (admission === "stale") return null;
    if (admission !== "admitted") {
      return toolResultText({ status: "unavailable" });
    }

    const outcome = await config.explore.exploreValues(
      {
        field: field as (typeof sourcingExplorableFieldKeys)[number],
        query,
      },
      exploreCallContext(),
    );

    if (outcome.outcome === "rejected") {
      return toolResultText({ status: "provider_rejected" });
    }
    if (outcome.outcome !== "answered") {
      return toolResultText({ status: "unavailable" });
    }

    return toolResultText({ field, query, values: outcome.values });
  }

  /** Resolve one `find_companies` call. Returns `null` only on a stale
   * admission, which aborts the whole round and turn exactly like every
   * other tool call going stale. Mirrors `previewOneCall`'s ladder: the cap
   * is checked before parsing, a slot is spent only after admission, and
   * credits are accumulated before the accept check so a dispatched-but-
   * failed call still keeps what it spent. */
  async function findCompaniesOneCall(
    rawArguments: string,
  ): Promise<string | null> {
    if (
      companySearchesUsedThisTurn >=
      sourcingChatToolMaximumCompanySearchesPerTurn
    ) {
      return toolResultText({ status: "cap_reached" });
    }

    const parsedArguments = findCompaniesToolArgumentsSchema.safeParse(
      safeJsonParse(rawArguments),
    );
    if (!parsedArguments.success) {
      return toolResultText({ status: "invalid_arguments" });
    }

    const asOfDateUtc = config.clock.now().toISOString().slice(0, 10);
    const compiled = compileSourcingCompanySearch(
      parsedArguments.data.filters,
      { asOfDateUtc },
    );
    if (!compiled.ok) {
      return toolResultText({
        code: compiled.error.code,
        field: compiled.error.field,
        status: "filters_invalid",
      });
    }

    const admission = await admit("search");
    if (admission === "stale") return null;
    if (admission !== "admitted") {
      return toolResultText({ status: "unavailable" });
    }

    // The company-search slot is spent the moment the provider call is
    // actually issued -- a call refused earlier (cap, invalid arguments, an
    // uncompilable filter set, or the gate) never reaches this line.
    companySearchesUsedThisTurn += 1;
    const outcome = await config.findCompanies.findCompanies(
      { compiled: compiled.value, limit: parsedArguments.data.limit },
      findCompaniesCallContext(),
    );

    if (outcome.creditsUsedMilli !== null) {
      creditsUsedMilli += outcome.creditsUsedMilli;
    }

    if (outcome.outcome !== "accepted") {
      return toolResultText({ status: "unavailable" });
    }

    const { droppedCount, kept } = withoutUngroundableNames(outcome.companies);
    for (const company of kept) {
      groundedCompanies.set(company.companyId, company.name);
    }

    return toolResultText({
      companies: kept.map((company) => ({
        acquisitionStatus: company.acquisitionStatus,
        companyId: company.companyId,
        growth12mPercent: company.growth12mPercent,
        growth3mPercent: company.growth3mPercent,
        growth6mPercent: company.growth6mPercent,
        headcount: company.headcount,
        lastFundingRoundType: company.lastFundingRoundType,
        lastFundraiseOn: company.lastFundraiseOn,
        name: company.name,
      })),
      droppedCount: droppedCount + outcome.droppedCount,
      totalCount: outcome.totalCount,
    });
  }

  async function recordProgress(
    progress: Readonly<{
      progressDetail: string | null;
      progressLabel: SourcingChatToolProgressLabel;
    }>,
  ): Promise<boolean> {
    const result = await config.port.recordSourcingChatTurnProgress({
      claimToken: config.claim.claimToken,
      creditsUsedMilli,
      jobId: config.claim.jobId,
      progressDetail: progress.progressDetail,
      progressLabel: progress.progressLabel,
      toolCallCount,
    });
    return result.outcome === "recorded";
  }

  /**
   * F12 (PRO-262). Records one OpenAI round's built-in `web_search` calls.
   * Unlike a function-tool call, a hosted call never reaches `executeRound`
   * -- the adapter drives it entirely -- so this is the one door the round
   * loop calls after every response that carried a `web_search_call` item.
   * `toolCallCount` is clamped at the shared cap rather than trusted to stay
   * under it: OpenAI's own `max_tool_calls` bounds a single round, not the
   * turn, so a caller that ever passed a stale `remainingCalls()` snapshot
   * cannot push the persisted count past eight. Progress is recorded under
   * the existing `drafting_filters` label (owner decision: no new label,
   * since a search-then-answer turn with no later function round would
   * otherwise never write its tool_call_count at all).
   */
  async function recordHostedRound(
    input: SourcingChatHostedWebSearchRoundInput,
  ): Promise<SourcingChatHostedWebSearchRoundResult> {
    webSearchesUsedThisTurn += input.webSearchCalls;
    toolCallCount = Math.min(
      toolCallCount + input.webSearchCalls,
      maximumCalls,
    );
    for (const source of input.sources) {
      if (webSources.size >= sourcingChatMaximumWebSources) break;
      const url = normalizePublicSourceUrl(source.url);
      if (url === null || webSources.has(url)) continue;
      const title =
        source.title === null ? null : source.title.normalize("NFC").trim();
      webSources.set(
        url,
        Object.freeze({
          title: title === null || title === "" ? null : title.slice(0, 300),
          url,
        }),
      );
    }

    const recorded = await recordProgress({
      progressDetail: null,
      progressLabel: v6 ? "searching_web" : "drafting_filters",
    });
    if (!recorded) {
      stale = true;
      return Object.freeze({ outcome: "stale" as const, toolCallCount });
    }
    return Object.freeze({ outcome: "ok" as const, toolCallCount });
  }

  function companyLookupCallContext(): SourcingRunSearchCallContext {
    // The Exa adapter holds its own request timeout; this is the round's
    // share of the overall deadline, as every other tool call has.
    return Object.freeze({
      correlationId: config.claim.jobId,
      deadline: new Date(config.clock.now().getTime() + 10_000),
    });
  }

  /** Waits for the shared Exa gate for at most a few short intervals; a gate
   * further away than that answers `unavailable` so the model carries on
   * without the lookup instead of the round idling. */
  async function admitCompanyLookup(): Promise<
    | Readonly<{ admissionId: string; outcome: "admitted" }>
    | Readonly<{ outcome: "unavailable" }>
  > {
    const gate = config.exaAdmission;
    if (gate === undefined) return Object.freeze({ outcome: "unavailable" });
    const sleep = config.sleep ?? defaultSleep;
    for (let attempt = 1; ; attempt += 1) {
      const admission = await gate.admitExaCompanyLookup();
      if (admission.outcome === "admitted") return admission;
      if (
        admission.outcome !== "waiting" ||
        attempt >= maximumExaAdmissionAttempts ||
        admission.retryAfterMs > maximumExaAdmissionWaitMilliseconds
      ) {
        return Object.freeze({ outcome: "unavailable" });
      }
      await sleep(admission.retryAfterMs);
    }
  }

  /** Read one `company_lookup` call's arguments. A call outside the schema
   * answers `invalid_arguments` and spends no lookup. */
  function parseCompanyLookupCall(
    rawArguments: string,
  ): Readonly<
    | { numResults: number; outcome: "parsed"; query: string }
    | { outcome: "refused"; output: string }
  > {
    const parsedArguments = companyLookupToolArgumentsSchema.safeParse(
      safeJsonParse(rawArguments),
    );
    if (!parsedArguments.success) {
      return Object.freeze({
        outcome: "refused" as const,
        output: toolResultText({ status: "invalid_arguments" }),
      });
    }
    return Object.freeze({
      numResults: parsedArguments.data.numResults,
      outcome: "parsed" as const,
      query: parsedArguments.data.query,
    });
  }

  /** Run one `company_lookup` call. The ten-lookup cap is checked and taken
   * in the same synchronous step the call starts in, before anything awaits,
   * so calls running side by side cannot all pass it; a call that finds it
   * full answers `cap_reached`. A gate that will not admit the call hands the
   * count back, so only a call that reaches the provider spends a lookup,
   * whatever it returns, and a later call of the round may take the place.
   * The call is never retried -- Exa has no idempotency key, so a call that
   * may have been served is not repeated. Every refusal is a named status the
   * model reads, never a thrown error. */
  async function companyLookupDispatch(
    lookupCall: Readonly<{ numResults: number; query: string }>,
  ): Promise<string> {
    if (
      companyLookupsUsedThisTurn >= sourcingChatToolMaximumCompanyLookupsPerTurn
    ) {
      return toolResultText({ status: "cap_reached" });
    }
    companyLookupsUsedThisTurn += 1;
    const admission = await admitCompanyLookup();
    if (admission.outcome !== "admitted") {
      companyLookupsUsedThisTurn -= 1;
      return toolResultText({ status: "unavailable" });
    }

    const outcome = await companyLookup.lookup(
      { numResults: lookupCall.numResults, query: lookupCall.query },
      companyLookupCallContext(),
    );

    if (outcome.metadata.costMicroUsd !== null) {
      costMicroUsd += outcome.metadata.costMicroUsd;
      // The provider has been paid whatever the claim says now, so the spend
      // is added to the turn here and is not fenced by the claim token.
      if (outcome.metadata.costMicroUsd > 0) {
        await config.spend?.recordSourcingChatTurnSpend({
          costMicroUsd: outcome.metadata.costMicroUsd,
          jobId: config.claim.jobId,
        });
      }
    }

    if (outcome.outcome === "failed") {
      if (outcome.errorCode !== "provider_rate_limited") {
        return toolResultText({ status: "unavailable" });
      }
      await config.exaAdmission?.recordExaCompanyLookupCooldown({
        admissionId: admission.admissionId,
        retryAfterMs: Math.min(
          Math.max(
            0,
            Math.round(
              outcome.metadata.retryAfterMs ??
                defaultExaRateLimitCooldownMilliseconds,
            ),
          ),
          maximumExaCooldownMilliseconds,
        ),
      });
      return toolResultText({ status: "provider_rate_limited" });
    }
    if (outcome.outcome === "ambiguous") {
      return toolResultText({ status: "unavailable" });
    }

    const kept: SourcingCompanyLookupCompany[] = [];
    let droppedCount = 0;
    for (const company of outcome.value) {
      if (
        company.providerCompanyId === null ||
        company.providerCompanyId.length >
          sourcingProviderCompanyIdMaximumLength ||
        company.name === null ||
        !isCanonicalWireLiteral(company.name)
      ) {
        droppedCount += 1;
        continue;
      }
      kept.push(company);
      groundedProviderCompanies.set(company.providerCompanyId, company.name);
    }

    return toolResultText({
      companies: kept.map((company) => ({
        foundedYear: company.foundedYear,
        fundingTotalUsd: company.fundingTotalUsd,
        headcount: company.headcount,
        headquarters:
          company.headquarters === null
            ? null
            : {
                city: company.headquarters.city,
                country: company.headquarters.country,
              },
        latestRound: company.latestRound,
        name: company.name,
        providerCompanyId: company.providerCompanyId,
      })),
      droppedCount,
    });
  }

  /** One search-provider round: only `company_lookup` is a function tool, so
   * any other name burns a call and answers `invalid_arguments`. One progress
   * write, the claim fence, precedes the round's lookups and another ends the
   * round. The lookups then run `sourcingChatCompanyLookupConcurrency` at a
   * time and their results return in the model's call order. A stop that lands
   * after the fence does not recall the rest of the round's lookups: those in
   * flight and those still queued dispatch, up to the ten-lookup cap; the
   * closing write finds the stop and no further round starts. */
  async function executeRoundV6(
    calls: readonly SourcingChatToolCall[],
  ): Promise<SourcingChatToolExecutorResult> {
    if (stale) return Object.freeze({ outcome: "stale" as const });
    if (calls.length === 0) {
      return Object.freeze({
        outcome: "completed" as const,
        outputs: Object.freeze([]),
        toolCallCount,
      });
    }

    const outputTexts: string[] = [];
    const dispatches: { index: number; numResults: number; query: string }[] =
      [];
    for (const [index, call] of calls.entries()) {
      if (toolCallCount >= maximumCalls) {
        outputTexts.push(toolResultText({ status: "cap_reached" }));
        continue;
      }
      toolCallCount += 1;
      if (call.name !== companyLookupToolName) {
        outputTexts.push(toolResultText({ status: "invalid_arguments" }));
        continue;
      }
      const parsed = parseCompanyLookupCall(call.rawArguments);
      if (parsed.outcome === "refused") {
        outputTexts.push(parsed.output);
        continue;
      }
      outputTexts.push("");
      dispatches.push({
        index,
        numResults: parsed.numResults,
        query: parsed.query,
      });
    }

    if (
      dispatches.length > 0 &&
      !(await recordProgress({
        progressDetail: null,
        progressLabel: "looking_up_companies",
      }))
    ) {
      stale = true;
      return Object.freeze({ outcome: "stale" as const });
    }

    const dispatched = await mapWithConcurrency(
      dispatches,
      sourcingChatCompanyLookupConcurrency,
      (dispatch) => companyLookupDispatch(dispatch),
    );
    for (const [position, dispatch] of dispatches.entries()) {
      outputTexts[dispatch.index] = dispatched[position]!;
    }

    if (
      !(await recordProgress({
        progressDetail: null,
        progressLabel: "drafting_proposal",
      }))
    ) {
      stale = true;
      return Object.freeze({ outcome: "stale" as const });
    }

    return Object.freeze({
      outcome: "completed" as const,
      outputs: Object.freeze(
        calls.map((call, index) => ({
          callId: call.callId,
          output: outputTexts[index]!,
        })),
      ),
      toolCallCount,
    });
  }

  async function executeRound(
    calls: readonly SourcingChatToolCall[],
  ): Promise<SourcingChatToolExecutorResult> {
    if (stale) return Object.freeze({ outcome: "stale" as const });
    if (calls.length === 0) {
      return Object.freeze({
        outcome: "completed" as const,
        outputs: Object.freeze([]),
        toolCallCount,
      });
    }

    const roundQueryNames = dedupedQueries(
      calls.flatMap((call) => {
        if (call.name !== resolveToolName) return [];
        const parsed = resolveToolArgumentsSchema.safeParse(
          safeJsonParse(call.rawArguments),
        );
        return parsed.success ? parsed.data.queries : [];
      }),
    );
    const roundHasExploreCall = calls.some(
      (call) => call.name === exploreValuesToolName,
    );
    const roundHasFindCompaniesCall = calls.some(
      (call) => call.name === findCompaniesToolName,
    );
    const roundHasEstimateCall = calls.some(
      (call) => call.name === estimateChecklistToolName,
    );
    const roundHasPreviewCall = calls.some(
      (call) => call.name === previewPeopleToolName,
    );

    // Precedence when several tools share a round: looking_up >
    // exploring_values > finding_companies > estimating > previewing_people
    // (owner decision, F11; S4/PRO-304 inserts estimating just above
    // previewing_people).
    if (roundQueryNames.length > 0) {
      const recorded = await recordProgress({
        progressDetail: boundedProgressDetail(roundQueryNames),
        progressLabel: "looking_up",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    } else if (roundHasExploreCall) {
      const recorded = await recordProgress({
        progressDetail: null,
        progressLabel: "exploring_values",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    } else if (roundHasFindCompaniesCall) {
      const recorded = await recordProgress({
        progressDetail: null,
        progressLabel: "finding_companies",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    } else if (roundHasEstimateCall) {
      const recorded = await recordProgress({
        progressDetail: null,
        progressLabel: "estimating",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    } else if (roundHasPreviewCall) {
      const recorded = await recordProgress({
        progressDetail: null,
        progressLabel: "previewing_people",
      });
      if (!recorded) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
    }

    const outputs: SourcingChatToolOutput[] = [];
    for (const call of calls) {
      if (toolCallCount >= sourcingChatToolMaximumCallsPerTurn) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "cap_reached" }),
        });
        continue;
      }
      toolCallCount += 1;

      if (
        config.analysis === true &&
        (call.name === previewPeopleToolName ||
          call.name === findCompaniesToolName)
      ) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "unavailable" }),
        });
        continue;
      }

      if (call.name === previewPeopleToolName) {
        const output = await previewOneCall(call.rawArguments);
        if (output === null) {
          stale = true;
          return Object.freeze({ outcome: "stale" as const });
        }
        outputs.push({ callId: call.callId, output });
        continue;
      }

      if (call.name === findCompaniesToolName) {
        // Spends one of the shared eight tool calls and zero of the
        // twenty-five queries -- it carries no `resolve`-style query list.
        const output = await findCompaniesOneCall(call.rawArguments);
        if (output === null) {
          stale = true;
          return Object.freeze({ outcome: "stale" as const });
        }
        outputs.push({ callId: call.callId, output });
        continue;
      }

      if (call.name === estimateChecklistToolName) {
        // Spends one of the shared eight tool calls and zero of the
        // twenty-five queries, mirroring `find_companies` exactly.
        const output = await estimateOneCall(call.rawArguments);
        if (output === null) {
          stale = true;
          return Object.freeze({ outcome: "stale" as const });
        }
        outputs.push({ callId: call.callId, output });
        continue;
      }

      if (call.name === exploreValuesToolName) {
        // One explore call is one query for cap purposes (owner decision):
        // it names exactly one field and one query, unlike `resolve`'s
        // batched `queries` array.
        if (queriesUsedThisTurn + 1 > sourcingChatToolMaximumQueriesPerTurn) {
          outputs.push({
            callId: call.callId,
            output: toolResultText({ status: "cap_reached" }),
          });
          continue;
        }
        queriesUsedThisTurn += 1;
        const output = await exploreOneCall(call.rawArguments);
        if (output === null) {
          stale = true;
          return Object.freeze({ outcome: "stale" as const });
        }
        outputs.push({ callId: call.callId, output });
        continue;
      }

      if (call.name !== resolveToolName) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "invalid_arguments" }),
        });
        continue;
      }

      const parsedArguments = resolveToolArgumentsSchema.safeParse(
        safeJsonParse(call.rawArguments),
      );
      if (!parsedArguments.success) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "invalid_arguments" }),
        });
        continue;
      }

      const queries = dedupedQueries(parsedArguments.data.queries);
      if (
        queriesUsedThisTurn + queries.length >
        sourcingChatToolMaximumQueriesPerTurn
      ) {
        outputs.push({
          callId: call.callId,
          output: toolResultText({ status: "cap_reached" }),
        });
        continue;
      }
      queriesUsedThisTurn += queries.length;

      const output = await resolveOneCall(parsedArguments.data.kind, queries);
      if (output === null) {
        stale = true;
        return Object.freeze({ outcome: "stale" as const });
      }
      outputs.push({ callId: call.callId, output });
    }

    const recorded = await recordProgress({
      progressDetail: null,
      progressLabel: "drafting_filters",
    });
    if (!recorded) {
      stale = true;
      return Object.freeze({ outcome: "stale" as const });
    }

    return Object.freeze({
      outcome: "completed" as const,
      outputs: Object.freeze(outputs),
      toolCallCount,
    });
  }

  const definitions: SourcingChatToolDefinition[] = [];
  if (companyLookupOffered) {
    definitions.push(
      Object.freeze({
        description:
          "Look up real companies by a natural-language description or a name and read their public facts: headcount, total funding, latest round, founding year and headquarters. Use it to ground every company you name in an answer or a proposal; a company id may only appear in your answer if a lookup returned it this turn. Ten lookups per turn at most. Never put a person's name in a query.",
        name: companyLookupToolName,
        parameters: companyLookupToolJsonSchema as unknown as Record<
          string,
          unknown
        >,
        strict: true as const,
      }),
    );
  }
  if (!v6 && config.resolve !== unavailableSourcingResolve) {
    definitions.push(
      Object.freeze({
        description:
          "Resolve a named company, school, title, location, skill, industry or investor to this dataset's exact value(s) before using it in a filter or ranking criterion. Never invent an id or exact value.",
        name: resolveToolName,
        parameters: resolveToolJsonSchema as unknown as Record<string, unknown>,
        strict: true as const,
      }),
    );
  }
  if (
    !v6 &&
    config.analysis !== true &&
    config.preview !== unavailableSourcingPeoplePreview
  ) {
    definitions.push(
      Object.freeze({
        description:
          "Test a draft filter spec against the real dataset before answering: how many people match, why a spec matches nobody (remarks), and a few real sample profiles. Sample is 1-10 rows. Use it to repair a spec that matches nobody or an over-broad pool, up to three times per turn.",
        name: previewPeopleToolName,
        parameters: previewPeopleToolJsonSchema as unknown as Record<
          string,
          unknown
        >,
        strict: true as const,
      }),
    );
  }
  if (!v6 && config.explore !== unavailableSourcingExploreValues) {
    definitions.push(
      Object.freeze({
        description:
          'Learn this dataset\'s real vocabulary for a field before writing a filter on it: an empty query returns the most common values; a query stem (e.g. "founding") narrows to matching values. Use it for any kind-of-person phrase (a title, seniority word, industry or similar) before guessing a value. A field this dataset does not support for exploring answers unsupported_field -- proceed without it.',
        name: exploreValuesToolName,
        parameters: exploreValuesToolJsonSchema as unknown as Record<
          string,
          unknown
        >,
        strict: true as const,
      }),
    );
  }
  if (
    !v6 &&
    config.analysis !== true &&
    config.findCompanies !== unavailableSourcingFindCompanies
  ) {
    definitions.push(
      Object.freeze({
        description:
          'Turn a kind of company ("high-growth startups", "recently funded", "top fintechs") into an explicit list of real companies, up to 1-25 rows, using this dataset\'s closed company field catalog. Use it only for a kind of company, never a named one -- resolve a named company instead. Choose concrete thresholds and state the definition you used. Call it at most once per turn.',
        name: findCompaniesToolName,
        parameters: findCompaniesToolJsonSchema as unknown as Record<
          string,
          unknown
        >,
        strict: true as const,
      }),
    );
  }
  // S4 (PRO-304): offered only when both the preview port and the
  // company-facts ports are configured -- an estimate this dataset cannot
  // actually run is useless.
  if (
    !v6 &&
    config.preview !== unavailableSourcingPeoplePreview &&
    config.companyFacts !== null
  ) {
    definitions.push(
      Object.freeze({
        description:
          "Test a checklist strategy (pool, requirements, preferences and definitions together) against a real 100-person sample before you answer: the pool size, how many of the sample are a Match or a Near-miss, and each requirement's own pass count. Call it once, whenever anything checklist-shaped changed since the last time this Role's current version was estimated -- a second call on an unchanged checklist is refused. Never for a legacy (pre-checklist) spec; use preview_people for that instead.",
        name: estimateChecklistToolName,
        parameters: estimateChecklistToolJsonSchema as unknown as Record<
          string,
          unknown
        >,
        strict: true as const,
      }),
    );
  }

  // F12 (PRO-262): offered only when `resolve` is configured -- a web-found
  // name nothing can confirm is useless, and this keeps "no Crust key ->
  // byte-identical tool-free body" true when neither is configured.
  // A search-provider turn offers it with the company lookup instead, for the
  // same reason: a name nothing can confirm is useless.
  const hostedWebSearchOffered = v6
    ? companyLookupOffered
    : config.analysis !== true && config.resolve !== unavailableSourcingResolve;
  const hostedWebSearch: SourcingChatHostedWebSearchTool | null =
    hostedWebSearchOffered
      ? Object.freeze({
          remainingCalls: () =>
            Math.max(
              0,
              Math.min(
                sourcingChatToolMaximumWebSearchesPerTurn -
                  webSearchesUsedThisTurn,
                maximumCalls - toolCallCount,
              ),
            ),
        })
      : null;

  const toolSet: SourcingChatToolSet = Object.freeze({
    definitions: Object.freeze(definitions),
    executeRound: v6 ? executeRoundV6 : executeRound,
    hostedWebSearch,
    ...(v6 ? { maximumCalls } : {}),
    recordHostedRound,
  });

  return Object.freeze({
    costMicroUsd: () => costMicroUsd,
    creditsUsedMilli: () => creditsUsedMilli,
    groundedCompanies: () => new Map(groundedCompanies),
    groundedProviderCompanies: () => new Map(groundedProviderCompanies),
    isStale: () => stale,
    lastEstimate: () => lastEstimate,
    lastPreview: () => lastPreview,
    toolCallCount: () => toolCallCount,
    toolSet,
    webSources: () => Object.freeze([...webSources.values()]),
  });
}
