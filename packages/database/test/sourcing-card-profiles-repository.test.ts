import { describe, expect, it, vi } from "vitest";

import {
  createSourcingCardProfilesRepository,
  type SourcingCardProfilesQueryExecutor,
} from "../src/sourcing-card-profiles-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  runId: "44444444-4444-4444-8444-444444444444",
  resultOne: "55555555-5555-4555-8555-555555555551",
  resultTwo: "55555555-5555-4555-8555-555555555552",
};
const safeError = "The card profiles are unavailable.";
const command = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  includeProfile: false,
  resultIds: Object.freeze([ids.resultOne, ids.resultTwo]),
  roleId: ids.roleId,
  runId: ids.runId,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingCardProfilesQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingCardProfilesRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

function face(overrides: Record<string, unknown> = {}) {
  return {
    location: "Lisbon, Portugal",
    photoUrl: "https://images.example.test/one.jpg",
    resultId: ids.resultOne,
    ...overrides,
  };
}

function envelope(rows: readonly Record<string, unknown>[] = [face()]) {
  return [
    { outcome: "loaded", rowJson: null },
    ...rows.map((row) => ({ outcome: "loaded", rowJson: row })),
  ];
}

describe("createSourcingCardProfilesRepository", () => {
  it("maps each face and passes the exact id array", async () => {
    const { port, execute } = repository(
      envelope([
        face(),
        face({ location: null, photoUrl: null, resultId: ids.resultTwo }),
      ]),
    );
    const result = await port.loadSourcingCardProfiles(command);
    expect(result).toEqual({
      outcome: "loaded",
      rows: [
        {
          location: "Lisbon, Portugal",
          photoUrl: "https://images.example.test/one.jpg",
          profile: null,
          resultId: ids.resultOne,
        },
        {
          location: null,
          photoUrl: null,
          profile: null,
          resultId: ids.resultTwo,
        },
      ],
    });
    expect(execute).toHaveBeenCalledOnce();
    const call = execute.mock.calls[0]!;
    expect(call[0].join("?")).toContain("private.load_sourcing_card_profiles(");
    expect(call[4]).toBe(command.runId);
    expect(call[5]).toEqual(command.resultIds);
    expect(call[6]).toBe(false);
  });

  it("reads a photo that is not an https URL, and blank text, as unknown", async () => {
    const result = await repository(
      envelope([
        face({
          location: "  ",
          photoUrl: "http://images.example.test/one.jpg",
        }),
        face({
          photoUrl: `https://images.example.test/${"a".repeat(2048)}`,
          resultId: ids.resultTwo,
        }),
      ]),
    ).port.loadSourcingCardProfiles(command);
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.rows.map((row) => [row.photoUrl, row.location])).toEqual([
      [null, null],
      [null, "Lisbon, Portugal"],
    ]);
  });

  it("trims a location and keeps at most 300 characters", async () => {
    const result = await repository(
      envelope([face({ location: ` ${"x".repeat(400)} ` })]),
    ).port.loadSourcingCardProfiles(command);
    if (result.outcome !== "loaded") throw new Error("unreachable");
    expect(result.rows[0]?.location).toBe("x".repeat(300));
  });

  it("decodes a v2 profile when asked and flags an unsupported version", async () => {
    const withProfile = (version: number) =>
      envelope([
        face({
          profile: { currentEmployment: [], fullName: "Ada Lovelace" },
          profileSchemaVersion: version,
        }),
      ]);
    const asked = {
      ...command,
      includeProfile: true,
      resultIds: [ids.resultOne],
    };

    const supported = await repository(
      withProfile(2),
    ).port.loadSourcingCardProfiles(asked);
    if (supported.outcome !== "loaded") throw new Error("unreachable");
    expect(supported.rows[0]?.profile).toMatchObject({
      profile: { fullName: "Ada Lovelace" },
      schemaVersion: 2,
      status: "loaded",
    });

    const unsupported = await repository(
      withProfile(99),
    ).port.loadSourcingCardProfiles(asked);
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
      port.loadSourcingCardProfiles({ ...command, resultIds: tooMany }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      port.loadSourcingCardProfiles({ ...command, resultIds: ["nope"] }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      port.loadSourcingCardProfiles({ ...command, runId: "" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "invalid_request",
  ])("returns the %s refusal unchanged", async (outcome) => {
    const { port } = repository([{ outcome, rowJson: null }]);
    await expect(port.loadSourcingCardProfiles(command)).resolves.toEqual({
      outcome,
    });
  });

  it("returns no rows when the marker row stands alone", async () => {
    const result = await repository(envelope([])).port.loadSourcingCardProfiles(
      {
        ...command,
        resultIds: [ids.resultOne],
      },
    );
    expect(result).toEqual({ outcome: "loaded", rows: [] });
  });

  it.each([
    ["an extra key on a row", () => envelope([face({ extra: true })])],
    [
      "a profile when none was requested",
      () => envelope([face({ profile: {}, profileSchemaVersion: 2 })]),
    ],
    [
      "a missing location key",
      () => envelope([{ photoUrl: null, resultId: ids.resultOne }]),
    ],
    [
      "a result id that is not a uuid",
      () => envelope([face({ resultId: "x" })]),
    ],
    ["a location that is not text", () => envelope([face({ location: 7 })])],
    ["a photo that is not text", () => envelope([face({ photoUrl: {} })])],
    [
      "more rows than ids",
      () =>
        envelope([
          face(),
          face({ resultId: ids.resultTwo }),
          face({ resultId: ids.runId }),
        ]),
    ],
    [
      "a marker row that carries a result",
      () => [{ outcome: "loaded", rowJson: face() }],
    ],
    [
      "a refusal that carries data",
      () => [{ outcome: "run_not_found", rowJson: face() }],
    ],
    [
      "a refusal followed by rows",
      () => [
        { outcome: "run_not_found", rowJson: null },
        { outcome: "loaded", rowJson: face() },
      ],
    ],
    ["an unknown outcome", () => [{ outcome: "maybe", rowJson: null }]],
    [
      "an extra column",
      () => [{ outcome: "loaded", rowJson: null, runJson: null }],
    ],
    ["no rows", () => []],
  ])("throws only the safe error for %s", async (_label, build) => {
    const { port } = repository(build());
    await expect(port.loadSourcingCardProfiles(command)).rejects.toThrow(
      safeError,
    );
  });

  it("throws only the safe error when the executor rejects", async () => {
    const execute = vi
      .fn<SourcingCardProfilesQueryExecutor>()
      .mockRejectedValue(new Error("password=secret host=db.internal"));
    const port = createSourcingCardProfilesRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(port.loadSourcingCardProfiles(command)).rejects.toThrow(
      safeError,
    );
  });
});
