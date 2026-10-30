import { constants } from "node:fs";
import { open, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  runCompanyBrainGeneration,
  runRoleBrainDiff,
  runRoleBrainGeneration,
  type CompanyBrainGenerationPort,
  type CompleteCompanyBrainGenerationCommand,
  type CompleteRoleBrainDiffCommand,
  type CompleteRoleBrainGenerationCommand,
  type RoleBrainDiffPort,
  type RoleBrainGenerationPort,
} from "@provena/application";
import {
  legacyCompanyBrainResearchOutputSchema,
  roleBrainDiffOutputSchema,
  roleBrainGenerationOutputSchema,
} from "@provena/contracts";
import {
  companyBrainLegacySections,
  groundCompanyBrainResearch,
  type ConsultedCompanyBrainSource,
} from "@provena/domain";

import {
  canaryCases,
  continuationCanaryCases,
  continuationCanaryRunPlan,
  initialCanaryRunPlan,
  resolutionCanaryCases,
  resolutionCanaryRunPlan,
  runCanary,
  workflowAcceptanceCases,
  workflowAcceptanceRunPlan,
  type CanaryCaseId,
  type CanaryCasePlan,
  type CanaryDependencies,
  type CanaryInvocation,
  type CanaryReport,
  type CanaryUsage,
} from "./ai-account-canary-core.js";
import {
  collectLocalAiCanaryPreflight,
  localAiCanaryContinuationEvidencePath,
  localAiCanaryContinuationEvidenceSha256,
  localAiCanaryEvidencePath,
  localAiCanaryPredecessorEvidenceSha256,
  localAiCanaryPromptPins,
  localAiCanaryResolutionEvidencePath,
  localAiCanaryResolutionEvidenceSha256,
  localAiWorkflowAcceptanceEvidencePath,
  readLocalAiCanaryCredential,
  type LocalAiCanaryContext,
  type LocalAiCanaryPhase,
} from "./ai-account-canary-system.js";

type ProviderOutcome = Readonly<{
  errorCode?: string;
  inputTokenCount?: number;
  outcome: string;
  outputTokenCount?: number;
  toolCallCount?: number;
  usageMeasurementStatus?: string;
}>;

function safeErrorCategory(code: string): string {
  if (/credit|quota|billing/u.test(code)) return "credits";
  if (/rate|thrott/u.test(code)) return "rate_limit";
  if (/timeout|timed_out/u.test(code)) return "timeout";
  if (/refus|safety/u.test(code)) return "refusal";
  if (/invalid|schema|source/u.test(code)) return "invalid_output";
  if (/config|credential|provider_not/u.test(code)) return "configuration";
  return "provider_failure";
}

function usageOf(outcome: ProviderOutcome): CanaryUsage {
  const inputTokens = outcome.inputTokenCount ?? 0;
  const outputTokens = outcome.outputTokenCount ?? 0;
  return Object.freeze({
    inputTokens,
    outputTokens,
    status:
      outcome.usageMeasurementStatus === "reported" ||
      (outcome.usageMeasurementStatus === undefined &&
        inputTokens + outputTokens > 0)
        ? "reported"
        : "unknown",
    toolCalls: outcome.toolCallCount ?? 0,
  });
}

function normalized(
  outcome: ProviderOutcome,
  schemaAccepted: boolean,
  semanticAccepted: boolean,
  successfulErrorCategory: string | null = null,
): CanaryInvocation {
  return Object.freeze({
    errorCategory:
      outcome.outcome === "failed"
        ? safeErrorCategory(outcome.errorCode ?? "provider_failure")
        : successfulErrorCategory,
    schemaAccepted,
    semanticAccepted,
    usage: usageOf(outcome),
  });
}

function itemMatches(
  output: unknown,
  section: string,
  line: number,
  text: RegExp,
): boolean {
  const parsed = roleBrainGenerationOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const candidate = parsed.data[section as keyof typeof parsed.data];
  return (
    candidate.coverage === "covered" &&
    candidate.items.some(
      (item) =>
        item.evidenceLineNumbers.includes(line) && text.test(item.displayText),
    )
  );
}

function roleSemantic(output: unknown): boolean {
  const parsed = roleBrainGenerationOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const cited = new Set(
    Object.values(parsed.data).flatMap((section) =>
      section.items.flatMap((item) => item.evidenceLineNumbers),
    ),
  );
  return (
    [...cited].every((line) => line >= 1 && line <= 5) &&
    [1, 2, 3, 4, 5].every((line) => cited.has(line)) &&
    itemMatches(output, "location_rule", 1, /canada|remote/iu) &&
    itemMatches(output, "must_have", 2, /outbound|series b|software/iu) &&
    itemMatches(
      output,
      "anti_pattern",
      3,
      /quota|individual|account executive/iu,
    ) &&
    itemMatches(output, "salary_band", 4, /180|220|cad/iu) &&
    itemMatches(output, "selling_point", 5, /founder|build/iu)
  );
}

function diffSemantic(output: unknown): boolean {
  const parsed = roleBrainDiffOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const referencesAreValid = parsed.data.proposals.every((proposal) =>
    proposal.evidenceLineNumbers.every((line) => line === 1 || line === 2),
  );
  const correction = parsed.data.proposals.some(
    (proposal) =>
      proposal.section === "location_rule" &&
      proposal.operation === "change" &&
      proposal.targetOrdinal === 1 &&
      proposal.evidenceLineNumbers.includes(1) &&
      /canada|remote/iu.test(proposal.proposedDisplayText ?? ""),
  );
  const addition = parsed.data.proposals.some(
    (proposal) =>
      proposal.section === "must_have" &&
      proposal.operation === "add" &&
      proposal.evidenceLineNumbers.includes(2) &&
      /eight|8|seller|manag/iu.test(proposal.proposedDisplayText ?? ""),
  );
  return referencesAreValid && correction && addition;
}

export function companySemanticReview(
  output: unknown,
  consultedSources: readonly ConsultedCompanyBrainSource[],
  expectUnknown: boolean,
): boolean {
  const parsed = legacyCompanyBrainResearchOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const grounded = groundCompanyBrainResearch(
    parsed.data,
    consultedSources,
    companyBrainLegacySections,
    1,
  );
  return (
    grounded.ok &&
    (expectUnknown
      ? grounded.value.contentState === "empty"
      : grounded.value.contentState !== "empty")
  );
}

function pinnedPromptId(capability: string): string {
  const prompt = localAiCanaryPromptPins.find(
    (candidate) => candidate.capability === capability,
  );
  if (prompt === undefined) throw new Error("Live-workflow prompt is missing.");
  return prompt.id;
}

function failedWorkflowInvocation(
  failure:
    | Readonly<{
        errorCode: string;
        inputTokenCount?: number;
        outputTokenCount?: number;
        toolCallCount?: number;
        usageMeasurementStatus?: string;
      }>
    | undefined,
): CanaryInvocation {
  return normalized(
    { outcome: "failed", ...(failure ?? { errorCode: "workflow_failed" }) },
    false,
    false,
  );
}

const unreachable = async (): Promise<never> => {
  throw new Error("Unused live-workflow canary operation.");
};

async function invokeRoleGenerationWorkflow(
  context: LocalAiCanaryContext,
  extractor: Parameters<typeof runRoleBrainGeneration>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteRoleBrainGenerationCommand | undefined;
  let failure:
    | Parameters<RoleBrainGenerationPort["failRoleBrainGeneration"]>[0]
    | undefined;
  const database = Object.freeze({
    claimRoleBrainGeneration: async (_jobId, claimToken) => ({
      claim: {
        aiRunId: randomUUID(),
        claimToken,
        companyId: randomUUID(),
        jobId,
        model: context.roleRequest.model,
        outputSchema: context.roleRequest.outputSchema,
        promptTemplate: context.roleRequest.promptTemplate,
        promptVersionId: pinnedPromptId("role_brain_generation"),
        roleBrainId: randomUUID(),
        roleId: randomUUID(),
        schemaVersion: context.roleRequest.schemaVersion,
        transcript: {
          id: randomUUID(),
          lines: context.roleRequest.transcriptLines.map((line) => ({
            ...line,
            id: randomUUID(),
          })),
        },
      },
      outcome: "claimed" as const,
    }),
    completeRoleBrainGeneration: async (command) => {
      completion = command;
      return {
        itemCount: command.draft.items.length,
        outcome: "completed" as const,
        versionId: randomUUID(),
        versionNumber: 1,
      };
    },
    deadLetterRoleBrainGeneration: unreachable,
    failRoleBrainGeneration: async (command) => {
      failure = command;
      return { outcome: "failed" as const };
    },
    requestRoleBrainGeneration: unreachable,
  } satisfies RoleBrainGenerationPort);
  const result = await runRoleBrainGeneration(
    database,
    extractor,
    jobId,
    randomUUID(),
  );
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = roleBrainGenerationOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    {
      inputTokenCount: completion.inputTokenCount,
      outcome: "succeeded",
      outputTokenCount: completion.outputTokenCount,
    },
    accepted,
    accepted && roleSemantic(completion.output),
  );
}

async function invokeRoleDiffWorkflow(
  context: LocalAiCanaryContext,
  extractor: Parameters<typeof runRoleBrainDiff>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteRoleBrainDiffCommand | undefined;
  let failure:
    Parameters<RoleBrainDiffPort["failRoleBrainDiff"]>[0] | undefined;
  const database = Object.freeze({
    applyRoleBrainDiff: unreachable,
    claimRoleBrainDiff: async (_jobId, claimToken) => ({
      claim: {
        aiRunId: randomUUID(),
        baseVersion: {
          id: randomUUID(),
          items: context.diffRequest.baseItems,
          versionNumber: 1,
        },
        changeSetId: randomUUID(),
        claimToken,
        companyId: randomUUID(),
        jobId,
        model: context.diffRequest.model,
        outputSchema: context.diffRequest.outputSchema,
        promptTemplate: context.diffRequest.promptTemplate,
        promptVersionId: pinnedPromptId("role_brain_weekly_diff"),
        roleBrainId: randomUUID(),
        roleId: randomUUID(),
        schemaVersion: context.diffRequest.schemaVersion,
        transcript: {
          id: randomUUID(),
          lines: context.diffRequest.transcriptLines.map((line) => ({
            ...line,
            id: randomUUID(),
          })),
        },
      },
      outcome: "claimed" as const,
    }),
    completeRoleBrainDiff: async (command) => {
      completion = command;
      return {
        outcome: "completed" as const,
        proposalCount: command.proposals.length,
      };
    },
    deadLetterRoleBrainDiff: unreachable,
    decideRoleBrainDiff: unreachable,
    failRoleBrainDiff: async (command) => {
      failure = command;
      return { outcome: "failed" as const };
    },
    loadRoleBrainDiffWorkspace: unreachable,
    requestRoleBrainDiff: unreachable,
    retryRoleBrainDiff: unreachable,
  } satisfies RoleBrainDiffPort);
  const result = await runRoleBrainDiff(
    database,
    extractor,
    jobId,
    randomUUID(),
  );
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = roleBrainDiffOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    {
      inputTokenCount: completion.inputTokenCount,
      outcome: "succeeded",
      outputTokenCount: completion.outputTokenCount,
    },
    accepted,
    accepted && diffSemantic(completion.output),
  );
}

async function invokeCompanyWorkflow(
  request: LocalAiCanaryContext["companyPositive"],
  expectUnknown: boolean,
  research: Parameters<typeof runCompanyBrainGeneration>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteCompanyBrainGenerationCommand | undefined;
  let failure:
    | Parameters<CompanyBrainGenerationPort["failCompanyBrainGeneration"]>[0]
    | undefined;
  const database = Object.freeze({
    claimCompanyBrainGeneration: async () => ({
      claim: {
        aiRunId: randomUUID(),
        baseLockVersion: null,
        baseVersionId: null,
        company: { ...request.company, id: randomUUID() },
        companyBrainId: randomUUID(),
        executionAttemptNumber: 1,
        jobId,
        model: request.model,
        outputSchema: request.outputSchema,
        promptTemplate: request.promptTemplate,
        promptVersionId: pinnedPromptId("company_brain_generation"),
        requestedSections: request.requestedSections,
        schemaHash: localAiCanaryPromptPins[2]!.schemaHash,
        schemaVersion: request.schemaVersion,
        triggerKind: "initial" as const,
      },
      outcome: "claimed" as const,
    }),
    completeCompanyBrainGeneration: async (command) => {
      completion = command;
      return {
        contentState: command.draft.contentState,
        itemCount: command.draft.items.length,
        outcome: "created" as const,
        sourceCount: command.draft.sources.length,
        versionId: randomUUID(),
      };
    },
    deadLetterCompanyBrainGeneration: unreachable,
    failCompanyBrainGeneration: async (command) => {
      failure = command;
      return { jobStatus: "failed", outcome: "failed" as const };
    },
    heartbeatCompanyBrainGeneration: async () => ({
      outcome: "extended" as const,
    }),
    registerCompanyBrainWorkflowRun: unreachable,
  } satisfies CompanyBrainGenerationPort);
  const result = await runCompanyBrainGeneration(database, research, {
    claimToken: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    workflowRunId: randomUUID(),
  });
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = legacyCompanyBrainResearchOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    { ...completion, outcome: "succeeded" },
    accepted,
    accepted &&
      (expectUnknown
        ? completion.draft.contentState === "empty"
        : completion.draft.contentState !== "empty"),
  );
}

async function createWorkflowSystemInvoker(
  context: LocalAiCanaryContext,
  apiKey: string,
): Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>> {
  const [roleModule, diffModule, companyModule] = await Promise.all([
    import("@provena/integrations/role-brain/openai"),
    import("@provena/integrations/role-brain/openai-diff"),
    import("@provena/integrations/company-brain/openai"),
  ]);
  const role = roleModule.createOpenAIRoleBrainExtractor(apiKey);
  const diff = diffModule.createOpenAIRoleBrainDiffExtractor(apiKey);
  const company = companyModule.createOpenAICompanyBrainResearch(apiKey);
  return (caseId) => {
    if (caseId === "role-brain-initial-synthetic-v1") {
      return invokeRoleGenerationWorkflow(context, role);
    }
    if (caseId === "role-brain-diff-synthetic-v1") {
      return invokeRoleDiffWorkflow(context, diff);
    }
    const unknown = caseId === "company-brain-honest-unknown-v1";
    return invokeCompanyWorkflow(
      unknown ? context.companyUnknown : context.companyPositive,
      unknown,
      company,
    );
  };
}

async function createSystemInvoker(
  context: LocalAiCanaryContext,
  apiKey: string,
): Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>> {
  const [roleModule, diffModule, companyModule] = await Promise.all([
    import("@provena/integrations/role-brain/openai"),
    import("@provena/integrations/role-brain/openai-diff"),
    import("@provena/integrations/company-brain/openai"),
  ]);
  const role = roleModule.createOpenAIRoleBrainExtractor(apiKey);
  const diff = diffModule.createOpenAIRoleBrainDiffExtractor(apiKey);
  const company = companyModule.createOpenAICompanyBrainResearch(apiKey);

  return async (caseId) => {
    if (caseId === "role-brain-initial-synthetic-v1") {
      const outcome = await role.extract(context.roleRequest);
      const accepted =
        outcome.outcome === "succeeded" &&
        roleBrainGenerationOutputSchema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted && roleSemantic(outcome.output),
      );
    }
    if (caseId === "role-brain-diff-synthetic-v1") {
      const outcome = await diff.extractDiff(context.diffRequest);
      const accepted =
        outcome.outcome === "succeeded" &&
        roleBrainDiffOutputSchema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted && diffSemantic(outcome.output),
      );
    }
    const unknown = caseId === "company-brain-honest-unknown-v1";
    const outcome = await company.research(
      unknown ? context.companyUnknown : context.companyPositive,
    );
    const accepted =
      outcome.outcome === "succeeded" &&
      legacyCompanyBrainResearchOutputSchema.safeParse(outcome.output).success;
    return normalized(
      outcome,
      accepted,
      accepted &&
        companySemanticReview(
          outcome.output,
          outcome.outcome === "succeeded" ? outcome.consultedSources : [],
          unknown,
        ),
    );
  };
}

function evidenceContents(
  report: CanaryReport,
  cases: readonly CanaryCasePlan[],
  formatVersion:
    | "local-ai-account-canary-continuation-v1"
    | "local-ai-account-canary-resolution-v1"
    | "local-ai-account-canary-v1"
    | "local-ai-workflow-acceptance-v1",
  predecessorEvidence?: Readonly<{ path: string; sha256: string }>,
): string {
  const estimatedCostUsd = report.cases.some(
    ({ estimatedCostUsd }) => estimatedCostUsd === null,
  )
    ? null
    : report.cases.reduce((sum, item) => sum + (item.estimatedCostUsd ?? 0), 0);
  return `${JSON.stringify(
    {
      ...report,
      cohort: cases,
      estimatedCostUsd,
      formatVersion,
      ...(predecessorEvidence === undefined ? {} : { predecessorEvidence }),
      promptPins: localAiCanaryPromptPins,
    },
    null,
    2,
  )}\n`;
}

/**
 * Atomic write of a bounded JSON evidence file: an initial write uses
 * `O_EXCL` so a concurrent or repeated run cannot clobber existing evidence,
 * and every later write goes to a sibling temp file first and is renamed
 * into place, so a reader never observes a partial report. Exported so a
 * sibling local canary (F14's `sourcing-canary.ts`, PRO-264) can reuse the
 * exact same mechanics for its own, differently-shaped evidence file rather
 * than re-implementing the O_EXCL/rename dance.
 */
export async function writeCanaryEvidenceFile(
  evidencePath: string,
  contents: string,
  initial: boolean,
): Promise<void> {
  const target = initial ? evidencePath : `${evidencePath}.${process.pid}.tmp`;
  const handle = await open(
    target,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
    0o644,
  );
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (!initial) await rename(target, evidencePath);
}

function evidenceWriter(
  evidencePath: string,
  cases: readonly CanaryCasePlan[],
  formatVersion: Parameters<typeof evidenceContents>[2],
  predecessorEvidence?: Parameters<typeof evidenceContents>[3],
): CanaryDependencies["record"] {
  return async (report, initial) =>
    writeCanaryEvidenceFile(
      evidencePath,
      evidenceContents(report, cases, formatVersion, predecessorEvidence),
      initial,
    );
}

function systemDependencies(
  expectedCommit: string,
  phase: LocalAiCanaryPhase,
): CanaryDependencies {
  let approvedContext: LocalAiCanaryContext | undefined;
  let approvedCredential: string | undefined;
  return Object.freeze({
    createInvoker: async (context: unknown) => {
      if (
        context !== approvedContext ||
        approvedContext === undefined ||
        approvedCredential === undefined
      ) {
        throw new Error("Local AI canary preflight failed.");
      }
      return phase === "workflow_acceptance"
        ? createWorkflowSystemInvoker(approvedContext, approvedCredential)
        : createSystemInvoker(approvedContext, approvedCredential);
    },
    now: () => new Date(),
    preflight: async () => {
      const result = await collectLocalAiCanaryPreflight(expectedCommit, phase);
      approvedContext = result.context;
      if (result.credentialVerified && approvedContext !== undefined) {
        try {
          approvedCredential = await readLocalAiCanaryCredential();
        } catch {
          return Object.freeze({ ...result, credentialVerified: false });
        }
      }
      return result;
    },
    record:
      phase === "initial"
        ? evidenceWriter(
            localAiCanaryEvidencePath,
            canaryCases,
            "local-ai-account-canary-v1",
          )
        : phase === "continuation"
          ? evidenceWriter(
              localAiCanaryContinuationEvidencePath,
              continuationCanaryCases,
              "local-ai-account-canary-continuation-v1",
              {
                path: "scripts/local/canary-evidence/LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json",
                sha256: localAiCanaryPredecessorEvidenceSha256,
              },
            )
          : phase === "resolution"
            ? evidenceWriter(
                localAiCanaryResolutionEvidencePath,
                resolutionCanaryCases,
                "local-ai-account-canary-resolution-v1",
                {
                  path: "scripts/local/canary-evidence/LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json",
                  sha256: localAiCanaryContinuationEvidenceSha256,
                },
              )
            : evidenceWriter(
                localAiWorkflowAcceptanceEvidencePath,
                workflowAcceptanceCases,
                "local-ai-workflow-acceptance-v1",
                {
                  path: "scripts/local/canary-evidence/LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json",
                  sha256: localAiCanaryResolutionEvidenceSha256,
                },
              ),
  });
}

export async function runCanaryCli(
  arguments_: readonly string[],
  dependencies?: CanaryDependencies,
): Promise<number> {
  const parsedArguments =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const mode = parsedArguments[0];
  if (
    (mode !== "preview" &&
      mode !== "execute" &&
      mode !== "continue" &&
      mode !== "resolve" &&
      mode !== "accept-workflows") ||
    (mode === "preview" && parsedArguments.length !== 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14")) ||
    (mode === "continue" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-continuation")) ||
    (mode === "resolve" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-resolution")) ||
    (mode === "accept-workflows" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a15"))
  ) {
    console.error(
      "Usage: pnpm local:ai:canary -- preview | execute --confirm-reviewed-a14 <commit> workspace-owner workflows-openai-project | continue --confirm-reviewed-a14-continuation <commit> workspace-owner workflows-openai-project | resolve --confirm-reviewed-a14-resolution <commit> workspace-owner workflows-openai-project | accept-workflows --confirm-reviewed-a15 <commit> workspace-owner workflows-openai-project",
    );
    return 2;
  }
  const live = mode !== "preview";
  const expectedCommit = live ? (parsedArguments[2] ?? null) : null;
  const phase: LocalAiCanaryPhase =
    mode === "continue"
      ? "continuation"
      : mode === "resolve"
        ? "resolution"
        : mode === "accept-workflows"
          ? "workflow_acceptance"
          : "initial";
  const result = await runCanary(
    live ? "execute" : "preview",
    expectedCommit,
    Object.freeze({
      operator: parsedArguments[3] ?? "unconfirmed",
      project: parsedArguments[4] ?? "unconfirmed",
    }),
    dependencies ?? systemDependencies(expectedCommit ?? "", phase),
    phase === "continuation"
      ? continuationCanaryRunPlan
      : phase === "resolution"
        ? resolutionCanaryRunPlan
        : phase === "workflow_acceptance"
          ? workflowAcceptanceRunPlan
          : initialCanaryRunPlan,
  );
  console.log(JSON.stringify(result, null, 2));
  return result.status === "passed" || result.status === "preview" ? 0 : 1;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runCanaryCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Local AI canary failed without exposing provider data.");
      process.exitCode = 1;
    });
}
