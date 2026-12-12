import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { createTrainingDatasetPseudonymizer } from "@provena/domain";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { runTrainingDataCoverageCli } from "../local/training-data-coverage.js";
import { readTrainingDatasetColumnClassification } from "./classification.js";
import { runTrainingDatasetExportCli } from "./export-training-dataset.js";
import {
  trainingDatasetDryRunPseudonymKey,
  trainingDatasetHmac,
} from "./pseudonym-key.js";
import {
  seededProtectedStrings,
  seedTrainingFixture,
  type SeedSummary,
} from "./seed-training-fixture.js";
import { runTrainingDatasetVerifyCli } from "./verify-training-dataset.js";

/**
 * The seeded end-to-end check of the training dataset export (PRO-487): seeds
 * the disposable local database with Crust-era and Exa-era decisions, runs the
 * dry-run export against it as `provena_dataset_reader` through the same CLI
 * entry production uses, verifies the bundle, reads the coverage report, and
 * asserts what the unit tests (which use fakes) cannot: that real rows written
 * by the real doors survive selection, consent, de-identification and
 * verification. It refuses anything but the pinned local stack, takes no
 * connection option and leaves its Member revoked.
 */

export const trainingExportCheckUsage =
  "Usage: pnpm check:training-export (runs tsx scripts/dataset/check-training-export.ts --confirm-disposable-local)";
export const trainingExportCheckFailure = "Training export check failed.";
const confirmFlag = "--confirm-disposable-local";
const pinnedLocalPort = 54_322;

export function parseTrainingExportCheckArguments(
  arguments_: readonly string[],
): boolean {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  return normalized.length === 1 && normalized[0] === confirmFlag;
}

/** The session must be the local stack on its pinned port, not anything else. */
export async function assertDisposableLocalDatabase(
  client: Pick<Client, "query">,
  connectionUrl: string = resolveLocalDatabaseConnectionUrl(),
): Promise<void> {
  const url = new URL(connectionUrl);
  if (
    url.hostname !== "127.0.0.1" ||
    Number(url.port) !== pinnedLocalPort ||
    url.pathname !== "/postgres"
  ) {
    throw new Error("The training export check refuses a non-local database.");
  }
  // The server sees its own container port, not the published one, so the
  // pinned URL above is what proves the port; the session proves the database.
  const result = await client.query<{ database: string }>(
    "select current_database() as database",
  );
  if (result.rows.length !== 1 || result.rows[0]?.database !== "postgres") {
    throw new Error("The training export check refuses a non-local database.");
  }
}

type JsonRow = Record<string, unknown>;

function readJsonl(root: string, relativePath: string): JsonRow[] {
  return readFileSync(path.join(root, relativePath), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as JsonRow);
}

function isRecord(value: unknown): value is JsonRow {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const auditPath = "audit/protected_attributes.jsonl";

/**
 * The protected values the seed planted must be in the audit partition, with
 * the provider on its evidence rows and the query plan's structure, and
 * nowhere else in the release. Names no value, only the expectation.
 */
function assertAuditPartition(root: string): void {
  const audit = readJsonl(root, auditPath);
  const ofKind = (kind: string) => audit.filter((row) => row.kind === kind);
  check(ofKind("rule").length > 0, "the audit has no protected rule");
  const evidence = ofKind("evidence");
  const providers = new Set(
    evidence.map((row) =>
      isRecord(row.evidence) ? (row.evidence.provider ?? null) : undefined,
    ),
  );
  check(
    providers.has("exa") && providers.has(null),
    "the audit evidence rows do not carry a provider for both eras",
  );
  check(
    ofKind("query_plan").some(
      (row) =>
        isRecord(row.query_plan) &&
        typeof row.query_plan.variantCount === "number" &&
        Array.isArray(row.query_plan.numResults),
    ),
    "the audit has no query plan structure",
  );
  const wording = ofKind("protected_wording");
  const sources = wording.map((row) => String(row.source));
  check(
    sources.includes("prompt_text") &&
      sources.some((source) => source.startsWith("notes.")),
    "the audit lacks the routed prompt text or notes",
  );

  const sensitive = [
    seededProtectedStrings.queryText,
    seededProtectedStrings.promptText,
    seededProtectedStrings.notes,
    seededProtectedStrings.protectedLabel,
    "estimated_age",
    "under 28",
    "female",
    '"estimatedAge":33',
    '"ageBasis":"graduation"',
  ];
  for (const file of listJsonl(root)) {
    if (file === auditPath) continue;
    const content = readFileSync(path.join(root, file), "utf8").toLowerCase();
    check(
      sensitive.every((value) => !content.includes(value.toLowerCase())),
      "a protected value or the query text is outside the audit partition",
    );
  }
}

function listJsonl(root: string, directory = ""): string[] {
  return readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const relative = path.posix.join(directory, entry.name);
      return entry.isDirectory()
        ? listJsonl(root, relative)
        : entry.name.endsWith(".jsonl")
          ? [relative]
          : [];
    })
    .sort();
}

export interface BundleCounts {
  readonly files: Readonly<Record<string, number>>;
  readonly rowCounts: Readonly<Record<string, unknown>>;
}

function check(condition: boolean, description: string): void {
  if (!condition) {
    throw new Error(`${trainingExportCheckFailure} ${description}`);
  }
}

/**
 * What a bundle seeded by `seedTrainingFixture` must show. `rowCounts` is the
 * manifest's. Throws one line naming the failed expectation, never a value.
 */
export function assertSeededBundle(
  root: string,
  seed: Pick<SeedSummary, "runs">,
  rowCounts: Readonly<Record<string, unknown>>,
  pseudonymize: ReturnType<typeof createTrainingDatasetPseudonymizer>,
): BundleCounts {
  check(
    rowCounts.projectionVersionMismatch === 0,
    "projectionVersionMismatch is not 0",
  );
  check(
    rowCounts.rootIncompleteDecisions === 0,
    "rootIncompleteDecisions is not 0",
  );

  const decisions = readJsonl(root, "tables/decisions.jsonl");
  const exportedDecisionIds = new Set(decisions.map((row) => String(row.id)));
  const decisionPseudonyms = (company: "allowed" | "denied") =>
    seed.runs
      .filter((run) => run.company === company)
      .flatMap((run) => run.decisionIds)
      .map((id) => pseudonymize("review_action", id));
  const allowed = decisionPseudonyms("allowed");
  check(
    allowed.length > 0,
    "the seed made no decision for the allowed Company",
  );
  check(
    allowed.every((id) => exportedDecisionIds.has(id)),
    "a decision of the allowed Company is missing from the export",
  );
  check(
    decisionPseudonyms("denied").every((id) => !exportedDecisionIds.has(id)),
    "a decision of the denied Company was exported",
  );

  const contexts = decisions
    .filter((row) => allowed.includes(String(row.id)))
    .map((row) => row.decision_context_json);
  check(
    contexts.every(isRecord),
    "an exported decision has no decision context",
  );
  const versions = new Set(
    contexts.map((context) =>
      isRecord(context) ? context.schemaVersion : null,
    ),
  );
  check(
    versions.has(2) && versions.has(3) && versions.has(5),
    "decision contexts of versions 2, 3 and 5 are not all exported",
  );
  check(
    contexts.some(
      (context) => isRecord(context) && context.view === "agent_batch",
    ),
    "no agent batch decision context is exported",
  );
  check(
    contexts.every(
      (context) =>
        !isRecord(context) ||
        (context.schemaVersion !== 3 &&
          context.schemaVersion !== 4 &&
          context.schemaVersion !== 5) ||
        (/^[0-9a-f]{32}$/u.test(String(context.turnId)) &&
          /^[0-9a-f]{32}$/u.test(String(context.promptVersionId))),
    ),
    "a version 3, 4 or 5 context carries an unpseudonymised id",
  );
  check(
    contexts.every(
      (context) =>
        !isRecord(context) ||
        context.schemaVersion !== 4 ||
        (!("source" in context) && !("proposedActionId" in context)),
    ),
    "a version 4 context carries its source or its proposal",
  );
  check(
    contexts.every(
      (context) =>
        !isRecord(context) ||
        context.schemaVersion !== 5 ||
        ((context.view === "pack_panel" || context.view === "agent_batch") &&
          !("conversationId" in context) &&
          !("toolCallId" in context) &&
          !("source" in context) &&
          !("proposedActionId" in context)),
    ),
    "a version 5 context lost its view or carries its conversation, tool call, source or proposal",
  );

  const feedback = readJsonl(root, "tables/feedback.jsonl");
  const exportedReasons = feedback.flatMap((row) =>
    isRecord(row.structured_feedback_json) &&
    Array.isArray(row.structured_feedback_json.reasons)
      ? [row.structured_feedback_json.reasons]
      : [],
  );
  check(
    exportedReasons.some((reasons) => reasons.length >= 2),
    "no rejection that cites several reasons is exported",
  );
  check(
    exportedReasons.every((reasons) =>
      reasons.every(
        (pick) =>
          isRecord(pick) &&
          Object.keys(pick).sort().join(",") ===
            "catalogVersion,code,itemId,kind,versionId",
      ),
    ),
    "an exported reason carries more than its kind, code, version and ids",
  );

  const profiles = readJsonl(root, "tables/profiles.jsonl");
  check(profiles.length > 0, "no profile was exported");
  check(
    profiles.every((row) => typeof row.provider === "string"),
    "a profile row has no provider",
  );
  const exaProfiles = profiles.filter(
    (row) => row.provider === "exa" && isRecord(row.profile_json),
  );
  check(
    profiles.some((row) => row.provider === "crust") && exaProfiles.length > 0,
    "profiles of both providers are not exported",
  );
  check(
    exaProfiles.every((row) => {
      const employment = (row.profile_json as JsonRow).currentEmployment;
      return (
        Array.isArray(employment) &&
        employment.length > 0 &&
        employment.every(
          (entry) =>
            isRecord(entry) &&
            typeof entry.employerKey === "string" &&
            /^[0-9a-f]{32}$/u.test(entry.employerKey),
        )
      );
    }),
    "an Exa profile has no employment with an employer key",
  );

  const evidenceVersions = (file: string, column: string) =>
    new Set(
      readJsonl(root, file).map((row) =>
        isRecord(row[column]) ? row[column].schemaVersion : null,
      ),
    );
  const results = evidenceVersions(
    "tables/results.jsonl",
    "code_checklist_evidence_json",
  );
  const evaluations = evidenceVersions(
    "tables/evaluations.jsonl",
    "checklist_evidence_json",
  );
  check(
    results.has(6) &&
      results.has(7) &&
      evaluations.has(6) &&
      evaluations.has(7),
    "evidence versions 6 and 7 are not both exported",
  );

  const runs = readJsonl(root, "tables/runs.jsonl");
  check(
    runs.some((row) => row.source === "crust_search") &&
      runs.some((row) => row.source === "exa_search"),
    "runs of both sources are not exported",
  );
  check(
    readJsonl(root, "calibration/samples.jsonl").length > 0,
    "no calibration sample was exported",
  );

  assertAuditPartition(root);

  const files = rowCounts.files;
  check(isRecord(files), "the manifest has no per-file counts");
  return Object.freeze({
    files: Object.freeze(
      Object.fromEntries(
        Object.entries(files as JsonRow).map(([file, count]) => [
          file,
          Number(count),
        ]),
      ),
    ),
    rowCounts,
  });
}

/** `Source <name>` blocks of the coverage report with their hidden samples. */
export function hiddenSamplesBySource(
  report: string,
): ReadonlyMap<string, number> {
  const bySource = new Map<string, number>();
  let current: string | null = null;
  for (const line of report.split("\n")) {
    const source = /^Source ([a-z_]+)$/u.exec(line)?.[1];
    if (source !== undefined) {
      current = source;
      continue;
    }
    const hidden = /^ {2}hidden samples retained: (\d+)$/u.exec(line)?.[1];
    if (current !== null && hidden !== undefined) {
      bySource.set(current, Number(hidden));
      current = null;
    }
  }
  return bySource;
}

export function assertCoverageReport(report: string): void {
  const hidden = hiddenSamplesBySource(report);
  for (const source of ["crust_search", "exa_search"]) {
    check(
      (hidden.get(source) ?? 0) >= 1,
      "the coverage report shows no hidden sample for a source",
    );
  }
  check(
    /^Root completeness: 0 terminal/mu.test(report),
    "the coverage report shows an incomplete decision root",
  );
}

export interface CheckDependencies {
  readonly connect: () => Promise<Client>;
  readonly now: () => Date;
  readonly stdout: (message: string) => void;
}

function checkedOutCommit(): string {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const sha = typeof result.stdout === "string" ? result.stdout.trim() : "";
  if (result.status !== 0 || !/^[0-9a-f]{40}$/u.test(sha)) {
    throw new Error(`${trainingExportCheckFailure} no checked-out commit.`);
  }
  return sha;
}

async function connected(): Promise<Client> {
  const client = new Client({
    application_name: "provena_training_export_check",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 300_000,
  });
  await client.connect();
  return client;
}

/** Seeds, exports as a dry run, verifies and prints the per-file counts. */
export async function runTrainingExportCheck(
  dependencies: CheckDependencies,
): Promise<void> {
  const seeder = await dependencies.connect();
  let seed: SeedSummary;
  let asOf: Date;
  try {
    await assertDisposableLocalDatabase(seeder);
    seed = await seedTrainingFixture(seeder);
    const clock = await seeder.query<{ now: Date }>(
      "select pg_catalog.clock_timestamp() as now",
    );
    const dbNow = clock.rows[0]?.now;
    if (!(dbNow instanceof Date)) {
      throw new Error(`${trainingExportCheckFailure} no database clock.`);
    }
    // Every seed transaction committed before this read, so the clock itself
    // bounds them, and the snapshot of the export that follows is later.
    asOf = new Date(dbNow.getTime());
  } finally {
    await seeder.end();
  }

  const parent = mkdtempSync(path.join(tmpdir(), "provena-training-check-"));
  try {
    const lines: string[] = [];
    const errors: string[] = [];
    const exitCode = await runTrainingDatasetExportCli(
      ["--dry-run", "--as-of", asOf.toISOString(), "--output", parent],
      {
        codeSha: checkedOutCommit,
        connectLocal: () => dependencies.connect(),
        connectProduction: () => {
          throw new Error("The check never connects to production.");
        },
        loadProductionConfig: () => {
          throw new Error("The check loads no production configuration.");
        },
        now: dependencies.now,
        readClassification: readTrainingDatasetColumnClassification,
        signOff: null,
        stderr: (message) => errors.push(message),
        stdout: (message) => lines.push(message),
      },
    );
    if (exitCode !== 0) {
      throw new Error(
        `${trainingExportCheckFailure} The dry run exited ${String(exitCode)}: ${errors.join(" ")}`,
      );
    }
    const root = path.join(parent, "dry-run");
    const manifest = JSON.parse(
      readFileSync(path.join(root, "manifest.json"), "utf8"),
    ) as { rowCounts: JsonRow };
    const counts = assertSeededBundle(
      root,
      seed,
      manifest.rowCounts,
      createTrainingDatasetPseudonymizer(
        trainingDatasetHmac(trainingDatasetDryRunPseudonymKey),
      ),
    );

    const verifyOutput: string[] = [];
    const verified = await runTrainingDatasetVerifyCli(["--", root], {
      connectProduction: () => {
        throw new Error("A dry-run verify connects nowhere.");
      },
      loadProductionConfig: () => {
        throw new Error("A dry-run verify loads no configuration.");
      },
      stderr: (message) => verifyOutput.push(message),
      stdout: (message) => verifyOutput.push(message),
    });
    check(verified === 0, "the bundle did not verify");

    let report = "";
    const coverageExit = await runTrainingDataCoverageCli(
      ["--since=2026-10-12"],
      {
        createClient: () =>
          new Client({
            connectionString: resolveLocalDatabaseConnectionUrl(),
            connectionTimeoutMillis: 10_000,
            query_timeout: 60_000,
          }),
        now: dependencies.now,
        write: (text) => {
          report = text;
        },
      },
    );
    check(coverageExit === 0, "the coverage report failed");
    assertCoverageReport(report);

    dependencies.stdout("Training export check passed.");
    for (const [file, count] of Object.entries(counts.files)) {
      dependencies.stdout(`file ${file} rows=${String(count)}`);
    }
    dependencies.stdout(
      `projectionVersionMismatch=${String(counts.rowCounts.projectionVersionMismatch)} rootIncompleteDecisions=${String(counts.rowCounts.rootIncompleteDecisions)} seeded_decisions=${String(seed.runs.flatMap((run) => run.decisionIds).length)} samples_drawn=${String(seed.samplesDrawn)} samples_labelled=${String(seed.labelledSamples)}`,
    );
    for (const line of verifyOutput.slice(0, 1)) dependencies.stdout(line);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
}

export async function runTrainingExportCheckCli(
  arguments_: readonly string[],
  dependencies: CheckDependencies,
  stderr: (message: string) => void,
): Promise<number> {
  if (!parseTrainingExportCheckArguments(arguments_)) {
    stderr(trainingExportCheckUsage);
    return 2;
  }
  try {
    await runTrainingExportCheck(dependencies);
    return 0;
  } catch (error) {
    stderr(
      error instanceof Error && error.message.startsWith("Training")
        ? error.message
        : trainingExportCheckFailure,
    );
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runTrainingExportCheckCli(
    process.argv.slice(2),
    {
      connect: connected,
      now: () => new Date(),
      stdout: (message) => console.log(message),
    },
    (message) => console.error(message),
  ).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
