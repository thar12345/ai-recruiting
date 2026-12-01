/**
 * PRO-784. One run of the Role persona writer. For a Role in the `role_personas` mode one model
 * call reads the brief, the offered target companies, the lessons, every current persona and the
 * search hints, and writes the Role's whole set of personas: how many, which companies each groups,
 * which existing ones stay. The call is the one paid side effect, so the order around it is fixed:
 * persist the intent (the begin door writes the AI run and reserves the cost), call, then persist
 * what it cost and returned (the record or the complete door). A crash between the two leaves the
 * intent behind, and the next claim settles it as interrupted instead of sending the Role again as
 * the same attempt.
 *
 * Code, not the prompt, decides what reaches the model and what is kept. The model is given refs
 * (`t3` for a target company, `p2` for a persona, `l1` for a lesson), never an id or a source key,
 * and every text that did not come from the brief passes the age and gender screen first. An answer
 * is checked by the Role persona validators: the first attempt that has any problem is refused whole
 * and answered by one repair turn that lists each refusal by reason and place; on the repair turn the
 * personas that fail are dropped and the rest are kept, provided at least one persona of the model
 * remains. Text is never repaired in code.
 *
 * Brief, company, lesson, label, rationale and hint text live inside a step: step results carry
 * identifiers, codes and counts only, and nothing here logs a text.
 */

import {
  autonomousSourcingPersonaTextMentionsProtectedAttribute,
  autonomousSourcingRolePersonaWriterAnswerSchema,
  autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema,
  parseAutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaWriterAnswer,
} from "@provena/contracts";
import {
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingPersonaRunTriggers,
  autonomousSourcingRolePersonaRefusalReasons,
  autonomousSourcingRolePersonaSchemaVersion,
  autonomousSourcingRolePersonaSpecKey,
  listAutonomousSourcingRolePersonaUncoveredCompanies,
  autonomousSourcingPersonaRewriteReasonCodes,
  type AiRunCost,
  type AutonomousSourcingPersonaRewriteReasonCode,
  type AutonomousSourcingPersonaRunFailureReason,
  type AutonomousSourcingPersonaRunStatus,
  type AutonomousSourcingPersonaRunTrigger,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaSpec,
  type ModelUsage,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
import {
  emptyAutonomousSourcingPersonaSearchHints,
  type AutonomousSourcingPersonaSearchHints,
  type AutonomousSourcingPersonaSearchHintsPort,
} from "./persona-search-hints.ts";
import type {
  AutonomousSourcingPersonaRunInputs,
  AutonomousSourcingPersonaWrite,
} from "./role-personas.ts";
import type {
  AutonomousSourcingPersonaRunFeedback,
  AutonomousSourcingRolePersonaUpkeepPort,
} from "./role-persona-upkeep.ts";

// ---------------------------------------------------------------------------
// What the model is given
// ---------------------------------------------------------------------------

/** What one request may hold, whatever the door loaded. */
export const autonomousSourcingRolePersonaWriterInputLimits = Object.freeze({
  companyNameLength: 200,
  feederCompaniesMaximum: 20,
  feederCompanyLength: 200,
  groupLength: 40,
  hintMonthsMaximum: 600,
  reasonLength: 300,
  reasonsPerCompanyMaximum: 5,
  titleVariantLength: 100,
  titleVariantsMaximum: 20,
});

const inputLimits = autonomousSourcingRolePersonaWriterInputLimits;

/** What the writer was refused, by reason and place; never the text that was refused. */
export const autonomousSourcingRolePersonaWriterRefusalReasons = Object.freeze([
  ...autonomousSourcingRolePersonaRefusalReasons,
  "output_invalid",
  "persona_ref_unknown",
  "persona_ref_held",
  "persona_ref_duplicate",
] as const);
export type AutonomousSourcingRolePersonaWriterRefusalReason =
  (typeof autonomousSourcingRolePersonaWriterRefusalReasons)[number];

export type AutonomousSourcingRolePersonaWriterRefusal = Readonly<{
  reason: AutonomousSourcingRolePersonaWriterRefusalReason;
  path: string;
}>;

/** The most refusals one repair turn lists. */
export const autonomousSourcingRolePersonaWriterRefusalsMaximum = 50;

export type AutonomousSourcingRolePersonaWriterRepair = Readonly<{
  /** The refused answer as the model gave it, or null when none could be read. */
  previousAnswer: unknown;
  refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[];
}>;

type KeyedTexts = readonly string[];

export type AutonomousSourcingRolePersonaWriterInput = Readonly<{
  role: Readonly<{ title: string }>;
  brief: Readonly<{
    mustHaves: readonly Readonly<{ id: string; text: string }>[];
    niceToHaves: readonly Readonly<{ id: string; text: string }>[];
    antiPatterns: readonly Readonly<{ id: string; text: string }>[];
    targetBackgrounds: KeyedTexts;
    seniority: Readonly<{ band: RoleBrainSeniorityBand; texts: KeyedTexts }>;
    locationRule: KeyedTexts;
    namedCompanies: KeyedTexts;
    company: Readonly<{
      whatTheyDo: KeyedTexts;
      sellsTo: KeyedTexts;
      stageAndFunding: KeyedTexts;
      growth: KeyedTexts;
      stage: Readonly<{
        fundingTotalUsd: number | null;
        growthBasisPoints: number | null;
        headcount: number | null;
        latestRound: string | null;
      }>;
    }>;
  }>;
  /** `t1`, `t2` in target order; `rank` is the company's place in that order. */
  targetCompanies: readonly Readonly<{
    ref: string;
    name: string;
    domain: string | null;
    rank: number;
    groups: readonly string[];
    reasons: readonly string[];
  }>[];
  /**
   * `l1`, `l2` in the order of the lessons version. A lesson about one persona carries that persona's
   * ref, and one about the Role as a whole carries null.
   */
  lessons: readonly Readonly<{
    ref: string;
    text: string;
    persona: string | null;
  }>[];
  /** `p1`, `p2` in the order the store listed them. A `held` persona is fixed context. */
  personas: readonly Readonly<{
    ref: string;
    held: boolean;
    label: string | null;
    rationale: string | null;
    spec: Readonly<{
      titles: readonly string[];
      currentEmployers: readonly string[];
      employment: AutonomousSourcingRolePersonaSpec["employment"];
      pastEmployers: readonly string[];
      locations: readonly string[];
      experienceYears: Readonly<{ min: number; max: number | null }>;
      minTenureMonths: number;
      educationLevel: AutonomousSourcingRolePersonaSpec["educationLevel"];
    }>;
    /** Employers of the persona that are not among the companies offered now. */
    companiesNoLongerOffered: number;
    numbers: Readonly<Record<string, number>>;
    /**
     * The rewrite reasons Members gave when they rejected this persona's results, most frequent
     * first, each with how many rejects carry it and whether they make a cluster. Empty when the
     * run has no upkeep feedback for this version or no reject carries a rewrite reason.
     */
    rejectReasons: readonly Readonly<{
      code: AutonomousSourcingPersonaRewriteReasonCode;
      count: number;
      clustered: boolean;
    }>[];
  }>[];
  previousUncovered: readonly string[];
  hints: AutonomousSourcingPersonaSearchHints;
  limits: Readonly<{ personasMax: number; sourceCompaniesMax: number }>;
  repair: AutonomousSourcingRolePersonaWriterRepair | null;
}>;

/** What code keeps to resolve an answer: the refs the model was given, and the rules of the run. */
export type AutonomousSourcingRolePersonaWriterMapping = Readonly<{
  companyIdByRef: ReadonlyMap<string, string>;
  /** The offered companies in target order: the coverage this run is judged by. */
  offeredCompanyIds: readonly string[];
  personaByRef: ReadonlyMap<
    string,
    Readonly<{
      personaId: string;
      held: boolean;
      label: string;
      rationale: string;
      spec: AutonomousSourcingRolePersonaSpec;
    }>
  >;
  rules: Readonly<{
    personasMax: number;
    sourceCompaniesMax: number;
    seniorityBand: RoleBrainSeniorityBand;
  }>;
}>;

export type AutonomousSourcingRolePersonaWriterPrompt = Readonly<{
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

export type AutonomousSourcingRolePersonaWriterAgentRequest = Readonly<{
  input: AutonomousSourcingRolePersonaWriterInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
}>;

/**
 * Every code an attempt may fail with. The provider codes are the triage classifier's taxonomy,
 * so one OpenAI failure mapping serves every adapter. `provider_incomplete` is a response the
 * provider cut off: it was paid for and decided nothing.
 */
export const autonomousSourcingRolePersonaWriterAgentFailureCodes =
  Object.freeze([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_incomplete",
    "provider_permission_denied",
    "provider_rate_limited",
    "provider_refused",
    "provider_timeout",
    "provider_unavailable",
    "provider_unknown_failure",
    "role_personas_output_invalid",
  ] as const);

export type AutonomousSourcingRolePersonaWriterAgentFailureCode =
  (typeof autonomousSourcingRolePersonaWriterAgentFailureCodes)[number];

/**
 * `output` is unknown because the adapter is not trusted to have validated it: the attempt
 * resolves it against the contract, and a rejection is refused, never repaired in code.
 */
export type AutonomousSourcingRolePersonaWriterAgentOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the attempt prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingRolePersonaWriterAgentFailureCode;
      /** What a response that reached us measured, so its cost is never lost. */
      inputTokenCount?: number;
      outcome: "failed";
      outputTokenCount?: number;
      retryable: boolean;
      usage?: ModelUsage | null;
    }>;

export interface AutonomousSourcingRolePersonaWriterAgentPort {
  readonly writeRolePersonas: (
    request: AutonomousSourcingRolePersonaWriterAgentRequest,
  ) => Promise<AutonomousSourcingRolePersonaWriterAgentOutcome>;
}

function cut(value: string, maximum: number): string {
  const points = Array.from(value);
  return points.length <= maximum ? value : points.slice(0, maximum).join("");
}

function sendable(text: string): boolean {
  return (
    text.trim() !== "" &&
    !autonomousSourcingPersonaTextMentionsProtectedAttribute(text)
  );
}

export type AutonomousSourcingRolePersonaWriterInputCounts = Readonly<{
  /** Texts outside the brief that the age and gender screen kept from the model. */
  textsDropped: number;
  hintsDropped: number;
  companiesNoLongerOffered: number;
  /** Lessons about a persona that is not among the personas sent, which no persona can act on. */
  lessonsForInactivePersonas: number;
}>;

export type BuiltAutonomousSourcingRolePersonaWriterInput = Readonly<{
  counts: AutonomousSourcingRolePersonaWriterInputCounts;
  mapping: AutonomousSourcingRolePersonaWriterMapping;
  request: AutonomousSourcingRolePersonaWriterInput;
}>;

function texts(items: readonly Readonly<{ text: string }>[]): KeyedTexts {
  return items.map((item) => item.text);
}

function cleanHints(hints: AutonomousSourcingPersonaSearchHints): Readonly<{
  dropped: number;
  hints: AutonomousSourcingPersonaSearchHints;
}> {
  let dropped = 0;
  const pick = (
    values: readonly string[],
    length: number,
    maximum: number,
  ): readonly string[] => {
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const value of values) {
      const text = cut(value.trim(), length);
      if (!sendable(text)) {
        dropped += 1;
        continue;
      }
      const key = text.normalize("NFC").toLowerCase();
      if (seen.has(key) || kept.length >= maximum) continue;
      seen.add(key);
      kept.push(text);
    }
    return Object.freeze(kept);
  };
  const months = hints.usualMonthsInRole;
  const feederCompanies = pick(
    hints.feederCompanies,
    inputLimits.feederCompanyLength,
    inputLimits.feederCompaniesMaximum,
  );
  const titleVariants = pick(
    hints.titleVariants,
    inputLimits.titleVariantLength,
    inputLimits.titleVariantsMaximum,
  );
  return {
    dropped,
    hints: Object.freeze({
      feederCompanies,
      titleVariants,
      usualMonthsInRole:
        months !== null &&
        Number.isInteger(months) &&
        months >= 0 &&
        months <= inputLimits.hintMonthsMaximum
          ? months
          : null,
    }),
  };
}

/**
 * What the model reads of a persona's results. The numbers are the stored counters unless the run has
 * the feedback its upkeep froze for this very version, which then replaces them with its own seven
 * (the reject sample stays out) and adds the rewrite reasons that Members gave, most frequent first,
 * except for a held persona, which is fixed context and gets numbers only. A persona the feedback
 * names at another version, because a Member edited it after the upkeep, keeps the counters and no
 * reasons. Only codes and counts reach the model, never a note.
 */
function frozenPersonaFeedback(
  feedback: AutonomousSourcingPersonaRunFeedback | null,
  persona: AutonomousSourcingPersonaRunInputs["personas"][number],
): Readonly<{
  numbers: Readonly<Record<string, number>>;
  rejectReasons: AutonomousSourcingRolePersonaWriterInput["personas"][number]["rejectReasons"];
}> {
  const entry = feedback?.personas.find(
    (candidate) =>
      candidate.personaId === persona.personaId &&
      candidate.versionId === persona.versionId,
  );
  if (entry === undefined) {
    return Object.freeze({
      numbers: persona.numbers,
      rejectReasons: Object.freeze([]),
    });
  }
  const rewriteCodes: readonly string[] =
    autonomousSourcingPersonaRewriteReasonCodes;
  // A held persona is fixed context the writer cannot rewrite, so only its numbers are passed on.
  const reasons = (persona.held ? [] : entry.rejectReasons)
    .filter(
      (
        reason,
      ): reason is typeof reason & {
        code: AutonomousSourcingPersonaRewriteReasonCode;
      } => rewriteCodes.includes(reason.code) && reason.count > 0,
    )
    .map((reason) =>
      Object.freeze({
        clustered: entry.clusters.some(
          (cluster) => cluster.code === reason.code,
        ),
        code: reason.code,
        count: reason.count,
      }),
    )
    .sort(
      (left, right) =>
        right.count - left.count ||
        autonomousSourcingPersonaRewriteReasonCodes.indexOf(left.code) -
          autonomousSourcingPersonaRewriteReasonCodes.indexOf(right.code),
    );
  return Object.freeze({
    numbers: Object.freeze({
      approved: entry.numbers.approved,
      codePassed: entry.numbers.codePassed,
      found: entry.numbers.found,
      maybe: entry.numbers.maybe,
      no: entry.numbers.no,
      rejected: entry.numbers.rejected,
      strong: entry.numbers.strong,
    }),
    rejectReasons: Object.freeze(reasons),
  });
}

/**
 * The model's view of the run: short refs instead of ids, nothing a screen refused, and the
 * mapping code resolves the answer with. The refs depend only on the stored inputs, so the repair
 * turn, which reads the same stored inputs, shows the same refs as the first attempt.
 */
export function buildAutonomousSourcingRolePersonaWriterInput(
  inputs: AutonomousSourcingPersonaRunInputs,
  hints: AutonomousSourcingPersonaSearchHints,
  repair: AutonomousSourcingRolePersonaWriterRepair | null,
  feedback: AutonomousSourcingPersonaRunFeedback | null,
  lessonPersonas: readonly AutonomousSourcingPersonaRunLessonPersona[],
): BuiltAutonomousSourcingRolePersonaWriterInput {
  let textsDropped = 0;
  let lessonsForInactivePersonas = 0;
  const screened = (text: string, maximum: number): string | null => {
    const trimmed = cut(text.trim(), maximum);
    if (sendable(trimmed)) return trimmed;
    textsDropped += 1;
    return null;
  };

  const companyIdByRef = new Map<string, string>();
  const refByCompanyId = new Map<string, string>();
  const targetCompanies = inputs.targetCompanies.map((company, index) => {
    const ref = `t${String(index + 1)}`;
    companyIdByRef.set(ref, company.targetCompanyId);
    refByCompanyId.set(company.targetCompanyId, ref);
    const groups = [
      ...new Set(
        company.sources.map((source) =>
          cut(source.sourceGroup, inputLimits.groupLength),
        ),
      ),
    ];
    const reasons: string[] = [];
    for (const source of company.sources) {
      const reason = screened(source.reason, inputLimits.reasonLength);
      if (reason !== null && !reasons.includes(reason)) reasons.push(reason);
    }
    return Object.freeze({
      domain: company.domain,
      groups: Object.freeze(groups),
      name: cut(company.name, inputLimits.companyNameLength),
      rank: company.listPosition,
      reasons: Object.freeze(
        reasons.slice(0, inputLimits.reasonsPerCompanyMaximum),
      ),
      ref,
    });
  });

  const personaByRef = new Map<
    string,
    {
      personaId: string;
      held: boolean;
      label: string;
      rationale: string;
      spec: AutonomousSourcingRolePersonaSpec;
    }
  >();
  let companiesNoLongerOffered = 0;
  const personas = inputs.personas.map((persona, index) => {
    const ref = `p${String(index + 1)}`;
    personaByRef.set(ref, {
      held: persona.held,
      label: persona.label,
      personaId: persona.personaId,
      rationale: persona.rationale,
      spec: persona.spec,
    });
    const frozen = frozenPersonaFeedback(feedback, persona);
    const offeredRefs = (ids: readonly string[]): string[] =>
      ids.flatMap((id) => {
        const found = refByCompanyId.get(id);
        return found === undefined ? [] : [found];
      });
    const currentEmployers = offeredRefs(persona.spec.currentEmployers);
    const pastEmployers = offeredRefs(persona.spec.pastEmployers);
    const absent =
      persona.spec.currentEmployers.length -
      currentEmployers.length +
      (persona.spec.pastEmployers.length - pastEmployers.length);
    companiesNoLongerOffered += absent;
    return Object.freeze({
      companiesNoLongerOffered: absent,
      held: persona.held,
      label: screened(persona.label, 200),
      numbers: Object.freeze({ ...frozen.numbers }),
      rationale: screened(persona.rationale, 1_000),
      ref,
      rejectReasons: frozen.rejectReasons,
      spec: Object.freeze({
        currentEmployers: Object.freeze(currentEmployers),
        educationLevel: persona.spec.educationLevel,
        employment: persona.spec.employment,
        experienceYears: persona.spec.experienceYears,
        locations: persona.spec.locations,
        minTenureMonths: persona.spec.minTenureMonths,
        pastEmployers: Object.freeze(pastEmployers),
        titles: persona.spec.titles,
      }),
    });
  });

  // A lesson about a persona goes to the writer against that persona's ref. A lesson about a persona
  // that is not among those sent (a retired one) is not sent at all: no persona can act on it, and
  // the Role as a whole has not learned it.
  const refByPersonaId = new Map(
    [...personaByRef].map(([ref, persona]) => [persona.personaId, ref]),
  );
  const personaOfLesson = new Map(
    lessonPersonas.map((entry) => [entry.ref, entry.personaId]),
  );
  const lessons = inputs.lessons.flatMap((lesson) => {
    const personaId = personaOfLesson.get(lesson.ref);
    const persona =
      personaId === undefined ? null : (refByPersonaId.get(personaId) ?? null);
    if (personaId !== undefined && persona === null) {
      lessonsForInactivePersonas += 1;
      return [];
    }
    const text = screened(lesson.text, autonomousSourcingLearningLineMaxLength);
    return text === null
      ? []
      : [Object.freeze({ persona, ref: lesson.ref, text })];
  });

  const cleaned = cleanHints(hints);
  const { brief } = inputs;
  const request: AutonomousSourcingRolePersonaWriterInput = Object.freeze({
    brief: Object.freeze({
      antiPatterns: brief.antiPatterns.map(({ id, text }) => ({ id, text })),
      company: Object.freeze({
        growth: texts(brief.company.growth),
        sellsTo: texts(brief.company.sellsTo),
        stage: brief.company.stage,
        stageAndFunding: texts(brief.company.stageAndFunding),
        whatTheyDo: texts(brief.company.whatTheyDo),
      }),
      locationRule: texts(brief.locationRule),
      mustHaves: brief.mustHaves.map(({ id, text }) => ({ id, text })),
      namedCompanies: texts(brief.namedCompanies),
      niceToHaves: brief.niceToHaves.map(({ id, text }) => ({ id, text })),
      seniority: Object.freeze({
        band: brief.seniority.band,
        texts: texts(brief.seniority.texts),
      }),
      targetBackgrounds: texts(brief.targetBackgrounds),
    }),
    hints: cleaned.hints,
    lessons: Object.freeze(lessons),
    limits: Object.freeze({
      personasMax: inputs.limits.personasMax,
      sourceCompaniesMax: inputs.limits.sourceCompaniesMax,
    }),
    personas: Object.freeze(personas),
    previousUncovered: Object.freeze(
      inputs.previousUncovered.flatMap((id) => {
        const found = refByCompanyId.get(id);
        return found === undefined ? [] : [found];
      }),
    ),
    repair,
    role: Object.freeze({ title: brief.role.title }),
    targetCompanies: Object.freeze(targetCompanies),
  });

  return Object.freeze({
    counts: Object.freeze({
      companiesNoLongerOffered,
      hintsDropped: cleaned.dropped,
      lessonsForInactivePersonas,
      textsDropped,
    }),
    mapping: Object.freeze({
      companyIdByRef,
      offeredCompanyIds: Object.freeze(
        inputs.targetCompanies.map((company) => company.targetCompanyId),
      ),
      personaByRef,
      rules: Object.freeze({
        personasMax: inputs.limits.personasMax,
        seniorityBand: brief.seniority.band,
        sourceCompaniesMax: inputs.limits.sourceCompaniesMax,
      }),
    }),
    request,
  });
}

// ---------------------------------------------------------------------------
// What comes back: checking the answer
// ---------------------------------------------------------------------------

export type AutonomousSourcingRolePersonaWriterCounts = Readonly<{
  personasWritten: number;
  personasKept: number;
  personasRetired: number;
  /** Personas the second attempt dropped because they failed a check. */
  personasDropped: number;
  uncoveredCompanies: number;
}>;

export type ResolveAutonomousSourcingRolePersonaWriterAnswerResult =
  | Readonly<{
      outcome: "refused";
      refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[];
    }>
  | Readonly<{
      outcome: "accepted";
      /** The model's answer as parsed, stored on the AI run. */
      answer: AutonomousSourcingRolePersonaWriterAnswer;
      writes: readonly AutonomousSourcingPersonaWrite[];
      retiredPersonaIds: readonly string[];
      uncoveredTargetCompanyIds: readonly string[];
      counts: AutonomousSourcingRolePersonaWriterCounts;
    }>;

const pathCharacters = /[^A-Za-z0-9_.[\]]/gu;

/** `personas[2].spec.titles[1]`, safe for the refusals the database stores. */
function issuePath(issue: {
  code: string;
  path: readonly PropertyKey[];
  keys?: readonly string[];
}): string {
  let text = "";
  const segments: PropertyKey[] = [...issue.path];
  if (issue.code === "unrecognized_keys" && issue.keys?.[0] !== undefined) {
    segments.push(issue.keys[0]);
  }
  for (const segment of segments) {
    text +=
      typeof segment === "number"
        ? `[${String(segment)}]`
        : `${text === "" ? "" : "."}${String(segment).replace(pathCharacters, "_")}`;
  }
  return cut(text === "" ? "answer" : text, 120);
}

function textKey(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

type Candidate = {
  index: number;
  replaces: string | null;
  persona: AutonomousSourcingRolePersona;
};

/**
 * Checks the model's answer and turns it into what the store writes. The first attempt refuses the
 * whole answer on any problem and lists every one, so the repair turn can fix them all. The second
 * attempt keeps what is valid: a persona that fails is dropped with its refusal, a duplicate keeps
 * its earlier twin, personas past the free slots go from the end, and the answer is accepted only
 * when at least one persona of the model, kept or written, remains. An existing agent persona the
 * answer neither keeps nor names in `replaces` is retired; one whose replacement was dropped stays
 * as it is. A Member-held persona is never written, retired or named.
 */
export function resolveAutonomousSourcingRolePersonaWriterAnswer(
  output: unknown,
  mapping: AutonomousSourcingRolePersonaWriterMapping,
  options: Readonly<{ attempt: 1 | 2 }>,
): ResolveAutonomousSourcingRolePersonaWriterAnswerResult {
  const parsed =
    autonomousSourcingRolePersonaWriterAnswerSchema.safeParse(output);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return Object.freeze({
      outcome: "refused",
      refusals: Object.freeze([
        {
          path: first === undefined ? "answer" : issuePath(first),
          reason: "output_invalid" as const,
        },
      ]),
    });
  }
  const answer = parsed.data;
  const refusals: AutonomousSourcingRolePersonaWriterRefusal[] = [];
  const refuse = (
    reason: AutonomousSourcingRolePersonaWriterRefusalReason,
    path: string,
  ): void => {
    refusals.push({ path, reason });
  };

  // Persona refs: named once, an agent persona of the Role.
  const used = new Set<string>();
  const refProblem = (ref: string): "unknown" | "held" | "duplicate" | null => {
    const entry = mapping.personaByRef.get(ref);
    if (entry === undefined) return "unknown";
    if (entry.held) return "held";
    if (used.has(ref)) return "duplicate";
    used.add(ref);
    return null;
  };
  const refReason = {
    duplicate: "persona_ref_duplicate",
    held: "persona_ref_held",
    unknown: "persona_ref_unknown",
  } as const;
  const keeps: string[] = [];
  for (const [index, ref] of answer.keep.entries()) {
    const problem = refProblem(ref);
    if (problem === null) keeps.push(ref);
    else refuse(refReason[problem], `keep[${String(index)}]`);
  }

  const badPersonas = new Set<number>();
  const candidates: Candidate[] = [];
  for (const [index, item] of answer.personas.entries()) {
    const at = `personas[${String(index)}]`;
    let replaces = item.replaces;
    if (replaces !== null) {
      const problem = refProblem(replaces);
      if (problem !== null) {
        refuse(refReason[problem], `${at}.replaces`);
        badPersonas.add(index);
        replaces = null;
      }
    }
    const mapEmployers = (
      field: "currentEmployers" | "pastEmployers",
    ): string[] | null => {
      const ids: string[] = [];
      let complete = true;
      for (const [position, ref] of item.spec[field].entries()) {
        const id = mapping.companyIdByRef.get(ref);
        if (id === undefined) {
          refuse(
            "employer_not_offered",
            `${at}.spec.${field}[${String(position)}]`,
          );
          complete = false;
        } else {
          ids.push(id);
        }
      }
      return complete ? ids : null;
    };
    const currentEmployers = mapEmployers("currentEmployers");
    const pastEmployers = mapEmployers("pastEmployers");
    if (currentEmployers === null || pastEmployers === null) {
      badPersonas.add(index);
      continue;
    }
    const checked = parseAutonomousSourcingRolePersona(
      {
        label: item.label,
        rationale: item.rationale,
        spec: {
          ...item.spec,
          currentEmployers,
          pastEmployers,
          schemaVersion: autonomousSourcingRolePersonaSchemaVersion,
        },
      },
      {
        seniorityBand: mapping.rules.seniorityBand,
        sourceCompaniesMax: mapping.rules.sourceCompaniesMax,
      },
    );
    if (checked.outcome === "refused") {
      refuse(checked.reason, `${at}.${checked.path}`);
      badPersonas.add(index);
      continue;
    }
    if (!badPersonas.has(index)) {
      candidates.push({ index, persona: checked.persona, replaces });
    }
  }

  // Set rules: labels and specs differ across the held, the kept and the written personas.
  const heldPersonas = [...mapping.personaByRef.values()].filter(
    (entry) => entry.held,
  );
  const seenLabels = new Set<string>();
  const seenSpecs = new Set<string>();
  const remember = (label: string, spec: AutonomousSourcingRolePersonaSpec) => {
    seenLabels.add(textKey(label));
    seenSpecs.add(autonomousSourcingRolePersonaSpecKey(spec));
  };
  for (const held of heldPersonas) remember(held.label, held.spec);
  for (const ref of keeps) {
    const kept = mapping.personaByRef.get(ref);
    if (kept !== undefined) remember(kept.label, kept.spec);
  }
  const survivors: Candidate[] = [];
  for (const candidate of candidates) {
    const at = `personas[${String(candidate.index)}]`;
    if (seenLabels.has(textKey(candidate.persona.label))) {
      refuse("label_duplicate", `${at}.label`);
      badPersonas.add(candidate.index);
      continue;
    }
    if (
      seenSpecs.has(
        autonomousSourcingRolePersonaSpecKey(candidate.persona.spec),
      )
    ) {
      refuse("spec_duplicate", at);
      badPersonas.add(candidate.index);
      continue;
    }
    remember(candidate.persona.label, candidate.persona.spec);
    survivors.push(candidate);
  }

  const fixed = heldPersonas.length + keeps.length;
  const rawTotal = fixed + answer.personas.length;
  if (rawTotal < 1 || rawTotal > mapping.rules.personasMax) {
    refuse("persona_count", "personas");
  }

  if (options.attempt === 1 && refusals.length > 0) {
    return Object.freeze({
      outcome: "refused",
      refusals: Object.freeze(
        refusals.slice(0, autonomousSourcingRolePersonaWriterRefusalsMaximum),
      ),
    });
  }

  // The second attempt keeps what is valid, the most the free slots hold.
  const room = Math.max(mapping.rules.personasMax - fixed, 0);
  const written = survivors.slice(0, room);
  if (keeps.length + written.length === 0) {
    return Object.freeze({
      outcome: "refused",
      refusals: Object.freeze(
        (refusals.length > 0
          ? refusals
          : [{ path: "personas", reason: "persona_count" as const }]
        ).slice(0, autonomousSourcingRolePersonaWriterRefusalsMaximum),
      ),
    });
  }

  // A replacement equal to what it replaces changes nothing, so it is a keep.
  const named = new Set<string>(keeps);
  for (const item of answer.personas) {
    if (item.replaces !== null) named.add(item.replaces);
  }
  const writes: AutonomousSourcingPersonaWrite[] = [];
  const finalPersonas: AutonomousSourcingRolePersona[] = [
    ...heldPersonas.map(({ label, rationale, spec }) => ({
      label,
      rationale,
      spec,
    })),
  ];
  const replacedByWrite = new Set<string>();
  for (const candidate of written) {
    const target =
      candidate.replaces === null
        ? undefined
        : mapping.personaByRef.get(candidate.replaces);
    if (
      target !== undefined &&
      target.label === candidate.persona.label &&
      target.rationale === candidate.persona.rationale &&
      autonomousSourcingRolePersonaSpecKey(target.spec) ===
        autonomousSourcingRolePersonaSpecKey(candidate.persona.spec)
    ) {
      continue;
    }
    if (candidate.replaces !== null) replacedByWrite.add(candidate.replaces);
    writes.push({
      label: candidate.persona.label,
      personaId: target?.personaId ?? null,
      rationale: candidate.persona.rationale,
      spec: candidate.persona.spec,
    });
    finalPersonas.push(candidate.persona);
  }
  const retiredPersonaIds: string[] = [];
  for (const [ref, entry] of mapping.personaByRef) {
    if (entry.held) continue;
    if (!named.has(ref)) {
      retiredPersonaIds.push(entry.personaId);
    } else if (!replacedByWrite.has(ref)) {
      finalPersonas.push({
        label: entry.label,
        rationale: entry.rationale,
        spec: entry.spec,
      });
    }
  }

  const uncovered = listAutonomousSourcingRolePersonaUncoveredCompanies(
    mapping.offeredCompanyIds,
    finalPersonas,
  );
  return Object.freeze({
    answer,
    counts: Object.freeze({
      personasDropped: answer.personas.length - written.length,
      personasKept: finalPersonas.length - writes.length,
      personasRetired: retiredPersonaIds.length,
      personasWritten: writes.length,
      uncoveredCompanies: uncovered.length,
    }),
    outcome: "accepted",
    retiredPersonaIds: Object.freeze(retiredPersonaIds),
    uncoveredTargetCompanyIds: Object.freeze([...uncovered]),
    writes: Object.freeze(writes),
  });
}

// ---------------------------------------------------------------------------
// The worker port
// ---------------------------------------------------------------------------

export const autonomousSourcingPersonaWritingRequestOutcomes = [
  "queued",
  "replayed",
  "ended",
  "run_open",
  "cycle_ended",
  "idempotency_conflict",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "not_role_personas",
] as const;
export type AutonomousSourcingPersonaWritingRequestOutcome =
  (typeof autonomousSourcingPersonaWritingRequestOutcomes)[number];

export const autonomousSourcingPersonaWritingClaimOutcomes = [
  "claimed",
  "busy",
  "stale",
  "not_found",
] as const;

/** Every refusal the begin door answers before it writes an AI run. */
export const autonomousSourcingPersonaWritingRefusals = [
  "not_enabled",
  "role_inactive",
  "cycle_ended",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const satisfies readonly AutonomousSourcingPersonaRunFailureReason[];
export type AutonomousSourcingPersonaWritingRefusal =
  (typeof autonomousSourcingPersonaWritingRefusals)[number];

export const autonomousSourcingPersonaWritingBeginOutcomes = [
  "admitted",
  ...autonomousSourcingPersonaWritingRefusals,
  "attempts_exhausted",
  "stale",
  "invalid_request",
  "not_found",
] as const;

/** The codes the record door settles a provider failure with. */
export const autonomousSourcingPersonaWritingProviderFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const satisfies readonly AutonomousSourcingPersonaRunFailureReason[];
export type AutonomousSourcingPersonaWritingProviderFailureCode =
  (typeof autonomousSourcingPersonaWritingProviderFailureCodes)[number];

export const autonomousSourcingPersonaWritingRecordOutcomes = [
  "retry",
  "failed",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;

export const autonomousSourcingPersonaWritingRecordErrorCodes = [
  ...autonomousSourcingPersonaWritingProviderFailureCodes,
  "output_invalid",
] as const satisfies readonly AutonomousSourcingPersonaRunFailureReason[];

export const autonomousSourcingPersonaWritingCompleteOutcomes = [
  "completed",
  "replayed",
  "stale",
  "completion_refused",
  "invalid_request",
  "not_found",
] as const;

/** The reasons a worker may give when it fails a run. */
export const autonomousSourcingPersonaWritingFailureCodes = [
  ...autonomousSourcingPersonaWritingRefusals,
  "attempt_interrupted",
] as const satisfies readonly AutonomousSourcingPersonaRunFailureReason[];
export type AutonomousSourcingPersonaWritingFailureCode =
  (typeof autonomousSourcingPersonaWritingFailureCodes)[number];

export const autonomousSourcingPersonaWritingFailOutcomes = [
  "failed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const;

export const autonomousSourcingPersonaWritingDeadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;

export type RequestAutonomousSourcingPersonaWritingCommand = Readonly<{
  roleId: string;
  /** A repeat of the same request returns the same run. */
  requestKey: string;
  trigger: AutonomousSourcingPersonaRunTrigger;
  /** The round the call is charged to; the writer needs one. */
  cycleId: string;
  briefId: string;
  /** Present exactly when the trigger is `member_request`. */
  requestedByMemberId: string | null;
  correlationId: string;
}>;

export type RequestAutonomousSourcingPersonaWritingResult =
  | Readonly<{ outcome: "queued" | "replayed"; runId: string }>
  | Readonly<{
      outcome: "ended";
      runId: string;
      runStatus: AutonomousSourcingPersonaRunStatus;
      failureReason: AutonomousSourcingPersonaRunFailureReason | null;
    }>
  | Readonly<{ outcome: "run_open"; runId: string }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaWritingRequestOutcome,
        "queued" | "replayed" | "ended" | "run_open"
      >;
    }>;

export type ClaimAutonomousSourcingPersonaWritingResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      roleId: string;
      /** Paid attempts already made, 0 to 2. */
      attemptCount: number;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

export type BeginAutonomousSourcingPersonaWritingAttemptResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      attemptNumber: 1 | 2;
      promptVersionId: string;
      prompt: AutonomousSourcingRolePersonaWriterPrompt;
      inputs: AutonomousSourcingPersonaRunInputs;
      /** Set on the second attempt: the first answer and what code refused in it. */
      repair: AutonomousSourcingRolePersonaWriterRepair | null;
    }>
  | Readonly<{
      outcome:
        | AutonomousSourcingPersonaWritingRefusal
        | "attempts_exhausted"
        | "stale"
        | "invalid_request"
        | "not_found";
    }>;

export type RecordAutonomousSourcingPersonaWritingAttemptCommand = Readonly<{
  runId: string;
  aiRunId: string;
  outcome: "refused" | "provider_failed" | "agent_unavailable";
  /** Set for `provider_failed` and `agent_unavailable` only. */
  errorCode: AutonomousSourcingPersonaWritingProviderFailureCode | null;
  /** For `refused`: the answer as given, or null when none could be read. */
  answer: unknown;
  /** For `refused`: what code refused, at least one. */
  refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[];
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type RecordAutonomousSourcingPersonaWritingAttemptResult =
  /** The attempt was settled and the run may write once more. */
  | Readonly<{ outcome: "retry" }>
  | Readonly<{
      outcome: "failed";
      errorCode: AutonomousSourcingPersonaRunFailureReason;
    }>
  | Readonly<{
      outcome: "replayed" | "stale" | "invalid_request" | "not_found";
    }>;

export type CompleteAutonomousSourcingPersonaWritingCommand = Readonly<{
  runId: string;
  claimToken: string;
  aiRunId: string;
  answer: AutonomousSourcingRolePersonaWriterAnswer;
  writes: readonly AutonomousSourcingPersonaWrite[];
  retiredPersonaIds: readonly string[];
  uncoveredTargetCompanyIds: readonly string[];
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type CompleteAutonomousSourcingPersonaWritingResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      personasWritten: number;
      personasKept: number;
      personasRetired: number;
    }>
  /** The store refused the answer and the run ended; the call's cost stays counted. */
  | Readonly<{ outcome: "completion_refused" }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export type FailAutonomousSourcingPersonaWritingResult = Readonly<{
  outcome: (typeof autonomousSourcingPersonaWritingFailOutcomes)[number];
}>;

export type DeadLetterAutonomousSourcingPersonaWritingResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

/** The persona a lesson of the run's lessons version is about, by the lesson's ref. */
export type AutonomousSourcingPersonaRunLessonPersona = Readonly<{
  ref: string;
  personaId: string;
}>;

export type LoadAutonomousSourcingPersonaRunLessonPersonasResult =
  | Readonly<{
      outcome: "loaded";
      /** Only the lessons that are about a persona; empty when none is. */
      lessons: readonly AutonomousSourcingPersonaRunLessonPersona[];
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export interface AutonomousSourcingPersonaWritingWorkerPort {
  /**
   * Records the intent to write a Role's personas for a round: the store's run, a pending job run
   * and the outbox event that starts the function, in one transaction.
   */
  requestAutonomousSourcingPersonaWriting: (
    command: RequestAutonomousSourcingPersonaWritingCommand,
  ) => Promise<RequestAutonomousSourcingPersonaWritingResult>;
  claimAutonomousSourcingPersonaWriting: (
    runId: string,
  ) => Promise<ClaimAutonomousSourcingPersonaWritingResult>;
  beginAutonomousSourcingPersonaWritingAttempt: (
    command: Readonly<{ runId: string; claimToken: string }>,
  ) => Promise<BeginAutonomousSourcingPersonaWritingAttemptResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingPersonaWritingAttempt: (
    command: RecordAutonomousSourcingPersonaWritingAttemptCommand,
  ) => Promise<RecordAutonomousSourcingPersonaWritingAttemptResult>;
  /** The cost is settled whatever the claim; the personas need the claim. */
  completeAutonomousSourcingPersonaWriting: (
    command: CompleteAutonomousSourcingPersonaWritingCommand,
  ) => Promise<CompleteAutonomousSourcingPersonaWritingResult>;
  failAutonomousSourcingPersonaWriting: (
    command: Readonly<{
      runId: string;
      claimToken: string;
      failureReason: AutonomousSourcingPersonaWritingFailureCode;
    }>,
  ) => Promise<FailAutonomousSourcingPersonaWritingResult>;
  deadLetterAutonomousSourcingPersonaWriting: (
    runId: string,
  ) => Promise<DeadLetterAutonomousSourcingPersonaWritingResult>;
  /**
   * The feedback the persona upkeep froze for the run, or `none` for a run no upkeep asked for.
   * Read before the AI run is written, so a port that throws costs nothing.
   */
  loadAutonomousSourcingPersonaRunFeedback: AutonomousSourcingRolePersonaUpkeepPort["loadAutonomousSourcingPersonaRunFeedback"];
  /**
   * The persona each lesson of the run's lessons version is about. Read before the AI run is written,
   * so a port that throws costs nothing.
   */
  loadAutonomousSourcingPersonaRunLessonPersonas: (
    runId: string,
  ) => Promise<LoadAutonomousSourcingPersonaRunLessonPersonasResult>;
}

/**
 * Asks for a Role's personas to be written in a round. The cycle is required: the call is charged
 * to it and held against its cap. A repeat with the same key learns the run, or that it ended.
 */
export async function requestAutonomousSourcingPersonaWriting(
  port: Pick<
    AutonomousSourcingPersonaWritingWorkerPort,
    "requestAutonomousSourcingPersonaWriting"
  >,
  command: RequestAutonomousSourcingPersonaWritingCommand,
): Promise<RequestAutonomousSourcingPersonaWritingResult> {
  const asksForMember = command.trigger === "member_request";
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.requestKey) ||
    !autonomousSourcingPersonaRunTriggers.includes(command.trigger) ||
    !isUuid(command.cycleId) ||
    !isUuid(command.briefId) ||
    !isUuid(command.correlationId) ||
    (command.requestedByMemberId !== null &&
      !isUuid(command.requestedByMemberId)) ||
    asksForMember !== (command.requestedByMemberId !== null)
  ) {
    return { outcome: "invalid_request" };
  }
  return port.requestAutonomousSourcingPersonaWriting(command);
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`: guessing at a
 * record id would dead-letter somebody else's run.
 */
export async function deadLetterAutonomousSourcingPersonaWriting(
  doors: Pick<
    AutonomousSourcingPersonaWritingWorkerPort,
    "deadLetterAutonomousSourcingPersonaWriting"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingPersonaWritingResult> {
  const original =
    autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema.safeParse(
      eventData,
    );
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingPersonaWriting(
    original.data.recordId,
  );
}

// ---------------------------------------------------------------------------
// The attempt
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaWritingAttemptStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingPersonaWritingWorkerPort,
    | "beginAutonomousSourcingPersonaWritingAttempt"
    | "claimAutonomousSourcingPersonaWriting"
    | "completeAutonomousSourcingPersonaWriting"
    | "failAutonomousSourcingPersonaWriting"
    | "loadAutonomousSourcingPersonaRunFeedback"
    | "loadAutonomousSourcingPersonaRunLessonPersonas"
    | "recordAutonomousSourcingPersonaWritingAttempt"
  >;
  agent: AutonomousSourcingRolePersonaWriterAgentPort;
  hints: AutonomousSourcingPersonaSearchHintsPort;
  clock?: AiRunClock;
  /** The worker gate `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED`; off ends the run before any call. */
  rolePersonasEnabled: boolean;
}>;

export type AutonomousSourcingPersonaWritingAttemptStepResult = Readonly<{
  /**
   * `completed`: the store took the answer. `retry`: the answer was refused and the run may write
   * once more. `failed`: the run ended with `errorCode`. `busy`, `stale` and `not_found` leave the
   * run as it is.
   */
  outcome: "completed" | "retry" | "failed" | "busy" | "stale" | "not_found";
  errorCode: AutonomousSourcingPersonaRunFailureReason | null;
  /** Whether this step called the agent. */
  agentCalled: boolean;
  /** Whether the hints port could not answer and the call ran without hints. */
  hintsUnavailable: boolean;
  /** Whether the run had upkeep feedback, so its personas' numbers and reject reasons are the frozen ones. */
  feedbackLoaded: boolean;
  /** Lessons about a persona that was not sent, which the call therefore did not carry. */
  lessonsForInactivePersonas: number;
  /** What was written, kept, retired, dropped and left uncovered: counts only. */
  counts: Readonly<Partial<AutonomousSourcingRolePersonaWriterCounts>> | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function attemptResult(
  outcome: AutonomousSourcingPersonaWritingAttemptStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingPersonaWritingAttemptStepResult, "outcome">
  > = {},
): AutonomousSourcingPersonaWritingAttemptStepResult {
  return Object.freeze({
    agentCalled: false,
    counts: null,
    errorCode: null,
    feedbackLoaded: false,
    hintsUnavailable: false,
    lessonsForInactivePersonas: 0,
    retryAt: null,
    ...fields,
    outcome,
  });
}

const agentUnavailableCodes: ReadonlySet<AutonomousSourcingRolePersonaWriterAgentFailureCode> =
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
        RecordAutonomousSourcingPersonaWritingAttemptCommand,
        "aiRunId" | "runId"
      >;
    }>
  | Readonly<{
      kind: "complete";
      command: Omit<
        CompleteAutonomousSourcingPersonaWritingCommand,
        "aiRunId" | "claimToken" | "runId"
      >;
      counts: AutonomousSourcingRolePersonaWriterCounts;
    }>;

/**
 * What to settle for one agent outcome. A call is priced from the usage it reported whether it
 * answered or failed after a paid response, and a call with none is never given an amount, so the
 * door charges the reserve.
 */
function judgeAttempt(
  agentOutcome: AutonomousSourcingRolePersonaWriterAgentOutcome,
  mapping: AutonomousSourcingRolePersonaWriterMapping,
  attempt: 1 | 2,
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
    if (code === "role_personas_output_invalid") {
      return {
        command: {
          ...tokens,
          answer: null,
          cost,
          errorCode: null,
          outcome: "refused",
          refusals: [{ path: "answer", reason: "output_invalid" }],
        },
        kind: "record",
      };
    }
    return {
      command: {
        ...tokens,
        answer: null,
        cost,
        errorCode: code,
        outcome: agentUnavailableCodes.has(code)
          ? "agent_unavailable"
          : "provider_failed",
        refusals: [],
      },
      kind: "record",
    };
  }
  const resolved = resolveAutonomousSourcingRolePersonaWriterAnswer(
    agentOutcome.output,
    mapping,
    { attempt },
  );
  if (resolved.outcome === "refused") {
    return {
      command: {
        ...tokens,
        answer: agentOutcome.output,
        cost,
        errorCode: null,
        outcome: "refused",
        refusals: resolved.refusals,
      },
      kind: "record",
    };
  }
  return {
    command: {
      ...tokens,
      answer: resolved.answer,
      cost,
      retiredPersonaIds: resolved.retiredPersonaIds,
      uncoveredTargetCompanyIds: resolved.uncoveredTargetCompanyIds,
      writes: resolved.writes,
    },
    counts: resolved.counts,
    kind: "complete",
  };
}

/**
 * One attempt of one claim of the run: claim, hints, begin, call, resolve, then settle with the
 * complete or the record door. The claim token, the inputs and the answer stay inside this step.
 * An attempt a crash left open was charged the reserve by the claim and is never sent again, and a
 * run that has made two paid calls makes no third. A refusal before the call (the gate is off, the
 * switch is off, the round ended, the prompt is off, a cap is reached) fails the run at no cost. A
 * throw from a settling door propagates: the AI run stays processing, and the next claim after the
 * lease settles it as interrupted instead of calling again.
 */
export async function runAutonomousSourcingPersonaWritingAttemptStep(
  dependencies: AutonomousSourcingPersonaWritingAttemptStepDependencies,
  command: Readonly<{ runId: string }>,
): Promise<AutonomousSourcingPersonaWritingAttemptStepResult> {
  const { doors } = dependencies;
  const clock = dependencies.clock ?? systemAiRunClock;

  const claim = await doors.claimAutonomousSourcingPersonaWriting(
    command.runId,
  );
  if (claim.outcome === "busy") {
    return attemptResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return attemptResult(claim.outcome);

  const fail = async (
    failureReason: AutonomousSourcingPersonaWritingFailureCode,
  ): Promise<AutonomousSourcingPersonaWritingAttemptStepResult> => {
    const failed = await doors.failAutonomousSourcingPersonaWriting({
      claimToken: claim.claimToken,
      failureReason,
      runId: command.runId,
    });
    if (failed.outcome !== "failed" && failed.outcome !== "replayed") {
      return attemptResult("stale");
    }
    return attemptResult("failed", { errorCode: failureReason });
  };

  if (!dependencies.rolePersonasEnabled) return fail("not_enabled");

  // The hints are read before the AI run is written: a port that throws then costs nothing.
  const hintsResult =
    await dependencies.hints.loadAutonomousSourcingPersonaSearchHints({
      roleId: claim.roleId,
      runId: command.runId,
    });
  const hintsUnavailable = hintsResult.outcome === "unavailable";
  const hints =
    hintsResult.outcome === "loaded"
      ? hintsResult.hints
      : emptyAutonomousSourcingPersonaSearchHints;

  // The feedback the upkeep froze for this run is read before the AI run is written too, for the
  // same reason. It is the same on both attempts: its rows are never updated.
  const feedbackResult = await doors.loadAutonomousSourcingPersonaRunFeedback(
    command.runId,
  );
  const feedback =
    feedbackResult.outcome === "loaded" ? feedbackResult.feedback : null;
  const feedbackLoaded = feedback !== null;

  // The persona each lesson is about is read before the AI run is written too, and a run that cannot
  // read it throws here: the call would otherwise send a lesson about one persona as a lesson about all.
  const lessonPersonasResult =
    await doors.loadAutonomousSourcingPersonaRunLessonPersonas(command.runId);
  if (lessonPersonasResult.outcome !== "loaded") {
    throw new Error("autonomous_sourcing_persona_writing_lessons_unavailable");
  }

  const begun = await doors.beginAutonomousSourcingPersonaWritingAttempt({
    claimToken: claim.claimToken,
    runId: command.runId,
  });
  if (begun.outcome !== "admitted") {
    switch (begun.outcome) {
      case "not_enabled":
      case "role_inactive":
      case "cycle_ended":
      case "prompt_unavailable":
      case "cycle_cap_reached":
      case "monthly_cap_reached":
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

  const { counts, mapping, request } =
    buildAutonomousSourcingRolePersonaWriterInput(
      begun.inputs,
      hints,
      begun.repair,
      feedback,
      lessonPersonasResult.lessons,
    );
  const carried = {
    feedbackLoaded,
    hintsUnavailable,
    lessonsForInactivePersonas: counts.lessonsForInactivePersonas,
  } as const;
  let agentOutcome: AutonomousSourcingRolePersonaWriterAgentOutcome;
  try {
    agentOutcome = await dependencies.agent.writeRolePersonas({
      input: request,
      jsonSchema: begun.prompt.jsonSchema,
      model: begun.prompt.model,
      promptTemplate: begun.prompt.promptTemplate,
      reasoningEffort: begun.prompt.reasoningEffort,
    });
  } catch {
    // The call may have been sent, so the attempt is settled as a failure the door charges the
    // reserve for, instead of left processing for a lease to find.
    agentOutcome = {
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: false,
    };
  }

  const settled = judgeAttempt(
    agentOutcome,
    mapping,
    begun.attemptNumber,
    begun.prompt.model,
    clock,
  );

  if (settled.kind === "record") {
    const recorded = await doors.recordAutonomousSourcingPersonaWritingAttempt({
      ...settled.command,
      aiRunId: begun.aiRunId,
      runId: command.runId,
    });
    switch (recorded.outcome) {
      case "retry":
        return attemptResult("retry", {
          agentCalled: true,
          ...carried,
        });
      case "failed":
        return attemptResult("failed", {
          agentCalled: true,
          errorCode: recorded.errorCode,
          ...carried,
        });
      case "replayed":
      case "stale":
        return attemptResult("stale", {
          agentCalled: true,
          ...carried,
        });
      case "not_found":
        return attemptResult("not_found", {
          agentCalled: true,
          ...carried,
        });
      case "invalid_request":
        // The call was paid and cannot be recorded, so retrying the step must not call the agent
        // again: the AI run stays processing until its lease lapses.
        throw new Error("autonomous_sourcing_persona_writing_record_refused");
    }
  }

  const completed = await doors.completeAutonomousSourcingPersonaWriting({
    ...settled.command,
    aiRunId: begun.aiRunId,
    claimToken: claim.claimToken,
    runId: command.runId,
  });
  switch (completed.outcome) {
    case "completed":
    case "replayed":
      return attemptResult("completed", {
        agentCalled: true,
        counts: {
          ...settled.counts,
          personasKept: completed.personasKept,
          personasRetired: completed.personasRetired,
          personasWritten: completed.personasWritten,
        },
        ...carried,
      });
    case "completion_refused":
      return attemptResult("failed", {
        agentCalled: true,
        counts: settled.counts,
        errorCode: "completion_refused",
        ...carried,
      });
    case "stale":
      return attemptResult("stale", {
        agentCalled: true,
        ...carried,
      });
    case "not_found":
      return attemptResult("not_found", {
        agentCalled: true,
        ...carried,
      });
    case "invalid_request":
      throw new Error("autonomous_sourcing_persona_writing_complete_refused");
  }
}
