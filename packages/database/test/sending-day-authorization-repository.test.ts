import { describe, expect, it, vi } from "vitest";
import type {
  CampaignBodySanitizerPort,
  SendingDayPolicySource,
} from "@provena/application";

import {
  createSendingDayAuthorizationRepository,
  sendingDayAuthorizationPortsFor,
  sendingDayAuthorizationStoreFor,
  type SendingDayAuthorizationQueryExecutor,
} from "../src/sending-day-authorization-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sanitizer = {
  sanitizeBody: vi.fn(() => ({ ok: false as const, refusals: [] })),
};

describe("sending day authorization repository", () => {
  it.each(["update", "configure_day", "activate"] as const)(
    "persists complete immutable copy evidence when preparing %s",
    async (operation) => {
      const body = "<p>Hello {first_name}.</p>";
      const copySanitizer: CampaignBodySanitizerPort = {
        sanitizeBody: () => ({
          ok: true,
          html: body,
          links: [],
          variables: ["{first_name}"],
          model: [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "Hello {first_name}." }],
            },
          ],
        }),
      };
      const source: SendingDayPolicySource = {
        externalId: id(11),
        mailboxEmail: "sender@example.test",
        policyRevision: "policy-v1",
        policyDay: "2026-09-14",
        policy: {
          dailyCap: 30,
          rampStart: 10,
          rampIncrement: 4,
          rampRestartDays: 7,
          timeZone: "America/Chicago",
          weekdays: [1, 2, 3, 4, 5],
          windowStartMinute: 480,
          windowEndMinute: 960,
        },
        firstPossibleSendDay: "2026-09-14",
        history: [],
        providerReportedCap: null,
        totalAllowance: 10,
        copy: {
          versionId: id(12),
          roleTitle: "Engineer",
          sender: {
            inboxId: id(8),
            firstName: "Priya",
            lastName: "Nair",
            title: "Talent Partner",
            companyName: "Synthetic Co",
          },
          steps: [0, 3, 7].map((dayOffset, index) => ({
            id: id(20 + index),
            position: index + 1,
            dayOffset,
            subject:
              index === 0 ? "An {role_title} role for {first_name}" : null,
            body,
          })),
        },
      };
      const execute = vi
        .fn<SendingDayAuthorizationQueryExecutor>()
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
              transitionKind:
                operation === "update" ? "resume" : "authorize_day",
              operation,
              existingRequestHash: null,
              source,
              safety: null,
            },
          },
        ])
        .mockResolvedValueOnce([
          { value: { outcome: "enqueued", controlOrdinal: 1 } },
        ]);
      const repository = createSendingDayAuthorizationRepository(
        execute,
        copySanitizer,
      );
      await expect(
        repository.loadNextSendingDayControl({
          providerCampaignId: id(1),
          requestOutboxId: id(2),
          caller: "resume",
          correlationId: id(3),
        }),
      ).resolves.toMatchObject({ outcome: "control", intent: { operation } });
      expect(execute).toHaveBeenCalledTimes(2);
      const mapping = JSON.parse(execute.mock.calls[1]!.at(-1) as string);
      expect(mapping).toEqual(
        [0, 1, 2].map((index) => ({
          body: "<p>Hello {{firstName}}.</p><p>Priya Nair<br />Talent Partner @ Synthetic Co</p>",
          position: index + 1,
          providerDelay: [3, 4, 0][index],
          providerStep: `0_${index}_0`,
          sourceStepId: id(20 + index),
          sourcePosition: index + 1,
          subject: index === 0 ? "An Engineer role for {{firstName}}" : "",
        })),
      );
      expect(JSON.parse(execute.mock.calls[1]!.at(-2) as string)).toEqual(
        source,
      );
    },
  );

  it.each([undefined, `sha256:${"a".repeat(64)}`])(
    "keeps credential scope outside application identity: %s",
    async (digest) => {
      const execute = vi.fn<SendingDayAuthorizationQueryExecutor>(async () => [
        { value: { outcome: "blocked" } },
      ]);
      const store = createSendingDayAuthorizationRepository(execute, sanitizer);
      const request = Object.freeze({
        providerCampaignId: id(1),
        requestOutboxId: id(2),
        caller: "resume" as const,
        correlationId: id(3),
      });
      await expect(
        store.loadNextSendingDayControl(request, digest),
      ).resolves.toEqual({
        outcome: "blocked",
        request,
      });
      const call = execute.mock.calls[0]!;
      expect(call[0].join("?")).toContain(
        digest === undefined
          ? "private.load_sending_day_control_candidate("
          : "private.load_authorized_sending_day_control_candidate(",
      );
      expect(call.slice(1, 5)).toEqual([
        request.providerCampaignId,
        request.requestOutboxId,
        request.caller,
        request.correlationId,
      ]);
      expect(call).toHaveLength(digest === undefined ? 6 : 7);
      if (digest !== undefined) expect(call.at(-1)).toBe(digest);
    },
  );

  it.each(["configure_day", "activate", "pause"] as const)(
    "preserves the %s settlement proof through the real worker bridge and SQL adapter",
    async (operation) => {
      const execute = vi.fn<SendingDayAuthorizationQueryExecutor>(async () => [
        { value: { outcome: "stale" } },
      ]);
      const ports = sendingDayAuthorizationPortsFor(
        createSendingDayAuthorizationRepository(execute, sanitizer),
      );
      const now = Date.parse("2026-09-14T16:00:00Z");
      const input = {
        intent: {
          requestId: id(1),
          providerCampaignId: id(2),
          campaignId: id(3),
          roleId: id(4),
          companyId: id(5),
          sendingInboxId: id(6),
          providerConnectionId: id(7),
          controlOrdinal: 1,
          desiredGeneration: 2,
          subject: {
            kind: "provider_campaign_transition" as const,
            id: id(8),
            transitionKind:
              operation === "pause"
                ? ("pause" as const)
                : ("authorize_day" as const),
          },
          operation,
          requestHash: "a".repeat(64),
        },
        fence: {
          ownerToken: id(9),
          ownerGeneration: 1,
          effectToken: id(10),
          effectGeneration: 1,
          acquiredAt: now,
          expiresAt: now + 60_000,
        },
        observation: {
          resolution: "confirmed" as const,
          externalId: id(11),
          reason: "readback" as const,
        },
        correlationId: id(12),
      };
      const readback = {
        externalId: id(11),
        sourceVersionId: id(13),
        payloadSha256: "b".repeat(64),
        authorization: {
          mailboxId: id(6),
          providerCampaignId: id(2),
          policyRevision: "policy-v1",
          generation: 2,
          totalAllowance: 15,
          window: {
            policyDay: "2026-09-14",
            timeZone: "America/Toronto",
            opensAt: now - 3_600_000,
            closesAt: now + 3_600_000,
          },
          verifiedAt: now,
          providerState:
            operation === "activate"
              ? ("active" as const)
              : ("inactive" as const),
        },
      };
      const result =
        operation === "pause"
          ? await ports.controls.settle(input)
          : await ports.days.settle({ ...input, readback });
      expect(result).toEqual({ outcome: "stale" });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.at(-1)).toEqual(
        operation === "pause" ? null : JSON.stringify(readback),
      );
      execute.mockClear();
      await ports.days.settle({ ...input, readback: null });
      expect(execute.mock.calls[0]?.at(-1)).toBeNull();
    },
  );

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
