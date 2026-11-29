/**
 * What the market news research may report, and which of its events a company keeps.
 *
 * The research model reads the web and returns dated events about companies. Its answer is
 * untrusted: a page it names may not be one its search returned, a date may be missing or in the
 * future, a company may not be one the project tracks. Each event is therefore checked on its own
 * and either kept or dropped under one closed reason, so one bad event never wastes the others of
 * a paid answer. The model never sets a strength: it names a closed `detail`, and the table below
 * maps the pair of kind and detail to the strength the openness score weighs.
 *
 * The model's text is data. Nothing here returns the model's company name for a company the
 * project already tracks, and no result carries a person's name, a title or free text; the only
 * model text that leaves this module is the name and domain of a candidate, which the caller
 * clears once a lookup confirms or refuses it.
 *
 * The kinds are the signal kinds of `signal-kinds.ts` that news research writes (the data-rule
 * kinds are excluded), plus two contract kinds that are never stored as signals: `company_listed`
 * sets a company's listing day and `other` is an event that fits nothing.
 * `scripts/database/market-news-research-catalogue.test.ts` ties every literal in SQL to the
 * tuples here.
 */

import {
  normalizeCompanyMatchText,
  matchMemberAddedCompany,
  type MentionedCompanyCandidate,
} from "../autonomous-sourcing-company-match.ts";
import { normalizeCompanyWebsiteDomain } from "../company-website-domain.ts";
import { findPersonalDataMatches } from "../personal-data.ts";
import {
  normalizePublicSourceUrl,
  pageWithoutTracking,
} from "../public-source-url.ts";
import {
  talentFunctionKeys,
  type TalentFunctionKey,
} from "../talent-intelligence/role-function.ts";
import { calendarDayNumber, parseCalendarDay } from "./signal-days.ts";
import {
  isMarketSignalLive,
  marketSignalDataRuleKinds,
  marketSignalKinds,
  type MarketSignalDataRuleKind,
  type MarketSignalKind,
  type MarketSignalRules,
  type MarketSignalStrength,
} from "./signal-kinds.ts";

/** The nine kinds a news article can make a signal of. */
export type MarketNewsSignalKind = Exclude<
  MarketSignalKind,
  MarketSignalDataRuleKind
>;

function isDataRuleKind(kind: MarketSignalKind): boolean {
  return (marketSignalDataRuleKinds as readonly string[]).includes(kind);
}

export const marketNewsSignalKinds: readonly MarketNewsSignalKind[] =
  Object.freeze(
    marketSignalKinds.filter(
      (kind): kind is MarketNewsSignalKind => !isDataRuleKind(kind),
    ),
  );

/** Every kind the model may name. The last two never become a signal. */
export const marketNewsResearchKinds = Object.freeze([
  ...marketNewsSignalKinds,
  "company_listed",
  "other",
] as const);
export type MarketNewsResearchKind = (typeof marketNewsResearchKinds)[number];

/**
 * The closed facet the model names for each kind, and the strength code maps it to. The same
 * table is versioned with contract v1: a change to a pair is a new prompt version.
 */
export const marketNewsDetailStrengths = Object.freeze({
  layoffs: Object.freeze({
    scale_major: "high",
    scale_notable: "medium",
    scale_small: "low",
  }),
  hiring_freeze: Object.freeze({
    freeze_company_wide: "medium",
    freeze_partial: "low",
  }),
  down_round: Object.freeze({
    share_price_fall: "medium",
    valuation_cut: "high",
  }),
  leadership_exits: Object.freeze({
    exit_ceo: "high",
    exit_founder: "high",
    exit_function_head: "medium",
  }),
  acquired: Object.freeze({
    deal_announced: "medium",
    deal_completed: "high",
  }),
  rto_mandate: Object.freeze({
    mandate_full_office: "medium",
    mandate_hybrid_increase: "low",
    mandate_relocation: "medium",
  }),
  strategy_change: Object.freeze({
    strategy_pivot: "medium",
    strategy_restructuring: "low",
    strategy_scandal: "medium",
  }),
  leadership_arrival: Object.freeze({
    arrival_ceo: "high",
    arrival_function_head: "medium",
  }),
  tender_offer: Object.freeze({
    tender_announced: "low",
    tender_completed: "medium",
  }),
} as const satisfies Readonly<
  Record<MarketNewsSignalKind, Readonly<Record<string, MarketSignalStrength>>>
>);

/** The detail of a company's listing: it carries no strength. */
export const marketNewsListingDetail = "listing";
/** The detail of an event that fits no kind. */
export const marketNewsNoDetail = "none";

/** Every detail the model may name, in kind order. */
export const marketNewsResearchDetails: readonly string[] = Object.freeze([
  ...marketNewsSignalKinds.flatMap((kind) =>
    Object.keys(marketNewsDetailStrengths[kind]),
  ),
  marketNewsListingDetail,
  marketNewsNoDetail,
]);

/**
 * The role a leadership exit or arrival names, stored as `leaderRole` and never a person.
 */
export const marketNewsLeaderRoles = Object.freeze([
  "ceo",
  "founder",
  "function_head",
] as const);
export type MarketNewsLeaderRole = (typeof marketNewsLeaderRoles)[number];

const leaderRoleByDetail: Readonly<Record<string, MarketNewsLeaderRole>> =
  Object.freeze({
    exit_ceo: "ceo",
    exit_founder: "founder",
    exit_function_head: "function_head",
    arrival_ceo: "ceo",
    arrival_function_head: "function_head",
  });

/**
 * The details that name the function a new leader heads. For each, the model's `function` must be
 * one of `marketNewsFunctionKeys`; for every other detail it is ignored and the event is
 * company-wide. No detail that arms a candidate (a high one) is in this list, so a candidate never
 * carries a function.
 */
export const marketNewsFunctionDetails = Object.freeze([
  "arrival_function_head",
] as const);

/**
 * The functions an event may name: the closed role-function list without `other`, which only a
 * Member may choose.
 */
export const marketNewsFunctionKeys: readonly TalentFunctionKey[] =
  Object.freeze(talentFunctionKeys.filter((key) => key !== "other"));

function detailTakesFunction(detail: string): boolean {
  return (marketNewsFunctionDetails as readonly string[]).includes(detail);
}

/**
 * The strength a pair of kind and detail maps to, or null when the pair is not in the table. Only
 * a kind that makes a signal has one.
 */
export function marketNewsStrength(
  kind: string,
  detail: string,
): MarketSignalStrength | null {
  const table: Readonly<
    Record<string, Readonly<Record<string, MarketSignalStrength>>>
  > = marketNewsDetailStrengths;
  if (!Object.hasOwn(table, kind)) return null;
  const details = table[kind];
  return details !== undefined && Object.hasOwn(details, detail)
    ? (details[detail] ?? null)
    : null;
}

/**
 * Why one event was not kept. Every dropped event is counted under exactly one, in the order the
 * checks run.
 *
 * - `kind_unknown`: the kind is `other` or not a kind at all.
 * - `detail_mismatch`: the detail is not one of the kind's details, or it names the head of a
 *   function and the event's function is not one of `marketNewsFunctionKeys`.
 * - `source_invalid`: the link is not a safe public address.
 * - `source_not_returned`: the link is not a page the search returned.
 * - `date_missing`, `date_invalid`, `date_future`, `date_too_old`: the event day.
 * - `personal_data`: the company name holds an email address, a link, a phone number or a key.
 * - `company_unidentified`: the company is not the subject of a company task, or has no usable name.
 * - `company_not_tracked`: no tracked company matches, and the event is not a strong one.
 * - `confirmation_limit`: a strong event for an untracked company, past the task's lookups.
 * - `duplicate`: the same company and kind within the dedupe days, in this answer.
 */
export const marketNewsEventDropReasons = Object.freeze([
  "company_not_tracked",
  "company_unidentified",
  "confirmation_limit",
  "date_future",
  "date_invalid",
  "date_missing",
  "date_too_old",
  "detail_mismatch",
  "duplicate",
  "kind_unknown",
  "personal_data",
  "source_invalid",
  "source_not_returned",
] as const);
export type MarketNewsEventDropReason =
  (typeof marketNewsEventDropReasons)[number];

export type MarketNewsDropCounts = Readonly<
  Record<MarketNewsEventDropReason, number>
>;

export function emptyMarketNewsDropCounts(): Record<
  MarketNewsEventDropReason,
  number
> {
  return {
    company_not_tracked: 0,
    company_unidentified: 0,
    confirmation_limit: 0,
    date_future: 0,
    date_invalid: 0,
    date_missing: 0,
    date_too_old: 0,
    detail_mismatch: 0,
    duplicate: 0,
    kind_unknown: 0,
    personal_data: 0,
    source_invalid: 0,
    source_not_returned: 0,
  };
}

/** One event as the answer's contract reads it: the leaf strings are not yet checked. */
export type MarketNewsModelEvent = Readonly<{
  company: Readonly<{ domain: string | null; name: string }>;
  detail: string;
  /** The function a new function head leads. Read only for a detail that takes one. */
  function: string | null;
  kind: string;
  occurredOn: string | null;
  sourceUrl: string;
}>;

/** A company the project knows, tracked or dormant, as the industry scope matches against. */
export type MarketNewsKnownCompany = Readonly<{
  domain: string | null;
  id: string;
  name: string;
  state: "dormant" | "tracked";
}>;

export type MarketNewsGroundingScope =
  | Readonly<{
      company: Readonly<{ domain: string | null; id: string; name: string }>;
      kind: "company";
    }>
  | Readonly<{
      companies: readonly MarketNewsKnownCompany[];
      kind: "industry";
    }>;

export type MarketNewsGroundingInput = Readonly<{
  /** The most lookups for untracked companies this answer may queue. */
  confirmationsPerTask: number;
  /** Days within which the same company and kind is one event. */
  dedupeDays: number;
  events: readonly MarketNewsModelEvent[];
  /** The day the research runs, `YYYY-MM-DD`: an event after it is in the future. */
  asOf: string;
  /** Whole days before `asOf` the research window opens. */
  lookbackDays: number;
  rules: MarketSignalRules;
  /** Every address the search's completed `search` actions returned. */
  returnedSourceUrls: readonly string[];
  scope: MarketNewsGroundingScope;
}>;

/** An event a tracked company keeps as a signal. Nothing here is model text. */
export type MarketNewsKeptEvent = Readonly<{
  detail: string;
  /** The function of a function-head arrival, otherwise null. Never a person. */
  functionKey: TalentFunctionKey | null;
  kind: MarketNewsSignalKind;
  leaderRole: MarketNewsLeaderRole | null;
  marketCompanyId: string;
  occurredOn: string;
  /** The hostname of `sourceUrl`, derived by code. */
  publisher: string;
  /** The returned form of the address, never the model's spelling of it. */
  sourceUrl: string;
  strength: MarketSignalStrength;
}>;

/** A company's listing day from a `company_listed` event. */
export type MarketNewsListing = Readonly<{
  marketCompanyId: string;
  occurredOn: string;
  publisher: string;
  sourceUrl: string;
}>;

/**
 * A strong event for a company that is not tracked. `name` and `domain` are the model's text:
 * the caller holds them only until an Exa lookup confirms or refuses the company, then clears them.
 */
export type MarketNewsCandidate = Readonly<{
  detail: string;
  domain: string | null;
  kind: MarketNewsSignalKind;
  leaderRole: MarketNewsLeaderRole | null;
  name: string;
  occurredOn: string;
  publisher: string;
  sourceUrl: string;
  strength: MarketSignalStrength;
}>;

export type MarketNewsGroundingResult = Readonly<{
  candidates: readonly MarketNewsCandidate[];
  drops: MarketNewsDropCounts;
  events: readonly MarketNewsKeptEvent[];
  /** How many events the answer held, kept or not. */
  eventsReturned: number;
  listings: readonly MarketNewsListing[];
}>;

const millisecondsPerDay = 86_400_000;

function dayOfNumber(dayNumber: number): string {
  return new Date(dayNumber * millisecondsPerDay).toISOString().slice(0, 10);
}

/** `asOf` minus whole days, as `YYYY-MM-DD`. */
function daysBefore(asOf: string, days: number): string | null {
  const day = parseCalendarDay(asOf);
  return day === null ? null : dayOfNumber(calendarDayNumber(day) - days);
}

function cleanLine(value: string): string {
  return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}

function isUsableName(name: string): boolean {
  return (
    name.length > 0 &&
    [...name].length <= 200 &&
    !/[\p{Cc}\p{Cs}]/u.test(name) &&
    normalizeCompanyMatchText(name) !== ""
  );
}

type EventShape =
  | Readonly<{ drop: "detail_mismatch" | "kind_unknown" }>
  | Readonly<{ kind: "company_listed"; strength: null }>
  | Readonly<{
      functionKey: TalentFunctionKey | null;
      kind: MarketNewsSignalKind;
      strength: MarketSignalStrength;
    }>;

/**
 * The function key a detail that takes one names, or null when the detail takes none. Undefined
 * when the detail takes one and the model's function is not a usable one.
 */
function readFunction(
  event: MarketNewsModelEvent,
): TalentFunctionKey | null | undefined {
  if (!detailTakesFunction(event.detail)) return null;
  return marketNewsFunctionKeys.find((key) => key === event.function);
}

/** The event's kind and, for a kind that makes a signal, the strength its detail maps to. */
function readShape(event: MarketNewsModelEvent): EventShape {
  const kind = marketNewsResearchKinds.find(
    (candidate) => candidate === event.kind,
  );
  if (kind === undefined || kind === "other") return { drop: "kind_unknown" };
  if (kind === "company_listed") {
    return event.detail === marketNewsListingDetail
      ? { kind, strength: null }
      : { drop: "detail_mismatch" };
  }
  const strength = marketNewsStrength(kind, event.detail);
  if (strength === null) return { drop: "detail_mismatch" };
  const functionKey = readFunction(event);
  return functionKey === undefined
    ? { drop: "detail_mismatch" }
    : { functionKey, kind, strength };
}

type ReturnedSources = Readonly<{
  aliases: ReadonlyMap<string, string>;
  pages: ReadonlySet<string>;
}>;

/**
 * The pages a search returned, and the tracking-stripped alias of each. An address the search
 * returned that is not a safe public address can never be cited, so it is ignored rather than
 * failing the answer.
 */
function indexReturnedSources(urls: readonly string[]): ReturnedSources {
  const pages = new Set<string>();
  const aliases = new Map<string, string>();
  for (const url of urls) {
    const normalized = normalizePublicSourceUrl(url);
    if (normalized === null) continue;
    pages.add(normalized);
    const alias = pageWithoutTracking(normalized);
    if (!aliases.has(alias)) aliases.set(alias, normalized);
  }
  return Object.freeze({ aliases, pages });
}

/**
 * The hostnames a stored news signal may name as its publisher: lowercase letters, digits, dots
 * and hyphens, starting and ending with a letter or digit, at most 253 characters. A page on any
 * other host (an underscore, a trailing dot, an IPv6 literal) is dropped as `source_invalid`.
 * `private.market_news_payload_item_is_valid` applies the same pattern, which the catalogue test
 * ties to this one, so a source grounding keeps is never one the database refuses.
 */
export const marketNewsPublisherPattern =
  /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/u;

type SourceRead =
  | Readonly<{ drop: "source_invalid" | "source_not_returned" }>
  | Readonly<{ publisher: string; url: string }>;

/**
 * A cited address is admitted only when it is, once normalized, a page the search returned, or
 * differs from one only by analytics parameters, in which case the returned form replaces it. The
 * front page of a returned site is never admitted by being the site's: it must itself have been
 * returned.
 */
function readSource(sourceUrl: string, returned: ReturnedSources): SourceRead {
  const normalized = normalizePublicSourceUrl(sourceUrl);
  if (normalized === null) return { drop: "source_invalid" };
  if (!marketNewsPublisherPattern.test(new URL(normalized).hostname)) {
    return { drop: "source_invalid" };
  }
  const url = returned.pages.has(normalized)
    ? normalized
    : returned.aliases.get(pageWithoutTracking(normalized));
  if (url === undefined) return { drop: "source_not_returned" };
  return { publisher: new URL(url).hostname.toLowerCase(), url };
}

type DateRead =
  | Readonly<{
      drop: "date_future" | "date_invalid" | "date_missing" | "date_too_old";
    }>
  | Readonly<{ occurredOn: string }>;

function readDate(
  occurredOn: string | null,
  kind: MarketNewsSignalKind | "company_listed",
  input: Readonly<{
    asOf: string;
    rules: MarketSignalRules;
    windowStart: string;
  }>,
): DateRead {
  if (occurredOn === null) return { drop: "date_missing" };
  if (parseCalendarDay(occurredOn) === null) return { drop: "date_invalid" };
  // Days are zero-padded, so text order is day order.
  if (occurredOn > input.asOf) return { drop: "date_future" };
  if (occurredOn < input.windowStart) return { drop: "date_too_old" };
  if (
    kind !== "company_listed" &&
    !isMarketSignalLive(
      { endedOn: null, kind, occurredOn },
      input.rules,
      input.asOf,
    )
  ) {
    return { drop: "date_too_old" };
  }
  return { occurredOn };
}

type Identified =
  | Readonly<{ drop: "company_unidentified" }>
  | Readonly<{ marketCompanyId: string }>
  | Readonly<{ unmatched: Readonly<{ domain: string | null; name: string }> }>;

/**
 * The tracked company an event is about. A company task accepts only its own subject. An industry
 * task matches the tracked and dormant companies by the Member rule, and a company it does not
 * match as tracked is `unmatched`: the caller decides whether that is worth a lookup.
 */
function identify(
  scope: MarketNewsGroundingScope,
  company: Readonly<{ domain: string | null; name: string }>,
): Identified {
  if (!isUsableName(company.name)) return { drop: "company_unidentified" };
  const domain =
    company.domain === null
      ? null
      : normalizeCompanyWebsiteDomain(company.domain);
  const requested = { domain, name: company.name };

  if (scope.kind === "company") {
    const subject: MentionedCompanyCandidate = {
      domain: scope.company.domain,
      name: scope.company.name,
      providerCompanyId: scope.company.id,
    };
    return matchMemberAddedCompany(requested, [subject]) === null
      ? { drop: "company_unidentified" }
      : { marketCompanyId: scope.company.id };
  }

  const index = matchMemberAddedCompany(
    requested,
    scope.companies.map((known) => ({
      domain: known.domain,
      name: known.name,
      providerCompanyId: known.id,
    })),
  );
  const matched = index === null ? undefined : scope.companies[index];
  return matched?.state === "tracked"
    ? { marketCompanyId: matched.id }
    : { unmatched: { domain, name: company.name } };
}

type KeptKey = Readonly<{
  functionKey: TalentFunctionKey | null;
  identities: ReadonlySet<string>;
  kind: MarketNewsSignalKind | "company_listed";
  occurredOn: string;
}>;

function identitiesOf(
  identified: Exclude<Identified, { drop: unknown }>,
): Set<string> {
  if ("marketCompanyId" in identified) {
    return new Set([`id:${identified.marketCompanyId}`]);
  }
  const identities = new Set([
    `name:${normalizeCompanyMatchText(identified.unmatched.name)}`,
  ]);
  if (identified.unmatched.domain !== null) {
    identities.add(`domain:${identified.unmatched.domain}`);
  }
  return identities;
}

function isDuplicate(
  kept: readonly KeptKey[],
  kind: MarketNewsSignalKind | "company_listed",
  functionKey: TalentFunctionKey | null,
  identities: ReadonlySet<string>,
  occurredOn: string,
  dedupeDays: number,
): boolean {
  const day = parseCalendarDay(occurredOn);
  if (day === null) return false;
  return kept.some((earlier) => {
    if (
      earlier.kind !== kind ||
      earlier.functionKey !== functionKey ||
      ![...identities].some((identity) => earlier.identities.has(identity))
    ) {
      return false;
    }
    // A company is listed once, whatever the dates the articles give.
    if (kind === "company_listed") return true;
    const earlierDay = parseCalendarDay(earlier.occurredOn);
    return (
      earlierDay !== null &&
      Math.abs(calendarDayNumber(day) - calendarDayNumber(earlierDay)) <=
        dedupeDays
    );
  });
}

/**
 * Reads an answer's events one by one. For each event, in order, the first check it fails drops
 * it and counts it under that reason: the kind and detail, the source link, the date, the
 * company's name, the company's identity, and a repeat of an event already kept. The events that
 * pass are returned as signals for tracked companies, listings, or candidates for an untracked
 * company named in a strong event.
 *
 * Throws a RangeError for a day or a count the caller got wrong, which carries no model text.
 */
export function groundMarketNewsEvents(
  input: MarketNewsGroundingInput,
): MarketNewsGroundingResult {
  const windowStart = daysBefore(input.asOf, input.lookbackDays);
  if (
    windowStart === null ||
    !Number.isInteger(input.lookbackDays) ||
    input.lookbackDays < 0 ||
    !Number.isInteger(input.dedupeDays) ||
    input.dedupeDays < 0 ||
    !Number.isInteger(input.confirmationsPerTask) ||
    input.confirmationsPerTask < 0
  ) {
    throw new RangeError("market_news_grounding_input_invalid");
  }

  const returned = indexReturnedSources(input.returnedSourceUrls);
  const drops = emptyMarketNewsDropCounts();
  const events: MarketNewsKeptEvent[] = [];
  const listings: MarketNewsListing[] = [];
  const candidates: MarketNewsCandidate[] = [];
  const kept: KeptKey[] = [];
  const dateInput = { asOf: input.asOf, rules: input.rules, windowStart };

  for (const event of input.events) {
    const drop = (reason: MarketNewsEventDropReason) => {
      drops[reason] += 1;
    };

    const shape = readShape(event);
    if ("drop" in shape) {
      drop(shape.drop);
      continue;
    }
    const source = readSource(event.sourceUrl, returned);
    if ("drop" in source) {
      drop(source.drop);
      continue;
    }

    const date = readDate(event.occurredOn, shape.kind, dateInput);
    if ("drop" in date) {
      drop(date.drop);
      continue;
    }

    const name = cleanLine(event.company.name);
    if (findPersonalDataMatches(name).length > 0) {
      drop("personal_data");
      continue;
    }

    const identified = identify(input.scope, {
      domain: event.company.domain,
      name,
    });
    if ("drop" in identified) {
      drop(identified.drop);
      continue;
    }
    const identities = identitiesOf(identified);
    const functionKey = "functionKey" in shape ? shape.functionKey : null;
    const repeated = isDuplicate(
      kept,
      shape.kind,
      functionKey,
      identities,
      date.occurredOn,
      input.dedupeDays,
    );

    if ("unmatched" in identified) {
      // An untracked company, or a dormant one, is worth a paid lookup only for a strong signal:
      // the lookup confirms it, and tracking it again revives a dormant company.
      if (shape.strength !== "high") {
        drop("company_not_tracked");
        continue;
      }
      if (repeated) {
        drop("duplicate");
        continue;
      }
      if (candidates.length >= input.confirmationsPerTask) {
        drop("confirmation_limit");
        continue;
      }
      candidates.push(
        Object.freeze({
          detail: event.detail,
          domain: identified.unmatched.domain,
          kind: shape.kind,
          leaderRole: leaderRoleByDetail[event.detail] ?? null,
          name: identified.unmatched.name,
          occurredOn: date.occurredOn,
          publisher: source.publisher,
          sourceUrl: source.url,
          strength: shape.strength,
        }),
      );
    } else {
      if (repeated) {
        drop("duplicate");
        continue;
      }
      if (shape.kind === "company_listed") {
        listings.push(
          Object.freeze({
            marketCompanyId: identified.marketCompanyId,
            occurredOn: date.occurredOn,
            publisher: source.publisher,
            sourceUrl: source.url,
          }),
        );
      } else {
        events.push(
          Object.freeze({
            detail: event.detail,
            functionKey,
            kind: shape.kind,
            leaderRole: leaderRoleByDetail[event.detail] ?? null,
            marketCompanyId: identified.marketCompanyId,
            occurredOn: date.occurredOn,
            publisher: source.publisher,
            sourceUrl: source.url,
            strength: shape.strength,
          }),
        );
      }
    }
    kept.push({
      functionKey,
      identities,
      kind: shape.kind,
      occurredOn: date.occurredOn,
    });
  }

  return Object.freeze({
    candidates: Object.freeze(candidates),
    drops: Object.freeze(drops),
    events: Object.freeze(events),
    eventsReturned: input.events.length,
    listings: Object.freeze(listings),
  });
}

/**
 * The key one stored news signal carries, so the same kind on the same day is one row, and for a
 * signal with a function, the same kind and function. A data-rule signal's key has no `news:`
 * prefix, so the two cannot meet.
 */
export function marketNewsDedupeKey(
  kind: MarketNewsSignalKind,
  occurredOn: string,
  functionKey: TalentFunctionKey | null,
): string {
  return functionKey === null
    ? `news:${kind}:${occurredOn}`
    : `news:${kind}:${functionKey}:${occurredOn}`;
}

/**
 * The role an exit or arrival detail names, or null for every other detail. A stored signal and a candidate
 * carry the role the detail implies and never a person.
 */
export function marketNewsLeaderRoleOf(
  detail: string,
): MarketNewsLeaderRole | null {
  return Object.hasOwn(leaderRoleByDetail, detail)
    ? (leaderRoleByDetail[detail] ?? null)
    : null;
}

/**
 * The closed keys of a stored news signal's evidence. No name, title or free text has a key:
 * the publisher is the hostname of the source link, derived by code.
 */
export const marketNewsEvidenceKeys = Object.freeze([
  "schemaVersion",
  "taskId",
  "scope",
  "detail",
  "leaderRole",
  "publisher",
] as const);

/** Whether a task researches an industry or one tracked company. */
export const marketNewsTaskScopes = Object.freeze([
  "industry",
  "company",
] as const);
export type MarketNewsTaskScope = (typeof marketNewsTaskScopes)[number];

/**
 * Where one research task stands. `queued` until its begin reserves spend, `researching` while
 * the paid call may be in flight, `confirming` once its answer is stored and candidates await an
 * Exa lookup, `recorded` when the answer is stored and nothing awaits. The rest end it: `failed`
 * (the call or its answer, with the code), `cap_reached` and `expired` (no call was made),
 * `interrupted` (a crash left a call in flight, which is never sent again) and `dead_lettered`.
 */
export const marketNewsTaskStatuses = Object.freeze([
  "queued",
  "researching",
  "confirming",
  "recorded",
  "failed",
  "cap_reached",
  "expired",
  "interrupted",
  "dead_lettered",
] as const);
export type MarketNewsTaskStatus = (typeof marketNewsTaskStatuses)[number];

/**
 * Where one candidate, a strong event for an untracked company, stands. The model's name and
 * domain are held only while it is `pending` or `dispatching`.
 *
 * - `confirmed`: Exa returned the company; it is tracked and the event is a signal.
 * - `unconfirmed`: Exa answered and no company matched, or the lookup failed after it was sent.
 * - `uncertain`: the answer is unknown, or a crash left the lookup in flight.
 * - `not_sent`: no lookup reached Exa, including a candidate the task ended without.
 * - `refused`: the text mentions a protected attribute and was never sent.
 * - `cap_reached`, `expired`: the begin refused it, so nothing was sent.
 */
export const marketNewsCandidateStatuses = Object.freeze([
  "pending",
  "dispatching",
  "confirmed",
  "unconfirmed",
  "uncertain",
  "not_sent",
  "refused",
  "cap_reached",
  "expired",
] as const);
export type MarketNewsCandidateStatus =
  (typeof marketNewsCandidateStatuses)[number];

/**
 * How one candidate's lookup ended, as the worker reports it. It is the vocabulary of the shared
 * Exa confirmation step, and the status each maps to is `resolved` to `confirmed`, `unresolved`
 * and `failed` to `unconfirmed`, `ambiguous` to `uncertain` and `not_sent` to `not_sent`.
 */
export const marketNewsLookupOutcomes = Object.freeze([
  "resolved",
  "unresolved",
  "failed",
  "ambiguous",
  "not_sent",
] as const);
export type MarketNewsLookupOutcome = (typeof marketNewsLookupOutcomes)[number];

/**
 * The reasons an event is lost after grounding kept it: every grounding reason, and
 * `company_unconfirmed` for a candidate whose company Exa did not confirm. A task counts each
 * under exactly one.
 */
export const marketNewsTaskDropReasons = Object.freeze([
  ...marketNewsEventDropReasons,
  "company_unconfirmed",
] as const);
export type MarketNewsTaskDropReason =
  (typeof marketNewsTaskDropReasons)[number];

/** How one task ended. `recorded` is the only success. */
export const marketNewsResultCodes = Object.freeze([
  "recorded",
  "cap_reached",
  "expired",
  "prompt_unavailable",
  "configuration_unavailable",
  "research_interrupted",
  "retries_exhausted",
  "market_news_output_invalid",
  "market_news_search_missing",
  "market_news_sources_invalid",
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
export type MarketNewsResultCode = (typeof marketNewsResultCodes)[number];

/**
 * The codes a failed research call may carry: the adapter's failure codes. Each charges the
 * call's priced usage when the provider reported any and the reserve when it did not, except the
 * four that mean the call was never accepted, which charge nothing.
 */
export const marketNewsResearchFailureResultCodes = Object.freeze([
  "configuration_unavailable",
  "market_news_output_invalid",
  "market_news_search_missing",
  "market_news_sources_invalid",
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
export type MarketNewsResearchFailureResultCode =
  (typeof marketNewsResearchFailureResultCodes)[number];

/** The failure codes that mean the provider never accepted the call, so none is charged. */
export const marketNewsUnchargedFailureCodes = Object.freeze([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const);

/** The one code a worker may end a task with when it sent no call. */
export const marketNewsFailResultCodes = Object.freeze([
  "configuration_unavailable",
] as const);
export type MarketNewsFailResultCode =
  (typeof marketNewsFailResultCodes)[number];

/** What the daily door answers, and what it stamps on the day's run row. */
export const marketNewsEnqueueOutcomes = Object.freeze([
  "queued",
  "already_enqueued",
  "prompt_unavailable",
  "nothing_to_research",
  "invalid_request",
] as const);
export type MarketNewsEnqueueOutcome =
  (typeof marketNewsEnqueueOutcomes)[number];

/** The outcomes the run row keeps: a day that was queued, or deliberately queued nothing. */
export const marketNewsRunEnqueueOutcomes = Object.freeze([
  "queued",
  "prompt_unavailable",
  "nothing_to_research",
] as const);

/**
 * What claiming a task's job answers. `interrupted` ended a task whose lapsed claimant left the
 * paid call in flight: it is never sent again.
 */
export const marketNewsClaimOutcomes = Object.freeze([
  "claimed",
  "busy",
  "stale",
  "not_found",
  "interrupted",
] as const);
export type MarketNewsClaimOutcome = (typeof marketNewsClaimOutcomes)[number];

/** Whether a claimed task's research call is still to be made, or is already stored. */
export const marketNewsResearchStates = Object.freeze([
  "not_begun",
  "settled",
] as const);
export type MarketNewsResearchState = (typeof marketNewsResearchStates)[number];

export const marketNewsBeginOutcomes = Object.freeze([
  "admitted",
  "already_begun",
  "expired",
  "prompt_unavailable",
  "cap_reached",
  "stale",
  "invalid_request",
] as const);
export type MarketNewsBeginOutcome = (typeof marketNewsBeginOutcomes)[number];

/** How the call that was made ended, as the worker reports it. */
export const marketNewsRecordOutcomes = Object.freeze([
  "succeeded",
  "failed",
] as const);
export type MarketNewsRecordOutcome = (typeof marketNewsRecordOutcomes)[number];

export const marketNewsRecordResults = Object.freeze([
  "recorded",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type MarketNewsRecordResult = (typeof marketNewsRecordResults)[number];

export const marketNewsLookupBeginOutcomes = Object.freeze([
  "admitted",
  "query_refused",
  "cap_reached",
  "expired",
  "already_settled",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type MarketNewsLookupBeginOutcome =
  (typeof marketNewsLookupBeginOutcomes)[number];

export const marketNewsLookupSettleOutcomes = Object.freeze([
  "recorded",
  "unchanged",
  "invalid_request",
  "not_found",
] as const);
export type MarketNewsLookupSettleOutcome =
  (typeof marketNewsLookupSettleOutcomes)[number];

/** What storing one news signal answers: a same-kind event within the dedupe days is a repeat. */
export const marketNewsSignalInsertOutcomes = Object.freeze([
  "inserted",
  "duplicate",
] as const);
export type MarketNewsSignalInsertOutcome =
  (typeof marketNewsSignalInsertOutcomes)[number];

export const marketNewsReleaseOutcomes = Object.freeze([
  "released",
  "stale",
] as const);
export type MarketNewsReleaseOutcome =
  (typeof marketNewsReleaseOutcomes)[number];

export const marketNewsCompleteOutcomes = Object.freeze([
  "completed",
  "replayed",
  "stale",
  "invalid_state",
  "invalid_request",
  "not_found",
] as const);
export type MarketNewsCompleteOutcome =
  (typeof marketNewsCompleteOutcomes)[number];

export const marketNewsFailOutcomes = Object.freeze([
  "ended",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type MarketNewsFailOutcome = (typeof marketNewsFailOutcomes)[number];

export const marketNewsDeadLetterOutcomes = Object.freeze([
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const);
export type MarketNewsDeadLetterOutcome =
  (typeof marketNewsDeadLetterOutcomes)[number];
