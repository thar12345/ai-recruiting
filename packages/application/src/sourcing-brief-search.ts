/**
 * PRO-586. Turns a ready search brief and what the agent wrote into the
 * checklist spec v2 a paid search runs on. Code builds every requirement from
 * the brief, so the Member's answers are never reworded by a model; the agent
 * writes only a summary, the query variants the search provider is asked, and a
 * few ranking preferences. The result then goes through the same check a
 * proposal of the old sourcing chat passes before it is saved.
 */

import {
  sourcingBriefDegreeLevels,
  sourcingBriefSeniorityLevels,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistSpecV2Schema,
  type SourcingChecklistFundingStage,
  textMentionsProtectedAttribute,
  type SourcingBrief,
  type SourcingChecklistCriterionV2,
  type SourcingChecklistRequirementV2,
  type SourcingChecklistSpecV2,
} from "@provena/contracts";
import {
  sourcingBriefReadiness,
  type RoleBrainApprovalState,
} from "@provena/domain";

import { sourcingBriefCodeRequirements } from "./sourcing-brief.ts";
import type { SourcingChatTurnFailureReason } from "./sourcing-chat-turn.ts";
import { checkSourcingProposalForSave } from "./sourcing-proposal-check.ts";

/** What the spec holds: twelve requirements and twelve judgement criteria. */
export const sourcingBriefSearchMaximumRequirements = 12;
export const sourcingBriefSearchMaximumJudgementCriteria = 12;
export const sourcingBriefSearchMaximumPreferences = 5;
export const sourcingBriefSearchMaximumVariants = 25;

/** The longest text one judgement criterion holds. */
const maximumJudgementTextLength = 300;
const maximumLabelLength = 200;

/** What the agent writes; everything else comes from the brief. */
export type SourcingBriefSearchModelInput = Readonly<{
  /** Up to five things worth ranking higher, in the Member's terms. */
  preferences: readonly string[];
  /** The persona of the search, stored as the version's prompt. */
  summary: string;
  variants: readonly Readonly<{ numResults: number; query: string }>[];
}>;

export type SourcingBriefSearchRefusal =
  | Readonly<{
      reason: "brief_not_ready";
    }>
  | Readonly<{
      reason: "brief_too_many_requirements";
    }>
  | Readonly<{
      /** A judgement built from the brief would pass what a criterion holds. */
      reason: "brief_text_too_long";
    }>
  | Readonly<{
      reason: "summary_protected_attribute";
    }>
  | Readonly<{
      /** The check's own reason: schema, grounding, protected wording or cost. */
      reason: SourcingChatTurnFailureReason;
    }>;

export type CompileSourcingBriefSearchResult =
  | Readonly<{
      ok: true;
      promptText: string;
      spec: SourcingChecklistSpecV2;
    }>
  | Readonly<{ ok: false; refusal: SourcingBriefSearchRefusal }>;

function refused(
  refusal: SourcingBriefSearchRefusal,
): CompileSourcingBriefSearchResult {
  return Object.freeze({ ok: false, refusal: Object.freeze(refusal) });
}

const seniorityLevelLabels = {
  director: "director",
  executive: "executive",
  junior: "junior",
  lead: "lead",
  manager: "manager",
  mid: "mid-level",
  senior: "senior",
} as const satisfies Record<
  (typeof sourcingBriefSeniorityLevels)[number],
  string
>;

const degreeLevelLabels = {
  bachelor: "bachelor's degree",
  doctorate: "doctorate",
  master: "master's degree",
  other: "degree",
} as const satisfies Record<(typeof sourcingBriefDegreeLevels)[number], string>;

const fundingStageLabels = {
  growth: "growth",
  ipo: "IPO",
  pre_seed: "pre-seed",
  seed: "seed",
  series_a: "Series A",
  series_b: "Series B",
  series_c: "Series C",
  series_d: "Series D",
  series_e: "Series E",
  series_f: "Series F",
  series_g: "Series G",
  series_h: "Series H",
} as const satisfies Record<SourcingChecklistFundingStage, string>;

function orList(values: readonly string[]): string {
  if (values.length <= 1) return values.join("");
  return `${values.slice(0, -1).join(", ")} or ${values.at(-1) ?? ""}`;
}

function cut(text: string, maximum: number): string {
  return text.length <= maximum
    ? text
    : `${text.slice(0, maximum - 1).trimEnd()}…`;
}

function originOf(source: string | null) {
  return source === "member" ? ("member" as const) : ("agent" as const);
}

function judgementRequirement(
  id: string,
  text: string,
  origin: "agent" | "member",
): SourcingChecklistRequirementV2 {
  return {
    allowance: { max: null, min: null },
    id,
    label: cut(text, maximumLabelLength),
    origin,
    rule: { kind: "judgement", text },
  };
}

/** What a person's seniority answer asks, as one sentence; null when it asks nothing of a judge. */
function seniorityJudgementText(
  answer: NonNullable<SourcingBrief["items"]["seniority"]["answer"]>,
): string | null {
  const level =
    answer.levels.length === 0
      ? null
      : `at the ${orList(answer.levels.map((value) => seniorityLevelLabels[value]))} level`;
  const team =
    answer.leadsTeam === null
      ? null
      : answer.leadsTeam
        ? "leads a team"
        : "does not lead a team";
  if (level !== null && team !== null) return `Works ${level} and ${team}`;
  if (level !== null) return `Works ${level}`;
  if (team !== null) return `${team.charAt(0).toUpperCase()}${team.slice(1)}`;
  return null;
}

/**
 * What a company-type answer asks of the current employer, as one sentence;
 * null when the answer is "any" or states nothing.
 */
function companyTypeJudgementText(
  answer: NonNullable<SourcingBrief["items"]["company_type"]["answer"]>,
): string | null {
  const clauses = [
    answer.description === null ? null : `matches ${answer.description}`,
    answer.industries.length === 0
      ? null
      : `works in ${orList(answer.industries)}`,
    answer.fundingStages.length === 0
      ? null
      : `is at the ${orList(answer.fundingStages.map((stage) => fundingStageLabels[stage]))} funding stage`,
    answer.minTotalRaisedUsd === null
      ? null
      : `has raised at least $${answer.minTotalRaisedUsd.toLocaleString("en-US")}`,
    answer.highGrowth === null
      ? null
      : answer.highGrowth
        ? "is growing fast"
        : "is not a high-growth company",
  ].filter((clause): clause is string => clause !== null);
  if (answer.any || clauses.length === 0) return null;
  const last = clauses.at(-1) ?? "";
  const body =
    clauses.length === 1
      ? last
      : `${clauses.slice(0, -1).join(", ")} and ${last}`;
  return `Works at a company that ${body}`;
}

function educationJudgementText(
  answer: NonNullable<SourcingBrief["items"]["education"]["answer"]>,
): string | null {
  const degree =
    answer.degreeLevels.length === 0
      ? null
      : orList(answer.degreeLevels.map((value) => degreeLevelLabels[value]));
  const fields = answer.fields.length === 0 ? null : orList(answer.fields);
  if (degree !== null && fields !== null) {
    return `Holds a ${degree} in ${fields}`;
  }
  if (degree !== null) return `Holds a ${degree}`;
  if (fields !== null) return `Has a degree in ${fields}`;
  return null;
}

/**
 * The requirements and the preferences a brief states, and nothing the agent
 * chose. Null when the brief asks for more than one search holds.
 */
function briefRequirements(brief: SourcingBrief): Readonly<{
  preferences: readonly string[];
  requirements: readonly SourcingChecklistRequirementV2[];
}> | null {
  const requirements: SourcingChecklistRequirementV2[] = [
    ...sourcingBriefCodeRequirements(brief),
  ];
  const preferences: string[] = [];

  const {
    company_type: companyType,
    education,
    must_haves: mustHaves,
    seniority,
  } = brief.items;

  const companyTypeAnswer = companyType.answer;
  if (companyType.status === "answered" && companyTypeAnswer !== null) {
    const text = companyTypeJudgementText(companyTypeAnswer);
    if (text !== null) preferences.push(text);
  }

  const seniorityAnswer = seniority.answer;
  if (
    seniority.status === "answered" &&
    seniorityAnswer !== null &&
    !seniorityAnswer.any
  ) {
    const min =
      seniorityAnswer.minYears !== null && seniorityAnswer.minYears > 0
        ? seniorityAnswer.minYears
        : null;
    const max = seniorityAnswer.maxYears;
    if (min !== null || max !== null) {
      const rule = { kind: "years_of_experience" as const, max, min };
      requirements.push({
        allowance: sourcingChecklistDefaultAllowance(rule),
        id: "brief-seniority-years",
        label:
          min !== null && max !== null
            ? `${String(min)} to ${String(max)} years of experience`
            : min !== null
              ? `At least ${String(min)} years of experience`
              : `At most ${String(max)} years of experience`,
        origin: originOf(seniority.source),
        rule,
      });
    }
    const text = seniorityJudgementText(seniorityAnswer);
    if (text !== null) {
      requirements.push(
        judgementRequirement(
          "brief-seniority-level",
          text,
          originOf(seniority.source),
        ),
      );
    }
  }

  const educationAnswer = education.answer;
  if (education.status === "answered" && educationAnswer !== null) {
    const required = education.requiredBecause !== null;
    const degreeText = educationJudgementText(educationAnswer);
    if (required) {
      if (educationAnswer.schools.length > 0) {
        requirements.push({
          allowance: { max: null, min: null },
          id: "brief-education-school",
          label: cut(
            `Studied at ${orList(educationAnswer.schools)}`,
            maximumLabelLength,
          ),
          origin: originOf(education.source),
          rule: { kind: "school", values: [...educationAnswer.schools] },
        });
      }
      if (degreeText !== null) {
        requirements.push(
          judgementRequirement(
            "brief-education-degree",
            degreeText,
            originOf(education.source),
          ),
        );
      }
    } else {
      const parts = [
        degreeText,
        educationAnswer.schools.length === 0
          ? null
          : `studied at ${orList(educationAnswer.schools)}`,
      ].filter((part): part is string => part !== null);
      if (parts.length > 0) {
        const [first = "", ...rest] = parts;
        preferences.push([first, ...rest].join("; "));
      }
    }
  }

  const mustHaveAnswer = mustHaves.answer;
  if (mustHaves.status === "answered" && mustHaveAnswer !== null) {
    const seen = new Set<string>();
    for (const entry of mustHaveAnswer.mustHaves) {
      if (seen.has(entry.text)) continue;
      seen.add(entry.text);
      requirements.push(
        judgementRequirement(
          `brief-must-have-${String(seen.size)}`,
          entry.text,
          originOf(entry.origin),
        ),
      );
    }
  }

  const judgementCount = requirements.filter(
    (requirement) => requirement.rule.kind === "judgement",
  ).length;
  if (
    requirements.length > sourcingBriefSearchMaximumRequirements ||
    judgementCount > sourcingBriefSearchMaximumJudgementCriteria
  ) {
    return null;
  }
  return { preferences, requirements };
}

const defaultPreferenceWeight = "medium" as const;

function preferenceCriterion(text: string): SourcingChecklistCriterionV2 {
  return {
    companyIds: null,
    kind: "judgement",
    max: null,
    min: null,
    signal: null,
    text,
    values: null,
    weight: defaultPreferenceWeight,
  };
}

/**
 * Builds the search of a ready brief: the Role Brain is approved and no
 * question waits; open and skipped items add nothing. The refusals are tokens the tool turns
 * into a reason for the agent; none carries brief text. Pure.
 *
 * The compensation answer is not compiled: a search provider's profile holds no
 * pay, so it stays in the brief for the Member and the recruiter to read.
 */
export function compileSourcingBriefSearch(
  brief: SourcingBrief,
  input: SourcingBriefSearchModelInput,
  context: Readonly<{
    grounded: ReadonlyMap<string, string>;
    maximumCostMicroUsd: number;
    roleBrainState: RoleBrainApprovalState;
  }>,
): CompileSourcingBriefSearchResult {
  if (!sourcingBriefReadiness(brief, context.roleBrainState).ready) {
    return refused({ reason: "brief_not_ready" });
  }
  if (textMentionsProtectedAttribute(input.summary)) {
    return refused({ reason: "summary_protected_attribute" });
  }

  const built = briefRequirements(brief);
  if (built === null) return refused({ reason: "brief_too_many_requirements" });

  const preferenceTexts = [
    ...built.preferences,
    ...input.preferences.slice(0, sourcingBriefSearchMaximumPreferences),
  ];
  const seenPreferences = new Set<string>();
  const ranking: SourcingChecklistCriterionV2[] = [];
  for (const text of preferenceTexts) {
    if (seenPreferences.has(text)) continue;
    seenPreferences.add(text);
    ranking.push(preferenceCriterion(text));
  }
  const requirementJudgements = built.requirements.filter(
    (requirement) => requirement.rule.kind === "judgement",
  ).length;
  if (
    requirementJudgements + ranking.length >
    sourcingBriefSearchMaximumJudgementCriteria
  ) {
    return refused({ reason: "brief_too_many_requirements" });
  }

  const texts = [
    ...built.requirements.flatMap((requirement) =>
      requirement.rule.kind === "judgement" ? [requirement.rule.text] : [],
    ),
    ...ranking.flatMap((criterion) =>
      criterion.text === null ? [] : [criterion.text],
    ),
  ];
  if (texts.some((text) => text.length > maximumJudgementTextLength)) {
    return refused({ reason: "brief_text_too_long" });
  }

  const checked = checkSourcingProposalForSave(
    {
      additions: [],
      promptText: input.summary,
      spec: {
        definitions: [],
        kind: "checklist",
        notes: { answers: [], assumptions: [] },
        queryPlan: { schemaVersion: 1, variants: [...input.variants] },
        ranking,
        requirements: [...built.requirements],
        schemaVersion: 2,
      },
    },
    {
      baseSpec: null,
      grounded: context.grounded,
      maximumCostMicroUsd: context.maximumCostMicroUsd,
    },
  );
  if (!checked.ok) return refused({ reason: checked.detail.reason });

  const spec = sourcingChecklistSpecV2Schema.parse(
    checked.groundedProposal.spec,
  );
  return Object.freeze({
    ok: true,
    promptText: checked.groundedProposal.promptText,
    spec,
  });
}
