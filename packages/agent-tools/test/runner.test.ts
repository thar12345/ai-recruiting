import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  defineAgentTool,
  modelOutputByteLimit,
  selectOfferedTools,
  type RuntimeGate,
  type ToolDefinition,
  type ToolResult,
} from "../src/index.js";
import { ids, testContext } from "./support.js";

const synthetic = "synthetic.candidate@example.com";

const input = z.strictObject({
  companyId: z.uuid().nullable(),
  roleId: z.uuid().nullable(),
  value: z.string(),
});
type Input = z.infer<typeof input>;
type Data = { secret: string; value: string };
type Model = { value: string };

function fixture(
  overrides: Partial<ToolDefinition<Input, Data, Model>> = {},
  run: ToolDefinition<Input, Data, Model>["run"] = () =>
    Promise.resolve({
      data: { secret: "hidden", value: "shown" },
      replayed: false,
      status: "ok",
    }),
) {
  const runSpy = vi.fn(run);
  const tool = defineAgentTool<Input, Data, Model>({
    description: "A fixture tool.",
    gates: [],
    input,
    modelOutput: z.strictObject({ value: z.string().max(10_000) }),
    name: "fixture_tool",
    output: z.strictObject({ secret: z.string(), value: z.string() }),
    personalData: "none",
    resultKind: "member_identity",
    run: runSpy,
    scope: "none",
    targets: (request) => ({
      companyId: request.companyId,
      roleId: request.roleId,
    }),
    tier: "read",
    toModel: (data) => ({ value: data.value }),
    version: 1,
    ...overrides,
  });
  return { run: runSpy, tool };
}

const valid = Object.freeze({ companyId: null, roleId: null, value: "x" });
const open = Object.freeze({ openGates: [] as readonly RuntimeGate[] });

describe("the tool runner", () => {
  it("returns the full data to the host and only the projection to the model", async () => {
    const { tool } = fixture();

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      data: { secret: "hidden", value: "shown" },
      replayed: false,
      status: "ok",
    });
    expect(outcome.model).toEqual({ value: "shown" });
    expect(outcome.diagnostic).toBeNull();
    expect(JSON.stringify(outcome.model)).not.toContain("hidden");
  });

  it("refuses a closed gate without running and does not offer the tool", async () => {
    const { run, tool } = fixture({ gates: ["exa_search"] });

    const outcome = await tool.execute(testContext(), valid, {
      openGates: ["triage_inbox"],
    });

    expect(outcome.result).toEqual({
      code: "gate_closed",
      reason: "exa_search",
      status: "refused",
    });
    expect(outcome.model).toEqual({
      code: "gate_closed",
      reason: "exa_search",
      status: "refused",
    });
    expect(run).not.toHaveBeenCalled();
    const focus = { companyId: null, roleId: null };
    expect(
      selectOfferedTools({ catalogue: [tool], focus, gates: ["triage_inbox"] }),
    ).toEqual([]);
    expect(
      selectOfferedTools({ catalogue: [tool], focus, gates: ["exa_search"] }),
    ).toEqual([tool]);
  });

  it("refuses invalid input before the tool runs and names no field", async () => {
    const { run, tool } = fixture();

    for (const raw of [
      { ...valid, value: 7 },
      { ...valid, extra: true },
      { ...valid, companyId: "not-a-uuid" },
      null,
    ]) {
      const outcome = await tool.execute(testContext(), raw, open);
      expect(outcome.result).toEqual({
        code: "invalid_input",
        reason: "invalid_input",
        status: "refused",
      });
      expect(JSON.stringify(outcome)).not.toContain("extra");
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a Company outside the focus, ignoring letter case", async () => {
    const { run, tool } = fixture();
    const focused = testContext({
      scope: { companyId: ids.companyA, roleId: null },
    });

    const outside = await tool.execute(
      focused,
      { ...valid, companyId: ids.companyB },
      open,
    );
    expect(outside.result).toEqual({
      code: "scope_mismatch",
      reason: "company_outside_focus",
      status: "refused",
    });
    expect(run).not.toHaveBeenCalled();

    const same = await tool.execute(
      focused,
      { ...valid, companyId: ids.companyA.toUpperCase() },
      open,
    );
    expect(same.result.status).toBe("ok");
  });

  it("refuses a Role outside the focus, ignoring letter case", async () => {
    const { run, tool } = fixture();
    const focused = testContext({
      scope: { companyId: null, roleId: ids.roleA },
    });

    const outside = await tool.execute(
      focused,
      { ...valid, roleId: ids.roleB },
      open,
    );
    expect(outside.result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(run).not.toHaveBeenCalled();

    const same = await tool.execute(
      focused,
      { ...valid, roleId: ids.roleA.toUpperCase() },
      open,
    );
    expect(same.result.status).toBe("ok");
  });

  it("allows an input that names no Company or Role under a focus", async () => {
    const { tool } = fixture();

    const outcome = await tool.execute(
      testContext({ scope: { companyId: ids.companyA, roleId: ids.roleA } }),
      valid,
      open,
    );

    expect(outcome.result.status).toBe("ok");
  });

  it.each([
    [
      "company",
      { companyId: null, roleId: ids.roleA },
      "company_focus_required",
    ],
    ["role", { companyId: ids.companyA, roleId: null }, "role_focus_required"],
  ] as const)(
    "refuses a %s-scoped tool when that focus is missing",
    async (scope, focus, reason) => {
      const { run, tool } = fixture({ scope });

      const outcome = await tool.execute(
        testContext({ scope: focus }),
        valid,
        open,
      );

      expect(outcome.result).toEqual({
        code: "scope_mismatch",
        reason,
        status: "refused",
      });
      expect(run).not.toHaveBeenCalled();
    },
  );

  it("turns a thrown error into tool_failed and drops its message", async () => {
    class SyntheticFailure extends Error {}
    const { tool } = fixture({}, () =>
      Promise.reject(new SyntheticFailure(`failed for ${synthetic}`)),
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.diagnostic).toEqual({ errorClass: "SyntheticFailure" });
    expect(JSON.stringify(outcome)).not.toContain(synthetic);
  });

  it("reports an unusable error class name as UnknownError", async () => {
    const odd = new Error("odd");
    Object.defineProperty(odd, "constructor", { value: { name: "bad name!" } });
    const cases: readonly (readonly [unknown, string])[] = [
      [odd, "UnknownError"],
      ["a thrown string", "UnknownError"],
      [null, "UnknownError"],
      [{ message: synthetic }, "Object"],
    ];
    for (const [thrown, errorClass] of cases) {
      const { tool } = fixture({}, () => Promise.reject(thrown));

      const outcome = await tool.execute(testContext(), valid, open);

      expect(outcome.diagnostic).toEqual({ errorClass });
      expect(JSON.stringify(outcome)).not.toContain(synthetic);
    }
  });

  it("makes an output that fails its own schema unavailable", async () => {
    const { tool } = fixture({
      output: z.strictObject({ secret: z.string(), value: z.string().min(9) }),
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_output_invalid",
      retryable: false,
      status: "unavailable",
    });
    expect(JSON.stringify(outcome)).not.toContain("shown");
  });

  it("makes a projection that fails the model schema unavailable", async () => {
    const { tool } = fixture({
      modelOutput: z.strictObject({ value: z.string().max(2) }),
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toMatchObject({
      reason: "tool_output_invalid",
      status: "unavailable",
    });
    expect(outcome.diagnostic).toBeNull();
  });

  it("refuses a projection over the model byte limit", async () => {
    const { tool } = fixture({}, () =>
      Promise.resolve({
        data: { secret: "s", value: "é".repeat(modelOutputByteLimit / 2) },
        replayed: false,
        status: "ok",
      }),
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "model_output_too_large",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.model).toEqual({
      reason: "model_output_too_large",
      retryable: false,
      status: "unavailable",
    });
  });

  it("passes a command refusal through with its token and no data", async () => {
    const refused: ToolResult<Data> = {
      code: "not_found",
      reason: "company_not_found",
      status: "refused",
    };
    const { tool } = fixture({}, () => Promise.resolve(refused));

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual(refused);
    expect(outcome.model).toEqual(refused);
  });

  it("keeps lock versions out of a conflict the model sees", async () => {
    const { tool } = fixture({}, () =>
      Promise.resolve({
        reason: "stale_version",
        resource: {
          currentLockVersion: "8",
          expectedLockVersion: "7",
          resourceId: ids.roleA,
          resourceType: "role",
        },
        status: "conflict",
      }),
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result.status).toBe("conflict");
    expect(outcome.model).toEqual({
      reason: "stale_version",
      resource: { resourceType: "role" },
      status: "conflict",
    });
  });

  it("shows the model a proposal id and not its summary", async () => {
    const { tool } = fixture({}, () =>
      Promise.resolve({
        data: { secret: "summary", value: "summary" },
        proposalId: ids.roleA,
        status: "proposed",
      }),
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result.status).toBe("proposed");
    expect(outcome.model).toEqual({
      proposalId: ids.roleA,
      status: "proposed",
    });
  });

  it.each([
    [
      "a refusal",
      {
        code: "not_found",
        reason: "Contact jane@example.test",
        status: "refused",
      } as const,
    ],
    [
      "an unavailable result",
      {
        reason: "Contact jane@example.test",
        retryable: true,
        status: "unavailable",
      } as const,
    ],
    [
      "a conflict reason",
      {
        reason: "stale_version",
        resource: {
          currentLockVersion: null,
          expectedLockVersion: "1",
          resourceId: ids.roleA,
          resourceType: "Role jane@example.test",
        },
        status: "conflict",
      } as const,
    ],
    [
      "a refusal token that is too long",
      {
        code: "not_found",
        reason: `a${"b".repeat(64)}`,
        status: "refused",
      } as const,
    ],
  ])(
    "never lets free text from %s reach the model",
    async (_name, returned) => {
      const { tool } = fixture({}, () => Promise.resolve(returned));

      const outcome = await tool.execute(testContext(), valid, open);

      expect(outcome.result).toEqual({
        reason: "tool_output_invalid",
        retryable: false,
        status: "unavailable",
      });
      expect(outcome.model).toEqual({
        reason: "tool_output_invalid",
        retryable: false,
        status: "unavailable",
      });
      expect(JSON.stringify(outcome)).not.toContain("jane@example.test");
    },
  );

  it("turns a throwing input refinement into tool_failed", async () => {
    class RefineFailure extends Error {}
    const { run, tool } = fixture({
      input: z.strictObject({
        companyId: z.uuid().nullable(),
        roleId: z.uuid().nullable(),
        value: z.string().refine(() => {
          throw new RefineFailure(`failed for ${synthetic}`);
        }),
      }),
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.diagnostic).toEqual({ errorClass: "RefineFailure" });
    expect(JSON.stringify(outcome)).not.toContain(synthetic);
    expect(run).not.toHaveBeenCalled();
  });

  it("turns a throwing targets function into tool_failed before running", async () => {
    const { run, tool } = fixture({
      targets: () => {
        throw new TypeError(`failed for ${synthetic}`);
      },
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.diagnostic).toEqual({ errorClass: "TypeError" });
    expect(JSON.stringify(outcome)).not.toContain(synthetic);
    expect(run).not.toHaveBeenCalled();
  });

  it("turns a projection JSON cannot serialize into tool_failed", async () => {
    const { tool } = fixture({
      modelOutput: z.custom<Model>(() => true),
      toModel: () => ({ value: BigInt(1) }) as unknown as Model,
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.diagnostic).toEqual({ errorClass: "TypeError" });
  });

  it("turns a throwing projection into tool_failed", async () => {
    const { tool } = fixture({
      toModel: () => {
        throw new RangeError(`failed for ${synthetic}`);
      },
    });

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toMatchObject({ reason: "tool_failed" });
    expect(outcome.diagnostic).toEqual({ errorClass: "RangeError" });
    expect(JSON.stringify(outcome)).not.toContain(synthetic);
  });
});
