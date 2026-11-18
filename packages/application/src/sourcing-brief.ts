/**
 * PRO-585. The checks the application makes on a Role's search brief before it
 * is stored or used: every company is one a lookup in this conversation found,
 * age and gender wording only ever comes from the Member, a requirement for
 * education cites a Role Brain item that is about education, and an answer the
 * Role Brain filled cites the lines of the approved version it read.
 */

import {
  sourcingBriefMaximumOptionLabelLength,
  sourcingBriefPendingItemKeys,
  sourcingBriefStoredSchema,
  sourcingBriefV1Schema,
  sourcingBriefV2Schema,
  textMentionsProtectedAttribute,
  type SourcingBrief,
  type SourcingBriefCardAnswer,
  type SourcingBriefCompaniesAnswer,
  type SourcingBriefQuestion,
  type SourcingChecklistRequirementV2,
} from "@provena/contracts";
import {
  projectSourcingUnlock,
  sourcingBriefItemKeys,
  sourcingBriefReadiness,
  sourcingBriefRoleBrainSectionsByItem,
  type RoleBrainApprovalState,
  type SourcingBriefItemKey,
  type SourcingBriefReadiness,
  type SourcingLockReason,
} from "@provena/domain";

import { isUuid } from "./agent-conversation.ts";
import { canonicalSourcingBriefJson } from "./sourcing-brief-change.ts";
import {
  loadAgentRoleBrief,
  type AgentRoleBriefPort,
} from "./agent-role-brief.ts";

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

function briefCompanies(brief: SourcingBrief) {
  return companyAnswerKeys.flatMap(
    (key) => brief.items[key].answer?.companies ?? [],
  );
}

/** Every provider company id the brief names, deduplicated in first-seen order. */
export function sourcingBriefCompanyIds(
  brief: SourcingBrief,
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
  brief: SourcingBrief,
  known: ReadonlySet<string>,
): readonly string[] {
  return Object.freeze(
    sourcingBriefCompanyIds(brief)
      .filter((id) => !known.has(id))
      .slice(0, maximumReportedIds),
  );
}

export function everySourcingBriefCompanyIdKnown(
  brief: SourcingBrief,
  known: ReadonlySet<string>,
): boolean {
  return sourcingBriefCompanyIds(brief).every((id) => known.has(id));
}

/**
 * A grounded id's display name is overwritten with the lookup's own name: the
 * model's spelling is discarded, as it is for a checklist spec.
 */
export function withGroundedSourcingBriefNames(
  brief: SourcingBrief,
  grounded: ReadonlyMap<string, string>,
): SourcingBrief {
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
 * text the agent wrote, or a Brain supplied, may not ask for either. Text
 * claimed as the Member's is left alone only when `isMemberText` confirms it,
 * so a writer cannot launder wording by naming the Member as its origin. Company names are not screened: they come from a
 * lookup whose own query is screened, and a company called "Young & Co" is
 * still a company.
 */
export function sourcingBriefProtectedAttributeFindings(
  brief: SourcingBrief,
  /** Whether text a writer claims is the Member's really is: Member-origin text that is not is screened like the agent's. */
  isMemberText: (text: string) => boolean,
): readonly SourcingBriefProtectedAttributeFinding[] {
  const findings: SourcingBriefProtectedAttributeFinding[] = [];
  const screen = (
    itemKey: SourcingBriefItemKey,
    origin: string | null,
    path: string,
    value: string | null,
  ) => {
    if (value === null) return;
    if (origin === "member" && isMemberText(value)) return;
    if (textMentionsProtectedAttribute(value)) findings.push({ itemKey, path });
  };

  for (const key of companyAnswerKeys) {
    const item = brief.items[key];
    screen(key, item.source, "description", item.answer?.description ?? null);
  }
  const {
    company_type: companyType,
    education,
    location,
    compensation,
    must_haves: mustHaves,
  } = brief.items;
  screen(
    "company_type",
    companyType.source,
    "description",
    companyType.answer?.description ?? null,
  );
  companyType.answer?.industries.forEach((industry, index) => {
    screen(
      "company_type",
      companyType.source,
      `industries[${String(index)}]`,
      industry,
    );
  });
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
  brief: SourcingBrief,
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

export type SourcingBriefCitationProblem =
  | "citation_missing"
  | "citation_section_mismatch"
  | "citation_unknown"
  | "citation_wrong_version";

export type SourcingBriefCitationRoleBrain = SourcingBriefRoleBrainItems &
  Readonly<{ state: RoleBrainApprovalState }>;

/** True when the item's answer rests on the Role Brain, so it must cite the lines it read. */
export function sourcingBriefItemRestsOnRoleBrain(
  brief: SourcingBrief,
  key: SourcingBriefItemKey,
): boolean {
  const item = brief.items[key];
  if (item.status !== "answered") return false;
  if (item.source === "role_brain") return true;
  return (
    key === "must_haves" &&
    brief.items.must_haves.answer?.mustHaves.some(
      (entry) => entry.origin === "role_brain",
    ) === true
  );
}

/**
 * An answer the Role Brain filled stands only on lines of the Role Brain
 * version the Member approved. For each of `keys` that rests on the Role Brain,
 * the first citation problem: none cited, a line of another version or of a
 * Brain that is not approved, a line from a section that cannot support the
 * item, or a line the version does not have. The model cannot make a Brain
 * answer by inventing a citation. Keys not named are not looked at, so an
 * answer stored before citations existed stays valid until it changes.
 */
export function sourcingBriefCitationProblem(
  brief: SourcingBrief,
  roleBrain: SourcingBriefCitationRoleBrain,
  keys: readonly SourcingBriefItemKey[],
): Readonly<{
  itemKey: SourcingBriefItemKey;
  problem: SourcingBriefCitationProblem;
}> | null {
  for (const itemKey of keys) {
    if (!sourcingBriefItemRestsOnRoleBrain(brief, itemKey)) continue;
    const { citations } = brief.items[itemKey];
    if (citations.length === 0) return { itemKey, problem: "citation_missing" };
    const allowed: readonly string[] =
      sourcingBriefRoleBrainSectionsByItem[itemKey];
    for (const citation of citations) {
      if (
        roleBrain.state !== "approved" ||
        roleBrain.versionId === null ||
        citation.roleBrainVersionId !== roleBrain.versionId ||
        citation.roleBrainVersionId !== brief.roleBrainVersionId
      ) {
        return { itemKey, problem: "citation_wrong_version" };
      }
      if (!allowed.includes(citation.section)) {
        return { itemKey, problem: "citation_section_mismatch" };
      }
      const read = roleBrain.items.some(
        (line) =>
          line.ordinal === citation.ordinal &&
          line.section === citation.section,
      );
      if (!read) return { itemKey, problem: "citation_unknown" };
    }
  }
  return null;
}

/**
 * The brief pinned to the Role Brain version that is current now, so an answer
 * the Role Brain fills can cite it. A brief that already rests on another
 * version through a citation, a pending recommendation or a Role Brain
 * education requirement keeps its pin: re-reading those answers is a separate
 * step, and a pin that moved under them would orphan them.
 */
export function withCurrentRoleBrainVersion(
  brief: SourcingBrief,
  versionId: string | null,
): SourcingBrief {
  if (versionId === null || brief.roleBrainVersionId === versionId) {
    return brief;
  }
  const pinned =
    Object.values(brief.items).some((item) => item.citations.length > 0) ||
    brief.items.education.requiredBecause?.kind === "role_brain" ||
    (brief.pendingQuestion?.kind === "card" &&
      brief.pendingQuestion.questions.some(
        (question) => question.recommendedFrom.source === "role_brain",
      ));
  return pinned ? brief : { ...brief, roleBrainVersionId: versionId };
}

/**
 * The brief with its pending question cleared once none of the items it waits
 * on is still open. A card waits until every one of its items is answered or
 * skipped; the given brief is not changed.
 */
export function clearResolvedPendingQuestion(
  brief: SourcingBrief,
): SourcingBrief {
  if (brief.pendingQuestion === null) return brief;
  const waiting = sourcingBriefPendingItemKeys(brief.pendingQuestion).some(
    (key) => brief.items[key].status === "open",
  );
  return waiting ? brief : { ...brief, pendingQuestion: null };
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
  brief: SourcingBrief,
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

// ---------------------------------------------------------------------------
// The port and the two commands over it
// ---------------------------------------------------------------------------

export type SourcingBriefActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export const sourcingBriefWriters = Object.freeze(["agent", "member"] as const);
export type SourcingBriefWriter = (typeof sourcingBriefWriters)[number];

/** One stored version as the database returns it, before the brief is validated. */
export type StoredSourcingBriefRecord = Readonly<{
  briefId: string;
  briefJson: unknown;
  createdAt: Date;
  source: SourcingBriefWriter;
  versionNumber: number;
}>;

type BriefRefusal<Outcome extends string> = Readonly<{ outcome: Outcome }>;

export type LoadAgentSourcingBriefOutcome =
  | Readonly<{ outcome: "loaded"; record: StoredSourcingBriefRecord }>
  | BriefRefusal<"actor_forbidden" | "invalid_request" | "none" | "not_found">;

export type SaveAgentSourcingBriefCommand = SourcingBriefActor &
  Readonly<{
    briefJson: SourcingBrief;
    conversationId: string;
    correlationId: string;
    expectedVersion: number;
    roleId: string;
    source: SourcingBriefWriter;
    /** The running tool call of an `agent` write; null for a `member` write. */
    toolCallId: string | null;
  }>;

export type SaveAgentSourcingBriefOutcome =
  | Readonly<{
      briefId: string;
      outcome: "saved" | "unchanged";
      versionNumber: number;
    }>
  | Readonly<{
      currentVersion: number;
      outcome: "company_ungrounded" | "conflict";
    }>
  | BriefRefusal<
      | "actor_forbidden"
      | "conversation_archived"
      | "invalid_request"
      | "not_found"
      | "role_archived"
      | "role_not_in_focus"
      | "turn_running"
    >;

export type GroundedCompany = Readonly<{
  name: string;
  providerCompanyId: string;
}>;

export type LoadAgentConversationGroundedCompaniesOutcome =
  | Readonly<{ companies: readonly GroundedCompany[]; outcome: "loaded" }>
  | BriefRefusal<"actor_forbidden" | "invalid_request" | "not_found">;

export interface SourcingBriefPort {
  loadAgentSourcingBrief(
    command: SourcingBriefActor &
      Readonly<{ conversationId: string; roleId: string }>,
  ): Promise<LoadAgentSourcingBriefOutcome>;
  saveAgentSourcingBrief(
    command: SaveAgentSourcingBriefCommand,
  ): Promise<SaveAgentSourcingBriefOutcome>;
  loadAgentConversationGroundedCompanies(
    command: SourcingBriefActor & Readonly<{ conversationId: string }>,
  ): Promise<LoadAgentConversationGroundedCompaniesOutcome>;
}

export type SourcingBriefReadError =
  | "sourcing_brief_forbidden"
  | "sourcing_brief_not_found"
  | "sourcing_brief_unreadable";

export type LoadSourcingBriefQuery = SourcingBriefActor &
  Readonly<{ conversationId: string; roleId: string }>;

export type LoadSourcingBriefResult =
  | Readonly<{
      brief: SourcingBrief;
      briefId: string;
      createdAt: Date;
      ok: true;
      source: SourcingBriefWriter;
      state: "loaded";
      versionNumber: number;
    }>
  | Readonly<{ ok: true; state: "none" }>
  | Readonly<{ error: Readonly<{ code: SourcingBriefReadError }>; ok: false }>;

function readFailure(code: SourcingBriefReadError) {
  return Object.freeze({
    error: Object.freeze({ code }),
    ok: false as const,
  });
}

/**
 * The newest version of a Role's brief in a conversation, validated and, when
 * it was stored as version 1, upgraded to version 2 with the same answers.
 * Readiness needs the Role Brain's state, so the caller works it out with
 * `sourcingBriefReadiness`. A brief that no longer parses is
 * `sourcing_brief_unreadable` and is never half read.
 */
export async function loadSourcingBrief(
  port: Pick<SourcingBriefPort, "loadAgentSourcingBrief">,
  query: LoadSourcingBriefQuery,
): Promise<LoadSourcingBriefResult> {
  if (
    !isUuid(query.actorMemberId) ||
    !isUuid(query.actorAuthUserId) ||
    !isUuid(query.conversationId) ||
    !isUuid(query.roleId)
  ) {
    return readFailure("sourcing_brief_not_found");
  }
  const loaded = await port.loadAgentSourcingBrief(query);
  switch (loaded.outcome) {
    case "none":
      return Object.freeze({ ok: true as const, state: "none" as const });
    case "actor_forbidden":
      return readFailure("sourcing_brief_forbidden");
    case "invalid_request":
    case "not_found":
      return readFailure("sourcing_brief_not_found");
    case "loaded": {
      const parsed = sourcingBriefStoredSchema.safeParse(
        loaded.record.briefJson,
      );
      if (!parsed.success) return readFailure("sourcing_brief_unreadable");
      return Object.freeze({
        brief: parsed.data,
        briefId: loaded.record.briefId,
        createdAt: loaded.record.createdAt,
        ok: true as const,
        source: loaded.record.source,
        state: "loaded" as const,
        versionNumber: loaded.record.versionNumber,
      });
    }
  }
}

export type SaveSourcingBriefError =
  | Readonly<{ code: "sourcing_brief_conflict"; currentVersion: number }>
  | Readonly<{
      code: "sourcing_brief_role_brain_not_ready";
      missing: SourcingLockReason;
    }>
  | Readonly<{
      code: "sourcing_brief_company_ungrounded";
      companyIds: readonly string[];
    }>
  | Readonly<{
      code: "sourcing_brief_education_citation";
      problem: SourcingBriefEducationProblem;
    }>
  | Readonly<{
      code: "sourcing_brief_role_brain_citation";
      itemKey: SourcingBriefItemKey;
      problem: SourcingBriefCitationProblem;
    }>
  | Readonly<{
      code: "sourcing_brief_protected_attribute";
      findings: readonly SourcingBriefProtectedAttributeFinding[];
    }>
  | Readonly<{
      code:
        | "sourcing_brief_conversation_archived"
        | "sourcing_brief_forbidden"
        | "sourcing_brief_invalid"
        | "sourcing_brief_not_found"
        | "sourcing_brief_role_archived"
        | "sourcing_brief_role_not_in_focus"
        | "sourcing_brief_turn_running";
    }>;

export type SaveSourcingBriefCommand = SaveAgentSourcingBriefCommand &
  Readonly<{
    /**
     * The Member's own words the writer is answering, for an agent write. Text
     * the brief claims is the Member's, and a protected requirement in it, is
     * accepted only when it appears here. A Member write needs none.
     */
    memberMessage?: string | null;
  }>;

function normalisedWords(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
}

/** True when `text` appears in the Member's message, ignoring case and spacing. */
export function memberMessageContains(
  message: string | null | undefined,
  text: string,
): boolean {
  if (message === null || message === undefined) return false;
  const wanted = normalisedWords(text);
  return wanted !== "" && normalisedWords(message).includes(wanted);
}

export type SaveSourcingBriefResult =
  | Readonly<{
      brief: SourcingBrief;
      briefId: string;
      ok: true;
      outcome: "saved" | "unchanged";
      readiness: SourcingBriefReadiness;
      versionNumber: number;
    }>
  | Readonly<{ error: SaveSourcingBriefError; ok: false }>;

const saveRefusalCodes = {
  actor_forbidden: "sourcing_brief_forbidden",
  conversation_archived: "sourcing_brief_conversation_archived",
  invalid_request: "sourcing_brief_invalid",
  not_found: "sourcing_brief_not_found",
  role_archived: "sourcing_brief_role_archived",
  role_not_in_focus: "sourcing_brief_role_not_in_focus",
  turn_running: "sourcing_brief_turn_running",
} as const;

function saveFailure(error: SaveSourcingBriefError) {
  return Object.freeze({ error: Object.freeze(error), ok: false as const });
}

/** The companies a pending card offers, with the labels it shows them under. */
function cardCompanyOptions(
  brief: SourcingBrief,
): readonly Readonly<{ label: string; providerCompanyId: string }>[] {
  const { pendingQuestion } = brief;
  if (pendingQuestion?.kind !== "card") return [];
  return pendingQuestion.questions.flatMap((question) =>
    question.kind === "companies"
      ? question.options.map(({ label, providerCompanyId }) => ({
          label,
          providerCompanyId,
        }))
      : [],
  );
}

/** A company's name as an option label: a lookup's name can be longer than a label may be. */
export function sourcingBriefOptionLabel(name: string): string {
  return name.slice(0, sourcingBriefMaximumOptionLabelLength).trim();
}

/** A card's company labels replaced with the lookups' own names, cut to a label's length. */
function withGroundedCardNames(
  brief: SourcingBrief,
  grounded: ReadonlyMap<string, string>,
): SourcingBrief {
  const { pendingQuestion } = brief;
  if (pendingQuestion?.kind !== "card") return brief;
  return {
    ...brief,
    pendingQuestion: {
      ...pendingQuestion,
      questions: pendingQuestion.questions.map((question) =>
        question.kind === "companies"
          ? {
              ...question,
              options: question.options.map((option) => ({
                ...option,
                label: sourcingBriefOptionLabel(
                  grounded.get(option.providerCompanyId) ?? option.label,
                ),
              })),
            }
          : question,
      ),
    },
  };
}

/** The free text in a choice option's answer: what a later Member save would trust as read. */
function optionAnswerTexts(
  answer: Readonly<Record<string, unknown>>,
): readonly Readonly<{ path: string; text: string }>[] {
  const texts: { path: string; text: string }[] = [];
  for (const key of ["description", "note"]) {
    const value = answer[key];
    if (typeof value === "string") texts.push({ path: key, text: value });
  }
  for (const key of ["places", "fields", "schools", "industries"]) {
    const value = answer[key];
    if (Array.isArray(value)) {
      value.forEach((entry: unknown, index) => {
        if (typeof entry === "string") {
          texts.push({ path: `${key}[${String(index)}]`, text: entry });
        }
      });
    }
  }
  const { mustHaves } = answer;
  if (Array.isArray(mustHaves)) {
    mustHaves.forEach((entry: unknown, index) => {
      if (
        typeof entry === "object" &&
        entry !== null &&
        "text" in entry &&
        typeof entry.text === "string"
      ) {
        texts.push({ path: `mustHaves[${String(index)}]`, text: entry.text });
      }
    });
  }
  return texts;
}

/**
 * Age or gender wording in a pending card: the question text, the option labels
 * and the free text of choice-option answers. A card is the agent's content,
 * so nothing in it is trusted as the Member's. Paths name the field and never
 * quote it.
 */
function pendingCardFindings(
  brief: SourcingBrief,
): readonly SourcingBriefProtectedAttributeFinding[] {
  const { pendingQuestion } = brief;
  if (pendingQuestion?.kind !== "card") return [];
  const findings: SourcingBriefProtectedAttributeFinding[] = [];
  const screen = (
    itemKey: SourcingBriefItemKey,
    path: string,
    text: string,
  ) => {
    if (textMentionsProtectedAttribute(text)) findings.push({ itemKey, path });
  };
  for (const question of pendingQuestion.questions) {
    const { itemKey } = question;
    screen(itemKey, "pendingQuestion.text", question.text);
    question.options.forEach((option, index) => {
      const at = `pendingQuestion.options[${String(index)}]`;
      screen(itemKey, `${at}.label`, option.label);
      if ("answer" in option) {
        for (const { path, text } of optionAnswerTexts(option.answer)) {
          screen(itemKey, `${at}.answer.${path}`, text);
        }
      }
    });
  }
  return findings;
}

/**
 * Saves one new version of a Role's brief, but only while the Role's current
 * Role Brain is approved, the requirement that unlocks the Sourcing tab. Before
 * the database sees it the brief is parsed as a version 2 brief, screened for age and gender wording
 * the Member did not write, checked against the Role Brain item an education
 * requirement cites, checked for a Role Brain citation on each answer the Role
 * Brain filled that this agent write added or changed, and held to the
 * companies the conversation's lookups returned, whose names are then replaced
 * with the lookups' own. The database checks the writer, the focus, the version
 * and the grounding again.
 */
export async function saveSourcingBrief(
  port: SourcingBriefPort & AgentRoleBriefPort,
  command: SaveSourcingBriefCommand,
): Promise<SaveSourcingBriefResult> {
  if (
    !isUuid(command.actorMemberId) ||
    !isUuid(command.actorAuthUserId) ||
    !isUuid(command.conversationId) ||
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    !Number.isSafeInteger(command.expectedVersion) ||
    command.expectedVersion < 0 ||
    (command.source === "agent") !== (command.toolCallId !== null) ||
    (command.toolCallId !== null && !isUuid(command.toolCallId))
  ) {
    return saveFailure({ code: "sourcing_brief_invalid" });
  }
  const parsed = sourcingBriefV2Schema.safeParse(command.briefJson);
  if (!parsed.success) return saveFailure({ code: "sourcing_brief_invalid" });
  let brief = parsed.data;

  const role = await loadAgentRoleBrief(port, {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    roleId: command.roleId,
  });
  if (!role.ok) {
    return saveFailure({
      code:
        role.error.kind === "forbidden"
          ? "sourcing_brief_forbidden"
          : "sourcing_brief_not_found",
    });
  }
  if (role.brief.roleStatus === "archived") {
    return saveFailure({ code: "sourcing_brief_role_archived" });
  }
  const unlock = projectSourcingUnlock(role.brief.roleBrain.state);
  if (unlock.state === "locked") {
    return saveFailure({
      code: "sourcing_brief_role_brain_not_ready",
      missing: unlock.missing,
    });
  }

  let storedLoad:
    | Promise<
        | Readonly<{
            brief: SourcingBrief | null;
            /** The stored row's id and version, and whether it was stored as version 1. */
            row: Readonly<{
              briefId: string;
              legacy: boolean;
              versionNumber: number;
            }> | null;
            ok: true;
          }>
        | Readonly<{
            code: (typeof saveRefusalCodes)[keyof typeof saveRefusalCodes];
            ok: false;
          }>
      >
    | undefined;
  const storedBrief = () =>
    (storedLoad ??= (async () => {
      const stored = await port.loadAgentSourcingBrief({
        actorAuthUserId: command.actorAuthUserId,
        actorMemberId: command.actorMemberId,
        conversationId: command.conversationId,
        roleId: command.roleId,
      });
      if (stored.outcome === "none") {
        return { brief: null, ok: true as const, row: null };
      }
      if (stored.outcome !== "loaded") {
        return { code: saveRefusalCodes[stored.outcome], ok: false as const };
      }
      const previous = sourcingBriefStoredSchema.safeParse(
        stored.record.briefJson,
      );
      return {
        brief: previous.success ? previous.data : null,
        ok: true as const,
        row: {
          briefId: stored.record.briefId,
          legacy: sourcingBriefV1Schema.safeParse(stored.record.briefJson)
            .success,
          versionNumber: stored.record.versionNumber,
        },
      };
    })());

  const { memberMessage, ...portCommand } = command;
  // A Member's own write is theirs. An agent write earns that trust only for
  // wording the Member's message of this turn contains.
  let findings = sourcingBriefProtectedAttributeFindings(
    brief,
    command.source === "member"
      ? () => true
      : (text) => memberMessageContains(memberMessage, text),
  );
  if (findings.length > 0 && command.source === "agent") {
    // Wording the stored brief already holds was screened when it was saved.
    const stored = await storedBrief();
    if (!stored.ok) return saveFailure({ code: stored.code });
    const previous = stored.brief;
    findings = findings.filter(
      (finding) =>
        previous === null ||
        JSON.stringify(previous.items[finding.itemKey]) !==
          JSON.stringify(brief.items[finding.itemKey]),
    );
  }
  if (findings.length > 0) {
    return saveFailure({
      code: "sourcing_brief_protected_attribute",
      findings,
    });
  }

  // A card this save adds or changes is screened in full, whoever writes it;
  // one the stored brief already holds was screened when it was saved.
  const cardFindings = pendingCardFindings(brief);
  if (cardFindings.length > 0) {
    const stored = await storedBrief();
    if (!stored.ok) return saveFailure({ code: stored.code });
    if (
      JSON.stringify(stored.brief?.pendingQuestion ?? null) !==
      JSON.stringify(brief.pendingQuestion)
    ) {
      return saveFailure({
        code: "sourcing_brief_protected_attribute",
        findings: cardFindings,
      });
    }
  }

  if (brief.items.education.requiredBecause?.kind === "role_brain") {
    const problem = sourcingBriefEducationProblem(brief, {
      items: role.brief.roleBrain.items,
      versionId: role.brief.roleBrain.versionId,
    });
    if (problem !== null) {
      return saveFailure({
        code: "sourcing_brief_education_citation",
        problem,
      });
    }
  }

  if (command.source === "agent") {
    // An answer the Member picked on a card is code-built from a question the
    // ask tool already checked; only the agent's own Role Brain answers need a
    // citation, and only when this write added or changed them.
    const resting = sourcingBriefItemKeys.filter((key) =>
      sourcingBriefItemRestsOnRoleBrain(brief, key),
    );
    if (resting.length > 0) {
      const stored = await storedBrief();
      if (!stored.ok) return saveFailure({ code: stored.code });
      const previous = stored.brief;
      const changed = resting.filter(
        (key) =>
          previous === null ||
          JSON.stringify(previous.items[key]) !==
            JSON.stringify(brief.items[key]),
      );
      const problem = sourcingBriefCitationProblem(
        brief,
        {
          items: role.brief.roleBrain.items,
          state: role.brief.roleBrain.state,
          versionId: role.brief.roleBrain.versionId,
        },
        changed,
      );
      if (problem !== null) {
        return saveFailure({
          code: "sourcing_brief_role_brain_citation",
          itemKey: problem.itemKey,
          problem: problem.problem,
        });
      }
    }
  }

  const offered = [
    ...new Set([
      ...sourcingBriefCompanyIds(brief),
      ...cardCompanyOptions(brief).map((option) => option.providerCompanyId),
    ]),
  ];
  if (offered.length > 0) {
    // A company the stored brief already holds, in an answer or on its card,
    // passed this check when it was saved, so it stays valid however many
    // lookups have happened since: the known list the grounded read returns is
    // capped at the newest 500.
    const stored = await storedBrief();
    if (!stored.ok) return saveFailure({ code: stored.code });
    const kept = new Map<string, string>();
    if (stored.brief !== null) {
      for (const company of [
        ...briefCompanies(stored.brief),
        ...cardCompanyOptions(stored.brief).map((option) => ({
          name: option.label,
          providerCompanyId: option.providerCompanyId,
        })),
      ]) {
        kept.set(company.providerCompanyId, company.name);
      }
    }
    const added = offered.filter((id) => !kept.has(id));

    const names = new Map(kept);
    if (added.length > 0) {
      const grounded = await port.loadAgentConversationGroundedCompanies({
        actorAuthUserId: command.actorAuthUserId,
        actorMemberId: command.actorMemberId,
        conversationId: command.conversationId,
      });
      if (grounded.outcome !== "loaded") {
        return saveFailure({
          code: saveRefusalCodes[grounded.outcome],
        });
      }
      const lookedUp = new Map(
        grounded.companies.map((company) => [
          company.providerCompanyId,
          company.name,
        ]),
      );
      const ungrounded = added
        .filter((id) => !lookedUp.has(id))
        .slice(0, maximumReportedIds);
      if (ungrounded.length > 0) {
        return saveFailure({
          code: "sourcing_brief_company_ungrounded",
          companyIds: ungrounded,
        });
      }
      for (const id of added) names.set(id, lookedUp.get(id)!);
    }
    brief = withGroundedCardNames(
      withGroundedSourcingBriefNames(brief, names),
      names,
    );
  }

  // The door compares the stored JSON byte for byte, so it would save a new
  // version for a restated version 1 brief, whose upgraded form is never equal to
  // what is stored. That restatement changed nothing and is `unchanged`, as it was
  // before briefs were upgraded on read. A read that fails here leaves the door to
  // decide.
  const current = await storedBrief();
  if (
    current.ok &&
    current.row?.legacy === true &&
    current.brief !== null &&
    canonicalSourcingBriefJson(current.brief) ===
      canonicalSourcingBriefJson(brief)
  ) {
    return Object.freeze({
      brief,
      briefId: current.row.briefId,
      ok: true as const,
      outcome: "unchanged" as const,
      readiness: sourcingBriefReadiness(brief, "approved"),
      versionNumber: current.row.versionNumber,
    });
  }

  const saved = await port.saveAgentSourcingBrief({
    ...portCommand,
    briefJson: brief,
  });
  switch (saved.outcome) {
    case "saved":
    case "unchanged":
      return Object.freeze({
        brief,
        briefId: saved.briefId,
        ok: true as const,
        outcome: saved.outcome,
        readiness: sourcingBriefReadiness(brief, "approved"),
        versionNumber: saved.versionNumber,
      });
    case "conflict":
      return saveFailure({
        code: "sourcing_brief_conflict",
        currentVersion: saved.currentVersion,
      });
    case "company_ungrounded":
      return saveFailure({
        code: "sourcing_brief_company_ungrounded",
        companyIds: sourcingBriefCompanyIds(brief).slice(0, maximumReportedIds),
      });
    default:
      return saveFailure({ code: saveRefusalCodes[saved.outcome] });
  }
}

// ---------------------------------------------------------------------------
// The answers a card can save without the agent
// ---------------------------------------------------------------------------

/**
 * What a question card can save itself, because code can build the whole answer
 * exactly: "any" for an item that has one, a skip ("no preference") or
 * "unknown" ("not sure") for any item, the card's recommended answer, one of a
 * choice question's options, and a list of companies a lookup in this chat
 * returned. Anything the Member types goes to the agent in a message instead,
 * which records it.
 */
export type MemberBriefAnswer =
  | Readonly<{
      itemKey: SourcingBriefItemKey;
      mode: "any" | "recommended" | "skip" | "unknown";
    }>
  | Readonly<{
      itemKey: SourcingBriefItemKey;
      mode: "option";
      /** Zero-based, into the options of the card's question about the item. */
      optionIndex: number;
    }>
  | Readonly<{
      companyIds: readonly string[];
      itemKey: CompanyAnswerKey;
      mode: "companies";
      quantifier: "any" | "current";
    }>;

export type MemberBriefAnswerRefusal =
  | "any_not_supported"
  | "companies_not_supported"
  | "no_companies"
  | "no_question"
  | "no_such_option"
  | "option_not_supported";

/**
 * The name the brief holds a company under until `saveSourcingBrief` replaces it
 * with the lookup's own, which it does for every company it grounds.
 */
const groundedNamePlaceholder = "Company";

const anyAnswers = {
  company_type: {
    any: true,
    description: null,
    fundingStages: [],
    highGrowth: null,
    industries: [],
    minTotalRaisedUsd: null,
  },
  excluded_companies: {
    any: true,
    companies: [],
    description: null,
    quantifier: "any",
  },
  location: {
    any: true,
    countryCodes: [],
    places: [],
    relocationOk: null,
    workMode: "any",
  },
  seniority: {
    any: true,
    leadsTeam: null,
    levels: [],
    maxYears: null,
    minYears: null,
  },
  target_companies: {
    any: true,
    companies: [],
    description: null,
    quantifier: "any",
  },
} as const satisfies Partial<Record<SourcingBriefItemKey, unknown>>;

function companiesAnswer(
  quantifier: "any" | "current",
  companies: readonly Readonly<{ name: string; providerCompanyId: string }>[],
): SourcingBriefCompaniesAnswer {
  return {
    any: false,
    companies: companies.map(({ name, providerCompanyId }) => ({
      name,
      providerCompanyId,
    })),
    description: null,
    quantifier,
  };
}

function memberItem(answer: unknown) {
  return {
    answer,
    citations: [],
    skipReason: null,
    source: "member",
    status: "answered",
  };
}

function memberSkip(skipReason: "no_preference" | "unknown") {
  return {
    answer: null,
    citations: [],
    skipReason,
    source: "member",
    status: "skipped",
  };
}

/** The card question about `itemKey` the brief waits on, if any. */
function waitingQuestion(
  brief: SourcingBrief,
  itemKey: SourcingBriefItemKey,
): SourcingBriefQuestion | null {
  const { pendingQuestion } = brief;
  if (pendingQuestion?.kind !== "card") return null;
  return (
    pendingQuestion.questions.find(
      (question) => question.itemKey === itemKey,
    ) ?? null
  );
}

/**
 * The brief with one item answered by the Member; the given brief is not
 * changed. Every answer is the Member's, however it was picked, so it carries
 * no citation. The pending question is cleared once nothing it waits on is
 * still open.
 */
export function applyMemberBriefAnswer(
  brief: SourcingBrief,
  answer: MemberBriefAnswer,
):
  | Readonly<{ brief: SourcingBrief; ok: true }>
  | Readonly<{ ok: false; reason: MemberBriefAnswerRefusal }> {
  const { itemKey } = answer;
  let stored: unknown;
  switch (answer.mode) {
    case "skip":
    case "unknown":
      stored = memberSkip(answer.mode === "skip" ? "no_preference" : "unknown");
      break;
    case "companies":
      if (answer.companyIds.length === 0) {
        return { ok: false, reason: "no_companies" };
      }
      if (itemKey !== "target_companies" && itemKey !== "excluded_companies") {
        return { ok: false, reason: "companies_not_supported" };
      }
      stored = memberItem(
        companiesAnswer(
          answer.quantifier,
          answer.companyIds.map((providerCompanyId) => ({
            name: groundedNamePlaceholder,
            providerCompanyId,
          })),
        ),
      );
      break;
    case "recommended":
    case "option": {
      const question = waitingQuestion(brief, itemKey);
      if (question === null) return { ok: false, reason: "no_question" };
      if (question.kind === "companies") {
        if (answer.mode === "option") {
          return { ok: false, reason: "option_not_supported" };
        }
        stored = memberItem(
          companiesAnswer(
            question.quantifier,
            question.options
              .filter((option) => option.recommended)
              .map((option) => ({
                name: option.label,
                providerCompanyId: option.providerCompanyId,
              })),
          ),
        );
        break;
      }
      const chosen =
        answer.mode === "option"
          ? question.options[answer.optionIndex]
          : question.options.find((option) => option.recommended);
      if (chosen === undefined) return { ok: false, reason: "no_such_option" };
      stored = memberItem(chosen.answer);
      break;
    }
    case "any": {
      const built = (
        anyAnswers as Partial<Record<SourcingBriefItemKey, unknown>>
      )[itemKey];
      if (built === undefined) {
        return { ok: false, reason: "any_not_supported" };
      }
      stored = memberItem(built);
      break;
    }
  }
  const next = {
    ...brief,
    items: {
      ...brief.items,
      [itemKey]:
        itemKey === "education"
          ? {
              ...(stored as object),
              requiredBecause: brief.items.education.requiredBecause,
            }
          : stored,
    },
  } as SourcingBrief;
  return { brief: clearResolvedPendingQuestion(next), ok: true };
}

export type MemberCardAnswersRefusal =
  | MemberBriefAnswerRefusal
  | "answer_not_on_card"
  | "answers_incomplete"
  | "any_not_offered"
  | "card_not_pending"
  | "company_not_on_card";

/**
 * The brief with the Member's answers to a question card, every one saved by
 * code in one version. While the brief waits on the card named by `toolCallId`
 * every question of the card must be answered once (`answers_incomplete`), each
 * answer is for an item the card asks, "any" is refused because the card never
 * offers it, a recommended answer or an option is the card's own, and companies
 * must be among the ones that question offered; the card is then cleared. Once
 * the card is no longer pending (an edit) only answers that need no card are
 * accepted, which are a skip, a "not sure", "any" and companies, and a question
 * the brief waits on now is cleared only if those answers resolve every item it
 * waits on. The given brief is not changed.
 */
export function applyMemberCardAnswers(
  brief: SourcingBrief,
  command: Readonly<{
    answers: readonly SourcingBriefCardAnswer[];
    toolCallId: string;
  }>,
):
  | Readonly<{ brief: SourcingBrief; ok: true }>
  | Readonly<{ ok: false; reason: MemberCardAnswersRefusal }> {
  const { pendingQuestion } = brief;
  const card =
    pendingQuestion?.kind === "card" &&
    pendingQuestion.toolCallId === command.toolCallId
      ? pendingQuestion
      : null;

  if (
    card !== null &&
    card.questions.some(
      (question) =>
        !command.answers.some((answer) => answer.itemKey === question.itemKey),
    )
  ) {
    return { ok: false, reason: "answers_incomplete" };
  }

  let next = brief;
  for (const answer of command.answers) {
    if (card !== null) {
      const question = card.questions.find(
        (entry) => entry.itemKey === answer.itemKey,
      );
      if (question === undefined) {
        return { ok: false, reason: "answer_not_on_card" };
      }
      if (answer.mode === "any") {
        return { ok: false, reason: "any_not_offered" };
      }
      if (
        answer.mode === "companies" &&
        question.kind === "companies" &&
        answer.providerCompanyIds.some(
          (id) =>
            !question.options.some((option) => option.providerCompanyId === id),
        )
      ) {
        return { ok: false, reason: "company_not_on_card" };
      }
    } else if (answer.mode === "recommended" || answer.mode === "option") {
      return { ok: false, reason: "card_not_pending" };
    }

    const applied = applyMemberBriefAnswer(
      // On the card each step sees it, so a recommended answer or an option resolves.
      card === null ? next : { ...next, pendingQuestion: card },
      answer.mode === "companies"
        ? {
            companyIds: answer.providerCompanyIds,
            itemKey: answer.itemKey,
            mode: "companies",
            quantifier: answer.quantifier,
          }
        : answer,
    );
    if (!applied.ok) return applied;
    next = applied.brief;
  }
  return {
    brief:
      card === null
        ? next
        : clearResolvedPendingQuestion({ ...next, pendingQuestion: card }),
    ok: true,
  };
}
