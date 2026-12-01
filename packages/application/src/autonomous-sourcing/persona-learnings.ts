/**
 * PRO-797. The persona-aware request and answer of the learning agent (prompt version 2). The agent
 * reads, for each decision, which persona found the person (its short ref and label), whether a
 * search at one company or a wider one did, the judge's verdict, how many must-haves the judge
 * inferred, the quick picks and a masked note, and may mark a lesson as being about one persona when
 * every decision it cites was found by that persona. It is never given a profile, a person's name, a
 * title, the judge's reason or a willingness read, and it no longer picks examples: the completion
 * door chooses them.
 *
 * The first version's request and resolver stay as they were, so the learning replay keeps reading
 * them. `toAutonomousSourcingLearningCompletion` turns that version's answer into what the
 * persona-aware completion door takes, with no persona on any line.
 *
 * Text is never repaired and nothing here logs a line, a note or a label: results carry codes and
 * counts only. A name is checked by the completion door, which holds the people; this code cannot.
 */

import {
  autonomousSourcingLearningAgentLimits,
  autonomousSourcingPersonaLearningAgentOutputSchema,
  autonomousSourcingTextMentionsProtectedAttribute,
} from "@provena/contracts";
import {
  autonomousSourcingLearningCountKeys,
  autonomousSourcingLearningDismissedLinesMaximum,
  autonomousSourcingLearningLineMaxLength,
  checkAutonomousSourcingLearningCitations,
  findPersonalDataMatches,
  normalizeAutonomousSourcingLearningLine,
  type AutonomousSourcingLearningCountKey,
  type AutonomousSourcingLearningExampleKind,
  type AutonomousSourcingLearningOriginKind,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingVerdict,
} from "@provena/domain";

import type {
  AutonomousSourcingLearningAnswer,
  AutonomousSourcingLearningAnswerCounts,
  AutonomousSourcingLearningBrainContext,
  AutonomousSourcingLearningContext,
  AutonomousSourcingLearningPrompt,
} from "../autonomous-sourcing-learning-run.ts";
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
} from "./learning-screening.ts";

const inputLimits = autonomousSourcingLearningInputLimits;

/** The longest persona label the agent reads: the store keeps at most this many. */
export const autonomousSourcingPersonaLearningLabelLength = 80;

/** Where a search looked: at one target company, or at the wider market. */
export type AutonomousSourcingLearningSearchScope = "company" | "market";

/**
 * What the begin door loads for one persona-aware attempt: the first version's context and, for each
 * persona that found a person in the decisions, its number and current label, and on each decision the
 * persona that found the person. Nothing here is a profile, a title, a name, a judge's reason or a
 * willingness read.
 */
export type AutonomousSourcingPersonaLearningContext = Readonly<
  Omit<AutonomousSourcingLearningContext, "decisions"> & {
    /** The personas that found the people in the decisions, retired ones included. */
    personas: readonly Readonly<{
      number: number;
      /** The label of the persona's current version. */
      label: string | null;
      active: boolean;
    }>[];
    decisions: readonly (AutonomousSourcingLearningContext["decisions"][number] &
      Readonly<{
        /** The number of the persona that found the person; null for an earlier engine's result. */
        persona: number | null;
        /** The label of the version that found them. */
        personaLabel: string | null;
        source: AutonomousSourcingLearningSearchScope | null;
        /** Must-haves the judge inferred rather than read; null for a judgement that is not a fit one. */
        inferredMustHaves: number | null;
      }>)[];
  }
>;

/**
 * The model's view: every string masked and cut, short refs instead of ids, and nothing a screen
 * refused. `maxLines` is how many lines the agent may write, the policy limit less the lines a Member
 * wrote, which code keeps whatever the agent says. There is no field for a profile, a title, the
 * judge's reason, a willingness read or a person's name.
 */
export type AutonomousSourcingPersonaLearningInput = Readonly<{
  roleBrain: AutonomousSourcingLearningBrainContext;
  /** `l1`, `l2` and so on; a `human` line is kept as it is and is not rewritten. */
  currentLines: readonly Readonly<{
    ref: string;
    origin: AutonomousSourcingLearningOriginKind;
    text: string;
  }>[];
  dismissedLines: readonly string[];
  /** `p1`, `p2` and so on, in the order the database numbered them. */
  personas: readonly Readonly<{
    ref: string;
    label: string | null;
    active: boolean;
  }>[];
  /** `d1`, `d2` and so on, newest first. */
  decisions: readonly Readonly<{
    ref: string;
    outcome: AutonomousSourcingReviewDecision;
    judgeVerdict: AutonomousSourcingVerdict | null;
    kind: AutonomousSourcingLearningExampleKind;
    quickPicks: readonly AutonomousSourcingReviewReasonCode[];
    note: string | null;
    targetCompany: Readonly<{ name: string; group: string }> | null;
    /** The ref of the persona that found the person, or null. */
    persona: string | null;
    personaLabel: string | null;
    source: AutonomousSourcingLearningSearchScope | null;
    inferredMustHaves: number | null;
  }>[];
  limits: Readonly<{ maxLines: number }>;
}>;

export type AutonomousSourcingPersonaLearningAgentRequest = Readonly<{
  inputVersion: 2;
  input: AutonomousSourcingPersonaLearningInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
}>;

export type AutonomousSourcingPersonaLearningMapping = Readonly<{
  /** Each ref the agent was shown, with the decision it stands for and the persona that found it. */
  decisions: ReadonlyMap<
    string,
    Readonly<{
      number: number;
      outcome: AutonomousSourcingReviewDecision;
      persona: number | null;
    }>
  >;
  /** The current lines the agent was shown, by ref. */
  lines: ReadonlyMap<
    string,
    Readonly<{ number: number; origin: AutonomousSourcingLearningOriginKind }>
  >;
  /** Each persona ref the agent was shown, with its number. */
  personas: ReadonlyMap<string, number>;
  /** Normalised, lower-cased text of every Member line the agent was shown. */
  humanTexts: ReadonlySet<string>;
  dismissedTexts: ReadonlySet<string>;
  /** How many lines the agent may write. */
  maxLines: number;
}>;

function personaRef(number: number): string {
  return `p${String(number)}`;
}

/** A label the screens refuse, or blank, is not sent: the persona is still named by its ref. */
function personaLabelOf(label: string | null): string | null {
  if (label === null || !sendable(label)) return null;
  return masked(label.trim(), autonomousSourcingPersonaLearningLabelLength);
}

/**
 * The request for one persona-aware attempt and the map back from its short refs. The stored
 * template, schema, model and effort pass through untouched.
 */
export function buildAutonomousSourcingPersonaLearningRequest(
  prompt: AutonomousSourcingLearningPrompt,
  context: AutonomousSourcingPersonaLearningContext,
): Readonly<{
  request: AutonomousSourcingPersonaLearningAgentRequest;
  mapping: AutonomousSourcingPersonaLearningMapping;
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

  const personas = context.personas.map((persona) =>
    Object.freeze({
      active: persona.active,
      label: personaLabelOf(persona.label),
      number: persona.number,
      ref: personaRef(persona.number),
    }),
  );

  const decisions = context.decisions.map((decision) => {
    const note =
      decision.note === null ||
      autonomousSourcingTextMentionsProtectedAttribute(decision.note)
        ? null
        : maskedNote(decision.note);
    return Object.freeze({
      inferredMustHaves: decision.inferredMustHaves,
      judgeVerdict: decision.judgeVerdict,
      kind: decision.kind,
      note,
      number: decision.number,
      outcome: decision.decision,
      persona: decision.persona,
      personaLabel: personaLabelOf(decision.personaLabel),
      quickPicks: Object.freeze([...decision.quickPicks]),
      ref: decisionRef(decision.number),
      source: decision.source,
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

  return Object.freeze({
    mapping: Object.freeze({
      decisions: new Map(
        decisions.map((decision) => [
          decision.ref,
          Object.freeze({
            number: decision.number,
            outcome: decision.outcome,
            persona: decision.persona,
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
      maxLines,
      personas: new Map(
        personas.map((persona) => [persona.ref, persona.number]),
      ),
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
              inferredMustHaves: decision.inferredMustHaves,
              judgeVerdict: decision.judgeVerdict,
              kind: decision.kind,
              note: decision.note,
              outcome: decision.outcome,
              persona:
                decision.persona === null ? null : personaRef(decision.persona),
              personaLabel: decision.personaLabel,
              quickPicks: decision.quickPicks,
              ref: decision.ref,
              source: decision.source,
              targetCompany: decision.targetCompany,
            }),
          ),
        ),
        dismissedLines: Object.freeze(dismissedLines),
        limits: Object.freeze({ maxLines }),
        personas: Object.freeze(
          personas.map((persona) =>
            Object.freeze({
              active: persona.active,
              label: persona.label,
              ref: persona.ref,
            }),
          ),
        ),
        roleBrain: Object.freeze({
          antiPatterns: brainTexts(brain.antiPatterns),
          locationRule: brainTexts(brain.locationRule),
          mustHaves: brainTexts(brain.mustHaves),
          niceToHaves: brainTexts(brain.niceToHaves),
          seniority: brainTexts(brain.seniority),
          targetBackgrounds: brainTexts(brain.targetBackgrounds),
        }),
      }),
      inputVersion: 2 as const,
      jsonSchema: prompt.jsonSchema,
      model: prompt.model,
      promptTemplate: prompt.promptTemplate,
      reasoningEffort: prompt.reasoningEffort,
    }),
  });
}

/** What code dropped from a paid answer, as counts, under the keys the completion door takes. */
export type AutonomousSourcingLearningCompletionCounts = Readonly<
  Record<AutonomousSourcingLearningCountKey, number>
>;

/** An answer that passed every check, with its refs as the door's numbers. */
export type AutonomousSourcingLearningCompletionAnswer = Readonly<{
  lines: readonly Readonly<{
    /** The number of the agent line this rewrites, or null for a new line. */
    basedOnLine: number | null;
    decisions: readonly number[];
    /** The number of the persona the line is about, or null. */
    persona: number | null;
    text: string;
  }>[];
}>;

export type ResolveAutonomousSourcingLearningCompletionResult =
  | Readonly<{
      answer: AutonomousSourcingLearningCompletionAnswer;
      counts: AutonomousSourcingLearningCompletionCounts;
      outcome: "resolved";
    }>
  | Readonly<{ outcome: "invalid" }>;

function zeroCounts(): Record<AutonomousSourcingLearningCountKey, number> {
  return Object.fromEntries(
    autonomousSourcingLearningCountKeys.map((key) => [key, 0]),
  ) as Record<AutonomousSourcingLearningCountKey, number>;
}

/**
 * The answer as the code will use it, or `invalid`. Lines that are not usable are dropped and
 * counted, never reworded; nothing here throws on model text, and neither the result nor its counts
 * carry any of it. A line that names an unknown line, or one an earlier line already rewrites, is kept
 * as a new line. A line that names a persona keeps it only when the persona is one the agent was shown
 * and every decision the line cites was found by it.
 */
export function resolveAutonomousSourcingPersonaLearningAnswer(
  output: unknown,
  mapping: AutonomousSourcingPersonaLearningMapping,
): ResolveAutonomousSourcingLearningCompletionResult {
  const parsed =
    autonomousSourcingPersonaLearningAgentOutputSchema.safeParse(output);
  if (!parsed.success) return Object.freeze({ outcome: "invalid" });

  const outcomes = new Map(
    Array.from(mapping.decisions, ([ref, decision]) => [ref, decision.outcome]),
  );
  const counts = zeroCounts();
  const kept: {
    basedOnLine: number | null;
    decisions: readonly number[];
    persona: number | null;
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

    let persona: number | null = null;
    if (line.personaRef !== null) {
      const number = mapping.personas.get(line.personaRef);
      const matches =
        number !== undefined &&
        citation.refs.every(
          (ref) => mapping.decisions.get(ref)?.persona === number,
        );
      if (!matches) {
        counts.droppedPersonaMismatch += 1;
        continue;
      }
      persona = number;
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
      persona,
      text,
    });
  }

  return Object.freeze({
    answer: Object.freeze({
      lines: Object.freeze(kept.map((line) => Object.freeze(line))),
    }),
    counts: Object.freeze(counts),
    outcome: "resolved",
  });
}

/**
 * The first version's resolved answer as the persona-aware completion door takes it: the same lines
 * with no persona, and the counts under the door's keys. The examples the first version's agent picked
 * are not sent, because the door chooses them.
 */
export function toAutonomousSourcingLearningCompletion(
  answer: AutonomousSourcingLearningAnswer,
  counts: AutonomousSourcingLearningAnswerCounts,
): Readonly<{
  answer: AutonomousSourcingLearningCompletionAnswer;
  counts: AutonomousSourcingLearningCompletionCounts;
}> {
  return Object.freeze({
    answer: Object.freeze({
      lines: Object.freeze(
        answer.lines.map((line) =>
          Object.freeze({
            basedOnLine: line.basedOnLine,
            decisions: line.decisions,
            persona: null,
            text: line.text,
          }),
        ),
      ),
    }),
    counts: Object.freeze({
      droppedDismissed: counts.droppedDismissed,
      droppedDuplicate: counts.droppedDuplicate,
      droppedMixedOutcome: counts.droppedMixedOutcome,
      droppedOverLimit: counts.droppedOverLimit,
      droppedPersonaMismatch: 0,
      droppedPersonalData: counts.droppedPersonalData,
      droppedProtected: counts.droppedProtected,
      droppedUncited: counts.droppedUncited,
    }),
  });
}
