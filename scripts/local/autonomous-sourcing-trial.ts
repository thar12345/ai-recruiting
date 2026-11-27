import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { autonomousSourcingTargetCompanyLimits } from "../../packages/contracts/src/autonomous-sourcing-target-companies.js";
import { MAX_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  prepareLocalSupabaseSession,
  type ActiveLocalSupabaseRuntime,
  type LocalSupabaseSessionPreparation,
} from "../database/local-supabase-session.js";
import {
  verifyLocalSupabaseTopology,
  type LocalSupabaseTopologyVerification,
} from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  agentSessionDirectory,
  readAgentSession,
} from "./agent-session-state.js";
import { parseEnvironmentAssignments } from "./ai-status.js";
import { reviewedLocalPrompts } from "./ai-prompts.js";

// One budgeted local target list build and the first cycle it opens, on one
// synthetic Role, run against the prompts as the migrations leave them: version 2 of
// the persona and target company prompts active, which read the Members' decisions
// and learnings, and the learning prompt active, which writes the learnings. The Role is seeded switched off under tight caps and then switched on
// from the web app by the synthetic Member, so the switch-on door, the outbox,
// the workers and the provider adapters all run as they do in production: the
// build asks the agent once, confirms each recommended company with one lookup,
// merges the confirmed ones, and opens cycle 1. This script only checks the stack
// is safe, seeds the Role, and reads back what the build and the cycle cost and
// called. It never calls a provider and never prints a name, a reason, a profile,
// a URL or a key.

const confirmation = "--confirm-reviewed-pro-647" as const;
const failureMessage = "The autonomous sourcing trial did not complete.";
const usageMessage =
  "Usage: pnpm local:autonomous-sourcing:trial -- [preview] | seed --confirm-reviewed-pro-647 <commit> | report <cycle-id> | report-build <build-id>";
const commitPattern = /^[0-9a-f]{40}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const trialPolicyReason = "Local trial caps" as const;
export const trialOwnerBudgetMicroUsd = 10_000_000;

/**
 * The tuning numbers the seeded policy version carries. They bound the cycle:
 * the doors check both caps, counting a reserve for every call in flight, before
 * each paid call.
 */
export interface TrialCaps {
  readonly companiesPerCycle: number;
  readonly cycleCapMicroUsd: number;
  readonly monthlyRoleCapMicroUsd: number;
  readonly profilesPerCompany: number;
}

export const trialCaps: TrialCaps = Object.freeze({
  companiesPerCycle: 2,
  cycleCapMicroUsd: 3_000_000,
  monthlyRoleCapMicroUsd: 5_000_000,
  profilesPerCompany: 5,
});

/** The caps as the settings door names them: by policy column, money in millionths of a dollar. */
export function trialPolicyChanges(
  caps: TrialCaps,
): Readonly<Record<string, number>> {
  return Object.freeze({
    companies_per_cycle: caps.companiesPerCycle,
    cycle_cap_micro_usd: caps.cycleCapMicroUsd,
    monthly_role_cap_micro_usd: caps.monthlyRoleCapMicroUsd,
    profiles_per_company: caps.profilesPerCompany,
  });
}

/** The most attempts the persona and judge doors allow one company or batch. */
export const maximumAttemptsPerCall = 2;
/** The row cap the judge stage plans its batches with. */
export const judgementBatchRowCap = 8;
/** One lookup for each recommended company the agent may propose. */
export const maximumBuildLookups =
  autonomousSourcingTargetCompanyLimits.recommendedMaximum;

export const trialRoleTitle = "Account Executive";
export const trialTargetCompanies = Object.freeze(["Datadog", "HubSpot"]);
export const trialClientCompanyName = "Trial Client Company";

export const trialFixtureItems = Object.freeze({
  companyBrain: Object.freeze([
    {
      section: "what_they_do",
      text: "A revenue software vendor used only for a local trial.",
    },
    {
      section: "selling_point",
      text: "Sales teams reach a first call quickly.",
    },
    {
      section: "competitor",
      text: "Established sales engagement platforms.",
    },
  ] as const),
  roleBrain: Object.freeze([
    {
      section: "must_have",
      text: "Has closed new business deals in a quota-carrying role.",
    },
    {
      section: "must_have",
      text: "Sells software to mid-market or enterprise buyers.",
    },
    {
      section: "must_have",
      text: "Runs a full sales cycle from first call to signature.",
    },
    {
      section: "anti_pattern",
      text: "Only ever worked in account management or support.",
    },
    {
      section: "target_background",
      text: "Sold developer tools or marketing software.",
    },
    {
      section: "location_rule",
      text: "New York or San Francisco Bay Area",
    },
    {
      section: "seniority",
      text: "Mid-level to senior individual contributor.",
    },
    ...trialTargetCompanies.map((text) => ({
      section: "target_company" as const,
      text,
    })),
  ] as const),
});

/**
 * The band the trial Role Brain carries, matching its Seniority line: the switch and every cycle
 * refuse a Role Brain with none.
 */
export const trialSeniorityBand = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
});

/** Every name whose value must be blank for the trial to run. */
export const watchedEnvironmentNames = Object.freeze([
  "CONTACT_ENRICHMENT_ENABLED",
  "CRUSTDATA_API_KEY",
  "INSTANTLY_API_KEY",
  "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
  "INSTANTLY_WEBHOOK_SECRET",
  "SENDING_RELEASE_ENABLED",
  "SLACK_BOT_TOKEN",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "SLACK_INTERESTED_REPLY_CHANNEL_ID",
  "SLACK_SIGNING_SECRET",
  "SND06_INACTIVE_CAMPAIGN_ENABLED",
  "TRIAGE_CLASSIFIER_ENABLED",
  "TRIAGE_REPLY_SEND_ENABLED",
] as const);

/** The web app holds no provider key; the workers hold them. */
export const webProviderNames = Object.freeze([
  "EXA_SEARCH_AVAILABLE",
  "OPENAI_API_KEY",
] as const);
export const workerProviderNames = Object.freeze([
  "EXA_API_KEY",
  "OPENAI_API_KEY",
] as const);

export const readinessFlagNames = Object.freeze([
  "contactEnrichmentEnabled",
  "instantlyProviderExecutionEnabled",
  "sendingReleaseEnabled",
  "slackClientApprovalEnabled",
  "snd06InactiveCampaignEnabled",
] as const);

const expectedEffectTypes = Object.freeze([
  "provena/autonomous-sourcing-cycle.requested.v1",
  "provena/autonomous-sourcing-target-list.build.requested.v1",
  "run-autonomous-sourcing-cycle-v1",
  "build-autonomous-sourcing-target-list-v1",
  "provena/autonomous-sourcing-learnings.update.requested.v1",
  "update-autonomous-sourcing-learnings-v1",
]);

/**
 * The keys a build's background messages may carry: identifiers and versions
 * only, so no company name, reason or Brain text can travel in them.
 */
export const buildEventPayloadKeys = Object.freeze([
  "candidacyId",
  "causationId",
  "companyId",
  "correlationId",
  "outboxEventId",
  "recordId",
  "roleId",
  "schemaVersion",
]);
export const buildJobInputKeys = Object.freeze([
  "buildId",
  "companyId",
  "roleId",
  "triggerKind",
]);

export type TrialCommand =
  | { readonly command: "preview" }
  | { readonly command: "report"; readonly cycleId: string }
  | { readonly command: "report-build"; readonly buildId: string }
  | { readonly command: "seed"; readonly commit: string };

export function parseTrialArguments(
  suppliedArguments: readonly string[],
): TrialCommand | null {
  const supplied =
    suppliedArguments[0] === "--"
      ? suppliedArguments.slice(1)
      : suppliedArguments;
  const [mode, ...rest] = supplied;
  if (mode === undefined) return Object.freeze({ command: "preview" });
  if (mode === "preview")
    return rest.length === 0 ? Object.freeze({ command: "preview" }) : null;
  if (mode === "seed") {
    const [flag, commit, ...extra] = rest;
    return flag === confirmation &&
      commit !== undefined &&
      commitPattern.test(commit) &&
      extra.length === 0
      ? Object.freeze({ command: "seed", commit })
      : null;
  }
  if (mode === "report") {
    const [cycleId, ...extra] = rest;
    return cycleId !== undefined &&
      uuidPattern.test(cycleId) &&
      extra.length === 0
      ? Object.freeze({ command: "report", cycleId })
      : null;
  }
  if (mode === "report-build") {
    const [buildId, ...extra] = rest;
    return buildId !== undefined &&
      uuidPattern.test(buildId) &&
      extra.length === 0
      ? Object.freeze({ command: "report-build", buildId })
      : null;
  }
  return null;
}

export interface TrialReserves {
  readonly agentBuildMicroUsd: number;
  readonly exaLookupMicroUsd: number;
  readonly exaSearchMicroUsd: number;
  readonly judgeAttemptMicroUsd: number;
  readonly learningAttemptMicroUsd: number;
  readonly personaAttemptMicroUsd: number;
}

export interface TrialWorstCase {
  readonly agentMicroUsd: number;
  readonly buildLookupsMicroUsd: number;
  readonly buildMicroUsd: number;
  readonly cycleLookupsMicroUsd: number;
  readonly cycleMicroUsd: number;
  readonly judgeMicroUsd: number;
  readonly learningMicroUsd: number;
  readonly personaMicroUsd: number;
  readonly searchesMicroUsd: number;
  readonly totalMicroUsd: number;
}

/**
 * What the build and the cycle can spend if every call is charged at its
 * reserve, the most the doors let them count. The build: the one agent call at
 * its reserve and one lookup for each of the most companies it may propose. The
 * cycle: one lookup and one search per company; every attempt of the persona and
 * the judge charged in full; the judge batches filled to their row cap. The
 * doors also hold the build and the cycle together under the Role-month cap.
 * The learning run the cycle's decisions may trigger: both attempts charged in
 * full, counted against the same cap. Actual costs are read back from the database afterwards.
 */
export function trialWorstCase(
  caps: TrialCaps,
  reserves: TrialReserves,
): TrialWorstCase {
  const agentMicroUsd = reserves.agentBuildMicroUsd;
  const buildLookupsMicroUsd = maximumBuildLookups * reserves.exaLookupMicroUsd;
  const cycleLookupsMicroUsd =
    caps.companiesPerCycle * reserves.exaLookupMicroUsd;
  const searchesMicroUsd = caps.companiesPerCycle * reserves.exaSearchMicroUsd;
  const personaMicroUsd =
    caps.companiesPerCycle *
    maximumAttemptsPerCall *
    reserves.personaAttemptMicroUsd;
  const batches = Math.ceil(
    (caps.companiesPerCycle * caps.profilesPerCompany) / judgementBatchRowCap,
  );
  const judgeMicroUsd =
    batches * maximumAttemptsPerCall * reserves.judgeAttemptMicroUsd;
  const learningMicroUsd =
    maximumAttemptsPerCall * reserves.learningAttemptMicroUsd;
  const buildMicroUsd = agentMicroUsd + buildLookupsMicroUsd;
  const cycleMicroUsd =
    cycleLookupsMicroUsd + searchesMicroUsd + personaMicroUsd + judgeMicroUsd;
  return Object.freeze({
    agentMicroUsd,
    buildLookupsMicroUsd,
    buildMicroUsd,
    cycleLookupsMicroUsd,
    cycleMicroUsd,
    judgeMicroUsd,
    learningMicroUsd,
    personaMicroUsd,
    searchesMicroUsd,
    totalMicroUsd: buildMicroUsd + cycleMicroUsd + learningMicroUsd,
  });
}

/**
 * The cycle's worst case stays under the cycle cap, the build and the cycle
 * together under the Role-month cap, and that cap under the budget.
 */
export function trialCapsAreOrdered(
  caps: TrialCaps,
  worstCase: TrialWorstCase,
): boolean {
  return (
    worstCase.cycleMicroUsd < caps.cycleCapMicroUsd &&
    worstCase.totalMicroUsd < caps.monthlyRoleCapMicroUsd &&
    caps.cycleCapMicroUsd < caps.monthlyRoleCapMicroUsd &&
    caps.monthlyRoleCapMicroUsd < trialOwnerBudgetMicroUsd
  );
}

export type EnvironmentSource = "root" | "web" | "workflows";

export interface EnvironmentFinding {
  readonly name: string;
  readonly source: EnvironmentSource;
}

export interface EnvironmentTexts {
  readonly root: string | null;
  readonly web: string | null;
  readonly workflows: string | null;
}

function valueOf(
  source: EnvironmentSource,
  environment: EnvironmentTexts,
  name: string,
): string | undefined {
  return parseEnvironmentAssignments(environment[source]).get(name);
}

// The shell's own environment is not read: the environment-access boundary
// keeps process.env out of scripts. The files above are what `local:setup`
// writes and the workers load, and the workers' own readiness report is the
// check on what they actually run with.
const environmentSources = Object.freeze(["root", "web", "workflows"] as const);

/**
 * Names that are set where they must be blank. Only a name and the place it was
 * found are returned, never a value.
 */
export function findWatchedEnvironment(
  environment: EnvironmentTexts,
): readonly EnvironmentFinding[] {
  const found: EnvironmentFinding[] = [];
  for (const source of environmentSources) {
    const names =
      source === "web"
        ? [...watchedEnvironmentNames, ...webProviderNames]
        : watchedEnvironmentNames;
    for (const name of names)
      if ((valueOf(source, environment, name) ?? "").trim() !== "")
        found.push({ name, source });
  }
  return Object.freeze(found);
}

export interface ProviderKeyPresence {
  readonly name: string;
  readonly presentIn: readonly EnvironmentSource[];
}

/** Which worker provider keys are present, by name and place only. */
export function providerKeyPresence(
  environment: EnvironmentTexts,
): readonly ProviderKeyPresence[] {
  return Object.freeze(
    workerProviderNames.map((name) =>
      Object.freeze({
        name,
        presentIn: Object.freeze(
          environmentSources.filter(
            (source) =>
              source !== "web" &&
              (valueOf(source, environment, name) ?? "").trim() !== "",
          ),
        ),
      }),
    ),
  );
}

export type ReadinessState =
  "flags_off" | "flags_on" | "not_running" | "unreadable";

export function evaluateReadiness(body: unknown): ReadinessState {
  if (body === null) return "not_running";
  if (typeof body !== "object" || Array.isArray(body)) return "unreadable";
  const record = body as Record<string, unknown>;
  if (record.status !== "ready") return "unreadable";
  let on = false;
  for (const name of readinessFlagNames) {
    const flag = record[name];
    if (typeof flag !== "boolean") return "unreadable";
    if (flag) on = true;
  }
  return on ? "flags_on" : "flags_off";
}

export interface PromptSnapshot {
  readonly capability: string;
  readonly id: string;
  readonly lifecycle: "active" | "inactive" | "retired";
  readonly model: string;
  readonly schemaHash: string;
  readonly schemaJsonHash: string;
  readonly templateHash: string;
}

const trialCapabilities = Object.freeze([
  "autonomous_sourcing_target_companies",
  "autonomous_sourcing_persona",
  "autonomous_sourcing_judgement",
  "autonomous_sourcing_learning",
] as const);

/** One blocker per capability that does not have exactly its pinned row active. */
export function promptBlockers(
  rows: readonly PromptSnapshot[],
): readonly string[] {
  const blockers: string[] = [];
  for (const capability of trialCapabilities) {
    const pin = reviewedLocalPrompts.find(
      (prompt) => prompt.capability === capability,
    );
    const active = rows.filter(
      (row) => row.capability === capability && row.lifecycle === "active",
    );
    const [only] = active;
    if (
      pin === undefined ||
      active.length !== 1 ||
      only === undefined ||
      only.id !== pin.id ||
      only.model !== pin.model ||
      only.templateHash !== pin.templateHash ||
      only.schemaHash !== pin.schemaHash ||
      only.schemaJsonHash !== pin.schemaHash
    )
      blockers.push(`${capability}_prompt_not_active`);
  }
  return Object.freeze(blockers);
}

export interface PreviewSnapshot {
  readonly openCycles: number;
  readonly pendingJobs: number;
  readonly pendingOutbox: number;
  readonly prompts: readonly PromptSnapshot[];
  readonly reserves: TrialReserves;
  readonly revision: string | null;
  readonly trialPolicies: number;
}

export interface TrialPreview {
  readonly blockers: readonly string[];
  readonly caps: TrialCaps;
  readonly commit: string;
  readonly environment: {
    readonly providerKeys: readonly ProviderKeyPresence[];
    readonly setWhereBlankRequired: readonly EnvironmentFinding[];
  };
  readonly fixture: {
    readonly clientCompanies: number;
    readonly roleBrainItems: number;
    readonly roleTitle: string;
    readonly targetCompanies: readonly string[];
  };
  readonly ownerBudgetMicroUsd: number;
  readonly readiness: ReadinessState;
  readonly reservesMicroUsd: TrialReserves;
  readonly schemaRevision: string | null;
  readonly watchedNames: readonly string[];
  readonly worstCase: TrialWorstCase;
}

export interface SeedResult {
  readonly companyId: string;
  readonly policyVersionId: string;
  readonly roleId: string;
  readonly trialStartedAt: string;
}

export interface RawReport {
  readonly aiRuns: readonly Record<string, unknown>[];
  readonly batches: readonly Record<string, unknown>[];
  readonly cycle: Record<string, unknown> | undefined;
  readonly effects: readonly Record<string, unknown>[];
  readonly lookups: readonly Record<string, unknown>[];
  readonly personas: readonly Record<string, unknown>[];
  readonly results: readonly Record<string, unknown>[];
  readonly searches: readonly Record<string, unknown>[];
  readonly trialPolicyId: string | null;
}

export interface RawBuildReport {
  readonly aiRuns: readonly Record<string, unknown>[];
  readonly build: Record<string, unknown> | undefined;
  readonly job: Record<string, unknown> | undefined;
  readonly lookups: readonly Record<string, unknown>[];
  readonly lookupTiming: Record<string, unknown> | undefined;
  readonly outbox: Record<string, unknown> | undefined;
  readonly proposals: readonly Record<string, unknown>[];
}

export interface TrialDatabase {
  readonly close: () => Promise<void>;
  readonly readBuildReport: (buildId: string) => Promise<RawBuildReport | null>;
  readonly readPreview: () => Promise<PreviewSnapshot>;
  readonly readReport: (cycleId: string) => Promise<RawReport | null>;
  readonly seed: (memberId: string) => Promise<SeedResult>;
}

export interface TrialDependencies {
  readonly createDatabase: () => TrialDatabase;
  readonly environmentTexts: () => Promise<EnvironmentTexts>;
  readonly prepareSession: () => LocalSupabaseSessionPreparation;
  readonly probeReadiness: (token: string) => Promise<unknown>;
  readonly readAgentMemberId: () => Promise<string | null>;
  readonly readCommit: () => string;
  readonly trackedCodeMatches: (commit: string) => boolean;
  readonly treeClean: () => boolean;
  readonly verifyTopology: (
    runtime: ActiveLocalSupabaseRuntime,
  ) => Promise<LocalSupabaseTopologyVerification>;
}

function readinessToken(texts: EnvironmentTexts): string {
  return (
    parseEnvironmentAssignments(texts.workflows).get("HEALTHCHECK_TOKEN") ?? ""
  );
}

/**
 * Read-only. Every blocker is a fixed code; no database error, path or value
 * crosses this boundary.
 */
export async function previewTrial(
  dependencies: TrialDependencies,
): Promise<TrialPreview | null> {
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return null;
  let preview: TrialPreview | null = null;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready")
      throw new Error("topology_not_ready");
    const database = dependencies.createDatabase();
    let snapshot: PreviewSnapshot;
    try {
      snapshot = await database.readPreview();
    } finally {
      await database.close();
    }
    const texts = await dependencies.environmentTexts();
    const findings = findWatchedEnvironment(texts);
    const readiness = evaluateReadiness(
      await dependencies.probeReadiness(readinessToken(texts)),
    );
    const worstCase = trialWorstCase(trialCaps, snapshot.reserves);
    const blockers: string[] = [];
    if (snapshot.revision !== MAX_SCHEMA_REVISION)
      blockers.push("schema_revision_mismatch");
    blockers.push(...promptBlockers(snapshot.prompts));
    if ((await dependencies.readAgentMemberId()) === null)
      blockers.push("agent_session_missing");
    if (snapshot.openCycles > 0) blockers.push("open_cycle");
    if (snapshot.pendingOutbox > 0 || snapshot.pendingJobs > 0)
      blockers.push("pending_work");
    if (snapshot.trialPolicies > 0) blockers.push("trial_already_seeded");
    if (findings.length > 0) blockers.push("environment_flag_set");
    if (readiness === "flags_on" || readiness === "unreadable")
      blockers.push(`readiness_${readiness}`);
    if (!trialCapsAreOrdered(trialCaps, worstCase))
      blockers.push("caps_not_ordered");
    if (!dependencies.treeClean()) blockers.push("tree_dirty");
    preview = Object.freeze({
      blockers: Object.freeze(blockers),
      caps: trialCaps,
      commit: dependencies.readCommit(),
      environment: Object.freeze({
        providerKeys: providerKeyPresence(texts),
        setWhereBlankRequired: findings,
      }),
      fixture: Object.freeze({
        clientCompanies: 1,
        roleBrainItems: trialFixtureItems.roleBrain.length,
        roleTitle: trialRoleTitle,
        targetCompanies: trialTargetCompanies,
      }),
      ownerBudgetMicroUsd: trialOwnerBudgetMicroUsd,
      readiness,
      reservesMicroUsd: snapshot.reserves,
      schemaRevision: snapshot.revision,
      watchedNames: [...watchedEnvironmentNames, ...webProviderNames],
      worstCase,
    });
  } catch {
    preview = null;
  }
  return prepared.session.dispose() ? preview : null;
}

export type SeedOutcome =
  { readonly failure: string } | { readonly seeded: SeedResult };

export async function seedTrial(
  dependencies: TrialDependencies,
  commit: string,
): Promise<SeedOutcome> {
  if (!commitPattern.test(commit)) return { failure: "invalid_commit" };
  if (dependencies.readCommit() !== commit)
    return { failure: "commit_is_not_head" };
  if (!dependencies.trackedCodeMatches(commit))
    return { failure: "tracked_code_differs" };
  const preview = await previewTrial(dependencies);
  if (preview === null) return { failure: "topology_unavailable" };
  if (preview.blockers.length > 0) return { failure: "preview_blocked" };
  const memberId = await dependencies.readAgentMemberId();
  if (memberId === null) return { failure: "agent_session_missing" };
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return { failure: "topology_unavailable" };
  let outcome: SeedOutcome;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      outcome = { failure: "topology_unavailable" };
    } else {
      const database = dependencies.createDatabase();
      try {
        outcome = { seeded: await database.seed(memberId) };
      } finally {
        await database.close();
      }
    }
  } catch {
    outcome = { failure: "seed_failed" };
  }
  return prepared.session.dispose() ? outcome : { failure: "cleanup_failed" };
}

function integer(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d{1,15}$/u.test(value)
        ? Number(value)
        : Number.NaN;
  if (!Number.isSafeInteger(parsed)) throw new Error("invalid_report_value");
  return parsed;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_report_value");
  return value;
}

function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : text(value);
}

function tally(
  rows: readonly Record<string, unknown>[],
  key: string,
  weight: string,
): Readonly<Record<string, number>> {
  const counts = new Map<string, number>();
  for (const row of rows)
    counts.set(
      text(row[key]),
      (counts.get(text(row[key])) ?? 0) + integer(row[weight]),
    );
  return Object.freeze(
    Object.fromEntries(
      [...counts.entries()].sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  );
}

function sum(rows: readonly Record<string, unknown>[], key: string): number {
  return rows.reduce((total, row) => total + integer(row[key]), 0);
}

const usd = (microUsd: number): number => Math.round(microUsd) / 1_000_000;

/**
 * The report holds identifiers, status codes, counts and micro-dollars only.
 * It copies named columns out of the rows, so a column that carried a name, a
 * URL, a headline or any text cannot reach the output.
 */
export function projectTrialReport(raw: RawReport) {
  const cycleRow = raw.cycle;
  if (cycleRow === undefined) throw new Error("invalid_report_value");
  const lookups = raw.lookups;
  const searches = raw.searches;
  const personas = raw.personas;
  const batches = raw.batches;
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of raw.aiRuns) {
    const key = [
      text(row.capability),
      text(row.promptVersionId),
      text(row.model),
    ].join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const aiRuns = [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, rows]) => {
      const [first] = rows;
      if (first === undefined) throw new Error("invalid_report_value");
      return Object.freeze({
        calls: sum(rows, "calls"),
        capability: text(first.capability),
        costMicroUsd: sum(rows, "costMicroUsd"),
        costStatuses: tally(
          rows.map((row) => ({
            ...row,
            costStatus: optionalText(row.costStatus) ?? "none",
          })),
          "costStatus",
          "calls",
        ),
        errorCodes: tally(
          rows
            .filter((row) => optionalText(row.errorCode) !== null)
            .map((row) => ({ ...row, errorCode: text(row.errorCode) })),
          "errorCode",
          "calls",
        ),
        inputTokens: sum(rows, "inputTokens"),
        model: text(first.model),
        outputTokens: sum(rows, "outputTokens"),
        promptVersionId: text(first.promptVersionId),
        statuses: tally(rows, "status", "calls"),
      });
    });
  const partsMicroUsd =
    sum(lookups, "costMicroUsd") +
    sum(searches, "costMicroUsd") +
    sum(personas, "costMicroUsd") +
    sum(batches, "costMicroUsd");
  const cycleMicroUsd = integer(cycleRow.costMicroUsd);
  const openaiRunsMicroUsd = aiRuns.reduce(
    (total, run) => total + run.costMicroUsd,
    0,
  );
  const effectRows = raw.effects.map((row) =>
    Object.freeze({
      count: integer(row.count),
      kind: text(row.kind),
      type: text(row.type),
    }),
  );
  const unexpected = effectRows
    .map((effect) => effect.type)
    .filter((type) => !expectedEffectTypes.includes(type));
  const exaMicroUsd =
    sum(lookups, "costMicroUsd") + sum(searches, "costMicroUsd");
  return Object.freeze({
    aiRuns: Object.freeze(aiRuns),
    cycle: Object.freeze({
      companiesPlanned: integer(cycleRow.companiesPlanned),
      costMicroUsd: cycleMicroUsd,
      judgedCount: integer(cycleRow.judgedCount),
      judgementPromptVersionId: optionalText(cycleRow.judgementPromptVersionId),
      policyVersionId: text(cycleRow.policyVersionId),
      profilesFound: integer(cycleRow.profilesFound),
      queuedCount: integer(cycleRow.queuedCount),
      ranUnderTrialPolicy:
        raw.trialPolicyId !== null &&
        raw.trialPolicyId === text(cycleRow.policyVersionId),
      searchesCount: integer(cycleRow.searchesCount),
      status: text(cycleRow.status),
      stopReason: optionalText(cycleRow.stopReason),
    }),
    judgementBatches: Object.freeze({
      attempts: sum(batches, "attempts"),
      costMicroUsd: sum(batches, "costMicroUsd"),
      statuses: tally(batches, "status", "count"),
    }),
    lookups: Object.freeze({
      costMicroUsd: sum(lookups, "costMicroUsd"),
      costReported: sum(lookups, "costReported"),
      statuses: tally(lookups, "status", "count"),
    }),
    personas: Object.freeze({
      attempts: sum(personas, "attempts"),
      costMicroUsd: sum(personas, "costMicroUsd"),
      statuses: tally(personas, "status", "count"),
    }),
    reconciliation: Object.freeze({
      cycleMicroUsd,
      differenceMicroUsd: cycleMicroUsd - partsMicroUsd,
      openaiRecordedMicroUsd:
        sum(personas, "costMicroUsd") + sum(batches, "costMicroUsd"),
      openaiRunsMicroUsd,
      partsMicroUsd,
    }),
    results: tally(raw.results, "status", "count"),
    searches: Object.freeze({
      costMicroUsd: sum(searches, "costMicroUsd"),
      returnedCount: sum(searches, "returnedCount"),
      statuses: tally(searches, "status", "count"),
    }),
    sideEffects: Object.freeze(effectRows),
    totals: Object.freeze({
      cycleUsd: usd(cycleMicroUsd),
      exaUsd: usd(exaMicroUsd),
      openaiUsd: usd(openaiRunsMicroUsd),
      unexpectedSideEffectTypes: Object.freeze(unexpected),
    }),
  });
}

export type TrialReport = ReturnType<typeof projectTrialReport>;

export type ReportOutcome =
  { readonly failure: string } | { readonly report: TrialReport };

export async function reportTrial(
  dependencies: TrialDependencies,
  cycleId: string,
): Promise<ReportOutcome> {
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return { failure: "topology_unavailable" };
  let outcome: ReportOutcome;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      outcome = { failure: "topology_unavailable" };
    } else {
      const database = dependencies.createDatabase();
      try {
        const raw = await database.readReport(cycleId);
        outcome =
          raw === null
            ? { failure: "cycle_not_found" }
            : { report: projectTrialReport(raw) };
      } finally {
        await database.close();
      }
    }
  } catch {
    outcome = { failure: "report_failed" };
  }
  return prepared.session.dispose() ? outcome : { failure: "cleanup_failed" };
}

function sortedKeys(value: unknown): readonly string[] {
  if (!Array.isArray(value)) throw new Error("invalid_report_value");
  return Object.freeze(value.map(text).sort());
}

function sameKeys(
  found: readonly string[],
  allowed: readonly string[],
): boolean {
  const expectedKeys = [...allowed].sort();
  return (
    found.length === expectedKeys.length &&
    found.every((key, index) => key === expectedKeys[index])
  );
}

const issueCodePattern = /^[a-z_]{1,40}$/u;
const issuePathPattern =
  /^(?:\$|[A-Za-z]{1,40}(?:\.[0-9]{1,4})?(?:\.[A-Za-z]{1,40})?)$/u;

function listCounts(value: unknown) {
  if (value === null || value === undefined) return null;
  const record = readRecordValue(value);
  return Object.freeze({
    antiPatternExclusions: integer(record.antiPatternExclusions),
    clientAffiliates: integer(record.clientAffiliates),
    recommended: integer(record.recommended),
  });
}

function readRecordValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("invalid_report_value");
  return value as Record<string, unknown>;
}

/**
 * What became of the agent's answer, copied key by key: counts, closed codes and
 * paths of list names, indexes and field names. A code or a path that is not that
 * shape is refused, so no text of the answer can reach the output.
 */
function projectAnswerDetail(value: unknown) {
  if (value === null || value === undefined) return null;
  const record = readRecordValue(value);
  const drops = readRecordValue(record.drops);
  if (!Array.isArray(record.issues)) throw new Error("invalid_report_value");
  return Object.freeze({
    drops: Object.freeze(
      Object.fromEntries(
        Object.entries(drops)
          .filter(([, count]) => integer(count) > 0)
          .map(([reason, count]) => {
            if (!issueCodePattern.test(reason))
              throw new Error("invalid_report_value");
            return [reason, integer(count)] as const;
          })
          .sort(([left], [right]) => left.localeCompare(right)),
      ),
    ),
    issues: Object.freeze(
      record.issues.map((issue: unknown) => {
        const entry = readRecordValue(issue);
        const code = text(entry.code);
        const path = text(entry.path);
        if (!issueCodePattern.test(code) || !issuePathPattern.test(path))
          throw new Error("invalid_report_value");
        return Object.freeze({ code, path });
      }),
    ),
    invalidReason: optionalText(record.reason),
    kept: listCounts(record.kept),
    received: listCounts(record.received),
    result: text(record.result),
  });
}

function optionalFlag(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "boolean") throw new Error("invalid_report_value");
  return value;
}

/**
 * The build report holds identifiers, status codes, counts and micro-dollars
 * only. It copies named columns out of the rows and counts proposals by their
 * codes, so a proposal's name, domain or reason, and a Brain's text, cannot
 * reach the output.
 */
export function projectBuildReport(buildId: string, raw: RawBuildReport) {
  const buildRow = raw.build;
  if (buildRow === undefined || raw.job === undefined)
    throw new Error("invalid_report_value");
  const proposals = raw.proposals;
  const lookups = raw.lookups;
  const timing = raw.lookupTiming ?? {};
  const aiCalls = sum(raw.aiRuns, "calls");
  const aiRunsMicroUsd = sum(raw.aiRuns, "costMicroUsd");
  const aiCostMicroUsd = integer(buildRow.aiCostMicroUsd);
  const lookupsMicroUsd = sum(lookups, "costMicroUsd");
  const notConfirmedWithTarget = proposals
    .filter(
      (row) =>
        optionalText(row.confirmationStatus) !== "confirmed" &&
        row.hasTarget === true,
    )
    .reduce((total, row) => total + integer(row.count), 0);
  const mostLookupsPerProposal = integer(timing.mostLookupsPerProposal ?? 0);
  const payloadKeys = sortedKeys(raw.outbox?.payloadKeys ?? []);
  const inputKeys = sortedKeys(raw.job.inputKeys);
  const proposalsBeforeLookups = optionalFlag(
    timing.proposalsSavedBeforeFirstLookup,
  );
  const costBeforeLookups = optionalFlag(timing.runSettledBeforeFirstLookup);
  const buildMicroUsd = aiCostMicroUsd + lookupsMicroUsd;
  return Object.freeze({
    answer: projectAnswerDetail(buildRow.answerDetail),
    aiRuns: Object.freeze({
      calls: aiCalls,
      costMicroUsd: aiRunsMicroUsd,
      costStatuses: tally(
        raw.aiRuns.map((row) => ({
          ...row,
          costStatus: optionalText(row.costStatus) ?? "none",
        })),
        "costStatus",
        "calls",
      ),
      errorCodes: tally(
        raw.aiRuns
          .filter((row) => optionalText(row.errorCode) !== null)
          .map((row) => ({ ...row, errorCode: text(row.errorCode) })),
        "errorCode",
        "calls",
      ),
      inputTokens: sum(raw.aiRuns, "inputTokens"),
      models: tally(raw.aiRuns, "model", "calls"),
      outputTokens: sum(raw.aiRuns, "outputTokens"),
      statuses: tally(raw.aiRuns, "status", "calls"),
      toolCalls: sum(raw.aiRuns, "toolCalls"),
    }),
    build: Object.freeze({
      aiCostMicroUsd,
      aiRunId: optionalText(buildRow.aiRunId),
      companiesCapForCycle: integer(buildRow.companiesPerCycle),
      cycleStartOutcome: optionalText(buildRow.cycleStartOutcome),
      errorCode: optionalText(buildRow.errorCode),
      id: buildId,
      jobRunId: text(buildRow.jobRunId),
      monthlyCapMicroUsd: integer(buildRow.monthlyCapMicroUsd),
      openCycleOnFinish: buildRow.openCycleOnFinish === true,
      openedCycleId: optionalText(buildRow.openedCycleId),
      promptVersionId: optionalText(buildRow.promptVersionId),
      roleId: text(buildRow.roleId),
      roleMonthSpendMicroUsd: integer(buildRow.roleMonthSpendMicroUsd),
      status: text(buildRow.status),
      triggerKind: text(buildRow.triggerKind),
    }),
    checks: Object.freeze({
      backgroundMessagesHoldIdsOnly:
        sameKeys(payloadKeys, buildEventPayloadKeys) &&
        sameKeys(inputKeys, buildJobInputKeys),
      costSettledBeforeAnyLookup: costBeforeLookups,
      notConfirmedNeverATarget: notConfirmedWithTarget === 0,
      oneAgentCallAtMost: aiCalls <= 1,
      proposalsSavedBeforeAnyLookup: proposalsBeforeLookups,
      atMostOneLookupPerProposal: mostLookupsPerProposal <= 1,
      buildCostEqualsAgentRunCost: aiCostMicroUsd === aiRunsMicroUsd,
    }),
    job: Object.freeze({
      errorCode: optionalText(raw.job.errorCode),
      executionAttempts: integer(raw.job.executionAttempts),
      inputKeys,
      outboxPayloadKeys: payloadKeys,
      status: text(raw.job.status),
    }),
    lookups: Object.freeze({
      costMicroUsd: lookupsMicroUsd,
      costReported: sum(lookups, "costReported"),
      mostPerProposal: mostLookupsPerProposal,
      statuses: tally(lookups, "status", "count"),
      total: sum(lookups, "count"),
    }),
    proposals: Object.freeze({
      confirmation: tally(proposals, "confirmationStatus", "count"),
      dropCodes: tally(proposals, "dropCode", "count"),
      exclusionsWritten: proposals
        .filter((row) => row.hasExclusion === true)
        .reduce((total, row) => total + integer(row.count), 0),
      kinds: tally(proposals, "kind", "count"),
      merge: tally(proposals, "mergeOutcome", "count"),
      notConfirmedWithTarget,
      total: sum(proposals, "count"),
      withTarget: proposals
        .filter((row) => row.hasTarget === true)
        .reduce((total, row) => total + integer(row.count), 0),
    }),
    totals: Object.freeze({
      agentUsd: usd(aiCostMicroUsd),
      buildUsd: usd(buildMicroUsd),
      lookupsUsd: usd(lookupsMicroUsd),
    }),
  });
}

export type BuildReport = ReturnType<typeof projectBuildReport>;

export type BuildReportOutcome =
  { readonly failure: string } | { readonly report: BuildReport };

export async function reportBuildTrial(
  dependencies: TrialDependencies,
  buildId: string,
): Promise<BuildReportOutcome> {
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return { failure: "topology_unavailable" };
  let outcome: BuildReportOutcome;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      outcome = { failure: "topology_unavailable" };
    } else {
      const database = dependencies.createDatabase();
      try {
        const raw = await database.readBuildReport(buildId);
        outcome =
          raw === null
            ? { failure: "build_not_found" }
            : { report: projectBuildReport(buildId, raw) };
      } finally {
        await database.close();
      }
    }
  } catch {
    outcome = { failure: "report_failed" };
  }
  return prepared.session.dispose() ? outcome : { failure: "cleanup_failed" };
}

type Queryable = Pick<Client, "query">;

async function readRows(
  client: Queryable,
  sql: string,
  values: readonly unknown[] = [],
): Promise<Record<string, unknown>[]> {
  const result = await client.query<Record<string, unknown>>(sql, [...values]);
  return result.rows;
}

const previewPromptSql = `
  select id::text, capability, model_default as model,
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex') as "templateHash",
    schema_hash as "schemaHash",
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex') as "schemaJsonHash",
    case when retired_at is not null then 'retired'
         when activated_at is not null then 'active' else 'inactive' end as lifecycle
  from app.ai_prompt_versions
  where capability = any($1::text[])
  order by capability, version_number`;

function promptRow(row: Record<string, unknown>): PromptSnapshot {
  const lifecycle = text(row.lifecycle);
  if (
    lifecycle !== "active" &&
    lifecycle !== "inactive" &&
    lifecycle !== "retired"
  )
    throw new Error("invalid_report_value");
  return Object.freeze({
    capability: text(row.capability),
    id: text(row.id),
    lifecycle,
    model: text(row.model),
    schemaHash: text(row.schemaHash),
    schemaJsonHash: text(row.schemaJsonHash),
    templateHash: text(row.templateHash),
  });
}

export class PgTrialDatabase implements TrialDatabase {
  readonly #client: Client;

  constructor(connectionString: string = resolveLocalDatabaseConnectionUrl()) {
    this.#client = new Client({
      application_name: "provena_local_autonomous_sourcing_trial",
      connectionString,
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    });
  }

  async #begin(readOnly: boolean): Promise<void> {
    await this.#client.connect();
    await this.#client.query(
      readOnly
        ? "begin isolation level repeatable read read only"
        : "begin isolation level serializable",
    );
    await this.#client.query("set local role provena_migrator");
    await this.#client.query("set local lock_timeout = '1s'");
    await this.#client.query("set local statement_timeout = '30s'");
  }

  async readPreview(): Promise<PreviewSnapshot> {
    await this.#begin(true);
    try {
      const [revision] = await readRows(
        this.#client,
        "select pg_catalog.max(revision) as revision from app.schema_revisions",
      );
      const prompts = await readRows(this.#client, previewPromptSql, [
        trialCapabilities,
      ]);
      const [counts] = await readRows(
        this.#client,
        `select
           (select pg_catalog.count(*) from app.autonomous_sourcing_cycles
             where status not in ('completed', 'failed')) as "openCycles",
           (select pg_catalog.count(*) from app.outbox_events
             where status in ('pending', 'processing')) as "pendingOutbox",
           (select pg_catalog.count(*) from app.job_runs
             where status in ('pending', 'processing')) as "pendingJobs",
           (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions
             where change_reason = $1::text) as "trialPolicies",
           private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb) as "exaLookup",
           private.autonomous_sourcing_search_reserve_micro_usd($2::integer) as "exaSearch",
           private.autonomous_sourcing_build_reserve_micro_usd() as "agentBuild",
           private.autonomous_sourcing_persona_reserve_micro_usd() as "persona",
           private.autonomous_sourcing_judgement_reserve_micro_usd() as "judge",
           private.autonomous_sourcing_learning_reserve_micro_usd() as "learning"`,
        [trialPolicyReason, trialCaps.profilesPerCompany],
      );
      if (counts === undefined) throw new Error("invalid_report_value");
      const rows = prompts.map(promptRow);
      await this.#client.query("rollback");
      return Object.freeze({
        openCycles: integer(counts.openCycles),
        pendingJobs: integer(counts.pendingJobs),
        pendingOutbox: integer(counts.pendingOutbox),
        prompts: Object.freeze(rows),
        reserves: Object.freeze({
          agentBuildMicroUsd: integer(counts.agentBuild),
          exaLookupMicroUsd: integer(counts.exaLookup),
          exaSearchMicroUsd: integer(counts.exaSearch),
          judgeAttemptMicroUsd: integer(counts.judge),
          learningAttemptMicroUsd: integer(counts.learning),
          personaAttemptMicroUsd: integer(counts.persona),
        }),
        revision: optionalText(revision?.revision),
        trialPolicies: integer(counts.trialPolicies),
      });
    } catch (error) {
      await this.#client.query("rollback").catch(() => undefined);
      throw error;
    }
  }

  async seed(memberId: string): Promise<SeedResult> {
    await this.#begin(false);
    try {
      const [company] = await readRows(
        this.#client,
        `insert into app.companies (name, slug, primary_domain, time_zone, created_by_member_id)
         values ($1::text, $2::text, $3::text, 'America/New_York', $4::uuid)
         returning id::text`,
        [
          trialClientCompanyName,
          `trial-client-${randomUUID().slice(0, 8)}`,
          "trial-client.example",
          memberId,
        ],
      );
      const companyId = text(company?.id);
      const [companyBrain] = await readRows(
        this.#client,
        "insert into app.company_brains (company_id) values ($1::uuid) returning id::text",
        [companyId],
      );
      const [companyVersion] = await readRows(
        this.#client,
        `insert into app.company_brain_versions (
           company_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id
         ) values ($1::uuid, 1, 'human_edit'::app.brain_version_source, 1,
           'autonomous-sourcing-trial', '{}'::jsonb, $2::uuid)
         returning id::text`,
        [text(companyBrain?.id), memberId],
      );
      for (const [ordinal, item] of trialFixtureItems.companyBrain.entries())
        await this.#client.query(
          `insert into app.company_brain_items (
             company_brain_version_id, section, display_text, ordinal,
             stable_key, origin_kind, created_by_member_id
           ) values ($1::uuid, $2::text, $3::text, 0, $4::text, 'human_authored', $5::uuid)`,
          [
            text(companyVersion?.id),
            item.section,
            item.text,
            `trial-company-${ordinal}`,
            memberId,
          ],
        );
      await this.#client.query(
        "update app.company_brains set current_version_id = $1::uuid where id = $2::uuid",
        [text(companyVersion?.id), text(companyBrain?.id)],
      );
      const [role] = await readRows(
        this.#client,
        `insert into app.roles (
           company_id, title, status, time_zone, activated_at, created_by_member_id
         ) values ($1::uuid, $2::text, 'active'::app.role_status,
           'America/New_York', pg_catalog.now(), $3::uuid)
         returning id::text, created_at::text as "createdAt"`,
        [companyId, trialRoleTitle, memberId],
      );
      const roleId = text(role?.id);
      const [roleBrain] = await readRows(
        this.#client,
        "insert into app.role_brains (role_id) values ($1::uuid) returning id::text",
        [roleId],
      );
      const [roleVersion] = await readRows(
        this.#client,
        `insert into app.role_brain_versions (
           role_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id,
           seniority_band_json
         ) values ($1::uuid, 1, 'human_edit'::app.brain_version_source, 1,
           'autonomous-sourcing-trial', '{}'::jsonb, $2::uuid, $3::jsonb)
         returning id::text`,
        [text(roleBrain?.id), memberId, JSON.stringify(trialSeniorityBand)],
      );
      const ordinals = new Map<string, number>();
      for (const item of trialFixtureItems.roleBrain) {
        const ordinal = ordinals.get(item.section) ?? 0;
        ordinals.set(item.section, ordinal + 1);
        await this.#client.query(
          `insert into app.role_brain_items (
             role_brain_version_id, stable_key, section, display_text, ordinal,
             origin_kind, created_by_member_id
           ) values ($1::uuid, $2::text, $3::text, $4::text, $5::integer,
             'human_authored', $6::uuid)`,
          [
            text(roleVersion?.id),
            `trial-${item.section}-${ordinal}`,
            item.section,
            item.text,
            ordinal,
            memberId,
          ],
        );
      }
      await this.#client.query(
        `update app.role_brains
            set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
          where id = $2::uuid`,
        [text(roleVersion?.id), text(roleBrain?.id)],
      );
      // The caps are a settings change like an operator's, so the version is exported with a backup.
      // Caps the policy already holds change nothing, and a trial that runs under no version of its
      // own is refused rather than reported as one.
      const [current] = await readRows(
        this.#client,
        "select version_number from private.current_autonomous_sourcing_policy()",
      );
      const [policy] = await readRows(
        this.#client,
        `select door.outcome, door.policy_version_id::text as id
         from private.set_autonomous_sourcing_policy(
           $1::uuid, $2::integer, $3::jsonb, $4::text) as door`,
        [
          memberId,
          integer(current?.version_number),
          JSON.stringify(trialPolicyChanges(trialCaps)),
          trialPolicyReason,
        ],
      );
      if (text(policy?.outcome) !== "changed")
        throw new Error("trial_policy_not_changed");
      // Switched off: the Member switches it on from the web app, which asks for
      // the build and, when the build ends, opens the first cycle.
      await this.#client.query(
        `insert into app.autonomous_sourcing_settings (
           role_id, enabled, monthly_cap_micro_usd, enabled_changed_by_member_id,
           enabled_changed_at, lock_version
         ) values ($1::uuid, false, $2::bigint, $3::uuid, pg_catalog.now(), 1)`,
        [roleId, trialCaps.monthlyRoleCapMicroUsd, memberId],
      );
      await this.#client.query("commit");
      return Object.freeze({
        companyId,
        policyVersionId: text(policy?.id),
        roleId,
        trialStartedAt: text(role?.createdAt),
      });
    } catch (error) {
      await this.#client.query("rollback").catch(() => undefined);
      throw error;
    }
  }

  async readReport(cycleId: string): Promise<RawReport | null> {
    await this.#begin(true);
    try {
      const [cycle] = await readRows(
        this.#client,
        `select cycle_row.id::text, cycle_row.role_id::text as "roleId",
           cycle_row.status, cycle_row.stop_reason as "stopReason",
           cycle_row.cost_micro_usd as "costMicroUsd",
           cycle_row.companies_planned as "companiesPlanned",
           cycle_row.searches_count as "searchesCount",
           cycle_row.profiles_found as "profilesFound",
           cycle_row.judged_count as "judgedCount",
           cycle_row.queued_count as "queuedCount",
           cycle_row.policy_version_id::text as "policyVersionId",
           cycle_row.judgement_prompt_version_id::text as "judgementPromptVersionId",
           role_row.created_at::text as "roleCreatedAt"
         from app.autonomous_sourcing_cycles as cycle_row
         join app.roles as role_row on role_row.id = cycle_row.role_id
         where cycle_row.id = $1::uuid`,
        [cycleId],
      );
      if (cycle === undefined) {
        await this.#client.query("rollback");
        return null;
      }
      const lookups = await readRows(
        this.#client,
        `select status, pg_catalog.count(*)::bigint as count,
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd",
           pg_catalog.count(*) filter (where cost_reported)::bigint as "costReported"
         from app.autonomous_sourcing_company_lookups
         where cycle_id = $1::uuid group by status`,
        [cycleId],
      );
      const searches = await readRows(
        this.#client,
        `select status, pg_catalog.count(*)::bigint as count,
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd",
           coalesce(pg_catalog.sum(returned_count), 0)::bigint as "returnedCount"
         from app.autonomous_sourcing_searches
         where cycle_id = $1::uuid group by status`,
        [cycleId],
      );
      const aiRuns = await readRows(
        this.#client,
        `select capability, prompt_version_id::text as "promptVersionId", model,
           status::text as status, error_code as "errorCode",
           cost_calculation_status as "costStatus",
           pg_catalog.count(*)::bigint as calls,
           coalesce(pg_catalog.sum(input_token_count), 0)::bigint as "inputTokens",
           coalesce(pg_catalog.sum(output_token_count), 0)::bigint as "outputTokens",
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd"
         from app.ai_runs
         where input_manifest_json ->> 'cycleId' = $1::text
         group by capability, prompt_version_id, model, status, error_code,
           cost_calculation_status`,
        [cycleId],
      );
      const personas = await readRows(
        this.#client,
        `select status, pg_catalog.count(*)::bigint as count,
           coalesce(pg_catalog.sum(attempt_count), 0)::bigint as attempts,
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd"
         from app.autonomous_sourcing_cycle_personas
         where cycle_id = $1::uuid group by status`,
        [cycleId],
      );
      const batches = await readRows(
        this.#client,
        `select status, pg_catalog.count(*)::bigint as count,
           coalesce(pg_catalog.sum(attempt_count), 0)::bigint as attempts,
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd"
         from app.autonomous_sourcing_judgement_batches
         where cycle_id = $1::uuid group by status`,
        [cycleId],
      );
      const results = await readRows(
        this.#client,
        `select status, pg_catalog.count(*)::bigint as count
         from app.autonomous_sourcing_results
         where first_cycle_id = $1::uuid group by status`,
        [cycleId],
      );
      const effects = await readRows(
        this.#client,
        `select 'outbox' as kind, event_type as type, pg_catalog.count(*)::bigint as count
           from app.outbox_events where created_at >= $1::timestamptz group by event_type
         union all
         select 'job', job_type, pg_catalog.count(*)::bigint
           from app.job_runs where created_at >= $1::timestamptz group by job_type`,
        [text(cycle.roleCreatedAt)],
      );
      const [trialPolicy] = await readRows(
        this.#client,
        `select id::text from app.autonomous_sourcing_policy_versions
         where change_reason = $1::text order by version_number desc limit 1`,
        [trialPolicyReason],
      );
      await this.#client.query("rollback");
      return Object.freeze({
        aiRuns,
        batches,
        cycle,
        effects,
        lookups,
        personas,
        results,
        searches,
        trialPolicyId: optionalText(trialPolicy?.id),
      });
    } catch (error) {
      await this.#client.query("rollback").catch(() => undefined);
      throw error;
    }
  }

  async readBuildReport(buildId: string): Promise<RawBuildReport | null> {
    await this.#begin(true);
    try {
      const [build] = await readRows(
        this.#client,
        `select build_row.role_id::text as "roleId", build_row.status,
           build_row.trigger_kind as "triggerKind",
           build_row.error_code as "errorCode",
           build_row.open_cycle_on_finish as "openCycleOnFinish",
           build_row.cycle_start_outcome as "cycleStartOutcome",
           build_row.opened_cycle_id::text as "openedCycleId",
           build_row.ai_cost_micro_usd as "aiCostMicroUsd",
           build_row.ai_run_id::text as "aiRunId",
           build_row.prompt_version_id::text as "promptVersionId",
           build_row.job_run_id::text as "jobRunId",
           build_row.answer_detail_json as "answerDetail",
           private.autonomous_sourcing_month_spend_micro_usd(build_row.role_id)
             as "roleMonthSpendMicroUsd",
           coalesce(setting_row.monthly_cap_micro_usd,
             (select policy.monthly_role_cap_micro_usd
                from private.current_autonomous_sourcing_policy() as policy))
             as "monthlyCapMicroUsd",
           (select policy.companies_per_cycle
              from private.current_autonomous_sourcing_policy() as policy)
             as "companiesPerCycle"
         from app.autonomous_sourcing_target_list_builds as build_row
         left join app.autonomous_sourcing_settings as setting_row
           on setting_row.role_id = build_row.role_id
         where build_row.id = $1::uuid`,
        [buildId],
      );
      if (build === undefined) {
        await this.#client.query("rollback");
        return null;
      }
      const [job] = await readRows(
        this.#client,
        `select job_row.status::text as status, job_row.error_code as "errorCode",
           job_row.execution_attempt_count as "executionAttempts",
           (select coalesce(pg_catalog.array_agg(key_name order by key_name), '{}')
              from pg_catalog.jsonb_object_keys(job_row.input_json) as key_name)
             as "inputKeys"
         from app.job_runs as job_row
         join app.autonomous_sourcing_target_list_builds as build_row
           on build_row.job_run_id = job_row.id
         where build_row.id = $1::uuid`,
        [buildId],
      );
      const [outbox] = await readRows(
        this.#client,
        `select (select coalesce(pg_catalog.array_agg(key_name order by key_name), '{}')
                  from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_name)
                 as "payloadKeys"
         from app.outbox_events as event_row
         join app.job_runs as job_row on job_row.workflow_outbox_event_id = event_row.id
         join app.autonomous_sourcing_target_list_builds as build_row
           on build_row.job_run_id = job_row.id
         where build_row.id = $1::uuid`,
        [buildId],
      );
      const aiRuns = await readRows(
        this.#client,
        `select model, status::text as status, error_code as "errorCode",
           cost_calculation_status as "costStatus",
           pg_catalog.count(*)::bigint as calls,
           coalesce(pg_catalog.sum(input_token_count), 0)::bigint as "inputTokens",
           coalesce(pg_catalog.sum(output_token_count), 0)::bigint as "outputTokens",
           coalesce(pg_catalog.sum(tool_call_count), 0)::bigint as "toolCalls",
           coalesce(pg_catalog.sum(cost_micro_usd), 0)::bigint as "costMicroUsd"
         from app.ai_runs
         where capability = 'autonomous_sourcing_target_companies'
           and idempotency_key = 'autonomous-sourcing-target-list:' || $1::text
         group by model, status, error_code, cost_calculation_status`,
        [buildId],
      );
      const proposals = await readRows(
        this.#client,
        `select kind, coalesce(confirmation_status, 'none') as "confirmationStatus",
           coalesce(merge_outcome, 'none') as "mergeOutcome",
           coalesce(drop_code, 'none') as "dropCode",
           (target_company_id is not null) as "hasTarget",
           (exclusion_id is not null) as "hasExclusion",
           pg_catalog.count(*)::bigint as count
         from app.autonomous_sourcing_target_proposals
         where build_id = $1::uuid
         group by kind, confirmation_status, merge_outcome, drop_code,
           (target_company_id is not null), (exclusion_id is not null)`,
        [buildId],
      );
      const lookups = await readRows(
        this.#client,
        `select lookup_row.status, pg_catalog.count(*)::bigint as count,
           coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint as "costMicroUsd",
           pg_catalog.count(*) filter (where lookup_row.cost_reported)::bigint as "costReported"
         from app.autonomous_sourcing_company_lookups as lookup_row
         join app.autonomous_sourcing_target_proposals as proposal_row
           on proposal_row.id = lookup_row.proposal_id
          and proposal_row.role_id = lookup_row.role_id
         where proposal_row.build_id = $1::uuid
         group by lookup_row.status`,
        [buildId],
      );
      const [lookupTiming] = await readRows(
        this.#client,
        `with lookup_rows as (
           select lookup_row.proposal_id, lookup_row.dispatched_at
           from app.autonomous_sourcing_company_lookups as lookup_row
           join app.autonomous_sourcing_target_proposals as proposal_row
             on proposal_row.id = lookup_row.proposal_id
            and proposal_row.role_id = lookup_row.role_id
           where proposal_row.build_id = $1::uuid
         ), first_lookup as (
           select pg_catalog.min(dispatched_at) as at from lookup_rows
         )
         select
           (select pg_catalog.max(per_proposal.total) from (
              select pg_catalog.count(*) as total from lookup_rows group by proposal_id
            ) as per_proposal) as "mostLookupsPerProposal",
           (select pg_catalog.min(proposal_row.created_at)
              from app.autonomous_sourcing_target_proposals as proposal_row
              where proposal_row.build_id = $1::uuid) <= (select at from first_lookup)
             as "proposalsSavedBeforeFirstLookup",
           (select run_row.completed_at
              from app.ai_runs as run_row
              join app.autonomous_sourcing_target_list_builds as build_row
                on build_row.ai_run_id = run_row.id
              where build_row.id = $1::uuid
                and run_row.cost_micro_usd is not null) <= (select at from first_lookup)
             as "runSettledBeforeFirstLookup"`,
        [buildId],
      );
      await this.#client.query("rollback");
      return Object.freeze({
        aiRuns,
        build,
        job,
        lookups,
        lookupTiming,
        outbox,
        proposals,
      });
    } catch (error) {
      await this.#client.query("rollback").catch(() => undefined);
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.#client.end();
  }
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function probeReadiness(token: string): Promise<unknown> {
  try {
    const response = await fetch("http://127.0.0.1:3001/api/ready", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(1_500),
    });
    return response.ok ? await response.json() : {};
  } catch {
    return null;
  }
}

function git(arguments_: readonly string[]): string {
  return execFileSync("git", [...arguments_], {
    cwd: localSupabaseIdentity.workdir,
    encoding: "utf8",
  }).trim();
}

export function trackedCodeMatches(commit: string): boolean {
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

const systemDependencies: TrialDependencies = Object.freeze({
  createDatabase: () => new PgTrialDatabase(),
  environmentTexts: async () =>
    Object.freeze({
      root: await readOptionalText(
        path.join(localSupabaseIdentity.workdir, ".env.local"),
      ),
      web: await readOptionalText(
        path.join(localSupabaseIdentity.workdir, "apps", "web", ".env.local"),
      ),
      workflows: await readOptionalText(
        path.join(
          localSupabaseIdentity.workdir,
          "apps",
          "workflows",
          ".env.local",
        ),
      ),
    }),
  prepareSession: () => prepareLocalSupabaseSession(),
  probeReadiness,
  readAgentMemberId: async () =>
    (
      await readAgentSession(
        agentSessionDirectory(localSupabaseIdentity.workdir),
      )
    )?.memberId ?? null,
  readCommit: () => git(["rev-parse", "HEAD"]),
  trackedCodeMatches,
  treeClean: () => git(["status", "--porcelain"]) === "",
  verifyTopology: (runtime: ActiveLocalSupabaseRuntime) =>
    verifyLocalSupabaseTopology(runtime),
});

export async function runAutonomousSourcingTrialCli(
  suppliedArguments: readonly string[],
  dependencies: TrialDependencies = systemDependencies,
  write: (line: string) => void = (line) => console.log(line),
  writeError: (line: string) => void = (line) => console.error(line),
): Promise<number> {
  const command = parseTrialArguments(suppliedArguments);
  if (command === null) {
    writeError(usageMessage);
    return 2;
  }
  try {
    if (command.command === "preview") {
      const preview = await previewTrial(dependencies);
      if (preview === null) {
        writeError(`${failureMessage} Cause: topology_unavailable.`);
        return 1;
      }
      write(JSON.stringify(preview, null, 2));
      return preview.blockers.length === 0 ? 0 : 1;
    }
    if (command.command === "seed") {
      const outcome = await seedTrial(dependencies, command.commit);
      if ("failure" in outcome) {
        writeError(`${failureMessage} Cause: ${outcome.failure}.`);
        return 1;
      }
      write(JSON.stringify(outcome.seeded, null, 2));
      return 0;
    }
    if (command.command === "report-build") {
      const outcome = await reportBuildTrial(dependencies, command.buildId);
      if ("failure" in outcome) {
        writeError(`${failureMessage} Cause: ${outcome.failure}.`);
        return 1;
      }
      write(JSON.stringify(outcome.report, null, 2));
      return 0;
    }
    const outcome = await reportTrial(dependencies, command.cycleId);
    if ("failure" in outcome) {
      writeError(`${failureMessage} Cause: ${outcome.failure}.`);
      return 1;
    }
    write(JSON.stringify(outcome.report, null, 2));
    return 0;
  } catch {
    writeError(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runAutonomousSourcingTrialCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
