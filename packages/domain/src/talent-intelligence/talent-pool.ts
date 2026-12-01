/**
 * The talent pool: people Provena sourced who were good enough for one Role and did not get the job, and
 * people who said "not now", kept so that a later Role can be offered them.
 *
 * Who enters, and who is offered for a Role, is decided in SQL (`private.decide_talent_pool_entry`,
 * `private.refresh_talent_pool_entries`, `private.role_pool_matches_json`) so that no outcome record row
 * leaves the database. The tables here are the reviewed statement of that SQL:
 * `scripts/database/talent-intelligence-talent-pool-catalogue.test.ts` holds every list and limit equal to
 * the migration's literals, and `talent-pool.vectors.json` is run by both TypeScript and pgTAP.
 *
 * The one rule SQL cannot run is the location rule: a brief's rules and a person's location are both free
 * text, and only TypeScript reads them. The application applies it after the database has answered, and
 * only a known mismatch drops a match.
 *
 * A match carries structured parts and a template key, never a sentence: the screen that shows a reason
 * renders the key from `en.json`, so a reason cannot name another client.
 */

import {
  roleBrainSeniorityLevelRank,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import {
  countriesNamedInLocationText,
  personLocationCountry,
} from "../person-location.ts";

/** Why a person is in the pool: the client or the Role ended it, or they said "not now". */
export const talentPoolEntryKinds = ["second_in_line", "not_now"] as const;
export type TalentPoolEntryKind = (typeof talentPoolEntryKinds)[number];

/** How far the person got for the origin Role, in rank order. */
export const talentPoolFurthestStages = [
  "cpl_approved",
  "sent_to_client",
  "client_approved",
  "interviewed",
  "reached_offer",
] as const;
export type TalentPoolFurthestStage = (typeof talentPoolFurthestStages)[number];

export const talentPoolEndedBy = [
  "client_passed",
  "rejected_by_client",
  "offer_declined",
  "role_closed",
  "not_now_reply",
] as const;
export type TalentPoolEndedBy = (typeof talentPoolEndedBy)[number];

export const talentPoolEntryStatuses = ["open", "closed"] as const;
export type TalentPoolEntryStatus = (typeof talentPoolEntryStatuses)[number];

/** Why an entry left the pool. The erasure and objection work adds its own reason beside these. */
export const talentPoolClosedReasons = [
  "hired",
  "complaint",
  "merged",
  "no_usable_profile",
  "no_longer_eligible",
] as const;
export type TalentPoolClosedReason = (typeof talentPoolClosedReasons)[number];

/** Why a unit of one person and one Role has no entry. Used in counts and tests only. */
export const talentPoolNotEnteredCodes = [
  "no_candidacy",
  "hired",
  "not_cpl_approved",
  "not_sourced_by_provena",
  "closed_by_reply",
  "in_progress",
] as const;
export type TalentPoolNotEnteredCode =
  (typeof talentPoolNotEnteredCodes)[number];

/** The only reasons for "not interested" that mean "not now". The others end the unit. */
export const talentPoolTimingChips = [
  "bad_timing",
  "happy_where_they_are",
  "not_looking",
] as const;
export type TalentPoolTimingChip = (typeof talentPoolTimingChips)[number];

/** Only people Provena sourced enter: a search found them. An import or an unknown path never does. */
export const talentPoolSourcedFoundPaths = [
  "autonomous_search",
  "chat_search",
] as const;

/** The outcome record's lists an entry's ended reasons may come from. */
export const talentPoolEndedReasonLists = [
  "slack_client_pass_reasons",
  "triage_not_interested_chips",
] as const;
export type TalentPoolEndedReasonList =
  (typeof talentPoolEndedReasonLists)[number];

export const talentPoolMatchFreshness = [
  "fresh",
  "stale",
  "refresh_pending",
] as const;
export type TalentPoolMatchFreshness =
  (typeof talentPoolMatchFreshness)[number];

/** The exclusions a match read counts, in the order each person is counted once. */
export const talentPoolMatchExclusions = [
  "suppressed",
  "alreadyInRole",
  "worksAtClient",
  "recentlyContacted",
  "beforeRevisit",
  "notFound",
] as const;
export type TalentPoolMatchExclusion =
  (typeof talentPoolMatchExclusions)[number];

export const talentPoolLocationVerdicts = [
  "compatible",
  "unchecked",
  "incompatible",
] as const;
export type TalentPoolLocationVerdict =
  (typeof talentPoolLocationVerdicts)[number];

export const talentPoolRefreshOutcomes = [
  "refreshed",
  "busy",
  "invalid_request",
] as const;
export type TalentPoolRefreshOutcome =
  (typeof talentPoolRefreshOutcomes)[number];

export const talentPoolMatchOutcomes = [
  "loaded",
  "role_not_found",
  "role_not_ready",
  "invalid_request",
] as const;
export type TalentPoolMatchOutcome = (typeof talentPoolMatchOutcomes)[number];

export const talentPoolMatchMemberOutcomes = [
  ...talentPoolMatchOutcomes,
  "actor_forbidden",
] as const;
export type TalentPoolMatchMemberOutcome =
  (typeof talentPoolMatchMemberOutcomes)[number];

export const talentPoolListOutcomes = ["loaded", "invalid_request"] as const;
export type TalentPoolListOutcome = (typeof talentPoolListOutcomes)[number];

export const talentPoolListMemberOutcomes = [
  ...talentPoolListOutcomes,
  "actor_forbidden",
] as const;
export type TalentPoolListMemberOutcome =
  (typeof talentPoolListMemberOutcomes)[number];

export const talentPoolListStatusFilters = ["open", "closed", "all"] as const;
export type TalentPoolListStatusFilter =
  (typeof talentPoolListStatusFilters)[number];

/** People one refresh door call walks. The door accepts 1 to 1000. */
export const talentPoolRefreshPageSize = 500;
export const talentPoolRefreshPageMaximum = 1_000;
/** Pages one run of the function walks before it stops and leaves the cursor for the next run. */
export const talentPoolRefreshRoundsPerRun = 20;
/** Matches the door returns, before the location rule. The door accepts 1 to 200. */
export const talentPoolMatchDoorLimit = 200;
export const talentPoolMatchDoorMaximum = 200;
/**
 * People one match read scans, best entry first, before any check that reads another table. Not a policy
 * setting: it keeps the read inside the web's statement timeout, so no Member is offered a value to raise.
 * The door reports how many people lay beyond it as `truncatedCount`.
 */
export const talentPoolMatchScanCeiling = 1_000;
/** Matches kept after the location rule. */
export const talentPoolMatchMaximum = 100;
export const talentPoolListMaximum = 200;
/** Stale matches one prepare call asks the profile refresh to check. */
export const talentPoolRefreshRequestsPerPrepare = 25;
/** A location text the match read returns, in characters. */
export const talentPoolLocationTextMaximum = 300;

export const talentPoolRuleVersion = 1;

/** What the unit's current outcome events, candidacy and Role say, as the entry decision reads them. */
export type TalentPoolUnitFacts = Readonly<{
  candidacyState: string | null;
  cplApproved: boolean;
  cplRejected: boolean;
  foundPath: string;
  roleArchived: boolean;
  triageOutcome: string | null;
  triageCodes: readonly string[];
}>;

export type TalentPoolEntryDecision =
  | Readonly<{
      outcome: "entry";
      kind: TalentPoolEntryKind;
      endedBy: TalentPoolEndedBy;
    }>
  | Readonly<{ outcome: "none"; code: TalentPoolNotEnteredCode }>;

const endedByCandidacyStates: readonly string[] = [
  "client_passed",
  "rejected_by_client",
  "offer_declined",
];

/** The states in which an archived Role ends a candidacy that was still in play. */
export const talentPoolRoleClosedStates = [
  "cpl_approved",
  "published",
  "in_sequence",
  "replied",
  "submitted",
  "client_approved",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
] as const;

function none(code: TalentPoolNotEnteredCode): TalentPoolEntryDecision {
  return Object.freeze({ code, outcome: "none" as const });
}

function entry(
  kind: TalentPoolEntryKind,
  endedBy: TalentPoolEndedBy,
): TalentPoolEntryDecision {
  return Object.freeze({ endedBy, kind, outcome: "entry" as const });
}

/**
 * The first rule that matches wins. A person enters as second in line when the client or the Role ended the
 * candidacy after the CPL approved them, and as "not now" when they replied "not interested" for timing
 * reasons only. Any other close, a CPL rejection for this Role, a hire or a person Provena did not source
 * never enters.
 */
export function decideTalentPoolEntry(
  facts: TalentPoolUnitFacts,
): TalentPoolEntryDecision {
  if (facts.candidacyState === null) return none("no_candidacy");
  if (facts.candidacyState === "hired") return none("hired");
  if (
    !facts.cplApproved ||
    facts.cplRejected ||
    facts.candidacyState === "surfaced" ||
    facts.candidacyState === "cpl_rejected"
  ) {
    return none("not_cpl_approved");
  }
  if (
    !(talentPoolSourcedFoundPaths as readonly string[]).includes(
      facts.foundPath,
    )
  ) {
    return none("not_sourced_by_provena");
  }
  if (
    facts.triageOutcome === "not_interested" &&
    facts.triageCodes.length > 0 &&
    facts.triageCodes.every((code) =>
      (talentPoolTimingChips as readonly string[]).includes(code),
    )
  ) {
    return entry("not_now", "not_now_reply");
  }
  if (facts.triageOutcome !== null) return none("closed_by_reply");
  if (endedByCandidacyStates.includes(facts.candidacyState)) {
    return entry("second_in_line", facts.candidacyState as TalentPoolEndedBy);
  }
  if (
    facts.roleArchived &&
    (talentPoolRoleClosedStates as readonly string[]).includes(
      facts.candidacyState,
    )
  ) {
    return entry("second_in_line", "role_closed");
  }
  return none("in_progress");
}

export type TalentPoolStageFlags = Readonly<{
  sentToClient: boolean;
  clientApproved: boolean;
  interviewed: boolean;
  reachedOffer: boolean;
}>;

/** The furthest stage the unit reached, the highest of the flags set. */
export function talentPoolFurthestStage(
  flags: TalentPoolStageFlags,
): TalentPoolFurthestStage {
  if (flags.reachedOffer) return "reached_offer";
  if (flags.interviewed) return "interviewed";
  if (flags.clientApproved) return "client_approved";
  if (flags.sentToClient) return "sent_to_client";
  return "cpl_approved";
}

export function talentPoolFurthestStageRank(
  stage: TalentPoolFurthestStage,
): number {
  return talentPoolFurthestStages.indexOf(stage);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The day a "not now" entry may be offered again: the reply's UTC date plus whole months, clamped to the
 * end of a shorter month exactly as PostgreSQL adds a month interval to a date.
 */
export function talentPoolRevisitAfter(
  endedOnIsoDate: string,
  months: number,
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(endedOnIsoDate);
  if (match === null || !Number.isInteger(months) || months < 0) {
    throw new RangeError("a revisit date needs an ISO date and whole months");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError("a revisit date needs a real date");
  }
  const monthIndex = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(monthIndex / 12);
  const targetMonth = (monthIndex % 12) + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

function levelRank(level: string): number | null {
  const rank = roleBrainSeniorityLevelRank(level as RoleBrainSeniorityLevel);
  return rank < 0 ? null : rank;
}

/**
 * Whether a person's last job is within one level of the Role's band: the person's lowest level is at most
 * one above the band's highest, and the person's highest is at most one below the band's lowest. A level
 * that is not on the ladder, such as unknown, never fits.
 */
export function talentPoolSeniorityFits(
  roleBand: Readonly<{ min: string; max: string }>,
  personRange: Readonly<{ min: string; max: string }>,
): boolean {
  const roleMin = levelRank(roleBand.min);
  const roleMax = levelRank(roleBand.max);
  const personMin = levelRank(personRange.min);
  const personMax = levelRank(personRange.max);
  if (
    roleMin === null ||
    roleMax === null ||
    personMin === null ||
    personMax === null
  ) {
    return false;
  }
  return personMin <= roleMax + 1 && personMax >= roleMin - 1;
}

/** What a brief's location rules allow. */
export type TalentRoleLocationCountries =
  | Readonly<{ kind: "any" }>
  | Readonly<{ kind: "unknown" }>
  | Readonly<{ kind: "countries"; codes: readonly string[] }>;

const negationWords = /\b(?:not|except|excluding|outside|no)\b/iu;
const anywhereWords = /\b(?:anywhere|worldwide|global)\b/iu;

/**
 * The countries a brief's location rules allow. No rule means anywhere. A rule that excludes ("not in
 * India") cannot be read as a list, so it is unknown. Otherwise the countries the rules name decide, and a
 * rule that says anywhere is anywhere; everything else is unknown, which never drops a match.
 */
export function talentRoleLocationCountries(
  rules: readonly string[],
): TalentRoleLocationCountries {
  if (rules.length === 0) return Object.freeze({ kind: "any" as const });
  if (rules.some((rule) => negationWords.test(rule))) {
    return Object.freeze({ kind: "unknown" as const });
  }
  const codes = [
    ...new Set(rules.flatMap((rule) => countriesNamedInLocationText(rule))),
  ].sort();
  if (codes.length > 0) {
    return Object.freeze({
      codes: Object.freeze(codes),
      kind: "countries" as const,
    });
  }
  if (rules.some((rule) => anywhereWords.test(rule))) {
    return Object.freeze({ kind: "any" as const });
  }
  return Object.freeze({ kind: "unknown" as const });
}

/**
 * Whether a person's location fits the brief. Only a known mismatch is incompatible: a person whose text
 * names no country, or a rule that cannot be read, is unchecked and stays.
 */
export function talentPoolLocationVerdict(
  roleCountries: TalentRoleLocationCountries,
  personLocation: string | null,
): TalentPoolLocationVerdict {
  if (roleCountries.kind === "any") return "compatible";
  if (roleCountries.kind === "unknown") return "unchecked";
  const country = personLocationCountry(personLocation);
  if (country === null) return "unchecked";
  return roleCountries.codes.includes(country) ? "compatible" : "incompatible";
}

export type TalentPoolMatchReasonParts = Readonly<{
  kind: TalentPoolEntryKind;
  furthestStage: TalentPoolFurthestStage;
  endedBy: TalentPoolEndedBy;
  originRoleFilled: boolean;
}>;

/** The ways a second-in-line entry can have ended, which are the keys' last word. */
const secondInLineEndings = [
  "client_passed",
  "rejected_by_client",
  "offer_declined",
  "role_closed",
  "role_filled",
] as const;

/** Every template key a match reason can have, 26 in all. The screen that renders one adds its copy. */
export const talentPoolMatchReasonKeys: readonly string[] = Object.freeze([
  "not_now",
  ...talentPoolFurthestStages.flatMap((stage) =>
    secondInLineEndings.map((ending) => `second_in_line.${stage}.${ending}`),
  ),
]);

/**
 * The template key of a match's reason. A "not now" match has one key. A second-in-line match is keyed by how
 * far the person got and by why it ended, and a Role that someone else filled wins over the ended-by word.
 */
export function talentPoolMatchReasonKey(
  parts: TalentPoolMatchReasonParts,
): string {
  if (parts.kind === "not_now") return "not_now";
  return `second_in_line.${parts.furthestStage}.${parts.originRoleFilled ? "role_filled" : parts.endedBy}`;
}
