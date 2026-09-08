import { describe, expect, it, vi } from "vitest";
import { campaignPublicationRefusalCodes } from "@provena/application";
import {
  createCampaignPublicationRepository,
  type CampaignPublicationQueryExecutor,
} from "../src/campaign-publication-repository.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  candidacyIds: [id(5), id(4)],
  idempotencyKey: id(6),
  correlationId: id(7),
};
const empty = { schemaVersion: 1, excluded: [] };
const result = {
  outcome: "published",
  batchId: id(8),
  campaignVersionId: id(9),
  publishedCount: 2,
  exclusions: empty,
};
function setup(value: unknown) {
  const execute = vi
    .fn<CampaignPublicationQueryExecutor>()
    .mockResolvedValue(value);
  return {
    execute,
    port: createCampaignPublicationRepository(
      execute,
      () => new Error("safe database failure"),
    ),
  };
}
describe("protected publication adapter", () => {
  it("passes actor pair and sorted IDs without a trusted hash or copy pointer", async () => {
    const { execute, port } = setup([result]);
    await expect(port.publishCampaignMembers(command)).resolves.toEqual(result);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      [id(4), id(5)],
      id(6),
      id(7),
    ]);
  });
  it.each(campaignPublicationRefusalCodes)(
    "preserves %s without invented success fields",
    async (outcome) => {
      const { port } = setup([
        {
          outcome,
          batchId: null,
          publishedCount: null,
          exclusions: null,
          campaignVersionId: null,
        },
      ]);
      await expect(port.publishCampaignMembers(command)).resolves.toEqual({
        outcome,
      });
    },
  );
  it("preserves exact replay exclusions", async () => {
    const value = {
      ...result,
      outcome: "replayed",
      publishedCount: 1,
      exclusions: {
        schemaVersion: 1,
        excluded: [{ candidacyId: id(5), reason: "suppressed" }],
      },
    };
    await expect(
      setup([value]).port.publishCampaignMembers(command),
    ).resolves.toEqual(value);
  });
  it("all excluded is an attempt without a batch", async () => {
    const exclusions = {
      schemaVersion: 1,
      excluded: command.candidacyIds.map((candidacyId) => ({
        candidacyId,
        reason: "not_in_ready_pool",
      })),
    };
    await expect(
      setup([
        {
          outcome: "nothing_published",
          batchId: null,
          campaignVersionId: null,
          publishedCount: 0,
          exclusions,
        },
      ]).port.publishCampaignMembers(command),
    ).resolves.toEqual({ outcome: "nothing_published", exclusions });
  });
  it.each(
    [
      [{ ...result, exclusions: [] }],
      [{ ...result, publishedCount: 1 }],
      [{ ...result, outcome: "replayed", batchId: null }],
      [
        {
          ...result,
          publishedCount: 1,
          exclusions: {
            schemaVersion: 1,
            excluded: [{ candidacyId: id(99), reason: "suppressed" }],
          },
        },
      ],
      [{ ...result, outcome: "client_review_required" }],
      [
        {
          ...result,
          exclusions: { schemaVersion: 1, excluded: [], personName: "private" },
        },
      ],
      [],
      [result, result],
    ].map((value) => ({ value })),
  )("rejects malformed or incoherent stored result %#", async ({ value }) => {
    await expect(
      setup(value).port.publishCampaignMembers(command),
    ).rejects.toThrow("safe database failure");
  });
  it("rejects duplicate selection before a query", async () => {
    const { execute, port } = setup([result]);
    await expect(
      port.publishCampaignMembers({ ...command, candidacyIds: [id(4), id(4)] }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });
  it("retries only explicitly rolled-back serialization failures, at most three attempts", async () => {
    const { execute, port } = setup([result]);
    execute
      .mockRejectedValueOnce({ code: "40001" })
      .mockRejectedValueOnce({ code: "P2010", meta: { code: "40001" } });
    await expect(port.publishCampaignMembers(command)).resolves.toEqual(result);
    expect(execute).toHaveBeenCalledTimes(3);
    execute.mockClear().mockRejectedValue({ code: "40001" });
    await expect(port.publishCampaignMembers(command)).rejects.toThrow(
      "safe database failure",
    );
    expect(execute).toHaveBeenCalledTimes(3);
  });
  it("never repeats a query after an unknown commit response", async () => {
    const { execute, port } = setup([result]);
    execute.mockRejectedValue(new Error("connection lost"));
    await expect(port.publishCampaignMembers(command)).rejects.toThrow(
      "safe database failure",
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it.each(["40001", "40P01"])(
    "retries the actual Prisma adapter's explicit rollback code %s",
    async (originalCode) => {
      const { execute, port } = setup([result]);
      execute.mockRejectedValueOnce({
        code: "P2010",
        meta: {
          driverAdapterError: {
            cause: { originalCode, kind: "TransactionWriteConflict" },
          },
        },
      });
      await expect(port.publishCampaignMembers(command)).resolves.toEqual(
        result,
      );
      expect(execute).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    {
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalCode: "23505" } } },
    },
    {
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalMessage: "40001" } } },
    },
    { code: "P2010", meta: { driverAdapterError: null } },
    { code: "P2034" },
  ])("refuses unproven retry evidence %j", async (error) => {
    const { execute, port } = setup([result]);
    execute.mockRejectedValue(error);
    await expect(port.publishCampaignMembers(command)).rejects.toThrow(
      "safe database failure",
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("Ready pool and acknowledgement", () => {
  const person = {
    candidacyId: id(4),
    personId: id(10),
    fullName: "Synthetic Person",
    currentTitle: null,
    currentCompanyName: null,
    currentTier: 2,
    currentRankingReason: null,
    updatedAt: "2026-09-06T12:00:00Z",
    suppression: null,
    otherRoleTitle: null,
  };
  it("keeps empty authorized pools distinct from unavailable", async () => {
    await expect(
      setup([{ outcome: "loaded", row: null }]).port.loadReadyPool(command),
    ).resolves.toEqual({ outcome: "loaded", rows: [] });
    await expect(setup([]).port.loadReadyPool(command)).resolves.toEqual({
      outcome: "unavailable",
    });
  });
  it("parses names only on protected reads", async () => {
    const { port } = setup([
      { outcome: "loaded", row: null },
      { outcome: "loaded", row: person },
    ]);
    await expect(port.loadReadyPool(command)).resolves.toEqual({
      outcome: "loaded",
      rows: [{ ...person, updatedAt: new Date(person.updatedAt) }],
    });
  });
  it("fails a whole facet on a malformed suppression or duplicate person row", async () => {
    for (const rows of [
      [
        { outcome: "loaded", row: null },
        {
          outcome: "loaded",
          row: {
            ...person,
            suppression: {
              id: id(11),
              reason: "unknown",
              addedByName: null,
              addedAt: person.updatedAt,
            },
          },
        },
      ],
      [
        { outcome: "loaded", row: null },
        { outcome: "loaded", row: person },
        { outcome: "loaded", row: person },
      ],
    ])
      await expect(setup(rows).port.loadReadyPool(command)).resolves.toEqual({
        outcome: "unavailable",
      });
  });
  // Migration 8 narrowed the column's vocabulary to include `complaint` and
  // drop `unsubscribe`/`bounce`, and this reader was left validating the old
  // list -- so the first complaint row ever written would have made the whole
  // facet read as unavailable. Nothing caught it because no such row existed:
  // M11's triggered command is the first thing that can produce one. Every
  // writable reason is exercised, so a future narrowing cannot pass by being
  // silent about the value it removed.
  it.each(["client_dnc", "complaint", "manual", "not_interested", "other"])(
    "reads back a suppression whose reason is %s",
    async (reason) => {
      const suppression = {
        id: id(11),
        reason,
        addedByName: null,
        addedAt: person.updatedAt,
      };
      await expect(
        setup([
          { outcome: "loaded", row: null },
          { outcome: "loaded", row: { ...person, suppression } },
        ]).port.loadReadyPool(command),
      ).resolves.toEqual({
        outcome: "loaded",
        rows: [
          {
            ...person,
            suppression: {
              ...suppression,
              addedAt: new Date(person.updatedAt),
            },
            updatedAt: new Date(person.updatedAt),
          },
        ],
      });
    },
  );
  it.each(["unsubscribe", "bounce"])(
    "refuses a retired reason %s the column can no longer produce",
    async (reason) => {
      await expect(
        setup([
          { outcome: "loaded", row: null },
          {
            outcome: "loaded",
            row: {
              ...person,
              suppression: {
                id: id(11),
                reason,
                addedByName: null,
                addedAt: person.updatedAt,
              },
            },
          },
        ]).port.loadReadyPool(command),
      ).resolves.toEqual({ outcome: "unavailable" });
    },
  );
  it.each(["dismissed", "already_dismissed", "not_found", "actor_forbidden"])(
    "preserves %s acknowledgement",
    async (outcome) => {
      await expect(
        setup([{ outcome }]).port.dismissPublicationBatchSummary({
          ...command,
          batchId: id(8),
        }),
      ).resolves.toEqual({ outcome });
    },
  );
});
