/**
 * PRO-647. One run of the learning agent. After a batch of Member decisions the
 * agent reads them beside the Role's current learnings and drafts the Role's next
 * learnings version. The model call is the one paid side effect, so the order
 * around it is fixed: persist the intent (the begin door writes the AI run), call,
 * then persist what it cost and returned (the record or the complete door). A
 * crash between the two leaves the intent behind, and the next claim settles it
 * as interrupted instead of sending the Role's decisions again as the same
 * attempt.
 *
 * Code, not the prompt, decides what reaches the model and what comes back. The
 * agent is given refs (`d12`, `l3`), the decisions' outcomes, picks and a masked,
 * cut note, and the target company's name and group. It is never given a
 * profile, a person's name, a title or the judge's reason. An answer is read line
 * by line: a line that cites fewer than three decisions, cites decisions that
 * disagree, mentions a protected attribute or personal data, repeats a Member's
 * line or a line a Member deleted, or does not fit the limit, is dropped and
 * counted; the rest of a paid answer stands. Text is never repaired.
 *
 * Two versions of the prompt run through the same step. Version 1 reads the request above and
 * its answer is turned into the shape the completion door takes; version 2 also reads which
 * persona found each person and may tag a lesson with one (`./autonomous-sourcing/persona-learnings.ts`).
 * Either way the database chooses the examples and drops a line that names a person of the run's
 * decisions: names are held only there, so this code counts what the door reports.
 *
 * Decisions, notes and lines live inside a step: step results carry identifiers,
 * codes and counts only, and nothing here logs a line or a note.
 */

import {
  autonomousSourcingLearningAgentLimits,
  autonomousSourcingLearningAgentOutputSchema,
  autonomousSourcingLearningsUpdateRequestedEnvelopeSchema,
  autonomousSourcingTextMentionsProtectedAttribute,
} from "@provena/contracts";
import {
  autonomousSourcingLearningDismissedLinesMaximum,
  autonomousSourcingLearningLineMaxLength,
  checkAutonomousSourcingLearningCitations,
  findPersonalDataMatches,
  normalizeAutonomousSourcingLearningLine,
  type AiRunCost,
  type AutonomousSourcingLearningExampleKind,
  type AutonomousSourcingLearningOriginKind,
  type AutonomousSourcingLearningPromptVersion,
  type AutonomousSourcingLearningRunErrorCode,
  type AutonomousSourcingLearningRunTriggerKind,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingVerdict,
  type ModelUsage,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import {
  autonomousSourcingLearningInputLimits,
  brainTexts,
  comparable,
  cut,
  decisionRef,
  lineRef,
  masked,
  maskedNote,
  refNumber,
  sendable,
} from "./autonomous-sourcing/learning-screening.ts";
import {
  buildAutonomousSourcingPersonaLearningRequest,
  resolveAutonomousSourcingPersonaLearningAnswer,
  toAutonomousSourcingLearningCompletion,
  type AutonomousSourcingLearningCompletionAnswer,
  type AutonomousSourcingLearningCompletionCounts,
  type AutonomousSourcingPersonaLearningAgentRequest,
  type AutonomousSourcingPersonaLearningContext,
  type ResolveAutonomousSourcingLearningCompletionResult,
} from "./autonomous-sourcing/persona-learnings.ts";

export { autonomousSourcingLearningInputLimits };
const inputLimits = autonomousSourcingLearningInputLimits;

// ---------------------------------------------------------------------------
// What the door loads, what the agent is given
// ---------------------------------------------------------------------------

/** What the Role's Brain says, as the stored text of each item, not yet masked. */
export type AutonomousSourcingLearningBrainContext = Readonly<{
  antiPatterns: readonly string[];
  locationRule: readonly string[];
  mustHaves: readonly string[];
  niceToHaves: readonly string[];
  seniority: readonly string[];
  targetBackgrounds: readonly string[];
}>;

/**
 * What the begin door loads for one attempt: the stored text of the pinned
 * inputs, not yet masked or screened. `number` is the position the door numbered
 * a decision or a line with, so a ref the agent writes maps back to one row.
 * Nothing here is a profile, a title, a person's name or a judge's reason.
 */
export type AutonomousSourcingLearningContext = Readonly<{
  roleBrain: AutonomousSourcingLearningBrainContext;
  /** The base version's lines in order; `number` is the ordinal plus one. */
  lines: readonly Readonly<{
    number: number;
    origin: AutonomousSourcingLearningOriginKind;
    text: string;
  }>[];
  /** The lines Members deleted, newest first, at most 30. */
  dismissedLines: readonly string[];
  /** The snapshot, newest decision first; `number` is its position from 1. */
  decisions: readonly Readonly<{
    number: number;
    decision: AutonomousSourcingReviewDecision;
    judgeVerdict: AutonomousSourcingVerdict | null;
    kind: AutonomousSourcingLearningExampleKind;
    quickPicks: readonly AutonomousSourcingReviewReasonCode[];
    /** Member-typed free text; it can name people. */
    note: string | null;
    targetCompany: Readonly<{ name: string; group: string }> | null;
  }>[];
  limits: Readonly<{
    /** The most lines a version holds, Member lines included. */
    lines: number;
    examples: number;
    /** How many of the base version's lines are a Member's, kept by the door. */
    humanLines: number;
  }>;
}>;

/** The stored prompt version the begin door loaded: nothing here is a constant. */
export type AutonomousSourcingLearningPrompt = Readonly<{
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

/**
 * The model's view: every string masked and cut, short refs instead of ids, and
 * nothing a screen refused. `maxLines` is how many lines the agent may write, the
 * policy limit less the lines a Member wrote, which code keeps whatever the agent
 * says.
 */
export type AutonomousSourcingLearningInput = Readonly<{
  roleBrain: AutonomousSourcingLearningBrainContext;
  /** `l1`, `l2` and so on; a `human` line is kept as it is and is not rewritten. */
  currentLines: readonly Readonly<{
    ref: string;
    origin: AutonomousSourcingLearningOriginKind;
    text: string;
  }>[];
  dismissedLines: readonly string[];
  /** `d1`, `d2` and so on, newest first. */
  decisions: readonly Readonly<{
    ref: string;
    outcome: AutonomousSourcingReviewDecision;
    judgeVerdict: AutonomousSourcingVerdict | null;
    kind: AutonomousSourcingLearningExampleKind;
    quickPicks: readonly AutonomousSourcingReviewReasonCode[];
    note: string | null;
    targetCompany: Readonly<{ name: string; group: string }> | null;
  }>[];
  limits: Readonly<{ maxExamples: number; maxLines: number }>;
}>;

/** The first version of the request: what the learning replay builds, and prompt version 1 reads. */
export type AutonomousSourcingLearningAgentRequestV1 = Readonly<{
  inputVersion: 1;
  input: AutonomousSourcingLearningInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
}>;

/**
 * What an adapter is asked to send: the first version's input, or the persona-aware one prompt
 * version 2 reads. `inputVersion` says which, so an adapter never guesses from the keys.
 */
export type AutonomousSourcingLearningAgentRequest =
  | AutonomousSourcingLearningAgentRequestV1
  | AutonomousSourcingPersonaLearningAgentRequest;

/**
 * Every code an attempt may fail with. The provider codes are the triage
 * classifier's taxonomy, so one OpenAI failure mapping serves every adapter.
 * `provider_incomplete` is a response the provider cut off: it was paid for and
 * decided nothing.
 */
export const autonomousSourcingLearningAgentFailureCodes = Object.freeze([
  "configuration_unavailable",
  "learning_output_invalid",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const);

export type AutonomousSourcingLearningAgentFailureCode =
  (typeof autonomousSourcingLearningAgentFailureCodes)[number];

/**
 * `output` is unknown because the adapter is not trusted to have validated it:
 * the attempt resolves it against the contract, and a rejection is invalid
 * output, never repaired.
 */
export type AutonomousSourcingLearningAgentOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the attempt prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingLearningAgentFailureCode;
      /** What a response that reached us measured, so its cost is never lost. */
      inputTokenCount?: number;
      outcome: "failed";
      outputTokenCount?: number;
      retryable: boolean;
      usage?: ModelUsage | null;
    }>;

export interface AutonomousSourcingLearningAgentPort {
  readonly draftLearnings: (
    request: AutonomousSourcingLearningAgentRequest,
  ) => Promise<AutonomousSourcingLearningAgentOutcome>;
}

// ---------------------------------------------------------------------------
// What the agent is given: screening, masking and limits
// ---------------------------------------------------------------------------

export type AutonomousSourcingLearningMapping = Readonly<{
  /** Each ref the agent was shown, with the decision it stands for. */
  decisions: ReadonlyMap<
    string,
    Readonly<{
      number: number;
      outcome: AutonomousSourcingReviewDecision;
      kind: AutonomousSourcingLearningExampleKind;
    }>
  >;
  /** The current lines the agent was shown, by ref. */
  lines: ReadonlyMap<
    string,
    Readonly<{ number: number; origin: AutonomousSourcingLearningOriginKind }>
  >;
  /** Normalised, lower-cased text of every Member line the agent was shown. */
  humanTexts: ReadonlySet<string>;
  dismissedTexts: ReadonlySet<string>;
  maxExamples: number;
  /** How many lines the agent may write. */
  maxLines: number;
}>;

/**
 * The request for one attempt and the map back from its short refs. The stored
 * template, schema, model and effort pass through untouched.
 */
export function buildAutonomousSourcingLearningRequest(
  prompt: AutonomousSourcingLearningPrompt,
  context: AutonomousSourcingLearningContext,
): Readonly<{
  request: AutonomousSourcingLearningAgentRequestV1;
  mapping: AutonomousSourcingLearningMapping;
}> {
  const brain = context.roleBrain;

  const lines = context.lines
    .filter((line) => sendable(line.text))
    .map((line) =>
      Object.freeze({
        number: line.number,
        origin: line.origin,
        ref: lineRef(line.number),
        text: masked(line.text, inputLimits.lineLength),
      }),
    );
  const dismissedLines = context.dismissedLines
    .filter(sendable)
    .slice(0, autonomousSourcingLearningDismissedLinesMaximum)
    .map((line) => masked(line, inputLimits.lineLength));

  const decisions = context.decisions.map((decision) => {
    const note =
      decision.note === null ||
      autonomousSourcingTextMentionsProtectedAttribute(decision.note)
        ? null
        : maskedNote(decision.note);
    return Object.freeze({
      judgeVerdict: decision.judgeVerdict,
      kind: decision.kind,
      note,
      number: decision.number,
      outcome: decision.decision,
      quickPicks: Object.freeze([...decision.quickPicks]),
      ref: decisionRef(decision.number),
      targetCompany:
        decision.targetCompany === null
          ? null
          : Object.freeze({
              group: cut(decision.targetCompany.group, inputLimits.groupLength),
              name: masked(
                decision.targetCompany.name,
                inputLimits.companyNameLength,
              ),
            }),
    });
  });

  const maxLines = Math.max(
    0,
    Math.min(
      context.limits.lines - context.limits.humanLines,
      autonomousSourcingLearningAgentLimits.linesMaximum,
    ),
  );
  const maxExamples = Math.max(
    0,
    Math.min(
      context.limits.examples,
      autonomousSourcingLearningAgentLimits.examplesMaximum,
    ),
  );

  return Object.freeze({
    mapping: Object.freeze({
      decisions: new Map(
        decisions.map((decision) => [
          decision.ref,
          Object.freeze({
            kind: decision.kind,
            number: decision.number,
            outcome: decision.outcome,
          }),
        ]),
      ),
      dismissedTexts: new Set(dismissedLines.map(comparable)),
      humanTexts: new Set(
        lines
          .filter((line) => line.origin === "human")
          .map((line) => comparable(line.text)),
      ),
      lines: new Map(
        lines.map((line) => [
          line.ref,
          Object.freeze({ number: line.number, origin: line.origin }),
        ]),
      ),
      maxExamples,
      maxLines,
    }),
    request: Object.freeze({
      input: Object.freeze({
        currentLines: Object.freeze(
          lines.map((line) =>
            Object.freeze({
              origin: line.origin,
              ref: line.ref,
              text: line.text,
            }),
          ),
        ),
        decisions: Object.freeze(
          decisions.map((decision) =>
            Object.freeze({
              judgeVerdict: decision.judgeVerdict,
              kind: decision.kind,
              note: decision.note,
              outcome: decision.outcome,
              quickPicks: decision.quickPicks,
              ref: decision.ref,
              targetCompany: decision.targetCompany,
            }),
          ),
        ),
        dismissedLines: Object.freeze(dismissedLines),
        limits: Object.freeze({ maxExamples, maxLines }),
        roleBrain: Object.freeze({
          antiPatterns: brainTexts(brain.antiPatterns),
          locationRule: brainTexts(brain.locationRule),
          mustHaves: brainTexts(brain.mustHaves),
          niceToHaves: brainTexts(brain.niceToHaves),
          seniority: brainTexts(brain.seniority),
          targetBackgrounds: brainTexts(brain.targetBackgrounds),
        }),
      }),
      inputVersion: 1 as const,
      jsonSchema: prompt.jsonSchema,
      model: prompt.model,
      promptTemplate: prompt.promptTemplate,
      reasoningEffort: prompt.reasoningEffort,
    }),
  });
}

// ---------------------------------------------------------------------------
// What the agent returned
// ---------------------------------------------------------------------------

/** What code dropped from a paid answer, and what it filled, as counts. */
export type AutonomousSourcingLearningAnswerCounts = Readonly<{
  /** A line that cites fewer than three sent decisions. */
  droppedUncited: number;
  /** A line whose cited decisions do not all have the same outcome. */
  droppedMixedOutcome: number;
  /** A line that mentions a protected attribute. */
  droppedProtected: number;
  /** A line that holds an email, a link, a phone number or a credential. */
  droppedPersonalData: number;
  /** A line that repeats, or rewrites, a Member's line or another kept line. */
  droppedDuplicate: number;
  /** A line a Member deleted. */
  droppedDismissed: number;
  /** A line that did not fit the limit. */
  droppedOverLimit: number;
  /** Examples the code added so every kind of decision sent has one. */
  examplesFilled: number;
}>;

/** An answer that passed every check, with its refs as the door's numbers. */
export type AutonomousSourcingLearningAnswer = Readonly<{
  lines: readonly Readonly<{
    /** The number of the agent line this rewrites, or null for a new line. */
    basedOnLine: number | null;
    decisions: readonly number[];
    text: string;
  }>[];
  /** Decision numbers, in the order the examples are kept. */
  examples: readonly number[];
}>;

export type ResolveAutonomousSourcingLearningAnswerResult =
  | Readonly<{
      answer: AutonomousSourcingLearningAnswer;
      counts: AutonomousSourcingLearningAnswerCounts;
      outcome: "resolved";
    }>
  | Readonly<{ outcome: "invalid" }>;

/**
 * The answer as the code will use it, or `invalid`. Lines that are not usable are
 * dropped and counted, never reworded; nothing here throws on model text, and
 * neither the result nor its counts carry any of it. A line that names an unknown
 * line, or one an earlier line already rewrites, is kept as a new line.
 */
export function resolveAutonomousSourcingLearningAnswer(
  output: unknown,
  mapping: AutonomousSourcingLearningMapping,
): ResolveAutonomousSourcingLearningAnswerResult {
  const parsed = autonomousSourcingLearningAgentOutputSchema.safeParse(output);
  if (!parsed.success) return Object.freeze({ outcome: "invalid" });

  const outcomes = new Map(
    Array.from(mapping.decisions, ([ref, decision]) => [ref, decision.outcome]),
  );
  const counts = {
    droppedDismissed: 0,
    droppedDuplicate: 0,
    droppedMixedOutcome: 0,
    droppedOverLimit: 0,
    droppedPersonalData: 0,
    droppedProtected: 0,
    droppedUncited: 0,
    examplesFilled: 0,
  };
  const kept: {
    basedOnLine: number | null;
    decisions: readonly number[];
    text: string;
  }[] = [];
  const keptTexts = new Set<string>();
  const rewritten = new Set<number>();

  for (const line of parsed.data.lines) {
    const text = normalizeAutonomousSourcingLearningLine(line.text);
    // A line with no text was not a line: the answer is not readable.
    if (text === "") return Object.freeze({ outcome: "invalid" });
    if (Array.from(text).length > autonomousSourcingLearningLineMaxLength) {
      counts.droppedOverLimit += 1;
      continue;
    }
    const citation = checkAutonomousSourcingLearningCitations(
      line.decisionRefs,
      outcomes,
    );
    if (citation.outcome === "too_few") {
      counts.droppedUncited += 1;
      continue;
    }
    if (citation.outcome === "mixed_outcomes") {
      counts.droppedMixedOutcome += 1;
      continue;
    }
    if (autonomousSourcingTextMentionsProtectedAttribute(text)) {
      counts.droppedProtected += 1;
      continue;
    }
    if (findPersonalDataMatches(text).length > 0) {
      counts.droppedPersonalData += 1;
      continue;
    }

    const base =
      line.basedOnLineRef === null
        ? undefined
        : mapping.lines.get(line.basedOnLineRef);
    const key = text.toLowerCase();
    if (
      base?.origin === "human" ||
      mapping.humanTexts.has(key) ||
      keptTexts.has(key)
    ) {
      counts.droppedDuplicate += 1;
      continue;
    }
    if (mapping.dismissedTexts.has(key)) {
      counts.droppedDismissed += 1;
      continue;
    }
    if (kept.length >= mapping.maxLines) {
      counts.droppedOverLimit += 1;
      continue;
    }

    const basedOnLine =
      base !== undefined && !rewritten.has(base.number) ? base.number : null;
    if (basedOnLine !== null) rewritten.add(basedOnLine);
    keptTexts.add(key);
    kept.push({
      basedOnLine,
      decisions: citation.refs.map(refNumber),
      text,
    });
  }

  const examples: string[] = [];
  for (const { decisionRef: ref } of parsed.data.examples) {
    if (
      mapping.decisions.has(ref) &&
      !examples.includes(ref) &&
      examples.length < mapping.maxExamples
    ) {
      examples.push(ref);
    }
  }
  counts.examplesFilled = fillExampleKinds(examples, mapping);

  return Object.freeze({
    answer: Object.freeze({
      examples: Object.freeze(examples.map(refNumber)),
      lines: Object.freeze(kept.map((line) => Object.freeze(line))),
    }),
    counts: Object.freeze(counts),
    outcome: "resolved",
  });
}

/**
 * Makes sure every kind of decision the agent was shown has an example, as far as
 * the limit allows: a missing kind takes the most recent decision of that kind,
 * and when the list is full it takes the place of the last pick whose kind
 * another pick also covers. Returns how many it filled. Mutates `picks`.
 */
function fillExampleKinds(
  picks: string[],
  mapping: AutonomousSourcingLearningMapping,
): number {
  const kindOf = (ref: string) => mapping.decisions.get(ref)?.kind;
  const present = new Set(
    Array.from(mapping.decisions.values(), (decision) => decision.kind),
  );
  const required = Math.min(present.size, mapping.maxExamples);
  let filled = 0;
  for (const kind of present) {
    const covered = new Set(picks.map(kindOf));
    if (covered.size >= required) break;
    if (covered.has(kind)) continue;
    // The door numbers decisions newest first, so the lowest number is the most
    // recent decision of the kind.
    let newest: string | null = null;
    for (const [ref, decision] of mapping.decisions) {
      if (decision.kind !== kind) continue;
      if (newest === null || decision.number < refNumber(newest)) newest = ref;
    }
    if (newest === null) continue;
    if (picks.length < mapping.maxExamples) {
      picks.push(newest);
      filled += 1;
      continue;
    }
    let replace = -1;
    for (let index = picks.length - 1; index >= 0; index -= 1) {
      const sameKind = picks.filter(
        (pick) => kindOf(pick) === kindOf(picks[index]!),
      );
      if (sameKind.length > 1) {
        replace = index;
        break;
      }
    }
    if (replace === -1) continue;
    picks[replace] = newest;
    filled += 1;
  }
  return filled;
}

// ---------------------------------------------------------------------------
// The doors' answers
// ---------------------------------------------------------------------------

export type EnqueuedAutonomousSourcingLearningRun = Readonly<{
  runId: string;
  outboxEventId: string;
  roleId: string;
  triggerKind: AutonomousSourcingLearningRunTriggerKind;
}>;

export type ClaimAutonomousSourcingLearningRunPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      /** Paid attempts already made, 0 to 2. */
      attemptCount: number;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/** The refusals that end a run before the agent is called. */
export type AutonomousSourcingLearningRunRefusal = Extract<
  AutonomousSourcingLearningRunErrorCode,
  | "not_enabled"
  | "role_inactive"
  | "role_brain_not_approved"
  | "prompt_unavailable"
  | "monthly_cap_reached"
  | "no_decisions"
>;

export type BeginAutonomousSourcingLearningAttemptPortResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      /** Which version of the prompt the door loaded: it decides which request is built. */
      promptVersionNumber: AutonomousSourcingLearningPromptVersion;
      prompt: AutonomousSourcingLearningPrompt;
      /** The first version's context and the personas and facts the persona-aware one adds. */
      context: AutonomousSourcingPersonaLearningContext;
    }>
  | Readonly<{
      outcome:
        | AutonomousSourcingLearningRunRefusal
        | "attempts_exhausted"
        | "stale"
        | "invalid_request"
        | "not_found";
    }>;

/** The codes a provider failure may carry when the record door settles it. */
export type AutonomousSourcingLearningProviderFailureCode = Extract<
  AutonomousSourcingLearningRunErrorCode,
  | "configuration_unavailable"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_incomplete"
  | "provider_permission_denied"
  | "provider_rate_limited"
  | "provider_refused"
  | "provider_timeout"
  | "provider_unavailable"
  | "provider_unknown_failure"
>;

export type RecordAutonomousSourcingLearningAttemptCommand = Readonly<{
  runId: string;
  aiRunId: string;
  outcome: "output_invalid" | "provider_failed" | "agent_unavailable";
  /** Set for `provider_failed` and `agent_unavailable` only. */
  errorCode: AutonomousSourcingLearningProviderFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type RecordAutonomousSourcingLearningAttemptPortResult =
  /** The attempt was settled and the run may draft again. */
  | Readonly<{ outcome: "retry" }>
  | Readonly<{
      outcome: "failed";
      errorCode: AutonomousSourcingLearningRunErrorCode;
    }>
  | Readonly<{
      outcome: "replayed" | "stale" | "invalid_request" | "not_found";
    }>;

export type CompleteAutonomousSourcingLearningRunCommand = Readonly<{
  runId: string;
  claimToken: string;
  aiRunId: string;
  answer: AutonomousSourcingLearningCompletionAnswer;
  counts: AutonomousSourcingLearningCompletionCounts;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type CompleteAutonomousSourcingLearningRunPortResult =
  | Readonly<{
      outcome: "completed";
      versionId: string;
      humanLinesKept: number;
      linesWritten: number;
      examplesWritten: number;
      /** Agent lines the database dropped because they named a person of the run's decisions. */
      droppedNamedPerson: number;
    }>
  /** A Member's save moved the learnings first: nothing was written. */
  | Readonly<{ outcome: "superseded" }>
  /** The database would not keep the answer, and ended the run. */
  | Readonly<{ outcome: "completion_refused" }>
  | Readonly<{
      outcome: "replayed" | "stale" | "invalid_request" | "not_found";
    }>;

export type FailAutonomousSourcingLearningRunPortResult = Readonly<{
  outcome: "failed" | "replayed" | "stale" | "invalid_request" | "not_found";
}>;

export type DeadLetterAutonomousSourcingLearningRunPortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

/** The reasons a worker may give when it fails a run. */
export type AutonomousSourcingLearningRunFailureCode = Extract<
  AutonomousSourcingLearningRunErrorCode,
  AutonomousSourcingLearningRunRefusal | "attempt_interrupted"
>;

export interface AutonomousSourcingLearningRunWorkerPort {
  enqueueDueAutonomousSourcingLearningRuns: (
    command: Readonly<{ batchSize: number; correlationId: string }>,
  ) => Promise<readonly EnqueuedAutonomousSourcingLearningRun[]>;
  claimAutonomousSourcingLearningRun: (
    runId: string,
  ) => Promise<ClaimAutonomousSourcingLearningRunPortResult>;
  beginAutonomousSourcingLearningAttempt: (
    command: Readonly<{ runId: string; claimToken: string }>,
  ) => Promise<BeginAutonomousSourcingLearningAttemptPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingLearningAttempt: (
    command: RecordAutonomousSourcingLearningAttemptCommand,
  ) => Promise<RecordAutonomousSourcingLearningAttemptPortResult>;
  /** The cost is settled whatever the claim; the version needs the claim. */
  completeAutonomousSourcingLearningRun: (
    command: CompleteAutonomousSourcingLearningRunCommand,
  ) => Promise<CompleteAutonomousSourcingLearningRunPortResult>;
  failAutonomousSourcingLearningRun: (
    command: Readonly<{
      runId: string;
      claimToken: string;
      errorCode: AutonomousSourcingLearningRunFailureCode;
    }>,
  ) => Promise<FailAutonomousSourcingLearningRunPortResult>;
  deadLetterAutonomousSourcingLearningRun: (
    runId: string,
  ) => Promise<DeadLetterAutonomousSourcingLearningRunPortResult>;
}

// ---------------------------------------------------------------------------
// The attempt
// ---------------------------------------------------------------------------

export type AutonomousSourcingLearningAttemptStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingLearningRunWorkerPort,
    | "beginAutonomousSourcingLearningAttempt"
    | "claimAutonomousSourcingLearningRun"
    | "completeAutonomousSourcingLearningRun"
    | "failAutonomousSourcingLearningRun"
    | "recordAutonomousSourcingLearningAttempt"
  >;
  agent: AutonomousSourcingLearningAgentPort;
  clock?: AiRunClock;
}>;

export type AutonomousSourcingLearningAttemptStepResult = Readonly<{
  /**
   * `completed`: a version was written. `superseded`: a Member's save moved the
   * learnings first. `retry`: the answer was invalid and the run may draft once
   * more. `failed`: the run ended with `errorCode`. `busy`, `stale` and
   * `not_found` leave the run as it is.
   */
  outcome:
    | "completed"
    | "superseded"
    | "retry"
    | "failed"
    | "busy"
    | "stale"
    | "not_found";
  errorCode: AutonomousSourcingLearningRunErrorCode | null;
  /** Whether this step called the agent. */
  agentCalled: boolean;
  /** What code dropped, filled and wrote: counts only. */
  counts: Readonly<
    Partial<AutonomousSourcingLearningCompletionCounts> & {
      droppedNamedPerson?: number;
      examplesWritten?: number;
      humanLinesKept?: number;
      linesWritten?: number;
    }
  > | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function attemptResult(
  outcome: AutonomousSourcingLearningAttemptStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingLearningAttemptStepResult, "outcome">
  > = {},
): AutonomousSourcingLearningAttemptStepResult {
  return Object.freeze({
    agentCalled: false,
    counts: null,
    errorCode: null,
    retryAt: null,
    ...fields,
    outcome,
  });
}

const agentUnavailableCodes: ReadonlySet<AutonomousSourcingLearningAgentFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

type SettledAttempt =
  | Readonly<{
      kind: "record";
      command: Omit<
        RecordAutonomousSourcingLearningAttemptCommand,
        "aiRunId" | "runId"
      >;
    }>
  | Readonly<{
      kind: "complete";
      command: Omit<
        CompleteAutonomousSourcingLearningRunCommand,
        "aiRunId" | "claimToken" | "runId"
      >;
    }>;

/**
 * What to settle for one agent outcome. A call is priced from the usage it
 * reported whether it answered or failed after a paid response: usage the
 * provider returned is never dropped, and a call with none is never given an
 * amount, so the door charges the reserve.
 */
function judgeAttempt(
  agentOutcome: AutonomousSourcingLearningAgentOutcome,
  resolve: (
    output: unknown,
  ) => ResolveAutonomousSourcingLearningCompletionResult,
  model: string,
  clock: AiRunClock,
): SettledAttempt {
  const cost = priceOpenAiRun(model, agentOutcome.usage ?? null, clock);
  const tokens = {
    inputTokenCount: agentOutcome.inputTokenCount ?? 0,
    outputTokenCount: agentOutcome.outputTokenCount ?? 0,
  };
  if (agentOutcome.outcome === "failed") {
    const code = agentOutcome.errorCode;
    if (code === "learning_output_invalid") {
      return {
        command: {
          ...tokens,
          cost,
          errorCode: null,
          outcome: "output_invalid",
        },
        kind: "record",
      };
    }
    return {
      command: {
        ...tokens,
        cost,
        errorCode: code,
        outcome: agentUnavailableCodes.has(code)
          ? "agent_unavailable"
          : "provider_failed",
      },
      kind: "record",
    };
  }
  const resolved = resolve(agentOutcome.output);
  if (resolved.outcome === "invalid") {
    return {
      command: { ...tokens, cost, errorCode: null, outcome: "output_invalid" },
      kind: "record",
    };
  }
  return {
    command: {
      ...tokens,
      answer: resolved.answer,
      cost,
      counts: resolved.counts,
    },
    kind: "complete",
  };
}

/**
 * One attempt of one claim of the run: claim, begin, call, resolve, then settle
 * with the complete or the record door. The claim token, the decisions and the
 * answer stay inside this step. An attempt a crash left open was charged the
 * reserve by the claim and is never sent again, and a run that has made two paid
 * calls makes no third. A refusal before the call (the prompt is off, the switch
 * is off, the cap is reached, nothing was decided) fails the run at no cost. A
 * throw from a settling door propagates: the AI run stays processing, and the
 * next claim after the lease settles it as interrupted instead of calling again.
 */
export async function runAutonomousSourcingLearningAttemptStep(
  dependencies: AutonomousSourcingLearningAttemptStepDependencies,
  command: Readonly<{ runId: string }>,
): Promise<AutonomousSourcingLearningAttemptStepResult> {
  const { doors } = dependencies;
  const clock = dependencies.clock ?? systemAiRunClock;

  const claim = await doors.claimAutonomousSourcingLearningRun(command.runId);
  if (claim.outcome === "busy") {
    return attemptResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return attemptResult(claim.outcome);

  const fail = async (
    errorCode: AutonomousSourcingLearningRunFailureCode,
  ): Promise<AutonomousSourcingLearningAttemptStepResult> => {
    const failed = await doors.failAutonomousSourcingLearningRun({
      claimToken: claim.claimToken,
      errorCode,
      runId: command.runId,
    });
    if (failed.outcome !== "failed" && failed.outcome !== "replayed") {
      return attemptResult("stale");
    }
    return attemptResult("failed", { errorCode });
  };

  const begun = await doors.beginAutonomousSourcingLearningAttempt({
    claimToken: claim.claimToken,
    runId: command.runId,
  });
  if (begun.outcome !== "admitted") {
    switch (begun.outcome) {
      case "not_enabled":
      case "role_inactive":
      case "role_brain_not_approved":
      case "prompt_unavailable":
      case "monthly_cap_reached":
      case "no_decisions":
        return fail(begun.outcome);
      case "attempts_exhausted":
        // Both paid calls were made and the last was lost to a crash.
        return fail("attempt_interrupted");
      case "stale":
      case "invalid_request":
        return attemptResult("stale");
      case "not_found":
        return attemptResult("not_found");
    }
  }

  // Version 1 of the prompt reads the first request and answers with examples the database no longer
  // asks for, so its answer is turned into the completion door's shape. Version 2 reads the
  // persona-aware request. Both settle through the same door.
  let request: AutonomousSourcingLearningAgentRequest;
  let resolve: (
    output: unknown,
  ) => ResolveAutonomousSourcingLearningCompletionResult;
  if (begun.promptVersionNumber === 2) {
    const built = buildAutonomousSourcingPersonaLearningRequest(
      begun.prompt,
      begun.context,
    );
    request = built.request;
    resolve = (output) =>
      resolveAutonomousSourcingPersonaLearningAnswer(output, built.mapping);
  } else {
    const built = buildAutonomousSourcingLearningRequest(
      begun.prompt,
      begun.context,
    );
    request = built.request;
    resolve = (output) => {
      const resolved = resolveAutonomousSourcingLearningAnswer(
        output,
        built.mapping,
      );
      return resolved.outcome === "invalid"
        ? Object.freeze({ outcome: "invalid" })
        : Object.freeze({
            outcome: "resolved",
            ...toAutonomousSourcingLearningCompletion(
              resolved.answer,
              resolved.counts,
            ),
          });
    };
  }
  let agentOutcome: AutonomousSourcingLearningAgentOutcome;
  try {
    agentOutcome = await dependencies.agent.draftLearnings(request);
  } catch {
    // The call may have been sent, so the attempt is settled as a failure the
    // door charges the reserve for, instead of left processing for a lease to
    // find.
    agentOutcome = {
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: false,
    };
  }

  const settled = judgeAttempt(
    agentOutcome,
    resolve,
    begun.prompt.model,
    clock,
  );

  if (settled.kind === "record") {
    const recorded = await doors.recordAutonomousSourcingLearningAttempt({
      ...settled.command,
      aiRunId: begun.aiRunId,
      runId: command.runId,
    });
    switch (recorded.outcome) {
      case "retry":
        return attemptResult("retry", { agentCalled: true });
      case "failed":
        return attemptResult("failed", {
          agentCalled: true,
          errorCode: recorded.errorCode,
        });
      case "replayed":
      case "stale":
        return attemptResult("stale", { agentCalled: true });
      case "not_found":
        return attemptResult("not_found", { agentCalled: true });
      case "invalid_request":
        // The call was paid and cannot be recorded, so retrying the step must
        // not call the agent again: the AI run stays processing until its lease
        // lapses.
        throw new Error("autonomous_sourcing_learning_record_refused");
    }
  }

  const completed = await doors.completeAutonomousSourcingLearningRun({
    ...settled.command,
    aiRunId: begun.aiRunId,
    claimToken: claim.claimToken,
    runId: command.runId,
  });
  const counts = settled.command.counts;
  switch (completed.outcome) {
    case "completed":
      return attemptResult("completed", {
        agentCalled: true,
        counts: {
          ...counts,
          droppedNamedPerson: completed.droppedNamedPerson,
          examplesWritten: completed.examplesWritten,
          humanLinesKept: completed.humanLinesKept,
          linesWritten: completed.linesWritten,
        },
      });
    case "superseded":
      return attemptResult("superseded", { agentCalled: true, counts });
    case "completion_refused":
      return attemptResult("failed", {
        agentCalled: true,
        counts,
        errorCode: "completion_refused",
      });
    case "replayed":
    case "stale":
      return attemptResult("stale", { agentCalled: true });
    case "not_found":
      return attemptResult("not_found", { agentCalled: true });
    case "invalid_request":
      throw new Error("autonomous_sourcing_learning_complete_refused");
  }
}

// ---------------------------------------------------------------------------
// The retries-exhausted state and the cron
// ---------------------------------------------------------------------------

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's run.
 */
export async function deadLetterAutonomousSourcingLearningRun(
  doors: Pick<
    AutonomousSourcingLearningRunWorkerPort,
    "deadLetterAutonomousSourcingLearningRun"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingLearningRunPortResult> {
  const original =
    autonomousSourcingLearningsUpdateRequestedEnvelopeSchema.safeParse(
      eventData,
    );
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingLearningRun(original.data.recordId);
}

/** The most runs one tick queues. */
export const autonomousSourcingLearningEnqueueBatchSize = 25;

/**
 * Queues one run for each Role that is due, at most a batch. The door decides
 * what is due, and queues nothing while the learning prompt is not active.
 */
export async function enqueueDueAutonomousSourcingLearningRuns(
  doors: Pick<
    AutonomousSourcingLearningRunWorkerPort,
    "enqueueDueAutonomousSourcingLearningRuns"
  >,
  command: Readonly<{ batchSize?: number; correlationId: string }>,
): Promise<Readonly<{ enqueuedCount: number }>> {
  const enqueued = await doors.enqueueDueAutonomousSourcingLearningRuns({
    batchSize: command.batchSize ?? autonomousSourcingLearningEnqueueBatchSize,
    correlationId: command.correlationId,
  });
  return Object.freeze({ enqueuedCount: enqueued.length });
}
