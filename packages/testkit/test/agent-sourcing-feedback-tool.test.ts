import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  type RuntimeGate,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolContext,
} from "@provena/agent-tools";
import type { AgentSourcingFeedback } from "@provena/application";
import { toolResultDataSchemas } from "@provena/contracts";

import {
  FakeAgentToolPorts,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
} from "../src/index.js";

const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_get_feedback",
)!;

const counts = (oneByOne: number, agentBatch = 0) => ({ agentBatch, oneByOne });
const feedback: AgentSourcingFeedback = {
  brainReasons: [
    { counts: counts(1), itemId: testUuid(9700), text: "Agency recruiters" },
  ],
  customCounts: counts(1),
  decided: { approved: counts(2), rejected: counts(5, 3) },
  packId: testUuid(9504),
  runCount: 2,
  standardReasons: [
    { code: "too_senior", counts: counts(3, 2) },
    { code: "too_junior", counts: counts(0, 1) },
    { code: "wrong_industry", counts: counts(1) },
    { code: "tenure_too_long", counts: counts(0, 1) },
    { code: "already_done_exact_role", counts: counts(1) },
  ],
};

const request = { packId: null, roleId: ids.roleA1 };

function read(
  options: AgentToolFakeOptions = {},
  input: unknown = request,
  scope: ToolContext["scope"] = focus,
  openGates: readonly RuntimeGate[] = runtimeGates,
) {
  const ports = new FakeAgentToolPorts({ feedback, ...options });
  const context = agentToolContext({ ports, scope });
  return {
    outcome: tool.execute(context, input, { openGates }),
    ports,
  };
}

describe("sourcing_get_feedback", () => {
  it("is strict-mode compatible, a read tool of a Role with no gate and no personal data", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "sourcing_feedback",
      scope: "role",
      tier: "read",
      version: 1,
    });
  });

  it("reports the counts with the brief item each standard reason points at and its direction", async () => {
    const { outcome, ports } = read();
    const run = await outcome;

    expect(ports.calls).toEqual(["loadAgentSourcingFeedback"]);
    expect(run.result).toEqual({
      data: {
        brainReasons: [
          {
            counts: counts(1),
            itemId: testUuid(9700),
            text: "Agency recruiters",
          },
        ],
        customCounts: counts(1),
        decided: { approved: counts(2), rejected: counts(5, 3) },
        packId: testUuid(9504),
        roleId: ids.roleA1,
        runCount: 2,
        standardReasons: [
          {
            briefItem: "seniority",
            code: "too_senior",
            counts: counts(3, 2),
            direction: "lower",
          },
          {
            briefItem: "seniority",
            code: "too_junior",
            counts: counts(0, 1),
            direction: "higher",
          },
          {
            briefItem: "target_companies",
            code: "wrong_industry",
            counts: counts(1),
            direction: null,
          },
          {
            briefItem: "must_haves",
            code: "tenure_too_long",
            counts: counts(0, 1),
            direction: null,
          },
          {
            briefItem: "must_haves",
            code: "already_done_exact_role",
            counts: counts(1),
            direction: null,
          },
        ],
      },
      replayed: false,
      status: "ok",
    });
    if (run.result.status !== "ok") throw new Error("not ok");
    expect(
      toolResultDataSchemas.sourcing_feedback.safeParse(run.result.data)
        .success,
    ).toBe(true);
  });

  it("hands the model bulk and one-by-one counts apart, within its size limit, and no person", async () => {
    const run = await read().outcome;
    expect(run.model).toMatchObject({
      approved: counts(2),
      customRejections: counts(1),
      rejected: counts(5, 3),
      standardReasons: [
        {
          briefItem: "seniority",
          code: "too_senior",
          counts: counts(3, 2),
          direction: "lower",
        },
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ],
    });
    expect(
      new TextEncoder().encode(JSON.stringify(run.model)).length,
    ).toBeLessThan(4096);
    expect(run.subjectPersonIds).toEqual([]);
  });

  it("keeps the model's Role Brain reasons to five and still fits with ten on the card", async () => {
    const many: AgentSourcingFeedback = {
      ...feedback,
      brainReasons: Array.from({ length: 10 }, (_, index) => ({
        counts: counts(1),
        itemId: testUuid(9710 + index),
        text: "A".repeat(200),
      })),
      decided: { approved: counts(0), rejected: counts(30, 3) },
    };
    const run = await read({ feedback: many }).outcome;
    if (run.result.status !== "ok") throw new Error("not ok");
    expect(
      toolResultDataSchemas.sourcing_feedback.parse(run.result.data)
        .brainReasons,
    ).toHaveLength(10);
    expect(JSON.stringify(run.model)).not.toContain("itemId");
    expect(
      (run.model as { brainReasons: unknown[] }).brainReasons,
    ).toHaveLength(5);
    expect(
      new TextEncoder().encode(JSON.stringify(run.model)).length,
    ).toBeLessThan(4096);
  });

  it("reads another pack by id and passes the id to the door", async () => {
    const ports = new FakeAgentToolPorts({ feedback });
    const asked: unknown[] = [];
    const original = ports.loadAgentSourcingFeedback;
    const spy: typeof original = (command) => {
      asked.push(command);
      return original(command);
    };
    const context = agentToolContext({
      ports: Object.assign(Object.create(ports) as FakeAgentToolPorts, {
        loadAgentSourcingFeedback: spy,
      }),
      scope: focus,
    });
    await tool.execute(
      context,
      { packId: testUuid(9504), roleId: ids.roleA1 },
      { openGates: runtimeGates },
    );
    expect(asked).toEqual([
      expect.objectContaining({
        conversationId: ids.conversationId,
        roleId: ids.roleA1,
        runId: testUuid(9504),
      }),
    ]);
  });

  it("is offered with every gate closed: it reads, it does not spend", async () => {
    const run = await read({}, request, focus, []).outcome;
    expect(run.result.status).toBe("ok");
  });

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports } = read({}, { ...request, roleId: ids.roleA2 });
    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it.each([
    ["no_search", "state_conflict"],
    ["actor_forbidden", "actor_forbidden"],
    ["not_found", "not_found"],
    ["role_not_found", "not_found"],
    ["run_not_found", "not_found"],
    ["invalid_request", "invalid_input"],
  ] as const)(
    "a door that says %s is refused as %s",
    async (scenario, code) => {
      const run = await read({
        scenarios: { loadAgentSourcingFeedback: scenario },
      }).outcome;
      expect(run.result).toEqual({ code, reason: scenario, status: "refused" });
    },
  );

  it("says there is no search when the chat has no decisions to read", async () => {
    const run = await read({ feedback: null }).outcome;
    expect(run.result).toEqual({
      code: "state_conflict",
      reason: "no_search",
      status: "refused",
    });
  });

  it("refuses an input with a missing or extra key", async () => {
    for (const input of [
      { roleId: ids.roleA1 },
      { ...request, extra: true },
      { ...request, packId: "nope" },
    ]) {
      const { outcome, ports } = read({}, input);
      expect((await outcome).result).toMatchObject({
        code: "invalid_input",
        status: "refused",
      });
      expect(ports.calls).toEqual([]);
    }
  });
});
