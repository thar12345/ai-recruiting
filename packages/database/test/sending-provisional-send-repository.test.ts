import { describe, expect, it, vi } from "vitest";

import {
  createSendingProvisionalSendRepository,
  SendingProvisionalSendRepositoryError,
  type SendingProvisionalSendQueryExecutor,
} from "../src/sending-provisional-send-repository.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const messageId = "44444444-4444-4444-8444-444444444444";
const executionId = "55555555-5555-4555-8555-555555555555";
const occurredAt = new Date("2026-09-10T12:00:00.000Z");

function request() {
  return {
    evidence: [
      {
        bodyText: "<p>Hello Ada</p>",
        createdAt: new Date("2026-09-10T12:00:05.000Z"),
        externalMessageId: "message-1",
        mailboxAddress: "Sender@Example.test",
        occurredAt,
        providerCampaignId: "Campaign-1",
        providerResourceId: "resource-1",
        providerStep: "0_0_0",
        recipientAddress: "Lead@Example.test",
        subject: "A role",
      },
    ],
    maxAttributionCandidatesPerObservation: 50,
    maxCandidatesPerEvidence: 8,
    occurrenceToleranceMs: 60_000,
    providerConnectionId: connectionId,
  };
}

describe("sending provisional-send repository", () => {
  it("maps one exact, ordered candidate without leaking additional fields", async () => {
    const execute = vi
      .fn<SendingProvisionalSendQueryExecutor>()
      .mockResolvedValue([
        {
          value: {
            observation: {
              attributionCandidates: [
                {
                  bodyText: "<p>Hello Ada</p>",
                  campaignVersionId: versionId,
                  messageId,
                  providerStep: "0_0_0",
                  sequenceStepExecutionId: executionId,
                  subject: "A role",
                },
              ],
              boundExternalMessageId: null,
              mailboxAddress: "sender@example.test",
              observationId,
              occurredAt: occurredAt.toISOString(),
              providerCampaignId: "campaign-1",
              providerResourceId: "resource-1",
              recipientAddress: "lead@example.test",
            },
            providerResourceId: "resource-1",
            state: "candidate",
          },
        },
      ]);

    await expect(
      createSendingProvisionalSendRepository(execute).listRelevant(request()),
    ).resolves.toEqual([
      expect.objectContaining({
        observation: expect.objectContaining({
          providerResourceId: "resource-1",
        }),
        providerResourceId: "resource-1",
        state: "candidate",
      }),
    ]);
    expect(execute.mock.calls[0]?.[0].join("")).toContain(
      "private.list_relevant_provisional_sends_with_resource(",
    );
    const serialized = JSON.parse(String(execute.mock.calls[0]?.[2]));
    expect(serialized).toEqual([
      {
        bodyText: "<p>Hello Ada</p>",
        createdAt: "2026-09-10T12:00:05.000Z",
        externalMessageId: "message-1",
        mailboxAddress: "sender@example.test",
        occurredAt: occurredAt.toISOString(),
        providerCampaignId: "campaign-1",
        providerResourceId: "resource-1",
        providerStep: "0_0_0",
        recipientAddress: "lead@example.test",
        subject: "A role",
      },
    ]);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      connectionId,
      expect.any(String),
      8,
      50,
      60_000,
    ]);
  });

  it("preserves page order and closed replay/ambiguity states", async () => {
    const execute = vi
      .fn<SendingProvisionalSendQueryExecutor>()
      .mockResolvedValue([
        {
          value: {
            externalMessageId: "message-1",
            observationId,
            providerResourceId: "resource-1",
            state: "already_consumed",
          },
        },
        {
          value: {
            providerResourceId: "resource-2",
            state: "unobserved",
          },
        },
        {
          value: {
            providerResourceId: "resource-3",
            state: "evidence_conflict",
          },
        },
      ]);
    const input = request();
    await expect(
      createSendingProvisionalSendRepository(execute).listRelevant({
        ...input,
        evidence: [
          ...input.evidence,
          { ...input.evidence[0]!, providerResourceId: "resource-2" },
          { ...input.evidence[0]!, providerResourceId: "resource-3" },
        ],
      }),
    ).resolves.toEqual([
      expect.objectContaining({ state: "already_consumed" }),
      expect.objectContaining({ state: "unobserved" }),
      expect.objectContaining({ state: "evidence_conflict" }),
    ]);
  });

  it("fails before SQL for unbounded or duplicate evidence", async () => {
    const execute = vi.fn<SendingProvisionalSendQueryExecutor>();
    const repository = createSendingProvisionalSendRepository(execute);
    const input = request();
    await expect(
      repository.listRelevant({
        ...input,
        evidence: [input.evidence[0]!, input.evidence[0]!],
      }),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
    await expect(
      repository.listRelevant({ ...input, maxCandidatesPerEvidence: 9 }),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects incomplete, reordered, or private-extra database output", async () => {
    const repositoryFor = (value: unknown) =>
      createSendingProvisionalSendRepository(
        vi.fn<SendingProvisionalSendQueryExecutor>().mockResolvedValue(value),
      );
    await expect(
      repositoryFor([]).listRelevant(request()),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
    await expect(
      repositoryFor([
        {
          value: {
            bodyText: "private",
            providerResourceId: "resource-1",
            state: "unobserved",
          },
        },
      ]).listRelevant(request()),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
    await expect(
      repositoryFor([
        {
          value: {
            providerResourceId: "different-resource",
            state: "unobserved",
          },
        },
      ]).listRelevant(request()),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
  });

  it("requires the candidate's provider email id, which may be absent but never omitted", async () => {
    const candidate = (observationExtras: Record<string, unknown>) =>
      createSendingProvisionalSendRepository(
        vi.fn<SendingProvisionalSendQueryExecutor>().mockResolvedValue([
          {
            value: {
              observation: {
                attributionCandidates: [],
                boundExternalMessageId: null,
                mailboxAddress: "sender@example.test",
                observationId,
                occurredAt: occurredAt.toISOString(),
                providerCampaignId: "campaign-1",
                recipientAddress: "lead@example.test",
                ...observationExtras,
              },
              providerResourceId: "resource-1",
              state: "candidate",
            },
          },
        ]),
      ).listRelevant(request());

    await expect(candidate({ providerResourceId: null })).resolves.toEqual([
      expect.objectContaining({
        observation: expect.objectContaining({ providerResourceId: null }),
      }),
    ]);
    await expect(candidate({})).rejects.toBeInstanceOf(
      SendingProvisionalSendRepositoryError,
    );
    await expect(
      candidate({ providerResourceId: " resource-1" }),
    ).rejects.toBeInstanceOf(SendingProvisionalSendRepositoryError);
  });
});
