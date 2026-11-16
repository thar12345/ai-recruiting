import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AgentAuditContextPort } from "@provena/application";

import {
  agentToolCatalogue,
  createAgentTurnToolbox,
  defineAgentTool,
  toolTiers,
  type AgentTool,
  type RuntimeGate,
  type ToolContext,
  type ToolContextFactory,
  type ToolResult,
  type ToolTier,
} from "../src/index.js";
import { ids, recordingAuditContext, testContext } from "./support.js";

const runnerToken = "00000000-0000-4000-8000-0000000000f1";
const fence = Object.freeze({
  runnerToken,
  toolCallId: "00000000-0000-4000-8000-000000000011",
  turnId: "00000000-0000-4000-8000-000000000012",
});
const noFocus = Object.freeze({ companyId: null, roleId: null });
const person = "00000000-0000-4000-8000-0000000000c1";

const factoryFor =
  (): ToolContextFactory =>
  ({ fence: own, focus }) =>
    testContext({
      agent: {
        conversationId: "00000000-0000-4000-8000-000000000010",
        toolCallId: own.toolCallId,
        turnId: own.turnId,
      },
      idempotencyKey: own.toolCallId,
      scope: focus,
    });

type Data = { name: string };

function fixtureTool(
  overrides: {
    gates?: readonly RuntimeGate[];
    scope?: "company" | "none" | "role";
    tier?: ToolTier;
    run?: (ctx: ToolContext) => Promise<ToolResult<Data>>;
  } = {},
): AgentTool {
  return defineAgentTool<Record<string, never>, Data, Data>({
    description: "A fixture tool.",
    gates: overrides.gates ?? [],
    input: z.strictObject({}),
    modelOutput: z.strictObject({ name: z.string() }),
    name: "fixture_tool",
    output: z.strictObject({ name: z.string() }),
    personalData: "candidate",
    resultKind: "member_identity",
    run:
      overrides.run ??
      (() =>
        Promise.resolve({
          data: { name: "Ada" },
          replayed: false,
          status: "ok",
        })),
    scope: overrides.scope ?? "none",
    subjects: () => [person.toUpperCase()],
    tier: overrides.tier ?? "read",
    toModel: (data) => data,
    version: 3,
  });
}

function toolbox(
  catalogue: readonly AgentTool[],
  createContext: ToolContextFactory = factoryFor(),
  openGates: readonly RuntimeGate[] = [],
  auditContext: AgentAuditContextPort = recordingAuditContext().port,
) {
  return createAgentTurnToolbox({
    auditContext,
    catalogue,
    createContext,
    openGates,
  });
}

describe("offered tools", () => {
  it("describes each tool for the model and for the runner's writes", () => {
    const offered = toolbox([fixtureTool()]).offered(noFocus);
    expect(offered).toEqual([
      {
        description: "A fixture tool.",
        name: "fixture_tool",
        parameters: expect.objectContaining({ type: "object" }),
        personalData: "candidate",
        resultKind: "member_identity",
        tier: "read",
        version: 3,
      },
    ]);
  });

  it("offers only what the focus and the open gates allow", () => {
    const gated = fixtureTool({ gates: ["exa_search"] });
    const closed = toolbox([...agentToolCatalogue, gated]).offered(noFocus);
    expect(closed.map((tool) => tool.name)).not.toContain("fixture_tool");
    expect(closed.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["whoami", "roles_list", "companies_search"]),
    );
    const open = toolbox([gated], factoryFor(), ["exa_search"]).offered(
      noFocus,
    );
    expect(open.map((tool) => tool.name)).toEqual(["fixture_tool"]);
  });

  it("lists the open gates for the context header", () => {
    expect(toolbox([], factoryFor(), ["triage_inbox"]).openGates).toEqual([
      "triage_inbox",
    ]);
  });
});

describe("the audit context of a tool call", () => {
  const ok = Promise.resolve({
    data: { name: "Ada" },
    replayed: false,
    status: "ok",
  } as const);

  it.each(toolTiers)(
    "runs a %s tool inside its turn's context, with the runner token held by the port alone",
    async (tier) => {
      const audit = recordingAuditContext();
      const during: unknown[] = [];
      const tool = fixtureTool({
        run: () => {
          during.push(audit.active());
          return ok;
        },
        tier,
      });
      await toolbox([tool], factoryFor(), [], audit.port).execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: "fixture_tool",
      });
      const expected = {
        kind: "turn",
        runnerToken,
        toolCallId: fence.toolCallId,
        turnId: fence.turnId,
      };
      expect(during).toEqual([expected]);
      expect(audit.opened).toEqual([expected]);
      expect(audit.active()).toBeNull();
    },
  );

  it("runs every tool of the real catalogue inside its turn's context", async () => {
    // The toolbox wraps whatever the catalogue holds, so a tool added later,
    // such as a sourcing read, is attributed without its own wiring.
    const audit = recordingAuditContext();
    const seen = new Map<string, unknown>();
    const stubbed = agentToolCatalogue.map((tool): AgentTool => ({
      ...tool,
      execute: () => {
        seen.set(tool.name, audit.active());
        return Promise.resolve({
          diagnostic: null,
          focus: null,
          model: {},
          result: { data: {}, replayed: false, status: "ok" },
          subjectPersonIds: [],
        });
      },
    }));
    const box = toolbox(stubbed, factoryFor(), [], audit.port);
    for (const tool of agentToolCatalogue)
      await box.execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: tool.name,
      });
    const expected = {
      kind: "turn",
      runnerToken,
      toolCallId: fence.toolCallId,
      turnId: fence.turnId,
    };
    expect(agentToolCatalogue.length).toBeGreaterThan(0);
    expect([...seen.keys()]).toEqual(agentToolCatalogue.map((t) => t.name));
    expect([...seen.values()].every((value) => value !== null)).toBe(true);
    expect(new Set([...seen.values()].map((v) => JSON.stringify(v)))).toEqual(
      new Set([JSON.stringify(expected)]),
    );
    expect(audit.opened).toHaveLength(agentToolCatalogue.length);
  });

  it("builds the tool's context outside the audit context", async () => {
    const audit = recordingAuditContext();
    const active: unknown[] = [];
    const factory: ToolContextFactory = (request) => {
      active.push(audit.active());
      return factoryFor()(request);
    };
    await toolbox([fixtureTool()], factory, [], audit.port).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(active).toEqual([null]);
  });

  it("gives parallel calls their own contexts", async () => {
    const audit = recordingAuditContext();
    const seen: unknown[] = [];
    const tool = fixtureTool({
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        seen.push(audit.active());
        return ok;
      },
    });
    const box = toolbox([tool], factoryFor(), [], audit.port);
    const second = {
      ...fence,
      toolCallId: "00000000-0000-4000-8000-000000000021",
    };
    await Promise.all(
      [fence, second].map((own) =>
        box.execute({
          fence: own,
          focus: noFocus,
          input: {},
          toolName: "fixture_tool",
        }),
      ),
    );
    const contexts = [fence, second].map((own) => ({
      kind: "turn",
      runnerToken,
      toolCallId: own.toolCallId,
      turnId: own.turnId,
    }));
    expect(audit.opened).toEqual(contexts);
    expect(seen).toEqual(expect.arrayContaining(contexts));
    expect(seen).toHaveLength(2);
  });

  it("opens none for a tool that does not exist", async () => {
    const audit = recordingAuditContext();
    const outcome = await toolbox([], factoryFor(), [], audit.port).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "no_such_tool",
    });
    expect(outcome).toMatchObject({ status: "refused" });
    expect(audit.opened).toEqual([]);
  });

  it("fails the call without running the tool when the context is refused", async () => {
    const audit = recordingAuditContext();
    audit.state.failWith = new Error("context refused");
    const run = vi.fn(() => ok);
    await expect(
      toolbox([fixtureTool({ run })], factoryFor(), [], audit.port).execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: "fixture_tool",
      }),
    ).rejects.toThrow("context refused");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("executing a tool", () => {
  it("builds the context from the turn's fence and focus and runs the tool in it", async () => {
    const factory = vi.fn(factoryFor());
    const seen: ToolContext[] = [];
    const tool = fixtureTool({
      run: (ctx) => {
        seen.push(ctx);
        return Promise.resolve({
          data: { name: "Ada" },
          replayed: false,
          status: "ok",
        });
      },
    });
    const focus = { companyId: ids.companyA, roleId: ids.roleA };
    await toolbox([tool], factory).execute({
      fence,
      focus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(factory).toHaveBeenCalledWith({ fence, focus });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.scope).toEqual(focus);
    expect(seen[0]?.agent).toMatchObject({
      toolCallId: fence.toolCallId,
      turnId: fence.turnId,
    });
    expect(seen[0]?.idempotencyKey).toBe(fence.toolCallId);
  });

  it("keeps the runner token out of tool code", async () => {
    const seen: ToolContext[] = [];
    const tool = fixtureTool({
      run: (ctx) => {
        seen.push(ctx);
        return Promise.resolve({
          data: { name: "Ada" },
          replayed: false,
          status: "ok",
        });
      },
    });
    // A host binds the fence in a closure; the context itself holds no token.
    const bound = vi.fn();
    const factory: ToolContextFactory = (request) => {
      bound(request.fence.runnerToken);
      return factoryFor()(request);
    };
    const outcome = await toolbox([tool], factory).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(bound).toHaveBeenCalledWith(runnerToken);
    expect(JSON.stringify(seen[0])).not.toContain(runnerToken);
    expect(JSON.stringify(outcome)).not.toContain(runnerToken);
  });

  it("returns the full result, the projection, the people and the reason", async () => {
    const outcome = await toolbox([fixtureTool()]).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(outcome).toEqual({
      diagnostic: null,
      focus: null,
      modelJson: { name: "Ada" },
      outcomeReason: null,
      resultJson: { data: { name: "Ada" }, replayed: false, status: "ok" },
      status: "ok",
      subjectPersonIds: [person],
    });
  });

  it.each([
    [
      "a refusal",
      {
        code: "not_found",
        reason: "no_such_role",
        status: "refused",
      } as const,
      "refused",
      "no_such_role",
    ],
    [
      "an unavailable result",
      { reason: "later", retryable: true, status: "unavailable" } as const,
      "unavailable",
      "later",
    ],
    [
      "a conflict",
      {
        reason: "stale_version",
        resource: {
          currentLockVersion: "2",
          expectedLockVersion: "1",
          resourceId: ids.roleA,
          resourceType: "role",
        },
        status: "conflict",
      } as const,
      "conflict",
      "stale_version",
    ],
  ])(
    "settles %s with its token and no people",
    async (_name, returned, status, reason) => {
      const outcome = await toolbox([
        fixtureTool({ run: () => Promise.resolve(returned) }),
      ]).execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: "fixture_tool",
      });
      expect(outcome).toMatchObject({
        outcomeReason: reason,
        resultJson: expect.objectContaining({ status }),
        status,
        subjectPersonIds: [],
      });
    },
  );

  it("passes the focus an ok result moves to through to the runner", async () => {
    const moved = defineAgentTool<Record<string, never>, Data, Data>({
      description: "A fixture tool.",
      focusAfter: () => ({ companyId: ids.companyA, roleId: null }),
      gates: [],
      input: z.strictObject({}),
      modelOutput: z.strictObject({ name: z.string() }),
      name: "fixture_focus",
      output: z.strictObject({ name: z.string() }),
      personalData: "none",
      resultKind: "member_identity",
      run: () =>
        Promise.resolve({
          data: { name: "Ada" },
          replayed: false,
          status: "ok",
        }),
      scope: "none",
      tier: "read",
      toModel: (data) => data,
      version: 1,
    });
    const outcome = await toolbox([moved]).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_focus",
    });
    expect(outcome.focus).toEqual({
      companyId: ids.companyA.toLowerCase(),
      roleId: null,
    });
  });

  it("reports a proposal without an outcome reason", async () => {
    const proposing = defineAgentTool<
      Record<string, never>,
      Data,
      Data & { proposalId: string; status: "proposed" }
    >({
      description: "A fixture tool that proposes.",
      gates: [],
      input: z.strictObject({}),
      modelOutput: z.strictObject({
        name: z.string(),
        proposalId: z.string(),
        status: z.literal("proposed"),
      }),
      name: "fixture_tool",
      output: z.strictObject({ name: z.string() }),
      personalData: "candidate",
      resultKind: "member_identity",
      run: () =>
        Promise.resolve({
          data: { name: "Ada" },
          proposalId: ids.roleA,
          status: "proposed",
        }),
      scope: "none",
      subjects: () => [person.toUpperCase()],
      tier: "read",
      toModel: (data) => ({
        ...data,
        proposalId: ids.roleA,
        status: "proposed" as const,
      }),
      version: 3,
    });
    const outcome = await toolbox([proposing]).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(outcome).toMatchObject({
      modelJson: { name: "Ada", proposalId: ids.roleA, status: "proposed" },
      outcomeReason: null,
      status: "proposed",
      subjectPersonIds: [person],
    });
  });

  it("refuses a closed gate, an invalid input and a missing focus without running", async () => {
    const run = vi.fn();
    const gated = toolbox([fixtureTool({ gates: ["exa_search"], run })]);
    const closed = await gated.execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(closed).toMatchObject({
      outcomeReason: "exa_search",
      status: "refused",
    });
    const invalid = await toolbox([fixtureTool({ run })]).execute({
      fence,
      focus: noFocus,
      input: { extra: 1 },
      toolName: "fixture_tool",
    });
    expect(invalid).toMatchObject({
      outcomeReason: "invalid_input",
      status: "refused",
    });
    const needsRole = await toolbox([
      fixtureTool({ run, scope: "role" }),
    ]).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_tool",
    });
    expect(needsRole).toMatchObject({
      outcomeReason: "role_focus_required",
      status: "refused",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a tool it does not have without building a context", async () => {
    const factory = vi.fn(factoryFor());
    const outcome = await toolbox([fixtureTool()], factory).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "delete_everything",
    });
    expect(outcome).toMatchObject({
      outcomeReason: "unknown_tool",
      resultJson: {
        code: "not_allowed",
        reason: "unknown_tool",
        status: "refused",
      },
      status: "refused",
    });
    expect(factory).not.toHaveBeenCalled();
  });

  it("copies the result as JSON so no live object reaches storage", async () => {
    const when = new Date("2026-11-13T12:00:00.000Z");
    const tool = defineAgentTool<
      Record<string, never>,
      { at: Date },
      { at: string }
    >({
      description: "A fixture tool.",
      gates: [],
      input: z.strictObject({}),
      modelOutput: z.strictObject({ at: z.string() }),
      name: "fixture_dates",
      output: z.strictObject({ at: z.date() }),
      personalData: "none",
      resultKind: "member_identity",
      run: () =>
        Promise.resolve({ data: { at: when }, replayed: false, status: "ok" }),
      scope: "none",
      tier: "read",
      toModel: (data) => ({ at: data.at.toISOString() }),
      version: 1,
    });
    const outcome = await toolbox([tool]).execute({
      fence,
      focus: noFocus,
      input: {},
      toolName: "fixture_dates",
    });
    expect(outcome.resultJson).toEqual({
      data: { at: "2026-11-13T12:00:00.000Z" },
      replayed: false,
      status: "ok",
    });
  });

  it.each([
    [
      "another turn",
      {
        agent: {
          conversationId: ids.memberId,
          toolCallId: fence.toolCallId,
          turnId: ids.memberId,
        },
      },
    ],
    ["another call", { idempotencyKey: ids.memberId }],
    ["another focus", { scope: { companyId: ids.companyA, roleId: null } }],
  ])("fails when the host's context is for %s", async (_name, patch) => {
    const run = vi.fn();
    const factory: ToolContextFactory = (request) => ({
      ...factoryFor()(request),
      ...patch,
    });
    await expect(
      toolbox([fixtureTool({ run })], factory).execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: "fixture_tool",
      }),
    ).rejects.toThrow("The tool context does not match the turn.");
    expect(run).not.toHaveBeenCalled();
  });

  it("lets a failing factory fail the call rather than the toolbox", async () => {
    const factory: ToolContextFactory = () => {
      throw new Error("host failure");
    };
    await expect(
      toolbox([fixtureTool()], factory).execute({
        fence,
        focus: noFocus,
        input: {},
        toolName: "fixture_tool",
      }),
    ).rejects.toThrow("host failure");
  });
});
