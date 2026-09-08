// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { SendingCampaignPort } from "@provena/application";
import type { StopEnrollmentDatabase } from "./stop-enrollment";
import { createStopEnrollment } from "./stop-enrollment";

const id = (suffix: string) =>
  `47000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

function database(): StopEnrollmentDatabase {
  return {
    claimEnrollmentControl: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    listEnrollmentControlRecovery: vi.fn().mockResolvedValue([]),
    markEnrollmentControlDispatched: vi.fn(),
    recordEnrollmentControlFailure: vi.fn(),
    releaseEnrollmentControlClaim: vi.fn(),
    settleEnrollmentControl: vi.fn(),
  };
}

describe("stop-enrollment-v1", () => {
  it("registers both transition events with per-transition ordering", () => {
    const fn = createStopEnrollment(
      new Inngest({ id: "stop-enrollment-test", isDev: true }),
      database(),
      null,
    );
    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "stop-enrollment-v1",
      retries: 8,
      triggers: [
        { event: "provena/enrollment.stop.requested.v1" },
        { event: "provena/enrollment.resume.requested.v1" },
      ],
    });
  });

  it("rejects a malformed persisted event before claiming work", async () => {
    const target = database();
    const fn = createStopEnrollment(
      new Inngest({ id: "stop-enrollment-test", isDev: true }),
      target,
      {} as SendingCampaignPort,
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          data: { recordId: id("1") },
          name: "provena/enrollment.stop.requested.v1",
        },
      ],
    });
    expect(result.error).toMatchObject({
      message: expect.stringContaining("enrollment_control_event_invalid"),
    });
    expect(target.claimEnrollmentControl).not.toHaveBeenCalled();
  });

  it("runs a persisted Stop through claim, provider mutation, readback, and settlement", async () => {
    const transitionId = id("1");
    const connectionId = id("2");
    const providerCampaignId = id("3");
    const correlationId = id("4");
    const outboxEventId = id("5");
    const companyId = id("6");
    const roleId = id("7");
    const claimToken = id("8");
    const effectToken = id("9");
    const target = database();
    vi.mocked(target.claimEnrollmentControl).mockResolvedValue({
      cause: "suppression",
      claimMode: "perform",
      controlGeneration: 1,
      controlRequestId: id("10"),
      correlationId,
      effectClaimToken: effectToken,
      effectGeneration: 1,
      kind: "stop",
      leadEmail: "person@example.test",
      outcome: "claimed",
      ownerGeneration: 1,
      providerCampaignExternalId: "provider-campaign-1",
      providerCampaignId,
      providerConnectionId: connectionId,
      transitionId,
    });
    vi.mocked(target.markEnrollmentControlDispatched).mockResolvedValue(
      "dispatched",
    );
    vi.mocked(target.settleEnrollmentControl).mockResolvedValue({
      outcome: "stopped",
      unconfirmedAttempts: 0,
    });
    const provider = {
      listLeads: vi.fn().mockResolvedValue({
        outcome: "accepted",
        value: {
          items: [
            {
              campaignId: "provider-campaign-1",
              email: "person@example.test",
              enrollmentId: transitionId,
              id: "provider-lead-1",
              interestStatus: -1,
              lastStep: null,
              rawStatus: 1,
              replyCount: 0,
              status: "active",
            },
          ],
          nextCursor: null,
          pagination: "exhausted",
        },
      }),
      provider: "instantly",
      stopLead: vi.fn().mockResolvedValue({
        outcome: "accepted",
        value: { acknowledged: true },
      }),
    } as unknown as SendingCampaignPort;
    const instant = new Date("2026-09-08T14:00:01.000Z");
    const fn = createStopEnrollment(
      new Inngest({ id: "stop-enrollment-test", isDev: true }),
      target,
      provider,
      {
        now: () => instant,
        uuid: vi
          .fn()
          .mockReturnValueOnce(claimToken)
          .mockReturnValue(effectToken),
      },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          data: {
            candidacyId: null,
            causationId: null,
            companyId,
            correlationId,
            outboxEventId,
            recordId: transitionId,
            roleId,
            schemaVersion: 1,
          },
          name: "provena/enrollment.stop.requested.v1",
        },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "settled",
      reasonCode: "stopped",
    });
    expect(provider.stopLead).toHaveBeenCalledTimes(1);
    expect(target.settleEnrollmentControl).toHaveBeenCalledWith(
      expect.objectContaining({ claimToken, transitionId }),
    );
  });
});
