import { describe, expect, it } from "vitest";
import { parseCampaignExportSummary } from "../src/campaign-export-summary.ts";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const valid = {
  campaign: { awaitingCount: 120, exportableCount: 117 },
  batches: [
    { batchId: first, awaitingCount: 70, exportableCount: 69 },
    { batchId: second, awaitingCount: 50, exportableCount: 48 },
  ],
};

describe("whole-snapshot export summary", () => {
  it("keeps missing-URL people awaiting and permits other excluded LinkedIn-only members", () => {
    expect(parseCampaignExportSummary(valid, 130)).toEqual({
      kind: "available",
      value: valid,
    });
  });
  it("accepts an empty campaign and zero-work persisted batches", () => {
    const campaign = { awaitingCount: 0, exportableCount: 0 };
    expect(parseCampaignExportSummary({ campaign, batches: [] }, 0).kind).toBe(
      "available",
    );
    expect(
      parseCampaignExportSummary(
        { campaign, batches: [{ batchId: first, ...campaign }] },
        0,
      ).kind,
    ).toBe("available");
  });
  it.each([
    undefined,
    null,
    [],
    {},
    { ...valid, extra: true },
    { ...valid, campaign: null },
    { ...valid, batches: null },
    { ...valid, batches: [valid.batches[1], valid.batches[0]] },
    { ...valid, batches: [valid.batches[0], valid.batches[0]] },
    {
      ...valid,
      batches: valid.batches.map((batch) => ({
        ...batch,
        batchId: "not-an-id",
      })),
    },
    {
      ...valid,
      batches: valid.batches.map((batch) => ({ ...batch, extra: true })),
    },
    { ...valid, campaign: { awaitingCount: 119, exportableCount: 117 } },
    { ...valid, campaign: { awaitingCount: 120, exportableCount: 116 } },
  ])("keeps malformed optional evidence unavailable: %j", (value) => {
    expect(parseCampaignExportSummary(value, 130)).toEqual({
      kind: "unavailable",
    });
  });
  it.each([
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    "70",
    null,
  ])("refuses invalid counters at both levels: %j", (value) => {
    expect(
      parseCampaignExportSummary(
        { ...valid, campaign: { ...valid.campaign, awaitingCount: value } },
        130,
      ).kind,
    ).toBe("unavailable");
    expect(
      parseCampaignExportSummary(
        {
          ...valid,
          batches: [
            { ...valid.batches[0], exportableCount: value },
            valid.batches[1],
          ],
        },
        130,
      ).kind,
    ).toBe("unavailable");
  });
  it("cannot exceed the full LinkedIn-only population or put more file rows than awaiting people", () => {
    expect(parseCampaignExportSummary(valid, 119).kind).toBe("unavailable");
    expect(
      parseCampaignExportSummary(
        {
          campaign: { awaitingCount: 1, exportableCount: 2 },
          batches: [{ batchId: first, awaitingCount: 1, exportableCount: 2 }],
        },
        2,
      ).kind,
    ).toBe("unavailable");
  });
});
