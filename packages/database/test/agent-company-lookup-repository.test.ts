import { describe, expect, it, vi } from "vitest";

import { createAgentCompanyLookupRepository } from "../src/agent-company-lookup-repository.ts";
import type { AgentCompanyLookupQueryExecutor } from "../src/agent-company-lookup-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentCompanyLookupQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createAgentCompanyLookupRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

describe("the admission door", () => {
  const command = { toolCallId: id(2), turnId: id(1) };

  it("passes the turn and the call and reads each outcome", async () => {
    for (const [outcome, count] of [
      ["admitted", 3],
      ["already_dispatched", 3],
      ["cap_reached", 10],
      ["stale", null],
      ["not_found", null],
      ["invalid_request", null],
    ] as const) {
      const fixture = setup([{ dispatchedCount: count, outcome }]);
      await expect(
        fixture.port.beginAgentCompanyLookup(command),
      ).resolves.toEqual({
        outcome,
      });
      expect(fixture.statements[0]).toContain(
        "private.begin_agent_company_lookup(",
      );
      expect(fixture.values[0]).toEqual([id(1), id(2)]);
    }
  });

  it("refuses a row that does not match what the door returns", async () => {
    for (const bad of [
      [],
      [
        { dispatchedCount: 1, outcome: "admitted" },
        { dispatchedCount: 1, outcome: "admitted" },
      ],
      [{ outcome: "admitted" }],
      [{ dispatchedCount: 1, extra: 1, outcome: "admitted" }],
      [{ dispatchedCount: null, outcome: "admitted" }],
      [{ dispatchedCount: -1, outcome: "admitted" }],
      [{ dispatchedCount: 1.5, outcome: "cap_reached" }],
      [{ dispatchedCount: 2, outcome: "stale" }],
      [{ dispatchedCount: null, outcome: "weird" }],
    ]) {
      await expect(
        setup(bad).port.beginAgentCompanyLookup(command),
      ).rejects.toThrow("runtime database error");
    }
  });

  it("raises the runtime error when the query fails", async () => {
    const port = createAgentCompanyLookupRepository(
      () => Promise.reject(new Error("secret detail")),
      () => new Error("runtime database error"),
    );
    await expect(port.beginAgentCompanyLookup(command)).rejects.toThrow(
      "runtime database error",
    );
  });
});

describe("the cost door", () => {
  const command = { costMicroUsd: 7_000, toolCallId: id(2) };

  it("passes the call and the cost and reads each outcome", async () => {
    for (const outcome of [
      "recorded",
      "unchanged",
      "not_found",
      "invalid_request",
    ]) {
      const fixture = setup([{ outcome }]);
      await expect(
        fixture.port.recordAgentCompanyLookupCost(command),
      ).resolves.toEqual({
        outcome,
      });
      expect(fixture.statements[0]).toContain(
        "private.record_agent_company_lookup_cost(",
      );
      expect(fixture.values[0]).toEqual([id(2), 7_000]);
    }
  });

  it("refuses a row that does not match what the door returns", async () => {
    for (const bad of [
      [],
      [{}],
      [{ outcome: "weird" }],
      [{ extra: 1, outcome: "recorded" }],
    ]) {
      await expect(
        setup(bad).port.recordAgentCompanyLookupCost(command),
      ).rejects.toThrow("runtime database error");
    }
  });
});
