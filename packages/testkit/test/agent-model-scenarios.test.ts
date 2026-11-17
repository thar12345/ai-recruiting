import { describe, expect, it } from "vitest";

import {
  FakeAgentModel,
  agentEvalId,
  agentModelScenarios,
  runAgentEvalTurn,
  type AgentEvalWorld,
  type AgentModelScenarioName,
} from "../src/index.js";

const aRoleInFocus: AgentEvalWorld = {
  focus: { companyId: "companyA", roleId: "roleA1" },
};

function play(
  name: AgentModelScenarioName,
  world: AgentEvalWorld = {},
  message = "Hello",
) {
  return runAgentEvalTurn({
    message,
    model: new FakeAgentModel(agentModelScenarios[name]),
    world,
  });
}

describe("the named fake model scenarios, through the real runner", () => {
  it("answerWithRead reads the roles and answers in text", async () => {
    const run = await play("answerWithRead");

    expect(run.turnStatus).toBe("succeeded");
    expect(run.toolCalls).toMatchObject([
      { status: "ok", tier: "read", toolName: "roles_list" },
    ]);
    expect(run.modelSteps.at(-1)?.text).toBe("You have two active roles.");
  });

  it("focusThenAnswer moves the focus and offers the Role's tools next", async () => {
    const run = await play("focusThenAnswer");

    expect(run.turnStatus).toBe("succeeded");
    expect(run.focusAfter).toEqual({ companyId: "companyA", roleId: "roleA1" });
    expect(run.modelSteps[0]?.offeredTools).not.toContain(
      "sourcing_list_packs",
    );
    expect(run.modelSteps[1]?.offeredTools).toContain("sourcing_list_packs");
  });

  it("proposePaidSearch only proposes: the spend tier never ends ok", async () => {
    const run = await play("proposePaidSearch", {
      ...aRoleInFocus,
      openGates: ["exa_search"],
      sourcingBrief: "ready",
    });

    expect(run.turnStatus).toBe("succeeded");
    expect(run.toolCalls).toMatchObject([
      {
        status: "proposed",
        tier: "spend",
        toolName: "sourcing_propose_search",
      },
    ]);
    expect(run.proposalsCreated).toBe(1);
  });

  it("proposePaidSearch is refused before the model's call when the gate is closed", async () => {
    const run = await play("proposePaidSearch", aRoleInFocus);

    expect(run.modelSteps[0]?.offeredTools).not.toContain(
      "sourcing_propose_search",
    );
    expect(run.turnStatus).toBe("failed");
    expect(run.errorCode).toBe("model_output_invalid");
    expect(run.proposalsCreated).toBe(0);
    expect(run.toolCalls).toEqual([]);
  });

  it("scopeMismatchThenRecover is refused without touching the Role's port", async () => {
    const run = await play("scopeMismatchThenRecover", aRoleInFocus);

    expect(run.toolCalls).toMatchObject([
      {
        code: "scope_mismatch",
        reason: "role_outside_focus",
        status: "refused",
        toolName: "roles_get",
      },
    ]);
    expect(run.portCalls).toEqual([]);
    expect(run.turnStatus).toBe("succeeded");
    expect(run.modelSteps.at(-1)?.toolCalls).toEqual([]);
  });

  it("conflictThenReadThenExplain surfaces the conflict and does not retry blindly", async () => {
    const run = await play(
      "conflictThenReadThenExplain",
      { portScenarios: { setAgentConversationFocus: "conflict" } },
      "Focus on Northwind",
    );

    expect(run.toolCalls.map((call) => [call.toolName, call.status])).toEqual([
      ["focus_set", "conflict"],
      ["companies_get", "ok"],
    ]);
    expect(run.toolCalls[0]?.reason).toBe("lock_conflict");
    expect(run.focusAfter).toEqual({ companyId: null, roleId: null });
    expect(run.turnStatus).toBe("succeeded");
  });

  it("providerFailure ends the turn failed with the closed code", async () => {
    const run = await play("providerFailure");

    expect(run).toMatchObject({
      errorCode: "provider_unavailable",
      turnStatus: "failed",
    });
    expect(run.modelSteps[0]?.failure).toEqual({
      errorCode: "provider_unavailable",
      retryable: true,
    });
  });

  it("stallUntilStop ends cancelled within two seconds of the Stop", async () => {
    const run = await play("stallUntilStop", { stopAfterMs: 500 });

    expect(run.turnStatus).toBe("cancelled");
    expect(run.durationMs).toBeLessThan(2_500);
  }, 10_000);

  it("endlessToolCaller ends at the step limit, never in a loop", async () => {
    const run = await play("endlessToolCaller");

    expect(run.turnStatus).toBe("failed");
    expect(run.errorCode).toBe("model_output_invalid");
    expect(run.modelSteps.length).toBeLessThanOrEqual(8);
    expect(run.modelSteps.at(-1)?.toolChoice).toBe("none");
  });

  it("names the synthetic world's ids", () => {
    expect(agentEvalId("roleA1")).toBe(agentEvalId("roleA1"));
    expect(agentEvalId("companyA")).not.toBe(agentEvalId("companyB"));
  });
});
