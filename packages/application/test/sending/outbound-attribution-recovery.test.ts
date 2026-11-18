import type { OutboundEvidenceRecord } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createOutboundAttributionHistoryPageProcessor,
  maxAttributionCandidatesPerObservation,
  maxProvisionalCandidatesPerEvidence,
  OutboundHistoryRateLimitError,
  settleOutboundAttribution,
  type OutboundEvidenceAcknowledgementPort,
  type OutboundHistoryPort,
  type ProvisionalEvidenceLookup,
  type ProvisionalSendObservation,
  type SendingFactStore,
  type SendingHistoryResourceClaim,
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
  providerResourceId: null,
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
  it.each([
    ["<p>Hello Ada</p>", "<p>Hello\r\n   Ada</p>"],
    ["<p>Hello\u00a0Ada</p>", "<p>Hello Ada</p>"],
  ])(
    "settles the sent copy after provider text-space conversion: %j",
    async (approvedBody, returnedBody) => {
      const sent = evidence({ bodyText: returnedBody });
      const expected = observation();
      const test = run(
        [sent],
        [
          {
            state: "candidate",
            providerResourceId: sent.providerResourceId,
            observation: {
              ...expected,
              attributionCandidates: expected.attributionCandidates.map(
                (candidate) => ({
                  ...candidate,
                  bodyText: approvedBody,
                }),
              ),
            },
          },
        ],
      );
      const result = await test.result;
      expect(result.settlements).toEqual([
        {
          observationId: expected.observationId,
          outcome: "bound",
          reasonCode: null,
        },
      ]);
      expect(test.settleAttribution).toHaveBeenCalledWith(
        expect.objectContaining({ sentBodyText: sent.bodyText }),
      );
    },
  );

  it.each(["<p>Hello  Ada</p>", "<p>Hello\u00a0Ada</p>"])(
    "refuses ambiguous execution candidates after normalization: %j",
    async (otherBody) => {
      const sent = evidence({ bodyText: "<p>Hello\r\n Ada</p>" });
      const expected = observation();
      const candidate = expected.attributionCandidates[0]!;
      const test = run(
        [sent],
        [
          {
            state: "candidate",
            providerResourceId: sent.providerResourceId,
            observation: {
              ...expected,
              attributionCandidates: [
                { ...candidate, bodyText: "<p>Hello Ada</p>" },
                {
                  ...candidate,
                  bodyText: otherBody,
                  sequenceStepExecutionId: "execution-2",
                },
              ],
            },
          },
        ],
      );
      const result = await test.result;
      expect(result.settlements[0]?.reasonCode).toBe(
        "execution_evidence_ambiguous",
      );
      expect(test.settleAttribution).not.toHaveBeenCalled();
    },
  );

  it("binds a callback delivered minutes late by the provider email id it named", async () => {
    const sent = evidence();
    const late = observation({
      occurredAt: new Date(occurredAt.getTime() + 278_000),
      providerResourceId: sent.providerResourceId,
    });
    const test = run(
      [sent],
      [
        {
          state: "candidate",
          providerResourceId: sent.providerResourceId,
          observation: late,
        },
      ],
    );
    const result = await test.result;
    expect(result.settlements).toEqual([
      { observationId: late.observationId, outcome: "bound", reasonCode: null },
    ]);
    expect(test.acknowledgeEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        disposition: "attributed",
        observationIds: [late.observationId],
      }),
    );
  });

  it("keeps a late callback without an email id unresolved", async () => {
    const sent = evidence();
    const late = observation({
      occurredAt: new Date(occurredAt.getTime() + 278_000),
    });
    const test = run(
      [sent],
      [
        {
          state: "candidate",
          providerResourceId: sent.providerResourceId,
          observation: late,
        },
      ],
      { acknowledge: async () => ({ outcome: "acknowledged" }) },
    );
    const result = await test.result;
    expect(result.settlements).toEqual([
      {
        observationId: late.observationId,
        outcome: "refused",
        reasonCode: "evidence_not_found",
      },
    ]);
    expect(test.settleAttribution).not.toHaveBeenCalled();
  });

  it("acknowledges an exact settled message after a crash before acknowledgement", async () => {
    const sent = evidence();
    const test = run(
      [sent],
      [
        {
          state: "candidate",
          providerResourceId: sent.providerResourceId,
          observation: observation({
            boundExternalMessageId: sent.externalMessageId,
          }),
        },
      ],
      { settle: async () => ({ outcome: "already_settled" }) },
    );
    const result = await test.result;
    expect(result.acknowledgements).toEqual([
      expect.objectContaining({
        disposition: "attributed",
        outcome: "acknowledged",
      }),
    ]);
    expect(result.pageReadyToCommit).toBe(true);
  });

  it.each([
    { ambiguousFirst: false, failedUpgrade: false },
    { ambiguousFirst: true, failedUpgrade: false },
    { ambiguousFirst: false, failedUpgrade: true },
  ])(
    "rechecks one fetched page without replaying completed resources: %j",
    async ({ ambiguousFirst, failedUpgrade }) => {
      const rows = [0, 1, 2].map((index) =>
        evidence({
          providerResourceId: `resource-${index}`,
          externalMessageId: `message-${index}`,
          providerStep: `0_${index}_0`,
          bodyText: `<p>Step ${index}</p>`,
          subject: index === 0 ? "Original" : "Re: Original",
          occurredAt: new Date(occurredAt.valueOf() + index * 3_600_000),
          createdAt: new Date(occurredAt.valueOf() + index * 3_600_000 + 2000),
        }),
      );
      let firstProved = false;
      const listOutbound = vi.fn(async () => ({
        items: [...rows].reverse(),
        nextCursor: null,
        pagination: "exhausted" as const,
      }));
      const listRelevant = vi.fn(async () =>
        rows.map((row, index): ProvisionalEvidenceLookup => {
          // Deliberately retain a stale first-send candidate after its durable
          // acknowledgement: the local retry must not settle or acknowledge
          // that already completed resource a second time.
          const candidate = {
            bodyText: row.bodyText!,
            campaignVersionId: "version-1",
            messageId: `local-${index}`,
            providerStep: row.providerStep!,
            sequenceStepExecutionId: `execution-${index}`,
            subject: row.subject,
          };
          return {
            state: "candidate",
            providerResourceId: row.providerResourceId,
            observation: observation({
              observationId: `observation-${index}`,
              occurredAt: row.occurredAt,
              attributionCandidates:
                index > 0 && !firstProved
                  ? []
                  : index === 0 && ambiguousFirst
                    ? [
                        candidate,
                        {
                          ...candidate,
                          campaignVersionId: "version-2",
                          sequenceStepExecutionId: "other-first",
                        },
                      ]
                    : [candidate],
            }),
          };
        }),
      );
      const settleAttribution = vi.fn(async () => ({
        outcome: "settled" as const,
      }));
      const result = await settleOutboundAttribution(
        {
          history: { listOutbound },
          provisional: { listRelevant },
          store: { settleAttribution } as unknown as SendingFactStore,
          evidence: {
            acknowledgeEvidence: async (request) => {
              if (
                failedUpgrade &&
                request.evidence.providerResourceId === "resource-2" &&
                request.disposition === "attributed"
              )
                return { outcome: "failed" };
              if (
                request.disposition === "attributed" ||
                request.reasonCode === "execution_evidence_ambiguous"
              ) {
                if (request.evidence.providerResourceId === "resource-0")
                  firstProved = true;
              }
              return { outcome: "acknowledged" };
            },
          },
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
      expect(listOutbound).toHaveBeenCalledTimes(1);
      expect(listRelevant).toHaveBeenCalledTimes(2);
      expect(settleAttribution).toHaveBeenCalledTimes(ambiguousFirst ? 2 : 3);
      expect(result.pageReadyToCommit).toBe(!failedUpgrade);
      expect(
        result.settlements.filter((item) => item.outcome === "bound"),
      ).toHaveLength(ambiguousFirst ? 2 : 3);
      expect(result.unobservedEvidence).toEqual(
        ambiguousFirst ? [rows[0]] : [],
      );
    },
  );

  it("does not spin or invent first-send proof for unsupported follow-up evidence", async () => {
    const row = evidence({
      providerStep: "0_1_0",
      subject: "Re: Missing original",
    });
    const result = run(
      [row],
      [
        {
          state: "candidate",
          providerResourceId: row.providerResourceId,
          observation: observation({ attributionCandidates: [] }),
        },
      ],
      {
        acknowledge: async () => ({ outcome: "acknowledged" }),
      },
    );
    expect((await result.result).unobservedEvidence).toEqual([row]);
    expect(result.settleAttribution).not.toHaveBeenCalled();
    expect(result.acknowledgeEvidence).toHaveBeenCalledTimes(1);
  });

  it("uses the actual provider position when two positions have identical copy", async () => {
    const first = observation().attributionCandidates[0]!;
    const provisional = observation({
      attributionCandidates: [
        first,
        {
          ...first,
          providerStep: "0_1_0",
          sequenceStepExecutionId: "execution-2",
        },
      ],
    });
    const row = evidence({ providerStep: "0_1_0" });
    const matched = run(
      [row],
      [
        {
          observation: provisional,
          providerResourceId: row.providerResourceId,
          state: "candidate",
        },
      ],
    );
    await matched.result;
    expect(matched.settleAttribution).toHaveBeenCalledWith(
      expect.objectContaining({
        providerStep: "0_1_0",
        sequenceStepExecutionId: "execution-2",
      }),
    );
    const wrong = run(
      [evidence({ providerStep: "0_2_0" })],
      [
        {
          observation: provisional,
          providerResourceId: row.providerResourceId,
          state: "candidate",
        },
      ],
    );
    await wrong.result;
    expect(wrong.settleAttribution).not.toHaveBeenCalled();
    expect(wrong.acknowledgeEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        disposition: "unresolved",
        reasonCode: "execution_evidence_not_found",
      }),
    );
  });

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

  it("supports poll-first acknowledgement followed by callback attribution promotion", async () => {
    const row = evidence();
    const first = run(
      [row],
      [{ providerResourceId: row.providerResourceId, state: "unobserved" }],
      { acknowledge: async () => ({ outcome: "acknowledged" }) },
    );
    await expect(first.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });

    const promotion = run(
      [row],
      [
        {
          observation: observation(),
          providerResourceId: row.providerResourceId,
          state: "candidate",
        },
      ],
    );
    await expect(promotion.result).resolves.toMatchObject({
      pageReadyToCommit: true,
    });
    expect(promotion.settleAttribution).toHaveBeenCalledOnce();
    expect(promotion.acknowledgeEvidence).toHaveBeenCalledWith(
      expect.objectContaining({ disposition: "attributed", evidence: row }),
    );
  });

  it("fails a consumed replay closed when SQL reports immutable evidence conflict", async () => {
    const row = evidence();
    const replay = run(
      [row],
      [
        {
          providerResourceId: row.providerResourceId,
          state: "evidence_conflict",
        },
      ],
      { acknowledge: async () => ({ outcome: "conflict" }) },
    );

    await expect(replay.result).resolves.toMatchObject({
      pageReadyToCommit: false,
      unobservedEvidence: [row],
    });
    expect(replay.settleAttribution).not.toHaveBeenCalled();
    expect(replay.acknowledgeEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        disposition: "unresolved",
        reasonCode: "consumed_evidence_conflict",
      }),
    );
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

const attributionClaim: SendingHistoryResourceClaim = Object.freeze({
  cursor: "page-1",
  cursorId: "cursor-attribution-1",
  kind: "attribution",
  mailboxEmail: "sender@example.com",
  previousCursors: Object.freeze(["page-0"]),
  providerCampaignId: "campaign-1",
  providerConnectionId: "connection-1",
  scanLowerBound: new Date("2026-09-01T00:00:00Z"),
  scanUpperBound: now,
  watermarkAt: new Date("2026-08-31T23:45:00Z"),
});

function attributionProcessor(
  options: Readonly<{
    acknowledge?: OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"];
    listOutbound?: OutboundHistoryPort["listOutbound"];
  }> = {},
) {
  const row = evidence();
  return createOutboundAttributionHistoryPageProcessor({
    evidence: {
      acknowledgeEvidence:
        options.acknowledge ??
        (async () => ({ outcome: "acknowledged" as const })),
    },
    historyForClaim: () => ({
      listOutbound:
        options.listOutbound ??
        (async () => ({
          items: [row],
          nextCursor: null,
          pagination: "exhausted" as const,
        })),
    }),
    provisional: {
      listRelevant: async () => [
        { providerResourceId: row.providerResourceId, state: "unobserved" },
      ],
    },
    store: {
      settleAttribution: vi.fn(),
    } as unknown as SendingFactStore,
  });
}

const attributionRequest = Object.freeze({
  deadlineAt: new Date("2026-09-16T12:03:20Z"),
  now,
  overlapFrom: attributionClaim.scanLowerBound,
  pageSize: 100,
});

describe("outbound attribution history processor", () => {
  it("certifies the fixed scan bound only after unresolved evidence is durable", async () => {
    await expect(
      attributionProcessor().processPage(attributionClaim, attributionRequest),
    ).resolves.toEqual({
      nextCursor: null,
      observationsPersisted: 0,
      outcome: "committed",
      pagination: "exhausted",
      watermarkAt: now,
    });
  });

  it("replays the exact page when any evidence acknowledgement is unavailable", async () => {
    await expect(
      attributionProcessor({
        acknowledge: async () => ({ outcome: "failed" }),
      }).processPage(attributionClaim, attributionRequest),
    ).resolves.toEqual({
      errorCode: "outbound_attribution_evidence_not_durable",
      outcome: "incomplete",
    });
  });

  it("turns bounded provider retry timing into durable cursor scheduling", async () => {
    const retryAfterMs = 45_000;
    await expect(
      attributionProcessor({
        listOutbound: async () => {
          throw new OutboundHistoryRateLimitError(retryAfterMs);
        },
      }).processPage(attributionClaim, attributionRequest),
    ).resolves.toEqual({
      errorCode: "email_endpoint_rate_limited",
      outcome: "rate_limited",
      retryAfterMs,
    });
  });

  it("does not advance after an invalid or replayed provider page token", async () => {
    await expect(
      attributionProcessor({
        listOutbound: async () => ({
          items: [evidence()],
          nextCursor: "page-0",
          pagination: "more",
        }),
      }).processPage(attributionClaim, attributionRequest),
    ).resolves.toEqual({
      errorCode: "outbound_attribution_page_invalid",
      outcome: "incomplete",
    });
  });
});
