import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { hashFile } from "../backup/manifest.js";
import { trainingDatasetConsentPolicyRule } from "./consent.js";

/**
 * The training dataset bundle (PRO-353 design §5.4): release files, a strict
 * `manifest.json` whose SHA-256 is the release's `manifest_checksum`, and for
 * a production release an `evidence.json` naming the ledger row. A dry run has
 * no evidence and names no project.
 */

export interface TrainingDatasetFileRecord {
  readonly bytes: number;
  readonly path: string;
  readonly sha256: string;
}

interface TrainingDatasetManifestBase {
  readonly asOf: string;
  readonly codeSha: string;
  readonly consentPolicyRule: typeof trainingDatasetConsentPolicyRule;
  readonly dryRun: boolean;
  readonly evaluatorVersion: number;
  readonly files: readonly TrainingDatasetFileRecord[];
  readonly projectionVersion: number;
  readonly pseudonymKeyId: string;
  readonly redactionVersion: number;
  readonly rowCounts: Readonly<Record<string, unknown>>;
  readonly schemaRevision: string;
  readonly selection: Readonly<Record<string, unknown>>;
  readonly sourceEnvironment: "local" | "production";
  readonly sourceProjectRef: string | null;
}

/**
 * Format 2 adds the judge projection versions the release accepted and
 * whether the operator accepted losing decisions judged under any other.
 * Format 1 bundles, written before that guard, still parse and verify.
 */
export type TrainingDatasetManifest =
  | (TrainingDatasetManifestBase & { readonly formatVersion: 1 })
  | (TrainingDatasetManifestBase & {
      readonly acceptProjectionMismatch: boolean;
      readonly formatVersion: 2;
      readonly projectionVersions: readonly number[];
    });

export interface TrainingDatasetEvidence {
  readonly completedAt: string;
  readonly confirmedProjectRef: string;
  readonly formatVersion: 1;
  readonly manifestSha256: string;
  readonly operatorMemberPseudonym: string;
  readonly releaseId: string;
  readonly rowCounts: Readonly<Record<string, unknown>>;
  readonly signOffReference: string;
  readonly status: "complete";
}

export const trainingDatasetManifestPath = "manifest.json";
export const trainingDatasetEvidencePath = "evidence.json";

const invalidManifest = "Invalid training dataset manifest.";
const invalidEvidence = "Invalid training dataset evidence.";
const sha256Pattern = /^[0-9a-f]{64}$/u;
const revisionPattern = /^\d{14}$/u;
const projectPattern = /^[a-z0-9]{20}$/u;
const gitShaPattern = /^[0-9a-f]{40}$/u;
const keyIdPattern = /^[0-9a-f]{16}$/u;
const pseudonymPattern = /^[0-9a-f]{32}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const filePathPattern =
  /^(?:audit|calibration|partitions|tables)\/[a-z][a-z0-9_]{0,62}[.]jsonl$/u;
const manifestKeysV1 = [
  "asOf",
  "codeSha",
  "consentPolicyRule",
  "dryRun",
  "evaluatorVersion",
  "files",
  "formatVersion",
  "projectionVersion",
  "pseudonymKeyId",
  "redactionVersion",
  "rowCounts",
  "schemaRevision",
  "selection",
  "sourceEnvironment",
  "sourceProjectRef",
] as const;
const manifestKeysV2 = [
  ...manifestKeysV1,
  "acceptProjectionMismatch",
  "projectionVersions",
] as const;
const evidenceKeys = [
  "completedAt",
  "confirmedProjectRef",
  "formatVersion",
  "manifestSha256",
  "operatorMemberPseudonym",
  "releaseId",
  "rowCounts",
  "signOffReference",
  "status",
] as const;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validInstant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    instantPattern.test(value) &&
    new Date(value).toISOString() === value
  );
}

/** Row counts: non-negative integers, nested one level for per-file maps. */
function validCounts(value: unknown, depth = 0): boolean {
  if (!object(value) || depth > 1) return false;
  return Object.values(value).every(
    (count) =>
      (typeof count === "number" &&
        Number.isSafeInteger(count) &&
        count >= 0) ||
      validCounts(count, depth + 1),
  );
}

function parseFile(value: unknown): TrainingDatasetFileRecord {
  if (
    !object(value) ||
    !exactKeys(value, ["bytes", "path", "sha256"]) ||
    typeof value.path !== "string" ||
    !filePathPattern.test(value.path) ||
    typeof value.bytes !== "number" ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes < 0 ||
    typeof value.sha256 !== "string" ||
    !sha256Pattern.test(value.sha256)
  ) {
    throw new Error(invalidManifest);
  }
  return Object.freeze({
    bytes: value.bytes,
    path: value.path,
    sha256: value.sha256,
  });
}

export function parseTrainingDatasetManifest(
  value: unknown,
): TrainingDatasetManifest {
  if (
    !object(value) ||
    (value.formatVersion !== 1 && value.formatVersion !== 2) ||
    !exactKeys(
      value,
      value.formatVersion === 1 ? manifestKeysV1 : manifestKeysV2,
    ) ||
    !validInstant(value.asOf) ||
    typeof value.codeSha !== "string" ||
    !gitShaPattern.test(value.codeSha) ||
    value.consentPolicyRule !== trainingDatasetConsentPolicyRule ||
    typeof value.dryRun !== "boolean" ||
    !positiveInteger(value.evaluatorVersion) ||
    !positiveInteger(value.projectionVersion) ||
    !positiveInteger(value.redactionVersion) ||
    typeof value.pseudonymKeyId !== "string" ||
    !keyIdPattern.test(value.pseudonymKeyId) ||
    !validCounts(value.rowCounts) ||
    typeof value.schemaRevision !== "string" ||
    !revisionPattern.test(value.schemaRevision) ||
    !object(value.selection) ||
    !Array.isArray(value.files) ||
    (value.dryRun
      ? value.sourceEnvironment !== "local" || value.sourceProjectRef !== null
      : value.sourceEnvironment !== "production" ||
        typeof value.sourceProjectRef !== "string" ||
        !projectPattern.test(value.sourceProjectRef))
  ) {
    throw new Error(invalidManifest);
  }
  const files = value.files.map(parseFile);
  const paths = files.map((file) => file.path);
  if (
    new Set(paths).size !== paths.length ||
    paths.join("\n") !== [...paths].sort().join("\n")
  ) {
    throw new Error(invalidManifest);
  }
  const base: TrainingDatasetManifestBase = {
    asOf: value.asOf,
    codeSha: value.codeSha,
    consentPolicyRule: trainingDatasetConsentPolicyRule,
    dryRun: value.dryRun,
    evaluatorVersion: value.evaluatorVersion,
    files: Object.freeze(files),
    projectionVersion: value.projectionVersion,
    pseudonymKeyId: value.pseudonymKeyId,
    redactionVersion: value.redactionVersion,
    rowCounts: value.rowCounts as Readonly<Record<string, unknown>>,
    schemaRevision: value.schemaRevision,
    selection: value.selection,
    sourceEnvironment: value.dryRun ? "local" : "production",
    sourceProjectRef: value.dryRun ? null : (value.sourceProjectRef as string),
  };
  if (value.formatVersion === 1) {
    return Object.freeze({ ...base, formatVersion: 1 });
  }
  const { acceptProjectionMismatch, projectionVersions } = value;
  if (
    typeof acceptProjectionMismatch !== "boolean" ||
    !Array.isArray(projectionVersions) ||
    projectionVersions.length === 0 ||
    !projectionVersions.every(positiveInteger) ||
    new Set(projectionVersions).size !== projectionVersions.length ||
    !projectionVersions.includes(value.projectionVersion)
  ) {
    throw new Error(invalidManifest);
  }
  return Object.freeze({
    ...base,
    acceptProjectionMismatch,
    formatVersion: 2,
    projectionVersions: Object.freeze(
      [...projectionVersions].sort((left, right) => left - right),
    ),
  });
}

export function parseTrainingDatasetEvidence(
  value: unknown,
): TrainingDatasetEvidence {
  if (
    !object(value) ||
    !exactKeys(value, evidenceKeys) ||
    value.formatVersion !== 1 ||
    value.status !== "complete" ||
    !validInstant(value.completedAt) ||
    typeof value.confirmedProjectRef !== "string" ||
    !projectPattern.test(value.confirmedProjectRef) ||
    typeof value.manifestSha256 !== "string" ||
    !sha256Pattern.test(value.manifestSha256) ||
    typeof value.operatorMemberPseudonym !== "string" ||
    !pseudonymPattern.test(value.operatorMemberPseudonym) ||
    typeof value.releaseId !== "string" ||
    !uuidPattern.test(value.releaseId) ||
    !validCounts(value.rowCounts) ||
    typeof value.signOffReference !== "string" ||
    value.signOffReference.trim() === ""
  ) {
    throw new Error(invalidEvidence);
  }
  return Object.freeze({
    completedAt: value.completedAt,
    confirmedProjectRef: value.confirmedProjectRef,
    formatVersion: 1,
    manifestSha256: value.manifestSha256,
    operatorMemberPseudonym: value.operatorMemberPseudonym,
    releaseId: value.releaseId,
    rowCounts: value.rowCounts as Readonly<Record<string, unknown>>,
    signOffReference: value.signOffReference,
    status: "complete",
  });
}

/** One JSON document per line, written once with owner-only permissions. */
export async function writeJsonl(
  root: string,
  relativePath: string,
  lines: readonly string[],
): Promise<TrainingDatasetFileRecord> {
  if (!filePathPattern.test(relativePath)) throw new Error(invalidManifest);
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { mode: 0o700, recursive: true });
  await writeFile(target, lines.map((line) => `${line}\n`).join(""), {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  return Object.freeze({ ...(await hashFile(target)), path: relativePath });
}

/** The manifest's bytes; their SHA-256 is the release's checksum. */
export function serializeTrainingDatasetManifest(
  manifest: TrainingDatasetManifest,
): string {
  return `${JSON.stringify(parseTrainingDatasetManifest(manifest), null, 2)}\n`;
}

export function trainingDatasetManifestChecksum(serialized: string): string {
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

export async function writeTrainingDatasetJson(
  root: string,
  relativePath: string,
  serialized: string,
): Promise<void> {
  await writeFile(path.join(root, relativePath), serialized, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

async function relativeFiles(root: string, directory = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, directory), {
    withFileTypes: true,
  });
  const files: string[] = [];
  for (const entry of entries) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await relativeFiles(root, relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    } else {
      throw new Error("Training dataset bundle contains an unsupported entry.");
    }
  }
  return files.sort();
}

export interface VerifiedTrainingDatasetBundle {
  readonly evidence: TrainingDatasetEvidence | null;
  readonly manifest: TrainingDatasetManifest;
  readonly manifestChecksum: string;
}

/**
 * The bundle's inventory must equal its manifest plus `manifest.json` (and
 * `evidence.json` for a production release), every file must re-hash to its
 * record, and evidence must name this manifest and its counts.
 */
export async function verifyTrainingDatasetBundle(
  root: string,
): Promise<VerifiedTrainingDatasetBundle> {
  const serialized = await readFile(
    path.join(root, trainingDatasetManifestPath),
    "utf8",
  );
  const manifest = parseTrainingDatasetManifest(
    JSON.parse(serialized) as unknown,
  );
  const manifestChecksum = trainingDatasetManifestChecksum(serialized);
  const expected = [
    ...manifest.files.map(({ path: filePath }) => filePath),
    trainingDatasetManifestPath,
    ...(manifest.dryRun ? [] : [trainingDatasetEvidencePath]),
  ].sort();
  if ((await relativeFiles(root)).join("\n") !== expected.join("\n")) {
    throw new Error(
      "Training dataset bundle inventory does not match its manifest.",
    );
  }
  for (const file of manifest.files) {
    const digest = await hashFile(path.join(root, file.path));
    if (digest.bytes !== file.bytes || digest.sha256 !== file.sha256) {
      throw new Error("Training dataset bundle checksum verification failed.");
    }
  }
  if (manifest.dryRun) {
    return Object.freeze({ evidence: null, manifest, manifestChecksum });
  }
  const evidence = parseTrainingDatasetEvidence(
    JSON.parse(
      await readFile(path.join(root, trainingDatasetEvidencePath), "utf8"),
    ) as unknown,
  );
  if (
    evidence.manifestSha256 !== manifestChecksum ||
    evidence.confirmedProjectRef !== manifest.sourceProjectRef ||
    JSON.stringify(evidence.rowCounts) !== JSON.stringify(manifest.rowCounts)
  ) {
    throw new Error("Training dataset evidence does not match its manifest.");
  }
  return Object.freeze({ evidence, manifest, manifestChecksum });
}
