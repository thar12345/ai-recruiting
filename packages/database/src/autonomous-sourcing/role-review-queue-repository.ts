import {
  decodeCandidateReviewProfile,
  type AutonomousSourcingActor,
  type AutonomousSourcingReviewSeniority,
  type AutonomousSourcingRoleReviewDecision,
  type AutonomousSourcingRoleReviewQueueAntiPattern,
  type AutonomousSourcingRoleReviewQueueCard,
  type AutonomousSourcingRoleReviewQueueFoundBy,
  type AutonomousSourcingRoleReviewQueueMustHave,
  type AutonomousSourcingRoleReviewQueueNiceToHave,
  type AutonomousSourcingRoleReviewQueuePort,
  type AutonomousSourcingRoleReviewQueueProfile,
  type AutonomousSourcingRoleReviewQueueRequest,
  type AutonomousSourcingRoleReviewQueueSummary,
  type AutonomousSourcingRoleReviewQueueWillingness,
  type LoadAutonomousSourcingRoleReviewQueuePortResult,
} from "@provena/application";
import {
  autonomousSourcingReviewQueueDecidedLimit,
  autonomousSourcingReviewQueueFoundByKinds,
  autonomousSourcingReviewQueueGroups,
  autonomousSourcingReviewQueueOutcomes,
  autonomousSourcingReviewQueuePageOffsetMaximum,
  autonomousSourcingReviewQueuePageSizeMaximum,
  autonomousSourcingReviewQueueReadingBases,
  autonomousSourcingReviewQueueSearchScopes,
  autonomousSourcingReviewQueueSignalsPerCard,
  autonomousSourcingReviewQueueSorts,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingSeniorityFits,
  autonomousSourcingTargetSourceGroups,
  isAutonomousSourcingReviewQueueInGroupOrder,
  roleBrainSeniorityLevels,
  type AutonomousSourcingReviewQueueGroup,
  type AutonomousSourcingReviewQueueOutcome,
  type AutonomousSourcingReviewReasonCode,
} from "@provena/domain";

import { readSeniorityBand } from "../autonomous-sourcing-judgement-repository.ts";
import { readTargetMarket } from "../market-signals-read-repository.ts";
import {
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";
import { readRead } from "./move-read-repository.ts";

export type AutonomousSourcingRoleReviewQueueQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * The door answers a closed list of outcomes in one row of exact keys, and a page whose JSON this
 * build was not written for is refused, never half-read: a missing or extra key at any depth, a word
 * outside a closed list, counts that do not add up, positions that are not the page's, or cards that
 * are not in group order. The door carries a person's profile and the willingness score, so nothing
 * here logs or echoes a row, and an error is content-free.
 */

const maximumCount = 1_000_000;
const maximumTextLength = 1_000;
const maximumQuoteLength = 300;
const maximumQuotes = 3;
const maximumReadings = 200;
const maximumUrlLength = 2_048;
const maximumNoteLength = 2_000;
const maximumPicks = 6;
const maximumFitRank = 20;

const verdicts = ["strong", "maybe", "no"] as const;
const readings = ["met", "not_met", "cant_tell"] as const;
const confidences = ["high", "medium", "low"] as const;
const nonLoadedOutcomes = autonomousSourcingReviewQueueOutcomes.filter(
  (outcome) => outcome !== "loaded",
) as readonly Exclude<AutonomousSourcingReviewQueueOutcome, "loaded">[];

const rowKeys = ["outcome", "summaryJson", "cardsJson", "decidedJson"] as const;
const summaryKeys = [
  "totalCount",
  "strongCount",
  "maybeCount",
  "secondLookCount",
  "suppressedCount",
  "inPipelineCount",
  "droppedSince",
  "readAt",
  "appliedSort",
  "willingnessEnabled",
  "pageSize",
  "pageOffset",
] as const;
const droppedKeys = ["since", "suppressedCount", "inPipelineCount"] as const;
const cardKeys = [
  "resultId",
  "judgementId",
  "willingnessReadId",
  "position",
  "group",
  "verdict",
  "rejectSample",
  "reason",
  "confidence",
  "cycleNumber",
  "judgedAt",
  "shownAt",
  "earlierBrief",
  "profile",
  "mustHaves",
  "niceToHaves",
  "antiPatterns",
  "seniority",
  "stillToCheck",
  "fitRank",
  "foundBy",
  "employer",
  "willingness",
] as const;
const profileKeys = [
  "fullName",
  "headline",
  "location",
  "linkedinUrl",
  "profileSchemaVersion",
  "profileJson",
] as const;
const mustHaveKeys = [
  "key",
  "text",
  "reading",
  "basis",
  "quotes",
  "inference",
] as const;
const niceToHaveKeys = ["key", "text", "reading", "quotes"] as const;
const antiPatternKeys = ["key", "text", "quotes"] as const;
const seniorityKeys = ["level", "fit", "band"] as const;
const personaFoundByKeys = [
  "kind",
  "personaId",
  "personaVersionId",
  "personaLabel",
  "scope",
  "company",
] as const;
const personaCompanyKeys = ["targetCompanyId", "name", "domain"] as const;
const searchFoundByKeys = [
  "kind",
  "searchId",
  "personaVersionId",
  "company",
] as const;
const searchCompanyKeys = [
  "targetCompanyId",
  "name",
  "domain",
  "sourceGroup",
] as const;
const employerKeys = ["name", "market"] as const;
const notReadKeys = [
  "resultId",
  "status",
  "score",
  "band",
  "factors",
  "summary",
  "signalsAsOf",
  "notAvailableReason",
] as const;
const decidedKeys = [
  "decisionId",
  "resultId",
  "decision",
  "quickPicks",
  "note",
  "decidedAt",
  "fullName",
  "candidacyId",
  "rejectSample",
  "canUndo",
  "undoUntil",
] as const;

function fail(): never {
  throw new Error("Invalid autonomous sourcing role review queue result.");
}

function readText(value: unknown, maximum = maximumTextLength): string {
  const text = readNonEmptyString(value);
  if (Array.from(text).length > maximum) fail();
  return text;
}

function readNullableText(
  value: unknown,
  maximum = maximumTextLength,
): string | null {
  return value === null ? null : readText(value, maximum);
}

/** A link the browser will request: anything but an https URL is read as absent. */
function readHttpsUrl(value: unknown): string | null {
  const text = readNullableString(value);
  if (text === null || text.length === 0 || text.length > maximumUrlLength) {
    return null;
  }
  return URL.canParse(text) && new URL(text).protocol === "https:"
    ? text
    : null;
}

function readCount(value: unknown): number {
  return readInteger(value, 0, maximumCount);
}

function readDateText(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readQuotes(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumQuotes) fail();
  return Object.freeze(
    value.map((quote) => readText(quote, maximumQuoteLength)),
  );
}

function readKeyed<T extends Readonly<{ key: string }>>(
  value: unknown,
  read: (entry: unknown) => T,
): readonly T[] {
  if (!Array.isArray(value) || value.length > maximumReadings) fail();
  const entries = value.map(read);
  if (new Set(entries.map((entry) => entry.key)).size !== entries.length) {
    fail();
  }
  return Object.freeze(entries);
}

function readMustHave(
  value: unknown,
): AutonomousSourcingRoleReviewQueueMustHave {
  const record = readRecord(value, mustHaveKeys);
  const reading = readMember(record.reading, readings);
  const basis = readMember(
    record.basis,
    autonomousSourcingReviewQueueReadingBases,
  );
  const quotes = readQuotes(record.quotes);
  const inference = readNullableText(record.inference, 200);
  // A reading of met or not_met rests on a quote, and only an inferred reading says what it inferred.
  if (reading !== "cant_tell" && quotes.length === 0) fail();
  if (basis === "stated" && inference !== null) fail();
  return Object.freeze({
    basis,
    inference,
    key: readText(record.key, 200),
    quotes,
    reading,
    text: readText(record.text),
  });
}

function readNiceToHave(
  value: unknown,
): AutonomousSourcingRoleReviewQueueNiceToHave {
  const record = readRecord(value, niceToHaveKeys);
  const reading = readMember(record.reading, readings);
  const quotes = readQuotes(record.quotes);
  if (reading !== "cant_tell" && quotes.length === 0) fail();
  return Object.freeze({
    key: readText(record.key, 200),
    quotes,
    reading,
    text: readText(record.text),
  });
}

function readAntiPattern(
  value: unknown,
): AutonomousSourcingRoleReviewQueueAntiPattern {
  const record = readRecord(value, antiPatternKeys);
  const quotes = readQuotes(record.quotes);
  if (quotes.length === 0) fail();
  return Object.freeze({
    key: readText(record.key, 200),
    quotes,
    text: readText(record.text),
  });
}

/**
 * The seniority the judge recorded. A judgement with no fit has no level and no band; a level has a
 * fit that places it; and a fit of below, within or above needs the band it was read against.
 */
function readSeniority(value: unknown): AutonomousSourcingReviewSeniority {
  const record = readRecord(value, seniorityKeys);
  const level =
    record.level === null
      ? null
      : readMember(record.level, roleBrainSeniorityLevels);
  const fit =
    record.fit === null
      ? null
      : readMember(record.fit, autonomousSourcingSeniorityFits);
  const band = readSeniorityBand(record.band);
  if (level !== null && (fit === null || fit === "unknown")) fail();
  if (
    (fit === "below" || fit === "within" || fit === "above") &&
    band === null
  ) {
    fail();
  }
  if (fit === null && band !== null) fail();
  return Object.freeze({ band, fit, level });
}

function readProfile(value: unknown): AutonomousSourcingRoleReviewQueueProfile {
  const record = readRecord(value, profileKeys);
  const schemaVersion = readInteger(record.profileSchemaVersion, 0, 1_000);
  if (!isRecord(record.profileJson)) fail();
  const decoded = decodeCandidateReviewProfile(
    schemaVersion,
    record.profileJson,
  );
  return Object.freeze({
    fullName: readText(record.fullName, 300),
    headline: readNullableText(record.headline, 500),
    history:
      decoded === null
        ? null
        : Object.freeze({
            currentEmployment: decoded.currentEmployment,
            pastEmployment: decoded.pastEmployment,
            schools: decoded.schools,
          }),
    linkedinUrl: readHttpsUrl(record.linkedinUrl),
    location: readNullableText(record.location, 300),
  });
}

function readDomain(value: unknown): string | null {
  const domain = readNullableString(value);
  if (domain === "") fail();
  return domain;
}

function readFoundBy(value: unknown): AutonomousSourcingRoleReviewQueueFoundBy {
  if (!isRecord(value)) fail();
  const kind = readMember(
    value.kind,
    autonomousSourcingReviewQueueFoundByKinds,
  );
  if (kind === "role_persona") {
    const record = readRecord(value, personaFoundByKeys);
    const scope = readMember(
      record.scope,
      autonomousSourcingReviewQueueSearchScopes,
    );
    let company: Extract<
      AutonomousSourcingRoleReviewQueueFoundBy,
      { kind: "role_persona" }
    >["company"] = null;
    // A market search looked at no company, and a company search names the one it looked at.
    if (record.company !== null) {
      const named = readRecord(record.company, personaCompanyKeys);
      company = Object.freeze({
        domain: readDomain(named.domain),
        name: readText(named.name),
        targetCompanyId: readUuid(named.targetCompanyId),
      });
    }
    if ((scope === "company") !== (company !== null)) fail();
    return Object.freeze({
      company,
      kind,
      personaId: readUuid(record.personaId),
      personaLabel: readText(record.personaLabel, 80),
      personaVersionId: readUuid(record.personaVersionId),
      scope,
    });
  }
  const record = readRecord(value, searchFoundByKeys);
  const named = readRecord(record.company, searchCompanyKeys);
  return Object.freeze({
    company: Object.freeze({
      domain: readDomain(named.domain),
      name: readText(named.name),
      sourceGroup: readMember(
        named.sourceGroup,
        autonomousSourcingTargetSourceGroups,
      ),
      targetCompanyId: readUuid(named.targetCompanyId),
    }),
    kind,
    personaVersionId: readUuid(record.personaVersionId),
    searchId: readUuid(record.searchId),
  });
}

function readEmployer(
  value: unknown,
): AutonomousSourcingRoleReviewQueueCard["employer"] {
  if (value === null) return null;
  const record = readRecord(value, employerKeys);
  return Object.freeze({
    market:
      record.market === null
        ? null
        : readTargetMarket(
            record.market,
            autonomousSourcingReviewQueueSignalsPerCard,
          ),
    name: readNullableText(record.name, 300),
  });
}

/** The willingness the door shows: the willingness read's own entry, or the not-read entry. */
function readWillingness(
  value: unknown,
  resultId: string,
): AutonomousSourcingRoleReviewQueueWillingness {
  if (
    isRecord(value) &&
    value.notAvailableReason === "not_read" &&
    value.status === null
  ) {
    const record = readRecord(value, notReadKeys);
    if (
      readUuid(record.resultId) !== resultId ||
      record.score !== null ||
      record.band !== null ||
      record.summary !== null ||
      record.signalsAsOf !== null ||
      !Array.isArray(record.factors) ||
      record.factors.length !== 0
    ) {
      fail();
    }
    return Object.freeze({
      band: null,
      factors: Object.freeze([]) as readonly [],
      notAvailableReason: "not_read",
      resultId,
      score: null,
      signalsAsOf: null,
      status: null,
      summary: null,
    });
  }
  const entry = readRead(value, new Set([resultId]));
  if (entry.resultId !== resultId) fail();
  return entry;
}

function readSummary(
  value: unknown,
  request: AutonomousSourcingRoleReviewQueueRequest,
): AutonomousSourcingRoleReviewQueueSummary {
  const record = readRecord(value, summaryKeys);
  const appliedSort = readMember(
    record.appliedSort,
    autonomousSourcingReviewQueueSorts,
  );
  const willingnessEnabled = readBoolean(record.willingnessEnabled);
  const totalCount = readCount(record.totalCount);
  const strongCount = readCount(record.strongCount);
  const maybeCount = readCount(record.maybeCount);
  const secondLookCount = readCount(record.secondLookCount);
  const suppressedCount = readCount(record.suppressedCount);
  const inPipelineCount = readCount(record.inPipelineCount);
  // Every listed card is in exactly one group.
  if (strongCount + maybeCount + secondLookCount !== totalCount) fail();
  // The willingness sort is applied only on request and only while the read is on.
  if (appliedSort === "willingness" && request.sort !== "willingness") fail();
  if (appliedSort === "willingness" && !willingnessEnabled) fail();
  if (
    request.sort === "willingness" &&
    willingnessEnabled !== (appliedSort === "willingness")
  ) {
    fail();
  }
  const pageSize = readInteger(
    record.pageSize,
    1,
    autonomousSourcingReviewQueuePageSizeMaximum,
  );
  const pageOffset = readInteger(
    record.pageOffset,
    0,
    autonomousSourcingReviewQueuePageOffsetMaximum,
  );
  if (pageSize !== request.pageSize || pageOffset !== request.pageOffset) {
    fail();
  }
  let droppedSince: AutonomousSourcingRoleReviewQueueSummary["droppedSince"] =
    null;
  if (record.droppedSince !== null) {
    const dropped = readRecord(record.droppedSince, droppedKeys);
    const since = readDateText(dropped.since);
    const suppressed = readCount(dropped.suppressedCount);
    const inPipeline = readCount(dropped.inPipelineCount);
    // What began after the time asked is some of what is held back now, and nothing more.
    if (
      request.droppedSince === null ||
      since.getTime() !== request.droppedSince.getTime() ||
      suppressed > suppressedCount ||
      inPipeline > inPipelineCount
    ) {
      fail();
    }
    droppedSince = Object.freeze({
      inPipelineCount: inPipeline,
      since,
      suppressedCount: suppressed,
    });
  }
  if (droppedSince === null && request.droppedSince !== null) fail();
  return Object.freeze({
    appliedSort,
    droppedSince,
    inPipelineCount,
    maybeCount,
    pageOffset,
    pageSize,
    readAt: readDateText(record.readAt),
    secondLookCount,
    strongCount,
    suppressedCount,
    totalCount,
    willingnessEnabled,
  });
}

function groupAtPosition(
  summary: AutonomousSourcingRoleReviewQueueSummary,
  position: number,
): AutonomousSourcingReviewQueueGroup {
  if (position <= summary.strongCount) return "strong";
  if (position <= summary.strongCount + summary.maybeCount) return "maybe";
  return "second_look";
}

function readCard(
  value: unknown,
  summary: AutonomousSourcingRoleReviewQueueSummary,
  expectedPosition: number,
): AutonomousSourcingRoleReviewQueueCard {
  const record = readRecord(value, cardKeys);
  const resultId = readUuid(record.resultId);
  const position = readInteger(record.position, 1, maximumCount);
  // The page holds consecutive positions of the whole list, and the groups fill it in order.
  if (position !== expectedPosition) fail();
  const group = readMember(record.group, autonomousSourcingReviewQueueGroups);
  if (group !== groupAtPosition(summary, position)) fail();
  const verdict = readMember(record.verdict, verdicts);
  const rejectSample = readBoolean(record.rejectSample);
  // A second look is a drawn rejection and only a drawn rejection is one.
  if (
    (group === "second_look") !== rejectSample ||
    (group === "second_look") !== (verdict === "no") ||
    (group !== "second_look" && group !== verdict)
  ) {
    fail();
  }
  const confidence = readNullableMember(record.confidence, confidences);
  const stillToCheck = readNullableText(record.stillToCheck);
  const fitRank =
    record.fitRank === null
      ? null
      : readInteger(record.fitRank, 0, maximumFitRank);
  // A judgement made before the fit judge has none of the three, and a fit judgement has all of them.
  if (
    (confidence === null) !== (stillToCheck === null) ||
    (confidence === null) !== (fitRank === null)
  ) {
    fail();
  }
  const seniority = readSeniority(record.seniority);
  if (
    (seniority.fit === "below" || seniority.fit === "above") &&
    verdict !== "no"
  ) {
    fail();
  }
  const willingnessReadId = readNullableUuid(record.willingnessReadId);
  let willingness: AutonomousSourcingRoleReviewQueueWillingness | null = null;
  if (summary.willingnessEnabled) {
    willingness = readWillingness(record.willingness, resultId);
    // A read a decision may name is a read the card shows.
    if (
      willingnessReadId !== null &&
      willingness.notAvailableReason === "not_read"
    ) {
      fail();
    }
  } else if (record.willingness !== null || willingnessReadId !== null) {
    fail();
  }
  return Object.freeze({
    antiPatterns: readKeyed(record.antiPatterns, readAntiPattern),
    confidence,
    cycleNumber: readInteger(record.cycleNumber, 1),
    earlierBrief: readBoolean(record.earlierBrief),
    employer: readEmployer(record.employer),
    fitRank,
    foundBy: readFoundBy(record.foundBy),
    group,
    judgedAt: readDateText(record.judgedAt),
    judgementId: readUuid(record.judgementId),
    mustHaves: readKeyed(record.mustHaves, readMustHave),
    niceToHaves: readKeyed(record.niceToHaves, readNiceToHave),
    position,
    profile: readProfile(record.profile),
    reason: readText(record.reason, 300),
    rejectSample,
    resultId,
    seniority,
    shownAt: record.shownAt === null ? null : readDateText(record.shownAt),
    stillToCheck,
    verdict,
    willingness,
    willingnessReadId,
  });
}

function readPicks(
  value: unknown,
): readonly AutonomousSourcingReviewReasonCode[] {
  if (!Array.isArray(value) || value.length > maximumPicks) fail();
  const picks = value.map((pick) =>
    readMember(pick, autonomousSourcingReviewReasonCodes),
  );
  if (new Set(picks).size !== picks.length) fail();
  return Object.freeze(picks);
}

function readDecided(
  value: unknown,
  readAt: Date,
): AutonomousSourcingRoleReviewDecision {
  const record = readRecord(value, decidedKeys);
  const decision = readMember(
    record.decision,
    autonomousSourcingReviewDecisions,
  );
  const candidacyId = readNullableUuid(record.candidacyId);
  // An approval opened a candidacy and a rejection did not.
  if ((decision === "approved") !== (candidacyId !== null)) fail();
  const note = readNullableString(record.note);
  if (note !== null && Array.from(note).length > maximumNoteLength) fail();
  const decidedAt = readDateText(record.decidedAt);
  const canUndo = readBoolean(record.canUndo);
  // The window of a decision that can be taken back closes after the read, and only then is it named.
  const undoUntil =
    record.undoUntil === null ? null : readDateText(record.undoUntil);
  if (canUndo !== (undoUntil !== null)) fail();
  if (
    undoUntil !== null &&
    (undoUntil.getTime() <= decidedAt.getTime() ||
      undoUntil.getTime() < readAt.getTime())
  ) {
    fail();
  }
  return Object.freeze({
    candidacyId,
    canUndo,
    decidedAt,
    decision,
    decisionId: readUuid(record.decisionId),
    fullName: readText(record.fullName, 300),
    note,
    quickPicks: readPicks(record.quickPicks),
    rejectSample: readBoolean(record.rejectSample),
    resultId: readUuid(record.resultId),
    undoUntil,
  });
}

function readPage(
  row: Readonly<Record<string, unknown>>,
  request: AutonomousSourcingRoleReviewQueueRequest,
): LoadAutonomousSourcingRoleReviewQueuePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingReviewQueueOutcomes,
  );
  if (outcome !== "loaded") {
    // A refusal carries no JSON.
    if (
      !nonLoadedOutcomes.includes(outcome) ||
      row.summaryJson !== null ||
      row.cardsJson !== null ||
      row.decidedJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  const summary = readSummary(row.summaryJson, request);
  if (!Array.isArray(row.cardsJson) || !Array.isArray(row.decidedJson)) fail();
  // The page is every position from the offset on, up to its size.
  const expected = Math.min(
    request.pageSize,
    Math.max(0, summary.totalCount - request.pageOffset),
  );
  if (row.cardsJson.length !== expected) fail();
  const cards = row.cardsJson.map((card: unknown, index: number) =>
    readCard(card, summary, request.pageOffset + index + 1),
  );
  if (new Set(cards.map((card) => card.resultId)).size !== cards.length) fail();
  // No card of a later group before one of an earlier group, whatever the sort.
  if (
    !isAutonomousSourcingReviewQueueInGroupOrder(
      cards.map((card) => card.group),
    )
  ) {
    fail();
  }
  if (row.decidedJson.length > autonomousSourcingReviewQueueDecidedLimit)
    fail();
  const decided = row.decidedJson.map((entry: unknown) =>
    readDecided(entry, summary.readAt),
  );
  if (
    new Set(decided.map((entry) => entry.decisionId)).size !== decided.length
  ) {
    fail();
  }
  // Newest first.
  for (let index = 1; index < decided.length; index += 1) {
    if (
      decided[index]!.decidedAt.getTime() >
      decided[index - 1]!.decidedAt.getTime()
    ) {
      fail();
    }
  }
  return Object.freeze({
    cards: Object.freeze(cards),
    decided: Object.freeze(decided),
    outcome,
    summary,
  });
}

function readRequest(
  request: AutonomousSourcingRoleReviewQueueRequest,
): Readonly<{
  roleId: string;
  sort: AutonomousSourcingRoleReviewQueueRequest["sort"];
  pageSize: number;
  pageOffset: number;
  droppedSince: string | null;
}> {
  const roleId = normalizeUuidInput(request.roleId);
  if (
    roleId === null ||
    !(autonomousSourcingReviewQueueSorts as readonly string[]).includes(
      request.sort,
    ) ||
    !Number.isInteger(request.pageSize) ||
    request.pageSize < 1 ||
    request.pageSize > autonomousSourcingReviewQueuePageSizeMaximum ||
    !Number.isInteger(request.pageOffset) ||
    request.pageOffset < 0 ||
    request.pageOffset > autonomousSourcingReviewQueuePageOffsetMaximum ||
    (request.droppedSince !== null &&
      (!(request.droppedSince instanceof Date) ||
        Number.isNaN(request.droppedSince.getTime())))
  ) {
    fail();
  }
  return {
    droppedSince:
      request.droppedSince === null ? null : request.droppedSince.toISOString(),
    pageOffset: request.pageOffset,
    pageSize: request.pageSize,
    roleId,
    sort: request.sort,
  };
}

/** The web door that reads a persona-mode Role's review queue. It writes nothing. */
export function createAutonomousSourcingRoleReviewQueueRepository(
  execute: AutonomousSourcingRoleReviewQueueQueryExecutor,
  createError: () => Error,
): AutonomousSourcingRoleReviewQueuePort {
  return Object.freeze({
    async loadAutonomousSourcingRoleReviewQueue(
      actor: AutonomousSourcingActor,
      request: AutonomousSourcingRoleReviewQueueRequest,
    ): Promise<LoadAutonomousSourcingRoleReviewQueuePortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) fail();
        const asked = readRequest(request);
        const rows = await execute`
          select door.outcome, door.summary_json as "summaryJson",
            door.cards_json as "cardsJson", door.decided_json as "decidedJson"
          from private.load_autonomous_sourcing_role_review_queue(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${asked.roleId}::pg_catalog.uuid, ${asked.sort}::pg_catalog.text,
            ${asked.pageSize}::pg_catalog.int4, ${asked.pageOffset}::pg_catalog.int4,
            ${asked.droppedSince}::pg_catalog.timestamptz) as door
        `;
        return readPage(readSingleRow(rows, rowKeys), request);
      } catch {
        throw createError();
      }
    },
  });
}
