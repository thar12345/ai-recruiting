import { describe, expect, it, vi } from "vitest";
import {
  createCampaignSendingStateRepository,
  type CampaignSendingStateQueryExecutor,
} from "../src/campaign-sending-state-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = { actorMemberId: id(1), actorAuthUserId: id(2), roleId: id(3) };

describe("campaign Sending state repository", () => {
  it("uses one protected active-pair Role read", async () => {
    const execute = vi.fn<CampaignSendingStateQueryExecutor>(async () => [
      {
        result: {
          outcome: "loaded",
          roleId: id(3),
          campaignId: null,
          campaignStatus: null,
          currentVersionId: null,
          launchedVersionId: null,
          observedAt: "2026-09-10T12:00:00.000Z",
          sendingApprovalRecorded: true,
          providerCampaigns: [],
        },
      },
    ]);
    await expect(
      createCampaignSendingStateRepository(execute).loadCampaignSendingState(
        query,
      ),
    ).resolves.toMatchObject({
      kind: "available",
      value: { roleId: id(3), providerCampaigns: [] },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id(1), id(2), id(3)]);
    expect(execute.mock.calls[0]?.[0].join("?")).toMatch(
      /private\.load_campaign_sending_state_v3\(/u,
    );
  });

  it("returns unavailable without SQL for an invalid scope", async () => {
    const execute = vi.fn();
    await expect(
      createCampaignSendingStateRepository(execute).loadCampaignSendingState({
        ...query,
        roleId: "bad",
      }),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails closed for SQL and malformed payloads", async () => {
    await expect(
      createCampaignSendingStateRepository(
        vi.fn(async () => {
          throw new Error("private");
        }),
      ).loadCampaignSendingState(query),
    ).resolves.toEqual({ kind: "unavailable" });
    await expect(
      createCampaignSendingStateRepository(
        vi.fn(async () => [{ result: { outcome: "loaded" } }]),
      ).loadCampaignSendingState(query),
    ).resolves.toEqual({ kind: "unavailable" });
  });
});
