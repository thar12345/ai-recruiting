import { describe, expect, it } from "vitest";

import {
  parseStopEnrollmentCommand,
  parseStopEnrollmentResult,
} from "../src/sending-member-controls.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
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
});
