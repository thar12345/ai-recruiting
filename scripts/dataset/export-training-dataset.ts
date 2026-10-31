import { spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  loadProductionTrainingDatasetConfig,
  productionTrainingDatasetProjectRef,
  type ProductionTrainingDatasetConfig,
} from "../../packages/config/src/dataset.js";
import {
  sourcingChecklistEvaluatorVersion,
  sourcingJudgeProfileProjectionVersion,
} from "@provena/contracts";
import {
  createTrainingDatasetPseudonymizer,
  trainingDatasetRedactionVersion,
} from "@provena/domain";
import { Client, type ClientConfig } from "pg";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { verifiedPostgresConnection } from "@provena/database/transport-security";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import {
  TrainingDatasetProjectionMismatch,
  buildTrainingDatasetRelease,
  trainingDatasetAcceptedProjectionVersions,
} from "./build-release.js";
import {
  readDatasetColumnInventory,
  readTrainingDatasetColumnClassification,
  verifyTrainingDatasetColumnClassification,
  type TrainingDatasetColumnClassification,
} from "./classification.js";
import {
  decideTrainingDatasetConsent,
  trainingDatasetConsentPolicyRule,
} from "./consent.js";
import {
  requireTrainingDatasetExportSignOff,
  trainingDatasetExportSignOff,
  type TrainingDatasetExportSignOff,
} from "./export-sign-off.js";
import {
  serializeTrainingDatasetManifest,
  trainingDatasetEvidencePath,
  trainingDatasetManifestChecksum,
  trainingDatasetManifestPath,
  verifyTrainingDatasetBundle,
  writeJsonl,
  writeTrainingDatasetJson,
  type TrainingDatasetEvidence,
  type TrainingDatasetManifest,
} from "./manifest.js";
import {
  trainingDatasetDryRunPseudonymKey,
  trainingDatasetHmac,
  trainingDatasetKeyId,
} from "./pseudonym-key.js";
import {
  compareSelectionWithLineage,
  lineageParityHolds,
  readLineageDecisionIds,
  readTrainingDatasetSource,
  snapshotInstantSql,
  type TrainingDatasetLineageParity,
  type TrainingDatasetQueryClient,
} from "./selection.js";

/**
 * Exports a de-identified training dataset from production (PRO-353 design
 * §5), or rehearses the same selection and de-identification against the
 * local disposable database with `--dry-run`. A production run refuses before
 * it connects unless the legal sign-off is recorded, the environment and both
 * confirmations name the pinned production project, and the dataset login URL
 * is that project's; it then reads one repeatable-read snapshot as the
 * dataset reader, writes the bundle, records the release through its door and
 * writes evidence. A dry run reads as the local owner assuming the dataset
 * reader, checks its decisions against the lineage door, writes under
 * `<output>/dry-run/` and records nothing. Every failure prints one
 * content-free line; success prints counts and checksums only.
 */

export const trainingDatasetExportFailure = "Training dataset export failed.";
export const trainingDatasetExportUsage = [
  "Usage: pnpm dataset:production:export -- --as-of <RFC3339 instant> --output <absolute directory> --created-by <member uuid> --confirm-project-ref <project ref> --confirm-export [--accept-projection-mismatch]",
  "       pnpm dataset:production:export -- --dry-run --as-of <RFC3339 instant> --output <absolute directory> [--accept-projection-mismatch]",
].join("\n");

/** The first decisions with recorded presentation context (20261012150100). */
export const trainingDatasetAsOfFloor = new Date("2026-10-12T00:00:00.000Z");
/** Late `recorded_at` writes settle before a production release reads them. */
export const trainingDatasetSettleMilliseconds = 24 * 60 * 60 * 1000;

const asOfPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const gitShaPattern = /^[0-9a-f]{40}$/u;

export type TrainingDatasetExportArguments =
  | Readonly<{
      acceptProjectionMismatch: boolean;
      asOf: Date;
      dryRun: true;
      output: string;
    }>
  | Readonly<{
      acceptProjectionMismatch: boolean;
      asOf: Date;
      confirmProjectRef: string;
      createdBy: string;
      dryRun: false;
      output: string;
    }>;

const valueFlags = new Set([
  "--as-of",
  "--confirm-project-ref",
  "--created-by",
  "--output",
]);
const switchFlags = new Set([
  "--accept-projection-mismatch",
  "--confirm-export",
  "--dry-run",
]);

/** Flags exactly as documented; anything else is a usage error. */
export function parseTrainingDatasetExportArguments(
  arguments_: readonly string[],
): TrainingDatasetExportArguments | null {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let index = 0; index < normalized.length; index += 1) {
    const flag = normalized[index] ?? "";
    if (switchFlags.has(flag)) {
      if (switches.has(flag)) return null;
      switches.add(flag);
      continue;
    }
    const value = normalized[index + 1];
    if (
      !valueFlags.has(flag) ||
      values.has(flag) ||
      value === undefined ||
      value.startsWith("--")
    ) {
      return null;
    }
    values.set(flag, value);
    index += 1;
  }
  const asOfText = values.get("--as-of");
  const output = values.get("--output");
  if (
    asOfText === undefined ||
    !asOfPattern.test(asOfText) ||
    Number.isNaN(Date.parse(asOfText)) ||
    output === undefined ||
    !path.isAbsolute(output) ||
    output.includes("\0")
  ) {
    return null;
  }
  const asOf = new Date(asOfText);
  const acceptProjectionMismatch = switches.has("--accept-projection-mismatch");
  if (switches.has("--dry-run")) {
    if (
      switches.has("--confirm-export") ||
      values.has("--confirm-project-ref") ||
      values.has("--created-by")
    ) {
      return null;
    }
    return Object.freeze({
      acceptProjectionMismatch,
      asOf,
      dryRun: true,
      output,
    });
  }
  const createdBy = values.get("--created-by");
  const confirmProjectRef = values.get("--confirm-project-ref");
  if (
    !switches.has("--confirm-export") ||
    createdBy === undefined ||
    !uuidPattern.test(createdBy) ||
    confirmProjectRef === undefined
  ) {
    return null;
  }
  return Object.freeze({
    acceptProjectionMismatch,
    asOf,
    confirmProjectRef,
    createdBy,
    dryRun: false,
    output,
  });
}

export type TrainingDatasetClient = Pick<Client, "end" | "query">;

export interface TrainingDatasetExportDependencies {
  /** The checked commit a dry run records; production uses APP_VERSION. */
  readonly codeSha: () => string;
  /** Opens a connected session to the local owner database. */
  readonly connectLocal: () => Promise<TrainingDatasetClient>;
  /** Opens a connected session as the production dataset login. */
  readonly connectProduction: (
    config: ProductionTrainingDatasetConfig,
  ) => Promise<TrainingDatasetClient>;
  readonly loadProductionConfig: () => ProductionTrainingDatasetConfig;
  readonly now: () => Date;
  readonly readClassification: () => TrainingDatasetColumnClassification;
  readonly signOff: TrainingDatasetExportSignOff | null;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export class TrainingDatasetReleaseRefused extends Error {
  readonly outcome: string;
  constructor(outcome: string) {
    super("The release door refused the training dataset release.");
    this.outcome = outcome;
  }
}

export interface TrainingDatasetExportRun {
  readonly acceptProjectionMismatch: boolean;
  readonly asOf: Date;
  readonly codeSha: string;
  readonly connect: () => Promise<TrainingDatasetClient>;
  readonly createdBy: string | null;
  readonly dryRun: boolean;
  readonly keyHex: string;
  readonly root: string;
  readonly signOffReference: string | null;
  readonly sourceProjectRef: string | null;
}

export interface TrainingDatasetExportSummary {
  readonly evidence: TrainingDatasetEvidence | null;
  readonly manifest: TrainingDatasetManifest;
  readonly manifestChecksum: string;
  readonly parity: TrainingDatasetLineageParity | null;
}

function fail(): never {
  throw new Error(trainingDatasetExportFailure);
}

/**
 * Terminal decisions by `as_of` that the selection's joins cannot reach. The
 * export stops rather than train on a population with silent holes.
 */
export class TrainingDatasetRootIncomplete extends Error {
  readonly decisions: number;
  constructor(decisions: number) {
    super("The release holds terminal decisions the selection cannot reach.");
    this.decisions = decisions;
  }
}

interface DatabaseShape {
  readonly classification: string;
  readonly currentRevision: string;
  readonly minimumRuntimeRevision: string;
}

/** The live schema window and reader grants must equal the compiled ones. */
async function readDatabaseShape(
  client: TrainingDatasetQueryClient,
  classification: TrainingDatasetColumnClassification,
): Promise<DatabaseShape> {
  const state = await client.query<{
    current_revision: string | null;
    minimum_runtime_revision: string | null;
  }>(
    `select state.current_revision, state.minimum_runtime_revision
     from app.current_backup_schema_state() as state`,
  );
  const row = state.rows[0];
  if (
    state.rows.length !== 1 ||
    row?.current_revision !== MAX_SCHEMA_REVISION ||
    row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION
  ) {
    fail();
  }
  const verified = verifyTrainingDatasetColumnClassification(
    classification,
    await readDatasetColumnInventory(client),
  );
  return Object.freeze({
    classification: JSON.stringify(verified),
    currentRevision: row.current_revision,
    minimumRuntimeRevision: row.minimum_runtime_revision,
  });
}

/** Local owner sessions read as the dataset reader, never as the owner. */
async function assumeReader(
  client: TrainingDatasetQueryClient,
  dryRun: boolean,
): Promise<void> {
  if (dryRun) await client.query("set local role provena_dataset_reader");
}

async function withSession<T>(
  connect: () => Promise<TrainingDatasetClient>,
  operation: (client: TrainingDatasetClient) => Promise<T>,
): Promise<T> {
  const client = await connect();
  try {
    return await operation(client);
  } finally {
    await client.end();
  }
}

async function readSnapshot(
  run: TrainingDatasetExportRun,
  classification: TrainingDatasetColumnClassification,
) {
  return withSession(run.connect, async (client) => {
    await client.query("begin isolation level repeatable read read only");
    try {
      await assumeReader(client, run.dryRun);
      const instant = await client.query<{ snapshot_at: Date }>(
        snapshotInstantSql,
      );
      const snapshotAt = instant.rows[0]?.snapshot_at;
      if (
        instant.rows.length !== 1 ||
        !(snapshotAt instanceof Date) ||
        run.asOf.getTime() > snapshotAt.getTime()
      ) {
        fail();
      }
      const shape = await readDatabaseShape(client, classification);
      const source = await readTrainingDatasetSource(
        client,
        classification,
        run.asOf,
        (decisions) =>
          decideTrainingDatasetConsent(decisions).admittedDecisionIds,
      );
      let parity: TrainingDatasetLineageParity | null = null;
      if (run.dryRun) {
        // The lineage door has no reader grant; its owner may run it, and the
        // transaction stays read only.
        await client.query("set local role provena_migrator");
        const lineage = await readLineageDecisionIds(client, run.asOf);
        await client.query("set local role provena_dataset_reader");
        parity = compareSelectionWithLineage(
          source.decisions.map((row) => String(row.id)),
          source.lateDecisionIds,
          lineage,
        );
        if (!lineageParityHolds(parity)) fail();
      }
      await client.query("commit");
      return { parity, shape, source };
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/** Writes and verifies one bundle; production also records the release. */
export async function exportTrainingDataset(
  run: TrainingDatasetExportRun,
  classification: TrainingDatasetColumnClassification,
  now: () => Date,
): Promise<TrainingDatasetExportSummary> {
  if (
    run.asOf.getTime() < trainingDatasetAsOfFloor.getTime() ||
    !gitShaPattern.test(run.codeSha) ||
    !path.isAbsolute(run.root)
  ) {
    fail();
  }
  const hmac = trainingDatasetHmac(run.keyHex);
  const before = await readSnapshot(run, classification);
  if (before.source.rootIncompleteDecisions > 0) {
    throw new TrainingDatasetRootIncomplete(
      before.source.rootIncompleteDecisions,
    );
  }
  const content = buildTrainingDatasetRelease(before.source, {
    acceptProjectionMismatch: run.acceptProjectionMismatch,
    asOf: run.asOf,
    classification,
    hmac,
    schemaRevision: before.shape.currentRevision,
  });

  await mkdir(run.root, { mode: 0o700 });
  const files = [];
  for (const file of content.files) {
    files.push(await writeJsonl(run.root, file.path, file.lines));
  }
  const manifest: TrainingDatasetManifest = {
    acceptProjectionMismatch: run.acceptProjectionMismatch,
    asOf: run.asOf.toISOString(),
    codeSha: run.codeSha,
    consentPolicyRule: trainingDatasetConsentPolicyRule,
    dryRun: run.dryRun,
    evaluatorVersion: sourcingChecklistEvaluatorVersion,
    files,
    formatVersion: 2,
    projectionVersion: sourcingJudgeProfileProjectionVersion,
    projectionVersions: [...trainingDatasetAcceptedProjectionVersions],
    pseudonymKeyId: trainingDatasetKeyId(run.keyHex),
    redactionVersion: trainingDatasetRedactionVersion,
    rowCounts: content.rowCounts,
    schemaRevision: before.shape.currentRevision,
    selection: content.selection,
    sourceEnvironment: run.dryRun ? "local" : "production",
    sourceProjectRef: run.sourceProjectRef,
  };
  const serialized = serializeTrainingDatasetManifest(manifest);
  const manifestChecksum = trainingDatasetManifestChecksum(serialized);

  const release = await withSession(run.connect, async (client) => {
    await client.query("begin isolation level repeatable read read only");
    try {
      await assumeReader(client, run.dryRun);
      const after = await readDatabaseShape(client, classification);
      if (JSON.stringify(after) !== JSON.stringify(before.shape)) fail();
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
    await writeTrainingDatasetJson(
      run.root,
      trainingDatasetManifestPath,
      serialized,
    );
    if (run.dryRun) return null;
    const recorded = await client.query<{
      outcome: string;
      release_id: string | null;
    }>(
      `select door.outcome, door.release_id::text as release_id
       from private.record_training_dataset_release(
         $1::uuid, $2::timestamptz, $3::text, 'production', $4::text,
         $5::text, $6::integer, $7::integer, $8::integer, $9::text,
         $10::text, $11::jsonb, $12::jsonb, $13::text
       ) as door`,
      [
        run.createdBy,
        manifest.asOf,
        manifest.sourceProjectRef,
        manifest.schemaRevision,
        manifest.codeSha,
        manifest.projectionVersion,
        manifest.evaluatorVersion,
        manifest.redactionVersion,
        manifest.consentPolicyRule,
        manifest.pseudonymKeyId,
        JSON.stringify(manifest.selection),
        JSON.stringify(manifest.rowCounts),
        manifestChecksum,
      ],
    );
    const row = recorded.rows[0];
    if (recorded.rows.length !== 1 || row === undefined) fail();
    if (
      (row.outcome !== "recorded" && row.outcome !== "replayed") ||
      row.release_id === null
    ) {
      throw new TrainingDatasetReleaseRefused(row.outcome);
    }
    return row.release_id;
  });

  let evidence: TrainingDatasetEvidence | null = null;
  if (release !== null) {
    if (
      run.createdBy === null ||
      run.signOffReference === null ||
      run.sourceProjectRef === null
    ) {
      fail();
    }
    evidence = {
      completedAt: now().toISOString(),
      confirmedProjectRef: run.sourceProjectRef,
      formatVersion: 1,
      manifestSha256: manifestChecksum,
      operatorMemberPseudonym: createTrainingDatasetPseudonymizer(hmac)(
        "member",
        run.createdBy,
      ),
      releaseId: release,
      rowCounts: manifest.rowCounts,
      signOffReference: run.signOffReference,
      status: "complete",
    };
    await writeTrainingDatasetJson(
      run.root,
      trainingDatasetEvidencePath,
      `${JSON.stringify(evidence, null, 2)}\n`,
    );
  }
  const verified = await verifyTrainingDatasetBundle(run.root);
  if (verified.manifestChecksum !== manifestChecksum) fail();
  return Object.freeze({
    evidence: verified.evidence,
    manifest: verified.manifest,
    manifestChecksum,
    parity: before.parity,
  });
}

/** Counts and checksums only: no identifier, name or row content. */
export function trainingDatasetSummaryLines(
  summary: TrainingDatasetExportSummary,
): readonly string[] {
  const counts = summary.manifest.rowCounts;
  const scalar = Object.entries(counts)
    .filter(([, value]) => typeof value === "number")
    .map(([key, value]) => `${key}=${String(value)}`);
  return [
    summary.manifest.dryRun
      ? "Training dataset dry run passed."
      : "Training dataset export passed.",
    `manifest_checksum=${summary.manifestChecksum}`,
    `counts ${scalar.join(" ")}`,
    ...(summary.manifest.formatVersion === 2
      ? [
          `projection versions=${summary.manifest.projectionVersions.join(",")} accept_mismatch=${String(summary.manifest.acceptProjectionMismatch)}`,
        ]
      : []),
    ...(summary.parity === null
      ? []
      : [
          `lineage_parity lineage=${String(summary.parity.lineageDecisions)} selected=${String(summary.parity.selectedDecisions)} recorded_after_as_of=${String(summary.parity.recordedAfterAsOf)} missing_from_selection=${String(summary.parity.missingFromSelection)} unknown_to_lineage=${String(summary.parity.unknownToLineage)}`,
        ]),
    ...summary.manifest.files.map(
      (file) =>
        `file ${file.path} rows=${String((counts.files as Record<string, number> | undefined)?.[file.path] ?? 0)} bytes=${String(file.bytes)} sha256=${file.sha256}`,
    ),
  ];
}

/** Every production precondition that needs no connection. */
export function refuseUnlessProduction(
  arguments_: Extract<TrainingDatasetExportArguments, { dryRun: false }>,
  dependencies: Pick<
    TrainingDatasetExportDependencies,
    "loadProductionConfig" | "now" | "signOff"
  >,
): {
  config: ProductionTrainingDatasetConfig;
  signOff: TrainingDatasetExportSignOff;
} {
  const signOff = requireTrainingDatasetExportSignOff(dependencies.signOff);
  const config = dependencies.loadProductionConfig();
  if (
    config.projectRef !== productionTrainingDatasetProjectRef ||
    arguments_.confirmProjectRef !== config.projectRef ||
    arguments_.asOf.getTime() >
      dependencies.now().getTime() - trainingDatasetSettleMilliseconds
  ) {
    fail();
  }
  return { config, signOff };
}

export async function runTrainingDatasetExportCli(
  arguments_: readonly string[],
  dependencies: TrainingDatasetExportDependencies,
): Promise<number> {
  const parsed = parseTrainingDatasetExportArguments(arguments_);
  if (parsed === null) {
    dependencies.stderr(trainingDatasetExportUsage);
    return 2;
  }
  try {
    const classification = dependencies.readClassification();
    let run: TrainingDatasetExportRun;
    if (parsed.dryRun) {
      run = {
        acceptProjectionMismatch: parsed.acceptProjectionMismatch,
        asOf: parsed.asOf,
        codeSha: dependencies.codeSha(),
        connect: dependencies.connectLocal,
        createdBy: null,
        dryRun: true,
        keyHex: trainingDatasetDryRunPseudonymKey,
        root: path.join(parsed.output, "dry-run"),
        signOffReference: null,
        sourceProjectRef: null,
      };
      await mkdir(parsed.output, { mode: 0o700, recursive: true });
    } else {
      const { config, signOff } = refuseUnlessProduction(parsed, dependencies);
      run = {
        acceptProjectionMismatch: parsed.acceptProjectionMismatch,
        asOf: parsed.asOf,
        codeSha: config.appVersion,
        connect: () => dependencies.connectProduction(config),
        createdBy: parsed.createdBy,
        dryRun: false,
        keyHex: config.pseudonymKey,
        root: parsed.output,
        signOffReference: signOff.reference,
        sourceProjectRef: config.projectRef,
      };
    }
    const summary = await exportTrainingDataset(
      run,
      classification,
      dependencies.now,
    );
    for (const line of trainingDatasetSummaryLines(summary)) {
      dependencies.stdout(line);
    }
    return 0;
  } catch (error) {
    dependencies.stderr(failureLine(error));
    return 1;
  }
}

const unrecognizedShapePattern = /^unrecognized_[a-z_]{1,48}$/u;

/**
 * The one failure line. Beyond the generic text it names only a count, a
 * ledger outcome or the code of a shape the redaction rules do not know, never
 * a row, an identifier or a value.
 */
function failureLine(error: unknown): string {
  if (
    error instanceof TrainingDatasetReleaseRefused &&
    /^[a-z_]{1,32}$/u.test(error.outcome)
  ) {
    return `${trainingDatasetExportFailure} The release door returned ${error.outcome}.`;
  }
  if (error instanceof TrainingDatasetProjectionMismatch) {
    return `${trainingDatasetExportFailure} ${String(error.decisions)} decisions were judged under a projection version outside [${trainingDatasetAcceptedProjectionVersions.join(",")}]; pass --accept-projection-mismatch to export without them.`;
  }
  if (error instanceof TrainingDatasetRootIncomplete) {
    return `${trainingDatasetExportFailure} ${String(error.decisions)} terminal decisions are missing a result, run, strategy version, Candidacy or Role row.`;
  }
  if (
    error instanceof TypeError &&
    unrecognizedShapePattern.test(error.message)
  ) {
    return `${trainingDatasetExportFailure} A stored row has a shape the export does not recognise (${error.message}).`;
  }
  return trainingDatasetExportFailure;
}

export function trainingDatasetClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_training_dataset_export",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 1_500_000,
  });
}

async function connected(config: ClientConfig): Promise<TrainingDatasetClient> {
  const client = new Client(config);
  try {
    await client.connect();
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
  return client;
}

function checkedOutCommit(): string {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const sha = typeof result.stdout === "string" ? result.stdout.trim() : "";
  if (result.status !== 0 || !gitShaPattern.test(sha)) fail();
  return sha;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runTrainingDatasetExportCli(process.argv.slice(2), {
    codeSha: checkedOutCommit,
    connectLocal: () =>
      connected({
        application_name: "provena_training_dataset_dry_run",
        connectionString: resolveLocalDatabaseConnectionUrl(),
        connectionTimeoutMillis: 10_000,
        query_timeout: 300_000,
      }),
    connectProduction: (config) =>
      connected(trainingDatasetClientConfig(config.datasetUrl)),
    loadProductionConfig: loadProductionTrainingDatasetConfig,
    now: () => new Date(),
    readClassification: readTrainingDatasetColumnClassification,
    signOff: trainingDatasetExportSignOff,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
