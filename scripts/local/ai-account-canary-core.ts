export type CanaryModel = "gpt-5.6-luna" | "gpt-5.6-terra";

export interface CanaryCasePlan {
  readonly a15Jobs: number;
  readonly capability: string;
  readonly id: string;
  readonly inputTokenLimit: number;
  readonly model: CanaryModel;
  readonly outputTokenLimit: number;
  readonly requestByteLimit: number;
  readonly toolCallLimit: number;
}

export const canaryCases = Object.freeze([
  {
    a15Jobs: 1,
    capability: "role_brain_generation",
    id: "role-brain-initial-synthetic-v1",
    inputTokenLimit: 4_096,
    model: "gpt-5.6-luna",
    outputTokenLimit: 8_000,
    requestByteLimit: 4_096,
    toolCallLimit: 0,
  },
  {
    a15Jobs: 1,
    capability: "role_brain_weekly_diff",
    id: "role-brain-diff-synthetic-v1",
    inputTokenLimit: 4_096,
    model: "gpt-5.6-luna",
    outputTokenLimit: 8_000,
    requestByteLimit: 4_096,
    toolCallLimit: 0,
  },
  {
    a15Jobs: 1,
    capability: "company_brain_generation",
    id: "company-brain-public-openai-v1",
    inputTokenLimit: 5_250_000,
    model: "gpt-5.6-luna",
    outputTokenLimit: 4_000,
    requestByteLimit: 4_096,
    toolCallLimit: 4,
  },
  {
    a15Jobs: 1,
    capability: "company_brain_generation",
    id: "company-brain-honest-unknown-v1",
    inputTokenLimit: 5_250_000,
    model: "gpt-5.6-luna",
    outputTokenLimit: 4_000,
    requestByteLimit: 4_096,
    toolCallLimit: 4,
  },
  {
    a15Jobs: 1,
    capability: "strategy_generation",
    id: "strategy-generation-synthetic-v1",
    inputTokenLimit: 32_768,
    model: "gpt-5.6-terra",
    outputTokenLimit: 65_536,
    requestByteLimit: 32_768,
    toolCallLimit: 0,
  },
  {
    a15Jobs: 1,
    capability: "strategy_agent_response",
    id: "strategy-agent-synthetic-v1",
    inputTokenLimit: 40_960,
    model: "gpt-5.6-terra",
    outputTokenLimit: 32_768,
    requestByteLimit: 40_960,
    toolCallLimit: 0,
  },
] as const satisfies readonly CanaryCasePlan[]);

export type CanaryCaseId = (typeof canaryCases)[number]["id"];
export interface CanaryUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly status: "reported" | "unknown";
  readonly toolCalls: number;
}
export interface CanaryInvocation {
  readonly errorCategory: string | null;
  readonly schemaAccepted: boolean;
  readonly semanticAccepted: boolean;
  readonly usage: CanaryUsage;
}
export interface CanaryPreflight {
  readonly backlogCount: number;
  readonly commit: string;
  readonly commitMatches: boolean;
  readonly context?: unknown;
  readonly credentialVerified: boolean;
  readonly priorExecution: boolean;
  readonly promptsVerified: boolean;
  readonly remainingBudgetUsd: number;
  readonly targetVerified: boolean;
}
export interface CanaryReportCase extends CanaryInvocation {
  readonly caseId: CanaryCaseId;
  readonly elapsedMs: number;
  readonly estimatedCostUsd: number | null;
}
export interface CanaryReport {
  readonly authorization: Readonly<{ operator: string; project: string }>;
  readonly blockers: readonly string[];
  readonly cases: readonly CanaryReportCase[];
  readonly commit: string;
  readonly completedAt: string | null;
  readonly pricing: readonly string[];
  readonly reservation: typeof canaryReservation &
    Readonly<{ capUsd: number; totalUsd: number }>;
  readonly startedAt: string | null;
  readonly status: "blocked" | "failed" | "passed" | "preview" | "running";
}
export interface CanaryDependencies {
  readonly createInvoker: (
    context: unknown,
  ) => Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>>;
  readonly now: () => Date;
  readonly preflight: () => Promise<CanaryPreflight>;
  readonly record: (report: CanaryReport, initial: boolean) => Promise<void>;
}

const prices = Object.freeze({
  "gpt-5.6-luna": {
    longInput: 0.4,
    longOutput: 1.8,
    shortInput: 0.2,
    shortOutput: 1.2,
  },
  "gpt-5.6-terra": {
    longInput: 4,
    longOutput: 18,
    shortInput: 2,
    shortOutput: 12,
  },
} as const);
export const canaryCapUsd = 40;
const longContextThreshold = 272_000;
const workflowAttempts = 6;

function cost(
  model: CanaryModel,
  inputTokens: number,
  outputTokens: number,
  toolCalls: number,
): number {
  const price = prices[model];
  const longContext = inputTokens > longContextThreshold;
  return (
    (inputTokens * (longContext ? price.longInput : price.shortInput) +
      outputTokens * (longContext ? price.longOutput : price.shortOutput)) /
      1_000_000 +
    toolCalls * 0.01
  );
}

export const canaryReservation = Object.freeze({
  a14Usd: canaryCases.reduce(
    (sum, item) =>
      sum +
      cost(
        item.model,
        item.inputTokenLimit,
        item.outputTokenLimit,
        item.toolCallLimit,
      ),
    0,
  ),
  a15LogicalJobs: canaryCases.reduce((sum, item) => sum + item.a15Jobs, 0),
  a15MaximumProviderExecutions: canaryCases.reduce(
    (sum, item) => sum + item.a15Jobs * workflowAttempts,
    0,
  ),
  a15Usd: canaryCases.reduce(
    (sum, item) =>
      sum +
      cost(
        item.model,
        item.inputTokenLimit,
        item.outputTokenLimit,
        item.toolCallLimit,
      ) *
        item.a15Jobs *
        workflowAttempts,
    0,
  ),
});

const pricing = Object.freeze([
  "https://developers.openai.com/api/docs/pricing",
  "https://developers.openai.com/api/docs/models/gpt-5.6-luna",
  "https://developers.openai.com/api/docs/models/gpt-5.6-terra",
]);

function emptyReport(
  status: CanaryReport["status"],
  authorization: CanaryReport["authorization"],
  blockers: readonly string[],
  commit = "preview",
): CanaryReport {
  return Object.freeze({
    authorization,
    blockers: Object.freeze(blockers),
    cases: Object.freeze([]),
    commit,
    completedAt: null,
    pricing,
    reservation: Object.freeze({
      ...canaryReservation,
      capUsd: canaryCapUsd,
      totalUsd: canaryReservation.a14Usd + canaryReservation.a15Usd,
    }),
    startedAt: null,
    status,
  });
}

function failedInvocation(): CanaryInvocation {
  return Object.freeze({
    errorCategory: "provider_failure",
    schemaAccepted: false,
    semanticAccepted: false,
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "unknown",
      toolCalls: 0,
    }),
  });
}

export async function runCanary(
  mode: "execute" | "preview",
  expectedCommit: string | null,
  authorization: CanaryReport["authorization"],
  dependencies: CanaryDependencies,
): Promise<CanaryReport> {
  if (mode === "preview") return emptyReport("preview", authorization, []);
  if (
    expectedCommit === null ||
    authorization.operator !== "workspace-owner" ||
    authorization.project !== "workflows-openai-project"
  ) {
    return emptyReport("blocked", authorization, ["authorization_missing"]);
  }
  const state = await dependencies.preflight();
  const blockers = [
    ...(!state.targetVerified ? ["target_unverified"] : []),
    ...(!state.commitMatches || state.commit !== expectedCommit
      ? ["commit_mismatch"]
      : []),
    ...(state.backlogCount !== 0 ? ["ai_backlog_present"] : []),
    ...(!state.promptsVerified ? ["prompt_mismatch"] : []),
    ...(!state.credentialVerified ? ["credential_unavailable"] : []),
    ...(state.priorExecution ? ["cohort_already_attempted"] : []),
    ...(canaryReservation.a14Usd + canaryReservation.a15Usd >
    state.remainingBudgetUsd
      ? ["budget_exhausted"]
      : []),
    ...(state.context === undefined ? ["preflight_incomplete"] : []),
  ];
  if (blockers.length > 0)
    return emptyReport("blocked", authorization, blockers, state.commit);

  let current: CanaryReport = Object.freeze({
    ...emptyReport("running", authorization, [], state.commit),
    startedAt: dependencies.now().toISOString(),
  });
  await dependencies.record(current, true);
  let invoke: Awaited<ReturnType<CanaryDependencies["createInvoker"]>>;
  try {
    invoke = await dependencies.createInvoker(state.context);
  } catch {
    current = Object.freeze({
      ...current,
      blockers: Object.freeze(["provider_composition_failed"]),
      completedAt: dependencies.now().toISOString(),
      status: "failed",
    });
    await dependencies.record(current, false);
    return current;
  }

  for (const item of canaryCases) {
    const before = dependencies.now().getTime();
    let invocation: CanaryInvocation;
    try {
      invocation = await invoke(item.id);
    } catch {
      invocation = failedInvocation();
    }
    const elapsedMs = Math.max(0, dependencies.now().getTime() - before);
    const validUsage =
      Number.isSafeInteger(invocation.usage.inputTokens) &&
      invocation.usage.inputTokens >= 0 &&
      Number.isSafeInteger(invocation.usage.outputTokens) &&
      invocation.usage.outputTokens >= 0 &&
      Number.isSafeInteger(invocation.usage.toolCalls) &&
      invocation.usage.toolCalls >= 0;
    const withinBounds =
      validUsage &&
      invocation.usage.inputTokens <= item.inputTokenLimit &&
      invocation.usage.outputTokens <= item.outputTokenLimit &&
      invocation.usage.toolCalls <= item.toolCallLimit;
    const result = Object.freeze({
      ...invocation,
      caseId: item.id,
      elapsedMs,
      estimatedCostUsd:
        invocation.usage.status === "reported"
          ? cost(
              item.model,
              invocation.usage.inputTokens,
              invocation.usage.outputTokens,
              invocation.usage.toolCalls,
            )
          : null,
      semanticAccepted: invocation.semanticAccepted && withinBounds,
    });
    const passed =
      invocation.errorCategory === null &&
      invocation.schemaAccepted &&
      invocation.semanticAccepted &&
      withinBounds;
    current = Object.freeze({
      ...current,
      cases: Object.freeze([...current.cases, result]),
      completedAt: passed ? null : dependencies.now().toISOString(),
      status: passed ? "running" : "failed",
    });
    await dependencies.record(current, false);
    if (!passed) return current;
  }
  current = Object.freeze({
    ...current,
    completedAt: dependencies.now().toISOString(),
    status: "passed",
  });
  await dependencies.record(current, false);
  return current;
}
