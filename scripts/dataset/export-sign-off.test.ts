import assert from "node:assert/strict";
import test from "node:test";

import {
  parseProductionTrainingDatasetEnv,
  productionTrainingDatasetProjectRef,
  type ProductionTrainingDatasetConfig,
} from "../../packages/config/src/internal/dataset-env.js";
import { readTrainingDatasetColumnClassification } from "./classification.js";
import {
  requireTrainingDatasetExportSignOff,
  trainingDatasetExportSignOff,
} from "./export-sign-off.js";
import {
  parseTrainingDatasetExportArguments,
  refuseUnlessProduction,
  runTrainingDatasetExportCli,
  trainingDatasetExportFailure,
  type TrainingDatasetExportDependencies,
} from "./export-training-dataset.js";

const notSignedOff = /^Error: training_dataset_export_not_signed_off$/u;
const now = new Date("2026-10-15T00:00:00.000Z");
const productionConfig: ProductionTrainingDatasetConfig = Object.freeze({
  appVersion: "b".repeat(40),
  datasetUrl: "dataset-url",
  projectRef: productionTrainingDatasetProjectRef,
  pseudonymKey: "11".repeat(32),
});

function productionArguments(
  overrides: Readonly<Record<string, string>> = {},
): string[] {
  const values: Record<string, string> = {
    "--as-of": "2026-10-13T00:00:00.000Z",
    "--confirm-project-ref": productionTrainingDatasetProjectRef,
    "--created-by": "00000000-0000-4000-8000-000000000001",
    "--output": "/nonexistent/training-dataset",
    ...overrides,
  };
  return [
    ...Object.entries(values).flatMap(([flag, value]) => [flag, value]),
    "--confirm-export",
  ];
}

function parsedProduction(overrides: Readonly<Record<string, string>> = {}) {
  const parsed = parseTrainingDatasetExportArguments(
    productionArguments(overrides),
  );
  assert.ok(parsed !== null && !parsed.dryRun);
  return parsed;
}

test("records the PRO-353 legal decisions as the export sign-off", () => {
  assert.deepEqual(trainingDatasetExportSignOff, {
    reference:
      "Linear PRO-353 design document, section 'Legal decisions (recorded 2026-10-12)'",
    signedOffOn: "2026-10-12",
  });
  assert.ok(Object.isFrozen(trainingDatasetExportSignOff));
  assert.equal(
    requireTrainingDatasetExportSignOff(trainingDatasetExportSignOff),
    trainingDatasetExportSignOff,
  );
});

test("the gate refuses a null or malformed sign-off", () => {
  assert.throws(() => requireTrainingDatasetExportSignOff(null), notSignedOff);
  for (const malformed of [
    { reference: " ", signedOffOn: "2026-10-12" },
    { reference: "Legal decision", signedOffOn: "12 October 2026" },
    { reference: "Legal decision", signedOffOn: "2026-13-40" },
  ]) {
    assert.throws(
      () => requireTrainingDatasetExportSignOff(malformed),
      notSignedOff,
    );
  }
});

test("production refuses at the gate while the sign-off is null, before reading configuration", () => {
  assert.throws(
    () =>
      refuseUnlessProduction(parsedProduction(), {
        loadProductionConfig: () =>
          assert.fail("an unsigned export reads no configuration"),
        now: () => now,
        signOff: null,
      }),
    notSignedOff,
  );
});

test("the recorded sign-off passes the gate and every other production check still applies", () => {
  const allowed = refuseUnlessProduction(parsedProduction(), {
    loadProductionConfig: () => productionConfig,
    now: () => now,
    signOff: trainingDatasetExportSignOff,
  });
  assert.equal(allowed.config, productionConfig);
  assert.equal(allowed.signOff, trainingDatasetExportSignOff);

  const validEnvironment = {
    APP_ENV: "production",
    APP_VERSION: "b".repeat(40),
    DATASET_DATABASE_URL: `postgresql://provena_dataset_reader_login.${productionTrainingDatasetProjectRef}:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    SUPABASE_PROJECT_REF: productionTrainingDatasetProjectRef,
    TRAINING_DATASET_PSEUDONYM_KEY: "11".repeat(32),
  };
  const refusals: {
    label: string;
    overrides?: Readonly<Record<string, string>>;
    loadProductionConfig?: () => ProductionTrainingDatasetConfig;
  }[] = [
    {
      label: "local APP_ENV",
      loadProductionConfig: () =>
        parseProductionTrainingDatasetEnv({
          ...validEnvironment,
          APP_ENV: "local",
        }),
    },
    {
      label: "staging project",
      loadProductionConfig: () =>
        parseProductionTrainingDatasetEnv({
          ...validEnvironment,
          DATASET_DATABASE_URL:
            "postgresql://provena_dataset_reader_login.abcdefghijklmnopqrst:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require",
          SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
        }),
    },
    {
      label: "owner login URL",
      loadProductionConfig: () =>
        parseProductionTrainingDatasetEnv({
          ...validEnvironment,
          DATASET_DATABASE_URL: `postgresql://postgres.${productionTrainingDatasetProjectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
        }),
    },
    {
      label: "unpinned configured project",
      loadProductionConfig: () => ({
        ...productionConfig,
        projectRef: "abcdefghijklmnopqrst",
      }),
    },
    {
      label: "wrong confirmed project",
      overrides: { "--confirm-project-ref": "abcdefghijklmnopqrst" },
    },
    {
      label: "as_of inside the settle window",
      overrides: { "--as-of": "2026-10-14T12:00:00.000Z" },
    },
  ];
  for (const { label, loadProductionConfig, overrides } of refusals) {
    assert.throws(
      () =>
        refuseUnlessProduction(parsedProduction(overrides), {
          loadProductionConfig:
            loadProductionConfig ?? (() => productionConfig),
          now: () => now,
          signOff: trainingDatasetExportSignOff,
        }),
      (error: unknown) =>
        error instanceof Error && !notSignedOff.test(String(error)),
      label,
    );
  }
  const withoutConfirmedProject = productionArguments();
  withoutConfirmedProject.splice(
    withoutConfirmedProject.indexOf("--confirm-project-ref"),
    2,
  );
  for (const missing of [
    productionArguments().filter((value) => value !== "--confirm-export"),
    withoutConfirmedProject,
  ]) {
    assert.equal(parseTrainingDatasetExportArguments(missing), null);
  }
});

test("the export CLI refuses production without connecting while the sign-off is null", async () => {
  const errors: string[] = [];
  const dependencies: TrainingDatasetExportDependencies = {
    codeSha: () => assert.fail("a refused export reads no commit"),
    connectLocal: () =>
      assert.fail("a production export never connects locally"),
    connectProduction: () =>
      assert.fail("an unsigned export never connects to production"),
    loadProductionConfig: () =>
      assert.fail("an unsigned export reads no configuration"),
    now: () => now,
    readClassification: readTrainingDatasetColumnClassification,
    signOff: null,
    stderr: (message) => errors.push(message),
    stdout: (message) => assert.fail(`unexpected output: ${message}`),
  };
  assert.equal(
    await runTrainingDatasetExportCli(productionArguments(), dependencies),
    1,
  );
  assert.deepEqual(errors, [trainingDatasetExportFailure]);
});
