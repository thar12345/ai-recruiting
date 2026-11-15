import type {
  AgentTool,
  JsonValue,
  ToolContext,
  ToolDefinition,
  ToolExecuteOptions,
  ToolFocus,
  ToolResult,
  ToolRun,
} from "./contract.ts";

export const modelOutputByteLimit = 4096;

/** The shape of every `reason` that can reach the model: a token, never text. */
const tokenPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const errorClassPattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
const personIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The most people one tool call may name; the database holds the same cap. */
const subjectPersonLimit = 500;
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
  subjectPersonIds: readonly string[] = [],
  focus: ToolFocus | null = null,
): ToolRun {
  return Object.freeze({
    diagnostic: errorClass === null ? null : Object.freeze({ errorClass }),
    focus,
    model,
    result,
    subjectPersonIds: Object.freeze([...subjectPersonIds]),
  });
}

/** Lowercase, deduplicated person ids, or null when any is not a person id. */
function normalizedSubjects(subjects: unknown): readonly string[] | null {
  if (!Array.isArray(subjects)) return null;
  const ids = new Set<string>();
  for (const subject of subjects as readonly unknown[]) {
    if (typeof subject !== "string" || !personIdPattern.test(subject))
      return null;
    ids.add(subject.toLowerCase());
  }
  return ids.size > subjectPersonLimit ? null : [...ids];
}

/** A focus with lowercase ids, or null when it is not a Company and Role pair. */
function normalizedFocus(focus: unknown): ToolFocus | null {
  if (typeof focus !== "object" || focus === null) return null;
  const { companyId, roleId } = focus as Record<string, unknown>;
  const valid = (value: unknown): value is string | null =>
    value === null ||
    (typeof value === "string" && personIdPattern.test(value));
  if (!valid(companyId) || !valid(roleId)) return null;
  if (roleId !== null && companyId === null) return null;
  return Object.freeze({
    companyId: companyId?.toLowerCase() ?? null,
    roleId: roleId?.toLowerCase() ?? null,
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

  const subjects = normalizedSubjects(subjectsOf(definition, output.data));
  if (subjects === null) return unavailable("tool_output_invalid", null);

  const focus =
    result.status === "ok" ? focusOf(definition, output.data) : null;
  if (focus === undefined) return unavailable("tool_output_invalid", null);

  return result.status === "ok"
    ? run(
        Object.freeze({ ...result, data: output.data }),
        model,
        null,
        subjects,
        focus,
      )
    : isProposedProjection(model, result.proposalId)
      ? run(
          Object.freeze({ ...result, data: output.data }),
          model,
          null,
          subjects,
        )
      : unavailable("tool_output_invalid", null);
}

/**
 * What the model reads of a proposal: the tool's own projection, which can add
 * counts, but must always name the proposal and say it is only proposed, so the
 * model can never take a proposal for an action that happened.
 */
function isProposedProjection(model: JsonValue, proposalId: string): boolean {
  if (typeof model !== "object" || model === null || Array.isArray(model)) {
    return false;
  }
  const fields = model as Readonly<Record<string, JsonValue>>;
  return fields.proposalId === proposalId && fields.status === "proposed";
}

/** The focus an `ok` result moves to, null when none, undefined when invalid. */
function focusOf<I, O, M>(
  definition: ToolDefinition<I, O, M>,
  data: O,
): ToolFocus | null | undefined {
  if (definition.focusAfter === undefined) return null;
  try {
    return normalizedFocus(definition.focusAfter(data)) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the tool says its result is about; a tool that says nothing names
 * nobody. A `none` tool that names people anyway (the types forbid it) is
 * refused here, because the database refuses to settle such a call.
 */
function subjectsOf<I, O, M>(
  definition: ToolDefinition<I, O, M>,
  data: O,
): unknown {
  if (definition.personalData === "none") {
    // The type says `undefined`; a caller that got around it is not trusted.
    return (definition as Readonly<{ subjects?: unknown }>).subjects ===
      undefined
      ? []
      : null;
  }
  try {
    return definition.subjects(data);
  } catch {
    return null;
  }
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
