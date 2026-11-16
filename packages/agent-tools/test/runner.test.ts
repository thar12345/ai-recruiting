import { describe, expect, expectTypeOf, it, vi } from "vitest";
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
type Model = {
  proposalId?: string;
  status?: "proposed";
  value: string;
};

type FixtureOverrides = Partial<
  Omit<ToolDefinition<Input, Data, Model>, "personalData" | "subjects">
> &
  (
    | {
        personalData?: "none";
        subjects?: never;
      }
    | {
        personalData: "candidate" | "contact";
        subjects: (data: Data) => readonly string[];
      }
  );

function fixture(
  overrides: FixtureOverrides = {},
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

/**
 * What a tool that proposes tells the model: the proposal and that it is only
 * proposed, plus whatever else its own projection adds.
 */
const proposing: FixtureOverrides = {
  modelOutput: z.strictObject({
    proposalId: z.string(),
    status: z.literal("proposed"),
    value: z.string(),
  }),
  toModel: (data) => ({
    proposalId: ids.roleA,
    status: "proposed" as const,
    value: data.value,
  }),
};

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

  it("shows the model a proposal id and the tool's own projection, not its summary", async () => {
    const { tool } = fixture(proposing, () =>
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
      value: "summary",
    });
    expect(JSON.stringify(outcome.model)).not.toContain("secret");
  });

  it.each([
    [
      "names another proposal",
      {
        modelOutput: z.strictObject({
          proposalId: z.string(),
          status: z.literal("proposed"),
          value: z.string(),
        }),
        toModel: (data: Data) => ({
          proposalId: ids.roleB,
          status: "proposed" as const,
          value: data.value,
        }),
      },
    ],
    [
      "leaves out the proposal",
      {
        modelOutput: z.strictObject({ value: z.string() }),
        toModel: (data: Data) => ({ value: data.value }),
      },
    ],
    [
      "says something other than proposed",
      {
        modelOutput: z.strictObject({
          proposalId: z.string(),
          status: z.string(),
          value: z.string(),
        }),
        toModel: (data: Data) => ({
          proposalId: ids.roleA,
          status: "done",
          value: data.value,
        }),
      },
    ],
  ])("refuses a proposal whose projection %s", async (_label, override) => {
    const { tool } = fixture(override as FixtureOverrides, () =>
      Promise.resolve({
        data: { secret: "summary", value: "summary" },
        proposalId: ids.roleA,
        status: "proposed",
      }),
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_output_invalid",
      retryable: false,
      status: "unavailable",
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

describe("the people a result concerns", () => {
  const personA = "AAAAAAAA-0000-4000-8000-000000000001";
  const personB = "bbbbbbbb-0000-4000-8000-000000000002";
  const candidate = (
    subjects: (data: Data) => readonly string[],
    run?: ToolDefinition<Input, Data, Model>["run"],
    projection: Partial<FixtureOverrides> = {},
  ) => fixture({ ...projection, personalData: "candidate", subjects }, run);

  it("is empty for a tool that names nobody", async () => {
    const { tool } = fixture();
    const outcome = await tool.execute(testContext(), valid, open);
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("lowercases and deduplicates the ids a candidate tool names", async () => {
    const { tool } = candidate(() => [
      personA,
      personB,
      personA.toLowerCase(),
      personB.toUpperCase(),
    ]);
    const outcome = await tool.execute(testContext(), valid, open);
    expect(outcome.result.status).toBe("ok");
    expect(outcome.subjectPersonIds).toEqual([
      personA.toLowerCase(),
      personB.toLowerCase(),
    ]);
    expect(Object.isFrozen(outcome.subjectPersonIds)).toBe(true);
  });

  it("asks the tool about the validated output, not the raw return", async () => {
    const subjects = vi.fn(() => [personA]);
    const { tool } = candidate(subjects);
    await tool.execute(testContext(), valid, open);
    expect(subjects).toHaveBeenCalledWith({ secret: "hidden", value: "shown" });
  });

  it("names the people of a proposed result too", async () => {
    const { tool } = candidate(
      () => [personA],
      () =>
        Promise.resolve({
          data: { secret: "summary", value: "summary" },
          proposalId: ids.roleA,
          status: "proposed",
        }),
      proposing,
    );
    const outcome = await tool.execute(testContext(), valid, open);
    expect(outcome.result.status).toBe("proposed");
    expect(outcome.subjectPersonIds).toEqual([personA.toLowerCase()]);
  });

  it("refuses a tool that touches no personal data and names people anyway", async () => {
    const { tool } = fixture(
      // @ts-expect-error a `none` tool cannot declare subjects; the database refuses to settle one
      { subjects: () => [personB] },
    );

    const outcome = await tool.execute(testContext(), valid, open);

    expect(outcome.result).toEqual({
      reason: "tool_output_invalid",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("allows subjects by type only for a candidate or contact tool", () => {
    type Definition = ToolDefinition<Input, Data, Model>;
    type Subjects = (data: Data) => readonly string[];

    expectTypeOf<
      Extract<Definition, { personalData: "none" }>["subjects"]
    >().toEqualTypeOf<undefined>();
    expectTypeOf<
      Extract<Definition, { personalData: "candidate" | "contact" }>["subjects"]
    >().toEqualTypeOf<Subjects>();
    expectTypeOf<Definition["personalData"]>().toEqualTypeOf<
      "none" | "candidate" | "contact"
    >();
  });

  it("allows 500 people and refuses 501", async () => {
    const many = (count: number) =>
      Array.from(
        { length: count },
        (_, index) =>
          `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      );
    const allowed = await candidate(() => many(500)).tool.execute(
      testContext(),
      valid,
      open,
    );
    expect(allowed.subjectPersonIds).toHaveLength(500);
    const refused = await candidate(() => many(501)).tool.execute(
      testContext(),
      valid,
      open,
    );
    expect(refused.result).toEqual({
      reason: "tool_output_invalid",
      retryable: false,
      status: "unavailable",
    });
    expect(refused.subjectPersonIds).toEqual([]);
  });

  it.each([
    ["not a uuid", ["not-a-person-id"]],
    ["a uuid with braces", [`{${personA}}`]],
    ["an empty id", [""]],
    ["a number", [1 as unknown as string]],
  ])("refuses %s as tool_output_invalid", async (_name, subjects) => {
    const { tool } = candidate(() => subjects);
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
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("refuses a result whose subjects function throws or returns no list", async () => {
    for (const subjects of [
      () => {
        throw new TypeError(`failed for ${synthetic}`);
      },
      () => undefined as unknown as string[],
    ]) {
      const outcome = await candidate(subjects).tool.execute(
        testContext(),
        valid,
        open,
      );
      expect(outcome.result).toMatchObject({ reason: "tool_output_invalid" });
      expect(outcome.subjectPersonIds).toEqual([]);
      expect(JSON.stringify(outcome)).not.toContain(synthetic);
    }
  });

  it("is empty on every path that is not ok or proposed", async () => {
    const subjects = vi.fn(() => [personA]);
    const returns: Record<string, ToolResult<Data>> = {
      conflict: {
        reason: "stale_version",
        resource: {
          currentLockVersion: "2",
          expectedLockVersion: "1",
          resourceId: ids.roleA,
          resourceType: "role",
        },
        status: "conflict",
      },
      refused: { code: "not_found", reason: "no_such_role", status: "refused" },
      unavailable: { reason: "later", retryable: true, status: "unavailable" },
    };
    for (const returned of Object.values(returns)) {
      const outcome = await candidate(subjects, () =>
        Promise.resolve(returned),
      ).tool.execute(testContext(), valid, open);
      expect(outcome.subjectPersonIds).toEqual([]);
    }
    const closed = await fixture({
      gates: ["exa_search"],
      personalData: "candidate",
      subjects,
    }).tool.execute(testContext(), valid, { openGates: [] });
    expect(closed.subjectPersonIds).toEqual([]);
    const invalid = await candidate(subjects).tool.execute(
      testContext(),
      { nope: true },
      open,
    );
    expect(invalid.subjectPersonIds).toEqual([]);
    const thrown = await candidate(subjects, () =>
      Promise.reject(new Error("boom")),
    ).tool.execute(testContext(), valid, open);
    expect(thrown.subjectPersonIds).toEqual([]);
    expect(subjects).not.toHaveBeenCalled();
  });

  it("requires a subjects function for a candidate or contact tool", () => {
    expect(() =>
      // @ts-expect-error a candidate tool must say whom its result is about
      fixture({ personalData: "candidate" }),
    ).not.toThrow();
    expect(() =>
      // @ts-expect-error a contact tool must say whom its result is about
      fixture({ personalData: "contact" }),
    ).not.toThrow();
  });
});

describe("the focus a result moves to", () => {
  const company = "AAAAAAAA-0000-4000-8000-000000000001";
  const role = "bbbbbbbb-0000-4000-8000-000000000002";
  const moving = (
    focusAfter: (data: Data) => unknown,
    run?: ToolDefinition<Input, Data, Model>["run"],
    projection: FixtureOverrides = {},
  ) =>
    fixture(
      { ...projection, focusAfter: focusAfter as (data: Data) => never },
      run,
    );

  it("is null for a tool that does not change it", async () => {
    const outcome = await fixture().tool.execute(testContext(), valid, open);
    expect(outcome.focus).toBeNull();
  });

  it("is the lowercase focus an ok result names", async () => {
    const outcome = await moving(() => ({
      companyId: company,
      roleId: role,
    })).tool.execute(testContext(), valid, open);
    expect(outcome.result.status).toBe("ok");
    expect(outcome.focus).toEqual({
      companyId: company.toLowerCase(),
      roleId: role.toLowerCase(),
    });
    expect(Object.isFrozen(outcome.focus)).toBe(true);
  });

  it("can clear the focus or name a Company alone", async () => {
    expect(
      (
        await moving(() => ({ companyId: null, roleId: null })).tool.execute(
          testContext(),
          valid,
          open,
        )
      ).focus,
    ).toEqual({ companyId: null, roleId: null });
    expect(
      (
        await moving(() => ({ companyId: company, roleId: null })).tool.execute(
          testContext(),
          valid,
          open,
        )
      ).focus,
    ).toEqual({ companyId: company.toLowerCase(), roleId: null });
  });

  it("asks the tool about the validated output", async () => {
    const focusAfter = vi.fn(() => ({ companyId: company, roleId: null }));
    await moving(focusAfter).tool.execute(testContext(), valid, open);
    expect(focusAfter).toHaveBeenCalledWith({
      secret: "hidden",
      value: "shown",
    });
  });

  it.each([
    ["a Role without a Company", { companyId: null, roleId: role }],
    ["ids that are not UUIDs", { companyId: "acme", roleId: null }],
    ["a missing key", { companyId: company }],
    ["no object", null],
    ["a string", "company"],
  ])("refuses %s as tool_output_invalid", async (_name, focus) => {
    const outcome = await moving(() => focus).tool.execute(
      testContext(),
      valid,
      open,
    );
    expect(outcome.result).toEqual({
      reason: "tool_output_invalid",
      retryable: false,
      status: "unavailable",
    });
    expect(outcome.focus).toBeNull();
  });

  it("refuses a result whose focusAfter throws, without its message", async () => {
    const outcome = await moving(() => {
      throw new TypeError(`failed for ${synthetic}`);
    }).tool.execute(testContext(), valid, open);
    expect(outcome.result).toMatchObject({ reason: "tool_output_invalid" });
    expect(outcome.focus).toBeNull();
    expect(JSON.stringify(outcome)).not.toContain(synthetic);
  });

  it("is null on every path that is not ok", async () => {
    const focusAfter = vi.fn(() => ({ companyId: company, roleId: null }));
    const returns: ToolResult<Data>[] = [
      { code: "not_found", reason: "no_such_role", status: "refused" },
      { reason: "later", retryable: true, status: "unavailable" },
      {
        data: { secret: "summary", value: "summary" },
        proposalId: ids.roleA,
        status: "proposed",
      },
    ];
    for (const returned of returns) {
      const outcome = await moving(
        focusAfter,
        () => Promise.resolve(returned),
        proposing,
      ).tool.execute(testContext(), valid, open);
      expect(outcome.focus).toBeNull();
    }
    const thrown = await moving(focusAfter, () =>
      Promise.reject(new Error("boom")),
    ).tool.execute(testContext(), valid, open);
    expect(thrown.focus).toBeNull();
    const invalid = await moving(focusAfter).tool.execute(
      testContext(),
      { nope: true },
      open,
    );
    expect(invalid.focus).toBeNull();
    expect(focusAfter).not.toHaveBeenCalled();
  });
});
