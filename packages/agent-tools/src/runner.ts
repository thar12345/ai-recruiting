import type {
  AgentTool,
  JsonValue,
  ToolContext,
  ToolDefinition,
  ToolExecuteOptions,
  ToolResult,
  ToolRun,
} from "./contract.ts";

export const modelOutputByteLimit = 4096;

/** The shape of every `reason` that can reach the model: a token, never text. */
const tokenPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const errorClassPattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
const encoder = new TextEncoder();

function errorClassOf(error: unknown): string {
  const name =
    typeof error === "object" && error !== null
      ? (error as { constructor?: { name?: unknown } }).constructor?.name
      : undefined;
  return typeof name === "string" && errorClassPattern.test(name)
    ? name
    : "UnknownError";
}

function refuse(
  code: Extract<ToolResult<never>, { status: "refused" }>["code"],
  reason: string,
): ToolRun {
  return run(Object.freeze({ code, reason, status: "refused" }), {
    code,
    reason,
    status: "refused",
  });
}

function unavailable(reason: string, errorClass: string | null): ToolRun {
  return run(
    Object.freeze({ reason, retryable: false, status: "unavailable" }),
    { reason, retryable: false, status: "unavailable" },
    errorClass,
  );
}

function run(
  result: ToolResult<unknown>,
  model: JsonValue,
  errorClass: string | null = null,
): ToolRun {
  return Object.freeze({
    diagnostic: errorClass === null ? null : Object.freeze({ errorClass }),
    model,
    result,
  });
}

function sameId(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * Bind a typed definition to the shared execution order. Erasing the generics
 * here keeps the catalogue a plain list without `any`.
 */
export function defineAgentTool<I, O, M>(
  definition: ToolDefinition<I, O, M>,
): AgentTool {
  const execute: AgentTool["execute"] = async (ctx, rawInput, options) => {
    try {
      return await executeGuarded(definition, ctx, rawInput, options);
    } catch (error) {
      return unavailable("tool_failed", errorClassOf(error));
    }
  };

  return Object.freeze({
    description: definition.description,
    execute,
    gates: definition.gates,
    input: definition.input,
    name: definition.name,
    personalData: definition.personalData,
    resultKind: definition.resultKind,
    scope: definition.scope,
    tier: definition.tier,
    version: definition.version,
  });
}

async function executeGuarded<I, O, M>(
  definition: ToolDefinition<I, O, M>,
  ctx: ToolContext,
  rawInput: unknown,
  options: ToolExecuteOptions,
): Promise<ToolRun> {
  const closedGate = definition.gates.find(
    (gate) => !options.openGates.includes(gate),
  );
  if (closedGate !== undefined) return refuse("gate_closed", closedGate);

  const parsed = definition.input.safeParse(rawInput);
  if (!parsed.success) return refuse("invalid_input", "invalid_input");
  const input = parsed.data;

  const scopeProblem = scopeRefusal(definition, ctx, input);
  if (scopeProblem !== null) return refuse("scope_mismatch", scopeProblem);

  const result = await definition.run(ctx, input);

  if (result.status === "refused") {
    return tokenPattern.test(result.reason)
      ? run(Object.freeze(result), {
          code: result.code,
          reason: result.reason,
          status: "refused",
        })
      : unavailable("tool_output_invalid", null);
  }
  if (result.status === "unavailable") {
    return tokenPattern.test(result.reason)
      ? run(Object.freeze(result), {
          reason: result.reason,
          retryable: result.retryable,
          status: "unavailable",
        })
      : unavailable("tool_output_invalid", null);
  }
  if (result.status === "conflict") {
    return tokenPattern.test(result.reason) &&
      tokenPattern.test(result.resource.resourceType)
      ? run(Object.freeze(result), {
          reason: result.reason,
          resource: { resourceType: result.resource.resourceType },
          status: "conflict",
        })
      : unavailable("tool_output_invalid", null);
  }

  const output = definition.output.safeParse(result.data);
  if (!output.success) return unavailable("tool_output_invalid", null);

  const projection = definition.modelOutput.safeParse(
    definition.toModel(output.data),
  );
  if (!projection.success) return unavailable("tool_output_invalid", null);
  const model = JSON.parse(JSON.stringify(projection.data)) as JsonValue;
  if (encoder.encode(JSON.stringify(model)).length > modelOutputByteLimit) {
    return unavailable("model_output_too_large", null);
  }

  return result.status === "ok"
    ? run(Object.freeze({ ...result, data: output.data }), model)
    : run(Object.freeze({ ...result, data: output.data }), {
        proposalId: result.proposalId,
        status: "proposed",
      });
}

function scopeRefusal<I>(
  definition: Pick<ToolDefinition<I, unknown, unknown>, "scope" | "targets">,
  ctx: ToolContext,
  input: I,
): string | null {
  if (definition.scope === "company" && ctx.scope.companyId === null) {
    return "company_focus_required";
  }
  if (definition.scope === "role" && ctx.scope.roleId === null) {
    return "role_focus_required";
  }
  const targets = definition.targets?.(input);
  if (targets === undefined) return null;
  if (
    ctx.scope.companyId !== null &&
    targets.companyId !== null &&
    !sameId(ctx.scope.companyId, targets.companyId)
  ) {
    return "company_outside_focus";
  }
  if (
    ctx.scope.roleId !== null &&
    targets.roleId !== null &&
    !sameId(ctx.scope.roleId, targets.roleId)
  ) {
    return "role_outside_focus";
  }
  return null;
}
