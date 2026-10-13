import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  loadProductionTrainingDatasetConfig,
  type ProductionTrainingDatasetConfig,
} from "../../packages/config/src/dataset.js";
import { Client } from "pg";

import {
  trainingDatasetClientConfig,
  type TrainingDatasetClient,
} from "./export-training-dataset.js";
import {
  verifyTrainingDatasetBundle,
  type VerifiedTrainingDatasetBundle,
} from "./manifest.js";

/**
 * Re-verifies a training dataset bundle: the inventory equals the manifest,
 * every file re-hashes to its record, and production evidence names this
 * manifest. A local or dry-run bundle verifies without any connection. With
 * `--check-release`, a production bundle's ledger row is read back through the
 * production dataset login and must match the manifest and evidence.
 */

export const trainingDatasetVerifyFailure =
  "Training dataset bundle verification failed.";
export const trainingDatasetVerifyUsage =
  "Usage: pnpm dataset:production:verify -- <absolute bundle directory> [--check-release]";

export interface TrainingDatasetVerifyDependencies {
  readonly connectProduction: (
    config: ProductionTrainingDatasetConfig,
  ) => Promise<TrainingDatasetClient>;
  readonly loadProductionConfig: () => ProductionTrainingDatasetConfig;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

function fail(): never {
  throw new Error(trainingDatasetVerifyFailure);
}

/** jsonb reorders keys, so documents compare with keys sorted at every depth. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .map(([key, member]) => [key, canonical(member)]),
    );
  }
  return value;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

export const trainingDatasetReleaseRowSql = `select release.id::text as id,
  release.as_of,
  release.source_project_ref,
  release.source_environment,
  release.schema_revision,
  release.code_sha,
  release.projection_version,
  release.evaluator_version,
  release.redaction_version,
  release.consent_policy_rule,
  release.pseudonym_key_id,
  release.selection_json,
  release.row_counts_json
from app.training_dataset_releases as release
where release.manifest_checksum = $1::text`;

interface ReleaseRow {
  readonly as_of: Date;
  readonly code_sha: string;
  readonly consent_policy_rule: string;
  readonly evaluator_version: number;
  readonly id: string;
  readonly projection_version: number;
  readonly pseudonym_key_id: string;
  readonly redaction_version: number;
  readonly row_counts_json: unknown;
  readonly schema_revision: string;
  readonly selection_json: unknown;
  readonly source_environment: string;
  readonly source_project_ref: string;
}

/** The ledger row recorded for this bundle must describe exactly it. */
export async function checkTrainingDatasetRelease(
  bundle: VerifiedTrainingDatasetBundle,
  config: ProductionTrainingDatasetConfig,
  connect: (
    config: ProductionTrainingDatasetConfig,
  ) => Promise<TrainingDatasetClient>,
): Promise<void> {
  const { evidence, manifest } = bundle;
  if (
    manifest.dryRun ||
    evidence === null ||
    manifest.sourceProjectRef !== config.projectRef
  ) {
    fail();
  }
  const client = await connect(config);
  let rows: readonly ReleaseRow[];
  try {
    rows = (
      await client.query<ReleaseRow>(trainingDatasetReleaseRowSql, [
        bundle.manifestChecksum,
      ])
    ).rows;
  } finally {
    await client.end();
  }
  const row = rows[0];
  if (
    rows.length !== 1 ||
    row === undefined ||
    row.id !== evidence.releaseId ||
    !(row.as_of instanceof Date) ||
    row.as_of.toISOString() !== manifest.asOf ||
    row.source_project_ref !== manifest.sourceProjectRef ||
    row.source_environment !== "production" ||
    row.schema_revision !== manifest.schemaRevision ||
    row.code_sha !== manifest.codeSha ||
    row.projection_version !== manifest.projectionVersion ||
    row.evaluator_version !== manifest.evaluatorVersion ||
    row.redaction_version !== manifest.redactionVersion ||
    row.consent_policy_rule !== manifest.consentPolicyRule ||
    row.pseudonym_key_id !== manifest.pseudonymKeyId ||
    !sameJson(row.selection_json, manifest.selection) ||
    !sameJson(row.row_counts_json, manifest.rowCounts)
  ) {
    fail();
  }
}

export async function runTrainingDatasetVerifyCli(
  arguments_: readonly string[],
  dependencies: TrainingDatasetVerifyDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  const root = normalized[0];
  const checkRelease =
    normalized.length === 2 && normalized[1] === "--check-release";
  if (
    root === undefined ||
    !path.isAbsolute(root) ||
    root.includes("\0") ||
    (normalized.length !== 1 && !checkRelease)
  ) {
    dependencies.stderr(trainingDatasetVerifyUsage);
    return 2;
  }
  try {
    const bundle = await verifyTrainingDatasetBundle(root);
    if (checkRelease) {
      await checkTrainingDatasetRelease(
        bundle,
        dependencies.loadProductionConfig(),
        dependencies.connectProduction,
      );
    }
    dependencies.stdout(
      bundle.manifest.dryRun
        ? "Training dataset dry-run bundle verified."
        : "Training dataset bundle verified.",
    );
    dependencies.stdout(`manifest_checksum=${bundle.manifestChecksum}`);
    dependencies.stdout(
      `files=${String(bundle.manifest.files.length)} release_checked=${String(checkRelease)}`,
    );
    return 0;
  } catch {
    dependencies.stderr(trainingDatasetVerifyFailure);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runTrainingDatasetVerifyCli(process.argv.slice(2), {
    connectProduction: async (config) => {
      const client = new Client(trainingDatasetClientConfig(config.datasetUrl));
      try {
        await client.connect();
      } catch (error) {
        await client.end().catch(() => undefined);
        throw error;
      }
      return client;
    },
    loadProductionConfig: loadProductionTrainingDatasetConfig,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
