import { describe, expect, it } from "vitest";

import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "../src/internal/runtime-env.js";
import { parseWebPublicEnv } from "../src/internal/web-public-env.js";
import {
  hostedWebEnv,
  hostedWebPublicEnv,
  hostedWorkflowsEnv,
  renderThrownValue,
} from "./fixtures.js";

describe("configuration error safety", () => {
  it("rejects a privileged browser key without echoing it", () => {
    const secretKey = "sb_secret_do-not-print-browser-secret";
    const rendered = renderThrownValue(() =>
      parseWebPublicEnv({
        ...hostedWebPublicEnv,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secretKey,
      }),
    );

    expect(rendered).toContain("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    expect(rendered).not.toContain(secretKey);
  });

  it("identifies the invalid web variable without echoing its credentials", () => {
    const password = "do-not-print-web-password";
    const databaseUrl = `postgresql://wrong_role:${password}@db.example.invalid:6543/postgres?sslmode=require`;
    const rendered = renderThrownValue(() =>
      parseWebServerEnv({ ...hostedWebEnv, DATABASE_URL: databaseUrl }),
    );

    expect(rendered).toContain("DATABASE_URL");
    expect(rendered).not.toContain(password);
    expect(rendered).not.toContain(databaseUrl);
  });

  it("identifies the invalid workflow variable without echoing its credentials", () => {
    const password = "do-not-print-worker-password";
    const workerDatabaseUrl = `postgresql://wrong_role:${password}@db.example.invalid:6543/postgres?sslmode=require`;
    const rendered = renderThrownValue(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        WORKER_DATABASE_URL: workerDatabaseUrl,
      }),
    );

    expect(rendered).toContain("WORKER_DATABASE_URL");
    expect(rendered).not.toContain(password);
    expect(rendered).not.toContain(workerDatabaseUrl);
  });
});
