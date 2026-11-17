import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolContext,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";
import type { SourcingHiddenVerdictRow } from "@provena/application";

import {
  FakeAgentToolPorts,
  agentSourcingFakeIds,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_explain_run",
)!;
const inRole = { companyId: ids.companyA, roleId: ids.roleA1 };
const packId = agentSourcingFakeIds.packCompleted;

function setup(
  options: AgentToolFakeOptions = {},
  scope: ToolContext["scope"] = inRole,
) {
  const ports = new FakeAgentToolPorts(options);
  return { context: agentToolContext({ ports, scope }), ports };
}
const run = (context: ToolContext, input: unknown) =>
  tool.execute(context, input, { openGates: runtimeGates });

const entry = (
  seed: number,
  verdicts: Readonly<
    Record<string, SourcingHiddenVerdictRow["requirements"][number]["verdict"]>
  >,
): SourcingHiddenVerdictRow => ({
  personId: testUuid(9800 + seed),
  requirements: Object.entries(verdicts).map(([id, verdict]) => ({
    explanation: `Synthetic explanation ${seed}.`,
    id,
    label: id,
    status: verdict === "met" ? "pass" : "fail",
    verdict,
  })),
  resultId: testUuid(9900 + seed),
});

const hidden = [
  entry(1, { "early-career": "not", payments: "not" }),
  entry(2, { "held-the-role": "partly", payments: "not" }),
  entry(3, { "held-the-role": "not_enough_evidence", payments: "met" }),
];

describe("sourcing_explain_run", () => {
  it("is a read-tier Role tool with no personal data and a strict input schema", () => {
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "sourcing_run_verdicts",
      scope: "role",
      tier: "read",
    });
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
  });

  it("counts the kept verdicts per visible requirement and hides the protected one", async () => {
    const { context } = setup({ hiddenVerdicts: { [packId]: hidden } });

    const outcome = await run(context, { packId });

    if (outcome.result.status !== "ok") throw new Error("expected ok");
    const data = toolResultDataSchemas.sourcing_run_verdicts.parse(
      outcome.result.data,
    );
    expect(data).toMatchObject({
      countedPeople: 3,
      countsAreSample: false,
      hiddenCount: 3,
      packId,
      protectedRequirementCount: 1,
      roleId: ids.roleA1,
      runNumber: 2,
    });
    expect(data.requirements).toEqual([
      {
        id: "held-the-role",
        label: "Held the role for two years",
        met: 0,
        notEnoughEvidence: 1,
        notMet: 0,
        partly: 1,
      },
      {
        id: "payments",
        label: "Payments depth",
        met: 1,
        notEnoughEvidence: 0,
        notMet: 2,
        partly: 0,
      },
    ]);
    expect(outcome.model).toEqual({
      countedPeople: 3,
      countsAreSample: false,
      hiddenCount: 3,
      packId,
      protectedRequirementCount: 1,
      requirements: [
        {
          label: "Held the role for two years",
          met: 0,
          notEnoughEvidence: 1,
          notMet: 0,
          partly: 1,
        },
        {
          label: "Payments depth",
          met: 1,
          notEnoughEvidence: 0,
          notMet: 2,
          partly: 0,
        },
      ],
    });
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("never gives the model a person, an explanation or a protected label", async () => {
    const { context } = setup({ hiddenVerdicts: { [packId]: hidden } });

    const outcome = await run(context, { packId });

    const shown = JSON.stringify([outcome.result, outcome.model]);
    expect(shown).not.toContain("Early career builder");
    expect(shown).not.toContain("Synthetic explanation");
    for (const row of hidden) {
      expect(shown).not.toContain(row.personId);
      expect(shown).not.toContain(row.resultId);
    }
  });

  it("reports zero counts for a run with no kept verdicts", async () => {
    const { context } = setup();
    const outcome = await run(context, { packId });
    if (outcome.result.status !== "ok") throw new Error("expected ok");
    expect(outcome.result.data).toMatchObject({
      countedPeople: 0,
      hiddenCount: 0,
    });
  });

  it("needs a Role in focus", async () => {
    const { context, ports } = setup(
      {},
      { companyId: ids.companyA, roleId: null },
    );
    const outcome = await run(context, { packId });
    expect(outcome.result).toEqual({
      code: "scope_mismatch",
      reason: "role_focus_required",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it.each([
    ["actor_forbidden", "loadAgentSourcingPacks", "actor_forbidden"],
    ["not_found", "loadAgentSourcingPacks", "not_found"],
    ["actor_forbidden", "loadSourcingRunHiddenVerdicts", "actor_forbidden"],
    ["not_found", "loadSourcingRunHiddenVerdicts", "not_found"],
  ] as const)("refuses a %s from %s as %s", async (scenario, method, code) => {
    const { context } = setup({ scenarios: { [method]: scenario } });
    const outcome = await run(context, { packId });
    expect(outcome.result).toMatchObject({ code, status: "refused" });
  });

  it("refuses a pack that is still being found as not ready", async () => {
    const { context, ports } = setup();
    const outcome = await run(context, {
      packId: agentSourcingFakeIds.packRunning,
    });
    expect(outcome.result).toMatchObject({
      code: "state_conflict",
      status: "refused",
    });
    expect(ports.calls).not.toContain("loadSourcingRunHiddenVerdicts");
  });

  it("is told the hidden read broke as unavailable, never with detail", async () => {
    const { context } = setup({
      scenarios: { loadSourcingRunHiddenVerdicts: "throws" },
      thrownMessage: "secret detail",
    });
    const outcome = await run(context, { packId });
    expect(JSON.stringify(outcome)).not.toContain("secret detail");
    expect(outcome.result.status).toBe("unavailable");
  });
});
