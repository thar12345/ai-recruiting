import { describe, expect, it, vi } from "vitest";

import type {
  ProviderCampaignSerialization,
  SendingLaunchSource,
} from "@provena/application";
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
const source: SendingLaunchSource = {
  mailboxEmail: "sender@example.test",
  day: {
    policyDay: "2026-09-09",
    timezone: "America/Toronto",
    from: "09:00",
    to: "17:00",
    totalDailyLimit: 10,
  },
  copy: {
    versionId: id(20),
    roleTitle: "Engineer",
    sender: {
      inboxId: id(6),
      firstName: "Asha",
      lastName: "Singh",
      title: "Talent Partner",
      companyName: "Synthetic Co",
    },
    steps: [
      {
        id: id(21),
        position: 1,
        dayOffset: 0,
        subject: "Synthetic role",
        body: "<p>Hello {first_name}.</p>",
      },
      {
        id: id(22),
        position: 2,
        dayOffset: 3,
        subject: null,
        body: "<p>Following up.</p>",
      },
    ],
  },
};
const serialization: ProviderCampaignSerialization = {
  serializerVersion: "sending-copy-v1",
  sourceVersionId: id(20),
  senderSnapshot: source.copy.sender,
  roleTitle: source.copy.roleTitle,
  sourceSteps: [
    { sourceStepId: id(21), position: 1, dayOffset: 0 },
    { sourceStepId: id(22), position: 2, dayOffset: 3 },
  ],
  sequences: [
    {
      steps: [
        {
          type: "email",
          delay: 3,
          delay_unit: "days",
          variants: [{ subject: "Synthetic role", body: "Hello" }],
        },
        {
          type: "email",
          delay: 0,
          delay_unit: "days",
          variants: [{ subject: "", body: "Following up" }],
        },
      ],
    },
  ],
  payloadSha256: "b".repeat(64),
};

describe("sending launch repository", () => {
  it("persists exact source-step evidence for every provider step", async () => {
    const execute = vi.fn<SendingLaunchQueryExecutor>().mockResolvedValue([
      {
        value: {
          outcome: "recorded",
          payloadSha256: serialization.payloadSha256,
          preparedRequestHash: "c".repeat(64),
        },
      },
    ]);

    await expect(
      createSendingLaunchRepository(execute).recordSendingLaunchSerialization({
        intent,
        source,
        serialization,
        preparedRequestHash: "c".repeat(64),
        correlationId: id(23),
      }),
    ).resolves.toMatchObject({ outcome: "recorded", intent });

    expect(JSON.parse(execute.mock.calls[0]?.[5] as string)).toEqual([
      {
        body: serialization.sequences[0].steps[0]!.variants[0].body,
        position: 1,
        providerDelay: 3,
        providerStep: "0_0_0",
        sourceStepId: id(21),
        sourcePosition: 1,
        subject: serialization.sequences[0].steps[0]!.variants[0].subject,
      },
      {
        body: serialization.sequences[0].steps[1]!.variants[0].body,
        position: 2,
        providerDelay: 0,
        providerStep: "0_1_0",
        sourceStepId: id(22),
        sourcePosition: 2,
        subject: serialization.sequences[0].steps[1]!.variants[0].subject,
      },
    ]);
  });

  it("refuses incomplete source-step evidence before writing", async () => {
    const execute = vi.fn<SendingLaunchQueryExecutor>();
    const incomplete: ProviderCampaignSerialization = {
      ...serialization,
      sourceSteps: serialization.sourceSteps.slice(0, 1),
    };

    await expect(
      createSendingLaunchRepository(execute).recordSendingLaunchSerialization({
        intent,
        source,
        serialization: incomplete,
        preparedRequestHash: "c".repeat(64),
        correlationId: id(23),
      }),
    ).rejects.toThrow("sending_launch_invalid_serialization_mapping");
    expect(execute).not.toHaveBeenCalled();
  });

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
