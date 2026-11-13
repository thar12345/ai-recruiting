import type {
  AgentAuditContextPort,
  AgentJsonValue,
  AgentToolCallRequest,
  AgentToolDescriptor,
  AgentToolExecution,
  AgentToolFence,
  AgentTurnFocus,
  AgentTurnToolbox,
} from "@provena/application";

import type {
  AgentTool,
  RuntimeGate,
  ToolContext,
  ToolFocus,
  ToolRun,
} from "./contract.ts";
import { modelToolSpec } from "./model-schema.ts";
import { selectOfferedTools } from "./select-offered-tools.ts";

/** What a host needs to build the context of one tool call. */
export type ToolContextRequest = Readonly<{
  /**
   * The turn's write fence. It is for the host to bind commands to the turn,
   * for example a proposal writer; the returned context must not carry the
   * runner token, so tool code never sees it.
   */
  fence: AgentToolFence;
  focus: ToolFocus;
}>;

export type ToolContextFactory = (request: ToolContextRequest) => ToolContext;

/** A JSON copy, so nothing live (a Date, a class) reaches the database. */
function jsonOf(value: unknown): AgentJsonValue {
  return JSON.parse(JSON.stringify(value)) as AgentJsonValue;
}

function executionOf(run: ToolRun): AgentToolExecution {
  const { result } = run;
  return Object.freeze({
    diagnostic: run.diagnostic,
    focus: run.focus,
    modelJson: jsonOf(run.model),
    outcomeReason:
      result.status === "refused" ||
      result.status === "unavailable" ||
      result.status === "conflict"
        ? result.reason
        : null,
    resultJson: jsonOf(result),
    status: result.status,
    subjectPersonIds: run.subjectPersonIds,
  });
}

/**
 * A factory builds the parts only the host knows. The turn's identity and focus
 * are the runner's, so a context that disagrees with them is a host bug and the
 * call fails instead of running with another turn's or another focus's scope.
 */
function assertContextMatches(
  context: ToolContext,
  call: AgentToolCallRequest,
): void {
  if (
    context.agent.turnId !== call.fence.turnId ||
    context.agent.toolCallId !== call.fence.toolCallId ||
    context.idempotencyKey !== call.fence.toolCallId ||
    context.scope.companyId !== call.focus.companyId ||
    context.scope.roleId !== call.focus.roleId
  ) {
    throw new TypeError("The tool context does not match the turn.");
  }
}

const unknownToolResult = Object.freeze({
  code: "not_allowed",
  reason: "unknown_tool",
  status: "refused",
} as const);

/**
 * The tool layer as the turn runner sees it. The runner decides which tools to
 * offer for a focus and calls one by name; the host supplies the context
 * factory, so the runner token reaches the host's factory and never a tool.
 *
 * Every tool call runs inside an audit context of its own turn and call,
 * whatever its tier, so the audit rows a write causes are attributed to the
 * turn without any tool, or any tier label, deciding whether they are. The
 * runner token goes to the audit port here and nowhere else, and the runner's
 * own doors run outside this scope and stay unattributed.
 */
export function createAgentTurnToolbox(
  input: Readonly<{
    auditContext: AgentAuditContextPort;
    catalogue: readonly AgentTool[];
    createContext: ToolContextFactory;
    openGates: readonly RuntimeGate[];
  }>,
): AgentTurnToolbox {
  const byName = new Map(input.catalogue.map((tool) => [tool.name, tool]));

  const offered = (focus: AgentTurnFocus): readonly AgentToolDescriptor[] =>
    selectOfferedTools({
      catalogue: input.catalogue,
      focus,
      gates: input.openGates,
    }).map((tool) =>
      Object.freeze({
        ...modelToolSpec(tool),
        personalData: tool.personalData,
        resultKind: tool.resultKind,
        tier: tool.tier,
        version: tool.version,
      }),
    );

  const execute = async (
    call: AgentToolCallRequest,
  ): Promise<AgentToolExecution> => {
    const tool = byName.get(call.toolName);
    if (tool === undefined) {
      return Object.freeze({
        diagnostic: null,
        modelJson: unknownToolResult,
        outcomeReason: unknownToolResult.reason,
        resultJson: unknownToolResult,
        status: "refused",
        subjectPersonIds: [],
      });
    }
    const context = input.createContext({
      fence: call.fence,
      focus: call.focus,
    });
    assertContextMatches(context, call);
    return executionOf(
      await input.auditContext.withAgentContext(
        {
          kind: "turn",
          runnerToken: call.fence.runnerToken,
          toolCallId: call.fence.toolCallId,
          turnId: call.fence.turnId,
        },
        () =>
          tool.execute(context, call.input, {
            openGates: input.openGates,
          }),
      ),
    );
  };

  return Object.freeze({
    execute,
    offered,
    openGates: input.openGates,
  });
}
