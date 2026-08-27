import { describe, expect, it } from "vitest";

import { createWebTestEnv, createWorkflowsTestEnv } from "../src/test.js";
import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "../src/internal/runtime-env.js";

describe("test environment factories", () => {
  it("creates an isolated, safe web environment accepted by the parser", () => {
    const environment = createWebTestEnv();
    const config = parseWebServerEnv(environment);

    expect(environment).toMatchObject({
      APP_ENV: "test",
      INNGEST_DEV: "1",
      LOG_LEVEL: "debug",
      OTEL_SERVICE_NAME: "provena-web",
    });
    expect(environment.DATABASE_URL).toContain("provena_web_login");
    expect(environment.DATABASE_URL).toMatch(/@(?:127\.0\.0\.1|localhost):/);
    expect(config.appEnv).toBe("test");
    expect(config.inngestDev).toBe(true);
    expect(Object.isFrozen(environment)).toBe(true);
  });

  it("creates an isolated, safe workflows environment accepted by the parser", () => {
    const environment = createWorkflowsTestEnv();
    const config = parseWorkflowsEnv(environment);

    expect(environment).toMatchObject({
      APP_ENV: "test",
      INNGEST_DEV: "1",
      LOG_LEVEL: "debug",
      OTEL_SERVICE_NAME: "provena-workflows",
    });
    expect(environment.WORKER_DATABASE_URL).toContain("provena_worker_login");
    expect(environment.WORKER_DATABASE_URL).toMatch(
      /@(?:127\.0\.0\.1|localhost):/,
    );
    expect(config.appEnv).toBe("test");
    expect(config.inngestDev).toBe(true);
    expect(Object.isFrozen(environment)).toBe(true);
  });

  it("applies explicit overrides without mutating another factory result", () => {
    const baseline = createWebTestEnv();
    const overridden = createWebTestEnv({ APP_VERSION: "test-override" });

    expect(baseline.APP_VERSION).not.toBe("test-override");
    expect(overridden.APP_VERSION).toBe("test-override");
    expect(createWebTestEnv()).toEqual(baseline);
  });
});
