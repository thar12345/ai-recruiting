import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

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

// One budgeted local cycle on synthetic Roles, run before the persona and judge
// prompts are switched on anywhere else. The cycle itself is started from the
// web app by the synthetic Member, so the request door, the outbox, the workers
// and the provider adapters all run as they do in production; this script only
// checks the stack is safe, seeds one Role under tight caps, and reads back what
// the cycle cost and called. It never calls a provider and never prints a name,
// a profile, a URL or a key.

const confirmation = "--confirm-reviewed-pro-638" as const;
const failureMessage = "The autonomous sourcing trial did not complete.";
const usageMessage =
  "Usage: pnpm local:autonomous-sourcing:trial -- [preview] | seed --confirm-reviewed-pro-638 <commit> | report <cycle-id>";
const commitPattern = /^[0-9a-f]{40}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const trialPolicyReason = "Local trial caps" as const;
export const trialOwnerBudgetMicroUsd = 20_000_000;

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

/** The most attempts the persona and judge doors allow one company or batch. */
export const maximumAttemptsPerCall = 2;
/** The row cap the judge stage plans its batches with. */
export const judgementBatchRowCap = 8;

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
  "run-autonomous-sourcing-cycle-v1",
]);

export type TrialCommand =
  | { readonly command: "preview" }
  | { readonly command: "report"; readonly cycleId: string }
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
  return null;
}

export interface TrialReserves {
  readonly exaLookupMicroUsd: number;
  readonly exaSearchMicroUsd: number;
  readonly judgeAttemptMicroUsd: number;
  readonly personaAttemptMicroUsd: number;
}

export interface TrialWorstCase {
  readonly exaMicroUsd: number;
  readonly judgeMicroUsd: number;
  readonly personaMicroUsd: number;
  readonly totalMicroUsd: number;
}

/**
 * What the cycle can spend if every call is charged at its reserve, the most the
 * doors let it count. One lookup and one search per company; every attempt of the
 * persona and the judge charged in full; the judge batches filled to their row
 * cap. Actual costs are read back from the database afterwards.
 */
export function trialWorstCase(
  caps: TrialCaps,
  reserves: TrialReserves,
): TrialWorstCase {
  const exaMicroUsd =
    caps.companiesPerCycle *
    (reserves.exaLookupMicroUsd + reserves.exaSearchMicroUsd);
  const personaMicroUsd =
    caps.companiesPerCycle *
    maximumAttemptsPerCall *
    reserves.personaAttemptMicroUsd;
  const batches = Math.ceil(
    (caps.companiesPerCycle * caps.profilesPerCompany) / judgementBatchRowCap,
  );
  const judgeMicroUsd =
    batches * maximumAttemptsPerCall * reserves.judgeAttemptMicroUsd;
  return Object.freeze({
    exaMicroUsd,
    judgeMicroUsd,
    personaMicroUsd,
    totalMicroUsd: exaMicroUsd + personaMicroUsd + judgeMicroUsd,
  });
}

/** The worst case stays under the cycle cap, then the Role-month cap, then the budget. */
export function trialCapsAreOrdered(
  caps: TrialCaps,
  worstCase: TrialWorstCase,
): boolean {
  return (
    worstCase.totalMicroUsd < caps.cycleCapMicroUsd &&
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
  "autonomous_sourcing_persona",
  "autonomous_sourcing_judgement",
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

export interface TrialDatabase {
  readonly close: () => Promise<void>;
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
           private.autonomous_sourcing_persona_reserve_micro_usd() as "persona",
           private.autonomous_sourcing_judgement_reserve_micro_usd() as "judge"`,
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
          exaLookupMicroUsd: integer(counts.exaLookup),
          exaSearchMicroUsd: integer(counts.exaSearch),
          judgeAttemptMicroUsd: integer(counts.judge),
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
           content_checksum, section_coverage_json, created_by_member_id
         ) values ($1::uuid, 1, 'human_edit'::app.brain_version_source, 1,
           'autonomous-sourcing-trial', '{}'::jsonb, $2::uuid)
         returning id::text`,
        [text(roleBrain?.id), memberId],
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
      const [policy] = await readRows(
        this.#client,
        `insert into app.autonomous_sourcing_policy_versions (
           version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
           profiles_per_company, companies_per_cycle, created_by_member_id, change_reason
         ) select pg_catalog.max(version_number) + 1, 'operator', $1::bigint, $2::bigint,
             $3::smallint, $4::smallint, $5::uuid, $6::text
           from app.autonomous_sourcing_policy_versions
         returning id::text`,
        [
          trialCaps.cycleCapMicroUsd,
          trialCaps.monthlyRoleCapMicroUsd,
          trialCaps.profilesPerCompany,
          trialCaps.companiesPerCycle,
          memberId,
          trialPolicyReason,
        ],
      );
      await this.#client.query(
        `insert into app.autonomous_sourcing_settings (
           role_id, enabled, monthly_cap_micro_usd, enabled_changed_by_member_id,
           enabled_changed_at, lock_version
         ) values ($1::uuid, true, $2::bigint, $3::uuid, pg_catalog.now(), 1)`,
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
