import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentUuid,
} from "../enrichment-values.ts";

export const releaseMemberOutcomes = Object.freeze([
  "invalid_request",
  "not_found",
  "role_not_found",
  "campaign_not_live",
  "role_brain_not_approved",
  "client_review_required",
  "mailbox_not_releasable",
  "day_not_authorized",
  "outside_window",
  "day_evidence_incomplete",
  "copy_not_serialized",
  "no_capacity",
  "send_check_unavailable",
  "nothing_released",
  "released",
  "replayed",
  "request_conflict",
] as const);

export type ReleaseMemberOutcome = (typeof releaseMemberOutcomes)[number];

export type ReleaseMembersCommand = Readonly<{
  sendingInboxId: string;
  providerCampaignId: string;
  candidateMemberIds: readonly string[];
  runId: string;
  slotKey: string;
  correlationId: string;
}>;

export type ReleaseMembersResult = Readonly<{
  outcome: ReleaseMemberOutcome | "unavailable";
  batchId: string | null;
  releasedCount: number | null;
  excluded: Readonly<{
    schemaVersion: 1;
    excluded: readonly Readonly<{ membershipId: string; reason: string }>[];
  }> | null;
  ledgerDay: string | null;
}>;

export interface SequenceReleaseStore {
  releaseMembers(command: ReleaseMembersCommand): Promise<ReleaseMembersResult>;
}

function parseExcluded(
  input: unknown,
): ReleaseMembersResult["excluded"] | undefined {
  if (input === null) return null;
  if (
    !enrichmentRecord(input, ["schemaVersion", "excluded"]) ||
    input.schemaVersion !== 1 ||
    !Array.isArray(input.excluded)
  )
    return undefined;
  const excluded: Array<Readonly<{ membershipId: string; reason: string }>> =
    [];
  for (const item of input.excluded) {
    if (
      !enrichmentRecord(item, ["membershipId", "reason"]) ||
      !enrichmentUuid(item.membershipId) ||
      typeof item.reason !== "string" ||
      !/^[a-z0-9][a-z0-9_]{0,63}$/u.test(item.reason)
    )
      return undefined;
    excluded.push(
      Object.freeze({ membershipId: item.membershipId, reason: item.reason }),
    );
  }
  return Object.freeze({
    schemaVersion: 1 as const,
    excluded: Object.freeze(excluded),
  });
}

export function parseReleaseMembersCommand(
  input: unknown,
): ReleaseMembersCommand | null {
  if (
    !enrichmentRecord(input, [
      "sendingInboxId",
      "providerCampaignId",
      "candidateMemberIds",
      "runId",
      "slotKey",
      "correlationId",
    ]) ||
    !enrichmentUuid(input.sendingInboxId) ||
    !enrichmentUuid(input.providerCampaignId) ||
    !Array.isArray(input.candidateMemberIds) ||
    input.candidateMemberIds.length < 1 ||
    input.candidateMemberIds.length > 500 ||
    !input.candidateMemberIds.every(enrichmentUuid) ||
    new Set(input.candidateMemberIds).size !==
      input.candidateMemberIds.length ||
    !enrichmentUuid(input.runId) ||
    typeof input.slotKey !== "string" ||
    input.slotKey.trim() === "" ||
    input.slotKey.length > 64 ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  return Object.freeze({
    sendingInboxId: input.sendingInboxId,
    providerCampaignId: input.providerCampaignId,
    candidateMemberIds: Object.freeze([...input.candidateMemberIds]),
    runId: input.runId,
    slotKey: input.slotKey,
    correlationId: input.correlationId,
  });
}

export function parseReleaseMembersResult(
  input: unknown,
): ReleaseMembersResult | null {
  if (
    !enrichmentRecord(input, [
      "outcome",
      "batchId",
      "releasedCount",
      "excluded",
      "ledgerDay",
    ]) ||
    !enrichmentEnum(input.outcome, releaseMemberOutcomes) ||
    !(input.batchId === null || enrichmentUuid(input.batchId)) ||
    !(input.releasedCount === null || enrichmentNatural(input.releasedCount)) ||
    !(
      input.ledgerDay === null ||
      (typeof input.ledgerDay === "string" &&
        /^\d{4}-\d{2}-\d{2}$/u.test(input.ledgerDay))
    )
  )
    return null;
  const excluded = parseExcluded(input.excluded);
  if (excluded === undefined) return null;
  if (
    (["released", "replayed"] as const).includes(
      input.outcome as "released" | "replayed",
    )
      ? input.batchId === null ||
        input.releasedCount === null ||
        excluded === null ||
        input.ledgerDay === null
      : input.batchId !== null
  )
    return null;
  return Object.freeze({
    outcome: input.outcome,
    batchId: input.batchId,
    releasedCount: input.releasedCount,
    excluded,
    ledgerDay: input.ledgerDay as string | null,
  });
}

/** A lost response may follow a committed batch, so the caller reuses the same run and slot. */
export async function releaseSequenceMembers(
  store: SequenceReleaseStore,
  input: unknown,
): Promise<ReleaseMembersResult> {
  const command = parseReleaseMembersCommand(input);
  if (command === null)
    return {
      outcome: "invalid_request",
      batchId: null,
      releasedCount: null,
      excluded: null,
      ledgerDay: null,
    };
  try {
    const result = parseReleaseMembersResult(
      await store.releaseMembers(command),
    );
    return (
      result ?? {
        outcome: "unavailable",
        batchId: null,
        releasedCount: null,
        excluded: null,
        ledgerDay: null,
      }
    );
  } catch {
    return {
      outcome: "unavailable",
      batchId: null,
      releasedCount: null,
      excluded: null,
      ledgerDay: null,
    };
  }
}
