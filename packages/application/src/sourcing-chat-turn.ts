/**
 * A Role's sourcing chat turn: send a message, and run one attempt to answer
 * it with a canned or (later) real agent.
 *
 * Modelled directly on `campaign-copy-draft.ts`. The run function is the
 * whole sensitive operation, so its caller keeps it inside a single
 * `step.run` and its result carries identifiers and counts only -- never a
 * fragment of the message or the spec, because Inngest persists step outputs.
 *
 * The agent's returned spec is parsed against the same closed
 * `sourcingSearchSpecSchema` a human edit writes through; there is one
 * definition of a legal strategy and the agent is not a privileged writer, so
 * output the schema refuses is `sourcing_chat_output_invalid` and no version
 * is persisted.
 */

import {
  isSourcingChecklistSpec,
  sourcingChatQuestionsSchema,
  sourcingChatTurnEstimateSchema,
  sourcingChecklistSpecSchema,
  sourcingSearchLegacySpecSchema,
  sourcingSearchSpecSchema,
  type SourcingChatAnswer,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatTurnEstimate,
  type SourcingChatTurnPreview,
  type SourcingChatWebSource,
  type SourcingSearchSpec,
} from "@provena/contracts";

import {
  createSourcingChatToolExecutor,
  everySourcingSpecCompanyIdKnown,
  fillGroundedSourcingSpecCompanyNames,
  knownSourcingSpecCompanyIds,
  normalizeSourcingChecklistPredicateShape,
  ungroundedSourcingSpecCompanyIds,
  withGroundedSourcingSpecNames,
  type SourcingChatToolSet,
} from "./sourcing-chat-tools.ts";
import {
  unavailableSourcingExploreValues,
  type SourcingExploreValuesPort,
} from "./sourcing-explore-values-port.ts";
import {
  unavailableSourcingFindCompanies,
  type SourcingFindCompaniesPort,
} from "./sourcing-find-companies-port.ts";
import {
  unavailableSourcingPeoplePreview,
  type SourcingPeoplePreviewPort,
} from "./sourcing-people-preview-port.ts";
import {
  compileSourcingSearch,
  diffSourcingSearchSpecs,
  sourcingCompiledFiltersEqual,
  type CompiledSourcingSearch,
} from "./sourcing-search-compiler.ts";
import {
  unavailableSourcingResolve,
  type SourcingResolvePort,
} from "./sourcing-resolve-port.ts";
import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";
import type { SourcingRunScanCompanyFactsPorts } from "./sourcing-run-scan.ts";
import { renderSourcingStrategyText } from "./sourcing-workspace.ts";

/** The four tool ports a turn may exercise. Any or all may be the
 * unavailable sentinel; `runSourcingChatTurn` offers the agent no tool loop
 * at all only when every one is. */
export type SourcingChatTurnTools = Readonly<{
  /** S4 (PRO-304). Null exactly when company-facts ports are unconfigured --
   * `estimate_checklist` is offered only when this and `preview` are both
   * available, following `SourcingChatToolExecutor`'s own `| null`
   * convention for this bundle of ports. */
  companyFacts: SourcingRunScanCompanyFactsPorts | null;
  explore: SourcingExploreValuesPort;
  findCompanies: SourcingFindCompaniesPort;
  preview: SourcingPeoplePreviewPort;
  resolve: SourcingResolvePort;
}>;

export type SourcingChatTurnActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * Every code a turn row may carry, and the same set the column constraint and
 * the `fail_sourcing_chat_turn` guard hold. Adding one needs a migration
 * replacing the shipped function, so this list and the SQL move together or
 * not at all.
 */
export const sourcingChatTurnErrorCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "sourcing_chat_output_invalid",
  "sourcing_chat_base_stale",
  "workflow_retries_exhausted",
] as const;

export type SourcingChatTurnErrorCode =
  (typeof sourcingChatTurnErrorCodes)[number];

/**
 * The stale-base and retry-budget codes are written by `complete` and
 * `dead_letter` respectively, never by an attempt itself, so both are
 * excluded here.
 */
export type SourcingChatTurnFailureCode = Exclude<
  SourcingChatTurnErrorCode,
  "sourcing_chat_base_stale" | "workflow_retries_exhausted"
>;

/**
 * Every distinct check that can produce a terminal `sourcing_chat_output_invalid`
 * failure, one per adapter/application call site, so an operator can tell
 * which rule the model or the tool loop violated without ever seeing model
 * output. `envelope_json_invalid` and `envelope_schema_invalid` are the
 * OpenAI adapter's own envelope checks; `forced_final_returned_function_call`
 * is its tool-loop protocol check;
 * the `spec_*` reasons are `runSourcingChatTurn`'s own grounding, schema and
 * compile checks below.
 */
export const sourcingChatTurnFailureReasons = [
  "envelope_json_invalid",
  "envelope_schema_invalid",
  "forced_final_returned_function_call",
  "spec_schema_invalid",
  "spec_company_ungrounded",
  "spec_regrounded_invalid",
  "spec_compile_failed",
  // S4 (PRO-304): a non-empty `questions` bundle with a non-null `spec` is
  // refused terminally, never silently dropped; `questions_invalid` is the
  // bundle's own schema failure (bounds, unique ids, a `defaultOptionId`
  // naming no option).
  "questions_with_spec",
  "questions_invalid",
  // PRO-467: an analysis turn assesses the current strategy and changes
  // nothing, so a spec or a question bundle on it is refused terminally.
  "analysis_returned_spec",
  "analysis_returned_questions",
] as const;

export type SourcingChatTurnFailureReason =
  (typeof sourcingChatTurnFailureReasons)[number];

/** One zod issue or compiler error, reduced to its closed-vocabulary code and
 * schema field path -- never the value that failed to validate. */
export type SourcingChatTurnFailureIssue = Readonly<{
  code: string;
  path: string;
}>;

/**
 * Content-free, bounded evidence for one terminal failure -- the reason, plus
 * whichever of the closed-vocabulary/identifier fields that reason names.
 * Never the model's free text, the Member's message, Brain content, or a
 * tool result.
 */
export type SourcingChatTurnFailureDetail = Readonly<{
  /** The offending provider company ids (`spec_company_ungrounded`), bounded. */
  companyIds?: readonly number[];
  /** First ten zod issues (schema failures) or the compiler's own error
   * (`spec_compile_failed`). */
  issues?: readonly SourcingChatTurnFailureIssue[];
  reason: SourcingChatTurnFailureReason;
}>;

const maximumFailureDetailIssues = 10;
const maximumFailureDetailCompanyIds = 20;
const maximumFailureDetailLength = 2000;

/**
 * Reduces a zod `safeParse` failure's issues to their closed-vocabulary code
 * and schema field path, first ten only. Structural rather than importing
 * `zod` -- this package does not depend on it directly, and every zod issue
 * already has exactly this shape.
 */
export function zodIssuesToFailureIssues(
  issues: ReadonlyArray<
    Readonly<{ code: string; path: ReadonlyArray<PropertyKey> }>
  >,
): readonly SourcingChatTurnFailureIssue[] {
  return Object.freeze(
    issues.slice(0, maximumFailureDetailIssues).map((issue) =>
      Object.freeze({
        code: issue.code,
        path:
          issue.path.length === 0
            ? "(root)"
            : issue.path.map((segment) => String(segment)).join("."),
      }),
    ),
  );
}

/**
 * One problem the agent may be asked to fix in its single repair round: the
 * schema path and code, plus this repository's own validator message. Never
 * carries a model value the validator did not itself put in the message, and
 * is shown only to the model that produced the answer, never stored.
 */
export type SourcingChatRepairIssue = Readonly<{
  code: string;
  message: string;
  path: string;
}>;

/**
 * A pure check of a parsed final envelope's `spec` and `questions`: the same
 * schema, grounding, safe-narrowing and compile checks `runSourcingChatTurn`
 * applies after the agent returns, so the adapter can ask for one repair
 * before the application would reject the answer. Null means the envelope is
 * acceptable; the application's own post-validation stays authoritative.
 */
export type SourcingChatEnvelopeValidator = (
  envelope: Readonly<{ questions: unknown; spec: unknown }>,
) => readonly SourcingChatRepairIssue[] | null;

const maximumRepairIssueMessageLength = 300;

function zodIssuesToRepairIssues(
  issues: ReadonlyArray<
    Readonly<{
      code: string;
      message: string;
      path: ReadonlyArray<PropertyKey>;
    }>
  >,
): readonly SourcingChatRepairIssue[] {
  return Object.freeze(
    issues.slice(0, maximumFailureDetailIssues).map((issue) =>
      Object.freeze({
        code: issue.code,
        message: issue.message.slice(0, maximumRepairIssueMessageLength),
        path:
          issue.path.length === 0
            ? "(root)"
            : issue.path.map((segment) => String(segment)).join("."),
      }),
    ),
  );
}

/**
 * Renders a failure detail to the bounded plain text `app.ai_runs.error_detail`
 * stores -- never JSON, so an operator can read it directly with `psql`. Every
 * input list is already bounded by its producer; the final length cap is a
 * defensive backstop matching the database door's own check.
 */
export function describeSourcingChatTurnFailure(
  detail: SourcingChatTurnFailureDetail,
): string {
  const parts: string[] = [detail.reason];
  if (detail.issues !== undefined && detail.issues.length > 0) {
    parts.push(
      `issues=[${detail.issues
        .slice(0, maximumFailureDetailIssues)
        .map((issue) => `${issue.path}: ${issue.code}`)
        .join(", ")}]`,
    );
  }
  if (detail.companyIds !== undefined && detail.companyIds.length > 0) {
    parts.push(
      `companyIds=[${detail.companyIds
        .slice(0, maximumFailureDetailCompanyIds)
        .join(",")}]`,
    );
  }
  const text = parts.join(" ");
  return text.length > maximumFailureDetailLength
    ? text.slice(0, maximumFailureDetailLength)
    : text;
}

export const sourcingChatTurnStatuses = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead_lettered",
] as const;

export type SourcingChatTurnStatus = (typeof sourcingChatTurnStatuses)[number];

/**
 * PRO-467. A `message` turn answers what the Member typed and may append a
 * strategy version. An `analysis` turn assesses the thread's current version
 * and never appends one: it ends with no spec and no question bundle.
 */
export const sourcingChatTurnKinds = ["message", "analysis"] as const;

export type SourcingChatTurnKind = (typeof sourcingChatTurnKinds)[number];

export const sourcingChatTurnProgressLabels = [
  "queued",
  "drafting_filters",
  "looking_up",
  "exploring_values",
  "finding_companies",
  "estimating",
  "previewing_people",
] as const;

export type SourcingChatTurnProgressLabel =
  (typeof sourcingChatTurnProgressLabels)[number];

export type RequestSourcingChatTurnCommand = SourcingChatTurnActor &
  Readonly<{
    /** S4 (PRO-304). Present together with `questionTurnId` only when this
     * message answers that turn's own question bundle; the server resolves
     * each answer to its stored prompt/label and composes `member_message`
     * from them when `message` is blank, so the browser cannot spoof either. */
    answers?: readonly SourcingChatAnswer[] | null;
    correlationId: string;
    idempotencyKey: string;
    /** PRO-467. Defaults to `message`. An `analysis` carries a blank message
     * and no answers: the database stores a fixed server-authored sentence
     * in its place, so the browser supplies none of the turn's words. */
    kind?: SourcingChatTurnKind;
    /** What the Member typed, reloaded in the claim rather than carried in
     * the event. May be blank only when `questionTurnId`/`answers` are set,
     * or for an `analysis`. */
    message: string;
    /** S4 (PRO-304). The Role's own newest turn, whose question bundle
     * `answers` responds to -- refused as `question_turn_stale` unless it is
     * exactly that turn. Null (the default) for an ordinary message. */
    questionTurnId?: string | null;
    roleId: string;
    /** PRO-326. The chat thread this message is sent on: one open turn per
     * thread, so threads of one Role chat concurrently. */
    strategyId: string;
  }>;

export type RequestedSourcingChatTurn = Readonly<{
  aiRunId: string;
  companyId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  /** The thread the turn was requested on. */
  strategyId: string;
  turnId: string;
  wasReplayed: boolean;
}>;

export type RequestSourcingChatTurnPortResult =
  | (RequestedSourcingChatTurn & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "answers_invalid"
        | "idempotency_conflict"
        | "invalid_request"
        | "prompt_unavailable"
        | "question_turn_stale"
        | "role_brain_not_approved"
        | "role_locked"
        | "role_not_found"
        | "strategy_empty"
        | "thread_archived"
        | "thread_not_found"
        | "thread_required"
        | "turn_in_flight";
    }>;

/** One line of Brain source material the claim reloaded, already labelled. */
export type SourcingChatTurnSourceLine = Readonly<{
  kind: "company_brain" | "role_brain";
  ordinal: number;
  section: string;
  text: string;
}>;

/** One earlier succeeded turn on the same Role, oldest first. */
export type SourcingChatRecentTurn = Readonly<{
  agentReply: string;
  /** S4 (PRO-304). This turn's own answers to an earlier bundle, or null. */
  answers: readonly SourcingChatResolvedAnswer[] | null;
  /** PRO-467. An `analysis` turn's member message is a fixed sentence, not
   * the Member's words. */
  kind: SourcingChatTurnKind;
  memberMessage: string;
  /** S4 (PRO-304). The bundle this turn itself asked, or null. */
  questions: readonly SourcingChatQuestion[] | null;
}>;

export type SourcingChatTurnClaim = Readonly<{
  aiRunId: string;
  /** S4 (PRO-304). This turn's own answers to an earlier bundle (set at
   * request time), or null for an ordinary message. */
  answers: readonly SourcingChatResolvedAnswer[] | null;
  /** Null for the Role's first turn, when no strategy root exists yet. */
  baseSpec: unknown;
  /** PRO-467. The newest stored estimate of exactly this base version, found
   * by the same predicate as `baseVersionEstimated`, or null. Raw jsonb: it is
   * parsed against `sourcingChatTurnEstimateSchema` before the model sees it. */
  baseEstimate: unknown;
  baseVersionId: string | null;
  /** S4 (PRO-304). Whether the exact base version this turn now stands on
   * has already been estimated by an earlier turn -- gates the
   * `estimate_checklist` tool's "unchanged base" refusal. */
  baseVersionEstimated: boolean;
  claimToken: string;
  companyId: string;
  companyName: string;
  jobId: string;
  /** PRO-467. Whether this turn answers a message or only analyzes the
   * current strategy. */
  kind: SourcingChatTurnKind;
  memberMessage: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  promptVersionId: string;
  /** Up to ten succeeded turns before this one, oldest first. */
  recentTurns: readonly SourcingChatRecentTurn[];
  /** The active prompt row's stored reasoning effort (S1, PRO-300); null for
   * an older prompt row that predates the column. */
  reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
  roleId: string;
  roleTitle: string;
  schemaVersion: number;
  sources: readonly SourcingChatTurnSourceLine[];
  strategyId: string | null;
  turnId: string;
}>;

export type ClaimSourcingChatTurnPortResult =
  | Readonly<{ outcome: "already_completed" | "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: SourcingChatTurnClaim; outcome: "claimed" }>;

export type CompleteSourcingChatTurnCommand = Readonly<{
  agentReply: string;
  aiRunId: string;
  /** At most eight, as the agent stated them and the column bounds them. */
  assumptions: readonly string[];
  claimToken: string;
  costMinor: number;
  /** Null exactly when `spec` is null: a clarifying question changes nothing. */
  criteriaDisplayText: string | null;
  filtersDisplayText: string | null;
  inputTokenCount: number;
  jobId: string;
  output: unknown;
  outputTokenCount: number;
  /** F9 (PRO-259). Non-null only when the last successful `preview_people`
   * call's compiled filters still equal the final saved spec's own -- see
   * `sourcingCompiledFiltersEqual` -- and never together with a null `spec`. */
  preview: SourcingChatTurnPreview | null;
  /** S4 (PRO-304). Non-null only when the last successful `estimate_checklist`
   * call's compiled filters still equal the final saved spec's own, mirroring
   * `preview`'s own rule -- and never together with a null `spec`, except on
   * an `analysis` turn (PRO-467), where it is the estimate of the unchanged
   * base spec the turn assessed. */
  estimate: SourcingChatTurnEstimate | null;
  /** S4 (PRO-304). A bundle of up to three questions this turn's agent asked
   * instead of guessing, or null -- requires a null `spec`, never together
   * with `estimate`. */
  questions: readonly SourcingChatQuestion[] | null;
  /** Null for a first-turn clarifying question that changes nothing. */
  spec: SourcingSearchSpec | null;
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted, normalized and capped at ten -- empty when no search ran.
   * Unlike `preview`, this is written on a null-spec (clarifying-question)
   * turn too: a consulted source is independent evidence about what the
   * agent looked at, not a claim about a saved spec. */
  webSources: readonly SourcingChatWebSource[];
}>;

export type CompleteSourcingChatTurnPortResult = Readonly<{
  outcome:
    | "completed"
    | "not_found"
    | "recoverable"
    | "replayed"
    | "stale"
    | "unchanged";
  resultVersionId?: string | null;
  strategyId?: string | null;
  turnId?: string;
  versionNumber?: number | null;
}>;

/** F8. Worker-only: fences the exact claim token and a live lease before
 * admitting one resolve-tool call through the shared account-wide Crust
 * pacing gate. `not_found` covers both a missing job and a claim token that
 * no longer matches. */
export type AdmitSourcingChatLookupCommand = Readonly<{
  claimToken: string;
  /** F9 (PRO-259) adds `search`, admitted for the `preview_people` tool
   * through the same shared account-wide Crust pacing gate. */
  endpoint: "autocomplete" | "identify" | "search";
  jobId: string;
}>;

export type AdmitSourcingChatLookupPortResult = Readonly<{
  outcome: "admitted" | "not_found" | "stale" | "waiting";
}>;

/** F8. Worker-only: records the tool loop's current progress -- `looking_up`
 * plus a bounded, sanitized detail string, `previewing_people` (F9),
 * `exploring_values` (F10, no detail) or `drafting_filters` with none -- and
 * monotonically advances the turn's `tool_call_count` and
 * `credits_used_milli`. */
export type RecordSourcingChatTurnProgressCommand = Readonly<{
  claimToken: string;
  /** F9 (PRO-259). The running total this attempt has spent so far;
   * written monotonically (`greatest`) so a failed turn still keeps its
   * spent credits recorded. */
  creditsUsedMilli: number;
  jobId: string;
  progressDetail: string | null;
  progressLabel: Extract<
    SourcingChatTurnProgressLabel,
    | "drafting_filters"
    | "estimating"
    | "exploring_values"
    | "finding_companies"
    | "looking_up"
    | "previewing_people"
  >;
  toolCallCount: number;
}>;

export type RecordSourcingChatTurnProgressPortResult = Readonly<{
  outcome: "not_found" | "recorded" | "stale";
}>;

export interface SourcingChatTurnPort {
  readonly admitSourcingChatLookup: (
    command: AdmitSourcingChatLookupCommand,
  ) => Promise<AdmitSourcingChatLookupPortResult>;
  readonly claimSourcingChatTurn: (
    jobId: string,
  ) => Promise<ClaimSourcingChatTurnPortResult>;
  readonly completeSourcingChatTurn: (
    command: CompleteSourcingChatTurnCommand,
  ) => Promise<CompleteSourcingChatTurnPortResult>;
  readonly deadLetterSourcingChatTurn: (
    jobId: string,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly failSourcingChatTurn: (
    command: Readonly<{
      aiRunId: string;
      claimToken: string;
      errorCode: SourcingChatTurnFailureCode;
      /** Bounded, content-free evidence naming the exact check that failed;
       * null for a failure with no reason of its own (a thrown adapter error,
       * or a provider failure the `errorCode` alone already names). */
      errorDetail: SourcingChatTurnFailureDetail | null;
      jobId: string;
      /** The model's rejected structured envelope (reply/assumptions/spec)
       * when one was parsed before this failure, else null. Never a tool
       * result or raw provider response. */
      output: unknown;
      retryable: boolean;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "failed" | "not_found" | "recoverable" | "replayed" | "stale";
    }>
  >;
  readonly recordSourcingChatTurnProgress: (
    command: RecordSourcingChatTurnProgressCommand,
  ) => Promise<RecordSourcingChatTurnProgressPortResult>;
  readonly requestSourcingChatTurn: (
    command: RequestSourcingChatTurnCommand,
  ) => Promise<RequestSourcingChatTurnPortResult>;
}

/** One stored turn, as the Sourcing tab's chat transcript needs it. */
export type SourcingChatTurnSnapshot = Readonly<{
  agentReply: string | null;
  /** At most eight; empty on a turn the agent never answered. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  errorCode: string | null;
  id: string;
  /** PRO-467. An `analysis` turn never has a result version or a question
   * bundle; its member message is a fixed sentence the UI never shows. */
  kind: SourcingChatTurnKind;
  memberMessage: string;
  progressLabel: string;
  /** The looking_up label's bounded, sanitized query-name detail; null except
   * while `progressLabel` is `looking_up`. */
  progressDetail: string | null;
  /** F9 (PRO-259). Non-null only when the last successful `preview_people`
   * call's compiled filters still equalled the final saved spec's own. */
  preview: SourcingChatTurnPreview | null;
  /** S4 (PRO-304). This turn's own answers to an earlier bundle, or null. */
  answers: readonly SourcingChatResolvedAnswer[] | null;
  /** S4 (PRO-304). Non-null only when the last successful `estimate_checklist`
   * call's compiled filters still equalled the final saved spec's own. */
  estimate: SourcingChatTurnEstimate | null;
  /** S4 (PRO-304). The bundle this turn itself asked, or null. */
  questions: readonly SourcingChatQuestion[] | null;
  resultVersionId: string | null;
  status: SourcingChatTurnStatus;
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSource[];
}>;

export type RequestSourcingChatTurnResult =
  | Readonly<{ ok: true; turn: RequestedSourcingChatTurn }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_chat_turn_answers_invalid"
          | "sourcing_chat_turn_conflict"
          | "sourcing_chat_turn_forbidden"
          | "sourcing_chat_turn_question_stale"
          | "sourcing_chat_turn_role_not_found"
          | "sourcing_chat_turn_strategy_empty"
          | "sourcing_chat_turn_thread_archived"
          | "sourcing_chat_turn_thread_not_found"
          | "sourcing_chat_turn_unavailable"
          | "role_brain_not_approved"
          | "role_locked";
        kind: "conflict" | "forbidden" | "not_found" | "unavailable";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumMessageLength = 4000;

const requestErrors = {
  actor_forbidden: {
    code: "sourcing_chat_turn_forbidden",
    kind: "forbidden",
  },
  answers_invalid: {
    code: "sourcing_chat_turn_answers_invalid",
    kind: "conflict",
  },
  idempotency_conflict: {
    code: "sourcing_chat_turn_conflict",
    kind: "conflict",
  },
  invalid_request: { code: "sourcing_chat_turn_conflict", kind: "conflict" },
  prompt_unavailable: {
    code: "sourcing_chat_turn_unavailable",
    kind: "unavailable",
  },
  question_turn_stale: {
    code: "sourcing_chat_turn_question_stale",
    kind: "conflict",
  },
  role_brain_not_approved: {
    code: "role_brain_not_approved",
    kind: "forbidden",
  },
  role_locked: { code: "role_locked", kind: "conflict" },
  role_not_found: {
    code: "sourcing_chat_turn_role_not_found",
    kind: "not_found",
  },
  strategy_empty: {
    code: "sourcing_chat_turn_strategy_empty",
    kind: "conflict",
  },
  thread_archived: {
    code: "sourcing_chat_turn_thread_archived",
    kind: "conflict",
  },
  thread_not_found: {
    code: "sourcing_chat_turn_thread_not_found",
    kind: "not_found",
  },
  // A caller that names no thread is a caller that does not know one exists.
  thread_required: {
    code: "sourcing_chat_turn_thread_not_found",
    kind: "not_found",
  },
  turn_in_flight: {
    code: "sourcing_chat_turn_conflict",
    kind: "conflict",
  },
} as const;

function validRequest(command: RequestSourcingChatTurnCommand): boolean {
  const identifiers = [
    command.actorAuthUserId,
    command.actorMemberId,
    command.correlationId,
    command.idempotencyKey,
    command.roleId,
    command.strategyId,
  ];
  const questionTurnId = command.questionTurnId ?? null;
  const answers = command.answers ?? null;
  if (
    (questionTurnId === null) !== (answers === null) ||
    (questionTurnId !== null && !uuidPattern.test(questionTurnId)) ||
    (answers !== null && (answers.length < 1 || answers.length > 3))
  ) {
    return false;
  }
  if ((command.kind ?? "message") === "analysis") {
    return (
      questionTurnId === null &&
      answers === null &&
      command.message.trim().length === 0 &&
      identifiers.every((value) => uuidPattern.test(value))
    );
  }
  const messageRequired = questionTurnId === null;
  return (
    identifiers.every((value) => uuidPattern.test(value)) &&
    command.message.length <= maximumMessageLength &&
    (!messageRequired || command.message.trim().length > 0)
  );
}

/** PRO-253. Send a message; the command writes durable intent and no more. */
export async function requestSourcingChatTurn(
  port: SourcingChatTurnPort,
  command: RequestSourcingChatTurnCommand,
): Promise<RequestSourcingChatTurnResult> {
  if (!validRequest(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_chat_turn_conflict" as const,
        kind: "conflict" as const,
      }),
      ok: false,
    });
  }

  const result = await port.requestSourcingChatTurn(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      turn: Object.freeze({
        aiRunId: result.aiRunId,
        companyId: result.companyId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        strategyId: result.strategyId,
        turnId: result.turnId,
        wasReplayed: result.wasReplayed,
      }),
    });
  }

  return Object.freeze({
    error: Object.freeze(requestErrors[result.outcome]),
    ok: false,
  });
}

export type SourcingChatAgentOutcome =
  | Readonly<{
      /** At most eight, as the agent stated them. */
      assumptions: readonly string[];
      costMinor: number;
      inputTokenCount: number;
      outcome: "drafted";
      outputTokenCount: number;
      /** S4 (PRO-304). The model's raw `questions` value, validated by
       * `runSourcingChatTurn` against `sourcingChatQuestionsSchema` once
       * `spec` is confirmed null -- never trusted at this layer. */
      questions: unknown;
      reply: string;
      /** True when the adapter spent its one bounded repair round on this
       * answer, whether or not the repair fixed it. Absent means false. */
      repairRoundUsed?: boolean;
      /** Null for a first-turn clarifying question that changes nothing. */
      spec: unknown;
    }>
  | Readonly<{
      errorCode: SourcingChatTurnFailureCode;
      /** Set only for the adapter's own `sourcing_chat_output_invalid`
       * protocol checks; every other failure code carries no detail of its
       * own beyond `errorCode`. */
      failureDetail?: SourcingChatTurnFailureDetail;
      outcome: "failed";
      repairRoundUsed?: boolean;
      retryable: boolean;
    }>;

/**
 * What the agent adapter is asked for. Every value is already loaded, so a
 * fake needs no HTTP layer and F4's real one reads nothing itself.
 */
export type SourcingChatAgentRequest = Readonly<{
  /** S4 (PRO-304). This turn's own answers to an earlier bundle, or null for
   * an ordinary message. */
  answers: readonly SourcingChatResolvedAnswer[] | null;
  /** PRO-467. The stored estimate of the base spec when one exists and
   * parses, else null. Offered to the model on an analysis turn only. */
  baseEstimate: SourcingChatTurnEstimate | null;
  baseSpec: unknown;
  companyName: string;
  memberMessage: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  recentTurns: readonly SourcingChatRecentTurn[];
  /** The active prompt row's stored reasoning effort (S1, PRO-300); null for
   * an older prompt row that predates the column. */
  reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
  roleTitle: string;
  schemaVersion: number;
  sources: readonly SourcingChatTurnSourceLine[];
  /** Null exactly when the resolve port is unavailable -- the tool-free path,
   * byte-identical to F4's request body. */
  tools: SourcingChatToolSet | null;
  /** PRO-467. A trusted, server-set fact about the turn, never taken from a
   * message. */
  turnKind: SourcingChatTurnKind;
  /** S7 (PRO-306). Lets a tool-loop adapter ask the model for one bounded
   * repair of an answer `runSourcingChatTurn` would reject. Absent or null
   * means no repair is ever attempted. */
  validateEnvelope?: SourcingChatEnvelopeValidator | null;
}>;

export interface SourcingChatAgentPort {
  readonly respond: (
    request: SourcingChatAgentRequest,
  ) => Promise<SourcingChatAgentOutcome>;
}

export type RunSourcingChatTurnResult = Readonly<{
  /** Set only when `outcome` is `failed` -- the closed error code the caller's
   * own telemetry may log; never a message or spec fragment. */
  errorCode: SourcingChatTurnFailureCode | null;
  /** Set only for a `sourcing_chat_output_invalid` failure that named a
   * reason; the closed vocabulary a log line may safely carry. */
  failureReason: SourcingChatTurnFailureReason | null;
  jobId: string;
  outcome:
    | "already_completed"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale"
    | "unchanged";
  /** S7 (PRO-306). Whether the adapter spent its one repair round on this
   * turn's final answer; a flag, never the issues or the answer. */
  repairRoundUsed: boolean;
  resultVersionId: string | null;
  retryAt: string | null;
  strategyId: string | null;
  /** Safe to cross the step: a count, never a query name or a result. */
  toolCallCount: number;
  turnId: string | null;
  versionNumber: number | null;
}>;

function safeRunResult(
  jobId: string,
  outcome: RunSourcingChatTurnResult["outcome"],
  details: Readonly<{
    errorCode?: SourcingChatTurnFailureCode | null;
    failureReason?: SourcingChatTurnFailureReason | null;
    repairRoundUsed?: boolean;
    resultVersionId?: string | null;
    retryAt?: string;
    strategyId?: string | null;
    toolCallCount?: number;
    turnId?: string;
    versionNumber?: number | null;
  }> = {},
): RunSourcingChatTurnResult {
  return Object.freeze({
    errorCode: details.errorCode ?? null,
    failureReason: details.failureReason ?? null,
    jobId,
    outcome,
    repairRoundUsed: details.repairRoundUsed ?? false,
    resultVersionId: details.resultVersionId ?? null,
    retryAt: details.retryAt ?? null,
    strategyId: details.strategyId ?? null,
    toolCallCount: details.toolCallCount ?? 0,
    turnId: details.turnId ?? null,
    versionNumber: details.versionNumber ?? null,
  });
}

function completedRunResult(
  completed: CompleteSourcingChatTurnPortResult,
  jobId: string,
  turnId: string,
  toolCallCount: number,
  repairRoundUsed: boolean,
): RunSourcingChatTurnResult {
  if (
    completed.outcome === "completed" ||
    completed.outcome === "replayed" ||
    completed.outcome === "unchanged"
  ) {
    return safeRunResult(
      jobId,
      completed.outcome === "replayed" ? "completed" : completed.outcome,
      {
        repairRoundUsed,
        resultVersionId: completed.resultVersionId ?? null,
        strategyId: completed.strategyId ?? null,
        toolCallCount,
        turnId,
        versionNumber: completed.versionNumber ?? null,
      },
    );
  }

  if (completed.outcome === "stale") {
    return safeRunResult(jobId, "stale", {
      repairRoundUsed,
      strategyId: completed.strategyId ?? null,
      toolCallCount,
      turnId,
    });
  }

  return safeRunResult(
    jobId,
    completed.outcome === "recoverable" || completed.outcome === "not_found"
      ? "retryable_failure"
      : completed.outcome,
    { repairRoundUsed, toolCallCount, turnId },
  );
}

/**
 * The base spec if it parses, or null. The claim's `baseSpec` is either a
 * previously stored, previously validated spec or null for a first turn, so
 * a parse failure is treated exactly like "no base" rather than thrown.
 */
function parsedBaseSpec(baseSpec: unknown): SourcingSearchSpec | null {
  const parsed = sourcingSearchSpecSchema.safeParse(baseSpec);
  return parsed.success ? parsed.data : null;
}

type SpecParseResult =
  | Readonly<{ data: SourcingSearchSpec; ok: true }>
  | Readonly<{
      issues: ReadonlyArray<
        Readonly<{
          code: string;
          message: string;
          path: ReadonlyArray<PropertyKey>;
        }>
      >;
      ok: false;
    }>;

/**
 * Parses a spec against the public union, but reports a failure from the
 * branch the value actually claims to be. A union failure only says
 * `invalid_union` at the root and hides which rule broke, which is exactly
 * what a checklist spec's many `superRefine` rules need named: a spec whose
 * `kind` is `"checklist"` is judged by the checklist schema alone, anything
 * else by the legacy one.
 */
function parseSourcingSpecWithBranchIssues(value: unknown): SpecParseResult {
  const parsed = sourcingSearchSpecSchema.safeParse(value);
  if (parsed.success) return Object.freeze({ data: parsed.data, ok: true });
  const claimsChecklist =
    typeof value === "object" &&
    value !== null &&
    (value as Readonly<{ kind?: unknown }>).kind === "checklist";
  const branch = (
    claimsChecklist
      ? sourcingChecklistSpecSchema
      : sourcingSearchLegacySpecSchema
  ).safeParse(value);
  return Object.freeze({
    issues: branch.success ? parsed.error.issues : branch.error.issues,
    ok: false,
  });
}

const compileErrorRepairMessages = Object.freeze({
  empty_filters:
    "The search pool has no condition that narrows it; a checklist search pool needs at least one recall-safe condition such as a title family or a location. Ask one clarifying question instead of returning an empty pool.",
  invalid_as_of_date: "The as-of date was not a valid calendar date.",
  invalid_spec: "The spec could not be compiled into a provider search.",
});

type AgentSpecCheck =
  | Readonly<{
      compiled: CompiledSourcingSearch;
      groundedSpec: SourcingSearchSpec;
      ok: true;
    }>
  | Readonly<{
      detail: SourcingChatTurnFailureDetail;
      ok: false;
      repairIssues: readonly SourcingChatRepairIssue[];
    }>;

/**
 * Every check a non-null agent spec must pass before it is persisted, in the
 * order the turn applies them: schema (with the branch's own issues), tool
 * grounding, the re-grounded schema, derived safe narrowing, and compilation.
 * Pure, so the adapter's repair round and the turn's final validation can not
 * drift apart.
 */
function checkAgentSpec(
  rawSpec: unknown,
  context: Readonly<{
    baseSpec: SourcingSearchSpec | null;
    clock: Readonly<{ now: () => Date }>;
    grounded: ReadonlyMap<number, string>;
  }>,
): AgentSpecCheck {
  const { baseSpec, clock, grounded } = context;
  // The model-facing structured-output schema (strict mode) makes every
  // field nullable, so a grounded `companyIds` entry with `values: null` is
  // a legal model answer even though the schema below requires a parallel
  // `values` array. Fill it from this turn's own resolved names (or an id
  // carried over from the base spec) before this first parse, rather than
  // rejecting a spec the grounding checks below would happily accept anyway.
  const parsed = parseSourcingSpecWithBranchIssues(
    fillGroundedSourcingSpecCompanyNames(
      normalizeSourcingChecklistPredicateShape(rawSpec),
      grounded,
      baseSpec,
    ),
  );
  if (!parsed.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: zodIssuesToFailureIssues(parsed.issues),
        reason: "spec_schema_invalid" as const,
      }),
      ok: false,
      repairIssues: zodIssuesToRepairIssues(parsed.issues),
    });
  }

  const known = new Set([
    ...knownSourcingSpecCompanyIds(baseSpec),
    ...grounded.keys(),
  ]);
  if (!everySourcingSpecCompanyIdKnown(parsed.data, known)) {
    const companyIds = ungroundedSourcingSpecCompanyIds(parsed.data, known);
    return Object.freeze({
      detail: Object.freeze({
        companyIds,
        reason: "spec_company_ungrounded" as const,
      }),
      ok: false,
      repairIssues: Object.freeze([
        Object.freeze({
          code: "company_ungrounded",
          message: `Company ids ${companyIds.slice(0, maximumFailureDetailCompanyIds).join(", ")} were not returned by a lookup in this turn and are not in the current spec. Remove them and describe the company in a judgement criterion, or ask one question.`,
          path: "companyIds",
        }),
      ]),
    });
  }

  // Two distinct ids can share one canonical name (the provider answers
  // several companies called "Ramp" at full confidence), so the rewritten
  // spec is re-validated rather than trusted to still hold the uniqueness
  // rules the model's own text satisfied.
  const regrounded = parseSourcingSpecWithBranchIssues(
    withGroundedSourcingSpecNames(parsed.data, grounded),
  );
  if (!regrounded.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: zodIssuesToFailureIssues(regrounded.issues),
        reason: "spec_regrounded_invalid" as const,
      }),
      ok: false,
      repairIssues: zodIssuesToRepairIssues(regrounded.issues),
    });
  }
  // S4 (PRO-304), T5 (PRO-312): the model never authors safe narrowing
  // itself -- its own structured-output schema has no `derived` property at
  // all -- so this recomputes the checklist's derived pool filters
  // (`current_role_tenure_months` from the tenure requirements,
  // `years_of_experience` from an `estimated_age` ceiling) fresh from the
  // requirements the grounded spec now carries, before the spec is ever
  // compiled or persisted. A legacy spec has no requirements to derive from
  // and passes through unchanged.
  const groundedSpec = isSourcingChecklistSpec(regrounded.data)
    ? deriveSafeNarrowing(regrounded.data)
    : regrounded.data;

  // A version that cannot run is never persisted: any compile error,
  // including an all-excluded or otherwise empty filter set, is the same
  // terminal output-invalid code a schema violation would be.
  const compiled = compileSourcingSearch(groundedSpec, {
    asOfDateUtc: clock.now().toISOString().slice(0, 10),
  });
  if (!compiled.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: Object.freeze([
          Object.freeze({
            code: compiled.error.code,
            path: compiled.error.path,
          }),
        ]),
        reason: "spec_compile_failed" as const,
      }),
      ok: false,
      repairIssues: Object.freeze([
        Object.freeze({
          code: compiled.error.code,
          message: compileErrorRepairMessages[compiled.error.code],
          path: compiled.error.path,
        }),
      ]),
    });
  }
  return Object.freeze({
    compiled: compiled.value,
    groundedSpec,
    ok: true,
  });
}

type QuestionsCheck =
  | Readonly<{
      ok: true;
      questions: readonly SourcingChatQuestion[] | null;
    }>
  | Readonly<{
      detail: SourcingChatTurnFailureDetail;
      ok: false;
      repairIssues: readonly SourcingChatRepairIssue[];
    }>;

/** S4 (PRO-304): a question bundle is only valid on a null-spec turn, and
 * must satisfy `sourcingChatQuestionsSchema`. */
function checkAgentQuestions(
  spec: unknown,
  questions: unknown,
): QuestionsCheck {
  if (questions === null || questions === undefined) {
    return Object.freeze({ ok: true, questions: null });
  }
  if (spec !== null) {
    return Object.freeze({
      detail: Object.freeze({ reason: "questions_with_spec" as const }),
      ok: false,
      repairIssues: Object.freeze([
        Object.freeze({
          code: "questions_with_spec",
          message:
            "Return either a spec or a question bundle, never both: set questions to null, or set spec to null.",
          path: "questions",
        }),
      ]),
    });
  }
  const parsed = sourcingChatQuestionsSchema.safeParse(questions);
  if (!parsed.success) {
    return Object.freeze({
      detail: Object.freeze({
        issues: zodIssuesToFailureIssues(parsed.error.issues),
        reason: "questions_invalid" as const,
      }),
      ok: false,
      repairIssues: zodIssuesToRepairIssues(parsed.error.issues),
    });
  }
  return Object.freeze({ ok: true, questions: parsed.data });
}

/**
 * PRO-467. An analysis changes nothing, so its envelope must carry neither a
 * spec nor a question bundle. Pure, so the adapter's repair round and the
 * turn's own terminal check apply the same rule.
 */
function analysisEnvelopeIssues(
  envelope: Readonly<{ questions: unknown; spec: unknown }>,
): readonly SourcingChatRepairIssue[] | null {
  const issues: SourcingChatRepairIssue[] = [];
  if (envelope.spec !== null && envelope.spec !== undefined) {
    issues.push(
      Object.freeze({
        code: "analysis_returned_spec",
        message:
          "An analysis turn changes nothing: set spec to null and put the assessment in reply.",
        path: "spec",
      }),
    );
  }
  if (envelope.questions !== null && envelope.questions !== undefined) {
    issues.push(
      Object.freeze({
        code: "analysis_returned_questions",
        message:
          "An analysis turn asks nothing: set questions to null and put the assessment in reply.",
        path: "questions",
      }),
    );
  }
  return issues.length === 0 ? null : Object.freeze(issues);
}

/**
 * Run one attempt to answer a chat turn.
 *
 * Every exit records its reason on the turn row before returning, so a
 * Member is shown a named state rather than a thinking bubble that never
 * stops. A retryable failure returns `retryable_failure`; the caller throws
 * so Inngest can run another fenced attempt before its failure handler acts.
 */
export async function runSourcingChatTurn(
  port: SourcingChatTurnPort,
  agent: SourcingChatAgentPort,
  tools: SourcingChatTurnTools,
  jobId: string,
  clock: Readonly<{ now: () => Date }>,
): Promise<RunSourcingChatTurnResult> {
  if (!uuidPattern.test(jobId)) return safeRunResult(jobId, "not_found");
  const claimed = await port.claimSourcingChatTurn(jobId);
  if (claimed.outcome !== "claimed") {
    return safeRunResult(
      jobId,
      claimed.outcome === "busy" ? "retryable_failure" : claimed.outcome,
      claimed.outcome === "busy" ? { retryAt: claimed.retryAt } : {},
    );
  }

  const { claim } = claimed;
  const basePreviousSpec = parsedBaseSpec(claim.baseSpec);
  const isAnalysis = claim.kind === "analysis";
  const parsedBaseEstimate = sourcingChatTurnEstimateSchema.safeParse(
    claim.baseEstimate,
  );
  const baseEstimate = parsedBaseEstimate.success
    ? parsedBaseEstimate.data
    : null;

  // Null exactly when every tool port is unavailable (owner decision 4): the
  // tool-free path, byte-identical to F4's request body and behaviour.
  const executor =
    tools.resolve === unavailableSourcingResolve &&
    tools.preview === unavailableSourcingPeoplePreview &&
    tools.explore === unavailableSourcingExploreValues &&
    tools.findCompanies === unavailableSourcingFindCompanies
      ? null
      : createSourcingChatToolExecutor({
          analysis: isAnalysis,
          baseSpec: basePreviousSpec,
          baseVersionEstimated: claim.baseVersionEstimated,
          claim: { claimToken: claim.claimToken, jobId: claim.jobId },
          clock,
          companyFacts: tools.companyFacts,
          explore: tools.explore,
          findCompanies: tools.findCompanies,
          port,
          preview: tools.preview,
          resolve: tools.resolve,
        });
  const toolCallCount = (): number => executor?.toolCallCount() ?? 0;

  let repairRoundUsed = false;
  const terminalFailure = async (
    errorCode: SourcingChatTurnFailureCode,
    errorDetail: SourcingChatTurnFailureDetail,
    output: unknown,
  ): Promise<RunSourcingChatTurnResult> => {
    const settled = await port.failSourcingChatTurn({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode,
      errorDetail,
      jobId,
      output,
      retryable: false,
    });
    return safeRunResult(
      jobId,
      settled.outcome === "recoverable" || settled.outcome === "not_found"
        ? "retryable_failure"
        : "failed",
      {
        errorCode,
        failureReason: errorDetail.reason,
        repairRoundUsed,
        toolCallCount: toolCallCount(),
        turnId: claim.turnId,
      },
    );
  };

  let answered: SourcingChatAgentOutcome;
  try {
    answered = await agent.respond({
      answers: claim.answers,
      baseEstimate,
      baseSpec: claim.baseSpec,
      companyName: claim.companyName,
      memberMessage: claim.memberMessage,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      recentTurns: claim.recentTurns,
      reasoningEffort: claim.reasoningEffort,
      roleTitle: claim.roleTitle,
      schemaVersion: claim.schemaVersion,
      sources: claim.sources,
      tools: executor?.toolSet ?? null,
      turnKind: claim.kind,
      validateEnvelope: (envelope) => {
        if (isAnalysis) return analysisEnvelopeIssues(envelope);
        const checkedQuestions = checkAgentQuestions(
          envelope.spec,
          envelope.questions,
        );
        if (!checkedQuestions.ok) return checkedQuestions.repairIssues;
        if (envelope.spec === null) return null;
        const checkedSpec = checkAgentSpec(envelope.spec, {
          baseSpec: basePreviousSpec,
          clock,
          grounded: executor?.groundedCompanies() ?? new Map<number, string>(),
        });
        return checkedSpec.ok ? null : checkedSpec.repairIssues;
      },
    });
  } catch {
    // The adapter is never trusted not to throw, and a thrown error is the
    // one failure whose cause is unknown, so it is retryable.
    answered = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  // A stale progress write or gate admission mid-loop means another attempt
  // has already taken over this job: our claim token is no longer authority,
  // so nothing further is written under it -- exactly the same `stale`
  // outcome an already-stale claim produces.
  if (executor?.isStale() === true) {
    return safeRunResult(jobId, "stale", {
      strategyId: claim.strategyId,
      toolCallCount: toolCallCount(),
      turnId: claim.turnId,
    });
  }

  if (answered.outcome === "failed") {
    const settled = await port.failSourcingChatTurn({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: answered.errorCode,
      errorDetail: answered.failureDetail ?? null,
      jobId,
      output: null,
      retryable: answered.retryable,
    });
    const settlementNeedsRecovery =
      settled.outcome === "recoverable" || settled.outcome === "not_found";
    return safeRunResult(
      jobId,
      settlementNeedsRecovery ||
        (settled.outcome === "failed" && answered.retryable)
        ? "retryable_failure"
        : "failed",
      {
        errorCode: answered.errorCode,
        failureReason: answered.failureDetail?.reason ?? null,
        repairRoundUsed: answered.repairRoundUsed ?? false,
        toolCallCount: toolCallCount(),
        turnId: claim.turnId,
      },
    );
  }

  // S4 (PRO-304): a question bundle is only ever valid on a null-spec turn --
  // checked before either completion branch below, since a non-null spec
  // carrying non-empty questions is refused regardless of which branch would
  // otherwise run.
  const rawEnvelopeOutput = Object.freeze({
    assumptions: answered.assumptions,
    questions: answered.questions,
    reply: answered.reply,
    spec: answered.spec,
  });
  repairRoundUsed = answered.repairRoundUsed ?? false;

  // PRO-467: an analysis assesses the current strategy and changes nothing.
  // A spec or a question bundle on it is refused terminally, never silently
  // dropped, and no version is written. The only thing it may persist beyond
  // its reply is the estimate of the unchanged base: the tool executor
  // dispatches an estimate on an analysis turn only for that exact spec.
  if (isAnalysis) {
    const spec = answered.spec;
    if (spec !== null && spec !== undefined) {
      return terminalFailure(
        "sourcing_chat_output_invalid",
        Object.freeze({ reason: "analysis_returned_spec" as const }),
        rawEnvelopeOutput,
      );
    }
    if (answered.questions !== null && answered.questions !== undefined) {
      return terminalFailure(
        "sourcing_chat_output_invalid",
        Object.freeze({ reason: "analysis_returned_questions" as const }),
        rawEnvelopeOutput,
      );
    }
    const completedAnalysis = await port.completeSourcingChatTurn({
      agentReply: answered.reply,
      aiRunId: claim.aiRunId,
      assumptions: answered.assumptions,
      claimToken: claim.claimToken,
      costMinor: answered.costMinor,
      criteriaDisplayText: null,
      estimate: executor?.lastEstimate()?.estimate ?? null,
      filtersDisplayText: null,
      inputTokenCount: answered.inputTokenCount,
      jobId,
      output: Object.freeze({
        assumptions: answered.assumptions,
        questions: null,
        reply: answered.reply,
        spec: null,
      }),
      outputTokenCount: answered.outputTokenCount,
      preview: null,
      questions: null,
      spec: null,
      webSources: executor?.webSources() ?? [],
    });
    return completedRunResult(
      completedAnalysis,
      jobId,
      claim.turnId,
      toolCallCount(),
      repairRoundUsed,
    );
  }

  const checkedQuestions = checkAgentQuestions(
    answered.spec,
    answered.questions,
  );
  if (!checkedQuestions.ok) {
    return terminalFailure(
      "sourcing_chat_output_invalid",
      checkedQuestions.detail,
      rawEnvelopeOutput,
    );
  }
  const validatedQuestions = checkedQuestions.questions;

  // A first-turn clarifying question is a valid, non-failing answer: nothing
  // was decided, so nothing changes and no version is appended.
  if (answered.spec === null) {
    const completed = await port.completeSourcingChatTurn({
      agentReply: answered.reply,
      aiRunId: claim.aiRunId,
      assumptions: answered.assumptions,
      claimToken: claim.claimToken,
      costMinor: answered.costMinor,
      criteriaDisplayText: null,
      estimate: null,
      filtersDisplayText: null,
      inputTokenCount: answered.inputTokenCount,
      jobId,
      output: Object.freeze({
        assumptions: answered.assumptions,
        questions: validatedQuestions,
        reply: answered.reply,
        spec: null,
      }),
      outputTokenCount: answered.outputTokenCount,
      preview: null,
      questions: validatedQuestions,
      spec: null,
      webSources: executor?.webSources() ?? [],
    });
    return completedRunResult(
      completed,
      jobId,
      claim.turnId,
      toolCallCount(),
      repairRoundUsed,
    );
  }

  // Every failure below happens after the model produced a parseable
  // structured envelope, so it is worth keeping for diagnosis -- the same
  // reply/assumptions/spec shape a null-spec turn's own `output` already
  // carries above, never a tool result.
  const rejectedOutput = Object.freeze({
    assumptions: answered.assumptions,
    reply: answered.reply,
    spec: answered.spec,
  });

  const checkedSpec = checkAgentSpec(answered.spec, {
    baseSpec: basePreviousSpec,
    clock,
    grounded: executor?.groundedCompanies() ?? new Map<number, string>(),
  });
  if (!checkedSpec.ok) {
    return terminalFailure(
      "sourcing_chat_output_invalid",
      checkedSpec.detail,
      rejectedOutput,
    );
  }
  const { compiled, groundedSpec } = checkedSpec;

  // F9 (PRO-259): the last successful preview's samples are kept only when
  // that preview's own compiled filters still equal the final saved spec's
  // (owner decision) -- a sample shown for a spec the Member then changed
  // again is stale evidence, not a claim about the saved spec.
  const lastPreview = executor?.lastPreview() ?? null;
  const preview =
    lastPreview !== null &&
    sourcingCompiledFiltersEqual(lastPreview.compiledFilters, compiled.filters)
      ? lastPreview.preview
      : null;

  // S4 (PRO-304): the last successful estimate is kept only when its own
  // compiled filters still equal the final saved spec's, mirroring
  // `preview`'s own rule exactly -- an estimate for a checklist the Member's
  // own answer then changed again is stale evidence, not a claim about the
  // saved spec.
  const lastEstimate = executor?.lastEstimate() ?? null;
  const estimate =
    lastEstimate !== null &&
    sourcingCompiledFiltersEqual(lastEstimate.compiledFilters, compiled.filters)
      ? lastEstimate.estimate
      : null;

  const diff = diffSourcingSearchSpecs(basePreviousSpec, groundedSpec);

  const texts = renderSourcingStrategyText(groundedSpec);

  const completed = await port.completeSourcingChatTurn({
    agentReply: answered.reply,
    aiRunId: claim.aiRunId,
    assumptions: answered.assumptions,
    claimToken: claim.claimToken,
    costMinor: answered.costMinor,
    criteriaDisplayText: texts.criteriaDisplayText,
    filtersDisplayText: texts.filtersDisplayText,
    inputTokenCount: answered.inputTokenCount,
    jobId,
    output: Object.freeze({
      assumptions: answered.assumptions,
      diffSummary: Object.freeze({
        filtersAdded: diff.filters.added.length,
        filtersChanged: diff.filters.changed.length,
        filtersRemoved: diff.filters.removed.length,
        rankingAdded: diff.ranking.added.length,
        rankingReparameterized: diff.ranking.reparameterized.length,
        rankingRemoved: diff.ranking.removed.length,
        rankingReweighted: diff.ranking.reweighted.length,
        sortChanged: diff.sortChanged,
      }),
      reply: answered.reply,
      spec: answered.spec,
    }),
    outputTokenCount: answered.outputTokenCount,
    estimate,
    preview,
    questions: null,
    spec: groundedSpec,
    webSources: executor?.webSources() ?? [],
  });

  return completedRunResult(
    completed,
    jobId,
    claim.turnId,
    toolCallCount(),
    repairRoundUsed,
  );
}

/**
 * S4 (PRO-304). Re-exported so `@provena/database`'s repository can type its
 * own claim/recent-turn mapping without a direct `@provena/contracts`
 * dependency, following this package's existing single-source-of-truth
 * boundary for every other port type in this file.
 */
export type {
  SourcingChatAnswer,
  SourcingChatQuestion,
  SourcingChatResolvedAnswer,
  SourcingChatTurnEstimate,
};
