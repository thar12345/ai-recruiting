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
        claimMode: "perform",
        controlGeneration: BigInt(2),
        controlRequestId: id("7"),
        correlationId: id("6"),
        effectClaimToken: id("8"),
        effectGeneration: BigInt(3),
        kind: "stop",
        leadEmail: "person@example.test",
        outcome: "claimed",
        ownerGeneration: BigInt(4),
        providerCampaignExternalId: "provider-campaign-1",
        providerCampaignId: id("4"),
        providerConnectionId: id("3"),
        transitionId: id("1"),
      },
    ]);

    await expect(
      createEnrollmentControlRepository(execute).claimEnrollmentControl({
        claimToken: id("2"),
        effectToken: id("8"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "stop-enrollment-v1:event",
      }),
    ).resolves.toMatchObject({ controlGeneration: 2, outcome: "claimed" });
    expect(sqlText(execute)).toContain(
      "from private.claim_enrollment_control_request(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id("1"),
      "stop-enrollment-v1:event",
      id("2"),
      id("8"),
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
        effectToken: id("8"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "worker",
      }),
    ).resolves.toEqual({ outcome: "ineligible" });
  });

  it("loads runnable and operator recovery from independent inventories", async () => {
    const execute = vi
      .fn<EnrollmentControlQueryExecutor>()
      .mockResolvedValueOnce([
        { recoveryKind: "process", transitionId: id("1") },
      ])
      .mockResolvedValueOnce([{ transitionId: id("2") }]);
    const repository = createEnrollmentControlRepository(execute);

    await expect(repository.listEnrollmentControlRecovery(25)).resolves.toEqual(
      [{ recoveryKind: "process", transitionId: id("1") }],
    );
    await expect(
      repository.listEnrollmentControlOperatorAttention(25),
    ).resolves.toEqual([{ transitionId: id("2") }]);
    expect(execute.mock.calls[0]?.[0].join("$")).toContain(
      "private.list_enrollment_control_recovery(",
    );
    expect(execute.mock.calls[1]?.[0].join("$")).toContain(
      "private.list_enrollment_control_operator_attention(",
    );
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
        effectToken: id("8"),
        leaseSeconds: 120,
        transitionId: id("1"),
        workerId: "worker",
      }),
    ).rejects.toMatchObject({
      code: "invalid_result",
    } satisfies Partial<EnrollmentControlRepositoryError>);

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
    ).rejects.toMatchObject({
      code: "query_failed",
    } satisfies Partial<EnrollmentControlRepositoryError>);
  });
});
