// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import type {
  LinkedInAdmissionPort,
  LinkedInStagePreparationPort,
} from "@provena/application";
import {
  linkedInAdmissionRequestedEventName,
  linkedInEnrollmentAdmittedEventName,
} from "@provena/contracts";
import {
  createAdmitLinkedInCandidates,
  createRequestLinkedInEnrollmentStage,
} from "./admit-linkedin-candidates";

const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
const envelope = {
  candidacyId: id(1),
  causationId: null,
  companyId: id(2),
  correlationId: id(3),
  outboxEventId: id(4),
  recordId: id(5),
  roleId: id(6),
  schemaVersion: 1,
};
const timer = { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } };
const now = () => new Date("2026-11-22T12:00:00Z");
function admissionPort(): LinkedInAdmissionPort {
  return {
    releaseLinkedInPreContactReservation:
      vi.fn<LinkedInAdmissionPort["releaseLinkedInPreContactReservation"]>(),
    loadLinkedInAdmissionStatus:
      vi.fn<LinkedInAdmissionPort["loadLinkedInAdmissionStatus"]>(),
    activateLinkedInRole:
      vi.fn<LinkedInAdmissionPort["activateLinkedInRole"]>(),
    listPendingLinkedInAdmissions: vi
      .fn<LinkedInAdmissionPort["listPendingLinkedInAdmissions"]>()
      .mockResolvedValue([id(5)]),
    admitLinkedInCandidate: vi
      .fn<LinkedInAdmissionPort["admitLinkedInCandidate"]>()
      .mockResolvedValue({
        outcome: "admitted",
        enrollmentId: id(7),
        membershipId: id(5),
        versionId: id(8),
        senderContextId: id(9),
        senderAccountId: id(10),
        queueEnteredAt: now(),
      }),
  };
}
function stagePort(): LinkedInStagePreparationPort {
  return {
    loadLinkedInStagePreparations:
      vi.fn<LinkedInStagePreparationPort["loadLinkedInStagePreparations"]>(),
    listPendingLinkedInStageRequests: vi
      .fn<LinkedInStagePreparationPort["listPendingLinkedInStageRequests"]>()
      .mockResolvedValue([id(5)]),
    requestLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["requestLinkedInStagePreparation"]>(),
    requestLinkedInStageForEnrollment: vi
      .fn<LinkedInStagePreparationPort["requestLinkedInStageForEnrollment"]>()
      .mockResolvedValue({
        outcome: "accepted",
        stageId: id(11),
        state: "requested",
        outboxEventId: id(12),
      }),
    claimLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["claimLinkedInStagePreparation"]>(),
    authorizeLinkedInStageEffect:
      vi.fn<LinkedInStagePreparationPort["authorizeLinkedInStageEffect"]>(),
    recordLinkedInStageEffect:
      vi.fn<LinkedInStagePreparationPort["recordLinkedInStageEffect"]>(),
    settleLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["settleLinkedInStagePreparation"]>(),
    recoverLinkedInStagePreparations:
      vi.fn<LinkedInStagePreparationPort["recoverLinkedInStagePreparations"]>(),
  };
}
const inngest = () =>
  new Inngest({ id: "linkedin-admission-test", isDev: true });

describe("LinkedIn candidate admission worker", () => {
  it("pins retries, global concurrency, event trigger and recovery cron", () => {
    const fn = createAdmitLinkedInCandidates(inngest(), admissionPort(), {
      now,
    });
    expect(fn.opts).toMatchObject({
      id: "admit-linkedin-candidates-v1",
      retries: 0,
      concurrency: 1,
      triggers: [
        { event: linkedInAdmissionRequestedEventName },
        { cron: "* * * * *" },
      ],
    });
  });

  it("admits the exact event membership without a provider operation", async () => {
    const repository = admissionPort();
    const fn = createAdmitLinkedInCandidates(inngest(), repository, { now });
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: linkedInAdmissionRequestedEventName,
          data: { ...envelope, membershipId: id(5) },
        },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(repository.listPendingLinkedInAdmissions).not.toHaveBeenCalled();
    expect(repository.admitLinkedInCandidate).toHaveBeenCalledExactlyOnceWith({
      membershipId: id(5),
      correlationId: id(3),
    });
    expect(result.result).toEqual({
      admitted: 1,
      alreadyAdmitted: 0,
      excluded: 0,
      enrollmentIds: [id(7)],
    });
    expect(JSON.stringify(result.result)).not.toContain("queueEnteredAt");
  });

  it("bounds a role sweep to 100 even if a port returns more", async () => {
    const repository = admissionPort();
    vi.mocked(repository.listPendingLinkedInAdmissions).mockResolvedValue(
      Array.from({ length: 101 }, (_, index) => id(100 + index)),
    );
    vi.mocked(repository.admitLinkedInCandidate).mockResolvedValue({
      outcome: "excluded",
      reason: "review_required",
    });
    const fn = createAdmitLinkedInCandidates(inngest(), repository, { now });
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: linkedInAdmissionRequestedEventName,
          data: {
            ...envelope,
            recordId: envelope.roleId,
            candidacyId: null,
            membershipId: null,
          },
        },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(
      repository.listPendingLinkedInAdmissions,
    ).toHaveBeenCalledExactlyOnceWith({ roleId: envelope.roleId, limit: 100 });
    expect(repository.admitLinkedInCandidate).toHaveBeenCalledTimes(100);
    expect(result.result).toMatchObject({ admitted: 0, excluded: 100 });
  });

  it("leaves work for another sweep after its wall clock budget", async () => {
    const repository = admissionPort();
    const clock = vi
      .fn<() => Date>()
      .mockReturnValueOnce(now())
      .mockReturnValue(new Date(now().getTime() + 180_000));
    const result = await new InngestTestEngine({
      function: createAdmitLinkedInCandidates(inngest(), repository, {
        now: clock,
      }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(repository.admitLinkedInCandidate).not.toHaveBeenCalled();
    expect(repository.listPendingLinkedInAdmissions).toHaveBeenCalledWith({
      roleId: null,
      limit: 100,
    });
  });

  it("preserves already-admitted and exclusion outcomes as counts", async () => {
    const repository = admissionPort();
    vi.mocked(repository.admitLinkedInCandidate).mockResolvedValue({
      outcome: "already_admitted",
      enrollmentId: id(7),
      membershipId: id(5),
      versionId: id(8),
      senderContextId: id(9),
      senderAccountId: id(10),
      queueEnteredAt: now(),
    });
    const result = await new InngestTestEngine({
      function: createAdmitLinkedInCandidates(inngest(), repository, { now }),
    }).execute({ events: [timer] });
    expect(result.result).toEqual({
      admitted: 0,
      alreadyAdmitted: 1,
      excluded: 0,
      enrollmentIds: [id(7)],
    });
  });

  it("keeps repository failure content out of workflow errors", async () => {
    const repository = admissionPort();
    vi.mocked(repository.admitLinkedInCandidate).mockRejectedValue(
      new Error("private-profile synthetic@example.test"),
    );
    const result = await new InngestTestEngine({
      function: createAdmitLinkedInCandidates(inngest(), repository, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toMatchObject({
      message: "linkedin_admission_failed",
    });
    expect(JSON.stringify(result.error)).not.toContain(
      "synthetic@example.test",
    );
  });
});

describe("LinkedIn enrollment stage request worker", () => {
  const event = {
    name: linkedInEnrollmentAdmittedEventName,
    data: { ...envelope, enrollmentId: envelope.recordId },
  };
  it("requests one inactive invitation stage for the committed enrollment", async () => {
    const repository = stagePort();
    const fn = createRequestLinkedInEnrollmentStage(inngest(), repository);
    expect(fn.opts).toMatchObject({
      retries: 0,
      concurrency: 1,
      triggers: [
        { event: linkedInEnrollmentAdmittedEventName },
        { cron: "* * * * *" },
      ],
    });
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });
    expect(result.error).toBeUndefined();
    expect(
      repository.requestLinkedInStageForEnrollment,
    ).toHaveBeenCalledExactlyOnceWith({
      enrollmentId: envelope.recordId,
      stage: "invite",
      correlationId: envelope.correlationId,
    });
    expect(repository.claimLinkedInStagePreparation).not.toHaveBeenCalled();
    expect(result.result).toEqual({
      requested: 1,
      deferred: 0,
      stageIds: [id(11)],
    });
  });

  it("returns current authority refusal without claiming or retrying", async () => {
    const repository = stagePort();
    vi.mocked(repository.requestLinkedInStageForEnrollment).mockResolvedValue({
      outcome: "not_ready",
    });
    const result = await new InngestTestEngine({
      function: createRequestLinkedInEnrollmentStage(inngest(), repository),
    }).execute({ events: [event] });
    expect(result.result).toEqual({ requested: 0, deferred: 1, stageIds: [] });
    expect(repository.claimLinkedInStagePreparation).not.toHaveBeenCalled();
  });
  it("recovers missed admission delivery with a bounded stage-request sweep", async () => {
    const repository = stagePort();
    vi.mocked(repository.listPendingLinkedInStageRequests).mockResolvedValue(
      Array.from({ length: 101 }, (_, index) => id(100 + index)),
    );
    const result = await new InngestTestEngine({
      function: createRequestLinkedInEnrollmentStage(inngest(), repository, {
        now,
      }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(
      repository.listPendingLinkedInStageRequests,
    ).toHaveBeenCalledExactlyOnceWith({ limit: 100 });
    expect(repository.requestLinkedInStageForEnrollment).toHaveBeenCalledTimes(
      100,
    );
    expect(result.result).toMatchObject({ requested: 100, deferred: 0 });
  });

  it("leaves remaining requests in the database after the sweep deadline", async () => {
    const repository = stagePort();
    const clock = vi
      .fn<() => Date>()
      .mockReturnValueOnce(now())
      .mockReturnValue(new Date(now().getTime() + 180_000));
    const result = await new InngestTestEngine({
      function: createRequestLinkedInEnrollmentStage(inngest(), repository, {
        now: clock,
      }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(repository.requestLinkedInStageForEnrollment).not.toHaveBeenCalled();
    expect(result.result).toEqual({ requested: 0, deferred: 0, stageIds: [] });
  });

  it("keeps stage request exceptions opaque for the next durable sweep", async () => {
    const repository = stagePort();
    vi.mocked(repository.requestLinkedInStageForEnrollment).mockRejectedValue(
      new Error("private-copy synthetic@example.test"),
    );
    const result = await new InngestTestEngine({
      function: createRequestLinkedInEnrollmentStage(inngest(), repository),
    }).execute({ events: [event] });
    expect(result.error).toMatchObject({
      message: "linkedin_enrollment_stage_request_failed",
    });
    expect(JSON.stringify(result.error)).not.toContain(
      "synthetic@example.test",
    );
  });
});
