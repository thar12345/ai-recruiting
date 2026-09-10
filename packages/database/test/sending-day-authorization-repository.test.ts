import { describe, expect, it, vi } from "vitest";

import {
  createSendingDayAuthorizationRepository,
  sendingDayAuthorizationStoreFor,
} from "../src/sending-day-authorization-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sanitizer = {
  sanitizeBody: vi.fn(() => ({ ok: false as const, refusals: [] })),
};

describe("sending day authorization repository", () => {
  it("exposes the complete worker store and refuses an incomplete handle", () => {
    const repository = createSendingDayAuthorizationRepository(
      vi.fn(),
      sanitizer,
    );

    expect(
      sendingDayAuthorizationStoreFor(repository).loadNextSendingDayControl,
    ).toBe(repository.loadNextSendingDayControl);
    expect(() => sendingDayAuthorizationStoreFor({})).toThrow(
      "sending_day_authorization_store_unavailable",
    );
  });

  it("loads terminal outcomes without allocating a provider control", async () => {
    const execute = vi.fn(async () => [
      { value: { outcome: "waiting_window" } },
    ]);
    const store = createSendingDayAuthorizationRepository(execute, sanitizer);
    const request = {
      providerCampaignId: id(1),
      requestOutboxId: id(2),
      caller: "daily_opening" as const,
      correlationId: id(3),
    };
    await expect(store.loadNextSendingDayControl(request)).resolves.toEqual({
      outcome: "waiting_window",
      request,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the protected loader returns an unknown shape", async () => {
    const store = createSendingDayAuthorizationRepository(
      vi.fn(async () => [{ value: { outcome: "surprise" } }]),
      sanitizer,
    );
    await expect(
      store.loadNextSendingDayControl({
        providerCampaignId: id(1),
        requestOutboxId: id(2),
        caller: "launch",
        correlationId: id(3),
      }),
    ).rejects.toThrow("sending_day_authorization_unavailable");
  });

  it("replays the default-off capability boundary without allocating a control", async () => {
    const execute = vi.fn(async () => [
      {
        value: {
          outcome: "candidate",
          safety: { verifiedCapabilities: [] },
          source: { malformed: "not inspected beyond the absent proof" },
        },
      },
    ]);
    const store = createSendingDayAuthorizationRepository(execute, sanitizer);
    const request = {
      providerCampaignId: id(1),
      requestOutboxId: id(2),
      caller: "launch" as const,
      correlationId: id(3),
    };

    await expect(store.loadNextSendingDayControl(request)).resolves.toEqual({
      outcome: "blocked",
      request,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(sanitizer.sanitizeBody).not.toHaveBeenCalled();
  });

  it("does not consume a pause when an unexpected empty safety projection is present", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([
        {
          value: {
            outcome: "candidate",
            requestId: id(4),
            campaignId: id(5),
            roleId: id(6),
            companyId: id(7),
            sendingInboxId: id(8),
            providerConnectionId: id(9),
            controlOrdinal: 1,
            desiredGeneration: 2,
            subjectId: id(10),
            transitionKind: "pause",
            operation: "pause",
            existingRequestHash: null,
            source: {
              externalId: id(11),
              mailboxEmail: "sender@example.com",
            },
            safety: { verifiedCapabilities: [] },
          },
        },
      ])
      .mockResolvedValueOnce([
        { value: { outcome: "enqueued", controlOrdinal: 1 } },
      ]);
    const store = createSendingDayAuthorizationRepository(execute, sanitizer);

    await expect(
      store.loadPauseSendingDayControl({
        providerCampaignId: id(1),
        requestOutboxId: id(2),
        caller: "pause",
        correlationId: id(3),
      }),
    ).resolves.toMatchObject({
      outcome: "control",
      intent: { operation: "pause", requestId: id(4) },
    });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it.each(["pause", "halt"] as const)(
    "prepares and enqueues a %s without campaign-copy serialization",
    async (transitionKind) => {
      const execute = vi
        .fn()
        .mockResolvedValueOnce([
          {
            value: {
              outcome: "candidate",
              requestId: id(4),
              campaignId: id(5),
              roleId: id(6),
              companyId: id(7),
              sendingInboxId: id(8),
              providerConnectionId: id(9),
              controlOrdinal: 1,
              desiredGeneration: 2,
              subjectId: id(10),
              transitionKind,
              operation: "pause",
              existingRequestHash: null,
              source: {
                externalId: id(11),
                mailboxEmail: "sender@example.com",
              },
              safety: null,
            },
          },
        ])
        .mockResolvedValueOnce([
          { value: { outcome: "enqueued", controlOrdinal: 1 } },
        ]);
      const store = createSendingDayAuthorizationRepository(execute, sanitizer);
      const request = {
        providerCampaignId: id(1),
        requestOutboxId: id(2),
        caller: transitionKind,
        correlationId: id(3),
      };

      await expect(
        store.loadPauseSendingDayControl(request),
      ).resolves.toMatchObject({
        outcome: "control",
        request,
        intent: { operation: "pause", requestId: id(4) },
      });
      expect(execute).toHaveBeenCalledTimes(2);
    },
  );

  it("validates renewal bounds before querying", async () => {
    const execute = vi.fn();
    const store = createSendingDayAuthorizationRepository(execute, sanitizer);
    await expect(store.listSendingDayRenewals(201)).rejects.toThrow(
      "sending_day_authorization_invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
