import { describe, expect, it, vi } from "vitest";

import { createCompanyBrainRecoveryRepository } from "../src/company-brain-recovery-repository.js";

const ids = Object.freeze({
  actorAuthUser: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  brain: "00000000-0000-4000-8000-000000000501",
  company: "00000000-0000-4000-8000-000000000401",
  correlation: "00000000-0000-4000-8000-000000000113",
  idempotency: "00000000-0000-4000-8000-000000000114",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
});

const command = Object.freeze({
  actorAuthUserId: ids.actorAuthUser,
  actorMemberId: ids.actorMember,
  companyId: ids.company,
  correlationId: ids.correlation,
  idempotencyKey: ids.idempotency,
});

describe("Company Brain recovery repository", () => {
  it("maps a replay with its original persisted IDs", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outcome: "replayed",
        outboxEventId: ids.outbox,
        replayed: true,
      },
    ]);
    await expect(
      createCompanyBrainRecoveryRepository(execute).startCompanyBrainGeneration(
        command,
      ),
    ).resolves.toEqual({
      companyBrainId: ids.brain,
      jobId: ids.job,
      outcome: "replayed",
      outboxEventId: ids.outbox,
      replayed: true,
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("maps an exact retry conflict without IDs", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        companyBrainId: null,
        jobId: null,
        outcome: "active_job_exists",
        outboxEventId: null,
        replayed: false,
      },
    ]);
    await expect(
      createCompanyBrainRecoveryRepository(execute).retryCompanyBrainGeneration(
        {
          ...command,
          expectedLockVersion: 0,
          expectedTerminalJobId: ids.job,
        },
      ),
    ).resolves.toEqual({
      companyBrainId: null,
      jobId: null,
      outcome: "active_job_exists",
      outboxEventId: null,
      replayed: false,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "?::pg_catalog.int8",
    );
  });

  it.each([
    { rows: [] },
    {
      rows: [
        {
          companyBrainId: ids.brain,
          extra: "unsafe",
          jobId: ids.job,
          outcome: "created",
          outboxEventId: ids.outbox,
          replayed: false,
        },
      ],
    },
    {
      rows: [
        {
          companyBrainId: ids.brain,
          jobId: ids.job,
          outcome: "created",
          outboxEventId: ids.outbox,
          replayed: true,
        },
      ],
    },
  ])("rejects malformed protected output %#", async ({ rows }) => {
    const unavailable = new Error("sanitized unavailable");
    await expect(
      createCompanyBrainRecoveryRepository(
        vi.fn().mockResolvedValue(rows),
        () => unavailable,
      ).startCompanyBrainGeneration(command),
    ).rejects.toBe(unavailable);
  });

  it("rejects invalid input before querying", async () => {
    const execute = vi.fn();
    await expect(
      createCompanyBrainRecoveryRepository(execute).retryCompanyBrainGeneration(
        {
          ...command,
          expectedLockVersion: -1,
          expectedTerminalJobId: ids.job,
        },
      ),
    ).rejects.toThrow("Company Brain recovery database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });
});
