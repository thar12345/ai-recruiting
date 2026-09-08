import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";

export type InvalidateContactMethodForBounceCommand = Readonly<{
  contactMethodId: string;
  campaignMembershipId: string;
  observedAt: string;
  deliveryEventId: string;
  correlationId: string;
}>;

export type ContactBounceApplication = Readonly<{
  /** Every outcome applies the global contact fact; only invalidated blocks the named member. */
  outcome:
    | "invalidated"
    | "already_terminal"
    | "selection_mismatch"
    | "status_conflict";
  replayed: boolean;
  applicationId: string;
  contactMethodId: string;
  campaignMembershipId: string;
  deliveryEventId: string;
  observedAt: string;
  /** First stored invalidation time, which an older, later-arriving observation cannot rewind. */
  invalidatedAt: string;
  appliedAt: string;
  blockedOtherEligibleCount: number;
  untouchedEnrolledCount: number;
}>;

export type ContactInvalidationResult =
  | ContactBounceApplication
  | Readonly<{ outcome: "not_found" | "invalid_request" | "unavailable" }>;

/** Worker-only M7 boundary. A command's IDs are references, never proof of a hard bounce. */
export interface ContactInvalidationStore {
  /**
   * Reload persisted Sending delivery evidence and prove its message/contact/member
   * association. Under Person -> contact -> sorted affected membership locks,
   * invalidate the contact once, apply this named observation independently, block
   * other eligible selections, then append the receipt and redacted audit atomically.
   * Other enrolled selections remain untouched. No ancestor locks, suppression,
   * alternative contact selection, provider request or attempt write is permitted.
   * Exact (delivery, membership, contact) replay returns the original result/counts
   * with replayed=true and no second audit, even if the current selection changed.
   * A different observation must still evaluate the named membership after a prior
   * global invalidation. Completed stays completed; mismatches/conflicts are audited.
   */
  invalidateContactMethodForBounce(
    command: InvalidateContactMethodForBounceCommand,
  ): Promise<ContactInvalidationResult>;
}

export function parseInvalidateContactMethodForBounceCommand(
  input: unknown,
): InvalidateContactMethodForBounceCommand | null {
  if (
    !enrichmentRecord(input, [
      "contactMethodId",
      "campaignMembershipId",
      "observedAt",
      "deliveryEventId",
      "correlationId",
    ]) ||
    !enrichmentUuid(input.contactMethodId) ||
    !enrichmentUuid(input.campaignMembershipId) ||
    !enrichmentTimestamp(input.observedAt) ||
    !enrichmentUuid(input.deliveryEventId) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  return Object.freeze({
    contactMethodId: input.contactMethodId,
    campaignMembershipId: input.campaignMembershipId,
    observedAt: input.observedAt,
    deliveryEventId: input.deliveryEventId,
    correlationId: input.correlationId,
  });
}

export function parseContactInvalidationResult(
  input: unknown,
): ContactInvalidationResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "not_found",
      "invalid_request",
      "unavailable",
    ])
  )
    return Object.freeze({ outcome: input.outcome });
  if (
    !enrichmentRecord(input, [
      "outcome",
      "replayed",
      "applicationId",
      "contactMethodId",
      "campaignMembershipId",
      "deliveryEventId",
      "observedAt",
      "invalidatedAt",
      "appliedAt",
      "blockedOtherEligibleCount",
      "untouchedEnrolledCount",
    ]) ||
    !enrichmentEnum(input.outcome, [
      "invalidated",
      "already_terminal",
      "selection_mismatch",
      "status_conflict",
    ]) ||
    typeof input.replayed !== "boolean" ||
    !enrichmentUuid(input.applicationId) ||
    !enrichmentUuid(input.contactMethodId) ||
    !enrichmentUuid(input.campaignMembershipId) ||
    !enrichmentUuid(input.deliveryEventId) ||
    !enrichmentTimestamp(input.observedAt) ||
    !enrichmentTimestamp(input.invalidatedAt) ||
    !enrichmentTimestamp(input.appliedAt) ||
    !enrichmentNatural(input.blockedOtherEligibleCount) ||
    !enrichmentNatural(input.untouchedEnrolledCount)
  )
    return null;
  return Object.freeze({
    outcome: input.outcome,
    replayed: input.replayed,
    applicationId: input.applicationId,
    contactMethodId: input.contactMethodId,
    campaignMembershipId: input.campaignMembershipId,
    deliveryEventId: input.deliveryEventId,
    observedAt: input.observedAt,
    invalidatedAt: input.invalidatedAt,
    appliedAt: input.appliedAt,
    blockedOtherEligibleCount: input.blockedOtherEligibleCount,
    untouchedEnrolledCount: input.untouchedEnrolledCount,
  });
}

/** No retry here: an unavailable response may follow a committed receipt. Reuse the same evidence IDs. */
export async function invalidateContactMethodForBounce(
  store: ContactInvalidationStore,
  input: unknown,
): Promise<ContactInvalidationResult> {
  const command = parseInvalidateContactMethodForBounceCommand(input);
  if (command === null) return { outcome: "invalid_request" };
  try {
    const result = parseContactInvalidationResult(
      await store.invalidateContactMethodForBounce(command),
    );
    if (
      result === null ||
      ("applicationId" in result &&
        (result.contactMethodId !== command.contactMethodId ||
          result.campaignMembershipId !== command.campaignMembershipId ||
          result.deliveryEventId !== command.deliveryEventId ||
          result.observedAt !== command.observedAt))
    )
      return { outcome: "unavailable" };
    return result;
  } catch {
    return { outcome: "unavailable" };
  }
}
