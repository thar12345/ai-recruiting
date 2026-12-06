import { describe, expect, it, vi } from "vitest";

import {
  createCompanyOverviewRepository,
  type CompanyOverviewQueryExecutor,
} from "../src/company-overview-repository.js";

const session = Object.freeze({
  authUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  memberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
});
const companyId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const domainId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const releasedAt = new Date("2026-12-05T10:00:00.000Z");

const inboxRow = Object.freeze({
  domainFailureCode: null,
  domainId,
  domainName: "warpcareers.example",
  domainOrderedAt: new Date("2026-08-01T00:00:00.000Z"),
  domainStatus: "ready",
  holdingRoleId: roleId,
  holdingRoleTitle: "Sr SDR",
  inboxEmail: "sarah@warpcareers.example",
  inboxFirstName: "Sarah",
  inboxId: "11111111-1111-4111-8111-111111111111",
  inboxLastName: "Chen",
  inboxLocalPart: "sarah",
  inboxReleasedAt: null,
  inboxSafeToSendAt: new Date("2026-08-20T00:00:00.000Z"),
  inboxWarmupHealthScore: 96,
  inboxWarmupStartedAt: new Date("2026-08-10T00:00:00.000Z"),
  inboxWarmupStatus: "ready",
});

function repository(result: readonly Record<string, unknown>[]) {
  const execute = vi.fn<CompanyOverviewQueryExecutor>(async () => result);
  return {
    execute,
    repository: createCompanyOverviewRepository(
      execute,
      () => new Error("The runtime database is unavailable."),
      session,
    ),
  };
}

describe("the Company sending register adapter", () => {
  it("reads the release time with the rest of each mailbox", async () => {
    const { execute, repository: companies } = repository([
      { ...inboxRow, inboxReleasedAt: releasedAt },
      {
        ...inboxRow,
        inboxEmail: "priya@warpcareers.example",
        inboxId: "22222222-2222-4222-8222-222222222222",
        inboxLocalPart: "priya",
      },
    ]);

    const [domain] =
      await companies.loadCompanySendingInfrastructure(companyId);

    expect(execute.mock.calls[0]?.[0].join("")).toContain(
      'loaded.inbox_released_at as "inboxReleasedAt"',
    );
    expect(domain?.inboxes.map((inbox) => inbox.releasedAt)).toEqual([
      releasedAt,
      null,
    ]);
  });

  it("reads a release time the driver returns as text", async () => {
    const { repository: companies } = repository([
      { ...inboxRow, inboxReleasedAt: "2026-12-05T10:00:00.000Z" },
    ]);

    const [domain] =
      await companies.loadCompanySendingInfrastructure(companyId);

    expect(domain?.inboxes[0]?.releasedAt).toEqual(releasedAt);
  });

  // Reading either as "not released" would list a mailbox its Role no longer
  // holds as ready to send.
  it.each([
    [
      "an unreadable release time",
      { ...inboxRow, inboxReleasedAt: "not a time" },
    ],
    [
      "a database that does not return the release time",
      Object.fromEntries(
        Object.entries(inboxRow).filter(([key]) => key !== "inboxReleasedAt"),
      ),
    ],
  ])("refuses %s", async (_case, row) => {
    const { repository: companies } = repository([row]);

    await expect(
      companies.loadCompanySendingInfrastructure(companyId),
    ).rejects.toThrow("The runtime database is unavailable.");
  });

  it("lists a domain that holds no mailbox", async () => {
    const { repository: companies } = repository([
      {
        ...inboxRow,
        inboxEmail: null,
        inboxFirstName: null,
        inboxId: null,
        inboxLastName: null,
        inboxLocalPart: null,
        inboxReleasedAt: null,
        inboxSafeToSendAt: null,
        inboxWarmupHealthScore: null,
        inboxWarmupStartedAt: null,
        inboxWarmupStatus: null,
      },
    ]);

    const [domain] =
      await companies.loadCompanySendingInfrastructure(companyId);

    expect(domain?.inboxes).toEqual([]);
  });
});
