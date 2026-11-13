import type { AgentTool, RuntimeGate, ToolFocus } from "./contract.ts";

/**
 * Tools the model may be offered for this conversation. `gates` lists the open
 * runtime gates; a tool with any closed gate is dropped, a Company-scoped tool
 * needs a Company in focus and a Role-scoped tool needs a Role.
 */
export function selectOfferedTools(
  input: Readonly<{
    catalogue: readonly AgentTool[];
    focus: ToolFocus;
    gates: readonly RuntimeGate[];
  }>,
): readonly AgentTool[] {
  return Object.freeze(
    input.catalogue.filter(
      (tool) =>
        tool.gates.every((gate) => input.gates.includes(gate)) &&
        (tool.scope !== "company" || input.focus.companyId !== null) &&
        (tool.scope !== "role" || input.focus.roleId !== null),
    ),
  );
}
