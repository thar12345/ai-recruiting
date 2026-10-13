import { describe, expect, it } from "vitest";

import {
  parseDatasetDatabaseProvisioningEnv,
  parseProductionTrainingDatasetEnv,
  productionTrainingDatasetProjectRef,
} from "../src/internal/dataset-env.js";
import { renderThrownValue } from "./fixtures.js";

const productionRef = productionTrainingDatasetProjectRef;
const stagingRef = "abcdefghijklmnopqrst";
const datasetUrl = (projectRef: string, password = "dataset-secret") =>
  `postgresql://provena_dataset_reader_login.${projectRef}:${password}@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`;
const directUrl = (projectRef: string) =>
  `postgresql://postgres.${projectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`;
const provisioningEnvironment = {
  APP_ENV: "production",
  DATASET_DATABASE_URL: datasetUrl(productionRef),
  DIRECT_URL: directUrl(productionRef),
  SUPABASE_PROJECT_REF: productionRef,
} as const;

describe("dataset database provisioning environment", () => {
  it("returns the production owner and dataset reader connections", () => {
    expect(
      parseDatasetDatabaseProvisioningEnv(provisioningEnvironment),
    ).toEqual({
      datasetUrl: provisioningEnvironment.DATASET_DATABASE_URL,
      directUrl: provisioningEnvironment.DIRECT_URL,
      password: "dataset-secret",
      projectRef: productionRef,
    });
  });

  it("accepts the direct endpoint for the dataset reader login", () => {
    const direct = `postgresql://provena_dataset_reader_login:dataset-secret@db.${productionRef}.supabase.co:5432/postgres?sslmode=require`;
    expect(
      parseDatasetDatabaseProvisioningEnv({
        ...provisioningEnvironment,
        DATASET_DATABASE_URL: direct,
      }).datasetUrl,
    ).toBe(direct);
  });

  it.each(["local", "test", "staging", undefined])(
    "refuses APP_ENV %s",
    (appEnv) => {
      expect(() =>
        parseDatasetDatabaseProvisioningEnv({
          ...provisioningEnvironment,
          APP_ENV: appEnv,
        }),
      ).toThrow(/APP_ENV/u);
    },
  );

  it("refuses a staging project even when every URL names it", () => {
    expect(() =>
      parseDatasetDatabaseProvisioningEnv({
        ...provisioningEnvironment,
        DATASET_DATABASE_URL: datasetUrl(stagingRef),
        DIRECT_URL: directUrl(stagingRef),
        SUPABASE_PROJECT_REF: stagingRef,
      }),
    ).toThrow(/SUPABASE_PROJECT_REF must be the production project/u);
  });

  it("refuses the local stack", () => {
    expect(() =>
      parseDatasetDatabaseProvisioningEnv({
        APP_ENV: "local",
        DATASET_DATABASE_URL:
          "postgresql://provena_dataset_reader_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable",
        DIRECT_URL:
          "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable",
        SUPABASE_PROJECT_REF: "provenaoslocal000000",
      }),
    ).toThrow(
      /APP_ENV.*SUPABASE_PROJECT_REF.*DIRECT_URL.*DATASET_DATABASE_URL/u,
    );
  });

  it.each([
    [
      "the backup login",
      `postgresql://provena_backup_login.${productionRef}:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    ],
    [
      "the owner login",
      `postgresql://postgres.${productionRef}:dataset-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    ],
    ["the placeholder password", datasetUrl(productionRef, "fake-local-only")],
    ["another project's login", datasetUrl(stagingRef)],
    [
      "the transaction pooler",
      datasetUrl(productionRef).replace(":5432/", ":6543/"),
    ],
    [
      "a weaker TLS mode",
      datasetUrl(productionRef).replace("sslmode=require", "sslmode=prefer"),
    ],
  ])("refuses %s as DATASET_DATABASE_URL", (_label, value) => {
    expect(() =>
      parseDatasetDatabaseProvisioningEnv({
        ...provisioningEnvironment,
        DATASET_DATABASE_URL: value,
      }),
    ).toThrow(/DATASET_DATABASE_URL/u);
  });

  it("requires distinct owner and dataset reader credentials", () => {
    expect(() =>
      parseDatasetDatabaseProvisioningEnv({
        ...provisioningEnvironment,
        DATASET_DATABASE_URL: datasetUrl(productionRef, "owner-secret"),
      }),
    ).toThrow(/credentials must be distinct/u);
  });

  it("never renders a credential in the refusal", () => {
    const rendered = renderThrownValue(() =>
      parseDatasetDatabaseProvisioningEnv({
        ...provisioningEnvironment,
        SUPABASE_PROJECT_REF: stagingRef,
      }),
    );
    expect(rendered).toContain("SUPABASE_PROJECT_REF");
    expect(rendered).not.toContain("dataset-secret");
    expect(rendered).not.toContain("owner-secret");
  });
});

describe("production training dataset environment", () => {
  const exportEnvironment = {
    APP_ENV: "production",
    APP_VERSION: "a".repeat(40),
    DATASET_DATABASE_URL: datasetUrl(productionRef),
    SUPABASE_PROJECT_REF: productionRef,
    TRAINING_DATASET_PSEUDONYM_KEY: "0f".repeat(32),
  } as const;

  it("returns the production export target", () => {
    expect(parseProductionTrainingDatasetEnv(exportEnvironment)).toEqual({
      appVersion: exportEnvironment.APP_VERSION,
      datasetUrl: exportEnvironment.DATASET_DATABASE_URL,
      projectRef: productionRef,
      pseudonymKey: exportEnvironment.TRAINING_DATASET_PSEUDONYM_KEY,
    });
  });

  it.each([
    ["APP_ENV", { APP_ENV: "staging" }],
    [
      "SUPABASE_PROJECT_REF",
      {
        DATASET_DATABASE_URL: datasetUrl(stagingRef),
        SUPABASE_PROJECT_REF: stagingRef,
      },
    ],
    [
      "TRAINING_DATASET_PSEUDONYM_KEY",
      { TRAINING_DATASET_PSEUDONYM_KEY: "0f" },
    ],
    ["APP_VERSION", { APP_VERSION: "local-development" }],
  ])("refuses an invalid %s", (name, override) => {
    const rendered = renderThrownValue(() =>
      parseProductionTrainingDatasetEnv({ ...exportEnvironment, ...override }),
    );
    expect(rendered).toContain(name);
    expect(rendered).not.toContain("dataset-secret");
    expect(rendered).not.toContain(
      exportEnvironment.TRAINING_DATASET_PSEUDONYM_KEY,
    );
  });
});
