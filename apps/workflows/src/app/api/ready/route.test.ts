// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadWorkflowsReadinessConfig } from "@provena/config/workflows-readiness";
import {
  createDatabase,
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  type Database,
} from "@provena/database";

import { GET } from "./route";

vi.mock("@provena/config/workflows-readiness", () => ({
  loadWorkflowsReadinessConfig: vi.fn(),
}));

vi.mock("@provena/database", () => ({
  createDatabase: vi.fn(),
  MAX_SCHEMA_REVISION: "20260828115502",
  MIN_SCHEMA_REVISION: "20260828111059",
}));

const config = Object.freeze({
  appEnv: "staging",
  appVersion: "0123456789abcdef0123456789abcdef01234567",
  databaseUrl:
    "postgresql://provena_worker_login_blue.project:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
  healthcheckToken: "test-only-healthcheck-token",
} as const);

const loadConfig = vi.mocked(loadWorkflowsReadinessConfig);
const createRuntimeDatabase = vi.mocked(createDatabase);

function readinessRequest(token: string = config.healthcheckToken): Request {
  return new Request("https://workflows-staging.provena.example/api/ready", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

function databaseHandle(
  compatibility: Awaited<ReturnType<Database["checkSchemaCompatibility"]>>,
) {
  return {
    checkSchemaCompatibility: vi.fn().mockResolvedValue(compatibility),
    close: vi.fn().mockResolvedValue(undefined),
  } satisfies Database;
}

async function expectJson(response: Response, expected: unknown) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(expected);
}

describe("workflows readiness route", () => {
  beforeEach(() => {
    loadConfig.mockReturnValue(config);
    vi.setSystemTime(new Date("2026-08-28T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects an invalid bearer credential without touching the database", async () => {
    const response = await GET(readinessRequest("wrong-token"));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    await expectJson(response, { status: "unauthorized" });
    expect(createRuntimeDatabase).not.toHaveBeenCalled();
  });

  it("returns the compatible schema revision and closes the database", async () => {
    const database = databaseHandle({
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: "20260827114317",
      status: "compatible",
    });
    createRuntimeDatabase.mockReturnValue(database);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    await expectJson(response, {
      minimumRuntimeSchemaRevision: "20260827114317",
      runtimeMaximumSchemaRevision: MAX_SCHEMA_REVISION,
      runtimeMinimumSchemaRevision: MIN_SCHEMA_REVISION,
      schemaRevision: MAX_SCHEMA_REVISION,
      status: "ready",
    });
    expect(createRuntimeDatabase).toHaveBeenCalledWith(config.databaseUrl, {
      runtime: "worker-readiness",
    });
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("maps a database failure to a safe unavailable response", async () => {
    createRuntimeDatabase.mockImplementation(() => {
      throw new Error("postgresql://secret@database.invalid");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.join(" ")).not.toContain("secret");
  });

  it("reports incompatible schema state after closing the database", async () => {
    const database = databaseHandle({ status: "incompatible" });
    createRuntimeDatabase.mockReturnValue(database);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "schema_incompatible",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        app_version: config.appVersion,
        environment: config.appEnv,
        event: "readiness_failed",
        level: "error",
        reason: "schema_incompatible",
        service: "provena-workflows",
        timestamp: "2026-08-28T12:00:00.000Z",
      }),
    );
  });

  it("maps invalid runtime configuration to initializing", async () => {
    loadConfig.mockImplementation(() => {
      throw new Error("WORKER_DATABASE_URL=postgresql://secret");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "initializing",
      status: "unavailable",
    });
    expect(createRuntimeDatabase).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.join(" ")).not.toContain("secret");
  });
});
