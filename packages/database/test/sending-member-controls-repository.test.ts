import { describe, expect, it, vi } from "vitest";

import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";
import { createStopEnrollmentRepository } from "../src/sending-member-controls-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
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
