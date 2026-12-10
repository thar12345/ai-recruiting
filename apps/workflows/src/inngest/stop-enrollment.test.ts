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
    listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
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
    const deniedRelease = {
      admit: vi.fn(async () => ({
        outcome: "denied" as const,
        reason: "authorization_revoked" as const,
      })),
    };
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
      deniedRelease,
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
    expect(deniedRelease.admit).not.toHaveBeenCalled();
    expect(target.settleEnrollmentControl).toHaveBeenCalledWith(
      expect.objectContaining({ claimToken, transitionId }),
    );
  });

  it("retries an unconfirmed readback through reconciliation without a second Stop", async () => {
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
    const performed = {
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
    } as const;
    vi.mocked(target.claimEnrollmentControl)
      .mockResolvedValueOnce(performed)
      .mockResolvedValue({
        ...performed,
        claimMode: "reconcile",
        effectGeneration: 2,
        ownerGeneration: 2,
      });
    vi.mocked(target.markEnrollmentControlDispatched).mockResolvedValue(
      "dispatched",
    );
    vi.mocked(target.settleEnrollmentControl)
      .mockResolvedValueOnce({ outcome: "unconfirmed", unconfirmedAttempts: 1 })
      .mockResolvedValue({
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
    let instant = new Date("2026-09-08T14:00:01.000Z");
    const deniedRelease = {
      admit: vi.fn(async () => ({
        outcome: "denied" as const,
        reason: "authorization_revoked" as const,
      })),
    };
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
      deniedRelease,
    );
    const deliver = () =>
      new InngestTestEngine({ function: fn }).execute({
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
    const refused = await deliver();
    expect(refused.error).toMatchObject({
      message: "enrollment_control_retry:unconfirmed",
    });
    expect(provider.stopLead).toHaveBeenCalledTimes(1);
    expect(target.settleEnrollmentControl).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        readback: expect.objectContaining({ observedAt: instant }),
      }),
    );
    // A later queue claim permits reconciliation only. The SQL acceptance
    // lane proves that an earlier millisecond readback cannot confirm Stop.
    instant = new Date("2026-09-08T14:01:01.001Z");
    const result = await deliver();
    expect(result.error).toBeUndefined();
    expect(provider.listLeads).toHaveBeenCalledTimes(2);
    expect(target.markEnrollmentControlDispatched).toHaveBeenCalledTimes(1);
    expect(target.settleEnrollmentControl).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        readback: expect.objectContaining({ observedAt: instant }),
      }),
    );
    expect(result.result).toEqual({
      outcome: "settled",
      reasonCode: "stopped",
    });
    expect(provider.stopLead).toHaveBeenCalledTimes(1);
    expect(deniedRelease.admit).not.toHaveBeenCalled();
    expect(target.settleEnrollmentControl).toHaveBeenCalledWith(
      expect.objectContaining({ claimToken, transitionId }),
    );
  });

  it("binds release authority before an individual Resume mutation", async () => {
    const transitionId = id("30");
    const claimToken = id("31");
    const target = database();
    vi.mocked(target.claimEnrollmentControl).mockResolvedValue({
      cause: "manual_resume",
      claimMode: "perform",
      controlGeneration: 2,
      controlRequestId: id("32"),
      correlationId: id("33"),
      effectClaimToken: id("34"),
      effectGeneration: 3,
      kind: "resume",
      leadEmail: "person@example.test",
      outcome: "claimed",
      ownerGeneration: 4,
      providerCampaignExternalId: "provider-campaign-1",
      providerCampaignId: id("35"),
      providerConnectionId: id("36"),
      transitionId,
    });
    vi.mocked(target.markEnrollmentControlDispatched).mockResolvedValue(
      "dispatched",
    );
    vi.mocked(target.settleEnrollmentControl).mockResolvedValue({
      outcome: "resumed",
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
              interestStatus: 0,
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
      resumeLead: vi.fn().mockResolvedValue({
        outcome: "accepted",
        value: { acknowledged: true },
      }),
    } as unknown as SendingCampaignPort;
    const releaseAdmission = {
      admit: vi.fn(async () => ({
        outcome: "admitted" as const,
        admissionId: id("37"),
      })),
    };
    const fn = createStopEnrollment(
      new Inngest({ id: "resume-enrollment-test", isDev: true }),
      target,
      provider,
      {
        now: () => new Date("2026-09-08T14:00:01.000Z"),
        uuid: () => claimToken,
      },
      releaseAdmission,
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          data: {
            candidacyId: null,
            causationId: null,
            companyId: id("38"),
            correlationId: id("33"),
            outboxEventId: id("39"),
            recordId: transitionId,
            roleId: id("40"),
            schemaVersion: 1,
          },
          name: "provena/enrollment.resume.requested.v1",
        },
      ],
    });

    expect(result.error).toBeUndefined();
    expect(provider.resumeLead).toHaveBeenCalledOnce();
    expect(releaseAdmission.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "lead_resume",
        controlRequestId: id("32"),
        ownerToken: claimToken,
      }),
    );
  });

  it.each([
    [{ outcome: "unavailable", cause: "database_timeout" }, "timeout"],
    [{ outcome: "unavailable" }, "unavailable"],
  ] as const)(
    "ends a Resume whose admission returns %j before dispatch and records no failure",
    async (admission, failure) => {
      const transitionId = id("50");
      const claimToken = id("51");
      const target = database();
      vi.mocked(target.claimEnrollmentControl).mockResolvedValue({
        cause: "manual_resume",
        claimMode: "perform",
        controlGeneration: 2,
        controlRequestId: id("52"),
        correlationId: id("53"),
        effectClaimToken: id("54"),
        effectGeneration: 3,
        kind: "resume",
        leadEmail: "person@example.test",
        outcome: "claimed",
        ownerGeneration: 4,
        providerCampaignExternalId: "provider-campaign-1",
        providerCampaignId: id("55"),
        providerConnectionId: id("56"),
        transitionId,
      });
      vi.mocked(target.releaseEnrollmentControlClaim).mockResolvedValue(
        "released",
      );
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
                interestStatus: 0,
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
        resumeLead: vi.fn(),
      } as unknown as SendingCampaignPort;
      const releaseAdmission = { admit: vi.fn(async () => admission) };
      const fn = createStopEnrollment(
        new Inngest({ id: "resume-enrollment-admission-test", isDev: true }),
        target,
        provider,
        {
          now: () => new Date("2026-09-08T14:00:01.000Z"),
          uuid: () => claimToken,
        },
        releaseAdmission,
      );

      const result = await new InngestTestEngine({ function: fn }).execute({
        events: [
          {
            data: {
              candidacyId: null,
              causationId: null,
              companyId: id("57"),
              correlationId: id("53"),
              outboxEventId: id("58"),
              recordId: transitionId,
              roleId: id("59"),
              schemaVersion: 1,
            },
            name: "provena/enrollment.resume.requested.v1",
          },
        ],
      });

      expect(result.error).toMatchObject({
        message: `enrollment_control_blocked:release_authority_${failure}`,
        name: "NonRetriableError",
      });
      expect(releaseAdmission.admit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ operation: "lead_resume" }),
      );
      expect(provider.resumeLead).not.toHaveBeenCalled();
      expect(target.markEnrollmentControlDispatched).not.toHaveBeenCalled();
      expect(target.recordEnrollmentControlFailure).not.toHaveBeenCalled();
      expect(target.settleEnrollmentControl).not.toHaveBeenCalled();
      expect(
        target.releaseEnrollmentControlClaim,
      ).toHaveBeenCalledExactlyOnceWith({ claimToken, transitionId });
    },
  );

  it("reruns a retryable control step on the next attempt", async () => {
    const transitionId = id("20");
    const target = database();
    vi.mocked(target.claimEnrollmentControl)
      .mockResolvedValueOnce({ outcome: "predecessor_unresolved" })
      .mockResolvedValueOnce({ outcome: "already_settled" });
    const fn = createStopEnrollment(
      new Inngest({ id: "stop-enrollment-retry-test", isDev: true }),
      target,
      {} as SendingCampaignPort,
      {
        now: () => new Date("2026-09-08T14:00:01.000Z"),
        uuid: () => id("21"),
      },
    );
    const event = {
      data: {
        candidacyId: null,
        causationId: null,
        companyId: id("22"),
        correlationId: id("23"),
        outboxEventId: id("24"),
        recordId: transitionId,
        roleId: id("25"),
        schemaVersion: 1,
      },
      name: "provena/enrollment.stop.requested.v1",
    };
    const first = await new InngestTestEngine({ function: fn }).executeStep(
      "apply-control",
      { events: [event] },
    );
    expect(first.step.error).toMatchObject({
      message: "enrollment_control_retry:predecessor_unresolved",
      name: "RetryAfterError",
    });

    const second = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });
    expect(second.error).toBeUndefined();
    expect(second.result).toEqual({
      outcome: "already_settled",
      reasonCode: null,
    });
    expect(target.claimEnrollmentControl).toHaveBeenCalledTimes(2);
  });
});
