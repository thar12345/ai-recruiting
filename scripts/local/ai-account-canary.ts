import { constants } from "node:fs";
import { open, rename } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import type {
  ExactStrategyAgentInput,
  ExactStrategyGenerationInput,
} from "@provena/application";
import {
  companyBrainResearchOutputSchema,
  roleBrainDiffOutputSchema,
  roleBrainGenerationOutputSchema,
  strategyAgentOutcomeV1Schema,
  strategyGenerationOutputV1Schema,
} from "@provena/contracts";

import {
  canaryCases,
  continuationCanaryCases,
  continuationCanaryRunPlan,
  initialCanaryRunPlan,
  runCanary,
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
  localAiCanaryEvidencePath,
  localAiCanaryPredecessorEvidenceSha256,
  localAiCanaryPromptPins,
  readLocalAiCanaryCredential,
  type LocalAiCanaryContext,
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
): CanaryInvocation {
  return Object.freeze({
    errorCategory:
      outcome.outcome === "failed"
        ? safeErrorCategory(outcome.errorCode ?? "provider_failure")
        : null,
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

function companySemantic(
  output: unknown,
  consultedUrls: ReadonlySet<string>,
  expectUnknown: boolean,
): boolean {
  const parsed = companyBrainResearchOutputSchema.safeParse(output);
  return (
    parsed.success &&
    (expectUnknown
      ? Object.values(parsed.data).every(
          (section) => section.coverage === "unknown",
        )
      : Object.values(parsed.data).some(
          (section) => section.coverage === "supported",
        )) &&
    Object.values(parsed.data).every((section) =>
      section.items.every((item) =>
        item.source_urls.every((url) => consultedUrls.has(url)),
      ),
    )
  );
}

function generationSemantic(
  output: unknown,
  input: ExactStrategyGenerationInput,
): boolean {
  const parsed = strategyGenerationOutputV1Schema.safeParse(output);
  if (!parsed.success) return false;
  const sources = new Map(
    [...input.roleBrain.items, ...input.companyBrain.items].map((item) => [
      item.sourceKey,
      item.contentChecksum,
    ]),
  );
  return parsed.data.grounding.entries.every((entry) =>
    entry.sources.every(
      (source) => sources.get(source.sourceKey) === source.contentChecksum,
    ),
  );
}

function agentSemantic(
  output: unknown,
  input: ExactStrategyAgentInput,
): boolean {
  const parsed = strategyAgentOutcomeV1Schema.safeParse(output);
  if (!parsed.success || parsed.data.kind !== "proposed_change") return false;
  const proposal = parsed.data.proposal;
  const earlyStage = proposal.criteria?.items.find(
    (item) => item.id === "early_stage",
  );
  const allSources = [...parsed.data.sources, ...proposal.sources];
  const sourceAllowed = allSources.every((source) => {
    if (source.sourceKind === "role_brain_item") {
      return input.roleBrain.items.some(
        (item) => item.sourceKey === source.sourceKey,
      );
    }
    if (source.sourceKind === "company_brain_item") {
      return input.companyBrain.items.some(
        (item) => item.sourceKey === source.sourceKey,
      );
    }
    if (source.sourceKind === "member_message") {
      return input.conversation.messages.some(
        (message) => message.sequenceNumber === source.sequenceNumber,
      );
    }
    return (
      source.versionNumber === input.strategy.versionNumber &&
      input.strategy.grounding.entries.some(
        (entry) =>
          entry.block === source.block && entry.itemKey === source.itemKey,
      )
    );
  });
  return (
    proposal.changedBlocks.includes("criteria") &&
    earlyStage?.magnitude === 3 &&
    earlyStage.weightLabel === "high" &&
    sourceAllowed &&
    allSources.some(
      (source) =>
        source.sourceKind === "member_message" && source.sequenceNumber === 1,
    ) &&
    allSources.some(
      (source) =>
        source.sourceKind === "strategy_item" &&
        source.block === "criteria" &&
        source.itemKey === "early_stage" &&
        source.versionNumber === input.strategy.versionNumber,
    )
  );
}

async function createSystemInvoker(
  context: LocalAiCanaryContext,
  apiKey: string,
): Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>> {
  const [roleModule, diffModule, companyModule, generationModule, agentModule] =
    await Promise.all([
      import("@provena/integrations/role-brain/openai"),
      import("@provena/integrations/role-brain/openai-diff"),
      import("@provena/integrations/company-brain/openai"),
      import("@provena/integrations/strategy/openai"),
      import("@provena/integrations/strategy/openai-agent"),
    ]);
  const role = roleModule.createOpenAIRoleBrainExtractor(apiKey);
  const diff = diffModule.createOpenAIRoleBrainDiffExtractor(apiKey);
  const company = companyModule.createOpenAICompanyBrainResearch(apiKey);
  const generation = generationModule.createOpenAIStrategyGenerator(apiKey);
  const agent = agentModule.createOpenAIStrategyAgent(apiKey);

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
    if (caseId.startsWith("company-brain-")) {
      const unknown = caseId === "company-brain-honest-unknown-v1";
      const outcome = await company.research(
        unknown ? context.companyUnknown : context.companyPositive,
      );
      const accepted =
        outcome.outcome === "succeeded" &&
        companyBrainResearchOutputSchema.safeParse(outcome.output).success;
      const urls = new Set(
        outcome.outcome === "succeeded"
          ? outcome.consultedSources.map((source) => source.url)
          : [],
      );
      return normalized(
        outcome,
        accepted,
        accepted && companySemantic(outcome.output, urls, unknown),
      );
    }
    if (caseId === "strategy-generation-synthetic-v1") {
      const outcome = await generation.generate(context.generationInput);
      const accepted =
        outcome.outcome === "succeeded" &&
        strategyGenerationOutputV1Schema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted && generationSemantic(outcome.output, context.generationInput),
      );
    }
    const outcome = await agent.respond(context.agentInput);
    const accepted =
      outcome.outcome === "succeeded" &&
      strategyAgentOutcomeV1Schema.safeParse(outcome.output).success;
    return normalized(
      outcome,
      accepted,
      accepted && agentSemantic(outcome.output, context.agentInput),
    );
  };
}

function evidenceContents(
  report: CanaryReport,
  cases: readonly CanaryCasePlan[],
  continuation: boolean,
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
      formatVersion: continuation
        ? "local-ai-account-canary-continuation-v1"
        : "local-ai-account-canary-v1",
      ...(continuation
        ? {
            predecessorEvidence: {
              path: "docs/LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json",
              sha256: localAiCanaryPredecessorEvidenceSha256,
            },
          }
        : {}),
      promptPins: localAiCanaryPromptPins,
    },
    null,
    2,
  )}\n`;
}

function evidenceWriter(
  evidencePath: string,
  cases: readonly CanaryCasePlan[],
  continuation: boolean,
): CanaryDependencies["record"] {
  return async (report, initial) => {
    const target = initial
      ? evidencePath
      : `${evidencePath}.${process.pid}.tmp`;
    const handle = await open(
      target,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o644,
    );
    try {
      await handle.writeFile(evidenceContents(report, cases, continuation));
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!initial) await rename(target, evidencePath);
  };
}

function systemDependencies(
  expectedCommit: string,
  phase: "continuation" | "initial",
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
      return createSystemInvoker(approvedContext, approvedCredential);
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
      phase === "continuation"
        ? evidenceWriter(
            localAiCanaryContinuationEvidencePath,
            continuationCanaryCases,
            true,
          )
        : evidenceWriter(localAiCanaryEvidencePath, canaryCases, false),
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
    (mode !== "preview" && mode !== "execute" && mode !== "continue") ||
    (mode === "preview" && parsedArguments.length !== 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14")) ||
    (mode === "continue" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-continuation"))
  ) {
    console.error(
      "Usage: pnpm local:ai:canary -- preview | execute --confirm-reviewed-a14 <commit> workspace-owner workflows-openai-project | continue --confirm-reviewed-a14-continuation <commit> workspace-owner workflows-openai-project",
    );
    return 2;
  }
  const live = mode === "execute" || mode === "continue";
  const expectedCommit = live ? (parsedArguments[2] ?? null) : null;
  const continuation = mode === "continue";
  const result = await runCanary(
    live ? "execute" : "preview",
    expectedCommit,
    Object.freeze({
      operator: parsedArguments[3] ?? "unconfirmed",
      project: parsedArguments[4] ?? "unconfirmed",
    }),
    dependencies ??
      systemDependencies(
        expectedCommit ?? "",
        continuation ? "continuation" : "initial",
      ),
    continuation ? continuationCanaryRunPlan : initialCanaryRunPlan,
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
