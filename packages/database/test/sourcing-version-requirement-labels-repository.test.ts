import { describe, expect, it, vi } from "vitest";

import {
  createSourcingVersionRequirementLabelsRepository,
  type SourcingVersionRequirementLabelsQueryExecutor,
} from "../src/sourcing-version-requirement-labels-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  versionOne: "44444444-4444-4444-8444-444444444441",
  versionTwo: "44444444-4444-4444-8444-444444444442",
};
const safeError = "The version labels are unavailable.";
const command = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  roleId: ids.roleId,
  versionIds: Object.freeze([ids.versionOne, ids.versionTwo]),
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingVersionRequirementLabelsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingVersionRequirementLabelsRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

const loaded = (versionsJson: unknown) => [{ outcome: "loaded", versionsJson }];
const versionJson = (versionId: string, requirements: unknown) => ({
  requirements,
  versionId,
});

describe("the sourcing version requirement labels repository", () => {
  it("reads the labels of the versions asked for", async () => {
    const { execute, port } = repository(
      loaded([
        versionJson(ids.versionOne, [
          { id: "held-the-role", label: "Held the role for two years" },
          { id: "dropped-later", label: "Dropped in the refinement" },
        ]),
        versionJson(ids.versionTwo, []),
      ]),
    );

    await expect(
      port.loadSourcingVersionRequirementLabels(command),
    ).resolves.toEqual({
      outcome: "loaded",
      versions: [
        {
          requirements: [
            { id: "held-the-role", label: "Held the role for two years" },
            { id: "dropped-later", label: "Dropped in the refinement" },
          ],
          versionId: ids.versionOne,
        },
        { requirements: [], versionId: ids.versionTwo },
      ],
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      [ids.versionOne, ids.versionTwo],
    ]);
  });

  it("leaves out a version the database did not return", async () => {
    const { port } = repository(loaded([]));
    await expect(
      port.loadSourcingVersionRequirementLabels(command),
    ).resolves.toEqual({ outcome: "loaded", versions: [] });
  });

  it.each(["actor_forbidden", "invalid_request", "role_not_found"] as const)(
    "returns the %s refusal",
    async (outcome) => {
      const { port } = repository([{ outcome, versionsJson: null }]);
      await expect(
        port.loadSourcingVersionRequirementLabels(command),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses a malformed request without a query", async () => {
    for (const versionIds of [
      [],
      ["not-a-uuid"],
      Array.from(
        { length: 26 },
        (_, index) =>
          `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`,
      ),
    ]) {
      const { execute, port } = repository(loaded([]));
      await expect(
        port.loadSourcingVersionRequirementLabels({ ...command, versionIds }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    }
    const { execute, port } = repository(loaded([]));
    await expect(
      port.loadSourcingVersionRequirementLabels({
        ...command,
        roleId: "nope",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["two rows", [...loaded([]), ...loaded([])]],
    ["an extra key", [{ outcome: "loaded", versionsJson: [], extra: 1 }]],
    [
      "a refusal carrying versions",
      [{ outcome: "role_not_found", versionsJson: [] }],
    ],
    ["an unknown outcome", [{ outcome: "nope", versionsJson: null }]],
    ["versions that are not a list", loaded({})],
    [
      "a version with an extra key",
      loaded([{ ...versionJson(ids.versionOne, []), queryPlan: {} }]),
    ],
    [
      "a version that was not asked for",
      loaded([versionJson("44444444-4444-4444-8444-444444444449", [])]),
    ],
    [
      "a repeated version",
      loaded([
        versionJson(ids.versionOne, []),
        versionJson(ids.versionOne, []),
      ]),
    ],
    [
      "a requirement with an extra key",
      loaded([
        versionJson(ids.versionOne, [{ id: "a", label: "A", rule: {} }]),
      ]),
    ],
    [
      "a requirement with no label",
      loaded([versionJson(ids.versionOne, [{ id: "a", label: null }])]),
    ],
    [
      "a repeated requirement id",
      loaded([
        versionJson(ids.versionOne, [
          { id: "a", label: "A" },
          { id: "a", label: "B" },
        ]),
      ]),
    ],
  ])("refuses a result with %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.loadSourcingVersionRequirementLabels(command),
    ).rejects.toThrow(safeError);
  });

  it("maps a failed query to the safe error", async () => {
    const execute = vi
      .fn<SourcingVersionRequirementLabelsQueryExecutor>()
      .mockRejectedValue(new Error("connection string with a secret"));
    const port = createSourcingVersionRequirementLabelsRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(
      port.loadSourcingVersionRequirementLabels(command),
    ).rejects.toThrow(safeError);
  });
});
