import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, constants, lstat, open } from "node:fs/promises";
import path from "node:path";

import { Client, type QueryResultRow } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import {
  systemLocalSupabaseTopologyDependencies,
  verifyLocalSupabaseTopology,
} from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import type {
  SourcingCanaryPhase,
  SourcingCanaryPreflight,
} from "./sourcing-canary-core.js";

/**
 * F14 (PRO-264). The database/topology/credential preflight `sourcing-canary.ts`
 * drives before it ever touches a provider -- parallel to
 * `ai-account-canary-system.ts`, querying two prompt capabilities
 * (`sourcing_chat_turn`, `sourcing_profile_judgement`) instead of three.
 *
 * Unlike A14/A15's long-stable Role/Company Brain prompts, `sourcing_chat_turn`
 * has already gone through eight reviewed retire-then-activate prompt
 * migrations (F4 through F12) by the time this canary was written, with more
 * expected as later features land. A fixed expected id/hash literal here
 * would go stale on the very next one and would permanently block a
 * correctly configured run behind `prompt_mismatch` until this file was
 * hand-edited. This module therefore verifies only the shape every
 * `app.ai_prompt_versions` row must satisfy -- exactly one current, activated,
 * non-retired row per required capability -- and pins (echoes back into the
 * CLI's own report and the evidence file) whatever that row's id, version
 * and content hashes currently are, rather than asserting a literal this
 * repo has no reviewed process to keep in sync with the next prompt
 * migration.
 */

const promptCapabilities = Object.freeze([
  "sourcing_chat_turn",
  "sourcing_profile_judgement",
] as const);

export type SourcingCanaryPromptCapability =
  (typeof promptCapabilities)[number];

/** One active prompt row this canary read, in full: `outputSchema` and
 * `promptTemplate` are what a claim needs to drive the real agent/judge;
 * neither ever leaves this process in the CLI report or evidence file --
 * only `sourcingCanaryPromptPins`'s bounded projection does. */
export type SourcingCanaryPromptRow = Readonly<{
  capability: SourcingCanaryPromptCapability;
  id: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  /** The prompt row's own stored reasoning effort (S1, PRO-300): `medium`
   * for the active chat v12 and judge v2 rows. Null only for a row that
   * predates the column; the adapters then fall back to `low`, so a canary
   * must forward exactly this value to send production's request. */
  reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
  schemaHash: string;
  templateHash: string;
  version: number;
}>;

/** The bounded, content-free subset of a prompt row the CLI's own JSON
 * report and evidence file may carry -- never the template or schema body. */
export type SourcingCanaryPromptPin = Readonly<{
  capability: SourcingCanaryPromptCapability;
  id: string;
  model: string;
  reasoningEffort: SourcingCanaryPromptRow["reasoningEffort"];
  schemaHash: string;
  templateHash: string;
  version: number;
}>;

export type SourcingCanaryContext = Readonly<{
  crustApiKey: string;
  openAiApiKey: string;
  profileJudgementPrompt: SourcingCanaryPromptRow;
  turnPrompt: SourcingCanaryPromptRow;
}>;

/** Echoes back exactly which prompt id/version/hashes a run actually used --
 * the point of "pinned" for this cohort (see the module doc comment): a
 * record of what ran, not an assertion of what this repo expected to run. */
export function sourcingCanaryPromptPins(
  context: SourcingCanaryContext,
): readonly SourcingCanaryPromptPin[] {
  return [context.turnPrompt, context.profileJudgementPrompt].map((row) =>
    Object.freeze({
      capability: row.capability,
      id: row.id,
      model: row.model,
      reasoningEffort: row.reasoningEffort,
      schemaHash: row.schemaHash,
      templateHash: row.templateHash,
      version: row.version,
    }),
  );
}

export const localSourcingCanaryEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_SOURCING_CANARY_EVIDENCE.json",
);

export const localSourcingCanaryContinuationEvidencePath = path.join(
  localSupabaseIdentity.workdir,
  "docs",
  "LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json",
);

/** The first live attempt (2026-09-29): it failed at `simple_turn` on an
 * OpenAI strict-schema rejection, with no tokens or credits spent, and left
 * this file behind, which consumed `execute`'s one-shot guard. The
 * continuation phase is pinned to exactly these bytes, so it can only ever
 * follow that recorded failure. */
export const localSourcingCanaryPredecessorEvidenceRepoPath =
  "docs/LOCAL_SOURCING_CANARY_EVIDENCE.json";
export const localSourcingCanaryPredecessorEvidenceSha256 =
  "baa48cff16c67c6943a3ce92c45cb3a2bd223150efc7a5fdc9805a6de462914c";

const maximumPredecessorEvidenceBytes = 256 * 1_024;

/**
 * Whether `evidencePath` is a regular, single-link, non-symlink file whose
 * bytes hash to `expectedSha256`, parse as a `local-sourcing-canary-v1`
 * report and record status `failed`. A passed, running, blocked or altered
 * predecessor never authorizes a continuation.
 */
export async function failedPredecessorEvidenceVerified(
  evidencePath: string,
  expectedSha256: string,
): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const initial = await lstat(evidencePath);
    if (
      !initial.isFile() ||
      initial.isSymbolicLink() ||
      initial.nlink !== 1 ||
      initial.size > maximumPredecessorEvidenceBytes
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
      opened.nlink !== 1 ||
      initial.dev !== opened.dev ||
      initial.ino !== opened.ino
    ) {
      return false;
    }
    const contents = await handle.readFile();
    if (
      createHash("sha256").update(contents).digest("hex") !== expectedSha256
    ) {
      return false;
    }
    const parsed: unknown = JSON.parse(contents.toString("utf8"));
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { formatVersion?: unknown }).formatVersion ===
        "local-sourcing-canary-v1" &&
      (parsed as { status?: unknown }).status === "failed"
    );
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

const sourcingCanaryJobTypes = Object.freeze([
  "respond-sourcing-chat-v1",
  "execute-sourcing-run-v1",
  "execute-sourcing-scan-v1",
  "rescore-sourcing-run-v1",
  "evaluate-sourcing-run-v1",
] as const);
const sourcingCanaryEventTypes = Object.freeze([
  "provena/sourcing-chat.turn.requested.v1",
  "provena/sourcing-run.requested.v1",
  "provena/sourcing-scan.requested.v1",
  "provena/sourcing-run.rescore.requested.v1",
  "provena/sourcing-run.evaluation.requested.v1",
] as const);

function isPromptRow(
  row: QueryResultRow,
): row is QueryResultRow & SourcingCanaryPromptRow {
  return (
    typeof row.id === "string" &&
    (row.capability === "sourcing_chat_turn" ||
      row.capability === "sourcing_profile_judgement") &&
    typeof row.model === "string" &&
    typeof row.promptTemplate === "string" &&
    (row.reasoningEffort === null ||
      row.reasoningEffort === "high" ||
      row.reasoningEffort === "low" ||
      row.reasoningEffort === "medium" ||
      row.reasoningEffort === "minimal") &&
    typeof row.schemaHash === "string" &&
    typeof row.templateHash === "string" &&
    typeof row.version === "number" &&
    Number.isSafeInteger(row.version) &&
    row.version > 0
  );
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

export type SourcingCanaryPreflightResult = SourcingCanaryPreflight &
  Readonly<{ context?: SourcingCanaryContext }>;

export async function collectSourcingCanaryPreflight(
  expectedCommit: string,
  phase: SourcingCanaryPhase = "initial",
): Promise<SourcingCanaryPreflightResult> {
  const failed = (): SourcingCanaryPreflightResult => ({
    backlogCount: -1,
    commit: "unknown",
    commitMatches: false,
    crustCredentialVerified: false,
    openAiCredentialVerified: false,
    pinnedModels: [],
    predecessorVerified: false,
    priorExecution: false,
    promptsVerified: false,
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
      `select capability, id::text, model_default as model,
              prompt_template as "promptTemplate",
              output_schema_json as "outputSchema",
              reasoning_effort as "reasoningEffort",
              pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex') as "schemaHash",
              pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template, 'UTF8'), 'sha256'), 'hex') as "templateHash",
              version_number as version
       from app.ai_prompt_versions
       where capability = any($1::text[])
         and activated_at is not null
         and retired_at is null`,
      [promptCapabilities],
    );
    const backlogResult = await client.query<{ count: number }>(
      `select (select count(*)::int from app.job_runs where job_type = any($1::text[]) and status in ('pending','processing')) + (select count(*)::int from app.outbox_events where event_type = any($2::text[]) and status in ('pending','processing')) as count`,
      [sourcingCanaryJobTypes, sourcingCanaryEventTypes],
    );
    const count = backlogResult.rows[0]?.count;
    const backlogCount =
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0
        ? count
        : -1;

    const rows = promptResult.rows.filter(isPromptRow);
    const turnPrompt = rows.find(
      (row) => row.capability === "sourcing_chat_turn",
    );
    const profileJudgementPrompt = rows.find(
      (row) => row.capability === "sourcing_profile_judgement",
    );
    const promptsVerified =
      rows.length === promptCapabilities.length &&
      turnPrompt !== undefined &&
      profileJudgementPrompt !== undefined;

    const targetVerified =
      "state" in topology &&
      topology.state === "ready" &&
      consumersStopped &&
      trackedCodeMatches(expectedCommit);

    const [priorExecutionFound, predecessorVerified] = await Promise.all([
      priorEvidence(
        phase === "continuation"
          ? localSourcingCanaryContinuationEvidencePath
          : localSourcingCanaryEvidencePath,
      ),
      phase === "continuation"
        ? failedPredecessorEvidenceVerified(
            localSourcingCanaryEvidencePath,
            localSourcingCanaryPredecessorEvidenceSha256,
          )
        : Promise.resolve(true),
    ]);

    const safeForCredential =
      targetVerified &&
      commit === expectedCommit &&
      backlogCount === 0 &&
      promptsVerified &&
      predecessorVerified &&
      !priorExecutionFound;

    let openAiApiKey: string | undefined;
    let crustApiKey: string | undefined;
    if (safeForCredential) {
      try {
        openAiApiKey = await readLocalAiCanaryCredential();
      } catch {
        // The public result retains only the fixed blocker.
      }
      // Dynamic: `crust-probe.ts` begins with `import "server-only"`, which
      // throws unconditionally outside `--conditions=react-server`; this
      // door is reached only once every other blocker has already cleared,
      // mirroring `sourcing-chat-eval-record.ts`'s own read.
      const { loadCrustProbeConfig } =
        await import("@provena/config/crust-probe");
      crustApiKey = loadCrustProbeConfig().apiKey;
    }

    const context: SourcingCanaryContext | undefined =
      openAiApiKey !== undefined &&
      crustApiKey !== undefined &&
      turnPrompt !== undefined &&
      profileJudgementPrompt !== undefined
        ? Object.freeze({
            crustApiKey,
            openAiApiKey,
            profileJudgementPrompt,
            turnPrompt,
          })
        : undefined;

    return {
      backlogCount,
      commit,
      commitMatches: commit === expectedCommit,
      ...(context === undefined ? {} : { context }),
      crustCredentialVerified: crustApiKey !== undefined,
      openAiCredentialVerified: openAiApiKey !== undefined,
      pinnedModels: rows.map((row) => row.model),
      predecessorVerified,
      priorExecution: priorExecutionFound,
      promptsVerified,
      targetVerified,
    };
  } catch {
    return failed();
  } finally {
    await client?.end().catch(() => undefined);
    prepared.session.dispose();
  }
}
