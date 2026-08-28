import { describe, expect, it } from "vitest";

import { parseWorkflowsReadinessEnv } from "../src/internal/workflows-readiness-env.js";
import {
  hostedWorkflowsEnv,
  localWorkflowsEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

describe("workflows readiness environment", () => {
  it("returns the exact frozen readiness projection", () => {
    const config = parseWorkflowsReadinessEnv({
      ...hostedWorkflowsEnv,
      INNGEST_SIGNING_KEY: undefined,
    });

    expect(config).toEqual({
      appEnv: "staging",
      appVersion: "0123456789abcdef0123456789abcdef01234567",
      databaseUrl: hostedWorkflowsEnv.WORKER_DATABASE_URL,
      healthcheckToken: hostedWorkflowsEnv.HEALTHCHECK_TOKEN,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    "APP_ENV",
    "APP_VERSION",
    "HEALTHCHECK_TOKEN",
    "WORKER_DATABASE_URL",
  ])("requires %s", (key) => {
    expect(() =>
      parseWorkflowsReadinessEnv(omitEnvironmentKey(hostedWorkflowsEnv, key)),
    ).toThrow();
  });

  it("accepts the local worker projection", () => {
    expect(parseWorkflowsReadinessEnv(localWorkflowsEnv)).toMatchObject({
      appEnv: "local",
      databaseUrl: localWorkflowsEnv.WORKER_DATABASE_URL,
    });
  });
});
