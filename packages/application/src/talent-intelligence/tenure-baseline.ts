/**
 * Tenure baselines: the worker's loop that turns the completed employer stays Provena holds into how long
 * people usually stay, and the one read that answers "what is the usual stay for this company and team?".
 * The database names which groups are due and counts their stays into a histogram (the claim is a predicate,
 * not a queue), the domain computes each median and whether the sample is large enough, and the database
 * writes the result. A run that stops and is retried simply claims what is still due.
 *
 * What passes through here is group keys, company ids, band names, team keys, months and counts. No person is
 * named by any door, and a step's result carries keys and counts and nothing else.
 */

import {
  buildTenureBaseline,
  careerFactsFiguresAsOf,
  resolveTenureBaseline,
  talentFunctionKeys,
  tenureBaselineClaimLimitMaximum,
  tenureBaselineCutoffMonth,
  tenureBaselineLoadPairMaximum,
  tenureBaselineRuleVersion,
  type CompanySizeBand,
  type ResolvedTenureBaseline,
  type StoredTenureBaseline,
  type TalentFunctionKey,
  type TenureBaselineClaimReason,
  type TenureBaselineFunctionKey,
  type TenureBaselineLevel,
  type TenureBaselineRunSettings,
  type TenureBaselineSettings,
  type TenureBaselineStatus,
  type TenureBaselineWriteSkipReason,
  type TenureHistogram,
} from "@provena/domain";

type ClaimedTenureBaselineGroupBase = Readonly<{
  functionKey: TenureBaselineFunctionKey;
  key: string;
  level: TenureBaselineLevel;
  marketCompanyId: string | null;
  sizeBand: CompanySizeBand | null;
}>;

/** A group that is due. An `empty` group has no spans left, so it has no histogram and its row is to be deleted. */
export type ClaimedTenureBaselineGroup = ClaimedTenureBaselineGroupBase &
  (
    | Readonly<{
        fingerprint: null;
        histogram: null;
        reason: Extract<TenureBaselineClaimReason, "empty">;
      }>
    | Readonly<{
        fingerprint: string;
        histogram: TenureHistogram;
        reason: Exclude<TenureBaselineClaimReason, "empty">;
      }>
  );

export type ClaimTenureBaselineGroupsPortResult =
  | Readonly<{
      cutoffMonth: string;
      groups: readonly ClaimedTenureBaselineGroup[];
      outcome: "claimed";
      policyVersion: number;
      settings: TenureBaselineRunSettings;
    }>
  | Readonly<{
      cutoffMonth: string;
      groups: readonly [];
      outcome: "empty";
      policyVersion: number;
      settings: TenureBaselineRunSettings;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

/** What the write door takes for one group, key for key. A delete carries null for the four values. */
export type WriteTenureBaselineElement = Readonly<{
  action: "delete" | "upsert";
  fingerprint: string | null;
  functionKey: TenureBaselineFunctionKey;
  key: string;
  level: TenureBaselineLevel;
  marketCompanyId: string | null;
  medianMonths: number | null;
  sizeBand: CompanySizeBand | null;
  status: TenureBaselineStatus | null;
  stintCount: number | null;
}>;

export type WriteTenureBaselinesCommand = Readonly<{
  baselines: readonly WriteTenureBaselineElement[];
  policyVersion: number;
  ruleVersion: number;
}>;

export type WriteTenureBaselinesPortResult =
  | Readonly<{
      deleted: number;
      outcome: "written";
      skipped: readonly Readonly<{
        key: string;
        reason: TenureBaselineWriteSkipReason;
      }>[];
      written: number;
    }>
  | Readonly<{ outcome: "policy_changed" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type TenureBaselinePair = Readonly<{
  functionKey: TalentFunctionKey;
  marketCompanyId: string;
}>;

/** What is stored for one requested pair. `company` and `sizeBandBaseline` are null when there is no row. */
export type StoredTenureBaselineAnswer = Readonly<{
  company: StoredTenureBaseline | null;
  functionKey: TalentFunctionKey;
  marketCompanyId: string;
  sizeBand: CompanySizeBand | null;
  sizeBandBaseline: StoredTenureBaseline | null;
  tracked: boolean;
}>;

export type LoadTenureBaselinesPortResult =
  | Readonly<{
      baselines: readonly StoredTenureBaselineAnswer[];
      outcome: "loaded";
      policyVersion: number;
      settings: TenureBaselineSettings;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

/** What the worker runtime calls. */
export interface TenureBaselineWorkerPort {
  claimTenureBaselineGroups: (
    command: Readonly<{
      excludedKeys: readonly string[];
      figuresAsOf: string;
      limit: number;
      ruleVersion: number;
    }>,
  ) => Promise<ClaimTenureBaselineGroupsPortResult>;
  writeTenureBaselines: (
    command: WriteTenureBaselinesCommand,
  ) => Promise<WriteTenureBaselinesPortResult>;
  loadTenureBaselines: (
    command: Readonly<{ pairs: readonly TenureBaselinePair[] }>,
  ) => Promise<LoadTenureBaselinesPortResult>;
}

export const tenureBaselineBatchSize = tenureBaselineClaimLimitMaximum;

export type TenureBaselineBatchDependencies = Readonly<{
  doors: Pick<
    TenureBaselineWorkerPort,
    "claimTenureBaselineGroups" | "writeTenureBaselines"
  >;
  now: () => Date;
}>;

export type TenureBaselineBatchCounts = Readonly<{
  claimed: number;
  deleted: number;
  insufficient: number;
  invalidRequest: number;
  policyChanged: number;
  skippedCompanyMissing: number;
  skippedOlderRule: number;
  usable: number;
  written: number;
}>;

export type TenureBaselineBatchResult = Readonly<{
  counts: TenureBaselineBatchCounts;
  /** The keys this run could not settle, to be left out of its next claim so that it always ends. */
  excludedKeys: readonly string[];
  /** `done` when nothing is due, `continue` when another claim may find more. */
  outcome: "continue" | "done";
}>;

const noCounts: TenureBaselineBatchCounts = Object.freeze({
  claimed: 0,
  deleted: 0,
  insufficient: 0,
  invalidRequest: 0,
  policyChanged: 0,
  skippedCompanyMissing: 0,
  skippedOlderRule: 0,
  usable: 0,
  written: 0,
});

function elementOf(
  group: ClaimedTenureBaselineGroup,
  settings: TenureBaselineRunSettings,
): WriteTenureBaselineElement {
  const base = {
    functionKey: group.functionKey,
    key: group.key,
    level: group.level,
    marketCompanyId: group.marketCompanyId,
    sizeBand: group.sizeBand,
  };
  if (group.reason === "empty") {
    return Object.freeze({
      ...base,
      action: "delete",
      fingerprint: null,
      medianMonths: null,
      status: null,
      stintCount: null,
    });
  }
  const built = buildTenureBaseline(group.level, group.histogram, settings);
  return Object.freeze({
    ...base,
    action: "upsert",
    fingerprint: group.fingerprint,
    medianMonths: built.medianMonths,
    status: built.status,
    stintCount: built.stintCount,
  });
}

/**
 * One round: claims up to `tenureBaselineBatchSize` groups that are due, computes each baseline and writes
 * them in one call. A claim the database refuses is a defect, not a state, and throws. A cut-off month that
 * differs from the domain's means SQL and TypeScript disagree on the age rule, which also throws, so no
 * baseline is ever written from spans the two read differently. A write that finds the policy changed since
 * the claim writes nothing and the next round claims again under the new version. A write the database
 * refuses, or an element it skips, is left out of the run's later claims.
 */
export async function runTenureBaselineBatch(
  dependencies: TenureBaselineBatchDependencies,
  options: Readonly<{ excludedKeys: readonly string[] }>,
): Promise<TenureBaselineBatchResult> {
  const figuresAsOf = careerFactsFiguresAsOf(dependencies.now());
  const claim = await dependencies.doors.claimTenureBaselineGroups({
    excludedKeys: options.excludedKeys,
    figuresAsOf,
    limit: tenureBaselineBatchSize,
    ruleVersion: tenureBaselineRuleVersion,
  });
  if (claim.outcome === "invalid_request") {
    throw new Error("The tenure baseline claim was refused.");
  }
  if (
    claim.cutoffMonth !==
    tenureBaselineCutoffMonth(figuresAsOf, claim.settings.maxAgeYears)
  ) {
    throw new Error("The tenure baseline cut-off month disagrees with SQL.");
  }
  if (claim.outcome === "empty") {
    return Object.freeze({
      counts: noCounts,
      excludedKeys: options.excludedKeys,
      outcome: "done",
    });
  }

  const baselines = claim.groups.map((group) =>
    elementOf(group, claim.settings),
  );
  const usable = baselines.filter(
    (element) => element.status === "usable",
  ).length;
  const insufficient = baselines.filter(
    (element) => element.status === "insufficient",
  ).length;
  const claimedCounts = {
    ...noCounts,
    claimed: baselines.length,
    insufficient,
    usable,
  };

  const write = await dependencies.doors.writeTenureBaselines({
    baselines,
    policyVersion: claim.policyVersion,
    ruleVersion: tenureBaselineRuleVersion,
  });
  if (write.outcome === "policy_changed") {
    return Object.freeze({
      counts: Object.freeze({ ...claimedCounts, policyChanged: 1 }),
      excludedKeys: options.excludedKeys,
      outcome: "continue",
    });
  }
  if (write.outcome === "invalid_request") {
    return Object.freeze({
      counts: Object.freeze({
        ...claimedCounts,
        invalidRequest: baselines.length,
      }),
      excludedKeys: Object.freeze([
        ...options.excludedKeys,
        ...baselines.map((element) => element.key),
      ]),
      outcome: "continue",
    });
  }
  return Object.freeze({
    counts: Object.freeze({
      ...claimedCounts,
      deleted: write.deleted,
      skippedCompanyMissing: write.skipped.filter(
        (item) => item.reason === "company_missing",
      ).length,
      skippedOlderRule: write.skipped.filter(
        (item) => item.reason === "older_rule",
      ).length,
      written: write.written,
    }),
    excludedKeys: Object.freeze([
      ...options.excludedKeys,
      ...write.skipped.map((item) => item.key),
    ]),
    outcome: "continue",
  });
}

export type LoadTenureBaselinesResult =
  | Readonly<{
      /** One answer for each pair asked, in the order asked. */
      answers: readonly ResolvedTenureBaseline[];
      outcome: "loaded";
      policyVersion: number;
      settings: TenureBaselineSettings;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const knownFunctionKeys: ReadonlySet<string> = new Set(talentFunctionKeys);

const invalid = Object.freeze({
  outcome: "invalid_request",
}) satisfies LoadTenureBaselinesResult;

/**
 * How long people usually stay at each (company, team) pair: the company's own baseline when it is usable
 * and still reaches the current company minimum, else the size band's, else none with the counts it saw.
 * Every answer says which level answered and carries the number of stays behind its median. A company that
 * is not tracked, a team called other and a pair with no row all answer none. A batch with no pair, more than
 * 1000, a bad id or an unknown team is refused before anything is read.
 *
 * This is the one read of tenure baselines. A vendor's tenure figures would sit behind
 * `TenureBaselineWorkerPort.loadTenureBaselines`, and no caller would change.
 */
export async function loadTenureBaselines(
  dependencies: Readonly<{
    port: Pick<TenureBaselineWorkerPort, "loadTenureBaselines">;
  }>,
  pairs: readonly TenureBaselinePair[],
): Promise<LoadTenureBaselinesResult> {
  if (pairs.length === 0 || pairs.length > tenureBaselineLoadPairMaximum) {
    return invalid;
  }
  const asked: TenureBaselinePair[] = [];
  for (const pair of pairs) {
    if (
      !uuidPattern.test(pair.marketCompanyId) ||
      !knownFunctionKeys.has(pair.functionKey)
    ) {
      return invalid;
    }
    asked.push(
      Object.freeze({
        functionKey: pair.functionKey,
        marketCompanyId: pair.marketCompanyId.toLowerCase(),
      }),
    );
  }
  const keyOf = (pair: TenureBaselinePair) =>
    `${pair.marketCompanyId}:${pair.functionKey}`;
  const distinct = new Map<string, TenureBaselinePair>();
  for (const pair of asked) {
    if (!distinct.has(keyOf(pair))) distinct.set(keyOf(pair), pair);
  }

  const loaded = await dependencies.port.loadTenureBaselines({
    pairs: Object.freeze([...distinct.values()]),
  });
  if (loaded.outcome === "invalid_request") {
    throw new Error("The tenure baseline read was refused.");
  }
  const byKey = new Map<string, StoredTenureBaselineAnswer>();
  for (const answer of loaded.baselines) {
    const key = keyOf(answer);
    if (!distinct.has(key) || byKey.has(key)) {
      throw new Error("The tenure baseline read answered a pair not asked.");
    }
    byKey.set(key, answer);
  }
  if (byKey.size !== distinct.size) {
    throw new Error("The tenure baseline read left a pair unanswered.");
  }
  return Object.freeze({
    answers: Object.freeze(
      asked.map((pair) => {
        const stored = byKey.get(keyOf(pair))!;
        return resolveTenureBaseline(
          {
            company: stored.company,
            functionKey: pair.functionKey,
            marketCompanyId: pair.marketCompanyId,
            sizeBand: stored.sizeBand,
            sizeBandBaseline: stored.sizeBandBaseline,
          },
          loaded.settings,
        );
      }),
    ),
    outcome: "loaded",
    policyVersion: loaded.policyVersion,
    settings: loaded.settings,
  });
}
