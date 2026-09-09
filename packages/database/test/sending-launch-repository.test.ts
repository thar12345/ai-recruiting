import { describe, expect, it, vi } from "vitest";

import type { SendingControlIntent } from "@provena/domain";

import {
  createSendingLaunchRepository,
  type SendingLaunchQueryExecutor,
} from "../src/sending-launch-repository.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const intent: SendingControlIntent = {
  requestId: id(1),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 1,
  desiredGeneration: 1,
  subject: {
    kind: "provider_campaign_transition",
    id: id(8),
    transitionKind: "launch",
  },
  operation: "create",
  requestHash: "a".repeat(64),
};

describe("sending launch repository", () => {
  it("reconstructs a completed receipt from the protected reader aliases", async () => {
    const acquiredAt = new Date("2026-09-08T12:00:00.000Z");
    const expiresAt = new Date("2026-09-08T12:02:00.000Z");
    const execute = vi
      .fn<SendingLaunchQueryExecutor>()
      .mockResolvedValueOnce([{ outcome: "completed" }])
      .mockResolvedValueOnce([
        {
          resolution: "confirmed",
          projection: "current",
          external_id: "campaign-1",
          reason: "readback",
          owner_token: id(9),
          owner_generation: 2n,
          effect_token: id(10),
          effect_generation: 3n,
          acquired_at: acquiredAt,
          expires_at: expiresAt,
        },
      ]);

    await expect(
      createSendingLaunchRepository(execute).claimSendingLaunchControl({
        intent,
        correlationId: id(11),
      }),
    ).resolves.toEqual({
      outcome: "completed",
      receipt: {
        intent,
        fence: {
          ownerToken: id(9),
          ownerGeneration: 2,
          effectToken: id(10),
          effectGeneration: 3,
          acquiredAt: acquiredAt.valueOf(),
          expiresAt: expiresAt.valueOf(),
        },
        observation: {
          resolution: "confirmed",
          externalId: "campaign-1",
          reason: "readback",
        },
        projection: "current",
      },
    });
    expect(execute.mock.calls[1]?.[0].join("$")).toContain(
      "private.read_completed_sending_launch_control(",
    );
  });
});
