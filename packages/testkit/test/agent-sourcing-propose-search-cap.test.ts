import { describe, expect, it, vi } from "vitest";

// A cap lower than any plan the contract allows, so the cost refusal can be reached.
vi.mock("@provena/application", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@provena/application")>();
  return {
    ...original,
    sourcingProposalRunSettings: Object.freeze({
      ...original.sourcingProposalRunSettings,
      costCapMicroUsd: 100_000,
    }),
  };
});

import { agentToolCatalogue, runtimeGates } from "@provena/agent-tools";
import { emptySourcingBrief } from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
} from "../src/index.js";

const answered = <A>(answer: A) => ({
  answer,
  citations: [],
  skipReason: null,
  source: "member" as const,
  status: "answered" as const,
});
const anyCompanies = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any" as const,
};

describe("sourcing_propose_search with a run cap lower than the plan", () => {
  it("refuses the plan as over the cost cap, with no save and no proposal", async () => {
    const empty = emptySourcingBrief(testUuid(9412));
    const ports = new FakeAgentToolPorts({
      sourcingBriefVersions: [
        {
          briefJson: {
            ...empty,
            items: {
              ...empty.items,
              excluded_companies: answered(anyCompanies),
              location: answered({
                any: true,
                countryCodes: [],
                places: [],
                relocationOk: null,
                workMode: "any" as const,
              }),
              seniority: answered({
                any: true,
                leadsTeam: null,
                levels: [],
                maxYears: null,
                minYears: null,
              }),
              target_companies: answered(anyCompanies),
            },
          },
          source: "member",
        },
      ],
    });
    const proposals = new FakeToolProposals();
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_propose_search",
    )!;

    const run = await tool.execute(
      agentToolContext({
        ports,
        proposals,
        scope: { companyId: ids.companyA, roleId: ids.roleA1 },
      }),
      {
        compensationOverride: null,
        preferences: [],
        prompt: [{ source: "member", text: "Engineers." }],
        roleId: ids.roleA1,
        variants: Array.from({ length: 25 }, (_, index) => ({
          numResults: 100,
          query: `engineers variant ${String(index)}`,
        })),
      },
      { openGates: runtimeGates },
    );

    expect(run.result).toEqual({
      code: "invalid_input",
      reason: "query_plan_over_cost_cap",
      status: "refused",
    });
    expect(ports.searchSaves).toEqual([]);
    expect(proposals.created).toEqual([]);
  });
});
