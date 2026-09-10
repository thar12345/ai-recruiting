import { describe, expect, it, vi } from "vitest";

import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";
import {
  createReassignEnrollmentRepository,
  createResumeEnrollmentRepository,
  createResumeMailboxSendsRepository,
  createStopEnrollmentRepository,
} from "../src/sending-member-controls-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(9),
  enrollmentId: id(3),
  correlationId: id(4),
};

describe("Stop enrollment repository", () => {
  it("calls one exact protected command and parses durable intent", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: {
          outcome: "stop_requested",
          enrollmentId: id(3),
          transitionId: id(5),
        },
      },
    ]);
    await expect(
      createStopEnrollmentRepository(execute).stopEnrollment(command),
    ).resolves.toMatchObject({
      outcome: "stop_requested",
      transitionId: id(5),
    });
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(9),
      id(3),
      id(4),
    ]);
  });

  it("fails closed before SQL and on malformed database output", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: { outcome: "stopped" },
      },
    ]);
    await expect(
      createStopEnrollmentRepository(execute).stopEnrollment({
        ...command,
        enrollmentId: "bad",
      }),
    ).resolves.toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
    await expect(
      createStopEnrollmentRepository(execute).stopEnrollment(command),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});

describe("remaining protected Sending commands", () => {
  it("passes exact Resume identity and keeps held distinct", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: { outcome: "held" },
      },
    ]);
    await expect(
      createResumeEnrollmentRepository(execute).resumeEnrollment(command),
    ).resolves.toEqual({ outcome: "held" });
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(9),
      id(3),
      id(4),
    ]);
  });

  it("never turns unavailable Reassign capability into success", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: { outcome: "capability_unavailable" },
      },
    ]);
    await expect(
      createReassignEnrollmentRepository(execute).reassignEnrollment({
        actorMemberId: command.actorMemberId,
        actorAuthUserId: command.actorAuthUserId,
        enrollmentId: command.enrollmentId,
        correlationId: command.correlationId,
        targetInboxId: id(6),
        acknowledged: true,
      }),
    ).resolves.toEqual({ outcome: "capability_unavailable" });
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      id(6),
      true,
      id(4),
    ]);
  });

  it("preserves a null provider transition when a paused campaign stays paused", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: {
          outcome: "resume_requested",
          sendingInboxId: id(8),
          transitionId: null,
          resumeTransitionCount: 0,
          waitingCandidateCount: 3,
        },
      },
    ]);
    await expect(
      createResumeMailboxSendsRepository(execute).resumeMailboxSends({
        actorMemberId: id(1),
        actorAuthUserId: id(2),
        sendingInboxId: id(8),
        correlationId: id(4),
      }),
    ).resolves.toMatchObject({
      outcome: "resume_requested",
      transitionId: null,
    });
  });
});
