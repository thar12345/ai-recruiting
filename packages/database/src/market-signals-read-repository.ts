import type {
  AutonomousSourcingActor,
  LoadAutonomousSourcingTargetMarketSignalsPortResult,
  LoadMarketCompanySignalsPortResult,
  LoadMarketSignalsOverviewPortResult,
  MarketCompanyListing,
  MarketCompanyListingOrigin,
  MarketCompanySignals,
  MarketLiveSignals,
  MarketScoreView,
  MarketSignalChangeView,
  MarketSignalDay,
  MarketSignalScreensPort,
  MarketSignalsOverview,
  MarketSignalsOverviewCompany,
  MarketSignalView,
  SetMarketCompanyListedOnCommand,
  SetMarketCompanyListedOnResult,
  TargetMarketSignals,
  TargetMarketView,
} from "@provena/application";
import {
  marketSignalChangeKinds,
  marketSignalDataRuleKinds,
  marketSignalFunctionKeys,
  marketSignalFunctionKinds,
  marketSignalFunctionRequiredKinds,
  marketSignalGainReasons,
  marketSignalKinds,
  marketSignalLossReasons,
  marketSignalOrigins,
  marketSignalStrengths,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type MarketSignalsReadQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read, and the pairings the doors
 * promise are checked here: a news signal has a page and a publisher and a data rule has neither,
 * a score is a number only while it is current, a list was cut exactly when the true count is more
 * than it shows. Identifiers are normalized before any query, and nothing here logs or echoes a
 * row. This package does not import `@provena/contracts`, so the shape is checked here.
 */

function fail(): never {
  throw new Error("Invalid market signals database result.");
}

/** The overview lists at most this many companies, each with at most this many signals. */
const maximumOverviewCompanies = 200;
const maximumListedSignals = 50;
const maximumDetailSignals = 100;
/** The changes of a day, and of the 90 days of one company's history. */
const maximumChanges = 100;
/** The companion read answers at most this many targets. */
const maximumTargets = 200;
/** A score is the sum of at most the ten kinds' weights, so far under this. */
const maximumOpennessScore = 10_000;
const maximumCount = 1_000_000_000;
const maximumSourceUrlLength = 2_048;
const maximumPublisherLength = 253;
const maximumNameLength = 1_000;
const maximumDomainLength = 253;
const maximumSetterNameLength = 1_000;
const lockVersionLimit = BigInt("9223372036854775807");

const scoreStates = ["current", "stale", "unscored"] as const;
const trackingStatuses = ["tracked", "dormant"] as const;
const listingOrigins = [
  "news",
  "member",
] as const satisfies readonly MarketCompanyListingOrigin[];
const strengthRank = new Map(
  marketSignalStrengths.map((strength, index) => [strength, index]),
);

/** A length as the database counts it, in code points and not in UTF-16 units. */
function codePointCount(value: string): number {
  return [...value].length;
}

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

function isCalendarDay(value: string): boolean {
  const match = dayPattern.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function readDay(value: unknown): MarketSignalDay {
  if (typeof value !== "string" || !isCalendarDay(value)) fail();
  return value;
}

function readNullableDay(value: unknown): MarketSignalDay | null {
  return value === null ? null : readDay(value);
}

function readHttpsUrl(value: unknown): string {
  const url = readNonEmptyString(value);
  if (
    !url.startsWith("https://") ||
    codePointCount(url) > maximumSourceUrlLength
  ) {
    fail();
  }
  return url;
}

const scoreKeys = ["state", "opennessScore", "scoredOn"] as const;

function readScore(value: unknown): MarketScoreView {
  const record = readRecord(value, scoreKeys);
  const state = readMember(record.state, scoreStates);
  const scoredOn = readNullableDay(record.scoredOn);
  const opennessScore =
    record.opennessScore === null
      ? null
      : readInteger(record.opennessScore, 0, maximumOpennessScore);
  // A number only while the score counts; a stale score keeps its day; an unscored company has neither.
  if (
    (state === "current" && (opennessScore === null || scoredOn === null)) ||
    (state === "stale" && (opennessScore !== null || scoredOn === null)) ||
    (state === "unscored" && (opennessScore !== null || scoredOn !== null))
  ) {
    fail();
  }
  return Object.freeze({ opennessScore, scoredOn, state });
}

const signalKeys = [
  "signalId",
  "kind",
  "functionKey",
  "strength",
  "origin",
  "occurredOn",
  "sourceUrl",
  "publisher",
] as const;

function readSignal(value: unknown): MarketSignalView {
  const record = readRecord(value, signalKeys);
  const kind = readMember(record.kind, marketSignalKinds);
  const origin = readMember(record.origin, marketSignalOrigins);
  const isDataKind = (marketSignalDataRuleKinds as readonly string[]).includes(
    kind,
  );
  // The database ties the origin to the kind; a news signal has its page and publisher, a rule neither.
  if (isDataKind !== (origin === "data_rule")) fail();
  // A function belongs to the kinds that may carry one, and a kind that always names a team has one.
  const functionKey = readNullableMember(
    record.functionKey,
    marketSignalFunctionKeys,
  );
  if (
    (functionKey !== null &&
      !(marketSignalFunctionKinds as readonly string[]).includes(kind)) ||
    (functionKey === null &&
      (marketSignalFunctionRequiredKinds as readonly string[]).includes(kind))
  ) {
    fail();
  }
  let sourceUrl: string | null = null;
  let publisher: string | null = null;
  if (origin === "news_research") {
    sourceUrl = readHttpsUrl(record.sourceUrl);
    publisher = readNonEmptyString(record.publisher);
    if (codePointCount(publisher) > maximumPublisherLength) fail();
  } else if (record.sourceUrl !== null || record.publisher !== null) {
    fail();
  }
  return Object.freeze({
    functionKey,
    kind,
    occurredOn: readDay(record.occurredOn),
    origin,
    publisher,
    signalId: readUuid(record.signalId),
    sourceUrl,
    strength: readMember(record.strength, marketSignalStrengths),
  });
}

/**
 * The live signals of a company in the order the door promises: strongest first, then the
 * newest, then the id. `signalsTruncated` is exactly whether the true count is more than the
 * list shows.
 */
function readLiveSignals(
  liveSignalCount: unknown,
  signals: unknown,
  signalsTruncated: unknown,
  limit: number,
): MarketLiveSignals {
  const count = readInteger(liveSignalCount, 0, maximumCount);
  if (!Array.isArray(signals) || signals.length > limit) fail();
  const listed = signals.map(readSignal);
  const truncated = readBoolean(signalsTruncated);
  if (
    listed.length !== Math.min(count, limit) ||
    truncated !== count > listed.length ||
    new Set(listed.map((signal) => signal.signalId)).size !== listed.length
  ) {
    fail();
  }
  for (let index = 1; index < listed.length; index += 1) {
    const before = listed[index - 1]!;
    const after = listed[index]!;
    const beforeRank = strengthRank.get(before.strength)!;
    const afterRank = strengthRank.get(after.strength)!;
    if (
      afterRank > beforeRank ||
      (afterRank === beforeRank &&
        (after.occurredOn > before.occurredOn ||
          (after.occurredOn === before.occurredOn &&
            after.signalId < before.signalId)))
    ) {
      fail();
    }
  }
  return Object.freeze({
    liveSignalCount: count,
    signals: Object.freeze(listed),
    signalsTruncated: truncated,
  });
}

const changeKeys = [
  "changeId",
  "marketCompanyId",
  "companyName",
  "change",
  "reason",
  "changedOn",
  "signal",
] as const;

function readChange(value: unknown): MarketSignalChangeView {
  const record = readRecord(value, changeKeys);
  const change = readMember(record.change, marketSignalChangeKinds);
  // A signal gains its place for one set of reasons and loses it for another.
  const reason =
    change === "gained"
      ? readMember(record.reason, marketSignalGainReasons)
      : readMember(record.reason, marketSignalLossReasons);
  const companyName = readNonEmptyString(record.companyName);
  if (codePointCount(companyName) > maximumNameLength) fail();
  return Object.freeze({
    change,
    changeId: readUuid(record.changeId),
    changedOn: readDay(record.changedOn),
    companyName,
    marketCompanyId: readUuid(record.marketCompanyId),
    reason,
    signal: readSignal(record.signal),
  });
}

function readChanges(value: unknown): readonly MarketSignalChangeView[] {
  if (!Array.isArray(value) || value.length > maximumChanges) fail();
  const changes = value.map(readChange);
  if (
    new Set(changes.map((change) => change.changeId)).size !== changes.length
  ) {
    fail();
  }
  return Object.freeze(changes);
}

function readName(value: unknown): string {
  const name = readNonEmptyString(value);
  if (codePointCount(name) > maximumNameLength) fail();
  return name;
}

function readDomain(value: unknown): string | null {
  const domain = readNullableString(value);
  if (
    domain !== null &&
    (domain === "" || codePointCount(domain) > maximumDomainLength)
  ) {
    fail();
  }
  return domain;
}

const summaryKeys = [
  "asOf",
  "trackedCount",
  "dormantCount",
  "latestScoredOn",
  "companiesTruncated",
  "changesTruncated",
] as const;
const overviewCompanyKeys = [
  "marketCompanyId",
  "name",
  "domain",
  "score",
  "liveSignalCount",
  "signals",
  "signalsTruncated",
] as const;

function readOverviewCompany(value: unknown): MarketSignalsOverviewCompany {
  const record = readRecord(value, overviewCompanyKeys);
  return Object.freeze({
    domain: readDomain(record.domain),
    marketCompanyId: readUuid(record.marketCompanyId),
    name: readName(record.name),
    score: readScore(record.score),
    ...readLiveSignals(
      record.liveSignalCount,
      record.signals,
      record.signalsTruncated,
      maximumListedSignals,
    ),
  });
}

function readOverview(
  row: Readonly<Record<string, unknown>>,
): MarketSignalsOverview {
  const summary = readRecord(row.summaryJson, summaryKeys);
  const asOf = readDay(summary.asOf);
  const trackedCount = readInteger(summary.trackedCount, 0, maximumCount);
  const dormantCount = readInteger(summary.dormantCount, 0, maximumCount);
  const companiesTruncated = readBoolean(summary.companiesTruncated);
  const changesTruncated = readBoolean(summary.changesTruncated);
  if (
    !Array.isArray(row.companiesJson) ||
    row.companiesJson.length > maximumOverviewCompanies
  ) {
    fail();
  }
  const companies = row.companiesJson.map(readOverviewCompany);
  const changes = readChanges(row.changesJson);
  // The door lists every tracked company up to its cap, and says so exactly when it cut the list.
  if (
    companies.length !== Math.min(trackedCount, maximumOverviewCompanies) ||
    companiesTruncated !== trackedCount > maximumOverviewCompanies ||
    new Set(companies.map((company) => company.marketCompanyId)).size !==
      companies.length
  ) {
    fail();
  }
  // Current scores come first and never rise, whatever the names are.
  let seenOther = false;
  let previousScore = Number.POSITIVE_INFINITY;
  for (const company of companies) {
    if (company.score.state === "current") {
      if (seenOther || company.score.opennessScore! > previousScore) fail();
      previousScore = company.score.opennessScore!;
    } else {
      seenOther = true;
    }
  }
  // A list cut at its cap shows exactly its cap, and every change is of the day read.
  if (
    (changesTruncated && changes.length !== maximumChanges) ||
    changes.some((change) => change.changedOn !== asOf)
  ) {
    fail();
  }
  return Object.freeze({
    asOf,
    changes,
    changesTruncated,
    companies: Object.freeze(companies),
    companiesTruncated,
    dormantCount,
    latestScoredOn: readNullableDay(summary.latestScoredOn),
    trackedCount,
  });
}

const detailRowKeys = [
  "outcome",
  "companyJson",
  "signalsJson",
  "changesJson",
] as const;
const detailCompanyKeys = [
  "marketCompanyId",
  "name",
  "domain",
  "trackingStatus",
  "score",
  "liveSignalCount",
  "signalsTruncated",
  "listedOn",
  "listedOnSourceUrl",
  "listedOnOrigin",
  "listedOnSetByName",
  "listedOnSetAt",
  "listedOnRefreshPending",
  "lockVersion",
  "changesTruncated",
] as const;

/**
 * The listing day with what explains it: no origin means nothing is set; news means a day with
 * its page and no Member; a Member means when, no page, a day that may be null, and a display
 * name that is null when that Member has none. Only a Member's edit can wait for an evaluation.
 */
function readListing(
  record: Readonly<Record<string, unknown>>,
): MarketCompanyListing {
  const origin = readNullableMember(record.listedOnOrigin, listingOrigins);
  const listedOn = readNullableDay(record.listedOn);
  const sourceUrl =
    record.listedOnSourceUrl === null
      ? null
      : readHttpsUrl(record.listedOnSourceUrl);
  const setByName = readNullableString(record.listedOnSetByName);
  const refreshPending = readBoolean(record.listedOnRefreshPending);
  const setAt =
    record.listedOnSetAt === null
      ? null
      : new Date(readTimestampText(record.listedOnSetAt));
  if (
    setByName !== null &&
    (setByName === "" || codePointCount(setByName) > maximumSetterNameLength)
  ) {
    fail();
  }
  if (
    (refreshPending && (origin !== "member" || setAt === null)) ||
    (origin === null &&
      (listedOn !== null ||
        sourceUrl !== null ||
        setByName !== null ||
        setAt !== null)) ||
    (origin === "news" &&
      (listedOn === null ||
        sourceUrl === null ||
        setByName !== null ||
        setAt !== null)) ||
    (origin === "member" && (sourceUrl !== null || setAt === null))
  ) {
    fail();
  }
  return Object.freeze({
    listedOn,
    lockVersion: BigInt(readInteger(record.lockVersion, 0)),
    origin,
    refreshPending,
    setAt,
    setByName,
    sourceUrl,
  });
}

function readDetail(
  row: Readonly<Record<string, unknown>>,
): MarketCompanySignals {
  const record = readRecord(row.companyJson, detailCompanyKeys);
  const marketCompanyId = readUuid(record.marketCompanyId);
  const name = readName(record.name);
  const live = readLiveSignals(
    record.liveSignalCount,
    row.signalsJson,
    record.signalsTruncated,
    maximumDetailSignals,
  );
  const changes = readChanges(row.changesJson);
  const changesTruncated = readBoolean(record.changesTruncated);
  // The history is this company's own, and a list cut at its cap shows exactly its cap.
  if (
    (changesTruncated && changes.length !== maximumChanges) ||
    changes.some(
      (change) =>
        change.marketCompanyId !== marketCompanyId ||
        change.companyName !== name,
    )
  ) {
    fail();
  }
  return Object.freeze({
    ...live,
    changes,
    changesTruncated,
    domain: readDomain(record.domain),
    listing: readListing(record),
    marketCompanyId,
    name,
    score: readScore(record.score),
    trackingStatus: readMember(record.trackingStatus, trackingStatuses),
  });
}

const targetRowKeys = ["outcome", "companiesJson"] as const;
const targetKeys = ["targetCompanyId", "market"] as const;
const marketKeys = [
  "marketCompanyId",
  "trackingStatus",
  "score",
  "liveSignalCount",
  "signals",
  "signalsTruncated",
] as const;

/**
 * The market side of one company, with at most `signalLimit` live signals listed. The review queue
 * lists fewer than the Companies screen does, so its adapter passes its own limit.
 */
export function readTargetMarket(
  value: unknown,
  signalLimit: number = maximumListedSignals,
): TargetMarketView {
  const record = readRecord(value, marketKeys);
  return Object.freeze({
    marketCompanyId: readUuid(record.marketCompanyId),
    score: readScore(record.score),
    trackingStatus: readMember(record.trackingStatus, trackingStatuses),
    ...readLiveSignals(
      record.liveSignalCount,
      record.signals,
      record.signalsTruncated,
      signalLimit,
    ),
  });
}

/** Every id returned was asked for, once, and in the order it was asked in. */
function readTargets(
  value: unknown,
  asked: readonly string[],
): readonly TargetMarketSignals[] {
  if (!Array.isArray(value) || value.length > asked.length) fail();
  const targets = value.map((item): TargetMarketSignals => {
    const record = readRecord(item, targetKeys);
    return Object.freeze({
      market: record.market === null ? null : readTargetMarket(record.market),
      targetCompanyId: readUuid(record.targetCompanyId),
    });
  });
  let position = -1;
  for (const target of targets) {
    const found = asked.indexOf(target.targetCompanyId);
    if (found <= position) fail();
    position = found;
  }
  return Object.freeze(targets);
}

const setRowKeys = [
  "outcome",
  "listedOn",
  "listedOnOrigin",
  "lockVersion",
  "wasReplayed",
] as const;
const setOutcomes = [
  "set",
  "cleared",
  "unchanged",
  "conflict",
  "idempotency_conflict",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const;

type SetIdentifiers = Readonly<{
  memberId: string;
  authUserId: string;
  marketCompanyId: string;
  idempotencyKey: string;
  correlationId: string;
}>;

/** Every identifier and the day are checked before any query; a bad one never reaches the database. */
function readSetIdentifiers(
  command: SetMarketCompanyListedOnCommand,
): SetIdentifiers {
  const memberId = normalizeUuidInput(command.actorMemberId);
  const authUserId = normalizeUuidInput(command.actorAuthUserId);
  const marketCompanyId = normalizeUuidInput(command.marketCompanyId);
  const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
  const correlationId = normalizeUuidInput(command.correlationId);
  if (
    memberId === null ||
    authUserId === null ||
    marketCompanyId === null ||
    idempotencyKey === null ||
    correlationId === null ||
    typeof command.expectedLockVersion !== "bigint" ||
    command.expectedLockVersion < BigInt(0) ||
    command.expectedLockVersion > lockVersionLimit ||
    (command.listedOn !== null &&
      (typeof command.listedOn !== "string" ||
        !isCalendarDay(command.listedOn)))
  ) {
    throw new Error();
  }
  return {
    authUserId,
    correlationId,
    idempotencyKey,
    marketCompanyId,
    memberId,
  };
}

/**
 * Reads the listing door's row against the command that asked. A refusal decided before the
 * company was read carries nothing. A conflict carries what the company holds now, and a
 * company holds a day only with an origin. A decision is always the Member's, carries the day
 * that was asked for (the idempotency hash covers it) and a lock version that follows from the
 * one the command named, whether the call is new or a replay.
 */
function readSetRow(
  value: unknown,
  command: SetMarketCompanyListedOnCommand,
): SetMarketCompanyListedOnResult {
  const row = readSingleRow(value, setRowKeys);
  const outcome = readMember(row.outcome, setOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (
    outcome === "actor_forbidden" ||
    outcome === "invalid_request" ||
    outcome === "not_found"
  ) {
    if (
      row.listedOn !== null ||
      row.listedOnOrigin !== null ||
      row.lockVersion !== null ||
      wasReplayed
    ) {
      fail();
    }
    return Object.freeze({ outcome, wasReplayed: false as const });
  }
  const listedOn = readNullableDay(row.listedOn);
  const lockVersion = BigInt(readInteger(row.lockVersion, 0));
  if (outcome === "conflict" || outcome === "idempotency_conflict") {
    const listedOnOrigin = readNullableMember(
      row.listedOnOrigin,
      listingOrigins,
    );
    if (
      wasReplayed ||
      (listedOnOrigin === null && listedOn !== null) ||
      (listedOnOrigin === "news" && listedOn === null) ||
      (outcome === "conflict" && lockVersion === command.expectedLockVersion)
    ) {
      fail();
    }
    return Object.freeze({
      listedOn,
      listedOnOrigin,
      lockVersion,
      outcome,
      wasReplayed: false as const,
    });
  }
  if (
    row.listedOnOrigin !== "member" ||
    listedOn !== command.listedOn ||
    (outcome === "set" && listedOn === null) ||
    (outcome === "cleared" && listedOn !== null) ||
    lockVersion !==
      (outcome === "unchanged"
        ? command.expectedLockVersion
        : command.expectedLockVersion + BigInt(1))
  ) {
    fail();
  }
  return Object.freeze({
    listedOn,
    listedOnOrigin: "member" as const,
    lockVersion,
    outcome,
    wasReplayed,
  });
}

/**
 * The web doors of the Market signals screens: the overview, one company, the market side of a
 * Role's targets, and the listing day of a company.
 */
export function createMarketSignalsReadRepository(
  execute: MarketSignalsReadQueryExecutor,
  createError: TriageErrorFactory,
): MarketSignalScreensPort {
  return Object.freeze({
    async loadMarketSignalsOverview(
      actor: AutonomousSourcingActor,
    ): Promise<LoadMarketSignalsOverviewPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.summary_json as "summaryJson",
            loaded.companies_json as "companiesJson",
            loaded.changes_json as "changesJson"
          from private.load_market_signals_overview(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, [
          "outcome",
          "summaryJson",
          "companiesJson",
          "changesJson",
        ]);
        if (row.outcome === "actor_forbidden") {
          if (
            row.summaryJson !== null ||
            row.companiesJson !== null ||
            row.changesJson !== null
          ) {
            fail();
          }
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome !== "loaded") fail();
        return Object.freeze({
          outcome: "loaded" as const,
          overview: readOverview(row),
        });
      } catch {
        throw createError();
      }
    },
    async loadMarketCompanySignals(
      actor: AutonomousSourcingActor,
      marketCompanyId: string,
    ): Promise<LoadMarketCompanySignalsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const company = normalizeUuidInput(marketCompanyId);
        if (memberId === null || authUserId === null || company === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.company_json as "companyJson",
            loaded.signals_json as "signalsJson", loaded.changes_json as "changesJson"
          from private.load_market_company_signals(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${company}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, detailRowKeys);
        if (row.outcome === "actor_forbidden" || row.outcome === "not_found") {
          if (
            row.companyJson !== null ||
            row.signalsJson !== null ||
            row.changesJson !== null
          ) {
            fail();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") fail();
        const detail = readDetail(row);
        // The company read is the company asked for.
        if (detail.marketCompanyId !== company) fail();
        return Object.freeze({ company: detail, outcome: "loaded" as const });
      } catch {
        throw createError();
      }
    },
    async loadAutonomousSourcingTargetMarketSignals(
      actor: AutonomousSourcingActor,
      roleId: string,
      targetCompanyIds: readonly string[],
    ): Promise<LoadAutonomousSourcingTargetMarketSignalsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (
          memberId === null ||
          authUserId === null ||
          role === null ||
          !Array.isArray(targetCompanyIds) ||
          targetCompanyIds.length > maximumTargets
        ) {
          throw new Error();
        }
        const asked = targetCompanyIds.map(normalizeUuidInput);
        if (
          asked.some((id) => id === null) ||
          new Set(asked).size !== asked.length
        ) {
          throw new Error();
        }
        const ids = asked as readonly string[];
        // Nothing to ask: the door refuses an empty list, and the answer is known.
        if (ids.length === 0) {
          return Object.freeze({
            companies: Object.freeze([]),
            outcome: "loaded" as const,
          });
        }
        const rows = await execute`
          select loaded.outcome, loaded.companies_json as "companiesJson"
          from private.load_autonomous_sourcing_target_market_signals(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${ids}::pg_catalog.uuid[]) as loaded
        `;
        const row = readSingleRow(rows, targetRowKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (row.companiesJson !== null) fail();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") fail();
        return Object.freeze({
          companies: readTargets(row.companiesJson, ids),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },
    async setMarketCompanyListedOn(
      command: SetMarketCompanyListedOnCommand,
    ): Promise<SetMarketCompanyListedOnResult> {
      try {
        const ids = readSetIdentifiers(command);
        const rows = await execute`
          select changed.outcome, changed.listed_on::pg_catalog.text as "listedOn",
            changed.listed_on_origin as "listedOnOrigin",
            changed.lock_version as "lockVersion",
            changed.was_replayed as "wasReplayed"
          from private.set_market_company_listed_on(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${ids.marketCompanyId}::pg_catalog.uuid, ${command.listedOn}::pg_catalog.date,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${ids.idempotencyKey}::pg_catalog.uuid,
            ${ids.correlationId}::pg_catalog.uuid) as changed
        `;
        return readSetRow(rows, command);
      } catch {
        throw createError();
      }
    },
  });
}
