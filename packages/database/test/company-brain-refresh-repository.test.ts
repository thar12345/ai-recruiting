import { describe, expect, it, vi } from "vitest";

import { createCompanyBrainRefreshRepository } from "../src/company-brain-refresh-repository.js";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  brain: "00000000-0000-4000-8000-000000000002",
  company: "00000000-0000-4000-8000-000000000003",
  correlation: "00000000-0000-4000-8000-000000000004",
  idempotency: "00000000-0000-4000-8000-000000000005",
  job: "00000000-0000-4000-8000-000000000006",
  member: "00000000-0000-4000-8000-000000000007",
  outbox: "00000000-0000-4000-8000-000000000008",
  version: "00000000-0000-4000-8000-000000000009",
});

describe("Company Brain refresh repository", () => {
  it("maps a bounded due sweep", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
    ]);
    await expect(
      createCompanyBrainRefreshRepository(
        execute,
      ).enqueueDueCompanyBrainRefreshes({
        batchSize: 25,
        correlationId: ids.correlation,
      }),
    ).resolves.toEqual([
      {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
    ]);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.enqueue_due_company_brain_refreshes",
    );
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "?::pg_catalog.int4",
    );
    expect(execute.mock.calls[0]?.[0].join("?")).not.toContain(
      "pg_catalog.integer",
    );
  });

  it("passes exact refresh CAS and nullable retry identity", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outcome: "created",
        outboxEventId: ids.outbox,
        replayed: false,
      },
    ]);
    await expect(
      createCompanyBrainRefreshRepository(execute).requestCompanyBrainRefresh({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        companyId: ids.company,
        correlationId: ids.correlation,
        expectedCurrentVersionId: ids.version,
        expectedLockVersion: 4,
        expectedTerminalRefreshJobId: null,
        idempotencyKey: ids.idempotency,
      }),
    ).resolves.toMatchObject({ outcome: "created" });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.request_company_brain_refresh",
    );
  });

  it("rejects malformed protected results", async () => {
    const unavailable = new Error("sanitized");
    await expect(
      createCompanyBrainRefreshRepository(
        vi.fn().mockResolvedValue([
          {
            companyBrainId: null,
            extra: true,
            jobId: null,
            outcome: "not_due",
            outboxEventId: null,
            replayed: false,
          },
        ]),
        () => unavailable,
      ).requestCompanyBrainRefresh({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        companyId: ids.company,
        correlationId: ids.correlation,
        expectedCurrentVersionId: ids.version,
        expectedLockVersion: 4,
        expectedTerminalRefreshJobId: null,
        idempotencyKey: ids.idempotency,
      }),
    ).rejects.toBe(unavailable);
  });
});
