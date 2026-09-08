import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { access, lstat, open, type FileHandle } from "node:fs/promises";
import path from "node:path";

import type {
  CompanyBrainResearchPort,
  ExactStrategyAgentInput,
  ExactStrategyGenerationInput,
  RoleBrainDiffExtractorPort,
  RoleBrainExtractorPort,
} from "@provena/application";
import { strategyCrustdataMappingContractId } from "@provena/contracts";
import { createSyntheticStrategyAgentInput } from "@provena/testkit";
import { Client, type QueryResultRow } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import {
  systemLocalSupabaseTopologyDependencies,
  verifyLocalSupabaseTopology,
} from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  localAiConfigurationPath,
  normalizeOpenAiCredential,
} from "./ai-config.js";
import {
  agentResolutionCanaryCapUsd,
  agentResolutionCanaryCases,
  canaryCapUsd,
  canaryCases,
  continuationCanaryCapUsd,
  partitionResolutionCanaryCapUsd,
  partitionResolutionCanaryCases,
  promptResolutionCanaryCapUsd,
  promptResolutionCanaryCases,
  resolutionCanaryCases,
  resolutionCanaryCapUsd,
  strategyResolutionCanaryCases,
  strategyResolutionCanaryCapUsd,
  workflowAcceptanceCapUsd,
  type CanaryCaseId,
  type CanaryPreflight,
} from "./ai-account-canary-core.js";

type PromptRow = Readonly<{
  capability: string;
  id: string;
  model: "gpt-5.6-luna" | "gpt-5.6-terra";
  outputSchema: unknown;
  promptTemplate: string;
  schemaHash: string;
  schemaJsonHash: string;
  templateHash: string;
  version: number;
}>;
type RoleRequest = Parameters<RoleBrainExtractorPort["extract"]>[0];
type DiffRequest = Parameters<RoleBrainDiffExtractorPort["extractDiff"]>[0];
type CompanyRequest = Parameters<CompanyBrainResearchPort["research"]>[0];
export type LocalAiCanaryContext = Readonly<{
  agentInput: ExactStrategyAgentInput;
  companyPositive: CompanyRequest;
  companyUnknown: CompanyRequest;
  diffRequest: DiffRequest;
  generationInput: ExactStrategyGenerationInput;
  roleRequest: RoleRequest;
}>;

export const localAiCanaryEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json",
);
export const localAiCanaryContinuationEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json",
);
export const localAiCanaryResolutionEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json",
);
export const localAiCanaryStrategyResolutionEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_STRATEGY_RESOLUTION_EVIDENCE.json",
);
export const localAiCanaryPromptResolutionEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_PROMPT_RESOLUTION_EVIDENCE.json",
);
export const localAiCanaryPartitionResolutionEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_PARTITION_RESOLUTION_EVIDENCE.json",
);
export const localAiCanaryAgentResolutionEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_ACCOUNT_CANARY_AGENT_RESOLUTION_EVIDENCE.json",
);
export const localAiWorkflowAcceptanceEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_AI_WORKFLOW_ACCEPTANCE_EVIDENCE.json",
);
export const localAiCanaryPredecessorEvidenceSha256 =
  "0de333614c6b6113486ab63984de8a1fd13fda7b93fde77ca91d952633ce331d";
export const localAiCanaryContinuationEvidenceSha256 =
  "5d931c2204790b064029c49772f94e3380a6a564925bb57d39cacc638186f8ce";
export const localAiCanaryResolutionEvidenceSha256 =
  "c4255575f29c457e7fc1cd2d53c56346ad205eabb4e26c10573893a28fb1d9a8";
export const localAiCanaryStrategyResolutionEvidenceSha256 =
  "2af9952a574e185e7dff8d32b1a1da4477bac6a5f6e4cfd493b579ca076b223a";
export const localAiCanaryPromptResolutionEvidenceSha256 =
  "d8bb6081f4130ac67e604e1804feb710111b0106938de316a0f5fe84c61e0b91";
export const localAiCanaryPartitionResolutionEvidenceSha256 =
  "91a38ddac26b71c895afeae0938def244fa001b5b89931dd860e4bec8001daea";
export const localAiCanaryAgentResolutionEvidenceSha256 =
  "575f5f688e281fb492ea9c0c5771695f4e0316bc0413973bef79ece5faa8ae98";
export type LocalAiCanaryPhase =
  | "agent_resolution"
  | "continuation"
  | "initial"
  | "partition_resolution"
  | "prompt_resolution"
  | "resolution"
  | "strategy_resolution"
  | "workflow_acceptance";
const promptIds = [
  "a2000000-0000-4000-8000-000000000001",
  "a2000000-0000-4000-8000-000000000002",
  "a3000000-0000-4000-8000-000000000001",
  "a4000000-0000-4000-8000-000000000008",
  "a4000000-0000-4000-8000-000000000007",
] as const;
// prettier-ignore
const promptExpectations = Object.freeze([
  ["role_brain_generation", promptIds[0], "gpt-5.6-luna", "153196663c4799b3fc9543e49ef11cacbd42b11beaa5f1969517caa13593d865", "1ea9c939e35483279bcfe5b9416c367b7b1bdcbc318d36d36eedcdc1956bdbcd", "b08b3070693d53f47c048eb4288228dacf846f3f57d0dbe195ceaa1a82361270", 1],
  ["role_brain_weekly_diff", promptIds[1], "gpt-5.6-luna", "ae43df6c438a030e05a0e493e75c6b14d469940b940e1b4a66f97f6409dfda82", "ae43df6c438a030e05a0e493e75c6b14d469940b940e1b4a66f97f6409dfda82", "185557d94aeced4a2893162ec2163668b150cb2c1e1324a934c75de17eea37ef", 1],
  ["company_brain_generation", promptIds[2], "gpt-5.6-luna", "bd7be4d5304fa6ffd5265231b17adeb9c6bfc57b0636e20af947cf0f1897b87f", "bd7be4d5304fa6ffd5265231b17adeb9c6bfc57b0636e20af947cf0f1897b87f", "61a553c1306b5316445e61bb83662d808133cdfdd761349dc3318b1d9ac19351", 1],
  ["strategy_generation", promptIds[3], "gpt-5.6-terra", "a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf", "a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf", "4774f995d994da30d861ea93cc3062f7063d799ab4880c4fdfa9475b776c9147", 4],
  ["strategy_agent_response", promptIds[4], "gpt-5.6-terra", "a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395", "a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395", "4aae4adafd570c893069a8c8eeaacda05b946136b585f582834bd43b6a3e46ee", 2],
] as const);
export const localAiCanaryPromptPins = Object.freeze(
  promptExpectations.map(
    ([
      capability,
      id,
      model,
      schemaHash,
      schemaJsonHash,
      templateHash,
      version,
    ]) =>
      Object.freeze({
        capability,
        id,
        model,
        schemaHash,
        schemaJsonHash,
        templateHash,
        version,
      }),
  ),
);
// prettier-ignore
const roleLines = Object.freeze([
  { lineNumber: 1, speakerLabel: "CPL", text: "The Head of Sales can be based anywhere in Canada." },
  { lineNumber: 2, speakerLabel: "Founder", text: "They must have built outbound sales at a Series B software company." },
  { lineNumber: 3, speakerLabel: "Founder", text: "Current quota-carrying individual contributors are an anti-pattern." },
  { lineNumber: 4, speakerLabel: "Founder", text: "The salary range is CAD 180,000 to 220,000." },
  { lineNumber: 5, speakerLabel: "Founder", text: "The selling point is building the team directly with the founders." },
]);
// prettier-ignore
const diffLines = Object.freeze([
  { lineNumber: 1, speakerLabel: "Founder", text: "Canada-wide remote is confirmed; do not require Toronto." },
  { lineNumber: 2, speakerLabel: "Founder", text: "Add experience managing at least eight sellers." },
]);
// prettier-ignore
const baseItems = Object.freeze([
  { displayText: "Must be based in Toronto.", ordinal: 0, section: "location_rule" as const, stableKey: "role_brain.location_rule.1" },
  { displayText: "Built an outbound sales motion.", ordinal: 0, section: "must_have" as const, stableKey: "role_brain.must_have.1" },
]);
const requestedSections = Object.freeze([
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const);

function isPromptRow(row: QueryResultRow): row is QueryResultRow & PromptRow {
  return (
    typeof row.id === "string" &&
    typeof row.capability === "string" &&
    (row.model === "gpt-5.6-luna" || row.model === "gpt-5.6-terra") &&
    typeof row.promptTemplate === "string" &&
    typeof row.schemaHash === "string" &&
    typeof row.schemaJsonHash === "string" &&
    typeof row.templateHash === "string" &&
    typeof row.version === "number" &&
    Number.isSafeInteger(row.version) &&
    row.version > 0
  );
}

function promptsMatch(rows: readonly PromptRow[]): boolean {
  return promptExpectations.every(
    ([
      capability,
      id,
      model,
      schemaHash,
      schemaJsonHash,
      templateHash,
      version,
    ]) =>
      rows.some(
        (row) =>
          row.capability === capability &&
          row.id === id &&
          row.model === model &&
          row.schemaHash === schemaHash &&
          row.schemaJsonHash === schemaJsonHash &&
          row.templateHash === templateHash &&
          row.version === version,
      ),
  );
}

function promptInput(row: PromptRow) {
  return Object.freeze({
    id: row.id,
    model: row.model,
    outputSchema: row.outputSchema,
    schemaHash: row.schemaHash,
    schemaVersion: 1 as const,
    template: row.promptTemplate,
  });
}

async function buildContext(
  rows: readonly PromptRow[],
): Promise<LocalAiCanaryContext> {
  const prompt = (capability: string) => {
    const row = rows.find((candidate) => candidate.capability === capability);
    if (row === undefined) throw new Error("Local AI canary preflight failed.");
    return row;
  };
  const role = prompt("role_brain_generation");
  const diff = prompt("role_brain_weekly_diff");
  const company = prompt("company_brain_generation");
  const strategy = prompt("strategy_generation");
  const agent = prompt("strategy_agent_response");
  const base = await createSyntheticStrategyAgentInput();
  if (base.strategy.mappingContractId !== strategyCrustdataMappingContractId) {
    throw new Error("Local AI canary preflight failed.");
  }
  const companyRequest = (
    companyIdentity: CompanyRequest["company"],
  ): CompanyRequest =>
    Object.freeze({
      company: companyIdentity,
      model: company.model,
      outputSchema: company.outputSchema,
      promptTemplate: company.promptTemplate,
      requestedSections,
      schemaVersion: 1,
    });
  return Object.freeze({
    agentInput: Object.freeze({ ...base, prompt: promptInput(agent) }),
    companyPositive: companyRequest({ domain: "openai.com", name: "OpenAI" }),
    companyUnknown: companyRequest({
      domain: null,
      name: "A14 Synthetic Unlisted Research Company 9XQ7",
    }),
    diffRequest: Object.freeze({
      baseItems,
      model: diff.model,
      outputSchema: diff.outputSchema,
      promptTemplate: diff.promptTemplate,
      schemaVersion: 1,
      transcriptLines: diffLines,
    }),
    generationInput: Object.freeze({
      asOfDate: base.asOfDate,
      company: base.company,
      companyBrain: base.companyBrain,
      prompt: promptInput(strategy),
      role: base.role,
      roleBrain: base.roleBrain,
      schemaVersion: 1,
      strategy: {
        id: base.strategy.id,
        mappingContractId: base.strategy.mappingContractId,
      },
    }),
    roleRequest: Object.freeze({
      model: role.model,
      outputSchema: role.outputSchema,
      promptTemplate: role.promptTemplate,
      schemaVersion: 1,
      transcriptLines: roleLines,
    }),
  });
}

function contextSizeMatches(context: LocalAiCanaryContext): boolean {
  const input = (id: CanaryCaseId): unknown => {
    if (id === "role-brain-initial-synthetic-v1") return context.roleRequest;
    if (id === "role-brain-diff-synthetic-v1") return context.diffRequest;
    if (id.startsWith("strategy-generation-")) return context.generationInput;
    if (id.startsWith("strategy-agent-")) return context.agentInput;
    return id === "company-brain-honest-unknown-v1"
      ? context.companyUnknown
      : id.startsWith("company-brain-")
        ? context.companyPositive
        : undefined;
  };
  return [
    ...canaryCases,
    ...resolutionCanaryCases,
    ...strategyResolutionCanaryCases,
    ...promptResolutionCanaryCases,
    ...partitionResolutionCanaryCases,
    ...agentResolutionCanaryCases,
  ].every(
    (item) =>
      Buffer.byteLength(JSON.stringify(input(item.id)), "utf8") <=
      item.requestByteLimit,
  );
}

function privateConfiguration(stats: Stats) {
  return (
    stats.isFile() &&
    !stats.isSymbolicLink() &&
    stats.nlink === 1 &&
    (stats.mode & 0o7777) === 0o600 &&
    stats.size <= 64 * 1_024 &&
    (process.getuid === undefined || stats.uid === process.getuid())
  );
}

export async function readLocalAiCanaryCredential(): Promise<string> {
  let handle: FileHandle | undefined;
  try {
    const initial = await lstat(localAiConfigurationPath);
    if (!privateConfiguration(initial)) throw new Error("unsafe_configuration");
    handle = await open(
      localAiConfigurationPath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const opened = await handle.stat();
    if (
      !privateConfiguration(opened) ||
      initial.dev !== opened.dev ||
      initial.ino !== opened.ino
    ) {
      throw new Error("changed_configuration");
    }
    const contents = await handle.readFile("utf8");
    const matches = [
      ...contents.matchAll(
        /^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*(sk-[A-Za-z0-9_-]{17,509})\s*(?:#.*)?$/gmu,
      ),
    ];
    return normalizeOpenAiCredential(
      matches.length === 1 ? matches[0]?.[1] : null,
    );
  } catch {
    throw new Error("Local AI canary credential unavailable.");
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function probe(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(750) })).ok;
  } catch {
    return false;
  }
}

async function priorEvidence(evidencePath: string): Promise<boolean> {
  try {
    await access(evidencePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function evidenceMatches(
  evidencePath: string,
  expectedSha256: string,
): Promise<boolean> {
  let handle: FileHandle | undefined;
  try {
    const initial = await lstat(evidencePath);
    if (
      !initial.isFile() ||
      initial.isSymbolicLink() ||
      initial.nlink !== 1 ||
      initial.size > 64 * 1_024
    ) {
      return false;
    }
    handle = await open(
      evidencePath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.isSymbolicLink() ||
      opened.nlink !== 1 ||
      initial.dev !== opened.dev ||
      initial.ino !== opened.ino
    ) {
      return false;
    }
    const contents = await handle.readFile();
    return (
      createHash("sha256").update(contents).digest("hex") === expectedSha256
    );
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function trackedCodeMatches(commit: string): boolean {
  try {
    execFileSync(
      "git",
      ["diff", "--quiet", commit, "--", ".", ":(exclude)supabase/config.toml"],
      { cwd: localSupabaseIdentity.workdir, stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

export type LocalAiCanaryPreflight = CanaryPreflight &
  Readonly<{ context?: LocalAiCanaryContext }>;

export async function collectLocalAiCanaryPreflight(
  expectedCommit: string,
  phase: LocalAiCanaryPhase = "initial",
): Promise<LocalAiCanaryPreflight> {
  const remainingBudgetUsd = {
    agent_resolution: agentResolutionCanaryCapUsd,
    continuation: continuationCanaryCapUsd,
    initial: canaryCapUsd,
    partition_resolution: partitionResolutionCanaryCapUsd,
    prompt_resolution: promptResolutionCanaryCapUsd,
    resolution: resolutionCanaryCapUsd,
    strategy_resolution: strategyResolutionCanaryCapUsd,
    workflow_acceptance: workflowAcceptanceCapUsd,
  }[phase];
  const failed = (): LocalAiCanaryPreflight => ({
    backlogCount: -1,
    commit: "unknown",
    commitMatches: false,
    credentialVerified: false,
    predecessorVerified: phase === "initial",
    priorExecution: false,
    promptsVerified: false,
    remainingBudgetUsd,
    targetVerified: false,
  });
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) return failed();
  let client: Client | undefined;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
      systemLocalSupabaseTopologyDependencies,
    );
    const consumersStopped =
      !(await probe("http://127.0.0.1:3001/api/health")) &&
      !(await probe("http://127.0.0.1:8288"));
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: localSupabaseIdentity.workdir,
      encoding: "utf8",
    }).trim();
    client = new Client({
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 1_000,
      query_timeout: 2_000,
    });
    await client.connect();
    const promptResult = await client.query(
      "select id::text, capability, model_default as model, prompt_template as \"promptTemplate\", output_schema_json as \"outputSchema\", schema_hash as \"schemaHash\", pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex') as \"schemaJsonHash\", pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex') as \"templateHash\", version_number as version from app.ai_prompt_versions where id = any($1::uuid[]) and retired_at is null",
      [promptIds],
    );
    const backlogResult = await client.query(
      "select (select count(*)::int from app.job_runs where job_type = any($1::text[]) and status in ('pending','processing')) + (select count(*)::int from app.outbox_events where event_type = any($2::text[]) and status in ('pending','processing')) as count",
      [
        [
          "generate-role-brain-v1",
          "generate-role-brain-diff-v1",
          "generate-company-brain-v1",
          "generate-strategy-v1",
          "respond-to-strategy-message-v1",
        ],
        [
          "provena/role-brain.generate.requested.v1",
          "provena/role-brain.diff.requested.v1",
          "provena/company-brain.generate.requested.v1",
          "provena/strategy.generate.requested.v1",
          "provena/strategy-agent.respond.requested.v1",
        ],
      ],
    );
    const count = backlogResult.rows[0]?.count;
    const backlogCount =
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0
        ? count
        : -1;
    const prompts = promptResult.rows.filter(isPromptRow);
    const context = await buildContext(prompts);
    const promptsVerified =
      prompts.length === promptExpectations.length &&
      promptsMatch(prompts) &&
      contextSizeMatches(context);
    const targetVerified =
      "state" in topology &&
      topology.state === "ready" &&
      consumersStopped &&
      trackedCodeMatches(expectedCommit);
    const evidencePath = {
      agent_resolution: localAiCanaryAgentResolutionEvidencePath,
      continuation: localAiCanaryContinuationEvidencePath,
      initial: localAiCanaryEvidencePath,
      partition_resolution: localAiCanaryPartitionResolutionEvidencePath,
      prompt_resolution: localAiCanaryPromptResolutionEvidencePath,
      resolution: localAiCanaryResolutionEvidencePath,
      strategy_resolution: localAiCanaryStrategyResolutionEvidencePath,
      workflow_acceptance: localAiWorkflowAcceptanceEvidencePath,
    }[phase];
    const predecessor =
      phase === "initial"
        ? null
        : phase === "continuation"
          ? Object.freeze({
              path: localAiCanaryEvidencePath,
              sha256: localAiCanaryPredecessorEvidenceSha256,
            })
          : phase === "resolution"
            ? Object.freeze({
                path: localAiCanaryContinuationEvidencePath,
                sha256: localAiCanaryContinuationEvidenceSha256,
              })
            : phase === "strategy_resolution"
              ? Object.freeze({
                  path: localAiCanaryResolutionEvidencePath,
                  sha256: localAiCanaryResolutionEvidenceSha256,
                })
              : phase === "prompt_resolution"
                ? Object.freeze({
                    path: localAiCanaryStrategyResolutionEvidencePath,
                    sha256: localAiCanaryStrategyResolutionEvidenceSha256,
                  })
                : phase === "partition_resolution"
                  ? Object.freeze({
                      path: localAiCanaryPromptResolutionEvidencePath,
                      sha256: localAiCanaryPromptResolutionEvidenceSha256,
                    })
                  : phase === "agent_resolution"
                    ? Object.freeze({
                        path: localAiCanaryPartitionResolutionEvidencePath,
                        sha256: localAiCanaryPartitionResolutionEvidenceSha256,
                      })
                    : Object.freeze({
                        path: localAiCanaryAgentResolutionEvidencePath,
                        sha256: localAiCanaryAgentResolutionEvidenceSha256,
                      });
    const [predecessorVerified, priorExecution] = await Promise.all([
      predecessor === null
        ? Promise.resolve(true)
        : evidenceMatches(predecessor.path, predecessor.sha256),
      priorEvidence(evidencePath),
    ]);
    const safeForCredential =
      targetVerified &&
      commit === expectedCommit &&
      backlogCount === 0 &&
      promptsVerified &&
      predecessorVerified &&
      !priorExecution;
    let credentialVerified = false;
    if (safeForCredential) {
      try {
        await readLocalAiCanaryCredential();
        credentialVerified = true;
      } catch {
        // The public result retains only the fixed blocker.
      }
    }
    return {
      backlogCount,
      commit,
      commitMatches: commit === expectedCommit,
      context,
      credentialVerified,
      predecessorVerified,
      priorExecution,
      promptsVerified,
      remainingBudgetUsd,
      targetVerified,
    };
  } catch {
    return failed();
  } finally {
    await client?.end().catch(() => undefined);
    prepared.session.dispose();
  }
}
