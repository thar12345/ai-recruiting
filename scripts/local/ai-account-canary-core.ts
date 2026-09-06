export type CanaryModel = "gpt-5.6-luna" | "gpt-5.6-terra";
export type CanaryCaseId =
  | "role-brain-initial-synthetic-v1"
  | "role-brain-diff-synthetic-v1"
  | "company-brain-public-openai-v1"
  | "company-brain-public-openai-grounding-v2"
  | "company-brain-honest-unknown-v1"
  | "strategy-generation-synthetic-v1"
  | "strategy-generation-normalized-v2"
  | "strategy-generation-grounded-v3"
  | "strategy-generation-partitioned-v4"
  | "strategy-agent-synthetic-v1"
  | "strategy-agent-grounded-v2";

export interface CanaryCasePlan {
  readonly a15Jobs: number;
  readonly capability: string;
  readonly id: CanaryCaseId;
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

export const continuationCanaryCases = Object.freeze(canaryCases.slice(2));
export const resolutionCanaryCases = Object.freeze([
  Object.freeze({
    ...canaryCases[2],
    id: "company-brain-public-openai-grounding-v2" as const,
  }),
  ...canaryCases.slice(3),
] satisfies readonly CanaryCasePlan[]);
export const strategyResolutionCanaryCases = Object.freeze([
  Object.freeze({
    ...canaryCases[4],
    id: "strategy-generation-normalized-v2" as const,
  }),
  canaryCases[5],
] satisfies readonly CanaryCasePlan[]);
export const promptResolutionCanaryCases = Object.freeze([
  Object.freeze({
    ...canaryCases[4],
    id: "strategy-generation-grounded-v3" as const,
  }),
  canaryCases[5],
] satisfies readonly CanaryCasePlan[]);
export const partitionResolutionCanaryCases = Object.freeze([
  Object.freeze({
    ...canaryCases[4],
    id: "strategy-generation-partitioned-v4" as const,
  }),
  canaryCases[5],
] satisfies readonly CanaryCasePlan[]);
export const agentResolutionCanaryCases = Object.freeze([
  Object.freeze({
    ...canaryCases[5],
    id: "strategy-agent-grounded-v2" as const,
  }),
] satisfies readonly CanaryCasePlan[]);
export const workflowAcceptanceCases = Object.freeze([
  canaryCases[0]!,
  canaryCases[1]!,
  resolutionCanaryCases[0]!,
  canaryCases[3]!,
  partitionResolutionCanaryCases[0]!,
  agentResolutionCanaryCases[0]!,
] satisfies readonly CanaryCasePlan[]);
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
  readonly predecessorVerified: boolean;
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
export interface CanaryReportReservation {
  readonly a14Usd: number;
  readonly a15LogicalJobs: number;
  readonly a15MaximumProviderExecutions: number;
  readonly a15Usd: number;
  readonly capUsd: number;
  readonly priorObservedUsd?: number;
  readonly priorUnknownMaximumUsd?: number;
  readonly totalUsd: number;
}
export interface CanaryReport {
  readonly authorization: Readonly<{ operator: string; project: string }>;
  readonly blockers: readonly string[];
  readonly cases: readonly CanaryReportCase[];
  readonly commit: string;
  readonly completedAt: string | null;
  readonly pricing: readonly string[];
  readonly reservation: CanaryReportReservation;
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
export interface CanaryRunPlan {
  readonly cases: readonly CanaryCasePlan[];
  readonly requiresPredecessorEvidence: boolean;
  readonly reservation: CanaryReportReservation;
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
export const continuationCanaryCapUsd = 45;
export const resolutionCanaryCapUsd = 45;
export const strategyResolutionCanaryCapUsd = 45;
export const promptResolutionCanaryCapUsd = 45;
export const partitionResolutionCanaryCapUsd = 45;
export const agentResolutionCanaryCapUsd = 45;
export const workflowAcceptanceCapUsd = 45;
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

function roundedUsd(value: number): number {
  return Number(value.toFixed(10));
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
const priorObservedUsd = 0.000_609_6 + 0.000_219_4;
const resolutionPriorObservedUsd = roundedUsd(priorObservedUsd + 0.013_699_8);
const strategyResolutionPriorObservedUsd = roundedUsd(
  resolutionPriorObservedUsd + 0.045_371_6,
);
const promptResolutionPriorObservedUsd = roundedUsd(
  strategyResolutionPriorObservedUsd + 0.018_978,
);
const partitionResolutionPriorObservedUsd = roundedUsd(
  promptResolutionPriorObservedUsd + 0.016_496,
);
const agentResolutionPriorObservedUsd = roundedUsd(
  partitionResolutionPriorObservedUsd + 0.031_57,
);
const workflowAcceptancePriorObservedUsd = roundedUsd(
  agentResolutionPriorObservedUsd + 0.016_334,
);
const priorUnknownMaximumUsd = cost(
  canaryCases[2].model,
  canaryCases[2].inputTokenLimit,
  canaryCases[2].outputTokenLimit,
  canaryCases[2].toolCallLimit,
);
const continuationA14Usd = roundedUsd(
  continuationCanaryCases.reduce(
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
);
const strategyResolutionA14Usd = roundedUsd(
  strategyResolutionCanaryCases.reduce(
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
);
const promptResolutionA14Usd = roundedUsd(
  promptResolutionCanaryCases.reduce(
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
);
const partitionResolutionA14Usd = roundedUsd(
  partitionResolutionCanaryCases.reduce(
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
);
const agentResolutionA14Usd = roundedUsd(
  agentResolutionCanaryCases.reduce(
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
);
export const initialCanaryRunPlan = Object.freeze({
  cases: canaryCases,
  requiresPredecessorEvidence: false,
  reservation: Object.freeze({
    ...canaryReservation,
    capUsd: canaryCapUsd,
    totalUsd: canaryReservation.a14Usd + canaryReservation.a15Usd,
  }),
} satisfies CanaryRunPlan);
export const continuationCanaryRunPlan = Object.freeze({
  cases: continuationCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: continuationA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: continuationCanaryCapUsd,
    priorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      priorObservedUsd +
        priorUnknownMaximumUsd +
        continuationA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const resolutionCanaryRunPlan = Object.freeze({
  cases: resolutionCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: continuationA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: resolutionCanaryCapUsd,
    priorObservedUsd: resolutionPriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      resolutionPriorObservedUsd +
        priorUnknownMaximumUsd +
        continuationA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const strategyResolutionCanaryRunPlan = Object.freeze({
  cases: strategyResolutionCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: strategyResolutionA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: strategyResolutionCanaryCapUsd,
    priorObservedUsd: strategyResolutionPriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      strategyResolutionPriorObservedUsd +
        priorUnknownMaximumUsd +
        strategyResolutionA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const promptResolutionCanaryRunPlan = Object.freeze({
  cases: promptResolutionCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: promptResolutionA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: promptResolutionCanaryCapUsd,
    priorObservedUsd: promptResolutionPriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      promptResolutionPriorObservedUsd +
        priorUnknownMaximumUsd +
        promptResolutionA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const partitionResolutionCanaryRunPlan = Object.freeze({
  cases: partitionResolutionCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: partitionResolutionA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: partitionResolutionCanaryCapUsd,
    priorObservedUsd: partitionResolutionPriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      partitionResolutionPriorObservedUsd +
        priorUnknownMaximumUsd +
        partitionResolutionA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const agentResolutionCanaryRunPlan = Object.freeze({
  cases: agentResolutionCanaryCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: agentResolutionA14Usd,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: agentResolutionCanaryCapUsd,
    priorObservedUsd: agentResolutionPriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      agentResolutionPriorObservedUsd +
        priorUnknownMaximumUsd +
        agentResolutionA14Usd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);
export const workflowAcceptanceRunPlan = Object.freeze({
  cases: workflowAcceptanceCases,
  requiresPredecessorEvidence: true,
  reservation: Object.freeze({
    a14Usd: 0,
    a15LogicalJobs: canaryReservation.a15LogicalJobs,
    a15MaximumProviderExecutions:
      canaryReservation.a15MaximumProviderExecutions,
    a15Usd: canaryReservation.a15Usd,
    capUsd: workflowAcceptanceCapUsd,
    priorObservedUsd: workflowAcceptancePriorObservedUsd,
    priorUnknownMaximumUsd,
    totalUsd: roundedUsd(
      workflowAcceptancePriorObservedUsd +
        priorUnknownMaximumUsd +
        canaryReservation.a15Usd,
    ),
  }),
} satisfies CanaryRunPlan);

const pricing = Object.freeze([
  "https://developers.openai.com/api/docs/pricing",
  "https://developers.openai.com/api/docs/models/gpt-5.6-luna",
  "https://developers.openai.com/api/docs/models/gpt-5.6-terra",
]);

function emptyReport(
  status: CanaryReport["status"],
  authorization: CanaryReport["authorization"],
  blockers: readonly string[],
  plan: CanaryRunPlan,
  commit = "preview",
): CanaryReport {
  return Object.freeze({
    authorization,
    blockers: Object.freeze(blockers),
    cases: Object.freeze([]),
    commit,
    completedAt: null,
    pricing,
    reservation: plan.reservation,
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
  plan: CanaryRunPlan = initialCanaryRunPlan,
): Promise<CanaryReport> {
  if (mode === "preview")
    return emptyReport("preview", authorization, [], plan);
  if (
    expectedCommit === null ||
    authorization.operator !== "workspace-owner" ||
    authorization.project !== "workflows-openai-project"
  ) {
    return emptyReport(
      "blocked",
      authorization,
      ["authorization_missing"],
      plan,
    );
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
    ...(plan.requiresPredecessorEvidence && !state.predecessorVerified
      ? ["predecessor_evidence_mismatch"]
      : []),
    ...(state.priorExecution ? ["cohort_already_attempted"] : []),
    ...(plan.reservation.totalUsd > state.remainingBudgetUsd
      ? ["budget_exhausted"]
      : []),
    ...(state.context === undefined ? ["preflight_incomplete"] : []),
  ];
  if (blockers.length > 0)
    return emptyReport("blocked", authorization, blockers, plan, state.commit);

  let current: CanaryReport = Object.freeze({
    ...emptyReport("running", authorization, [], plan, state.commit),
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

  for (const item of plan.cases) {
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
