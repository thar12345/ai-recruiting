import type { ReadyPoolMember } from "@provena/application";
import type { CampaignPublicationRequest } from "@provena/domain";
import {
  toPublishReadyPool,
  type PublishCandidate,
} from "@/features/outreach/publish-selection-state";

export const publishRoleId = "00000000-0000-4000-8000-000000000501";
export const publishBatchId = "00000000-0000-4000-8000-000000000502";
export const publishVersionId = "00000000-0000-4000-8000-000000000503";
export function candidateId(index: number): string {
  return `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}
export function readyCandidate(
  index: number,
  overrides: Partial<ReadyPoolMember> = {},
): ReadyPoolMember {
  return {
    candidacyId: candidateId(index),
    personId: candidateId(index + 10000),
    fullName: `Synthetic candidate ${index}`,
    currentTitle: "Engineer",
    currentCompanyName: "Synthetic Company",
    currentTier: 2,
    currentRankingReason: "Synthetic reason from the Ready pool",
    origin: "sourcing",
    scoringComplete: true,
    updatedAt: new Date("2026-09-07T10:00:00Z"),
    suppression: null,
    otherRoleTitle: null,
    ...overrides,
  };
}
export function candidate(
  index: number,
  overrides: Partial<PublishCandidate> = {},
): PublishCandidate {
  const pool = toPublishReadyPool({
    outcome: "loaded",
    rows: [readyCandidate(index)],
  });
  if (pool.outcome !== "loaded" || pool.rows[0] === undefined)
    throw new Error("Invalid synthetic candidate");
  return { ...pool.rows[0], ...overrides };
}
export function published(request: CampaignPublicationRequest) {
  return {
    outcome: "published" as const,
    batchId: publishBatchId,
    campaignVersionId: publishVersionId,
    publishedCount: request.candidacyIds.length,
    exclusions: { schemaVersion: 1 as const, excluded: [] },
  };
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}
