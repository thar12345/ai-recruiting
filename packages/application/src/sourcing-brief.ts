/**
 * PRO-585. The checks the application makes on a Role's search brief before it
 * is stored or used: every company is one a lookup in this conversation found,
 * age and gender wording only ever comes from the Member, and a requirement for
 * education cites a Role Brain item that is about education.
 */

import {
  textMentionsProtectedAttribute,
  type SourcingBriefV1,
  type SourcingChecklistRequirementV2,
} from "@provena/contracts";
import type { SourcingBriefItemKey } from "@provena/domain";

type CompanyAnswerKey = Extract<
  SourcingBriefItemKey,
  "excluded_companies" | "target_companies"
>;
const companyAnswerKeys = Object.freeze([
  "target_companies",
  "excluded_companies",
] as const satisfies readonly CompanyAnswerKey[]);

/** The most ungrounded ids one refusal names. */
const maximumReportedIds = 20;

function briefCompanies(brief: SourcingBriefV1) {
  return companyAnswerKeys.flatMap(
    (key) => brief.items[key].answer?.companies ?? [],
  );
}

/** Every provider company id the brief names, deduplicated in first-seen order. */
export function sourcingBriefCompanyIds(
  brief: SourcingBriefV1,
): readonly string[] {
  return Object.freeze([
    ...new Set(
      briefCompanies(brief).map((company) => company.providerCompanyId),
    ),
  ]);
}

/**
 * The ids a brief names that no lookup in the conversation returned,
 * deduplicated in first-seen order and bounded to twenty. A company the model
 * only remembers or guesses is never searched for.
 */
export function ungroundedSourcingBriefCompanyIds(
  brief: SourcingBriefV1,
  known: ReadonlySet<string>,
): readonly string[] {
  return Object.freeze(
    sourcingBriefCompanyIds(brief)
      .filter((id) => !known.has(id))
      .slice(0, maximumReportedIds),
  );
}

export function everySourcingBriefCompanyIdKnown(
  brief: SourcingBriefV1,
  known: ReadonlySet<string>,
): boolean {
  return sourcingBriefCompanyIds(brief).every((id) => known.has(id));
}

/**
 * A grounded id's display name is overwritten with the lookup's own name: the
 * model's spelling is discarded, as it is for a checklist spec.
 */
export function withGroundedSourcingBriefNames(
  brief: SourcingBriefV1,
  grounded: ReadonlyMap<string, string>,
): SourcingBriefV1 {
  if (grounded.size === 0) return brief;
  const regrounded = (key: CompanyAnswerKey) => {
    const item = brief.items[key];
    const { answer } = item;
    if (answer === null) return item;
    return {
      ...item,
      answer: {
        ...answer,
        companies: answer.companies.map((company) => ({
          ...company,
          name: grounded.get(company.providerCompanyId) ?? company.name,
        })),
      },
    };
  };
  return {
    ...brief,
    items: {
      ...brief.items,
      excluded_companies: regrounded("excluded_companies"),
      target_companies: regrounded("target_companies"),
    },
  };
}

export type SourcingBriefProtectedAttributeFinding = Readonly<{
  itemKey: SourcingBriefItemKey;
  /** `places[0]`, `mustHaves[1]`, `note` or the like; never the text itself. */
  path: string;
}>;

/**
 * Age and gender are requirements the Member asked for and nothing else. Free
 * text the agent wrote, or a Brain supplied, may not ask for either; text the
 * Member gave is left alone. Company names are not screened: they come from a
 * lookup whose own query is screened, and a company called "Young & Co" is
 * still a company.
 */
export function sourcingBriefProtectedAttributeFindings(
  brief: SourcingBriefV1,
): readonly SourcingBriefProtectedAttributeFinding[] {
  const findings: SourcingBriefProtectedAttributeFinding[] = [];
  const screen = (
    itemKey: SourcingBriefItemKey,
    origin: string | null,
    path: string,
    value: string | null,
  ) => {
    if (origin === "member" || value === null) return;
    if (textMentionsProtectedAttribute(value)) findings.push({ itemKey, path });
  };

  for (const key of companyAnswerKeys) {
    const item = brief.items[key];
    screen(key, item.source, "description", item.answer?.description ?? null);
  }
  const {
    education,
    location,
    compensation,
    must_haves: mustHaves,
  } = brief.items;
  location.answer?.places.forEach((place, index) => {
    screen("location", location.source, `places[${String(index)}]`, place);
  });
  education.answer?.fields.forEach((field, index) => {
    screen("education", education.source, `fields[${String(index)}]`, field);
  });
  education.answer?.schools.forEach((school, index) => {
    screen("education", education.source, `schools[${String(index)}]`, school);
  });
  screen(
    "compensation",
    compensation.source,
    "note",
    compensation.answer?.note ?? null,
  );
  mustHaves.answer?.mustHaves.forEach((entry, index) => {
    screen(
      "must_haves",
      entry.origin,
      `mustHaves[${String(index)}]`,
      entry.text,
    );
  });
  return Object.freeze(findings);
}

const educationKeywordPattern =
  /\b(?:degree|diploma|bachelor|bachelors|master|masters|doctorate|doctoral|phd|ph\.d|mba|bsc|b\.sc|msc|m\.sc|university|college|graduate|graduated|alumni|alumnus)\b/iu;

/** True when a Role Brain item is about education. */
export function textMentionsEducation(text: string): boolean {
  return educationKeywordPattern.test(text.normalize("NFC"));
}

export type SourcingBriefRoleBrainItems = Readonly<{
  items: readonly Readonly<{
    ordinal: number;
    section: string;
    text: string;
  }>[];
  versionId: string | null;
}>;

export type SourcingBriefEducationProblem =
  | "education_cite_not_education"
  | "education_cite_unknown"
  | "education_cite_wrong_version";

/**
 * The Role Brain cannot name an education section, so the agent must cite the
 * `must_have` item it read the requirement from. The cited item has to exist in
 * the Role Brain version the brief was built against and has to be about
 * education, so a model cannot make education required, or drop it, by
 * inventing a citation. The Member's own say-so needs no citation.
 */
export function sourcingBriefEducationProblem(
  brief: SourcingBriefV1,
  roleBrain: SourcingBriefRoleBrainItems,
): SourcingBriefEducationProblem | null {
  const because = brief.items.education.requiredBecause;
  if (because === null || because.kind === "member") return null;
  if (
    roleBrain.versionId === null ||
    because.roleBrainVersionId !== roleBrain.versionId ||
    because.roleBrainVersionId !== brief.roleBrainVersionId
  ) {
    return "education_cite_wrong_version";
  }
  const cited = roleBrain.items.find(
    (item) => item.ordinal === because.ordinal && item.section === "must_have",
  );
  if (cited === undefined) return "education_cite_unknown";
  return textMentionsEducation(cited.text)
    ? null
    : "education_cite_not_education";
}

const maximumRequirementLabelLength = 200;

function companiesLabel(prefix: string, names: readonly string[]): string {
  const label = `${prefix} ${names.join(", ")}`;
  return label.length <= maximumRequirementLabelLength
    ? label
    : `${label.slice(0, maximumRequirementLabelLength - 1)}\u2026`;
}

/**
 * PRO-494. The code rules a brief says in full: named employers, excluded
 * employers and the countries a person may be located in. An item answered
 * "any", or only by a description or a place no country can be read from,
 * produces nothing here. Seniority, education, the query plan and ranking are
 * left to the step that turns a ready brief into a search. A requirement is
 * the Member's own when the Member gave the answer, and the agent's otherwise.
 */
export function sourcingBriefCodeRequirements(
  brief: SourcingBriefV1,
): readonly SourcingChecklistRequirementV2[] {
  const requirements: SourcingChecklistRequirementV2[] = [];
  const allowance = { max: null, min: null } as const;
  const originOf = (source: string | null) =>
    source === "member" ? ("member" as const) : ("agent" as const);

  const {
    excluded_companies: excluded,
    location,
    target_companies: target,
  } = brief.items;

  const targetAnswer = target.answer;
  if (
    target.status === "answered" &&
    targetAnswer !== null &&
    !targetAnswer.any &&
    targetAnswer.companies.length > 0
  ) {
    requirements.push({
      allowance,
      id: "brief-target-companies",
      label: companiesLabel(
        targetAnswer.quantifier === "current" ? "Currently at" : "Worked at",
        targetAnswer.companies.map((company) => company.name),
      ),
      origin: originOf(target.source),
      rule: {
        companyIds: targetAnswer.companies.map((c) => c.providerCompanyId),
        kind: "employer",
        quantifier: targetAnswer.quantifier,
        values: targetAnswer.companies.map((company) => company.name),
      },
    });
  }

  const excludedAnswer = excluded.answer;
  if (
    excluded.status === "answered" &&
    excludedAnswer !== null &&
    !excludedAnswer.any &&
    excludedAnswer.companies.length > 0
  ) {
    requirements.push({
      allowance,
      id: "brief-excluded-companies",
      label: companiesLabel(
        excludedAnswer.quantifier === "current"
          ? "Not currently at"
          : "Never worked at",
        excludedAnswer.companies.map((company) => company.name),
      ),
      origin: originOf(excluded.source),
      rule: {
        kind: "group",
        op: "not",
        rules: [
          {
            companyIds: excludedAnswer.companies.map(
              (company) => company.providerCompanyId,
            ),
            kind: "employer",
            quantifier: excludedAnswer.quantifier,
            values: excludedAnswer.companies.map((company) => company.name),
          },
        ],
      },
    });
  }

  const locationAnswer = location.answer;
  if (
    location.status === "answered" &&
    locationAnswer !== null &&
    !locationAnswer.any &&
    locationAnswer.countryCodes.length > 0
  ) {
    requirements.push({
      allowance,
      id: "brief-location",
      label: `Located in ${locationAnswer.countryCodes.join(", ")}`,
      origin: originOf(location.source),
      rule: {
        countryCodes: [...locationAnswer.countryCodes],
        kind: "person_country",
      },
    });
  }
  return Object.freeze(requirements);
}
