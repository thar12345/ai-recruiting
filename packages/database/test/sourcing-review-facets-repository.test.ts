import { describe, expect, it, vi } from "vitest";

import {
  createSourcingReviewFacetsRepository,
  type SourcingReviewFacetsQueryExecutor,
} from "../src/sourcing-review-facets-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  runId: "44444444-4444-4444-8444-444444444444",
  resultOne: "55555555-5555-4555-8555-555555555551",
  resultTwo: "55555555-5555-4555-8555-555555555552",
  resultThree: "55555555-5555-4555-8555-555555555553",
  strategyVersionId: "66666666-6666-4666-8666-666666666666",
  profileSnapshotId: "77777777-7777-4777-8777-777777777777",
  candidacyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  brainVersionId: "88888888-8888-4888-8888-888888888888",
  brainItemId: "99999999-9999-4999-8999-999999999999",
};
const safeError = "The review facets are unavailable.";
const command = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  includeProfiles: false,
  resultIds: Object.freeze([ids.resultOne, ids.resultTwo, ids.resultThree]),
  roleId: ids.roleId,
  runId: ids.runId,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingReviewFacetsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingReviewFacetsRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

const runJson = {
  approvedCount: 1,
  readyCount: 1,
  rejectedCount: 1,
  rejectionReasons: {
    brain: [
      {
        itemId: ids.brainItemId,
        stableKey: "moves_too_often",
        text: "Moves too often for this team",
      },
    ],
    brainVersionId: ids.brainVersionId,
    standardCatalogVersion: 1,
    standards: [
      "too_senior",
      "too_junior",
      "wrong_industry",
      "tenure_too_long",
      "already_done_exact_role",
    ],
  },
  roleActive: true,
  roleBrainApproved: true,
  runId: ids.runId,
  runSuperseded: false,
  unavailableCount: 0,
  undecidedCount: 1,
};

function rowJson(overrides: Record<string, unknown> = {}) {
  return {
    candidacyId: ids.candidacyId,
    candidacyLockVersion: "0",
    decision: null,
    profileSnapshotId: ids.profileSnapshotId,
    resultId: ids.resultOne,
    reviewable: true,
    reviewDisposition: "pending",
    strategyVersionId: ids.strategyVersionId,
    unavailableReason: null,
    ...overrides,
  };
}

function envelope(
  rows: readonly Record<string, unknown>[] = [
    rowJson(),
    rowJson({
      decision: {
        action: "approve",
        actorDisplayName: "Facet Reviewer",
        actorMemberId: ids.actorMemberId,
        feedback: null,
        occurredAt: "2026-10-08T23:29:44.62808+00:00",
      },
      resultId: ids.resultTwo,
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    }),
    rowJson({
      decision: {
        action: "reject",
        actorDisplayName: null,
        actorMemberId: ids.actorMemberId,
        feedback: {
          note: "Note",
          sourceKind: "standard",
          sourceText: "Too senior",
        },
        occurredAt: "2026-10-08T23:30:00Z",
      },
      resultId: ids.resultThree,
      reviewable: false,
      reviewDisposition: "rejected",
      unavailableReason: "already_decided",
    }),
  ],
) {
  return [
    { outcome: "loaded", rowJson: null, runJson },
    ...rows.map((row) => ({ outcome: "loaded", rowJson: row, runJson: null })),
  ];
}

describe("createSourcingReviewFacetsRepository", () => {
  it("maps the run row and three result rows, passing the exact id array", async () => {
    const { port, execute } = repository(envelope());
    const result = await port.loadSourcingRunReviewFacets(command);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.run).toMatchObject({
      approvedCount: 1,
      roleActive: true,
      runId: ids.runId,
      runSuperseded: false,
      undecidedCount: 1,
    });
    expect(result.run.rejectionReasons.brain[0]?.text).toBe(
      "Moves too often for this team",
    );
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      candidacyLockVersion: "0",
      decision: null,
      profile: null,
      reviewable: true,
      unavailableReason: null,
    });
    expect(result.rows[1]?.decision).toEqual({
      action: "approve",
      actorDisplayName: "Facet Reviewer",
      actorMemberId: ids.actorMemberId,
      feedback: null,
      occurredAt: new Date("2026-10-08T23:29:44.628Z"),
    });
    expect(result.rows[2]?.decision).toMatchObject({
      action: "reject",
      actorDisplayName: null,
      feedback: {
        note: "Note",
        sourceKind: "standard",
        sourceText: "Too senior",
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    const call = execute.mock.calls[0]!;
    expect(call[0].join("?")).toContain(
      "private.load_sourcing_run_review_facets(",
    );
    expect(call[4]).toBe(command.runId);
    expect(call[5]).toEqual(command.resultIds);
    expect(call[6]).toBe(false);
  });

  it("reads the saved reason of an approval", async () => {
    const approved = envelope([
      rowJson({
        decision: {
          action: "approve",
          actorDisplayName: "Facet Reviewer",
          actorMemberId: ids.actorMemberId,
          feedback: {
            note: "Shipped the same platform",
            sourceKind: "approval",
            sourceText: "Strong trajectory, Other",
          },
          occurredAt: "2026-10-08T23:29:44Z",
        },
        reviewable: false,
        reviewDisposition: "approved",
        unavailableReason: "already_decided",
      }),
    ]);
    const result = await repository(approved).port.loadSourcingRunReviewFacets({
      ...command,
      resultIds: [ids.resultOne],
    });
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.rows[0]?.decision?.feedback).toEqual({
      note: "Shipped the same platform",
      sourceKind: "approval",
      sourceText: "Strong trajectory, Other",
    });
  });

  it("decodes a v2 profile when asked and flags an unsupported version", async () => {
    const withProfile = (version: number) =>
      envelope([
        rowJson({
          profile: { currentEmployment: [], fullName: "Ada Lovelace" },
          profileSchemaVersion: version,
        }),
      ]);
    const asked = {
      ...command,
      includeProfiles: true,
      resultIds: [ids.resultOne],
    };

    const supported = await repository(
      withProfile(2),
    ).port.loadSourcingRunReviewFacets(asked);
    if (supported.outcome !== "loaded") throw new Error("unreachable");
    expect(supported.rows[0]?.profile).toMatchObject({
      profile: { fullName: "Ada Lovelace" },
      schemaVersion: 2,
      status: "loaded",
    });

    const unsupported = await repository(
      withProfile(99),
    ).port.loadSourcingRunReviewFacets(asked);
    if (unsupported.outcome !== "loaded") throw new Error("unreachable");
    expect(unsupported.rows[0]?.profile).toEqual({
      status: "unsupported_profile",
    });
  });

  it("refuses more than one hundred ids and a malformed id before executing", async () => {
    const { port, execute } = repository([]);
    const tooMany = Array.from(
      { length: 101 },
      (_, index) =>
        `55555555-5555-4555-8555-${String(index).padStart(12, "0")}`,
    );
    await expect(
      port.loadSourcingRunReviewFacets({ ...command, resultIds: tooMany }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      port.loadSourcingRunReviewFacets({ ...command, resultIds: ["nope"] }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      port.loadSourcingRunReviewFacets({ ...command, runId: "" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "invalid_request",
  ])("returns the %s refusal unchanged", async (outcome) => {
    const { port } = repository([{ outcome, rowJson: null, runJson: null }]);
    await expect(port.loadSourcingRunReviewFacets(command)).resolves.toEqual({
      outcome,
    });
  });

  it("returns the run row alone for an empty page", async () => {
    const { port } = repository(envelope([]));
    const result = await port.loadSourcingRunReviewFacets({
      ...command,
      resultIds: [],
    });
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.rows).toEqual([]);
  });

  it.each([
    ["an extra key on a row", () => envelope([rowJson({ extra: true })])],
    [
      "a profile when none was requested",
      () => envelope([rowJson({ profile: {}, profileSchemaVersion: 2 })]),
    ],
    [
      "reviewable disagreeing with its reason",
      () => envelope([rowJson({ unavailableReason: "suppressed" })]),
    ],
    [
      "an unknown unavailable reason",
      () =>
        envelope([rowJson({ reviewable: false, unavailableReason: "bogus" })]),
    ],
    [
      "an unknown disposition",
      () => envelope([rowJson({ reviewDisposition: "maybe" })]),
    ],
    [
      "a lock version that is not decimal",
      () => envelope([rowJson({ candidacyLockVersion: "01" })]),
    ],
    [
      "a run for another run id",
      () => [
        {
          outcome: "loaded",
          rowJson: null,
          runJson: { ...runJson, runId: ids.resultOne },
        },
      ],
    ],
    [
      "a decision with a bad timestamp",
      () =>
        envelope([
          rowJson({
            decision: {
              action: "approve",
              actorDisplayName: null,
              actorMemberId: ids.actorMemberId,
              feedback: null,
              occurredAt: "yesterday",
            },
            reviewable: false,
            unavailableReason: "already_decided",
          }),
        ]),
    ],
    [
      "a negative count",
      () => [
        {
          outcome: "loaded",
          rowJson: null,
          runJson: { ...runJson, undecidedCount: -1 },
        },
      ],
    ],
    [
      "a refusal that carries data",
      () => [{ outcome: "run_not_found", rowJson: null, runJson }],
    ],
    ["no rows", () => []],
  ])("throws only the safe error for %s", async (_label, build) => {
    const { port } = repository(build());
    await expect(port.loadSourcingRunReviewFacets(command)).rejects.toThrow(
      safeError,
    );
  });

  it("throws only the safe error when the executor rejects", async () => {
    const execute = vi
      .fn<SourcingReviewFacetsQueryExecutor>()
      .mockRejectedValue(new Error("password=secret host=db.internal"));
    const port = createSourcingReviewFacetsRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(port.loadSourcingRunReviewFacets(command)).rejects.toThrow(
      safeError,
    );
  });
});
