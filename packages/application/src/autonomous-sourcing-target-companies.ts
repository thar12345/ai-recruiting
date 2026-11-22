/**
 * PRO-643. The target company agent: for one Role it proposes the companies
 * whose people could fill it, the companies related to the client, and the
 * companies a Role Brain anti-pattern rules out. Nothing calls it yet; the
 * worker stage that claims, calls and stores it is a later change, and this file
 * is the part that must be right before any of that exists.
 *
 * The agent is given the Role Brain, the client's Company Brain and the job
 * description, all of which people outside Provena or an earlier model wrote.
 * Code, not the prompt, decides what reaches the model and what comes back:
 * personal data is masked in every string before it is sent, a Role Brain item
 * that mentions age or gender is left out, and an answer is read entry by entry:
 * an entry that is not usable is dropped and counted, an anti-pattern that was
 * not sent is dropped and recorded, and an answer that is not the three lists or
 * gives a reason that mentions age or gender is invalid as a whole.
 */

import {
  autonomousSourcingTargetCompanyAnswerIssueLimit,
  autonomousSourcingTargetCompanyInputLimits,
  autonomousSourcingTargetCompanyLimits,
  autonomousSourcingTextMentionsProtectedAttribute,
  normalizeAutonomousSourcingTargetCompanyAnswer,
  textMentionsProtectedAttribute,
  type AutonomousSourcingClientAffiliateRelation,
  type AutonomousSourcingTargetCompanyAnswerDetail,
  type AutonomousSourcingTargetCompanyInvalidReason,
} from "@provena/contracts";
import {
  autonomousSourcingLearningLinesCeiling,
  redactPersonalData,
  type CompanyBrainSection,
  type ModelUsage,
} from "@provena/domain";

// ---------------------------------------------------------------------------
// What the agent is given
// ---------------------------------------------------------------------------

/**
 * The Company Brain sections the agent reads. `founders_and_team` is names of
 * people, which no shape detector can mask, and `selling_point` is what the
 * client says to candidates, which says nothing about where to find them.
 */
export const autonomousTargetCompanyBrainSections = Object.freeze([
  "what_they_do",
  "customers_and_business_model",
  "competitor",
  "stage_and_funding",
  "technology_and_engineering",
  "growth_and_momentum",
  "talent_source",
] as const satisfies readonly CompanyBrainSection[]);

export type AutonomousTargetCompanyBrainSection =
  (typeof autonomousTargetCompanyBrainSections)[number];

/**
 * What the worker door will load for one attempt: the stored text, not yet
 * masked or cut. A Role Brain list may hold more than the agent reads and a
 * section the agent does not read; the builder applies every limit, so the door
 * cannot send more than the contract says. The anti-patterns carry the stable
 * key the answer is mapped back to.
 */
export type AutonomousTargetCompanyContext = Readonly<{
  roleTitle: string;
  client: Readonly<{ domain: string | null; name: string }>;
  roleBrain: Readonly<{
    antiPatterns: readonly Readonly<{ stableKey: string; text: string }>[];
    locationRule: readonly Readonly<{ text: string }>[];
    mustHaves: readonly Readonly<{ text: string }>[];
    niceToHaves: readonly Readonly<{ text: string }>[];
    seniority: readonly Readonly<{ text: string }>[];
    targetBackgrounds: readonly Readonly<{ text: string }>[];
    targetCompanies: readonly Readonly<{ text: string }>[];
  }>;
  companyBrain: readonly Readonly<{
    section: CompanyBrainSection;
    text: string;
  }>[];
  jobDescription: string | null;
  /**
   * The companies whose people the Members approved, best received first, and
   * the lines of the Role's current learnings. Both are empty unless the active
   * prompt is version 2 or later, the first written to read them.
   */
  approvedCompanies: readonly Readonly<{
    approvedCount: number;
    domain: string | null;
    name: string;
  }>[];
  learnings: readonly string[];
}>;

/**
 * The model's view: every string masked and cut, no identifier of any stored
 * row, and the anti-patterns under the short ids the answer refers to.
 */
export type AutonomousTargetCompanyInput = Readonly<{
  roleTitle: string;
  client: Readonly<{ domain: string | null; name: string }>;
  roleBrain: Readonly<{
    /** `a1`, `a2` and so on. */
    antiPatterns: readonly Readonly<{ id: string; text: string }>[];
    locationRule: readonly string[];
    mustHaves: readonly string[];
    niceToHaves: readonly string[];
    seniority: readonly string[];
    targetBackgrounds: readonly string[];
    targetCompanies: readonly string[];
  }>;
  companyBrain: readonly Readonly<{
    section: AutonomousTargetCompanyBrainSection;
    text: string;
  }>[];
  jobDescription: string | null;
  /** Companies a Member liked: already listed, so never to be recommended again. */
  approvedCompanies: readonly Readonly<{
    approvedCount: number;
    domain: string | null;
    name: string;
  }>[];
  /** Lines of the Role's learnings that passed the protected attribute screen. */
  learnings: readonly string[];
}>;

/** The stored prompt version the worker door loaded: nothing here is a constant. */
export type AutonomousTargetCompanyPrompt = Readonly<{
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

export type AutonomousTargetCompanyAgentRequest = Readonly<{
  input: AutonomousTargetCompanyInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
}>;

// ---------------------------------------------------------------------------
// The agent
// ---------------------------------------------------------------------------

/**
 * Every code an attempt may fail with. The provider codes are the triage
 * classifier's taxonomy, so one OpenAI failure mapping serves every adapter.
 * `provider_incomplete` is a response the provider cut off, and
 * `target_company_search_missing` is one that answered without a completed web
 * search: both were paid for and neither decided anything.
 */
export const autonomousTargetCompanyFailureCodes = Object.freeze([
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
  "target_company_output_invalid",
  "target_company_search_missing",
] as const);

export type AutonomousTargetCompanyFailureCode =
  (typeof autonomousTargetCompanyFailureCodes)[number];

export const autonomousTargetCompanyInvalidKinds = Object.freeze([
  "output_not_json",
  "refusal_unreadable",
] as const);

export type AutonomousTargetCompanyInvalidKind =
  (typeof autonomousTargetCompanyInvalidKinds)[number];

/** What a response that reached us measured, so its cost is never lost. */
export type AutonomousTargetCompanyMeasured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  providerResponseId: string | null;
  /** What the provider reported; the caller prices it. Null when none. */
  usage: ModelUsage | null;
  /** Every web search the response holds, finished or not: each is billed. */
  webSearchCallCount: number;
}>;

/**
 * `output` is unknown because the adapter is not trusted to have validated it:
 * the caller resolves it against the contract, and a rejection is invalid
 * output, never repaired.
 */
export type AutonomousTargetCompanyAgentOutcome =
  | (AutonomousTargetCompanyMeasured &
      Readonly<{ outcome: "succeeded"; output: unknown }>)
  | (Partial<AutonomousTargetCompanyMeasured> &
      Readonly<{
        errorCode: AutonomousTargetCompanyFailureCode;
        /**
         * Why a `target_company_output_invalid` response was unreadable before any
         * rule ran: the reply was not JSON, or its refusal items were unreadable.
         */
        invalidKind?: AutonomousTargetCompanyInvalidKind;
        outcome: "failed";
        retryable: boolean;
      }>);

export interface AutonomousTargetCompanyAgentPort {
  readonly recommend: (
    request: AutonomousTargetCompanyAgentRequest,
  ) => Promise<AutonomousTargetCompanyAgentOutcome>;
}

// ---------------------------------------------------------------------------
// What the agent is given: masking and limits
// ---------------------------------------------------------------------------

const limits = autonomousSourcingTargetCompanyInputLimits;

/**
 * Cut to at most `maximum` UTF-16 units without splitting a surrogate pair. The
 * text arrives masked and whole, so a cut can never leave half of an address or
 * a number behind to be read as something else.
 */
function cut(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  let kept = "";
  for (const point of value) {
    if (kept.length + point.length > maximum) break;
    kept += point;
  }
  return kept;
}

/** Personal-data shapes masked over the whole text, and only then cut. */
function masked(value: string, maximum: number): string {
  return cut(redactPersonalData(value), maximum);
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

/**
 * Role Brain text that mentions age or gender is never sent. The Role Brain is
 * what the Member and an earlier model wrote about the people to find, and the
 * agent has no use for a requirement it must then not act on.
 */
function sendable<T extends Readonly<{ text: string }>>(
  items: readonly T[],
): readonly T[] {
  return items.filter(
    (item) => !isBlank(item.text) && !textMentionsProtectedAttribute(item.text),
  );
}

function roleBrainTexts(
  items: readonly Readonly<{ text: string }>[],
): readonly string[] {
  return Object.freeze(
    sendable(items)
      .slice(0, limits.roleBrainItemsPerSectionMaximum)
      .map((item) => masked(item.text, limits.itemLength)),
  );
}

export type AutonomousTargetCompanyMapping = Readonly<{
  /** The stable key of the Role Brain anti-pattern each short id stands for. */
  antiPatternKeys: ReadonlyMap<string, string>;
}>;

/**
 * The request for one attempt and the map back from its short ids. The stored
 * template, schema, model and effort pass through untouched.
 */
export function buildAutonomousTargetCompanyRequest(
  prompt: AutonomousTargetCompanyPrompt,
  context: AutonomousTargetCompanyContext,
): Readonly<{
  request: AutonomousTargetCompanyAgentRequest;
  mapping: AutonomousTargetCompanyMapping;
}> {
  const brain = context.roleBrain;
  const antiPatternKeys = new Map<string, string>();
  const antiPatterns = sendable(brain.antiPatterns)
    .slice(0, limits.roleBrainItemsPerSectionMaximum)
    .map((item, index) => {
      const id = `a${String(index + 1)}`;
      antiPatternKeys.set(id, item.stableKey);
      return Object.freeze({ id, text: masked(item.text, limits.itemLength) });
    });

  const companyBrain = context.companyBrain
    .filter(
      (item) =>
        (autonomousTargetCompanyBrainSections as readonly string[]).includes(
          item.section,
        ) && !isBlank(item.text),
    )
    .slice(0, limits.companyBrainItemsMaximum)
    .map((item) =>
      Object.freeze({
        section: item.section as AutonomousTargetCompanyBrainSection,
        text: masked(item.text, limits.itemLength),
      }),
    );

  const jobDescription =
    context.jobDescription === null || isBlank(context.jobDescription)
      ? null
      : masked(context.jobDescription, limits.jobDescriptionLength);

  const approvedCompanies = context.approvedCompanies
    .filter((company) => !isBlank(company.name) && company.approvedCount >= 1)
    .slice(0, limits.approvedCompaniesMaximum)
    .map((company) =>
      Object.freeze({
        approvedCount: company.approvedCount,
        domain:
          company.domain === null
            ? null
            : masked(
                company.domain,
                autonomousSourcingTargetCompanyLimits.domainLength,
              ),
        name: masked(
          company.name,
          autonomousSourcingTargetCompanyLimits.nameLength,
        ),
      }),
    );
  // A learning line is sent only when it passes the wider screen a Role's
  // learnings pass, fail closed, after personal data is masked in it, so a line
  // stored before the screen widened never reaches the model.
  const learnings = context.learnings
    .filter(
      (line) =>
        !isBlank(line) &&
        !autonomousSourcingTextMentionsProtectedAttribute(line),
    )
    .slice(0, autonomousSourcingLearningLinesCeiling)
    .map((line) => redactPersonalData(line));

  return Object.freeze({
    mapping: Object.freeze({ antiPatternKeys }),
    request: Object.freeze({
      input: Object.freeze({
        approvedCompanies: Object.freeze(approvedCompanies),
        client: Object.freeze({
          domain:
            context.client.domain === null
              ? null
              : masked(
                  context.client.domain,
                  autonomousSourcingTargetCompanyLimits.domainLength,
                ),
          name: masked(
            context.client.name,
            autonomousSourcingTargetCompanyLimits.nameLength,
          ),
        }),
        companyBrain: Object.freeze(companyBrain),
        jobDescription,
        learnings: Object.freeze(learnings),
        roleBrain: Object.freeze({
          antiPatterns: Object.freeze(antiPatterns),
          locationRule: roleBrainTexts(brain.locationRule),
          mustHaves: roleBrainTexts(brain.mustHaves),
          niceToHaves: roleBrainTexts(brain.niceToHaves),
          seniority: roleBrainTexts(brain.seniority),
          targetBackgrounds: roleBrainTexts(brain.targetBackgrounds),
          targetCompanies: roleBrainTexts(brain.targetCompanies),
        }),
        roleTitle: masked(
          context.roleTitle,
          autonomousSourcingTargetCompanyLimits.nameLength,
        ),
      }),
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

/**
 * An answer that passed every check, with each anti-pattern as its stable key.
 * An anti-pattern entry whose reference was not one of the items sent is not an
 * exclusion: it is listed in `droppedAntiPatterns` so the caller can record it as
 * dropped, and the rest of the answer stands.
 */
export type AutonomousTargetCompanyAnswer = Readonly<{
  antiPatternExclusions: readonly Readonly<{
    antiPatternStableKey: string;
    domain: string | null;
    name: string;
  }>[];
  clientAffiliates: readonly Readonly<{
    domain: string | null;
    name: string;
    relation: AutonomousSourcingClientAffiliateRelation;
  }>[];
  droppedAntiPatterns: readonly Readonly<{
    domain: string | null;
    name: string;
  }>[];
  recommended: readonly Readonly<{
    domain: string | null;
    name: string;
    reason: string;
  }>[];
}>;

export type ResolveAutonomousTargetCompanyAnswerResult =
  | Readonly<{
      answer: AutonomousTargetCompanyAnswer;
      /** Counts and paths only: what was dropped, and why. */
      detail: AutonomousSourcingTargetCompanyAnswerDetail;
      outcome: "resolved";
    }>
  | Readonly<{
      detail: AutonomousSourcingTargetCompanyAnswerDetail;
      outcome: "invalid";
      reason: AutonomousSourcingTargetCompanyInvalidReason;
    }>;

/**
 * The answer as the code will use it, or why it is not usable. Entries that are
 * not usable are dropped and counted, never reworded; nothing here throws on
 * model text, and neither the result nor its detail carries any of it.
 */
export function resolveAutonomousTargetCompanyAnswer(
  output: unknown,
  mapping: AutonomousTargetCompanyMapping,
): ResolveAutonomousTargetCompanyAnswerResult {
  const normalized = normalizeAutonomousSourcingTargetCompanyAnswer(output);
  if (normalized.outcome === "invalid") {
    return Object.freeze({
      detail: normalized.detail,
      outcome: "invalid",
      reason: normalized.reason,
    });
  }

  // An anti-pattern the model was never shown, or one that was left out of the
  // request, has no key to map to; guessing one would exclude on a made-up rule,
  // so the entry is dropped and the rest of the answer is kept.
  const exclusions: AutonomousTargetCompanyAnswer["antiPatternExclusions"][number][] =
    [];
  const dropped: AutonomousTargetCompanyAnswer["droppedAntiPatterns"][number][] =
    [];
  const unknownPaths: string[] = [];
  for (const entry of normalized.answer.antiPatternExclusions) {
    const stableKey = mapping.antiPatternKeys.get(entry.antiPatternRef ?? "");
    if (stableKey === undefined) {
      dropped.push(Object.freeze({ domain: entry.domain, name: entry.name }));
      unknownPaths.push(`antiPatternExclusions.${String(entry.index)}`);
      continue;
    }
    exclusions.push(
      Object.freeze({
        antiPatternStableKey: stableKey,
        domain: entry.domain,
        name: entry.name,
      }),
    );
  }

  const first = normalized.detail;
  const detail: AutonomousSourcingTargetCompanyAnswerDetail = Object.freeze({
    ...first,
    drops: Object.freeze({
      ...first.drops,
      anti_pattern_ref_unknown: unknownPaths.length,
    }),
    issues: Object.freeze(
      [
        ...first.issues,
        ...unknownPaths.map((path) => ({
          code: "anti_pattern_ref_unknown",
          path,
        })),
      ].slice(0, autonomousSourcingTargetCompanyAnswerIssueLimit),
    ),
    kept:
      first.kept === null
        ? null
        : Object.freeze({
            ...first.kept,
            antiPatternExclusions: exclusions.length,
          }),
  });

  return Object.freeze({
    answer: Object.freeze({
      antiPatternExclusions: Object.freeze(exclusions),
      clientAffiliates: Object.freeze(
        normalized.answer.clientAffiliates.map((entry) =>
          Object.freeze({ ...entry }),
        ),
      ),
      droppedAntiPatterns: Object.freeze(dropped),
      recommended: Object.freeze(
        normalized.answer.recommended.map((entry) =>
          Object.freeze({ ...entry }),
        ),
      ),
    }),
    detail,
    outcome: "resolved",
  });
}
