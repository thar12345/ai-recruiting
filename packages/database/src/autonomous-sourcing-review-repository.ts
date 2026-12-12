import {
  decodeCandidateReviewProfile,
  readSourcingCompensationPolicy,
  type ApproveAutonomousSourcingResultCommand,
  type ApproveAutonomousSourcingResultOutcome,
  type ApproveAutonomousSourcingResultResult,
  type AutonomousSourcingActor,
  type AutonomousSourcingReviewAntiPattern,
  type AutonomousSourcingReviewCard,
  type AutonomousSourcingReviewDecided,
  type AutonomousSourcingReviewMustHave,
  type AutonomousSourcingReviewPerson,
  type AutonomousSourcingReviewPort,
  type AutonomousSourcingReviewQueue,
  type AutonomousSourcingReviewSeniority,
  type AutonomousSourcingReviewSummary,
  type LoadAutonomousSourcingResultProfilePortResult,
  type LoadAutonomousSourcingReviewQueuePortResult,
  type RecordAutonomousSourcingResultShownPortResult,
  type RejectAutonomousSourcingResultCommand,
  type RejectAutonomousSourcingResultOutcome,
  type RejectAutonomousSourcingResultResult,
} from "@provena/application";
import {
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingReviewUndoKinds,
  autonomousSourcingSeniorityFits,
  autonomousSourcingTargetSourceGroups,
  roleBrainSeniorityLevels,
  type AutonomousSourcingReviewReasonCode,
} from "@provena/domain";

import { readSeniorityBand } from "./autonomous-sourcing-judgement-repository.ts";
import {
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingReviewQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row: a card carries a person's profile and a decision carries a Member's note.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing review database result.");
}

/** The queue lists at most this many cards and decisions; the door sets `truncated` beyond it. */
const maximumCards = 50;
const maximumDecided = 20;
const maximumReadings = 200;
const maximumTextLength = 1_000;
const maximumEvidenceLength = 300;
const maximumUrlLength = 2_048;
const maximumNoteLength = 2_000;
const maximumPicks = 6;

const verdicts = ["strong", "maybe", "no"] as const;
const readings = ["met", "not_met", "cant_tell"] as const;
const decisions = ["approved", "rejected"] as const;

const queueKeys = [
  "outcome",
  "summaryJson",
  "cardsJson",
  "decidedJson",
] as const;
const summaryKeys = [
  "aboveBudgetCount",
  "waitingCount",
  "strongCount",
  "maybeCount",
  "rejectSampleCount",
  "suppressedCount",
  "inPipelineCount",
  "truncated",
] as const;
const cardKeys = [
  "compensationPolicy",
  "resultId",
  "cycleNumber",
  "judgedAt",
  "shownAt",
  "verdict",
  "rejectSample",
  "reason",
  "person",
  "seniority",
  "mustHaves",
  "antiPatterns",
  "company",
  "search",
] as const;
const personKeys = [
  "fullName",
  "headline",
  "currentTitle",
  "currentCompanyName",
  "location",
  "photoUrl",
  "linkedinUrl",
] as const;
const seniorityKeys = ["level", "fit", "band"] as const;
const mustHaveKeys = ["stableKey", "text", "reading", "evidence"] as const;
const antiPatternKeys = ["stableKey", "text", "evidence"] as const;
const companyKeys = [
  "targetCompanyId",
  "name",
  "domain",
  "sourceGroup",
] as const;
const searchKeys = ["searchId", "personaVersionId"] as const;
const decidedKeys = [
  "decisionId",
  "resultId",
  "decision",
  "quickPicks",
  "note",
  "decidedAt",
  "decidedByName",
  "fullName",
  "candidacyId",
  "rejectSample",
  "canApprove",
] as const;
const profileKeys = ["outcome", "profileSchemaVersion", "profileJson"] as const;
const shownKeys = ["outcome", "shownAt"] as const;
const approveKeys = [
  "outcome",
  "decisionId",
  "candidacyId",
  "wasReplayed",
] as const;
const rejectKeys = ["outcome", "decisionId", "wasReplayed"] as const;

const approveOutcomes = [
  "approved",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "not_found",
  "role_inactive",
  "note_too_long",
  "reason_invalid",
  "reason_required",
  "state_conflict",
  "already_approved",
  "not_reviewable",
  "suppressed",
  "already_in_pipeline",
] as const satisfies readonly ApproveAutonomousSourcingResultOutcome[];
const rejectOutcomes = [
  "rejected",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "idempotency_conflict",
  "not_found",
  "role_inactive",
  "note_too_long",
  "reason_invalid",
  "reason_required",
  "already_decided",
  "not_reviewable",
] as const satisfies readonly RejectAutonomousSourcingResultOutcome[];

/** A text the page draws: never blank, never longer than the door can produce. */
function readText(value: unknown, maximum = maximumTextLength): string {
  const text = readNonEmptyString(value);
  if (Array.from(text).length > maximum) fail();
  return text;
}

function readNullableText(value: unknown): string | null {
  const text = readNullableString(value);
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (Array.from(trimmed).length > maximumTextLength) fail();
  return trimmed;
}

/**
 * A link or image the browser will request. Anything that is not an https URL is
 * read as absent, so a stored value with another scheme never reaches an href or
 * a src.
 */
function readHttpsUrl(value: unknown): string | null {
  const text = readNullableText(value);
  if (text === null || text.length > maximumUrlLength) return null;
  return URL.canParse(text) && new URL(text).protocol === "https:"
    ? text
    : null;
}

function readCount(value: unknown): number {
  return readInteger(value, 0, 1_000_000);
}

function readSummary(value: unknown): AutonomousSourcingReviewSummary {
  const record = readRecord(value, summaryKeys);
  const summary = Object.freeze({
    aboveBudgetCount: readCount(record.aboveBudgetCount),
    inPipelineCount: readCount(record.inPipelineCount),
    maybeCount: readCount(record.maybeCount),
    rejectSampleCount: readCount(record.rejectSampleCount),
    strongCount: readCount(record.strongCount),
    suppressedCount: readCount(record.suppressedCount),
    truncated: readBoolean(record.truncated),
    waitingCount: readCount(record.waitingCount),
  });
  // Every waiting card is strong, maybe or a drawn judge rejection.
  if (
    summary.strongCount + summary.maybeCount + summary.rejectSampleCount !==
    summary.waitingCount
  ) {
    fail();
  }
  if (summary.truncated !== summary.waitingCount > maximumCards) fail();
  return summary;
}

function readPerson(value: unknown): AutonomousSourcingReviewPerson {
  const record = readRecord(value, personKeys);
  return Object.freeze({
    currentCompanyName: readNullableText(record.currentCompanyName),
    currentTitle: readNullableText(record.currentTitle),
    fullName: readText(record.fullName),
    headline: readNullableText(record.headline),
    linkedinUrl: readHttpsUrl(record.linkedinUrl),
    location: readNullableText(record.location),
    photoUrl: readHttpsUrl(record.photoUrl),
  });
}

function readMustHave(value: unknown): AutonomousSourcingReviewMustHave {
  const record = readRecord(value, mustHaveKeys);
  const reading = readMember(record.reading, readings);
  const evidence =
    record.evidence === null
      ? null
      : readText(record.evidence, maximumEvidenceLength);
  // A reading of met or not_met is kept only with the quote that supports it.
  if (reading !== "cant_tell" && evidence === null) fail();
  return Object.freeze({
    evidence,
    reading,
    stableKey: readText(record.stableKey, 200),
    text: readText(record.text),
  });
}

function readAntiPattern(value: unknown): AutonomousSourcingReviewAntiPattern {
  const record = readRecord(value, antiPatternKeys);
  return Object.freeze({
    evidence: readText(record.evidence, maximumEvidenceLength),
    stableKey: readText(record.stableKey, 200),
    text: readText(record.text),
  });
}

function readKeyed<T extends Readonly<{ stableKey: string }>>(
  value: unknown,
  read: (entry: unknown) => T,
): readonly T[] {
  if (!Array.isArray(value) || value.length > maximumReadings) fail();
  const entries = value.map(read);
  if (
    new Set(entries.map((entry) => entry.stableKey)).size !== entries.length
  ) {
    fail();
  }
  return Object.freeze(entries);
}

/**
 * What the judge recorded of the person's level. An older judgement has neither a level nor a fit,
 * and a version with no band has no band: the card then says nothing. A level always has a fit that
 * places it, and a fit of below, within or above needs the band it was read against.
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

function readCard(value: unknown): AutonomousSourcingReviewCard {
  const record = readRecord(value, cardKeys);
  const compensationPolicy =
    record.compensationPolicy === null
      ? null
      : readSourcingCompensationPolicy(record.compensationPolicy);
  if (record.compensationPolicy !== null && compensationPolicy === null) fail();
  const company = readRecord(record.company, companyKeys);
  const search = readRecord(record.search, searchKeys);
  const domain = readNullableString(company.domain);
  if (domain === "") fail();
  const verdict = readMember(record.verdict, verdicts);
  const rejectSample = readBoolean(record.rejectSample);
  // Only a person the judge turned away is drawn into the sample.
  if (rejectSample !== (verdict === "no")) fail();
  const seniority = readSeniority(record.seniority);
  // A person outside the band is no, so a card that says otherwise is not one this build wrote.
  if (
    (seniority.fit === "below" || seniority.fit === "above") &&
    verdict !== "no"
  ) {
    fail();
  }
  return Object.freeze({
    antiPatterns: readKeyed(record.antiPatterns, readAntiPattern),
    compensationPolicy,
    company: Object.freeze({
      domain,
      name: readText(company.name),
      sourceGroup: readMember(
        company.sourceGroup,
        autonomousSourcingTargetSourceGroups,
      ),
      targetCompanyId: readUuid(company.targetCompanyId),
    }),
    cycleNumber: readInteger(record.cycleNumber, 1),
    judgedAt: new Date(readTimestampText(record.judgedAt)),
    mustHaves: readKeyed(record.mustHaves, readMustHave),
    person: readPerson(record.person),
    reason: readText(record.reason, 300),
    rejectSample,
    resultId: readUuid(record.resultId),
    search: Object.freeze({
      personaVersionId: readUuid(search.personaVersionId),
      searchId: readUuid(search.searchId),
    }),
    seniority,
    shownAt:
      record.shownAt === null
        ? null
        : new Date(readTimestampText(record.shownAt)),
    verdict,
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

/**
 * A decision of the one-click review that takes another back. The read lists the newest decisions of
 * any kind, and the Beta screen shows answers only: an undo has no card of its own here, and the
 * result it took back is either waiting or decided again.
 */
function isUndoEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.decision === "string" &&
    (autonomousSourcingReviewUndoKinds as readonly string[]).includes(
      value.decision,
    )
  );
}

function readDecided(value: unknown): AutonomousSourcingReviewDecided {
  const record = readRecord(value, decidedKeys);
  const decision = readMember(record.decision, decisions);
  const candidacyId = readNullableUuid(record.candidacyId);
  const canApprove = readBoolean(record.canApprove);
  const note = readNullableString(record.note);
  if (note !== null && Array.from(note).length > maximumNoteLength) fail();
  // An approval opened a candidacy and a rejection did not, and only a rejection
  // can still be approved.
  if ((decision === "approved") !== (candidacyId !== null)) fail();
  if (canApprove && decision !== "rejected") fail();
  return Object.freeze({
    canApprove,
    candidacyId,
    decidedAt: new Date(readTimestampText(record.decidedAt)),
    decidedByName: readText(record.decidedByName),
    decision,
    decisionId: readUuid(record.decisionId),
    fullName: readText(record.fullName),
    note,
    quickPicks: readPicks(record.quickPicks),
    rejectSample: readBoolean(record.rejectSample),
    resultId: readUuid(record.resultId),
  });
}

function readQueue(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingReviewQueue {
  const summary = readSummary(row.summaryJson);
  if (!Array.isArray(row.cardsJson) || row.cardsJson.length > maximumCards)
    fail();
  const cards = row.cardsJson.map(readCard);
  if (new Set(cards.map((card) => card.resultId)).size !== cards.length) fail();
  // The drawn judge rejections follow every strong and maybe card.
  const firstDrawn = cards.findIndex((card) => card.rejectSample);
  if (
    firstDrawn !== -1 &&
    cards.slice(firstDrawn).some((card) => !card.rejectSample)
  ) {
    fail();
  }
  // The list holds every waiting card up to its limit.
  if (cards.length !== Math.min(summary.waitingCount, maximumCards)) fail();
  if (
    !Array.isArray(row.decidedJson) ||
    row.decidedJson.length > maximumDecided
  ) {
    fail();
  }
  const decided = row.decidedJson
    .filter((entry) => !isUndoEntry(entry))
    .map(readDecided);
  if (
    new Set(decided.map((entry) => entry.decisionId)).size !== decided.length ||
    new Set(decided.map((entry) => entry.resultId)).size !== decided.length
  ) {
    fail();
  }
  return Object.freeze({
    cards: Object.freeze(cards),
    decided: Object.freeze(decided),
    summary,
  });
}

function readActor(actor: AutonomousSourcingActor) {
  const memberId = normalizeUuidInput(actor.actorMemberId);
  const authUserId = normalizeUuidInput(actor.actorAuthUserId);
  if (memberId === null || authUserId === null) throw new Error();
  return { authUserId, memberId };
}

function requiredUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

type ReviewCommandInput = Readonly<{
  quickPicks: readonly string[];
  note: string | null;
  dwellMs: number | null;
}>;

/** The part of a command both decisions share, checked before any query. */
function readReviewInput(command: ReviewCommandInput): ReviewCommandInput {
  if (
    !Array.isArray(command.quickPicks) ||
    command.quickPicks.some((pick) => typeof pick !== "string") ||
    (command.note !== null && typeof command.note !== "string") ||
    (command.dwellMs !== null &&
      (typeof command.dwellMs !== "number" ||
        !Number.isSafeInteger(command.dwellMs) ||
        command.dwellMs < 0 ||
        command.dwellMs > autonomousSourcingReviewDwellMaxMs))
  ) {
    throw new Error();
  }
  return command;
}

function readApprove(
  row: Readonly<Record<string, unknown>>,
): ApproveAutonomousSourcingResultResult {
  const outcome = readMember(row.outcome, approveOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (outcome === "approved" || outcome === "replayed") {
    if (wasReplayed !== (outcome === "replayed")) fail();
    return Object.freeze({
      candidacyId: readUuid(row.candidacyId),
      decisionId: readUuid(row.decisionId),
      outcome,
      wasReplayed,
    });
  }
  if (row.decisionId !== null || row.candidacyId !== null || wasReplayed)
    fail();
  return Object.freeze({
    candidacyId: null,
    decisionId: null,
    outcome,
    wasReplayed: false,
  });
}

function readReject(
  row: Readonly<Record<string, unknown>>,
): RejectAutonomousSourcingResultResult {
  const outcome = readMember(row.outcome, rejectOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (outcome === "rejected" || outcome === "replayed") {
    if (wasReplayed !== (outcome === "replayed")) fail();
    return Object.freeze({
      decisionId: readUuid(row.decisionId),
      outcome,
      wasReplayed,
    });
  }
  if (row.decisionId !== null || wasReplayed) fail();
  return Object.freeze({ decisionId: null, outcome, wasReplayed: false });
}

/** The web doors: read the Role's queue and a card's profile, and decide. */
export function createAutonomousSourcingReviewRepository(
  execute: AutonomousSourcingReviewQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingReviewPort {
  return Object.freeze({
    async loadAutonomousSourcingReviewQueue(
      actor: AutonomousSourcingActor,
      roleId: string,
      includeAboveBudget = false,
    ): Promise<LoadAutonomousSourcingReviewQueuePortResult> {
      try {
        const { authUserId, memberId } = readActor(actor);
        const role = requiredUuid(roleId);
        const rows = await execute`
          select loaded.outcome, loaded.summary_json as "summaryJson",
            loaded.cards_json as "cardsJson", loaded.decided_json as "decidedJson"
          from private.load_autonomous_sourcing_review_queue_v5(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid,
            ${includeAboveBudget}::pg_catalog.bool) as loaded
        `;
        const row = readSingleRow(rows, queueKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (
            row.summaryJson !== null ||
            row.cardsJson !== null ||
            row.decidedJson !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          queue: readQueue(row),
        });
      } catch {
        throw createError();
      }
    },
    async loadAutonomousSourcingResultProfile(
      actor: AutonomousSourcingActor,
      roleId: string,
      resultId: string,
    ): Promise<LoadAutonomousSourcingResultProfilePortResult> {
      try {
        const { authUserId, memberId } = readActor(actor);
        const role = requiredUuid(roleId);
        const result = requiredUuid(resultId);
        const rows = await execute`
          select loaded.outcome, loaded.profile_schema_version as "profileSchemaVersion",
            loaded.profile_json as "profileJson"
          from private.load_autonomous_sourcing_result_profile(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${result}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, profileKeys);
        if (row.outcome === "loaded") {
          const schemaVersion = readInteger(row.profileSchemaVersion, 1);
          const profile = decodeCandidateReviewProfile(
            schemaVersion,
            row.profileJson,
          );
          return profile === null
            ? Object.freeze({ outcome: "unsupported_profile" as const })
            : Object.freeze({
                outcome: "loaded" as const,
                profile,
                profileSchemaVersion: schemaVersion,
              });
        }
        if (row.profileSchemaVersion !== null || row.profileJson !== null) {
          throw new Error();
        }
        return Object.freeze({
          outcome: readMember(row.outcome, [
            "actor_forbidden",
            "not_found",
            "suppressed",
            "profile_redacted",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
    async recordAutonomousSourcingResultShown(
      actor: AutonomousSourcingActor,
      roleId: string,
      resultId: string,
    ): Promise<RecordAutonomousSourcingResultShownPortResult> {
      try {
        const { authUserId, memberId } = readActor(actor);
        const role = requiredUuid(roleId);
        const result = requiredUuid(resultId);
        const rows = await execute`
          select recorded.outcome, recorded.shown_at as "shownAt"
          from private.record_autonomous_sourcing_result_shown(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${result}::pg_catalog.uuid) as recorded
        `;
        const row = readSingleRow(rows, shownKeys);
        const outcome = readMember(row.outcome, [
          "recorded",
          "already_recorded",
          "actor_forbidden",
          "not_found",
          "not_reviewable",
        ] as const);
        if (outcome === "recorded" || outcome === "already_recorded") {
          return Object.freeze({ outcome, shownAt: readDate(row.shownAt) });
        }
        if (row.shownAt !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    async approveAutonomousSourcingResult(
      command: ApproveAutonomousSourcingResultCommand,
    ): Promise<ApproveAutonomousSourcingResultResult> {
      try {
        const { authUserId, memberId } = readActor(command);
        const input = readReviewInput(command);
        const role = requiredUuid(command.roleId);
        const result = requiredUuid(command.resultId);
        const expected =
          command.expectedDecisionId === null
            ? null
            : requiredUuid(command.expectedDecisionId);
        const idempotencyKey = requiredUuid(command.idempotencyKey);
        const correlationId = requiredUuid(command.correlationId);
        const rows = await execute`
          select approved.outcome, approved.decision_id as "decisionId",
            approved.candidacy_id as "candidacyId",
            approved.was_replayed as "wasReplayed"
          from private.approve_autonomous_sourcing_result(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${result}::pg_catalog.uuid,
            ${expected}::pg_catalog.uuid, ${[...input.quickPicks]}::pg_catalog.text[],
            ${input.note}::pg_catalog.text, ${input.dwellMs}::pg_catalog.int4,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid)
            as approved
        `;
        return readApprove(readSingleRow(rows, approveKeys));
      } catch {
        throw createError();
      }
    },
    async rejectAutonomousSourcingResult(
      command: RejectAutonomousSourcingResultCommand,
    ): Promise<RejectAutonomousSourcingResultResult> {
      try {
        const { authUserId, memberId } = readActor(command);
        const input = readReviewInput(command);
        const role = requiredUuid(command.roleId);
        const result = requiredUuid(command.resultId);
        const idempotencyKey = requiredUuid(command.idempotencyKey);
        const correlationId = requiredUuid(command.correlationId);
        const rows = await execute`
          select rejected.outcome, rejected.decision_id as "decisionId",
            rejected.was_replayed as "wasReplayed"
          from private.reject_autonomous_sourcing_result(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${result}::pg_catalog.uuid,
            ${[...input.quickPicks]}::pg_catalog.text[], ${input.note}::pg_catalog.text,
            ${input.dwellMs}::pg_catalog.int4, ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as rejected
        `;
        return readReject(readSingleRow(rows, rejectKeys));
      } catch {
        throw createError();
      }
    },
  });
}
