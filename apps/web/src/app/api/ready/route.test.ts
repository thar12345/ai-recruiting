// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadWebReadinessConfig } from "@provena/config/web-readiness";
import {
  createDatabase,
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  type Database,
} from "@provena/database";

import { GET } from "./route";

vi.mock("@provena/config/web-readiness", () => ({
  loadWebReadinessConfig: vi.fn(),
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
    "postgresql://provena_web_login_blue.project:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
  healthcheckToken: "test-only-healthcheck-token",
} as const);

const revision = MAX_SCHEMA_REVISION;
const minimumRuntimeRevision = "20260827114317";
const loadConfig = vi.mocked(loadWebReadinessConfig);
const createRuntimeDatabase = vi.mocked(createDatabase);

function readinessRequest(token: string = config.healthcheckToken): Request {
  return new Request("https://staging.provena.example/api/ready", {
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
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual(expected);
}

describe("web readiness route", () => {
  beforeEach(() => {
    loadConfig.mockReturnValue(config);
    vi.setSystemTime(new Date("2026-08-28T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([undefined, "", "wrong-token"])(
    "rejects an invalid bearer credential without touching the database",
    async (token) => {
      const request =
        token === undefined
          ? new Request("https://staging.provena.example/api/ready")
          : readinessRequest(token);

      const response = await GET(request);

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      await expectJson(response, { status: "unauthorized" });
      expect(createRuntimeDatabase).not.toHaveBeenCalled();
    },
  );

  it("returns the compatible schema revision and closes the database", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    createRuntimeDatabase.mockReturnValue(database);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    await expectJson(response, {
      minimumRuntimeSchemaRevision: minimumRuntimeRevision,
      runtimeMaximumSchemaRevision: MAX_SCHEMA_REVISION,
      runtimeMinimumSchemaRevision: MIN_SCHEMA_REVISION,
      schemaRevision: revision,
      status: "ready",
    });
    expect(createRuntimeDatabase).toHaveBeenCalledWith(config.databaseUrl, {
      runtime: "web-readiness",
    });
    expect(database.checkSchemaCompatibility).toHaveBeenCalledOnce();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("reports an incompatible schema after closing the database", async () => {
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
        service: "provena-web",
        timestamp: "2026-08-28T12:00:00.000Z",
      }),
    );
  });

  it("maps a database failure to one safe response and still closes", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    vi.mocked(database.checkSchemaCompatibility).mockRejectedValue(
      new Error("postgresql://secret@database.invalid"),
    );
    createRuntimeDatabase.mockReturnValue(database);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.join(" ")).not.toContain("secret");
  });

  it("treats a failed database close as unavailable", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    vi.mocked(database.close).mockRejectedValue(new Error("close failed"));
    createRuntimeDatabase.mockReturnValue(database);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("maps invalid runtime configuration to initializing", async () => {
    loadConfig.mockImplementation(() => {
      throw new Error("DATABASE_URL=postgresql://secret");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "initializing",
      status: "unavailable",
    });
    expect(createRuntimeDatabase).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        app_version: "unknown",
        environment: "unknown",
        event: "readiness_failed",
        level: "error",
        reason: "initializing",
        service: "provena-web",
        timestamp: "2026-08-28T12:00:00.000Z",
      }),
    );
    expect(log.mock.calls[0]?.join(" ")).not.toContain("secret");
  });
});
