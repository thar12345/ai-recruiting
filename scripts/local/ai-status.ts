import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  evaluateSchemaCompatibility,
  type DatabaseSchemaState,
} from "../../packages/database/src/schema-compatibility.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  prepareLocalSupabaseSession,
  type ActiveLocalSupabaseRuntime,
  type LocalSupabaseSessionPreparation,
} from "../database/local-supabase-session.js";
import {
  systemLocalSupabaseTopologyDependencies,
  verifyLocalSupabaseTopology,
  type LocalSupabaseTopologyVerification,
} from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";

function expectedPrompt(
  capability: string,
  family: "a2" | "a3" | "a4",
  ordinal: string,
  model: "luna" | "terra",
): readonly [string, string, string] {
  return [
    capability,
    `${family}000000-0000-4000-8000-00000000000${ordinal}`,
    `gpt-5.6-${model}`,
  ];
}

export const localAiPromptExpectations = Object.freeze([
  expectedPrompt("role_brain_generation", "a2", "1", "luna"),
  expectedPrompt("role_brain_weekly_diff", "a2", "2", "luna"),
  expectedPrompt("company_brain_generation", "a3", "1", "luna"),
  expectedPrompt("strategy_generation", "a4", "9", "terra"),
  expectedPrompt("strategy_agent_response", "a4", "7", "terra"),
]);
const aiJobTypes = [
  "generate-role-brain-v1",
  "generate-role-brain-diff-v1",
  "generate-company-brain-v1",
  "generate-strategy-v1",
  "respond-to-strategy-message-v1",
] as const;
const aiEventTypes = [
  "provena/role-brain.generate.requested.v1",
  "provena/role-brain.diff.requested.v1",
  "provena/company-brain.generate.requested.v1",
  "provena/strategy.generate.requested.v1",
  "provena/strategy-agent.respond.requested.v1",
] as const;

// The initial Role Brain seed hashes its raw schema literal. Later prompt seeds
// hash canonical jsonb text, so only that immutable V1 checksum is pinned here.
const roleBrainGenerationSchemaHash =
  "153196663c4799b3fc9543e49ef11cacbd42b11beaa5f1969517caa13593d865";

type Reachability = "reachable" | "unreachable" | "unchecked";
type PromptLifecycle = "active" | "inactive" | "retired";

interface PromptStatus {
  readonly capability: string;
  readonly hash: "match" | "mismatch";
  readonly id: string;
  readonly lifecycle: PromptLifecycle;
  readonly model: string;
}

interface CountStatus {
  readonly count: number;
  readonly label: string;
  readonly oldestAgeSeconds: number | null;
}

export function categorizeLocalAiErrorCode(errorCode: string): string {
  if (/(config|credential|provider_not)/u.test(errorCode)) {
    return "configuration";
  }
  if (/(credit|quota|billing)/u.test(errorCode)) return "credits";
  if (/(^|_)rate(_|$)|thrott/u.test(errorCode)) return "rate_limit";
  if (/(timeout|timed_out)/u.test(errorCode)) return "timeout";
  if (/(invalid|schema|checksum|source)/u.test(errorCode)) {
    return "invalid_output";
  }
  if (/(refus|safety)/u.test(errorCode)) return "refusal";
  if (/(lease|workflow|dispatch|retries)/u.test(errorCode)) return "recovery";
  return "other";
}

interface DatabaseStatus {
  readonly compatibility: "compatible" | "incompatible" | "unavailable";
  readonly currentRevision: string | null;
  readonly minimumRuntimeRevision: string | null;
  readonly prompts: readonly PromptStatus[];
  readonly jobs: readonly CountStatus[];
  readonly outbox: readonly CountStatus[];
  readonly errorCategories: readonly CountStatus[];
}

export interface LocalAiStatus {
  readonly target: "local" | "unsupported";
  readonly ownership: "verified" | "unknown";
  readonly services: Readonly<
    Record<"web" | "workflows" | "inngest", Reachability>
  >;
  readonly configuration: {
    readonly credential:
      "absent" | "blank" | "root_only" | "configured_restart_unknown";
    readonly strategyAgent: "disabled" | "enabled_restart_unknown" | "invalid";
    readonly strategyGeneration:
      "disabled" | "enabled_restart_unknown" | "invalid";
  };
  readonly database: DatabaseStatus;
  readonly blockers: readonly string[];
}

type DatabaseSnapshot = Omit<DatabaseStatus, "compatibility">;

export interface LocalAiStatusDependencies {
  readonly now: () => Date;
  readonly prepareSession: () => LocalSupabaseSessionPreparation;
  readonly probe: (url: string) => Promise<boolean>;
  readonly readDatabase: (now: Date) => Promise<DatabaseSnapshot>;
  readonly readText: (filePath: string) => Promise<string | null>;
  readonly verifyTopology: (
    runtime: ActiveLocalSupabaseRuntime,
  ) => Promise<LocalSupabaseTopologyVerification>;
}

function assignments(contents: string | null): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const line of contents?.split(/\r?\n/u) ?? []) {
    const match = /^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/u.exec(
      line.trim(),
    );
    if (match === null) continue;
    let value = match[2] ?? "";
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result.set(match[1] ?? "", value.trim());
  }
  return result;
}

function switchStatus(
  value: string | undefined,
): "disabled" | "enabled_restart_unknown" | "invalid" {
  return value === "1"
    ? "enabled_restart_unknown"
    : value === undefined || value === ""
      ? "disabled"
      : "invalid";
}

function emptyDatabase(): DatabaseStatus {
  return {
    compatibility: "unavailable",
    currentRevision: null,
    minimumRuntimeRevision: null,
    prompts: [],
    jobs: [],
    outbox: [],
    errorCategories: [],
  };
}

function validateCountRows(value: unknown): readonly CountStatus[] {
  if (!Array.isArray(value)) throw new Error("invalid_status_rows");
  return Object.freeze(
    value.map((row) => {
      if (typeof row !== "object" || row === null)
        throw new Error("invalid_status_row");
      const candidate = row as Record<string, unknown>;
      if (
        typeof candidate.label !== "string" ||
        typeof candidate.count !== "number" ||
        !Number.isSafeInteger(candidate.count) ||
        candidate.count < 0 ||
        (candidate.oldestAgeSeconds !== null &&
          (typeof candidate.oldestAgeSeconds !== "number" ||
            candidate.oldestAgeSeconds < 0))
      )
        throw new Error("invalid_status_row");
      return Object.freeze({
        label: candidate.label,
        count: candidate.count,
        oldestAgeSeconds: candidate.oldestAgeSeconds as number | null,
      });
    }),
  );
}

function aggregateErrorCounts(value: unknown): readonly CountStatus[] {
  if (!Array.isArray(value)) throw new Error("invalid_error_rows");
  const categories = new Map<string, number>();
  for (const row of value) {
    if (typeof row !== "object" || row === null) {
      throw new Error("invalid_error_row");
    }
    const candidate = row as Record<string, unknown>;
    if (
      typeof candidate.errorCode !== "string" ||
      typeof candidate.count !== "number" ||
      !Number.isSafeInteger(candidate.count) ||
      candidate.count < 0
    ) {
      throw new Error("invalid_error_row");
    }
    const category = categorizeLocalAiErrorCode(candidate.errorCode);
    categories.set(category, (categories.get(category) ?? 0) + candidate.count);
  }
  return Object.freeze(
    [...categories.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([label, count]) =>
        Object.freeze({ count, label, oldestAgeSeconds: null }),
      ),
  );
}

function validatePrompts(value: unknown): readonly PromptStatus[] {
  if (!Array.isArray(value)) throw new Error("invalid_prompt_rows");
  return Object.freeze(
    value.map((row) => {
      if (typeof row !== "object" || row === null)
        throw new Error("invalid_prompt_row");
      const candidate = row as Record<string, unknown>;
      const expectation = localAiPromptExpectations.find(
        ([capability]) => capability === candidate.capability,
      );
      const lifecycle = candidate.lifecycle;
      if (
        expectation === undefined ||
        typeof candidate.id !== "string" ||
        typeof candidate.model !== "string" ||
        typeof candidate.hashMatch !== "boolean" ||
        (lifecycle !== "active" &&
          lifecycle !== "inactive" &&
          lifecycle !== "retired")
      )
        throw new Error("invalid_prompt_row");
      return Object.freeze({
        capability: expectation[0],
        id: candidate.id,
        model: candidate.model,
        lifecycle,
        hash: candidate.hashMatch ? "match" : "mismatch",
      });
    }),
  );
}

function blockersFor(
  status: Omit<LocalAiStatus, "blockers">,
): readonly string[] {
  const blockers: string[] = [];
  if (status.target !== "local") blockers.push("unsupported_target");
  if (status.ownership !== "verified") blockers.push("local_ownership_unknown");
  for (const [service, state] of Object.entries(status.services))
    if (state !== "reachable") blockers.push(`${service}_${state}`);
  if (status.configuration.credential !== "configured_restart_unknown")
    blockers.push(`credential_${status.configuration.credential}`);
  if (status.configuration.strategyGeneration !== "enabled_restart_unknown")
    blockers.push(
      `strategy_generation_switch_${status.configuration.strategyGeneration}`,
    );
  if (status.configuration.strategyAgent !== "enabled_restart_unknown")
    blockers.push(
      `strategy_agent_switch_${status.configuration.strategyAgent}`,
    );
  if (status.database.compatibility !== "compatible")
    blockers.push(`database_${status.database.compatibility}`);
  for (const [capability, id, model] of localAiPromptExpectations)
    if (
      !status.database.prompts.some(
        (prompt) =>
          prompt.capability === capability &&
          prompt.id === id &&
          prompt.model === model &&
          prompt.hash === "match" &&
          prompt.lifecycle === "active",
      )
    )
      blockers.push(`${capability}_prompt_not_ready`);
  return Object.freeze(blockers.sort());
}

export async function collectLocalAiStatus(
  dependencies: LocalAiStatusDependencies,
  repositoryRoot = localSupabaseIdentity.workdir,
): Promise<LocalAiStatus> {
  const [rootText, workflowsText] = await Promise.all([
    dependencies.readText(path.join(repositoryRoot, ".env.local")),
    dependencies.readText(
      path.join(repositoryRoot, "apps", "workflows", ".env.local"),
    ),
  ]);
  const root = assignments(rootText);
  const workflows = assignments(workflowsText);
  const targetName = workflows.get("APP_ENV") ?? root.get("APP_ENV") ?? "local";
  const target: LocalAiStatus["target"] =
    targetName === "local" ? "local" : "unsupported";
  const workflowKey = workflows.get("OPENAI_API_KEY");
  const credential =
    workflowKey === undefined
      ? root.get("OPENAI_API_KEY")?.trim()
        ? "root_only"
        : "absent"
      : workflowKey.trim() === ""
        ? "blank"
        : "configured_restart_unknown";
  const configuration = Object.freeze({
    credential,
    strategyGeneration: switchStatus(
      workflows.get("A4_STRATEGY_GENERATION_AI_ENABLED"),
    ),
    strategyAgent: switchStatus(workflows.get("A4_STRATEGY_AGENT_AI_ENABLED")),
  });
  const uncheckedServices = Object.freeze({
    web: "unchecked",
    workflows: "unchecked",
    inngest: "unchecked",
  } as const);
  const base = {
    target,
    ownership: "unknown" as const,
    services: uncheckedServices,
    configuration,
    database: emptyDatabase(),
  };
  if (target !== "local")
    return Object.freeze({ ...base, blockers: blockersFor(base) });

  const prepared = dependencies.prepareSession();
  if (!("session" in prepared))
    return Object.freeze({ ...base, blockers: blockersFor(base) });
  let database = emptyDatabase();
  let services: LocalAiStatus["services"] = uncheckedServices;
  let verified = false;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready")
      throw new Error("topology_not_ready");
    verified = true;
    const [web, workflowsService, inngest] = await Promise.all([
      dependencies.probe("http://127.0.0.1:3000/api/health"),
      dependencies.probe("http://127.0.0.1:3001/api/health"),
      dependencies.probe("http://127.0.0.1:8288"),
    ]);
    services = Object.freeze({
      web: web ? "reachable" : "unreachable",
      workflows: workflowsService ? "reachable" : "unreachable",
      inngest: inngest ? "reachable" : "unreachable",
    });
    const snapshot = await dependencies.readDatabase(dependencies.now());
    const compatibility = evaluateSchemaCompatibility({
      currentRevision: snapshot.currentRevision,
      minimumRuntimeRevision: snapshot.minimumRuntimeRevision,
    }).status;
    database = Object.freeze({ ...snapshot, compatibility });
  } catch {
    // Fixed status categories are returned below; raw filesystem, Docker, HTTP,
    // and database errors never cross this diagnostic boundary.
  }
  const result = {
    target,
    ownership: verified ? ("verified" as const) : ("unknown" as const),
    services,
    configuration,
    database,
  };
  const disposed = prepared.session.dispose();
  const finalResult = disposed
    ? result
    : { ...result, ownership: "unknown" as const };
  return Object.freeze({ ...finalResult, blockers: blockersFor(finalResult) });
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function probe(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(750) })).ok;
  } catch {
    return false;
  }
}

async function readDatabase(now: Date): Promise<DatabaseSnapshot> {
  const client = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 1_000,
    query_timeout: 2_000,
  });
  await client.connect();
  try {
    const schema = await client.query<DatabaseSchemaState>(
      'select pg_catalog.max(revision) as "currentRevision", pg_catalog.max(minimum_runtime_revision) as "minimumRuntimeRevision" from app.schema_revisions',
    );
    const prompts = await client.query(
      "select id::text, capability, model_default as model, case when capability = 'role_brain_generation' then schema_hash = $2 else schema_hash = pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex') end as \"hashMatch\", case when retired_at is not null then 'retired' when activated_at is not null then 'active' else 'inactive' end as lifecycle from app.ai_prompt_versions where id = any($1::uuid[]) order by capability",
      [
        localAiPromptExpectations.map(([, id]) => id),
        roleBrainGenerationSchemaHash,
      ],
    );
    const work = await client.query(
      "with rows as (select 'job'::text as kind, status::text as label, created_at from app.job_runs where job_type = any($1::text[]) union all select 'outbox', status::text, created_at from app.outbox_events where event_type = any($2::text[])) select kind, label, count(*)::int as count, floor(extract(epoch from ($3::timestamptz - min(created_at))))::int as \"oldestAgeSeconds\" from rows group by kind, label order by kind, label",
      [aiJobTypes, aiEventTypes, now.toISOString()],
    );
    const errors = await client.query(
      'select error_code as "errorCode", count(*)::int as count from app.job_runs where job_type = any($1::text[]) and error_code is not null group by error_code order by error_code',
      [aiJobTypes],
    );
    const state = schema.rows[0];
    if (state === undefined) throw new Error("invalid_schema_state");
    return Object.freeze({
      currentRevision: state.currentRevision,
      minimumRuntimeRevision: state.minimumRuntimeRevision,
      prompts: validatePrompts(prompts.rows),
      jobs: validateCountRows(
        work.rows.filter((row: { kind: string }) => row.kind === "job"),
      ),
      outbox: validateCountRows(
        work.rows.filter((row: { kind: string }) => row.kind === "outbox"),
      ),
      errorCategories: aggregateErrorCounts(errors.rows),
    });
  } finally {
    await client.end();
  }
}

const systemDependencies: LocalAiStatusDependencies = Object.freeze({
  now: () => new Date(),
  prepareSession: () => prepareLocalSupabaseSession(),
  probe,
  readDatabase,
  readText: readOptionalText,
  verifyTopology: (runtime: ActiveLocalSupabaseRuntime) =>
    verifyLocalSupabaseTopology(
      runtime,
      systemLocalSupabaseTopologyDependencies,
    ),
});

export async function runLocalAiStatusCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm local:ai:status");
    return 2;
  }
  const status = await collectLocalAiStatus(systemDependencies);
  console.log(JSON.stringify(status, null, 2));
  return status.blockers.length === 0 ? 0 : status.target === "local" ? 1 : 2;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalAiStatusCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
