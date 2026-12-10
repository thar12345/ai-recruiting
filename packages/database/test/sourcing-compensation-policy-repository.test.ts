import { describe, expect, it, vi } from "vitest";
import { createSourcingCompensationPolicyRepository } from "../src/sourcing-compensation-policy-repository.ts";
import type { TriageQueryExecutor } from "../src/triage-repository-values.ts";

const ids = {
  actorMemberId: "36400000-0000-4000-8000-000000000001",
  actorAuthUserId: "36400000-0000-4000-8000-000000000002",
  roleId: "36400000-0000-4000-8000-000000000003",
  runId: "36400000-0000-4000-8000-000000000004",
};
const policy = {
  budgets: [
    {
      basis: "total",
      currency: "CAD",
      period: "annual",
      min: 200_000,
      max: 250_000,
    },
  ],
  source: "search_override",
  roleBrainVersionId: null,
};

function repo(rows: unknown) {
  const execute = vi.fn<TriageQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingCompensationPolicyRepository(
      execute,
      () => new Error("Compensation policy is unavailable."),
    ),
  };
}

describe("sourcing compensation policy repository", () => {
  it("reads the exact scoped policy without recalculating it", async () => {
    const { port, execute } = repo([{ outcome: "loaded", policyJson: policy }]);
    expect(await port.loadSourcingCompensationPolicy(ids)).toEqual({
      outcome: "loaded",
      policy,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual(Object.values(ids));
  });

  it("keeps a historical run with no policy compatible", async () => {
    const { port } = repo([{ outcome: "loaded", policyJson: null }]);
    expect(await port.loadSourcingCompensationPolicy(ids)).toEqual({
      outcome: "loaded",
      policy: null,
    });
  });

  it.each(["actor_forbidden", "not_found"] as const)(
    "preserves %s",
    async (outcome) => {
      const { port } = repo([{ outcome, policyJson: null }]);
      expect(await port.loadSourcingCompensationPolicy(ids)).toEqual({
        outcome,
      });
    },
  );

  it("rejects invalid identifiers without a query", async () => {
    const { port, execute } = repo([]);
    expect(
      await port.loadSourcingCompensationPolicy({ ...ids, roleId: "invalid" }),
    ).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    {
      rows: [
        { outcome: "loaded", policyJson: { ...policy, source: "unexpected" } },
      ],
    },
    { rows: [{ outcome: "loaded", policyJson: policy, unexpected: "data" }] },
    { rows: [{ outcome: "other", policyJson: null }] },
    { rows: [] },
  ])("fails closed on malformed database rows", async ({ rows }) => {
    const { port } = repo(rows);
    await expect(port.loadSourcingCompensationPolicy(ids)).rejects.toThrow(
      "Compensation policy is unavailable.",
    );
  });
});
