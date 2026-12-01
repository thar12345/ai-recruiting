import { pathToFileURL } from "node:url";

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

/**
 * Local lifecycle commands pin exact reviewed versions through topology,
 * schema, identity and content-hash checks. A prompt already activated by a
 * migration is reported as active; selecting one leaves every other unchanged.
 */
export const reviewedLocalPrompts: readonly ReviewedPromptExpectation[] =
  Object.freeze([
    Object.freeze({
      capability: "company_brain_generation",
      id: "a3000000-0000-4000-8000-000000000008",
      model: "gpt-6-astra",
      provider: "openai" as const,
      schemaHash:
        "d7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a",
      templateHash:
        "67b1d11ee41150708cba345235023d60624331e579d3e58ac9c03dde7bc1d164",
      version: 8,
    }),
    Object.freeze({
      capability: "campaign_copy_generation",
      id: "c6000000-0000-4000-8000-000000000002",
      model: "gpt-5.6-luna",
      provider: "openai" as const,
      schemaHash:
        "8d5991f5ea37a1883aa9b23f67cfe1a5e70f0b6167c3e61c8a94b43b4c3ab3e3",
      templateHash:
        "b47bfcb9cc5a605b7215e66d8417be38aed497a6e342749368415c59f4b44da7",
      version: 2,
    }),
    Object.freeze({
      capability: "agent_chat_turn",
      id: "d1000000-0000-4000-8000-000000000012",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "d1874b41b9a5a78e546eb77941bd40a9d6d6bf8b99afa5e3a7f52b1ab5fbefff",
      templateHash:
        "f525899351fd71c9e13eb4869ca1053c1d8e9041718839f9f8d82fca83229d01",
      version: 12,
    }),
    Object.freeze({
      capability: "triage_reply_draft",
      id: "b7000000-0000-4000-8000-000000000003",
      model: "gpt-5.6-luna",
      provider: "openai" as const,
      schemaHash:
        "ab4511614bfbc8e9832f95ad245e9f418a05f5de44241214777b2644a0a5f774",
      templateHash:
        "a9ea8a02c6b7ab39740c8a3471fd099ca57a182b96cf23a18974cf311cbc7d77",
      version: 1,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_persona",
      id: "a6000000-0000-4000-8000-000000000002",
      model: "gpt-5.6-luna",
      provider: "openai" as const,
      schemaHash:
        "ca7e8552eef4ff2fc60915263f4427a9f47917b8a4d103991af85581d67aeede",
      templateHash:
        "20e9758ef4b1e97b5a3c56867e22c1ddfdd4d8d1f2ba764e1e4cfccca466f47a",
      version: 2,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_judgement",
      id: "a7000000-0000-4000-8000-000000000001",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "4c6cb6f72c54974d700fdce34ae7fdc0b5df01e0160e6ad3ae91e19f18b900f5",
      templateHash:
        "41d2884414384274a164db957afce0257ebfa096178dcb71057fde75005a58be",
      version: 1,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_target_companies",
      id: "a8000000-0000-4000-8000-000000000002",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "aac2c56ab8e281cb51a0e306145eb29cda7c1142688d3fdde6492494acd1d7b5",
      templateHash:
        "2ff43e6cc18fd852243aa5a6b09f7fb2470f0b206de10a2c8cc6850bb7a8366c",
      version: 2,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_learning",
      id: "a9000000-0000-4000-8000-000000000002",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "febfd2854b6bc22c9e28f9fc593977fe0efbea0d289d0ab7191e08efaf439784",
      templateHash:
        "ce1ed0fdc1231f8e40e9f3c51894a484df06283e7338b02c30b8e7494733db60",
      version: 2,
    }),
    Object.freeze({
      capability: "market_news_research",
      id: "aa000000-0000-4000-8000-000000000001",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "cec88f2a8c00de9e75e8bc7725192d3f6c256fc657f9547d95242f02beba7775",
      templateHash:
        "0f775ea3a8fbece55fb1c3642f0312c3d9b909ed179971dbfe159a6d34fdeb37",
      version: 1,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_role_personas",
      id: "ac000000-0000-4000-8000-000000000001",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "996b99b76315ffd5f89759c426d710e8439f83dff6db32d99a9610ae8e10b944",
      templateHash:
        "99f9a72c2091b6c1c67ad525977356a4a5f83137dc38a458a53d4828c6c7716b",
      version: 1,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_fit_judge",
      id: "ad000000-0000-4000-8000-000000000001",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "74ec72d943be0c0ae4a49c0be4a0ca005c5c177d7b1d18f934878b838ed7ba91",
      templateHash:
        "32121abea9ccb0426b3348bd8add1b0c3f7d509e9c2fe9d2291e3a0397dfe255",
      version: 1,
    }),
    Object.freeze({
      capability: "autonomous_sourcing_move_read",
      id: "ae000000-0000-4000-8000-000000000001",
      model: "gpt-6-sol",
      provider: "openai" as const,
      schemaHash:
        "a3a32a63a74abc24ec79f22163d2be3111a7267f66ef4f71542776f02774fb21",
      templateHash:
        "200d8143b2e47dcc7feedaa0fb22f5daa7b5062c2a93d6a303a179612eb4067e",
      version: 1,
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
      ? reviewedLocalPrompts
      : ids.map((id) =>
          reviewedLocalPrompts.find((prompt) => prompt.id === id),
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
