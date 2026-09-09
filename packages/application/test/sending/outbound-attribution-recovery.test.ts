import type { OutboundEvidenceRecord } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  maxAttributionCandidatesPerObservation,
  maxProvisionalCandidatesPerEvidence,
  settleOutboundAttribution,
  type OutboundEvidenceAcknowledgementPort,
  type ProvisionalEvidenceLookup,
  type ProvisionalSendObservation,
  type SendingFactStore,
} from "../../src/index.ts";

const now = new Date("2026-09-16T12:00:00Z");
const occurredAt = new Date("2026-09-16T09:00:00Z");

const evidence = (
  overrides: Partial<OutboundEvidenceRecord> = {},
): OutboundEvidenceRecord => ({
  bodyText: "Hello Ada",
  createdAt: new Date("2026-09-16T09:00:02Z"),
  externalMessageId: "message-1",
  mailboxAddress: "sender@example.com",
  occurredAt,
  providerCampaignId: "campaign-1",
  providerResourceId: "email-resource-1",
  providerStep: "0_0_0",
  recipientAddress: "candidate@example.com",
  subject: "A role",
  ...overrides,
});

const observation = (
  overrides: Partial<ProvisionalSendObservation> = {},
): ProvisionalSendObservation => ({
  attributionCandidates: [
    {
      bodyText: "Hello Ada",
      campaignVersionId: "version-1",
      messageId: "local-message-1",
      providerStep: "0_0_0",
      sequenceStepExecutionId: "execution-1",
      subject: "A role",
    },
  ],
  boundExternalMessageId: null,
  mailboxAddress: "sender@example.com",
  observationId: "observation-1",
  occurredAt,
  providerCampaignId: "campaign-1",
  recipientAddress: "candidate@example.com",
  ...overrides,
});

function run(
  items: readonly OutboundEvidenceRecord[],
  lookups: readonly ProvisionalEvidenceLookup[],
  options: Readonly<{
    acknowledge?: OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"];
    settle?: SendingFactStore["settleAttribution"];
  }> = {},
) {
  const acknowledgeEvidence = vi.fn(
    options.acknowledge ??
      (async (request) =>
        request.disposition === "attributed"
          ? { outcome: "acknowledged" as const }
          : { outcome: "failed" as const }),
  );
  const settleAttribution = vi.fn(
    options.settle ?? (async () => ({ outcome: "settled" as const })),
  );
  const result = settleOutboundAttribution(
    {
      evidence: { acknowledgeEvidence },
      history: {
        listOutbound: async () => ({
          items,
          nextCursor: "next",
          pagination: "more",
        }),
      },
      provisional: { listRelevant: async () => lookups },
      store: { settleAttribution } as unknown as SendingFactStore,
    },
    {
      createdFrom: new Date("2026-09-01T00:00:00Z"),
      createdThrough: now,
      cursor: null,
      pageSize: 50,
      previousCursors: [],
      providerConnectionId: "connection-1",
      settledAt: now,
    },
  );
  return { acknowledgeEvidence, result, settleAttribution };
}

describe("outbound attribution recovery contract", () => {
  it("advances after a crash when fresh lookup proves the resource already consumed", async () => {
    const row = evidence();
    const execution = run(
      [row],
      [
        {
          externalMessageId: row.externalMessageId,
          observationId: "observation-1",
          providerResourceId: row.providerResourceId,
          state: "already_consumed",
        },
      ],
    );

    await expect(execution.result).resolves.toMatchObject({
      pageReadyToCommit: true,
      unobservedEvidence: [],
    });
    expect(execution.settleAttribution).not.toHaveBeenCalled();
    expect(execution.acknowledgeEvidence).not.toHaveBeenCalled();
  });

  it("supports callback-first settlement followed by crash-safe replay", async () => {
    const row = evidence();
    const first = run(
      [row],
      [
        {
          observation: observation(),
          providerResourceId: row.providerResourceId,
          state: "candidate",
        },
      ],
    );
    await expect(first.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
    expect(first.settleAttribution).toHaveBeenCalledOnce();

    const replay = run(
      [row],
      [
        {
          externalMessageId: row.externalMessageId,
          observationId: "observation-1",
          providerResourceId: row.providerResourceId,
          state: "already_consumed",
        },
      ],
    );
    await expect(replay.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
    expect(replay.settleAttribution).not.toHaveBeenCalled();
  });

  it("advances an unresolved row only after durable exact-evidence acknowledgement", async () => {
    const row = evidence();
    const pending = run(
      [row],
      [{ providerResourceId: row.providerResourceId, state: "unobserved" }],
    );
    await expect(pending.result).resolves.toMatchObject({
      pageReadyToCommit: false,
    });

    const persisted = run(
      [row],
      [{ providerResourceId: row.providerResourceId, state: "unobserved" }],
      { acknowledge: async () => ({ outcome: "acknowledged" }) },
    );
    await expect(persisted.result).resolves.toMatchObject({
      pageReadyToCommit: true,
      unobservedEvidence: [row],
    });
    expect(persisted.acknowledgeEvidence).toHaveBeenCalledWith({
      acknowledgedAt: now,
      disposition: "unresolved",
      evidence: row,
      observationIds: [],
      providerConnectionId: "connection-1",
      reasonCode: "send_callback_unobserved",
    });
  });

  it("supports poll-first acknowledgement followed by callback-safe consumed replay", async () => {
    const row = evidence();
    const first = run(
      [row],
      [{ providerResourceId: row.providerResourceId, state: "unobserved" }],
      { acknowledge: async () => ({ outcome: "acknowledged" }) },
    );
    await expect(first.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });

    const replay = run(
      [row],
      [
        {
          externalMessageId: row.externalMessageId,
          observationId: "reconcile-observation-1",
          providerResourceId: row.providerResourceId,
          state: "already_consumed",
        },
      ],
    );
    await expect(replay.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
    expect(replay.settleAttribution).not.toHaveBeenCalled();
    expect(replay.acknowledgeEvidence).not.toHaveBeenCalled();
  });

  it.each(["ambiguous", "overflow"] as const)(
    "keeps %s bounded and recoverable through acknowledgement",
    async (state) => {
      const row = evidence();
      const lookup: ProvisionalEvidenceLookup =
        state === "ambiguous"
          ? {
              observationIds: ["observation-1", "observation-2"],
              providerResourceId: row.providerResourceId,
              state,
            }
          : {
              matchedCountAtLeast: maxProvisionalCandidatesPerEvidence + 1,
              providerResourceId: row.providerResourceId,
              state,
            };
      const execution = run([row], [lookup], {
        acknowledge: async () => ({ outcome: "already_acknowledged" }),
      });

      await expect(execution.result).resolves.toMatchObject({
        pageReadyToCommit: true,
      });
      expect(execution.acknowledgeEvidence).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode: `provisional_lookup_${state}` }),
      );
    },
  );

  it("rejects contradictory duplicate message ids without collapsing resources", async () => {
    const first = evidence();
    const second = evidence({
      bodyText: "Contradictory body",
      providerResourceId: "email-resource-2",
    });
    const execution = run(
      [first, second],
      [
        {
          observation: observation(),
          providerResourceId: first.providerResourceId,
          state: "candidate",
        },
        { providerResourceId: second.providerResourceId, state: "unobserved" },
      ],
      { acknowledge: async () => ({ outcome: "acknowledged" }) },
    );

    await expect(execution.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
    expect(execution.settleAttribution).not.toHaveBeenCalled();
    expect(execution.acknowledgeEvidence).toHaveBeenCalledTimes(2);
    expect(
      execution.acknowledgeEvidence.mock.calls.map(
        ([request]) => request.evidence.providerResourceId,
      ),
    ).toEqual(["email-resource-1", "email-resource-2"]);
    expect(
      execution.acknowledgeEvidence.mock.calls.every(
        ([request]) =>
          request.reasonCode === "contradictory_external_message_id",
      ),
    ).toBe(true);
  });

  it("consumes identical duplicate message ids per provider resource", async () => {
    const first = evidence();
    const second = evidence({ providerResourceId: "email-resource-2" });
    const execution = run(
      [first, second],
      [first, second].map((row, index) => ({
        externalMessageId: row.externalMessageId,
        observationId: `observation-${index + 1}`,
        providerResourceId: row.providerResourceId,
        state: "already_consumed" as const,
      })),
    );
    await expect(execution.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
  });

  it("refuses malformed lookup coverage rather than losing a resource", async () => {
    const row = evidence();
    await expect(run([row], []).result).rejects.toThrow(
      "outbound_provisional_lookup_incomplete",
    );
    await expect(
      run(
        [row],
        [
          { providerResourceId: row.providerResourceId, state: "unobserved" },
          { providerResourceId: row.providerResourceId, state: "unobserved" },
        ],
      ).result,
    ).rejects.toThrow("outbound_provisional_lookup_invalid");

    await expect(
      run(
        [row],
        [
          {
            observation: observation({
              attributionCandidates: Array.from(
                { length: maxAttributionCandidatesPerObservation + 1 },
                (_, index) => ({
                  bodyText: `Body ${index}`,
                  campaignVersionId: `version-${index}`,
                  messageId: `message-${index}`,
                  providerStep: `step-${index}`,
                  sequenceStepExecutionId: `execution-${index}`,
                  subject: `Subject ${index}`,
                }),
              ),
            }),
            providerResourceId: row.providerResourceId,
            state: "candidate",
          },
        ],
      ).result,
    ).rejects.toThrow("outbound_provisional_lookup_invalid");
  });

  it("refuses duplicate provider resource ids before settlement", async () => {
    const row = evidence();
    await expect(run([row, row], []).result).rejects.toThrow(
      "outbound_history_duplicate_resource_id",
    );
  });
});
