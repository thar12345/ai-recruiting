/**
 * Willingness to move: the facts a second model step reads after the fit verdict, the estimate and
 * the band code computes, and the check of what the model cites. The step is an extra signal for the
 * Client Placement Lead alone. It cannot change a verdict and never hides anyone, so nothing here
 * takes a verdict, a reading or a brief, and the facts carry no name, link, photo, school, age proxy
 * or total career length.
 *
 * Every list below is also a literal in SQL: `scripts/database/autonomous-sourcing-move-read-catalogue.test.ts`
 * fails when one differs, and `move-read.vectors.json` runs through both this file and the database
 * helpers.
 */

/** The capability of the stored prompt the move read uses. */
export const autonomousSourcingMoveReadCapability =
  "autonomous_sourcing_move_read" as const;

/** The closed kinds of fact the model may be given, each under a short id fixed by its kind. */
export const autonomousSourcingMoveFactKinds = Object.freeze([
  "employer_tenure_months",
  "role_tenure_months",
  "past_job_months",
  "vesting_estimate",
  "headcount_change",
  "months_since_funding",
  "company_event",
  "openness_score",
  "readiness_score",
  "readiness_factor",
  "typical_title_tenure_months",
] as const);
export type AutonomousSourcingMoveFactKind =
  (typeof autonomousSourcingMoveFactKinds)[number];

/** The kinds worked out from the person's own profile. A list with nothing else is not enough data. */
export const autonomousSourcingMoveTenureFactKinds = Object.freeze([
  "employer_tenure_months",
  "role_tenure_months",
  "past_job_months",
  "vesting_estimate",
] as const);

/** How many facts one read can hold: one for every id the kinds allow. */
export const autonomousSourcingMoveFactsMaximum = 22 as const;

/** The most past jobs and company events a read is given. */
export const autonomousSourcingMovePastJobsMaximum = 3 as const;
export const autonomousSourcingMoveEventsMaximum = 5 as const;
export const autonomousSourcingMoveReadinessFactorsMaximum = 5 as const;
export const autonomousSourcingMoveFactorsMaximum = 5 as const;
export const autonomousSourcingMoveMonthsMaximum = 1_200 as const;

/** A vesting estimate is worked out from tenure alone and is labelled an estimate. */
export const autonomousSourcingVestingCliffMonths = 12 as const;
export const autonomousSourcingVestingFullyVestedMonths = 48 as const;

export const autonomousSourcingVestingStages = Object.freeze([
  "before_cliff",
  "cliff_passed",
  "likely_fully_vested",
] as const);
export type AutonomousSourcingVestingStage =
  (typeof autonomousSourcingVestingStages)[number];

/** The estimate for a number of months at the current employer, or null when it is unknown. */
export function estimateAutonomousSourcingVesting(
  employerTenureMonths: number | null,
): AutonomousSourcingVestingStage | null {
  if (employerTenureMonths === null || !Number.isFinite(employerTenureMonths)) {
    return null;
  }
  if (employerTenureMonths < autonomousSourcingVestingCliffMonths) {
    return "before_cliff";
  }
  return employerTenureMonths < autonomousSourcingVestingFullyVestedMonths
    ? "cliff_passed"
    : "likely_fully_vested";
}

export const autonomousSourcingMoveBands = Object.freeze([
  "low",
  "medium",
  "high",
] as const);
export type AutonomousSourcingMoveBand =
  (typeof autonomousSourcingMoveBands)[number];

/** The band is code's: 0 to 33 low, 34 to 66 medium, 67 to 100 high. The model is never asked for it. */
export function autonomousSourcingMoveBand(
  score: number,
): AutonomousSourcingMoveBand {
  if (score <= 33) return "low";
  return score <= 66 ? "medium" : "high";
}

/**
 * The market rules' own arithmetic for a headcount change: whole basis points, rounded down, and
 * only from a base of at least twenty people, since a change from a handful of people says nothing.
 */
export function autonomousSourcingHeadcountChangeBasisPoints(
  now: number,
  then: number,
): number | null {
  if (!Number.isInteger(now) || !Number.isInteger(then) || then < 20) {
    return null;
  }
  return Math.floor(((now - then) * 10_000) / then);
}

export const autonomousSourcingMoveSignalKinds = Object.freeze([
  "layoffs",
  "stalled_funding",
  "headcount_shrinking",
  "hiring_freeze",
  "down_round",
  "leadership_exits",
  "acquired",
  "rto_mandate",
  "vesting_cohort",
  "strategy_change",
] as const);
export type AutonomousSourcingMoveSignalKind =
  (typeof autonomousSourcingMoveSignalKinds)[number];

export const autonomousSourcingMoveStrengths = Object.freeze([
  "low",
  "medium",
  "high",
] as const);
export type AutonomousSourcingMoveStrength =
  (typeof autonomousSourcingMoveStrengths)[number];

export const autonomousSourcingMoveDirections = Object.freeze([
  "more_likely",
  "less_likely",
] as const);
export type AutonomousSourcingMoveDirection =
  (typeof autonomousSourcingMoveDirections)[number];

export const autonomousSourcingMoveReadStatuses = Object.freeze([
  "reading",
  "scored",
  "not_enough_data",
  "invalid",
  "skipped",
] as const);
export type AutonomousSourcingMoveReadStatus =
  (typeof autonomousSourcingMoveReadStatuses)[number];

export const autonomousSourcingMoveReadInvalidReasons = Object.freeze([
  "output_invalid",
  "no_valid_factor",
  "protected_attribute",
  "personal_data",
] as const);
export type AutonomousSourcingMoveReadInvalidReason =
  (typeof autonomousSourcingMoveReadInvalidReasons)[number];

export const autonomousSourcingMoveReadSkipReasons = Object.freeze([
  "cycle_cap_reached",
  "monthly_cap_reached",
  "provider_failed",
  "reader_unavailable",
  "prompt_unavailable",
  "role_inactive",
  "budget_exhausted",
  "interrupted",
] as const);
export type AutonomousSourcingMoveReadSkipReason =
  (typeof autonomousSourcingMoveReadSkipReasons)[number];

/** What the door that reads the stage answers. */
export const autonomousSourcingMoveReadStageOutcomes = Object.freeze([
  "loaded",
  "disabled",
  "prompt_unavailable",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingMoveReadStageOutcome =
  (typeof autonomousSourcingMoveReadStageOutcomes)[number];

/** What the door that reads the employer's market facts answers. */
export const autonomousSourcingMoveReadSignalOutcomes = Object.freeze([
  "read",
  "untracked",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingMoveReadSignalOutcome =
  (typeof autonomousSourcingMoveReadSignalOutcomes)[number];

/**
 * What the door that admits one call answers. `not_enough_data` is a final answer written without
 * a call. The caps, the Role and the prompt end the stage with that reason.
 */
export const autonomousSourcingMoveReadBeginOutcomes = Object.freeze([
  "admitted",
  "not_enough_data",
  "already_read",
  "ineligible",
  "busy",
  "attempts_exhausted",
  "role_inactive",
  "prompt_unavailable",
  "disabled",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingMoveReadBeginOutcome =
  (typeof autonomousSourcingMoveReadBeginOutcomes)[number];

export const autonomousSourcingMoveReadSettleOutcomes = Object.freeze([
  "settled",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type AutonomousSourcingMoveReadSettleOutcome =
  (typeof autonomousSourcingMoveReadSettleOutcomes)[number];

/** How a call ended. `reader_unavailable` is a reader that cannot be asked at all. */
export const autonomousSourcingMoveReadSettleKinds = Object.freeze([
  "answered",
  "provider_failed",
  "reader_unavailable",
] as const);
export type AutonomousSourcingMoveReadSettleKind =
  (typeof autonomousSourcingMoveReadSettleKinds)[number];

export const autonomousSourcingMoveReadCloseOutcomes = Object.freeze([
  "closed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingMoveReadCloseOutcome =
  (typeof autonomousSourcingMoveReadCloseOutcomes)[number];

export const autonomousSourcingMoveReadWebOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "role_not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingMoveReadWebOutcome =
  (typeof autonomousSourcingMoveReadWebOutcomes)[number];

/** A result gets two attempts: a provider failure is tried once more, an answer never is. */
export const autonomousSourcingMoveReadMaximumAttempts = 2 as const;

// ---------------------------------------------------------------------------
// The facts
// ---------------------------------------------------------------------------

type Dated = Readonly<{ observedOn: string }>;

export type AutonomousSourcingMoveFact =
  | Readonly<{
      id: "t1";
      kind: "employer_tenure_months";
      months: number;
    }>
  | Readonly<{ id: "t2"; kind: "role_tenure_months"; months: number }>
  | Readonly<{
      id: "p1" | "p2" | "p3";
      kind: "past_job_months";
      months: number;
      order: 1 | 2 | 3;
    }>
  | Readonly<{
      id: "v1";
      kind: "vesting_estimate";
      stage: AutonomousSourcingVestingStage;
      estimate: true;
    }>
  | (Dated &
      Readonly<{
        id: "h1" | "h2";
        kind: "headcount_change";
        windowMonths: 12 | 6;
        changeBasisPoints: number;
      }>)
  | (Dated &
      Readonly<{
        id: "f1";
        kind: "months_since_funding";
        months: number;
        round: string | null;
      }>)
  | Readonly<{
      id: "e1" | "e2" | "e3" | "e4" | "e5";
      kind: "company_event";
      event: AutonomousSourcingMoveSignalKind;
      strength: AutonomousSourcingMoveStrength;
      occurredOn: string;
    }>
  | Readonly<{
      id: "o1";
      kind: "openness_score";
      score: number;
      scoredOn: string;
    }>
  | Readonly<{ id: "r1"; kind: "readiness_score"; score: number }>
  | Readonly<{
      id: "r2" | "r3" | "r4" | "r5" | "r6";
      kind: "readiness_factor";
      code: string;
      weight: number;
    }>
  | Readonly<{ id: "u1"; kind: "typical_title_tenure_months"; months: number }>;

const isoDatePattern = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/u;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;
const readinessCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;

const factKeys: Readonly<Record<AutonomousSourcingMoveFactKind, string[]>> = {
  company_event: ["event", "id", "kind", "occurredOn", "strength"],
  employer_tenure_months: ["id", "kind", "months"],
  headcount_change: [
    "changeBasisPoints",
    "id",
    "kind",
    "observedOn",
    "windowMonths",
  ],
  months_since_funding: ["id", "kind", "months", "observedOn", "round"],
  openness_score: ["id", "kind", "score", "scoredOn"],
  past_job_months: ["id", "kind", "months", "order"],
  readiness_factor: ["code", "id", "kind", "weight"],
  readiness_score: ["id", "kind", "score"],
  role_tenure_months: ["id", "kind", "months"],
  typical_title_tenure_months: ["id", "kind", "months"],
  vesting_estimate: ["estimate", "id", "kind", "stage"],
};

const idPatterns: Readonly<Record<AutonomousSourcingMoveFactKind, RegExp>> = {
  company_event: /^e[1-5]$/u,
  employer_tenure_months: /^t1$/u,
  headcount_change: /^h[12]$/u,
  months_since_funding: /^f1$/u,
  openness_score: /^o1$/u,
  past_job_months: /^p[1-3]$/u,
  readiness_factor: /^r[2-6]$/u,
  readiness_score: /^r1$/u,
  role_tenure_months: /^t2$/u,
  typical_title_tenure_months: /^u1$/u,
  vesting_estimate: /^v1$/u,
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  record: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): boolean {
  const own = Object.keys(record).sort();
  return own.length === keys.length && own.every((key, i) => key === keys[i]);
}

function isIntegerBetween(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && isoDatePattern.test(value);
}

/** The rule the database's fact check shares: exact keys, the id of the kind, and ranges. */
export function isAutonomousSourcingMoveFact(
  value: unknown,
): value is AutonomousSourcingMoveFact {
  if (!isRecord(value)) return false;
  const kind = value.kind;
  if (
    typeof kind !== "string" ||
    !(autonomousSourcingMoveFactKinds as readonly string[]).includes(kind)
  ) {
    return false;
  }
  const known = kind as AutonomousSourcingMoveFactKind;
  if (
    !hasExactKeys(value, factKeys[known]) ||
    typeof value.id !== "string" ||
    !idPatterns[known].test(value.id)
  ) {
    return false;
  }
  const months = () =>
    isIntegerBetween(value.months, 0, autonomousSourcingMoveMonthsMaximum);
  switch (known) {
    case "employer_tenure_months":
    case "role_tenure_months":
    case "typical_title_tenure_months":
      return months();
    case "past_job_months":
      return months() && value.order === Number(value.id.slice(1));
    case "vesting_estimate":
      return (
        value.estimate === true &&
        (autonomousSourcingVestingStages as readonly unknown[]).includes(
          value.stage,
        )
      );
    case "headcount_change":
      return (
        value.windowMonths === (value.id === "h1" ? 12 : 6) &&
        isIntegerBetween(value.changeBasisPoints, -10_000, 100_000) &&
        isIsoDate(value.observedOn)
      );
    case "months_since_funding":
      return (
        months() &&
        isIsoDate(value.observedOn) &&
        (value.round === null ||
          (typeof value.round === "string" &&
            roundTokenPattern.test(value.round)))
      );
    case "company_event":
      return (
        (autonomousSourcingMoveSignalKinds as readonly unknown[]).includes(
          value.event,
        ) &&
        (autonomousSourcingMoveStrengths as readonly unknown[]).includes(
          value.strength,
        ) &&
        isIsoDate(value.occurredOn)
      );
    case "openness_score":
      return (
        isIntegerBetween(value.score, 0, 10_000) && isIsoDate(value.scoredOn)
      );
    case "readiness_score":
      return isIntegerBetween(value.score, 0, 100);
    case "readiness_factor":
      return (
        typeof value.code === "string" &&
        readinessCodePattern.test(value.code) &&
        isIntegerBetween(value.weight, -100, 100)
      );
  }
}

/** The facts of one read: at most one per id, each valid. An empty list is valid. */
export function areAutonomousSourcingMoveFactsValid(
  value: unknown,
): value is readonly AutonomousSourcingMoveFact[] {
  if (
    !Array.isArray(value) ||
    value.length > autonomousSourcingMoveFactsMaximum
  ) {
    return false;
  }
  const ids = new Set<string>();
  for (const fact of value as unknown[]) {
    if (!isAutonomousSourcingMoveFact(fact) || ids.has(fact.id)) return false;
    ids.add(fact.id);
  }
  return true;
}

/** True when any fact is beyond the person's own tenure: without one a read has no company to go on. */
export function autonomousSourcingMoveFactsHaveSignal(
  facts: readonly AutonomousSourcingMoveFact[],
): boolean {
  return facts.some(
    (fact) =>
      !(autonomousSourcingMoveTenureFactKinds as readonly string[]).includes(
        fact.kind,
      ),
  );
}

// ---------------------------------------------------------------------------
// Building the facts
// ---------------------------------------------------------------------------

export type AutonomousSourcingMoveHeadcountPoint = Readonly<{
  observedOn: string;
  headcount: number;
}>;

export type AutonomousSourcingMoveCompanyEvent = Readonly<{
  event: AutonomousSourcingMoveSignalKind;
  strength: AutonomousSourcingMoveStrength;
  occurredOn: string;
}>;

/** What the market tables know of the current employer, as the port answers it. */
export type AutonomousSourcingMoveCompanyInput = Readonly<{
  headcount: Readonly<{
    latest: AutonomousSourcingMoveHeadcountPoint;
    sixMonthsBefore: AutonomousSourcingMoveHeadcountPoint | null;
    twelveMonthsBefore: AutonomousSourcingMoveHeadcountPoint | null;
  }> | null;
  lastRound: Readonly<{ token: string | null; on: string }> | null;
  events: readonly AutonomousSourcingMoveCompanyEvent[];
  openness: Readonly<{ score: number; scoredOn: string }> | null;
}>;

/** What Talent Intelligence knows, when it is plugged in. No adapter fills it yet. */
export type AutonomousSourcingMoveTalentInput = Readonly<{
  readinessScore: number | null;
  readinessFactors: readonly Readonly<{ code: string; weight: number }>[];
  typicalTitleTenureMonths: number | null;
}>;

export type AutonomousSourcingMoveFactsInput = Readonly<{
  /** The day the signals were read, as a UTC date. */
  asOf: string;
  employerTenureMonths: number | null;
  roleTenureMonths: number | null;
  /** Past employer stints, most recent first. */
  pastJobMonths: readonly number[];
  company: AutonomousSourcingMoveCompanyInput | null;
  talent: AutonomousSourcingMoveTalentInput | null;
}>;

const millisecondsPerDay = 86_400_000;
/** The newest headcount point a change is read from. */
const headcountMaximumAgeDays = 90;
/** The market rule's freshness: a score counts for the day it was written and two days after. */
const opennessMaximumAgeDays = 2;

function dayNumber(date: string): number | null {
  if (!isIsoDate(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(time) ? null : Math.floor(time / millisecondsPerDay);
}

/** Whole calendar months from one day to a later one, or null when the later day is earlier. */
function wholeMonthsBetween(from: string, to: string): number | null {
  const start = dayNumber(from);
  const end = dayNumber(to);
  if (start === null || end === null || end < start) return null;
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth, toDay] = to.split("-").map(Number);
  if (
    fromYear === undefined ||
    fromMonth === undefined ||
    fromDay === undefined ||
    toYear === undefined ||
    toMonth === undefined ||
    toDay === undefined
  ) {
    return null;
  }
  const months = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  return Math.max(0, toDay < fromDay ? months - 1 : months);
}

function clampMonths(months: number | null): number | null {
  if (months === null || !Number.isInteger(months) || months < 0) return null;
  return Math.min(months, autonomousSourcingMoveMonthsMaximum);
}

/**
 * The closed list of facts for one person. Ids are fixed by kind, a fact with no input is left out
 * and never guessed, and the company's facts are kept only when they are current: a headcount
 * change needs a latest point at most ninety days old, and events and the openness score need a
 * score scored in the last two days, the market rules' own freshness.
 */
export function buildAutonomousSourcingMoveFacts(
  input: AutonomousSourcingMoveFactsInput,
): readonly AutonomousSourcingMoveFact[] {
  const facts: AutonomousSourcingMoveFact[] = [];
  const employer = clampMonths(input.employerTenureMonths);
  const role = clampMonths(input.roleTenureMonths);
  const today = dayNumber(input.asOf);
  if (employer !== null) {
    facts.push({ id: "t1", kind: "employer_tenure_months", months: employer });
  }
  if (role !== null) {
    facts.push({ id: "t2", kind: "role_tenure_months", months: role });
  }
  input.pastJobMonths
    .slice(0, autonomousSourcingMovePastJobsMaximum)
    .forEach((entry, index) => {
      const months = clampMonths(entry);
      if (months === null) return;
      const order = (index + 1) as 1 | 2 | 3;
      facts.push({
        id: `p${String(order)}` as "p1" | "p2" | "p3",
        kind: "past_job_months",
        months,
        order,
      });
    });
  const stage = estimateAutonomousSourcingVesting(employer);
  if (stage !== null) {
    facts.push({ estimate: true, id: "v1", kind: "vesting_estimate", stage });
  }

  const company = input.company;
  if (company !== null && today !== null) {
    const headcount = company.headcount;
    const latestDay =
      headcount === null ? null : dayNumber(headcount.latest.observedOn);
    if (
      headcount !== null &&
      latestDay !== null &&
      latestDay <= today &&
      today - latestDay <= headcountMaximumAgeDays
    ) {
      const windows = [
        { id: "h1", months: 12, point: headcount.twelveMonthsBefore },
        { id: "h2", months: 6, point: headcount.sixMonthsBefore },
      ] as const;
      for (const window of windows) {
        if (window.point === null) continue;
        const change = autonomousSourcingHeadcountChangeBasisPoints(
          headcount.latest.headcount,
          window.point.headcount,
        );
        if (change === null) continue;
        facts.push({
          changeBasisPoints: Math.max(-10_000, Math.min(100_000, change)),
          id: window.id,
          kind: "headcount_change",
          observedOn: headcount.latest.observedOn,
          windowMonths: window.months,
        });
      }
    }
    if (company.lastRound !== null) {
      const months = clampMonths(
        wholeMonthsBetween(company.lastRound.on, input.asOf),
      );
      if (months !== null) {
        facts.push({
          id: "f1",
          kind: "months_since_funding",
          months,
          observedOn: company.lastRound.on,
          round: company.lastRound.token,
        });
      }
    }
    const scoredDay =
      company.openness === null ? null : dayNumber(company.openness.scoredOn);
    const fresh =
      scoredDay !== null &&
      scoredDay <= today &&
      today - scoredDay <= opennessMaximumAgeDays;
    if (fresh) {
      [...company.events]
        .sort((a, b) =>
          a.occurredOn === b.occurredOn
            ? 0
            : a.occurredOn < b.occurredOn
              ? 1
              : -1,
        )
        .slice(0, autonomousSourcingMoveEventsMaximum)
        .forEach((event, index) => {
          facts.push({
            event: event.event,
            id: `e${String(index + 1)}` as "e1" | "e2" | "e3" | "e4" | "e5",
            kind: "company_event",
            occurredOn: event.occurredOn,
            strength: event.strength,
          });
        });
      if (company.openness !== null) {
        facts.push({
          id: "o1",
          kind: "openness_score",
          score: company.openness.score,
          scoredOn: company.openness.scoredOn,
        });
      }
    }
  }

  const talent = input.talent;
  if (talent !== null) {
    if (talent.readinessScore !== null) {
      facts.push({
        id: "r1",
        kind: "readiness_score",
        score: talent.readinessScore,
      });
    }
    talent.readinessFactors
      .slice(0, autonomousSourcingMoveReadinessFactorsMaximum)
      .forEach((factor, index) => {
        facts.push({
          code: factor.code,
          id: `r${String(index + 2)}` as "r2" | "r3" | "r4" | "r5" | "r6",
          kind: "readiness_factor",
          weight: factor.weight,
        });
      });
    const typical = clampMonths(talent.typicalTitleTenureMonths);
    if (typical !== null) {
      facts.push({
        id: "u1",
        kind: "typical_title_tenure_months",
        months: typical,
      });
    }
  }
  return Object.freeze(facts.map((fact) => Object.freeze(fact)));
}

// ---------------------------------------------------------------------------
// What the model cites
// ---------------------------------------------------------------------------

export type AutonomousSourcingMoveFactor = Readonly<{
  factId: string;
  direction: AutonomousSourcingMoveDirection;
  note: string;
}>;

/**
 * Keeps, in the model's order, the factors that cite a supplied fact no earlier factor cited, at most
 * five. A factor that cites nothing the model was given is dropped, and so is one that repeats a
 * citation.
 */
export function checkAutonomousSourcingMoveFactors<
  T extends Readonly<{ factId: string }>,
>(
  factors: readonly T[],
  facts: readonly Readonly<{ id: string }>[],
): Readonly<{ kept: readonly T[]; droppedCount: number }> {
  const supplied = new Set(facts.map((fact) => fact.id));
  const cited = new Set<string>();
  const kept: T[] = [];
  for (const factor of factors) {
    if (
      kept.length >= autonomousSourcingMoveFactorsMaximum ||
      !supplied.has(factor.factId) ||
      cited.has(factor.factId)
    ) {
      continue;
    }
    cited.add(factor.factId);
    kept.push(factor);
  }
  return Object.freeze({
    droppedCount: factors.length - kept.length,
    kept: Object.freeze(kept),
  });
}

/** The rule the stored factors share with the database check: one to five, each citing a distinct fact. */
export function areAutonomousSourcingMoveFactorsValid(
  value: unknown,
  facts: readonly Readonly<{ id: string }>[],
): value is readonly AutonomousSourcingMoveFactor[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > autonomousSourcingMoveFactorsMaximum
  ) {
    return false;
  }
  const supplied = new Set(facts.map((fact) => fact.id));
  const cited = new Set<string>();
  for (const factor of value as unknown[]) {
    if (
      !isRecord(factor) ||
      !hasExactKeys(factor, ["direction", "factId", "note"]) ||
      typeof factor.factId !== "string" ||
      !supplied.has(factor.factId) ||
      cited.has(factor.factId) ||
      !(autonomousSourcingMoveDirections as readonly unknown[]).includes(
        factor.direction,
      ) ||
      typeof factor.note !== "string" ||
      [...factor.note].length < 1 ||
      [...factor.note].length > 160 ||
      /[\r\n]/u.test(factor.note)
    ) {
      return false;
    }
    cited.add(factor.factId);
  }
  return true;
}
