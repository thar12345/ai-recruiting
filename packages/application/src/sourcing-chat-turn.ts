/**
 * A Role's sourcing chat turn: send a message, and run one attempt to answer
 * it with a canned or (later) real agent.
 *
 * Modelled directly on `campaign-copy-draft.ts`. The run function is the
 * whole sensitive operation, so its caller keeps it inside a single
 * `step.run` and its result carries identifiers and counts only -- never a
 * fragment of the message or the spec, because Inngest persists step outputs.
 *
 * The agent's returned spec is parsed against the same closed spec schema a
 * human edit writes through; there is one
 * definition of a legal strategy and the agent is not a privileged writer, so
 * output the schema refuses is `sourcing_chat_output_invalid` and no version
 * is persisted.
 */

import {
  sourcingChatQuestionsSchema,
  sourcingChatTurnEstimateSchema,
  sourcingChecklistSpecV2Schema,
  sourcingCrustSearchSpecSchema,
  sourcingRunDefaultCostCapMicroUsd,
  type SourcingChatAnswer,
  type SourcingChatComponent,
  type SourcingChatOptionQuestion,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatTurnEstimate,
  type SourcingChatTurnOutputLenientV6,
  type SourcingChatTurnPreview,
  type SourcingChatWebSource,
  type SourcingChecklistSpecV2,
  type SourcingCrustSearchSpec,
  type SourcingSearchSpec,
  type SourcingStrategyAnalysisFacts,
  type SourcingStrategyAnalysisRawOutput,
  type SourcingStrategyAnalysisRecord,
  type SourcingStrategyAnalysisStoredSuggestion,
  type SourcingStrategyAnalysisVerdict,
} from "@provena/contracts";
import type { AiRunCost, ModelUsage } from "@provena/domain";

import { priceOpenAiRun } from "./ai-run-cost.ts";
import {
  createSourcingChatToolExecutor,
  type SourcingChatExaAdmission,
  type SourcingChatToolSet,
  type SourcingChatTurnSpendPort,
} from "./sourcing-chat-tools.ts";
import {
  checkSourcingChatEnvelopeV6,
  lockedSourcingChatTurnComponents,
  lockedSourcingChatTurnReply,
} from "./sourcing-chat-turn-v6.ts";
import {
  unavailableSourcingCompanyLookup,
  type SourcingCompanyLookupPort,
} from "./sourcing-company-lookup-port.ts";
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
  diffSourcingSearchSpecs,
  sourcingCompiledFiltersEqual,
} from "./sourcing-search-compiler.ts";
import {
  buildSourcingAnalysisFacts,
  checkSourcingAnalysisSuggestions,
  storeSourcingAnalysisSuggestions,
} from "./sourcing-strategy-analysis.ts";
import {
  checkSourcingSpecForSave,
  maximumFailureDetailCompanyIds,
  maximumFailureDetailIssues,
  zodIssuesToFailureIssues,
  zodIssuesToRepairIssues,
} from "./sourcing-spec-check.ts";
import {
  unavailableSourcingResolve,
  type SourcingResolvePort,
} from "./sourcing-resolve-port.ts";
import type { SourcingRunScanCompanyFactsPorts } from "./sourcing-run-scan.ts";
import {
  renderSourcingChecklistV2Text,
  renderSourcingStrategyText,
} from "./sourcing-workspace.ts";

/** The tool ports a turn may exercise. Any or all may be the unavailable
 * sentinel; `runSourcingChatTurn` offers the agent no tool loop at all only
 * when every one the turn's envelope uses is. */
export type SourcingChatTurnTools = Readonly<{
  /** S4 (PRO-304). Null exactly when company-facts ports are unconfigured --
   * `estimate_checklist` is offered only when this and `preview` are both
   * available, following `SourcingChatToolExecutor`'s own `| null`
   * convention for this bundle of ports. */
  companyFacts: SourcingRunScanCompanyFactsPorts | null;
  /** The Exa company lookup a search-provider turn offers. The unavailable
   * sentinel offers the agent no tool at all on such a turn. */
  companyLookup: SourcingCompanyLookupPort;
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
  // PRO-484: a search-provider (envelope v6) answer. `envelope_kind_mismatch`
  // is a kind whose questions or proposal do not fit it; the `proposal_*`
  // reasons, the two `query_plan_*` ones and `spec_protected_attribute` (an age
  // or gender condition outside a requirement the Member asked for) are
  // `checkSourcingProposalForSave`'s own, and `component_company_ungrounded` is a company list naming an id no
  // lookup of the turn returned.
  "envelope_kind_mismatch",
  "proposal_schema_invalid",
  "proposal_company_ungrounded",
  "proposal_regrounded_invalid",
  "query_plan_protected_attribute",
  "query_plan_over_cost_cap",
  "spec_protected_attribute",
  "component_company_ungrounded",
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
  /** The offending provider company ids (`spec_company_ungrounded`, or
   * `proposal_company_ungrounded` and `component_company_ungrounded` for the
   * search provider's string ids), bounded. */
  companyIds?: readonly (number | string)[];
  /** First ten zod issues (schema failures) or the compiler's own error
   * (`spec_compile_failed`). */
  issues?: readonly SourcingChatTurnFailureIssue[];
  reason: SourcingChatTurnFailureReason;
}>;

const maximumFailureDetailLength = 2000;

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

/** The same repair hook for a search-provider envelope: the kind's payload
 * rules, the question bundle, company grounding and the proposal's checks.
 * Null means the envelope is acceptable. */
export type SourcingChatEnvelopeV6Validator = (
  envelope: SourcingChatTurnOutputLenientV6,
) => readonly SourcingChatRepairIssue[] | null;

/** PRO-467. Names the suggestions of a parsed analysis that do not apply to
 * the analyzed spec; null means every one does. */
export type SourcingChatAnalysisValidator = (
  analysis: SourcingStrategyAnalysisRawOutput,
) => readonly SourcingChatRepairIssue[] | null;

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
  "cancelled",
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
  // PRO-484: the search-provider turn's own states.
  "reading_context",
  "looking_up_companies",
  "searching_web",
  "drafting_proposal",
  "answering",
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
        | "strategy_not_checklist"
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
  /** The information this turn showed (its text, company lists and fact
   * lists), read back from its stored components; null or absent when it
   * showed none or was stored before components existed. Rendered for the
   * model by `renderRecentTurnsCards`. */
  components?: readonly SourcingChatComponent[] | null;
  memberMessage: string;
  /** S4 (PRO-304). The bundle this turn itself asked, or null. */
  questions:
    readonly (SourcingChatOptionQuestion | SourcingChatQuestion)[] | null;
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

/** PRO-467. What the completion door stores for a finished analysis. */
export type SourcingChatTurnAnalysisPayload = Readonly<{
  facts: SourcingStrategyAnalysisFacts;
  suggestions: readonly SourcingStrategyAnalysisStoredSuggestion[];
  summary: string;
  verdict: SourcingStrategyAnalysisVerdict;
}>;

export type CompleteSourcingChatTurnCommand = Readonly<{
  agentReply: string;
  aiRunId: string;
  /** At most eight, as the agent stated them and the column bounds them. */
  assumptions: readonly string[];
  claimToken: string;
  /** The OpenAI cost of the run. `costMicroUsd` is the turn's Exa spend. */
  aiCost: AiRunCost;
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
  /** PRO-467. The assessment of an `analysis` turn: required on one, refused
   * on a message. Its suggestions are the ones that apply to the analyzed
   * version, numbered from one. */
  analysis: SourcingChatTurnAnalysisPayload | null;
  /** S4 (PRO-304). A bundle of up to three questions this turn's agent asked
   * instead of guessing, or null -- requires a null `spec`, never together
   * with `estimate`. A search-provider turn's questions (PRO-484) may carry no
   * default and allow free text. */
  questions:
    readonly (SourcingChatOptionQuestion | SourcingChatQuestion)[] | null;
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
  progressLabel: Exclude<SourcingChatTurnProgressLabel, "queued">;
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
  readonly stopSourcingChatTurn: (
    command: StopSourcingChatTurnCommand,
  ) => Promise<StopSourcingChatTurnPortResult>;
}

/** What the agent's reply is (PRO-481): the four kinds it can complete a turn as. */
export type SourcingChatTurnIntent =
  "acknowledge" | "answer" | "clarify" | "proposal";

/** What a stored turn is: the agent's four kinds, or `system` for a line the
 * code wrote (a run's lifecycle) rather than the Member or the agent. */
export type SourcingChatStoredTurnIntent = SourcingChatTurnIntent | "system";

/** PRO-481. One component of a stored turn. `unsupported` stands for one this
 * build cannot describe, so the transcript can say so. */
export type SourcingChatTurnComponent =
  SourcingChatComponent | Readonly<{ kind: "unsupported" }>;

/** What the claim adds about the thread the turn runs in (PRO-481). */
export type SourcingChatTurnThreadContext = Readonly<{
  jobDescriptionText: string | null;
  /** True when the thread was made with the previous search: its current
   * version is not a checklist v2 spec, or its newest search run is Crust's. */
  locked: boolean;
  newestRunSource: "crust_search" | "exa_search" | null;
  promptText: string | null;
  queryPlan: Readonly<Record<string, unknown>> | null;
}>;

export type ClaimSourcingChatTurnV2Result = Readonly<{
  claim: ClaimSourcingChatTurnPortResult;
  /** Null unless the claim was made. */
  thread: SourcingChatTurnThreadContext | null;
}>;

/** The envelope columns a completed turn stores (PRO-481), added to the
 * existing completion command. `queryPlan` is a copy of the spec's own
 * `queryPlan`; the database refuses one that differs. */
export type SourcingChatTurnEnvelopeCompletion =
  CompleteSourcingChatTurnCommand &
    Readonly<{
      components: readonly Readonly<{ kind: string }>[] | null;
      costMicroUsd: number;
      envelopeVersion: number | null;
      promptText: string | null;
      queryPlan: unknown;
      turnIntent: SourcingChatTurnIntent | null;
    }>;

/**
 * The doors the Exa chat uses beyond the port the deployed worker called: the
 * claim that carries the thread, the completion that stores the envelope, and
 * the worker's run lifecycle entry.
 */
export interface SourcingChatTurnEnvelopeStore extends SourcingChatTurnSpendPort {
  readonly claimSourcingChatTurnV2: (
    jobId: string,
  ) => Promise<ClaimSourcingChatTurnV2Result>;
  readonly completeSourcingChatTurnEnvelope: (
    command: SourcingChatTurnEnvelopeCompletion,
  ) => Promise<CompleteSourcingChatTurnPortResult>;
  /** The id of the recorded entry, or null when the job's claim no longer
   * fences the run. */
  readonly recordSourcingSystemTurn: (
    command: Readonly<{
      claimToken: string;
      components: readonly Readonly<{ kind: "run_status" }>[];
      jobId: string;
      runId: string;
    }>,
  ) => Promise<string | null>;
}

/** One stored turn, as the Sourcing tab's chat transcript needs it. */
export type SourcingChatTurnSnapshot = Readonly<{
  agentReply: string | null;
  /** PRO-467. The verdict and suggestions of a succeeded `analysis` turn; null
   * for a message and for an analysis that has not succeeded. */
  analysis: SourcingStrategyAnalysisRecord | null;
  /** At most eight; empty on a turn the agent never answered. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  /** PRO-467. The number of the version this turn stood on. */
  baseVersionNumber: number | null;
  completedAt: Date | null;
  /** PRO-481. Empty for a turn written before the Exa chat. */
  components: readonly SourcingChatTurnComponent[];
  /** PRO-481. What the turn spent, in millionths of a dollar. */
  costMicroUsd: number;
  createdAt: Date;
  /** PRO-481. The envelope version that wrote the turn; null before the Exa
   * chat. A version of five or less is the Crust-era shape. */
  envelopeVersion: number | null;
  errorCode: string | null;
  id: string;
  /** PRO-467. An `analysis` turn never has a result version or a question
   * bundle and is not part of the conversation; its member message is a fixed
   * sentence the UI never shows. */
  kind: SourcingChatTurnKind;
  /** Null only for a system turn, which no Member wrote. */
  memberMessage: string | null;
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
  /** PRO-481. Null for a turn written before the Exa chat. */
  turnIntent: SourcingChatStoredTurnIntent | null;
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSource[];
}>;

export type RequestSourcingChatTurnResult =
  | Readonly<{ ok: true; turn: RequestedSourcingChatTurn }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_chat_turn_analysis_retired"
          | "sourcing_chat_turn_answers_invalid"
          | "sourcing_chat_turn_conflict"
          | "sourcing_chat_turn_forbidden"
          | "sourcing_chat_turn_question_stale"
          | "sourcing_chat_turn_role_not_found"
          | "sourcing_chat_turn_strategy_empty"
          | "sourcing_chat_turn_strategy_not_checklist"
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
  strategy_not_checklist: {
    code: "sourcing_chat_turn_strategy_not_checklist",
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
  // Analysis is retired: the agent proposes a persona instead of assessing a
  // strategy, and no new `analysis` turn is written. Refused here, before the
  // database, because the request door still accepts the kind until the
  // Crust-era code is removed.
  if ((command.kind ?? "message") === "analysis") {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_chat_turn_analysis_retired" as const,
        kind: "conflict" as const,
      }),
      ok: false,
    });
  }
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

export type StopSourcingChatTurnCommand = SourcingChatTurnActor &
  Readonly<{
    correlationId: string;
    roleId: string;
    /** The thread the turn belongs to. */
    strategyId: string;
    turnId: string;
  }>;

export type StopSourcingChatTurnPortResult =
  | Readonly<{
      /** What the Member typed, to put back in the composer; null for an
       * analysis, whose stored sentence is not theirs. */
      memberMessage: string | null;
      outcome: "already_stopped" | "stopped";
      turnId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "already_settled"
        | "invalid_request"
        | "role_locked"
        | "role_not_found"
        | "thread_not_found"
        | "turn_not_found";
    }>;

export type StopSourcingChatTurnResult =
  | Readonly<{
      memberMessage: string | null;
      ok: true;
      /** `already_stopped` means another press, tab or retry stopped it
       * first; the Member gets the same draft back either way. */
      outcome: "already_stopped" | "stopped";
      turnId: string;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_locked"
          | "sourcing_chat_turn_already_settled"
          | "sourcing_chat_turn_forbidden"
          | "sourcing_chat_turn_invalid"
          | "sourcing_chat_turn_not_found";
        kind: "conflict" | "forbidden" | "not_found";
      }>;
      ok: false;
    }>;

const stopErrors = {
  actor_forbidden: {
    code: "sourcing_chat_turn_forbidden",
    kind: "forbidden",
  },
  already_settled: {
    code: "sourcing_chat_turn_already_settled",
    kind: "conflict",
  },
  invalid_request: { code: "sourcing_chat_turn_invalid", kind: "conflict" },
  role_locked: { code: "role_locked", kind: "conflict" },
  role_not_found: { code: "sourcing_chat_turn_not_found", kind: "not_found" },
  thread_not_found: {
    code: "sourcing_chat_turn_not_found",
    kind: "not_found",
  },
  turn_not_found: { code: "sourcing_chat_turn_not_found", kind: "not_found" },
} as const;

/**
 * PRO-454. Stop a message before the agent finishes it. A stopped turn is as
 * if it was never sent: it applies no filters and leaves the conversation, and
 * the Member gets their words back. Stopping a turn that already finished is
 * refused, never undone, and stopping twice is the same as once.
 */
export async function stopSourcingChatTurn(
  port: SourcingChatTurnPort,
  command: StopSourcingChatTurnCommand,
): Promise<StopSourcingChatTurnResult> {
  if (
    ![
      command.actorAuthUserId,
      command.actorMemberId,
      command.correlationId,
      command.roleId,
      command.strategyId,
      command.turnId,
    ].every((value) => uuidPattern.test(value))
  ) {
    return Object.freeze({
      error: Object.freeze(stopErrors.invalid_request),
      ok: false,
    });
  }

  const result = await port.stopSourcingChatTurn(command);
  if (result.outcome === "stopped" || result.outcome === "already_stopped") {
    return Object.freeze({
      memberMessage: result.memberMessage,
      ok: true,
      outcome: result.outcome,
      turnId: result.turnId,
    });
  }

  return Object.freeze({
    error: Object.freeze(stopErrors[result.outcome]),
    ok: false,
  });
}

export type SourcingChatAgentOutcome =
  | Readonly<{
      /** PRO-484. A search-provider turn's answer, its fixed keys read
       * against `sourcingChatTurnOutputLenientSchemaV6`; its questions and
       * proposal are judged by `runSourcingChatTurn`, never trusted here. */
      envelope: SourcingChatTurnOutputLenientV6;
      inputTokenCount: number;
      outcome: "answered";
      outputTokenCount: number;
      /** What the provider reported across every round; the command prices it.
       * Null when any round reported none. */
      usage: ModelUsage | null;
      repairRoundUsed?: boolean;
    }>
  | Readonly<{
      /** PRO-467. The model's analysis, already parsed against
       * `sourcingStrategyAnalysisOutputSchema`; its suggestions are checked
       * against the analyzed spec by `runSourcingChatTurn`. */
      analysis: SourcingStrategyAnalysisRawOutput;
      inputTokenCount: number;
      outcome: "analyzed";
      outputTokenCount: number;
      /** What the provider reported across every round; the command prices it.
       * Null when any round reported none. */
      usage: ModelUsage | null;
      repairRoundUsed?: boolean;
    }>
  | Readonly<{
      /** At most eight, as the agent stated them. */
      assumptions: readonly string[];
      inputTokenCount: number;
      outcome: "drafted";
      outputTokenCount: number;
      /** What the provider reported across every round; the command prices it.
       * Null when any round reported none. */
      usage: ModelUsage | null;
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
  /** PRO-484. The Role's job description text, or null when it has none;
   * untrusted text the adapter quotes to the model, never instructions. */
  jobDescriptionText: string | null;
  memberMessage: string;
  model: string;
  outputSchema: unknown;
  /** PRO-484. The persona text the thread currently holds, or null. */
  promptText: string | null;
  promptTemplate: string;
  /** PRO-484. The query plan the thread's current version carries, or null. */
  queryPlan: unknown;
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
  /** PRO-467. The same repair hook for an analysis: names the suggestions
   * that do not apply to the analyzed spec. Absent or null means no repair. */
  validateAnalysis?: SourcingChatAnalysisValidator | null;
  /** S7 (PRO-306). Lets a tool-loop adapter ask the model for one bounded
   * repair of an answer `runSourcingChatTurn` would reject. Absent or null
   * means no repair is ever attempted. */
  validateEnvelope?: SourcingChatEnvelopeValidator | null;
  /** PRO-484. The repair hook of a search-provider turn. */
  validateEnvelopeV6?: SourcingChatEnvelopeV6Validator | null;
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
 * a parse failure is treated exactly like "no base" rather than thrown. A
 * checklist v2 spec is not one this turn can build on, so it reads as no base.
 */
function parsedBaseSpec(baseSpec: unknown): SourcingCrustSearchSpec | null {
  const parsed = sourcingCrustSearchSpecSchema.safeParse(baseSpec);
  return parsed.success ? parsed.data : null;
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
 * One search-provider (envelope v6) attempt. A locked thread -- one made with
 * the previous search -- is answered with the locked notice and no model call
 * at all, which is the server's own protection of such a thread: the chat's
 * composer is locked in the UI only. Otherwise the agent answers with one of
 * four kinds, and a proposal alone writes a strategy version.
 */
async function runSearchProviderTurn(
  port: SourcingChatTurnPort &
    SourcingChatTurnEnvelopeStore &
    SourcingChatExaAdmission,
  agent: SourcingChatAgentPort,
  tools: SourcingChatTurnTools,
  claim: SourcingChatTurnClaim,
  thread: SourcingChatTurnThreadContext,
  clock: Readonly<{ now: () => Date }>,
): Promise<RunSourcingChatTurnResult> {
  const { jobId } = claim;

  if (thread.locked) {
    const locked = await port.completeSourcingChatTurnEnvelope({
      agentReply: lockedSourcingChatTurnReply,
      aiRunId: claim.aiRunId,
      analysis: null,
      assumptions: [],
      claimToken: claim.claimToken,
      components: lockedSourcingChatTurnComponents,
      costMicroUsd: 0,
      aiCost: Object.freeze({ costMicroUsd: 0, status: "calculated" as const }),
      criteriaDisplayText: null,
      envelopeVersion: 6,
      estimate: null,
      filtersDisplayText: null,
      inputTokenCount: 0,
      jobId,
      output: Object.freeze({ kind: "acknowledge", locked: true }),
      outputTokenCount: 0,
      preview: null,
      promptText: null,
      queryPlan: null,
      questions: null,
      spec: null,
      turnIntent: "acknowledge",
      webSources: [],
    });
    return completedRunResult(locked, jobId, claim.turnId, 0, false);
  }

  const parsedBase = sourcingChecklistSpecV2Schema.safeParse(claim.baseSpec);
  const baseSpec: SourcingChecklistSpecV2 | null = parsedBase.success
    ? parsedBase.data
    : null;

  const executor =
    tools.companyLookup === unavailableSourcingCompanyLookup
      ? null
      : createSourcingChatToolExecutor({
          baseSpec,
          baseVersionEstimated: false,
          claim: { claimToken: claim.claimToken, jobId },
          clock,
          companyFacts: null,
          companyLookup: tools.companyLookup,
          exaAdmission: port,
          explore: tools.explore,
          findCompanies: tools.findCompanies,
          port,
          preview: tools.preview,
          resolve: tools.resolve,
          spend: port,
          v6: true,
        });
  const toolCallCount = (): number => executor?.toolCallCount() ?? 0;
  const grounded = (): ReadonlyMap<string, string> =>
    executor?.groundedProviderCompanies() ?? new Map<string, string>();

  const stale = (): RunSourcingChatTurnResult =>
    safeRunResult(jobId, "stale", {
      strategyId: claim.strategyId,
      toolCallCount: toolCallCount(),
      turnId: claim.turnId,
    });

  // The first progress write is also the claim fence: a turn that was stopped
  // or taken over is not worth a model call.
  const reading = await port.recordSourcingChatTurnProgress({
    claimToken: claim.claimToken,
    creditsUsedMilli: 0,
    jobId,
    progressDetail: null,
    progressLabel: "reading_context",
    toolCallCount: 0,
  });
  if (reading.outcome !== "recorded") return stale();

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
      output: boundedFailureOutput(output),
      retryable: false,
    });
    return safeRunResult(
      jobId,
      settled.outcome === "stale"
        ? "stale"
        : settled.outcome === "recoverable" || settled.outcome === "not_found"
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

  // The server's own fact that this message answers a question bundle: the
  // table allows a turn to answer one or to ask a fresh one, never both.
  const checkContext = () =>
    Object.freeze({
      answeringQuestions: claim.answers !== null,
      baseSpec,
      grounded: grounded(),
      // A proposal of this chat is run with the default cap, so it is held to it.
      maximumCostMicroUsd: sourcingRunDefaultCostCapMicroUsd,
    });

  let answered: SourcingChatAgentOutcome;
  try {
    answered = await agent.respond({
      answers: claim.answers,
      baseEstimate: null,
      baseSpec: claim.baseSpec,
      companyName: claim.companyName,
      jobDescriptionText: thread.jobDescriptionText,
      memberMessage: claim.memberMessage,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      promptText: thread.promptText,
      queryPlan: thread.queryPlan,
      reasoningEffort: claim.reasoningEffort,
      recentTurns: claim.recentTurns,
      roleTitle: claim.roleTitle,
      schemaVersion: claim.schemaVersion,
      sources: claim.sources,
      tools: executor?.toolSet ?? null,
      turnKind: claim.kind,
      validateEnvelopeV6: (envelope) => {
        const checked = checkSourcingChatEnvelopeV6(envelope, checkContext());
        return checked.ok ? null : checked.repairIssues;
      },
    });
  } catch {
    answered = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  if (executor?.isStale() === true) return stale();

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
    if (settled.outcome === "stale") return stale();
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

  repairRoundUsed = answered.repairRoundUsed ?? false;

  // The adapter answers this turn's envelope or fails; any other outcome is a
  // protocol violation by a port that was handed the wrong prompt.
  if (answered.outcome !== "answered") {
    return terminalFailure(
      "sourcing_chat_output_invalid",
      Object.freeze({ reason: "envelope_schema_invalid" as const }),
      null,
    );
  }

  const checked = checkSourcingChatEnvelopeV6(
    answered.envelope,
    checkContext(),
  );
  if (!checked.ok) {
    return terminalFailure(
      "sourcing_chat_output_invalid",
      checked.detail,
      answered.envelope,
    );
  }
  const { accepted } = checked;
  const spec = accepted.proposal?.groundedSpec ?? null;
  const texts = spec === null ? null : renderSourcingChecklistV2Text(spec);

  const completed = await port.completeSourcingChatTurnEnvelope({
    agentReply: accepted.reply,
    aiRunId: claim.aiRunId,
    analysis: null,
    assumptions: accepted.assumptions,
    claimToken: claim.claimToken,
    components: accepted.components,
    costMicroUsd: executor?.costMicroUsd() ?? 0,
    aiCost: priceOpenAiRun(claim.model, answered.usage, clock),
    criteriaDisplayText: texts?.criteriaDisplayText ?? null,
    envelopeVersion: 6,
    estimate: null,
    filtersDisplayText: texts?.filtersDisplayText ?? null,
    inputTokenCount: answered.inputTokenCount,
    jobId,
    output: Object.freeze({
      assumptions: accepted.assumptions,
      components: accepted.components,
      kind: accepted.intent,
      proposal:
        accepted.proposal === null
          ? null
          : Object.freeze({
              promptText: accepted.proposal.promptText,
              spec: accepted.proposal.groundedSpec,
            }),
      questions: accepted.questions,
      reply: accepted.reply,
      schemaVersion: 6,
    }),
    outputTokenCount: answered.outputTokenCount,
    preview: null,
    promptText: accepted.proposal?.promptText ?? null,
    queryPlan: spec?.queryPlan ?? null,
    questions: accepted.questions,
    spec,
    turnIntent: accepted.intent,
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

/** The failure door keeps a rejected envelope only as an object whose
 * `jsonb` text is at most 20,000 bytes; this leaves headroom under that. */
const maximumFailureOutputBytes = 19_000;

const textEncoder = new TextEncoder();

/** The byte length of the text PostgreSQL gives a `jsonb` value: JSON with one
 * space after every colon and comma, which `JSON.stringify` does not write. */
function jsonbTextBytes(value: unknown): number {
  if (Array.isArray(value)) {
    return (
      2 +
      value.reduce<number>((sum, item) => sum + jsonbTextBytes(item), 0) +
      2 * Math.max(0, value.length - 1)
    );
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).filter(
      ([, item]) => item !== undefined,
    );
    return (
      2 +
      entries.reduce(
        (sum, [key, item]) =>
          sum +
          textEncoder.encode(JSON.stringify(key)).length +
          2 +
          jsonbTextBytes(item),
        0,
      ) +
      2 * Math.max(0, entries.length - 1)
    );
  }
  return textEncoder.encode(JSON.stringify(value) ?? "null").length;
}

/** What a terminal failure stores of the envelope it rejected: the envelope
 * when it fits the failure door's bound, otherwise nothing. The door refuses
 * a larger one outright, which would leave the turn unsettled. */
function boundedFailureOutput(output: unknown): unknown {
  if (typeof output !== "object" || output === null || Array.isArray(output)) {
    return null;
  }
  return jsonbTextBytes(output) <= maximumFailureOutputBytes ? output : null;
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
  port: SourcingChatTurnPort &
    SourcingChatTurnEnvelopeStore &
    SourcingChatExaAdmission,
  agent: SourcingChatAgentPort,
  tools: SourcingChatTurnTools,
  jobId: string,
  clock: Readonly<{ now: () => Date }>,
): Promise<RunSourcingChatTurnResult> {
  if (!uuidPattern.test(jobId)) return safeRunResult(jobId, "not_found");
  const { claim: claimed, thread } = await port.claimSourcingChatTurnV2(jobId);
  if (claimed.outcome !== "claimed") {
    return safeRunResult(
      jobId,
      claimed.outcome === "busy" ? "retryable_failure" : claimed.outcome,
      claimed.outcome === "busy" ? { retryAt: claimed.retryAt } : {},
    );
  }

  const { claim } = claimed;
  // The search-provider envelope (PRO-484). The previous message envelope and
  // the analysis below stay until the Crust-era code is removed, because a
  // turn requested before that prompt version was activated still carries it.
  if (claim.kind === "message" && claim.schemaVersion === 6) {
    if (thread === null) {
      // A claim always carries its thread; one that does not is a fault to
      // retry, not a turn to guess an answer for.
      return safeRunResult(jobId, "retryable_failure", {
        turnId: claim.turnId,
      });
    }
    return runSearchProviderTurn(port, agent, tools, claim, thread, clock);
  }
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
      output: boundedFailureOutput(output),
      retryable: false,
    });
    // A stale settlement means the turn was stopped or taken over while the
    // model ran: nothing failed that the Member should be told about.
    return safeRunResult(
      jobId,
      settled.outcome === "stale"
        ? "stale"
        : settled.outcome === "recoverable" || settled.outcome === "not_found"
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

  const analysisCheckContext = () =>
    Object.freeze({
      clock,
      grounded: executor?.groundedCompanies() ?? new Map<number, string>(),
    });

  let answered: SourcingChatAgentOutcome;
  try {
    answered = await agent.respond({
      answers: claim.answers,
      baseEstimate,
      baseSpec: claim.baseSpec,
      companyName: claim.companyName,
      jobDescriptionText: null,
      memberMessage: claim.memberMessage,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      promptText: null,
      queryPlan: null,
      recentTurns: claim.recentTurns,
      reasoningEffort: claim.reasoningEffort,
      roleTitle: claim.roleTitle,
      schemaVersion: claim.schemaVersion,
      sources: claim.sources,
      tools: executor?.toolSet ?? null,
      turnKind: claim.kind,
      validateAnalysis: (analysis) => {
        const issues = checkSourcingAnalysisSuggestions(
          analysis.suggestions,
          basePreviousSpec,
          analysisCheckContext(),
        ).flatMap((entry) => (entry.ok ? [] : entry.issues));
        return issues.length === 0 ? null : Object.freeze(issues);
      },
      validateEnvelope: (envelope) => {
        const checkedQuestions = checkAgentQuestions(
          envelope.spec,
          envelope.questions,
        );
        if (!checkedQuestions.ok) return checkedQuestions.repairIssues;
        if (envelope.spec === null) return null;
        const checkedSpec = checkSourcingSpecForSave(envelope.spec, {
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
    if (settled.outcome === "stale") {
      return safeRunResult(jobId, "stale", {
        strategyId: claim.strategyId,
        toolCallCount: toolCallCount(),
        turnId: claim.turnId,
      });
    }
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

  repairRoundUsed = answered.repairRoundUsed ?? false;

  // PRO-467: an analysis assesses the current strategy and changes nothing.
  // Its answer is a different envelope from a message's, so an envelope of the
  // wrong kind is refused terminally rather than guessed at. No version is
  // written; the only thing it persists beyond its assessment is the estimate
  // of the unchanged base, because the tool executor dispatches an estimate on
  // an analysis turn only for that exact spec.
  if (
    answered.outcome === "answered" ||
    isAnalysis !== (answered.outcome === "analyzed")
  ) {
    return terminalFailure(
      "sourcing_chat_output_invalid",
      Object.freeze({ reason: "envelope_schema_invalid" as const }),
      null,
    );
  }
  if (answered.outcome === "analyzed") {
    // Each suggestion must stand on the analyzed version by itself, because
    // the Member may apply any of them first. The adapter spent its one repair
    // round on the ones that did not; whatever still fails is dropped and
    // counted rather than failing an analysis whose verdict is sound.
    const kept = checkSourcingAnalysisSuggestions(
      answered.analysis.suggestions,
      basePreviousSpec,
      analysisCheckContext(),
    ).flatMap((entry) => (entry.ok ? [entry.suggestion] : []));
    const droppedSuggestionCount =
      answered.analysis.suggestions.length - kept.length;
    const persistedEstimate = executor?.lastEstimate()?.estimate ?? null;
    const completedAnalysis = await port.completeSourcingChatTurn({
      agentReply: answered.analysis.summary,
      aiRunId: claim.aiRunId,
      analysis: Object.freeze({
        facts: buildSourcingAnalysisFacts(
          basePreviousSpec,
          persistedEstimate ?? baseEstimate,
          droppedSuggestionCount,
        ),
        suggestions: storeSourcingAnalysisSuggestions(
          kept,
          executor?.groundedCompanies() ?? new Map<number, string>(),
        ),
        summary: answered.analysis.summary,
        verdict: answered.analysis.verdict,
      }),
      assumptions: [],
      claimToken: claim.claimToken,
      aiCost: priceOpenAiRun(claim.model, answered.usage, clock),
      criteriaDisplayText: null,
      estimate: persistedEstimate,
      filtersDisplayText: null,
      inputTokenCount: answered.inputTokenCount,
      jobId,
      output: Object.freeze({
        droppedSuggestionCount,
        suggestions: answered.analysis.suggestions,
        summary: answered.analysis.summary,
        verdict: answered.analysis.verdict,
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
      analysis: null,
      assumptions: answered.assumptions,
      claimToken: claim.claimToken,
      aiCost: priceOpenAiRun(claim.model, answered.usage, clock),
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

  const checkedSpec = checkSourcingSpecForSave(answered.spec, {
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
    analysis: null,
    assumptions: answered.assumptions,
    claimToken: claim.claimToken,
    aiCost: priceOpenAiRun(claim.model, answered.usage, clock),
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
  SourcingChatOptionQuestion,
  SourcingChatQuestion,
  SourcingChatResolvedAnswer,
  SourcingChatTurnEstimate,
};
