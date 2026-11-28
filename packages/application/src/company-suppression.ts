import {
  evaluateManualSuppressionIntent,
  evaluateSuppressionMatch,
  evaluateSuppressionRevocation,
  evaluateSuppressionSubject,
  normalizeSuppressionEmail,
  normalizeSuppressionLinkedInUrl,
  type CompanySuppressionRecord,
  type ManualSuppressionError,
  type ManualSuppressionIntent,
  type NormalizedSuppressionIdentifier,
  type SuppressionActor,
  type SuppressionCheckDecision,
  type SuppressionIdentifierKey,
  type SuppressionIdentifierKind,
  type SuppressionReason,
  type SuppressionRevocationError,
  type SuppressionSubjectError,
} from "@provena/domain";

import { LinkedInControlInventoryIncompleteError } from "./linkedin-controls.ts";

/**
 * Suppression use cases. Two things about this module are contractual rather
 * than incidental:
 *
 * 1. Every check fails closed. A list that cannot be read, a subject nothing
 *    identifies, or an identifier that cannot be normalized all answer
 *    "blocked". There is no argument, flag, or error path that produces
 *    "allowed" without a completed read of that Company's list.
 * 2. The surface-time and send-time checks are separate entry points on
 *    purpose (V1-SRC-19/20). They take structurally different queries — a
 *    surface check names its sourcing run, a send check names the candidacy it
 *    is about to send to — so neither can be substituted for the other, and a
 *    surface result can never be carried forward and reused at send.
 */

export type CompanySuppressionSubject = Readonly<{
  companyId: string;
  /** Untrusted values. Normalization happens inside the check. */
  emails: readonly unknown[];
  linkedInUrls: readonly unknown[];
  personId: string | null;
}>;

export type SurfaceSuppressionCheck = Readonly<{
  sourcingRunId: string;
  subject: CompanySuppressionSubject;
}>;

export type SendSuppressionCheck = Readonly<{
  candidacyId: string;
  subject: CompanySuppressionSubject;
}>;

export type CompanySuppressionCheckResult = Readonly<{
  decision: SuppressionCheckDecision;
  phase: "send" | "surface";
}>;

export type CompanySuppressionLookupQuery = Readonly<{
  companyId: string;
  identifiers: readonly SuppressionIdentifierKey[];
  personId: string | null;
}>;

export type ApplyCompanySuppressionCommand = Readonly<{
  actor: SuppressionActor;
  companyId: string;
  correlationId: string | null;
  displayName: string | null;
  identifiers: readonly NormalizedSuppressionIdentifier[];
  occurredAt: Date | null;
  personId: string | null;
  reason: SuppressionReason;
  /** Free text kept on the suppression event, never on the enum column. */
  reasonNote: string | null;
  sourceId: string | null;
  sourceType: CompanySuppressionSourceType;
}>;

export type CompanySuppressionSourceType =
  "manual_add" | "provider_event" | "triage_not_interested";

/**
 * What the write actually did, including the cascade V1-OUT-24 promises. The
 * counts make "honored everywhere, instantly" observable instead of asserted:
 * a caller can see that the in-flight sequence members were stopped by the
 * same transaction that wrote the suppression.
 */
export type RecordedCompanySuppression = Readonly<{
  companyId: string;
  identifierKinds: readonly SuppressionIdentifierKind[];
  queuedProviderStopCount: number;
  stoppedSequenceMemberCount: number;
  suppressionId: string;
}>;

export type ApplyCompanySuppressionPortResult =
  | Readonly<{
      outcome:
        "already_suppressed" | "created" | "identifiers_added" | "reactivated";
      suppression: RecordedCompanySuppression;
    }>
  | Readonly<{ outcome: "actor_forbidden" | "company_not_found" }>;

export type RevokeCompanySuppressionCommand = Readonly<{
  companyId: string;
  correlationId: string | null;
  occurredAt: Date | null;
  reasonNote: string;
  /** Paired with `revoked_at` by a schema check constraint. */
  revokedByMemberId: string;
  suppressionId: string;
}>;

export type RevokeCompanySuppressionPortResult = Readonly<{
  outcome: "actor_forbidden" | "already_revoked" | "not_found" | "revoked";
}>;

/**
 * The database seam.
 *
 * `applyCompanySuppression` must be one transaction: lock this Company's
 * contact-safety subjects in a deterministic order, reconcile the aggregate
 * against `(company_id, kind, normalized_value)`, append its suppression
 * event, mark every in-flight campaign membership and sequence enrolment for
 * the subject `stopping`, and append the deduplicated provider-stop outbox
 * rows. A unique-constraint collision is a normal outcome of that
 * reconciliation (`already_suppressed`), never an exception — the CPL asked
 * for a person to be suppressed, and after a repeat click they still are.
 *
 * Provider calls happen from the outbox afterwards, never inside the
 * transaction.
 */
export interface CompanySuppressionPort {
  readonly applyCompanySuppression: (
    command: ApplyCompanySuppressionCommand,
  ) => Promise<ApplyCompanySuppressionPortResult>;
  readonly findActiveCompanySuppressions: (
    query: CompanySuppressionLookupQuery,
  ) => Promise<readonly CompanySuppressionRecord[]>;
  readonly revokeCompanySuppression: (
    command: RevokeCompanySuppressionCommand,
  ) => Promise<RevokeCompanySuppressionPortResult>;
}

export type CompanySuppressionForbidden = Readonly<{
  code: "company_suppression_forbidden";
  kind: "forbidden";
}>;

export type CompanyNotFound = Readonly<{
  code: "company_not_found";
  kind: "not_found";
}>;

export type CompanySuppressionUnavailable = Readonly<{
  code: "company_suppression_unavailable";
  kind: "unavailable";
}>;

export type SuppressionTriggerRefused = Readonly<{
  code: "suppression_trigger_actor_invalid";
  kind: "validation";
}>;

export type SuppressionNotFound = Readonly<{
  code: "suppression_not_found";
  kind: "not_found";
}>;

export type CompanySuppressionOutcome =
  "already_suppressed" | "created" | "identifiers_added" | "reactivated";

/** What the write itself can report, before any input validation is folded in. */
export type AppliedCompanySuppressionResult =
  | Readonly<{
      ok: true;
      outcome: CompanySuppressionOutcome;
      suppression: RecordedCompanySuppression;
    }>
  | Readonly<{
      error:
        | CompanyNotFound
        | CompanySuppressionForbidden
        | CompanySuppressionUnavailable;
      ok: false;
    }>;

export type AddManualCompanySuppressionResult =
  | Readonly<{
      ok: true;
      outcome: CompanySuppressionOutcome;
      suppression: RecordedCompanySuppression;
    }>
  | Readonly<{
      error:
        | CompanyNotFound
        | CompanySuppressionForbidden
        | CompanySuppressionUnavailable
        | ManualSuppressionError;
      ok: false;
    }>;

export type ApplyTriggeredSuppressionResult =
  | Readonly<{
      ok: true;
      outcome: CompanySuppressionOutcome;
      suppression: RecordedCompanySuppression;
    }>
  | Readonly<{
      error:
        | CompanyNotFound
        | CompanySuppressionForbidden
        | CompanySuppressionUnavailable
        | SuppressionSubjectError
        | SuppressionTriggerRefused;
      ok: false;
    }>;

export type RevokeCompanySuppressionResult =
  | Readonly<{ ok: true; outcome: "already_revoked" | "revoked" }>
  | Readonly<{
      error:
        | CompanySuppressionForbidden
        | CompanySuppressionUnavailable
        | SuppressionNotFound
        | SuppressionRevocationError;
      ok: false;
    }>;

/**
 * A confirmed outcome that suppresses the person for the whole Company
 * (V1-OUT-22). The actor is part of the discriminated shape because who
 * confirmed it is a correctness rule, not metadata: an AI "not interested"
 * label routes a reply but must never suppress on its own, so that trigger
 * only exists with the Member who pressed the button, and a provider-reported
 * complaint only exists with the connection that reported it.
 *
 * There are exactly two stop signals (V1-OUT-22), and a complaint is the only
 * one of them a provider reports. There is no unsubscribe link, footer or
 * header, so there is no unsubscribe event; a bounce says an address is dead
 * rather than that a person objected, and belongs to contact invalidation. The
 * suppression reason vocabulary was narrowed to match, so a trigger naming
 * either is refused by a check constraint rather than stored.
 */
export type CompanySuppressionTrigger =
  | Readonly<{
      companyId: string;
      confirmedByMemberId: string;
      correlationId: string | null;
      displayName: unknown;
      email: unknown;
      kind: "not_interested";
      linkedInUrl: unknown;
      occurredAt: Date | null;
      personId: string | null;
      reasonNote: unknown;
      replyId: string;
    }>
  | Readonly<{
      companyId: string;
      correlationId: string | null;
      deliveryEventId: string;
      displayName: unknown;
      email: unknown;
      kind: "complaint";
      linkedInUrl: unknown;
      occurredAt: Date | null;
      personId: string | null;
      providerConnectionId: string;
      reasonNote: unknown;
    }>;

const companySuppressionForbidden = Object.freeze({
  code: "company_suppression_forbidden",
  kind: "forbidden",
} as const satisfies CompanySuppressionForbidden);

const companyNotFound = Object.freeze({
  code: "company_not_found",
  kind: "not_found",
} as const satisfies CompanyNotFound);

const companySuppressionUnavailable = Object.freeze({
  code: "company_suppression_unavailable",
  kind: "unavailable",
} as const satisfies CompanySuppressionUnavailable);

const suppressionTriggerRefused = Object.freeze({
  code: "suppression_trigger_actor_invalid",
  kind: "validation",
} as const satisfies SuppressionTriggerRefused);

const suppressionNotFound = Object.freeze({
  code: "suppression_not_found",
  kind: "not_found",
} as const satisfies SuppressionNotFound);

const checkUnavailable = Object.freeze({
  matchedIdentifierKind: null,
  matchedSuppressionId: null,
  outcome: "blocked",
  reason: "check_unavailable",
} as const satisfies SuppressionCheckDecision);

const identifierUnreadable = Object.freeze({
  matchedIdentifierKind: null,
  matchedSuppressionId: null,
  outcome: "blocked",
  reason: "identifier_unreadable",
} as const satisfies SuppressionCheckDecision);

const subjectUnresolved = Object.freeze({
  matchedIdentifierKind: null,
  matchedSuppressionId: null,
  outcome: "blocked",
  reason: "subject_unresolved",
} as const satisfies SuppressionCheckDecision);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isSuppressionRecord(
  value: unknown,
): value is CompanySuppressionRecord {
  if (typeof value !== "object" || value === null) return false;

  const record = value as Partial<CompanySuppressionRecord>;
  return (
    isNonEmptyString(record.companyId) &&
    isNonEmptyString(record.suppressionId) &&
    typeof record.isActive === "boolean" &&
    (record.personId === null || isNonEmptyString(record.personId)) &&
    Array.isArray(record.identifiers) &&
    record.identifiers.every(
      (identifier: unknown) =>
        typeof identifier === "object" &&
        identifier !== null &&
        ((identifier as SuppressionIdentifierKey).kind === "email" ||
          (identifier as SuppressionIdentifierKey).kind === "linkedin_url") &&
        isNonEmptyString(
          (identifier as SuppressionIdentifierKey).normalizedValue,
        ),
    )
  );
}

type SubjectIdentifiers =
  | Readonly<{ identifiers: readonly NormalizedSuppressionIdentifier[] }>
  | Readonly<{ decision: SuppressionCheckDecision }>;

function normalizeSubjectIdentifiers(
  subject: CompanySuppressionSubject,
): SubjectIdentifiers {
  if (!Array.isArray(subject.emails) || !Array.isArray(subject.linkedInUrls)) {
    return Object.freeze({ decision: subjectUnresolved });
  }

  const identifiers: NormalizedSuppressionIdentifier[] = [];
  for (const email of subject.emails) {
    const normalized = normalizeSuppressionEmail(email);
    if (!normalized.ok)
      return Object.freeze({ decision: identifierUnreadable });
    identifiers.push(normalized.value);
  }
  for (const url of subject.linkedInUrls) {
    const normalized = normalizeSuppressionLinkedInUrl(url);
    if (!normalized.ok)
      return Object.freeze({ decision: identifierUnreadable });
    identifiers.push(normalized.value);
  }

  return Object.freeze({ identifiers });
}

/**
 * The one suppression check. Both call sites below funnel through it so a
 * change to what counts as suppressed cannot reach one gate and miss the
 * other, and so the fail-closed rules are stated exactly once.
 *
 * Callers should not invoke this directly; use the surface-time or send-time
 * entry point so the phase is recorded with the decision.
 */
export async function checkCompanySuppression(
  suppressions: Pick<CompanySuppressionPort, "findActiveCompanySuppressions">,
  subject: CompanySuppressionSubject,
): Promise<SuppressionCheckDecision> {
  if (
    typeof subject !== "object" ||
    subject === null ||
    !isNonEmptyString(subject.companyId)
  ) {
    return subjectUnresolved;
  }

  const normalized = normalizeSubjectIdentifiers(subject);
  if ("decision" in normalized) return normalized.decision;
  const identifiers = normalized.identifiers;

  const personId = isNonEmptyString(subject.personId) ? subject.personId : null;
  if (personId === null && identifiers.length === 0) return subjectUnresolved;

  let records: readonly CompanySuppressionRecord[];
  try {
    records = await suppressions.findActiveCompanySuppressions({
      companyId: subject.companyId,
      // Only the comparison key crosses this boundary. A lookup has no use for
      // the value as typed, and every place it does not travel is one fewer
      // place a suppressed person's address can be logged.
      identifiers: identifiers.map((identifier) =>
        Object.freeze({
          kind: identifier.kind,
          normalizedValue: identifier.normalizedValue,
        }),
      ),
      personId,
    });
  } catch {
    return checkUnavailable;
  }

  // A row from another Company reaching this point is an adapter defect, and
  // the honest answer to "is this list correct?" is then "we do not know".
  if (
    !Array.isArray(records) ||
    !records.every(
      (record) =>
        isSuppressionRecord(record) && record.companyId === subject.companyId,
    )
  ) {
    return checkUnavailable;
  }

  return evaluateSuppressionMatch(
    { companyId: subject.companyId, identifiers, personId },
    records,
  );
}

/**
 * The first of the two independent checks (V1-SRC-19): run while a sourcing
 * run decides what the CPL is even shown. A blocked result drops the result
 * from the run with its reason recorded; it never reaches the review queue.
 */
export async function checkCompanySuppressionAtSurface(
  suppressions: Pick<CompanySuppressionPort, "findActiveCompanySuppressions">,
  check: SurfaceSuppressionCheck,
): Promise<CompanySuppressionCheckResult> {
  return Object.freeze({
    decision: await guardedCheck(
      suppressions,
      isNonEmptyString(check?.sourcingRunId) ? check.subject : null,
    ),
    phase: "surface",
  });
}

/**
 * The second, deliberately independent check (V1-SRC-20): run inside the
 * transaction that queues a send, against the list as it is at that moment.
 * The surface check may be days old and the person may have been suppressed
 * since, so its result is never carried forward — this call re-reads the list.
 */
export async function checkCompanySuppressionAtSend(
  suppressions: Pick<CompanySuppressionPort, "findActiveCompanySuppressions">,
  check: SendSuppressionCheck,
): Promise<CompanySuppressionCheckResult> {
  return Object.freeze({
    decision: await guardedCheck(
      suppressions,
      isNonEmptyString(check?.candidacyId) ? check.subject : null,
    ),
    phase: "send",
  });
}

/**
 * The last line of the fail-closed contract. Both gates run through here, so
 * an unanticipated throw anywhere beneath becomes "blocked" with a recorded
 * `check_unavailable` rather than an exception a caller might catch and treat
 * as a transient it can retry past.
 */
async function guardedCheck(
  suppressions: Pick<CompanySuppressionPort, "findActiveCompanySuppressions">,
  subject: CompanySuppressionSubject | null,
): Promise<SuppressionCheckDecision> {
  if (subject === null) return subjectUnresolved;
  try {
    return await checkCompanySuppression(suppressions, subject);
  } catch {
    return checkUnavailable;
  }
}

async function applyCompanySuppression(
  suppressions: Pick<CompanySuppressionPort, "applyCompanySuppression">,
  command: ApplyCompanySuppressionCommand,
): Promise<AppliedCompanySuppressionResult> {
  let result: ApplyCompanySuppressionPortResult;
  try {
    result = await suppressions.applyCompanySuppression(command);
  } catch (error) {
    if (error instanceof LinkedInControlInventoryIncompleteError) throw error;
    return Object.freeze({ error: companySuppressionUnavailable, ok: false });
  }

  switch (result.outcome) {
    case "already_suppressed":
    case "created":
    case "identifiers_added":
    case "reactivated":
      return Object.freeze({
        ok: true,
        outcome: result.outcome,
        suppression: result.suppression,
      });
    case "actor_forbidden":
      return Object.freeze({ error: companySuppressionForbidden, ok: false });
    case "company_not_found":
      return Object.freeze({ error: companyNotFound, ok: false });
  }
}

/**
 * The CPL's manual add (V1-OUT-25). The Company's own `reason` stays `manual`;
 * whatever the CPL typed is kept as the suppression event's note, because the
 * enum is what the checks read and free text is what a human later needs.
 */
export async function addManualCompanySuppression(
  suppressions: Pick<CompanySuppressionPort, "applyCompanySuppression">,
  context: Readonly<{
    companyId: string;
    correlationId: string | null;
    memberId: string;
    occurredAt: Date | null;
  }>,
  intent: ManualSuppressionIntent,
): Promise<AddManualCompanySuppressionResult> {
  const evaluated = evaluateManualSuppressionIntent(intent);
  if (!evaluated.ok) {
    return Object.freeze({ error: evaluated.error, ok: false });
  }

  return applyCompanySuppression(suppressions, {
    actor: { kind: "member", memberId: context.memberId },
    companyId: context.companyId,
    correlationId: context.correlationId,
    displayName: evaluated.value.displayName,
    identifiers: evaluated.value.identifiers,
    occurredAt: context.occurredAt,
    personId: null,
    reason: "manual",
    reasonNote: evaluated.value.reasonNote,
    sourceId: null,
    sourceType: "manual_add",
  });
}

/**
 * The automatic company-wide cascade (V1-OUT-22). One provider-reported
 * complaint or one CPL-confirmed Not Interested suppresses the person for every role at that
 * Company through the same command, transaction, and cascade as a manual add —
 * there is no second, weaker path.
 */
export async function applyTriggeredCompanySuppression(
  suppressions: Pick<CompanySuppressionPort, "applyCompanySuppression">,
  trigger: CompanySuppressionTrigger,
): Promise<ApplyTriggeredSuppressionResult> {
  const evaluated = evaluateSuppressionSubject({
    displayName: trigger.displayName,
    email: trigger.email,
    linkedInUrl: trigger.linkedInUrl,
    personId: trigger.personId,
    reasonNote: trigger.reasonNote,
  });
  if (!evaluated.ok) {
    return Object.freeze({ error: evaluated.error, ok: false });
  }

  const common = {
    companyId: trigger.companyId,
    correlationId: trigger.correlationId,
    displayName: evaluated.value.displayName,
    identifiers: evaluated.value.identifiers,
    occurredAt: trigger.occurredAt,
    personId: evaluated.value.personId,
    reasonNote: evaluated.value.reasonNote,
  } as const;

  if (trigger.kind === "not_interested") {
    if (!isNonEmptyString(trigger.confirmedByMemberId)) {
      return Object.freeze({ error: suppressionTriggerRefused, ok: false });
    }
    return applyCompanySuppression(suppressions, {
      ...common,
      actor: { kind: "member", memberId: trigger.confirmedByMemberId },
      reason: "not_interested",
      sourceId: trigger.replyId,
      sourceType: "triage_not_interested",
    });
  }

  if (!isNonEmptyString(trigger.providerConnectionId)) {
    return Object.freeze({ error: suppressionTriggerRefused, ok: false });
  }
  return applyCompanySuppression(suppressions, {
    ...common,
    actor: {
      kind: "provider",
      providerConnectionId: trigger.providerConnectionId,
    },
    reason: "complaint",
    sourceId: trigger.deliveryEventId,
    sourceType: "provider_event",
  });
}

/**
 * Undo one suppression. This is the only way an entry stops blocking, and it
 * is always an explicit, attributed Member command — re-labelling a reply, or
 * any other inference, must never reach it.
 */
export async function revokeCompanySuppression(
  suppressions: Pick<CompanySuppressionPort, "revokeCompanySuppression">,
  command: Readonly<{
    companyId: string;
    correlationId: string | null;
    occurredAt: Date | null;
    reasonNote: unknown;
    revokedByMemberId: unknown;
    suppressionId: string;
  }>,
): Promise<RevokeCompanySuppressionResult> {
  const evaluated = evaluateSuppressionRevocation({
    reasonNote: command.reasonNote,
    revokedByMemberId: command.revokedByMemberId,
  });
  if (!evaluated.ok) {
    return Object.freeze({ error: evaluated.error, ok: false });
  }

  let result: RevokeCompanySuppressionPortResult;
  try {
    result = await suppressions.revokeCompanySuppression({
      companyId: command.companyId,
      correlationId: command.correlationId,
      occurredAt: command.occurredAt,
      reasonNote: evaluated.value.reasonNote,
      revokedByMemberId: evaluated.value.revokedByMemberId,
      suppressionId: command.suppressionId,
    });
  } catch {
    return Object.freeze({ error: companySuppressionUnavailable, ok: false });
  }

  switch (result.outcome) {
    case "already_revoked":
    case "revoked":
      return Object.freeze({ ok: true, outcome: result.outcome });
    case "actor_forbidden":
      return Object.freeze({ error: companySuppressionForbidden, ok: false });
    case "not_found":
      return Object.freeze({ error: suppressionNotFound, ok: false });
  }
}
