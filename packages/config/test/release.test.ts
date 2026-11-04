import { describe, expect, it } from "vitest";

import { parseHostedDatabaseProvisioningEnv } from "../src/internal/release-env.js";
import { renderThrownValue } from "./fixtures.js";

const projectRef = "abcdefghijklmnopqrst";
const validEnvironment = {
  SUPABASE_ORG_ID: "bcdefghijklmnopqrstu",
  SUPABASE_PROJECT_REF: projectRef,
  SUPABASE_REGION: "us-east-1",
  DIRECT_URL: `postgresql://postgres.${projectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  WEB_DATABASE_URL: `postgresql://provena_web_login_blue.${projectRef}:web-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
  WORKER_DATABASE_URL: `postgresql://provena_worker_login_blue.${projectRef}:worker-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
} as const;

describe("hosted database provisioning environment", () => {
  it("returns one exact frozen staging target", () => {
    const config = parseHostedDatabaseProvisioningEnv(
      "staging",
      validEnvironment,
    );

    expect(config).toMatchObject({
      environment: "staging",
      organizationId: "bcdefghijklmnopqrstu",
      projectRef,
      region: "us-east-1",
      slot: "blue",
      web: { login: "provena_web_login_blue", runtime: "web" },
      worker: { login: "provena_worker_login_blue", runtime: "worker" },
    });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.web)).toBe(true);
    expect(Object.isFrozen(config.worker)).toBe(true);
  });

  it.each([
    "SUPABASE_ORG_ID",
    "SUPABASE_PROJECT_REF",
    "SUPABASE_REGION",
    "DIRECT_URL",
    "WEB_DATABASE_URL",
    "WORKER_DATABASE_URL",
  ])("requires %s", (name) => {
    expect(() =>
      parseHostedDatabaseProvisioningEnv("staging", {
        ...validEnvironment,
        [name]: undefined,
      }),
    ).toThrow();
  });

  it("accepts the direct IPv6 database endpoint", () => {
    const config = parseHostedDatabaseProvisioningEnv("production", {
      ...validEnvironment,
      DIRECT_URL: `postgresql://postgres:owner-secret@db.${projectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
    });

    expect(config.environment).toBe("production");
  });

  it("requires both consumers to use the same rotation slot", () => {
    expect(() =>
      parseHostedDatabaseProvisioningEnv("staging", {
        ...validEnvironment,
        WORKER_DATABASE_URL: `postgresql://provena_worker_login_green.${projectRef}:worker-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
      }),
    ).toThrow(/same rotation slot/u);
  });

  it.each([
    {
      DIRECT_URL: `postgresql://postgres.${projectRef}:web-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    },
    {
      WORKER_DATABASE_URL: `postgresql://provena_worker_login_blue.${projectRef}:web-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    },
  ])("requires distinct owner, web, and worker credentials", (overrides) => {
    expect(() =>
      parseHostedDatabaseProvisioningEnv("staging", {
        ...validEnvironment,
        ...overrides,
      }),
    ).toThrow(/credentials must be distinct/u);
  });

  it.each([
    [
      "DIRECT_URL",
      "postgresql://postgres:secret@localhost:5432/postgres?sslmode=require",
    ],
    [
      "DIRECT_URL",
      `postgresql://postgres.${projectRef}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=disable`,
    ],
    [
      "WEB_DATABASE_URL",
      `postgresql://provena_web_login_blue.zzzzzzzzzzzzzzzzzzzz:web-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    ],
    [
      "WORKER_DATABASE_URL",
      `postgresql://provena_worker_login_blue.${projectRef}:fake-local-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    ],
  ])("rejects an invalid %s target", (name, value) => {
    expect(() =>
      parseHostedDatabaseProvisioningEnv("staging", {
        ...validEnvironment,
        [name]: value,
      }),
    ).toThrow();
  });

  it("never includes database credentials in a validation error", () => {
    const secret = "do-not-print-release-secret";
    const invalidUrl = `postgresql://wrong-role:${secret}@localhost:6543/postgres?sslmode=require`;
    const rendered = renderThrownValue(() =>
      parseHostedDatabaseProvisioningEnv("staging", {
        ...validEnvironment,
        WEB_DATABASE_URL: invalidUrl,
      }),
    );

    expect(rendered).toContain("WEB_DATABASE_URL");
    expect(rendered).not.toContain(secret);
    expect(rendered).not.toContain(invalidUrl);
  });
});
