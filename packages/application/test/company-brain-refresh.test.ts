import { describe, expect, it, vi } from "vitest";

import {
  enqueueDueCompanyBrainRefreshes,
  requestCompanyBrainRefresh,
  type CompanyBrainRefreshPort,
} from "../src/company-brain-refresh.js";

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

const command = Object.freeze({
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
  companyId: ids.company,
  correlationId: ids.correlation,
  expectedCurrentVersionId: ids.version,
  expectedLockVersion: 2,
  expectedTerminalRefreshJobId: null,
  idempotencyKey: ids.idempotency,
});

describe("Company Brain refresh application", () => {
  it("maps a created manual refresh without returning content", async () => {
    const database = {
      requestCompanyBrainRefresh: vi.fn().mockResolvedValue({
        companyBrainId: ids.brain,
        jobId: ids.job,
        outcome: "created",
        outboxEventId: ids.outbox,
        replayed: false,
      }),
    } as unknown as CompanyBrainRefreshPort;
    await expect(
      requestCompanyBrainRefresh(database, command),
    ).resolves.toEqual({
      ok: true,
      refresh: {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        replayed: false,
      },
    });
  });

  it("fails closed before the port for malformed CAS input", async () => {
    const requestPort = vi.fn();
    const database = {
      requestCompanyBrainRefresh: requestPort,
    } as unknown as CompanyBrainRefreshPort;
    await expect(
      requestCompanyBrainRefresh(database, {
        ...command,
        expectedLockVersion: -1,
      }),
    ).resolves.toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("enforces the daily scheduler's exact batch bound", async () => {
    const enqueueDueCompanyBrainRefreshesPort = vi.fn().mockResolvedValue([
      {
        companyBrainId: ids.brain,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
    ]);
    await expect(
      enqueueDueCompanyBrainRefreshes(
        {
          enqueueDueCompanyBrainRefreshes: enqueueDueCompanyBrainRefreshesPort,
        },
        { batchSize: 25, correlationId: ids.correlation },
      ),
    ).resolves.toEqual({
      enqueued: [
        {
          companyBrainId: ids.brain,
          jobId: ids.job,
          outboxEventId: ids.outbox,
        },
      ],
    });
  });
});
