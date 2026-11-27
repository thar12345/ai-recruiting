/**
 * PRO-633. The persona stage of an autonomous sourcing cycle: for each target
 * company the cycle planned, the persona agent writes a plain search description,
 * and it is saved as an immutable version before any search could run. The model
 * call is the one paid side effect, so the order around it is fixed: persist the
 * intent (the begin door writes the AI run and moves the company to drafting),
 * call, then persist what it cost and returned (the complete door). A crash
 * between the two leaves the intent behind, and the next claim settles it as
 * interrupted instead of sending the company again as the same attempt.
 *
 * Age and gender are refused here, in code, never left to the prompt: a Role
 * Brain item that mentions one is not sent to the model, and a persona that
 * mentions one is never saved.
 */

import {
  autonomousSourcingPersonaAgentOutputSchema,
  autonomousSourcingPersonaProtectedAttributeFindings,
  autonomousSourcingPersonaTextMentionsProtectedAttribute,
  autonomousSourcingTextMentionsProtectedAttribute,
} from "@provena/contracts";
import {
  applySeniorityBandToPersonaDraft,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingRejectReasonPersonaHints,
  completeAutonomousSourcingPersona,
  redactPersonalData,
  type AiRunCost,
  type AutonomousSourcingPersonaEmployment,
  type AutonomousSourcingPersonaField,
  type AutonomousSourcingPersonaRewriteReasonCode,
  type AutonomousSourcingPersonaSourceGroup,
  type AutonomousSourcingStoredPersona,
  type ModelUsage,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";
import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
} from "./autonomous-sourcing-cycle.ts";

// ---------------------------------------------------------------------------
// The agent
// ---------------------------------------------------------------------------

/** One Role Brain item the agent may read, as the stored text of one item. */
export type AutonomousSourcingPersonaBrainItem = Readonly<{
  itemId: string;
  text: string;
}>;

/** The search description the company's newest persona version holds, less the prose. */
export type AutonomousSourcingPersonaPrevious = Readonly<{
  employment: AutonomousSourcingPersonaEmployment;
  titles: readonly string[];
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number;
  education: string | null;
}>;

/**
 * A quick pick that repeats among the rejects of the previous persona's results:
 * how many carry it, out of how many rejects. Codes and counts only; a reviewer's
 * note never reaches the agent.
 */
export type AutonomousSourcingPersonaRejectCluster = Readonly<{
  reason: AutonomousSourcingPersonaRewriteReasonCode;
  rejects: number;
  ofRejects: number;
}>;

/** A cluster with the persona fields its reason points at, as the agent reads it. */
export type AutonomousSourcingPersonaAgentRejectCluster =
  AutonomousSourcingPersonaRejectCluster &
    Readonly<{
      /** The way those fields should move when the reason repeats, if it has one. */
      direction: "higher" | "lower" | null;
      fields: readonly AutonomousSourcingPersonaField[];
    }>;

type AutonomousSourcingPersonaInputBase = Readonly<{
  roleTitle: string;
  targetCompany: Readonly<{ name: string; domain: string | null }>;
  roleBrain: Readonly<{
    seniority: readonly AutonomousSourcingPersonaBrainItem[];
    locationRule: readonly AutonomousSourcingPersonaBrainItem[];
    targetBackground: readonly AutonomousSourcingPersonaBrainItem[];
    mustHave: readonly AutonomousSourcingPersonaBrainItem[];
  }>;
}>;

/**
 * What the begin door hands the step: the Role title, the company's name and
 * domain, four Role Brain sections, and the feedback the active prompt reads.
 * The feedback is empty unless that prompt is version 2 or later: the company's
 * newest persona, the quick picks that cluster among its rejects, and the lines
 * of the learnings version the cycle pinned.
 */
export type AutonomousSourcingPersonaInput =
  AutonomousSourcingPersonaInputBase &
    Readonly<{
      feedback: Readonly<{
        previousPersona: AutonomousSourcingPersonaPrevious | null;
        rejectClusters: readonly AutonomousSourcingPersonaRejectCluster[];
        learnings: readonly string[];
      }>;
    }>;

/**
 * What the agent is given: the same, with each cluster's persona fields added
 * from the domain hints and the learnings screened. Nothing else, so the adapter
 * cannot leak what it was never given: no salary, selling point, anti-pattern,
 * other company, id or reviewer note.
 */
export type AutonomousSourcingPersonaAgentInput =
  AutonomousSourcingPersonaInputBase &
    Readonly<{
      feedback: Readonly<{
        previousPersona: AutonomousSourcingPersonaPrevious | null;
        rejectClusters: readonly AutonomousSourcingPersonaAgentRejectCluster[];
        learnings: readonly string[];
      }>;
    }>;

export type AutonomousSourcingPersonaRequest = Readonly<{
  input: AutonomousSourcingPersonaAgentInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to low when it is null. */
  reasoningEffort: string | null;
}>;

/**
 * Every code a persona attempt may fail with. The provider codes are the
 * triage classifier's taxonomy, so one OpenAI failure mapping serves both. The
 * SQL doors hold the same closed list less `persona_output_invalid`, which the
 * code reports as its own outcome.
 */
export const autonomousSourcingPersonaFailureCodes = Object.freeze([
  "configuration_unavailable",
  "persona_output_invalid",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const);

export type AutonomousSourcingPersonaFailureCode =
  (typeof autonomousSourcingPersonaFailureCodes)[number];

/**
 * `output` is unknown because the adapter is not trusted to have validated it:
 * the stage parses it with the contracts schema, and a rejection is invalid
 * output, never repaired.
 */
export type AutonomousSourcingPersonaAgentOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the stage prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingPersonaFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface AutonomousSourcingPersonaAgentPort {
  readonly draftPersona: (
    request: AutonomousSourcingPersonaRequest,
  ) => Promise<AutonomousSourcingPersonaAgentOutcome>;
}

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

export type CheckAutonomousSourcingPersonaPromptPortResult =
  | Readonly<{ outcome: "available"; promptVersionId: string }>
  | Readonly<{ outcome: "unavailable" | "stale" | "not_found" }>;

export type AutonomousSourcingPendingPersona = Readonly<{
  cyclePersonaId: string;
  targetCompanyId: string;
  /** Attempts already made this cycle, at most one for a company still pending. */
  attemptCount: number;
}>;

export type ClaimAutonomousSourcingPersonaStagePortResult =
  | Readonly<{
      outcome: "claimed";
      cycleId: string;
      claimToken: string;
      leaseExpiresAt: string;
      /** The companies still to write, in plan order. */
      pending: readonly AutonomousSourcingPendingPersona[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

export type BeginAutonomousSourcingPersonaCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  cyclePersonaId: string;
}>;

/** Outcomes that end the persona stage with a stop reason. */
export type AutonomousSourcingPersonaStopOutcome =
  | "not_enabled"
  | "role_inactive"
  | "prompt_unavailable"
  | "cycle_cap_reached"
  | "monthly_cap_reached";

/** The company a persona is for, kept apart from the model input. */
export type AutonomousSourcingPersonaTargetIdentity = Readonly<{
  targetCompanyId: string;
  providerCompanyId: string;
  sourceGroup: AutonomousSourcingPersonaSourceGroup;
}>;

export type BeginAutonomousSourcingPersonaPortResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      model: string;
      promptTemplate: string;
      jsonSchema: unknown;
      reasoningEffort: string | null;
      input: AutonomousSourcingPersonaInput;
      target: AutonomousSourcingPersonaTargetIdentity;
      /**
       * The seniority band of the Role Brain version the cycle pinned, which
       * the persona is clamped to before it is saved; null when that version
       * has none. It is not part of the input: the model never reads it.
       */
      seniorityBand: RoleBrainSeniorityBand | null;
    }>
  | Readonly<{
      outcome:
        | "invalid_request"
        | "stale"
        | "not_found"
        | "already_settled"
        | AutonomousSourcingPersonaStopOutcome;
    }>;

export type AutonomousSourcingPersonaAttemptOutcome =
  | "succeeded"
  | "output_invalid"
  | "protected_attribute"
  | "provider_failed"
  | "agent_unavailable";

export type AutonomousSourcingPersonaRowStatus =
  "pending" | "drafting" | "ready" | "skipped" | "not_reached";

export type AutonomousSourcingPersonaSkipReason =
  "output_invalid" | "protected_attribute" | "provider_failed" | "interrupted";

export type CompleteAutonomousSourcingPersonaCommand = Readonly<{
  aiRunId: string;
  outcome: AutonomousSourcingPersonaAttemptOutcome;
  /** Set for `succeeded` only. */
  persona: AutonomousSourcingStoredPersona | null;
  /** Set for `provider_failed` and `agent_unavailable` only. */
  errorCode: Exclude<
    AutonomousSourcingPersonaFailureCode,
    "persona_output_invalid"
  > | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type CompleteAutonomousSourcingPersonaPortResult =
  | Readonly<{
      outcome: "recorded" | "replayed";
      /** The version a succeeded attempt saved; null for any other. */
      personaVersionId: string | null;
      versionNumber: number | null;
      /** The company's status after the call, null when none was written. */
      rowStatus: AutonomousSourcingPersonaRowStatus | null;
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export interface AutonomousSourcingPersonaWorkerPort {
  /** Writes nothing: a cycle with no active prompt ends before anything is paid. */
  checkAutonomousSourcingPersonaPrompt: (
    cycleId: string,
  ) => Promise<CheckAutonomousSourcingPersonaPromptPortResult>;
  claimAutonomousSourcingPersonaStage: (
    cycleId: string,
  ) => Promise<ClaimAutonomousSourcingPersonaStagePortResult>;
  beginAutonomousSourcingPersona: (
    command: BeginAutonomousSourcingPersonaCommand,
  ) => Promise<BeginAutonomousSourcingPersonaPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  completeAutonomousSourcingPersona: (
    command: CompleteAutonomousSourcingPersonaCommand,
  ) => Promise<CompleteAutonomousSourcingPersonaPortResult>;
}

// ---------------------------------------------------------------------------
// Web: the Searches section
// ---------------------------------------------------------------------------

export type AutonomousSourcingSearchesCycle = Readonly<{
  cycleId: string;
  cycleNumber: number;
  status: AutonomousSourcingCycleStatus;
  stopReason: AutonomousSourcingStopReason | null;
  personasPlannedAt: Date | null;
}>;

export type AutonomousSourcingSearchesPersona = Readonly<{
  personaVersionId: string;
  versionNumber: number;
  origin: "agent" | "human_edit";
  createdAt: Date;
  /** The cycle that wrote the version; null for a version a Member wrote. */
  cycleNumber: number | null;
  persona: AutonomousSourcingStoredPersona;
}>;

export type AutonomousSourcingSearchesCompany = Readonly<{
  cyclePersonaId: string;
  targetCompanyId: string;
  companyName: string;
  companyDomain: string | null;
  sourceGroup: AutonomousSourcingPersonaSourceGroup;
  status: AutonomousSourcingPersonaRowStatus;
  skipReason: AutonomousSourcingPersonaSkipReason | null;
  attemptCount: number;
  reused: boolean;
  /** How many persona versions the company has, across cycles. */
  versionCount: number;
  /** Set for a ready company only. */
  persona: AutonomousSourcingSearchesPersona | null;
}>;

export type AutonomousSourcingSearchesView = Readonly<{
  /** The Role's latest cycle, or null when it has never run one. */
  cycle: AutonomousSourcingSearchesCycle | null;
  companies: readonly AutonomousSourcingSearchesCompany[];
  /** False while the persona prompt is switched off. */
  promptAvailable: boolean;
  /** True when more companies qualified than the list holds. */
  truncated: boolean;
}>;

export type LoadAutonomousSourcingSearchesPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingSearchesView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export interface AutonomousSourcingSearchesPort {
  loadAutonomousSourcingSearches: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingSearchesPortResult>;
}

export async function loadAutonomousSourcingSearches(
  port: Pick<AutonomousSourcingSearchesPort, "loadAutonomousSourcingSearches">,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingSearches(actor, roleId);
}

// ---------------------------------------------------------------------------
// Worker: the prompt gate
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaGateResult =
  "available" | "unavailable" | "stale" | "not_found";

/**
 * Whether the cycle may write personas at all. `unavailable` ends the cycle as
 * not available before any lookup or model call is paid for.
 */
export async function checkAutonomousSourcingPersonaPrompt(
  doors: Pick<
    AutonomousSourcingPersonaWorkerPort,
    "checkAutonomousSourcingPersonaPrompt"
  >,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingPersonaGateResult> {
  const checked = await doors.checkAutonomousSourcingPersonaPrompt(
    command.cycleId,
  );
  return checked.outcome;
}

// ---------------------------------------------------------------------------
// Worker: write the personas
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingPersonaWorkerPort,
    | "beginAutonomousSourcingPersona"
    | "claimAutonomousSourcingPersonaStage"
    | "completeAutonomousSourcingPersona"
  > &
    Pick<AutonomousSourcingCycleWorkerPort, "releaseAutonomousSourcingCycle">;
  agent: AutonomousSourcingPersonaAgentPort;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

export type AutonomousSourcingPersonaStepResult = Readonly<{
  /**
   * `personas_done`: every company the claim listed was settled, or a stop reason
   * ended the stage. `personas_yielded`: the step ran out of time with companies
   * left, so the next step continues.
   */
  outcome:
    "personas_done" | "personas_yielded" | "busy" | "stale" | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  /** Companies this step saved a persona for. */
  drafted: number;
  /** Companies this step skipped for the cycle. */
  skipped: number;
  /** Model calls this step made. */
  attempts: number;
  /** Companies this step left for a later step. */
  pending: number;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

const maximumAttempts = 2;
/**
 * A step that cannot finish another attempt and its settlement stops here: the
 * agent's own deadline is 30 seconds, and the rest is the doors' round trips.
 */
const yieldMarginMilliseconds = 45_000;
const defaultBudgetMilliseconds = 200_000;

function stepResult(
  outcome: AutonomousSourcingPersonaStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingPersonaStepResult, "outcome">> = {},
): AutonomousSourcingPersonaStepResult {
  return Object.freeze({
    attempts: 0,
    drafted: 0,
    pending: 0,
    retryAt: null,
    skipped: 0,
    stopReason: null,
    ...fields,
    outcome,
  });
}

const agentUnavailableCodes: ReadonlySet<AutonomousSourcingPersonaFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

const stopOutcomeReasons: Readonly<
  Record<AutonomousSourcingPersonaStopOutcome, AutonomousSourcingStopReason>
> = Object.freeze({
  cycle_cap_reached: "cycle_cap_reached",
  monthly_cap_reached: "monthly_cap_reached",
  not_enabled: "not_enabled",
  prompt_unavailable: "persona_prompt_unavailable",
  role_inactive: "role_inactive",
});

function isStopOutcome(
  outcome: string,
): outcome is AutonomousSourcingPersonaStopOutcome {
  return Object.hasOwn(stopOutcomeReasons, outcome);
}

/** A Role Brain item that mentions age or gender is never sent to the agent. */
function withoutProtectedItems(
  items: readonly AutonomousSourcingPersonaBrainItem[],
): readonly AutonomousSourcingPersonaBrainItem[] {
  return Object.freeze(
    items.filter(
      (item) =>
        !autonomousSourcingPersonaTextMentionsProtectedAttribute(item.text),
    ),
  );
}

/**
 * The previous persona is sent only when every text in it passes the persona
 * screen, fail closed: a version stored before the screen widened, or one a
 * Member wrote, is never half-sent.
 */
function screenedPreviousPersona(
  previous: AutonomousSourcingPersonaPrevious | null,
): AutonomousSourcingPersonaPrevious | null {
  if (previous === null) return null;
  const texts = [
    ...previous.titles,
    ...previous.locations,
    ...(previous.education === null ? [] : [previous.education]),
  ];
  return texts.some(autonomousSourcingPersonaTextMentionsProtectedAttribute)
    ? null
    : previous;
}

/**
 * A learning line is sent only when it passes the wider screen a Role's learnings
 * pass, fail closed, after personal data is masked in it, so a line stored before
 * the screen widened never reaches the model.
 */
function screenedLearnings(lines: readonly string[]): readonly string[] {
  return Object.freeze(
    lines
      .filter(
        (line) =>
          line.trim() !== "" &&
          !autonomousSourcingTextMentionsProtectedAttribute(line),
      )
      .slice(0, autonomousSourcingLearningLinesCeiling)
      .map((line) => redactPersonalData(line)),
  );
}

function withHints(
  clusters: readonly AutonomousSourcingPersonaRejectCluster[],
): readonly AutonomousSourcingPersonaAgentRejectCluster[] {
  return Object.freeze(
    clusters.flatMap((cluster) => {
      const hint = autonomousSourcingRejectReasonPersonaHints[cluster.reason];
      if (hint === null) return [];
      return [
        Object.freeze({
          direction: hint.direction,
          fields: Object.freeze([...hint.fields]),
          ofRejects: cluster.ofRejects,
          rejects: cluster.rejects,
          reason: cluster.reason,
        }),
      ];
    }),
  );
}

function agentInput(
  input: AutonomousSourcingPersonaInput,
): AutonomousSourcingPersonaAgentInput {
  return Object.freeze({
    feedback: Object.freeze({
      learnings: screenedLearnings(input.feedback.learnings),
      previousPersona: screenedPreviousPersona(input.feedback.previousPersona),
      rejectClusters: withHints(input.feedback.rejectClusters),
    }),
    roleBrain: Object.freeze({
      locationRule: withoutProtectedItems(input.roleBrain.locationRule),
      mustHave: withoutProtectedItems(input.roleBrain.mustHave),
      seniority: withoutProtectedItems(input.roleBrain.seniority),
      targetBackground: withoutProtectedItems(input.roleBrain.targetBackground),
    }),
    roleTitle: input.roleTitle,
    targetCompany: input.targetCompany,
  });
}

type SettledAttempt = Pick<
  CompleteAutonomousSourcingPersonaCommand,
  | "cost"
  | "errorCode"
  | "inputTokenCount"
  | "outcome"
  | "outputTokenCount"
  | "persona"
>;

function judgeAttempt(
  agentOutcome: AutonomousSourcingPersonaAgentOutcome,
  admitted: Extract<
    BeginAutonomousSourcingPersonaPortResult,
    { outcome: "admitted" }
  >,
  clock: AiRunClock,
): SettledAttempt {
  if (agentOutcome.outcome === "failed") {
    const cost = priceOpenAiRun(admitted.model, null, clock);
    if (agentOutcome.errorCode === "persona_output_invalid") {
      return {
        cost,
        errorCode: null,
        inputTokenCount: 0,
        outcome: "output_invalid",
        outputTokenCount: 0,
        persona: null,
      };
    }
    return {
      cost,
      errorCode: agentOutcome.errorCode,
      inputTokenCount: 0,
      outcome: agentUnavailableCodes.has(agentOutcome.errorCode)
        ? "agent_unavailable"
        : "provider_failed",
      outputTokenCount: 0,
      persona: null,
    };
  }
  const cost = priceOpenAiRun(admitted.model, agentOutcome.usage, clock);
  const tokens = {
    inputTokenCount: agentOutcome.inputTokenCount,
    outputTokenCount: agentOutcome.outputTokenCount,
  };
  const parsed = autonomousSourcingPersonaAgentOutputSchema.safeParse(
    agentOutcome.output,
  );
  if (!parsed.success) {
    return {
      ...tokens,
      cost,
      errorCode: null,
      outcome: "output_invalid",
      persona: null,
    };
  }
  // Age and gender are refused in code; the persona never reaches a door.
  if (
    autonomousSourcingPersonaProtectedAttributeFindings(parsed.data).length > 0
  ) {
    return {
      ...tokens,
      cost,
      errorCode: null,
      outcome: "protected_attribute",
      persona: null,
    };
  }
  // The band of the pinned Role Brain version narrows what the model proposed.
  // A draft left with no title is as unusable as one that failed the schema.
  const clamped = applySeniorityBandToPersonaDraft(
    parsed.data,
    admitted.seniorityBand,
  );
  if (clamped.titles.length === 0) {
    return {
      ...tokens,
      cost,
      errorCode: null,
      outcome: "output_invalid",
      persona: null,
    };
  }
  return {
    ...tokens,
    cost,
    errorCode: null,
    outcome: "succeeded",
    persona: completeAutonomousSourcingPersona(clamped, admitted.target),
  };
}

/**
 * Writes the personas one claim lists, a company at a time, and ends with the
 * claim released so the next step claims cleanly. It never finalizes the cycle.
 * The claim token stays inside this step.
 *
 * Each company gets at most two attempts: output that does not match the
 * persona shape, that leaves no title inside the Role's seniority band, or that
 * mentions age or gender, is retried once and then the company is skipped for
 * the cycle with its reason. A stop outcome (switch off, Role inactive, a cap, the prompt switched off) or an agent that is not
 * configured or not allowed ends the stage and leaves the rest waiting. A throw
 * from the complete door propagates: the attempt stays drafting, and the next
 * claim after the lease settles it as interrupted.
 */
export async function runAutonomousSourcingPersonaStep(
  dependencies: AutonomousSourcingPersonaStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingPersonaStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const clock = dependencies.clock ?? systemAiRunClock;
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;

  const claim = await doors.claimAutonomousSourcingPersonaStage(
    command.cycleId,
  );
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  let attempts = 0;
  let drafted = 0;
  let skipped = 0;
  let settled = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let yielded = false;

  companies: for (const pending of claim.pending) {
    for (
      let attempt = pending.attemptCount;
      attempt < maximumAttempts;
      attempt += 1
    ) {
      if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
        yielded = true;
        break companies;
      }

      const begun = await doors.beginAutonomousSourcingPersona({
        claimToken: claim.claimToken,
        cyclePersonaId: pending.cyclePersonaId,
        cycleId: command.cycleId,
      });
      if (begun.outcome === "already_settled") {
        settled += 1;
        continue companies;
      }
      if (isStopOutcome(begun.outcome)) {
        stopReason = stopOutcomeReasons[begun.outcome];
        break companies;
      }
      if (begun.outcome !== "admitted") return stepResult("stale");

      let agentOutcome: AutonomousSourcingPersonaAgentOutcome;
      try {
        agentOutcome = await dependencies.agent.draftPersona({
          input: agentInput(begun.input),
          jsonSchema: begun.jsonSchema,
          model: begun.model,
          promptTemplate: begun.promptTemplate,
          reasoningEffort: begun.reasoningEffort,
        });
      } catch {
        agentOutcome = {
          errorCode: "provider_unknown_failure",
          outcome: "failed",
          retryable: false,
        };
      }
      attempts += 1;

      const judged = judgeAttempt(agentOutcome, begun, clock);
      const completed = await doors.completeAutonomousSourcingPersona({
        ...judged,
        aiRunId: begun.aiRunId,
        cost: judged.cost,
      });
      if (
        completed.outcome !== "recorded" &&
        completed.outcome !== "replayed"
      ) {
        if (completed.outcome === "stale") return stepResult("stale");
        // The call was paid and the answer cannot be kept, so retrying the
        // step must not send the company again as the same attempt: the
        // attempt stays drafting until its lease lapses.
        throw new Error("autonomous_sourcing_persona_complete_refused");
      }

      if (judged.outcome === "agent_unavailable") {
        stopReason = "persona_agent_unavailable";
        break companies;
      }
      if (completed.rowStatus === "ready") {
        drafted += 1;
        settled += 1;
        continue companies;
      }
      if (completed.rowStatus === "skipped") {
        skipped += 1;
        settled += 1;
        continue companies;
      }
      // Still pending: the company has an attempt left, so it is tried at once.
    }
  }

  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (released.outcome !== "released") return stepResult("stale");

  const remaining = claim.pending.length - settled;
  return stepResult(
    yielded && remaining > 0 && stopReason === null
      ? "personas_yielded"
      : "personas_done",
    { attempts, drafted, pending: remaining, skipped, stopReason },
  );
}
