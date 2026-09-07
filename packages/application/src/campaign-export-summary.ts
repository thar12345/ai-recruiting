import type { CampaignMembersOptionalRead } from "./campaign-members.ts";

export type CampaignExportCounts = Readonly<{
  /** Awaiting includes people who currently lack a LinkedIn URL. */
  awaitingCount: number;
  exportableCount: number;
}>;
export type CampaignExportSummary = Readonly<{
  campaign: CampaignExportCounts;
  batches: readonly (CampaignExportCounts & Readonly<{ batchId: string }>)[];
}>;

function record(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join("\n") === [...keys].sort().join("\n")
  );
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function counts(value: unknown): CampaignExportCounts | null {
  if (
    !record(value, ["awaitingCount", "exportableCount"]) ||
    !natural(value.awaitingCount) ||
    !natural(value.exportableCount) ||
    value.exportableCount > value.awaitingCount
  )
    return null;
  return Object.freeze({
    awaitingCount: value.awaitingCount,
    exportableCount: value.exportableCount,
  });
}

/** Optional M6 operands fail independently of the protected Members base read. */
export function parseCampaignExportSummary(
  value: unknown,
  linkedinOnlyCount: number,
): CampaignMembersOptionalRead<CampaignExportSummary> {
  const unavailable = { kind: "unavailable" } as const;
  if (
    !record(value, ["campaign", "batches"]) ||
    !natural(linkedinOnlyCount) ||
    !Array.isArray(value.batches)
  )
    return unavailable;
  const campaign = counts(value.campaign);
  if (campaign === null || campaign.awaitingCount > linkedinOnlyCount)
    return unavailable;
  const batches: (CampaignExportCounts & Readonly<{ batchId: string }>)[] = [];
  let previousId = "";
  let awaiting = 0;
  let exportable = 0;
  for (const valueBatch of value.batches) {
    if (
      !record(valueBatch, ["batchId", "awaitingCount", "exportableCount"]) ||
      typeof valueBatch.batchId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
        valueBatch.batchId,
      ) ||
      valueBatch.batchId <= previousId
    )
      return unavailable;
    const batchCounts = counts({
      awaitingCount: valueBatch.awaitingCount,
      exportableCount: valueBatch.exportableCount,
    });
    if (batchCounts === null) return unavailable;
    previousId = valueBatch.batchId;
    awaiting += batchCounts.awaitingCount;
    exportable += batchCounts.exportableCount;
    if (!natural(awaiting) || !natural(exportable)) return unavailable;
    batches.push(
      Object.freeze({ batchId: valueBatch.batchId, ...batchCounts }),
    );
  }
  if (
    awaiting !== campaign.awaitingCount ||
    exportable !== campaign.exportableCount
  )
    return unavailable;
  return Object.freeze({
    kind: "available",
    value: Object.freeze({ campaign, batches: Object.freeze(batches) }),
  });
}
