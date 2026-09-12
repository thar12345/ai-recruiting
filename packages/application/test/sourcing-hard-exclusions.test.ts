import { describe, expect, it, vi } from "vitest";

import {
  loadSourcingRunHardExclusions,
  type SourcingRunHardExclusionCheck,
  type SourcingRunHardExclusionStore,
} from "../src/sourcing-hard-exclusions.ts";

const command = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  roleId: "00000000-0000-4000-8000-000000000003",
  sourcingRunId: "00000000-0000-4000-8000-000000000004",
});

const exclusion = Object.freeze({
  description: "Only manages people rather than building.",
  id: "management_only_exclusion",
  label: "Management only",
});

function store(check: SourcingRunHardExclusionCheck) {
  const load = vi
    .fn<SourcingRunHardExclusionStore["loadSourcingRunHardExclusions"]>()
    .mockResolvedValue(check);
  return { load, store: { loadSourcingRunHardExclusions: load } };
}

function readyCheck(
  enforcement: "not_checked" | "retrieval_filters",
  hardExclusions: readonly (typeof exclusion)[],
): Extract<SourcingRunHardExclusionCheck, { outcome: "ready" }> {
  return {
    enforcement,
    hardExclusions: [...hardExclusions],
    outcome: "ready",
    runId: command.sourcingRunId,
    schemaVersion: 1,
    strategyVersionId: "00000000-0000-4000-8000-000000000005",
  };
}

describe("loadSourcingRunHardExclusions", () => {
  it("requires manual confirmation when an import did not check hard exclusions", async () => {
    const f = store(readyCheck("not_checked", [exclusion]));
    await expect(
      loadSourcingRunHardExclusions(f.store, command),
    ).resolves.toEqual({
      check: {
        enforcement: "not_checked",
        hardExclusions: [exclusion],
        manualConfirmationRequired: true,
      },
      outcome: "ready",
    });
    expect(f.load).toHaveBeenCalledExactlyOnceWith(command);
  });

  it.each([
    ["a Crust Search Run enforced them in Filters", "retrieval_filters", 1],
    ["the Strategy has no hard exclusions", "not_checked", 0],
  ] as const)(
    "needs no confirmation when %s",
    async (_name, enforcement, count) => {
      const f = store(readyCheck(enforcement, count === 0 ? [] : [exclusion]));
      await expect(
        loadSourcingRunHardExclusions(f.store, command),
      ).resolves.toMatchObject({
        check: { manualConfirmationRequired: false },
        outcome: "ready",
      });
    },
  );

  it("refuses malformed identifiers without reading", async () => {
    const f = store(readyCheck("not_checked", [exclusion]));
    await expect(
      loadSourcingRunHardExclusions(f.store, { ...command, roleId: "role" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(f.load).not.toHaveBeenCalled();
  });

  it("passes refusals through and never substitutes another Run", async () => {
    await expect(
      loadSourcingRunHardExclusions(
        store({ outcome: "forbidden", schemaVersion: 1 }).store,
        command,
      ),
    ).resolves.toEqual({ outcome: "forbidden" });
    await expect(
      loadSourcingRunHardExclusions(
        store({
          ...readyCheck("not_checked", [exclusion]),
          runId: "00000000-0000-4000-8000-000000000009",
        }).store,
        command,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it("reports a failed read as unavailable", async () => {
    const f = store(readyCheck("not_checked", [exclusion]));
    f.load.mockRejectedValue(new Error("database unavailable"));
    await expect(
      loadSourcingRunHardExclusions(f.store, command),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});
