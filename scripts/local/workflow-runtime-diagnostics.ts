import {
  describeCaughtDiagnostic,
  diagnosticValue,
} from "./cleanup-diagnostics.js";

/**
 * The content-free failure vocabulary of `pnpm test:integration`.
 *
 * Its checks refuse with one fixed message so that fixture rows, provider-shaped
 * payloads and query text never reach a terminal or CI log. That also made a
 * failure unattributable: an operator saw the smoke test fail and nothing about
 * which check refused or why. These closed names, and the redacted cause from
 * `describeCaughtDiagnostic`, are the whole of what a failure may add.
 */

export const workflowRuntimeChecks = [
  "fresh-local-state",
  "owned-ports-available",
  "company-brain-retry-dispatch",
  "role-brain-generation",
  "role-brain-diff",
  "strategy-generation",
  "enrichment",
  "enrollment-control",
  "sending-webhook",
  "outreach-production-journey",
  "provider-reconcile-preflight",
  "workflows-server-ready",
  "inngest-dev-server-ready",
  "function-registry",
  "infrastructure-canary",
  "outbox-dispatch",
  "provider-reconcile",
  "owned-ports-released",
  "provider-reconcile-cleanup",
  "sourcing-port-available",
  "sourcing-browser-journey",
] as const;
export type WorkflowRuntimeCheck = (typeof workflowRuntimeChecks)[number];

export const workflowRuntimeChildStages = [
  "prepare",
  "topology",
  "fixture",
  "exercise",
  "cleanup",
] as const;
export type WorkflowRuntimeChildStage =
  (typeof workflowRuntimeChildStages)[number];

export type WorkflowRuntimeFailureReason =
  "deadline_exceeded" | "exit_nonzero" | "failed" | "signal";

export interface WorkflowRuntimeFailureDiagnostic {
  readonly cause: string | null;
  readonly check: WorkflowRuntimeCheck;
  readonly reason: WorkflowRuntimeFailureReason;
  readonly stage: WorkflowRuntimeChildStage | null;
}

const childFailureMarker = "provena_workflow_runtime_failure:";
const childFailureLine = new RegExp(
  `^${childFailureMarker}(${workflowRuntimeChildStages.join("|")})(?: (.+))?$`,
  "u",
);

/**
 * Child side: one marker line naming the stage that refused and the redacted
 * class and SQLSTATE of what it threw. Nothing else a child prints is parsed.
 */
export function reportWorkflowRuntimeChildFailure(
  stage: WorkflowRuntimeChildStage,
  caught?: unknown,
  write: (line: string) => void = (line) => console.error(line),
): void {
  write(
    caught === undefined
      ? `${childFailureMarker}${stage}`
      : `${childFailureMarker}${stage} ${describeCaughtDiagnostic(caught)}`,
  );
}

/**
 * Parent side: the first complete marker line wins, because a cleanup that
 * refuses after a failed exercise reports second and is not the root cause.
 * An unterminated final line may be truncated, so it is never read.
 */
export function parseWorkflowRuntimeChildFailure(stderr: string): {
  readonly cause: string | null;
  readonly stage: WorkflowRuntimeChildStage | null;
} {
  for (const line of stderr.split("\n").slice(0, -1)) {
    const match = childFailureLine.exec(line.replace(/\r$/u, ""));
    const stage = workflowRuntimeChildStages.find(
      (candidate) => candidate === match?.[1],
    );
    if (match === null || stage === undefined) continue;
    return {
      cause: match[2] === undefined ? null : diagnosticValue(match[2]),
      stage,
    };
  }
  return { cause: null, stage: null };
}

export function childExitFailureReason(
  result: readonly [number | null, NodeJS.Signals | null] | null,
): WorkflowRuntimeFailureReason | null {
  if (result === null) return "deadline_exceeded";
  const [exitCode, signal] = result;
  if (signal !== null) return "signal";
  return exitCode === 0 ? null : "exit_nonzero";
}

export function formatWorkflowRuntimeFailure(
  diagnostic: WorkflowRuntimeFailureDiagnostic,
): string {
  const fields = [`check=${diagnostic.check}`, `reason=${diagnostic.reason}`];
  if (diagnostic.stage !== null) fields.push(`stage=${diagnostic.stage}`);
  if (diagnostic.cause !== null)
    fields.push(`cause=${diagnosticValue(diagnostic.cause)}`);
  return `Workflow runtime check failed: ${fields.join(" ")}.`;
}
