import { describe, expect, it } from "vitest";

import {
  parseReassignEnrollmentCommand,
  parseReassignEnrollmentResult,
  parseResumeEnrollmentResult,
  parseResumeMailboxSendsCommand,
  parseResumeMailboxSendsResult,
  parseStopEnrollmentCommand,
  parseStopEnrollmentResult,
} from "../src/sending-member-controls.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(5),
  enrollmentId: id(3),
  correlationId: id(4),
};

describe("protected Stop enrollment contract", () => {
  it("accepts only the exact actor-pair and intent identity", () => {
    expect(parseStopEnrollmentCommand(command)).toEqual(command);
    expect(
      parseStopEnrollmentCommand({ ...command, providerLeadId: "lead-1" }),
    ).toBeNull();
    expect(
      parseStopEnrollmentCommand({ ...command, enrollmentId: "bad" }),
    ).toBeNull();
    expect(
      parseStopEnrollmentCommand({ ...command, roleId: "bad" }),
    ).toBeNull();
  });

  it.each(["not_stoppable", "not_found", "unavailable"] as const)(
    "accepts the controlled %s refusal",
    (outcome) =>
      expect(parseStopEnrollmentResult({ outcome })).toEqual({ outcome }),
  );

  it("accepts exact durable intent and rejects invented success", () => {
    expect(
      parseStopEnrollmentResult({
        outcome: "stop_requested",
        enrollmentId: id(3),
        transitionId: id(5),
      }),
    ).toMatchObject({ outcome: "stop_requested", transitionId: id(5) });
    expect(parseStopEnrollmentResult({ outcome: "stopped" })).toBeNull();
  });

  it("keeps Resume and Reassign refusal vocabularies exact", () => {
    expect(parseResumeEnrollmentResult({ outcome: "held" })).toEqual({
      outcome: "held",
    });
    expect(parseResumeEnrollmentResult({ outcome: "resumed" })).toBeNull();
    expect(
      parseReassignEnrollmentCommand({
        actorMemberId: command.actorMemberId,
        actorAuthUserId: command.actorAuthUserId,
        enrollmentId: command.enrollmentId,
        correlationId: command.correlationId,
        targetInboxId: id(6),
        acknowledged: true,
      }),
    ).toMatchObject({ targetInboxId: id(6), acknowledged: true });
    expect(
      parseReassignEnrollmentResult({ outcome: "capability_unavailable" }),
    ).toEqual({ outcome: "capability_unavailable" });
    expect(
      parseReassignEnrollmentResult({
        outcome: "reassigned",
        successorId: id(7),
      }),
    ).toBeNull();
  });

  it("parses campaign-live and paused-campaign mailbox Resume truth", () => {
    const mailbox = {
      actorMemberId: id(1),
      actorAuthUserId: id(2),
      sendingInboxId: id(8),
      correlationId: id(4),
    };
    expect(parseResumeMailboxSendsCommand(mailbox)).toEqual(mailbox);
    expect(
      parseResumeMailboxSendsResult({
        outcome: "resume_requested",
        sendingInboxId: id(8),
        transitionId: null,
        resumeTransitionCount: 0,
        waitingCandidateCount: 4,
      }),
    ).toMatchObject({ outcome: "resume_requested", transitionId: null });
    expect(
      parseResumeMailboxSendsResult({
        outcome: "resume_requested",
        sendingInboxId: id(8),
        transitionId: null,
        resumeTransitionCount: 0,
        waitingCandidateCount: -1,
      }),
    ).toBeNull();
  });
});
