import { describe, expect, it } from "vitest";
import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "../src/internal/runtime-env.ts";
import {
  hostedWebEnv,
  hostedWorkflowsEnv,
  localWebEnv,
  localWorkflowsEnv,
} from "./fixtures.ts";

const privateWeb = {
  ...localWebEnv,
  APP_ORIGIN: "http://127.0.0.1:3100",
  WORKFLOWS_ORIGIN: "http://127.0.0.1:3103",
  WORKFLOWS_INTERNAL_BASE_URL: "http://127.0.0.1:3103",
  INNGEST_BASE_URL: "http://127.0.0.1:8388",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55921",
  DATABASE_URL:
    "postgresql://provena_web_login:test-only@127.0.0.1:55922/postgres?sslmode=disable",
};
const privateWorkflows = {
  ...localWorkflowsEnv,
  APP_ORIGIN: privateWeb.APP_ORIGIN,
  WORKFLOWS_ORIGIN: privateWeb.WORKFLOWS_ORIGIN,
  INNGEST_BASE_URL: privateWeb.INNGEST_BASE_URL,
  WORKER_DATABASE_URL:
    "postgresql://provena_worker_login:test-only@127.0.0.1:55922/postgres?sslmode=disable",
};

describe("isolated local acceptance rig", () => {
  it.each(["local", "test"])(
    "accepts the fixed private ports in %s",
    (appEnv) => {
      expect(() =>
        parseWebServerEnv({
          ...privateWeb,
          APP_ENV: appEnv,
          NEXT_PUBLIC_APP_ENV: appEnv,
        }),
      ).not.toThrow();
      expect(() =>
        parseWorkflowsEnv({ ...privateWorkflows, APP_ENV: appEnv }),
      ).not.toThrow();
    },
  );

  it("accepts localhost origins so the rig has a separate browser cookie jar", () => {
    expect(() =>
      parseWebServerEnv({
        ...privateWeb,
        APP_ORIGIN: "http://localhost:3100",
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:55921",
      }),
    ).not.toThrow();
    expect(() =>
      parseWorkflowsEnv({
        ...privateWorkflows,
        APP_ORIGIN: "http://localhost:3100",
      }),
    ).not.toThrow();
  });

  it("admits the isolated migration rehearsal database with the same runtime roles", () => {
    expect(() =>
      parseWebServerEnv({
        ...privateWeb,
        DATABASE_URL: privateWeb.DATABASE_URL.replace(":55922", ":55832"),
      }),
    ).not.toThrow();
    expect(() =>
      parseWorkflowsEnv({
        ...privateWorkflows,
        WORKER_DATABASE_URL: privateWorkflows.WORKER_DATABASE_URL.replace(
          ":55922",
          ":55832",
        ),
      }),
    ).not.toThrow();
  });

  it.each([
    ["APP_ORIGIN", "http://127.0.0.1:3104"],
    ["WORKFLOWS_ORIGIN", "http://127.0.0.1:3104"],
    ["WORKFLOWS_INTERNAL_BASE_URL", "http://127.0.0.1:3104"],
    ["INNGEST_BASE_URL", "http://127.0.0.1:8389"],
    ["NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:55923"],
    [
      "DATABASE_URL",
      "postgresql://provena_web_login:test-only@127.0.0.1:55923/postgres",
    ],
    [
      "DATABASE_URL",
      "postgresql://provena_worker_login:test-only@127.0.0.1:55922/postgres",
    ],
    ["DATABASE_URL", "postgresql://provena_web_login@127.0.0.1:55922/postgres"],
    [
      "DATABASE_URL",
      "postgresql://provena_web_login:test-only@127.0.0.1:55922/postgres?sslmode=require",
    ],
    [
      "DATABASE_URL",
      "postgresql://provena_web_login:test-only@database.example:55922/postgres",
    ],
    ["WORKFLOWS_ORIGIN", "http://workflows.example:3103"],
    ["WORKFLOWS_ORIGIN", "https://127.0.0.1:3103"],
    ["NEXT_PUBLIC_SUPABASE_URL", "http://supabase.example:55921"],
  ])("still refuses %s=%s", (key, value) => {
    expect(() => parseWebServerEnv({ ...privateWeb, [key]: value })).toThrow(
      key,
    );
  });

  it.each([
    ["APP_ORIGIN", privateWeb.APP_ORIGIN],
    ["WORKFLOWS_ORIGIN", privateWeb.WORKFLOWS_ORIGIN],
    ["WORKFLOWS_INTERNAL_BASE_URL", privateWeb.WORKFLOWS_INTERNAL_BASE_URL],
    ["INNGEST_BASE_URL", privateWeb.INNGEST_BASE_URL],
    ["NEXT_PUBLIC_SUPABASE_URL", privateWeb.NEXT_PUBLIC_SUPABASE_URL],
    ["DATABASE_URL", privateWeb.DATABASE_URL],
  ])("does not admit private %s when hosted", (key, value) => {
    expect(() => parseWebServerEnv({ ...hostedWebEnv, [key]: value })).toThrow(
      key,
    );
  });

  it("keeps hosted and local worker database roles distinct", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        WORKER_DATABASE_URL: privateWorkflows.WORKER_DATABASE_URL,
      }),
    ).toThrow("WORKER_DATABASE_URL");
    expect(() =>
      parseWorkflowsEnv({
        ...privateWorkflows,
        WORKER_DATABASE_URL: privateWeb.DATABASE_URL,
      }),
    ).toThrow("WORKER_DATABASE_URL");
  });
});
