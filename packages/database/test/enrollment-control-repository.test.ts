import { describe, expect, it, vi } from "vitest";

import {
  createEnrollmentControlRepository,
  EnrollmentControlRepositoryError,
  type EnrollmentControlQueryExecutor,
} from "../src/enrollment-control-repository.js";

const id = (suffix: string) =>
  `47000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

function sqlText(
  execute: ReturnType<typeof vi.fn<EnrollmentControlQueryExecutor>>,
) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

describe("enrollment control repository", () => {
  it("maps the protected claim without exposing address data to the event", async () => {
    const execute = vi.fn<EnrollmentControlQueryExecutor>().mockResolvedValue([
      {
        cause: "suppression",
        controlGeneration: BigInt(2),
        correlationId: id("6"),
        kind: "stop",
        leadEmail: "person@example.test",
        outcome: "claimed",
        providerCampaignExternalId: "provider-campaign-1",
        providerCampaignId: id("4"),
        providerConnectionId: id("3"),
        transitionId: id("1"),
      },
    ]);

    await expect(
      createEnrollmentControlRepository(execute).claimEnrollmentControl({
        claimToken: id("2"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "stop-enrollment-v1:event",
      }),
    ).resolves.toMatchObject({ controlGeneration: 2, outcome: "claimed" });
    expect(sqlText(execute)).toContain(
      "from private.claim_enrollment_control_transition(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id("1"),
      "stop-enrollment-v1:event",
      id("2"),
      120,
    ]);
  });

  it("preserves a pre-provider eligibility refusal", async () => {
    const execute = vi
      .fn<EnrollmentControlQueryExecutor>()
      .mockResolvedValue([{ outcome: "ineligible" }]);
    await expect(
      createEnrollmentControlRepository(execute).claimEnrollmentControl({
        claimToken: id("2"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "worker",
      }),
    ).resolves.toEqual({ outcome: "ineligible" });
  });

  it("uses the Resume settlement function and serializes the observation clock", async () => {
    const execute = vi
      .fn<EnrollmentControlQueryExecutor>()
      .mockResolvedValue([{ outcome: "resumed", unconfirmedAttempts: 0 }]);
    const observedAt = new Date("2026-09-08T14:00:01.000Z");
    await expect(
      createEnrollmentControlRepository(execute).settleEnrollmentControl({
        claimToken: id("2"),
        controlGeneration: 3,
        kind: "resume",
        readback: {
          leadInterestStatus: null,
          leadState: "active",
          observedAt,
          providerCampaignId: id("4"),
          scope: "lead",
        },
        transitionId: id("1"),
      }),
    ).resolves.toEqual({ outcome: "resumed", unconfirmedAttempts: 0 });
    expect(sqlText(execute)).toContain("private.record_enrollment_resumed(");
    expect(execute.mock.calls[0]?.[4]).toContain(observedAt.toISOString());
  });

  it("fails closed on malformed rows and query errors", async () => {
    const malformed = vi
      .fn<EnrollmentControlQueryExecutor>()
      .mockResolvedValue([{ outcome: "claimed" }]);
    await expect(
      createEnrollmentControlRepository(malformed).claimEnrollmentControl({
        claimToken: id("2"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "worker",
      }),
    ).rejects.toMatchObject<Partial<EnrollmentControlRepositoryError>>({
      code: "invalid_result",
    });

    const failed = vi
      .fn<EnrollmentControlQueryExecutor>()
      .mockRejectedValue(new Error("private database detail"));
    await expect(
      createEnrollmentControlRepository(failed).markEnrollmentControlDispatched(
        {
          claimToken: id("2"),
          transitionId: id("1"),
        },
      ),
    ).rejects.toMatchObject<Partial<EnrollmentControlRepositoryError>>({
      code: "query_failed",
    });
  });
});
