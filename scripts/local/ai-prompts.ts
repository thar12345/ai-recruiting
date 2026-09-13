import { pathToFileURL } from "node:url";

import { strategyPromptTemplateIsLoadable } from "../../packages/application/src/strategy-prompt-template.js";
import { MAX_SCHEMA_REVISION } from "../../packages/database/src/schema-compatibility.js";
import { Client, type QueryResultRow } from "pg";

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

const confirmation = "--confirm-reviewed-local" as const;
const failureMessage = "Local AI prompt lifecycle was not changed.";
const usageMessage =
  "Usage: pnpm local:ai:prompts -- preview [prompt-id ...] | activate <prompt-id ...> --confirm-reviewed-local";

export type PromptLifecycleMode = "activate" | "preview";
type PromptLifecycle = "active" | "inactive" | "retired";

export interface ReviewedPromptExpectation {
  readonly capability: string;
  readonly id: string;
  readonly model: string;
  readonly provider: "openai";
  readonly schemaHash: string;
  readonly templateHash: string;
  readonly version: number;
}

export const reviewedLocalStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-00000000000f",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e",
      templateHash:
        "cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c",
      version: 9,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000010",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab",
      templateHash:
        "da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b",
      version: 5,
    }),
  ]);

/**
 * Route-aware prompts stay out of the default set, which activates one prompt
 * per capability; they are selected only by explicit id until their acceptance.
 */
export const reviewedRouteStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000011",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0",
      templateHash:
        "db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c",
      version: 10,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000012",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce",
      templateHash:
        "5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b",
      version: 6,
    }),
  ]);

/**
 * Ranked-route prompts are reviewed separately from the named-route set, so
 * activating v10/v6 by id never lets a model propose a ranked route.
 */
export const reviewedRankedRouteStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000013",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95",
      templateHash:
        "ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8",
      version: 11,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000014",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "68d29dd32ce3b00e8b5884058aa76bb37c593950e4bbcc0fcfe47edb7e6bee6f",
      templateHash:
        "4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54",
      version: 7,
    }),
  ]);

/**
 * Company-first route prompts are their own reviewed activation set, so
 * activating v11/v7 by id never lets a model propose a company cohort route.
 */
export const reviewedCompanyCohortRouteStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000015",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
      templateHash:
        "3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a",
      version: 12,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000016",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
      templateHash:
        "9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0",
      version: 8,
    }),
  ]);

/**
 * Search-resolvable criteria and stable cohort bound prompts are their own
 * reviewed activation set, so activating v12/v8 by id never changes criteria
 * phrasing or pool-feedback cohort behaviour.
 */
export const reviewedSearchResolvableStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000017",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
      templateHash:
        "6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1",
      version: 13,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000018",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
      templateHash:
        "46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127",
      version: 9,
    }),
  ]);

/**
 * Anti-pattern coverage and broad cohort template prompts (PRO-203) are their
 * own reviewed activation set, so the String AI re-runs activate v14/v10 by id
 * instead of a manual transaction.
 */
export const reviewedCoverageStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000019",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
      templateHash:
        "4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a",
      version: 14,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000020",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
      templateHash:
        "677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12",
      version: 10,
    }),
  ]);

/**
 * Profile-stated criteria prompts (PRO-210) are their own reviewed activation
 * set, so activating v15/v11 by id never changes v14/v10 behaviour.
 */
export const reviewedProfileStatedStrategyPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "strategy_generation",
      id: "a4000000-0000-4000-8000-000000000021",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
      templateHash:
        "f123379f7ee42e37224a705e39dcc6a13e450ca350d07b3b5ce1fb4d31fc6159",
      version: 15,
    }),
    Object.freeze({
      capability: "strategy_agent_response",
      id: "a4000000-0000-4000-8000-000000000022",
      model: "gpt-5.6-terra",
      provider: "openai" as const,
      schemaHash:
        "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
      templateHash:
        "fe2b1ec1f95293596713056ba1512179617f2ac84b629b3cf00aef35b30a7264",
      version: 11,
    }),
  ]);

interface PromptDatabaseRow extends QueryResultRow {
  readonly capability: string;
  readonly id: string;
  readonly lifecycle: PromptLifecycle;
  readonly model: string;
  readonly provider: string;
  readonly schemaHash: string;
  readonly schemaJsonHash: string;
  readonly template: string;
  readonly templateHash: string;
  readonly version: number;
}

export interface PromptLifecyclePlan {
  readonly action: "activate" | "already_active";
  readonly capability: string;
  readonly promptId: string;
  readonly retirePromptIds: readonly string[];
}

export type PromptLifecycleResult =
  | {
      readonly failure:
        | "cleanup_failed"
        | "completion_unknown"
        | "database_unavailable"
        | "local_ownership_lost"
        | "prompt_mismatch"
        | "prompt_template_unloadable"
        | "schema_mismatch"
        | "topology_unavailable"
        | "transaction_failed";
    }
  | {
      readonly mode: PromptLifecycleMode;
      readonly plans: readonly PromptLifecyclePlan[];
      readonly schemaRevision: string;
      readonly state: "activated" | "previewed";
    };

export interface PromptLifecycleRepository {
  readonly activate: (promptIds: readonly string[]) => Promise<boolean>;
  readonly begin: (readOnly: boolean) => Promise<void>;
  readonly close: () => Promise<void>;
  readonly commit: () => Promise<void>;
  readonly loadPrompts: (
    capabilities: readonly string[],
    lockRows: boolean,
  ) => Promise<readonly unknown[]>;
  readonly readSchemaRevision: () => Promise<unknown>;
  readonly retire: (promptIds: readonly string[]) => Promise<boolean>;
  readonly rollback: () => Promise<void>;
}

export interface LocalPromptLifecycleDependencies {
  readonly createRepository: () => PromptLifecycleRepository;
  readonly prepareSession: () => LocalSupabaseSessionPreparation;
  readonly verifyTopology: (
    runtime: ActiveLocalSupabaseRuntime,
  ) => Promise<LocalSupabaseTopologyVerification>;
}

function failed(
  failure: Extract<PromptLifecycleResult, { failure: string }>["failure"],
): PromptLifecycleResult {
  return Object.freeze({ failure });
}

function isPromptRow(value: unknown): value is PromptDatabaseRow {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.capability === "string" &&
    typeof row.version === "number" &&
    Number.isSafeInteger(row.version) &&
    typeof row.provider === "string" &&
    typeof row.model === "string" &&
    typeof row.schemaHash === "string" &&
    typeof row.schemaJsonHash === "string" &&
    typeof row.template === "string" &&
    typeof row.templateHash === "string" &&
    (row.lifecycle === "active" ||
      row.lifecycle === "inactive" ||
      row.lifecycle === "retired")
  );
}

export function planReviewedPromptLifecycle(
  suppliedRows: readonly unknown[],
  expectations: readonly ReviewedPromptExpectation[],
): readonly PromptLifecyclePlan[] | null {
  if (
    expectations.length === 0 ||
    new Set(expectations.map((prompt) => prompt.id)).size !==
      expectations.length ||
    new Set(expectations.map((prompt) => prompt.capability)).size !==
      expectations.length ||
    !suppliedRows.every(isPromptRow)
  ) {
    return null;
  }
  const rows = suppliedRows;
  const plans: PromptLifecyclePlan[] = [];
  for (const expected of expectations) {
    const prompt = rows.find((row) => row.id === expected.id);
    if (
      prompt === undefined ||
      prompt.capability !== expected.capability ||
      prompt.version !== expected.version ||
      prompt.provider !== expected.provider ||
      prompt.model !== expected.model ||
      prompt.schemaHash !== expected.schemaHash ||
      prompt.schemaJsonHash !== expected.schemaHash ||
      prompt.templateHash !== expected.templateHash ||
      prompt.lifecycle === "retired"
    ) {
      return null;
    }
    const active = rows.filter(
      (row) =>
        row.capability === expected.capability && row.lifecycle === "active",
    );
    if (
      (prompt.lifecycle === "active" &&
        (active.length !== 1 || active[0]?.id !== expected.id)) ||
      (prompt.lifecycle === "inactive" && active.length > 1)
    ) {
      return null;
    }
    plans.push(
      Object.freeze({
        action: prompt.lifecycle === "active" ? "already_active" : "activate",
        capability: expected.capability,
        promptId: expected.id,
        retirePromptIds: Object.freeze(
          active.map((row) => row.id).filter((id) => id !== expected.id),
        ),
      }),
    );
  }
  return Object.freeze(plans);
}

/**
 * A reviewed prompt hash pins the template bytes, not whether a worker can
 * claim them: generation v15 was reviewed and activated with a template its
 * input loader refused. Each selected template must pass that loader rule.
 */
export function reviewedPromptTemplatesLoad(
  suppliedRows: readonly unknown[],
  expectations: readonly ReviewedPromptExpectation[],
): boolean {
  return expectations.every((expected) => {
    const prompt = suppliedRows
      .filter(isPromptRow)
      .find((row) => row.id === expected.id);
    return (
      prompt !== undefined && strategyPromptTemplateIsLoadable(prompt.template)
    );
  });
}

export async function runPromptLifecycleTransaction(
  mode: PromptLifecycleMode,
  expectations: readonly ReviewedPromptExpectation[],
  confirmLocalOwnership: () => Promise<boolean>,
  createRepository: () => PromptLifecycleRepository,
): Promise<PromptLifecycleResult> {
  let repository: PromptLifecycleRepository;
  try {
    repository = createRepository();
  } catch {
    return failed("database_unavailable");
  }
  let began = false;
  let commitAttempted = false;
  let committed = false;
  let result: PromptLifecycleResult = failed("transaction_failed");
  try {
    await repository.begin(mode === "preview");
    began = true;
    const revision = await repository.readSchemaRevision();
    if (revision !== MAX_SCHEMA_REVISION) {
      result = failed("schema_mismatch");
      throw new Error(failureMessage);
    }
    const rows = await repository.loadPrompts(
      expectations.map((prompt) => prompt.capability),
      mode === "activate",
    );
    const plans = planReviewedPromptLifecycle(rows, expectations);
    if (plans === null) {
      result = failed("prompt_mismatch");
      throw new Error(failureMessage);
    }
    if (!reviewedPromptTemplatesLoad(rows, expectations)) {
      result = failed("prompt_template_unloadable");
      throw new Error(failureMessage);
    }
    if (mode === "activate") {
      const retired = plans.flatMap((plan) => plan.retirePromptIds);
      const activated = plans
        .filter((plan) => plan.action === "activate")
        .map((plan) => plan.promptId);
      if (
        !(await repository.retire(retired)) ||
        !(await repository.activate(activated))
      ) {
        throw new Error(failureMessage);
      }
    }
    if (!(await confirmLocalOwnership())) {
      result = failed("local_ownership_lost");
      throw new Error(failureMessage);
    }
    commitAttempted = true;
    await repository.commit();
    committed = true;
    result = Object.freeze({
      mode,
      plans,
      schemaRevision: revision,
      state: mode === "activate" ? "activated" : "previewed",
    });
  } catch {
    if (commitAttempted) result = failed("completion_unknown");
    if (began && !committed) {
      try {
        await repository.rollback();
      } catch {
        result = failed("completion_unknown");
      }
    }
  }
  try {
    await repository.close();
  } catch {
    return failed(committed ? "completion_unknown" : "cleanup_failed");
  }
  return result;
}

class PgPromptLifecycleRepository implements PromptLifecycleRepository {
  readonly #client: Client;
  readonly #savepoint: boolean;

  constructor(heldTransactionClient?: Client) {
    this.#client =
      heldTransactionClient ??
      new Client({
        application_name: "provena_local_ai_prompt_lifecycle",
        connectionString: resolveLocalDatabaseConnectionUrl(),
        connectionTimeoutMillis: 10_000,
        query_timeout: 30_000,
      });
    this.#savepoint = heldTransactionClient !== undefined;
  }

  async begin(readOnly: boolean): Promise<void> {
    if (this.#savepoint) {
      if (readOnly) throw new Error(failureMessage);
      await this.#client.query("savepoint provena_prompt_lifecycle");
    } else {
      await this.#client.connect();
      await this.#client.query(
        readOnly
          ? "begin isolation level repeatable read read only"
          : "begin isolation level serializable",
      );
    }
    await this.#client.query("set local role provena_migrator");
    await this.#client.query("set local lock_timeout = '1s'");
    await this.#client.query("set local statement_timeout = '30s'");
  }

  async readSchemaRevision(): Promise<unknown> {
    const result = await this.#client.query<{
      readonly revision: string | null;
    }>("select pg_catalog.max(revision) as revision from app.schema_revisions");
    return result.rows.length === 1 ? result.rows[0]?.revision : null;
  }

  async loadPrompts(
    capabilities: readonly string[],
    lockRows: boolean,
  ): Promise<readonly unknown[]> {
    const result = await this.#client.query<PromptDatabaseRow>(
      `select id::text,capability,version_number as version,provider,
         model_default as model,schema_hash as "schemaHash",
         pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text,'UTF8'),'sha256'),'hex') as "schemaJsonHash",
         prompt_template as template,
         pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') as "templateHash",
         case when retired_at is not null then 'retired'
              when activated_at is not null then 'active' else 'inactive' end as lifecycle
       from app.ai_prompt_versions where capability=any($1::text[])
       order by capability,version_number${lockRows ? " for update" : ""}`,
      [capabilities],
    );
    return result.rows;
  }

  async retire(promptIds: readonly string[]): Promise<boolean> {
    if (promptIds.length === 0) return true;
    const result = await this.#client.query(
      `update app.ai_prompt_versions
       set retired_at=pg_catalog.transaction_timestamp()
       where id=any($1::uuid[]) and activated_at is not null and retired_at is null`,
      [promptIds],
    );
    return result.rowCount === promptIds.length;
  }

  async activate(promptIds: readonly string[]): Promise<boolean> {
    if (promptIds.length === 0) return true;
    const result = await this.#client.query(
      `update app.ai_prompt_versions
       set activated_at=pg_catalog.transaction_timestamp()
       where id=any($1::uuid[]) and activated_at is null and retired_at is null`,
      [promptIds],
    );
    return result.rowCount === promptIds.length;
  }

  async commit(): Promise<void> {
    await this.#client.query(
      this.#savepoint ? "release savepoint provena_prompt_lifecycle" : "commit",
    );
  }

  async rollback(): Promise<void> {
    await this.#client.query(
      this.#savepoint
        ? "rollback to savepoint provena_prompt_lifecycle"
        : "rollback",
    );
  }

  async close(): Promise<void> {
    if (!this.#savepoint) await this.#client.end();
  }
}

export function createLocalPromptLifecycleRepository(): PromptLifecycleRepository {
  return new PgPromptLifecycleRepository();
}

export function createLocalPromptLifecycleSavepointRepository(
  heldTransactionClient: Client,
): PromptLifecycleRepository {
  return new PgPromptLifecycleRepository(heldTransactionClient);
}

const systemDependencies: LocalPromptLifecycleDependencies = Object.freeze({
  createRepository: () => createLocalPromptLifecycleRepository(),
  prepareSession: () => prepareLocalSupabaseSession(),
  verifyTopology: (runtime: ActiveLocalSupabaseRuntime) =>
    verifyLocalSupabaseTopology(runtime),
});

export async function manageReviewedLocalPrompts(
  mode: PromptLifecycleMode,
  expectations: readonly ReviewedPromptExpectation[],
  dependencies: LocalPromptLifecycleDependencies = systemDependencies,
): Promise<PromptLifecycleResult> {
  const prepared = dependencies.prepareSession();
  if (!("session" in prepared)) return failed("topology_unavailable");
  let result: PromptLifecycleResult;
  try {
    const topology = await dependencies.verifyTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      result = failed("topology_unavailable");
    } else {
      result = await runPromptLifecycleTransaction(
        mode,
        expectations,
        async () => {
          const current = await dependencies.verifyTopology(
            prepared.session.runtime,
          );
          return "state" in current && current.state === "ready";
        },
        dependencies.createRepository,
      );
    }
  } catch {
    result = failed("topology_unavailable");
  }
  return prepared.session.dispose() ? result : failed("cleanup_failed");
}

export function selectReviewedLocalPrompts(arguments_: readonly string[]): {
  readonly expectations: readonly ReviewedPromptExpectation[];
  readonly mode: PromptLifecycleMode;
} | null {
  const [mode, ...supplied] =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  if (mode !== "preview" && mode !== "activate") return null;
  if (
    (mode === "activate" && supplied.at(-1) !== confirmation) ||
    (mode === "preview" && supplied.includes(confirmation))
  )
    return null;
  const ids = mode === "activate" ? supplied.slice(0, -1) : supplied;
  if (mode === "activate" && ids.length === 0) return null;
  const selected =
    ids.length === 0
      ? reviewedLocalStrategyPrompts
      : ids.map((id) =>
          [
            ...reviewedLocalStrategyPrompts,
            ...reviewedRouteStrategyPrompts,
            ...reviewedRankedRouteStrategyPrompts,
            ...reviewedCompanyCohortRouteStrategyPrompts,
            ...reviewedSearchResolvableStrategyPrompts,
            ...reviewedCoverageStrategyPrompts,
            ...reviewedProfileStatedStrategyPrompts,
          ].find((prompt) => prompt.id === id),
        );
  if (
    selected.some((prompt) => prompt === undefined) ||
    new Set(ids).size !== ids.length
  ) {
    return null;
  }
  const expectations = selected.filter(
    (prompt): prompt is ReviewedPromptExpectation => prompt !== undefined,
  );
  return Object.freeze({
    expectations: Object.freeze(expectations),
    mode,
  });
}

export async function runLocalAiPromptsCli(
  arguments_: readonly string[],
): Promise<number> {
  const command = selectReviewedLocalPrompts(arguments_);
  if (command === null) {
    console.error(usageMessage);
    return 2;
  }
  const result = await manageReviewedLocalPrompts(
    command.mode,
    command.expectations,
  );
  if ("failure" in result) {
    console.error(`${failureMessage} Cause: ${result.failure}.`);
    return 1;
  }
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalAiPromptsCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
