import type { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  adapterOptions: [] as {
    disposeExternalPool?: boolean;
    onPoolError?: (error: Error) => void;
  }[],
  clients: 0,
  disconnect: vi.fn<() => Promise<void>>(),
  failNextConstruction: false,
  pools: [] as unknown[],
  queryRaw: vi.fn(),
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor(pool: unknown, options: (typeof probe.adapterOptions)[number]) {
      probe.pools.push(pool);
      probe.adapterOptions.push(options);
    }
  },
}));

vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: {
    TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" },
  },
  PrismaClient: class {
    readonly $disconnect = probe.disconnect;
    readonly $queryRaw = probe.queryRaw;
    constructor() {
      if (probe.failNextConstruction) {
        probe.failNextConstruction = false;
        throw new Error("construction failed");
      }
      probe.clients += 1;
    }
  },
}));

import { createDatabase, RuntimeDatabaseError } from "../src/client.js";
import {
  resetSharedDatabaseRuntimes,
  sharedDatabaseRuntimeStatistics,
} from "../src/shared-database-runtime.js";

const connectionString =
  "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres?sslmode=disable";
const otherConnectionString =
  "postgresql://provena_web_login:test-only@127.0.0.1:54323/postgres?sslmode=disable";

describe("shared web database runtime", () => {
  beforeEach(async () => {
    await resetSharedDatabaseRuntimes();
    probe.clients = 0;
    probe.disconnect.mockReset().mockResolvedValue(undefined);
    probe.failNextConstruction = false;
    probe.pools.length = 0;
    probe.adapterOptions.length = 0;
    probe.queryRaw.mockReset();
  });

  it("constructs one client and pool for every web facade once warm", async () => {
    const first = createDatabase(connectionString, { runtime: "web" });
    const second = createDatabase(connectionString, { runtime: "web" });

    expect(probe.clients).toBe(1);
    expect(probe.pools).toHaveLength(1);
    expect(sharedDatabaseRuntimeStatistics()).toMatchObject({
      constructions: 1,
      runtimes: 1,
    });

    await Promise.all([first.close(), second.close()]);
    const third = createDatabase(connectionString, { runtime: "web" });

    expect(probe.clients).toBe(1);
    expect(sharedDatabaseRuntimeStatistics().constructions).toBe(1);
    await third.close();
    expect(probe.disconnect).not.toHaveBeenCalled();
  });

  it("returns distinct facades and closes only the facade that was closed", async () => {
    probe.queryRaw.mockResolvedValue([
      { currentRevision: null, minimumRuntimeRevision: null },
    ]);
    const closing = createDatabase(connectionString, { runtime: "web" });
    const open = createDatabase(connectionString, { runtime: "web" });

    expect(closing).not.toBe(open);
    await closing.close();
    await closing.close();

    await expect(closing.checkSchemaCompatibility()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await open.checkSchemaCompatibility();
    expect(probe.queryRaw).toHaveBeenCalledOnce();
    await open.close();
  });

  it("separates runtimes, profiles and connection strings", async () => {
    const handles = [
      createDatabase(connectionString, { runtime: "web" }),
      createDatabase(otherConnectionString, { runtime: "web" }),
      createDatabase(connectionString, { runtime: "web-readiness" }),
      createDatabase(connectionString, {
        runtime: "web",
        executionProfile: "slack-interaction",
      }),
    ];

    expect(probe.clients).toBe(4);
    expect(sharedDatabaseRuntimeStatistics().runtimes).toBe(2);
    await Promise.all(handles.map((handle) => handle.close()));
  });

  it.each(["worker", "worker-readiness", "web-readiness"] as const)(
    "builds a private client and disconnects it on close for %s",
    async (runtime) => {
      const first = createDatabase(connectionString, { runtime });
      const second = createDatabase(connectionString, { runtime });

      expect(probe.clients).toBe(2);
      expect(sharedDatabaseRuntimeStatistics().constructions).toBe(0);
      await first.close();
      await first.close();
      expect(probe.disconnect).toHaveBeenCalledOnce();
      await second.close();
      expect(probe.disconnect).toHaveBeenCalledTimes(2);
    },
  );

  it("disconnects the slack interaction profile on close", async () => {
    const database = createDatabase(connectionString, {
      runtime: "web",
      executionProfile: "slack-interaction",
    });

    await database.close();

    expect(probe.disconnect).toHaveBeenCalledOnce();
  });

  it("does not retain a construction that throws", async () => {
    probe.failNextConstruction = true;
    expect(() => createDatabase(connectionString, { runtime: "web" })).toThrow(
      RuntimeDatabaseError,
    );
    expect(sharedDatabaseRuntimeStatistics().runtimes).toBe(0);

    const retry = createDatabase(connectionString, { runtime: "web" });

    expect(probe.clients).toBe(1);
    expect(sharedDatabaseRuntimeStatistics().constructions).toBe(1);
    await retry.close();
  });

  it("keeps the runtime across a module reload", async () => {
    const first = createDatabase(connectionString, { runtime: "web" });
    vi.resetModules();
    const reloaded = await import("../src/client.js");
    const reloadedRuntime = await import("../src/shared-database-runtime.js");

    const second = reloaded.createDatabase(connectionString, {
      runtime: "web",
    });

    expect(probe.clients).toBe(1);
    expect(
      reloadedRuntime.sharedDatabaseRuntimeStatistics().constructions,
    ).toBe(1);
    await Promise.all([first.close(), second.close()]);
  });

  it("keeps the shared pool alive when the adapter would dispose it", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });
    const worker = createDatabase(connectionString, { runtime: "worker" });

    expect(probe.adapterOptions.map((o) => o.disposeExternalPool)).toEqual([
      false,
      true,
    ]);
    await Promise.all([web.close(), worker.close()]);
  });

  it("counts idle pool errors on the shared pool without keeping their text", async () => {
    const onError = vi.fn();
    const database = createDatabase(connectionString, {
      runtime: "web",
      onError,
    });

    probe.adapterOptions[0]?.onPoolError?.(
      new Error("password authentication failed for user provena_web_login"),
    );

    expect(sharedDatabaseRuntimeStatistics().poolErrors).toBe(1);
    expect(onError).not.toHaveBeenCalled();
    await database.close();
  });

  it("attaches no listener to the shared pool", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    const pool = probe.pools[0] as EventEmitter;
    expect(pool.listenerCount("release")).toBe(0);
    await database.close();
  });

  describe("under the Vercel runtime", () => {
    const requestContext = Symbol.for("@vercel/request-context");

    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubEnv("VERCEL_URL", "provena.example");
      vi.stubEnv("VERCEL_REGION", "iad1");
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });

    it("a connection release schedules no after-response work", async () => {
      const waitUntil = vi.fn();
      vi.stubGlobal(requestContext, { get: () => ({ waitUntil }) });
      const database = createDatabase(connectionString, { runtime: "web" });

      (probe.pools[0] as EventEmitter).emit("release", undefined, {});

      expect(vi.getTimerCount()).toBe(0);
      expect(waitUntil).not.toHaveBeenCalled();
      await database.close();
    });
  });

  it("reports one database handle per facade without constructing again", async () => {
    const report = vi.fn();
    const first = createDatabase(connectionString, {
      runtime: "web",
      readDiagnostics: report,
    });
    const second = createDatabase(connectionString, {
      runtime: "web",
      readDiagnostics: report,
    });

    expect(probe.clients).toBe(1);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "database_handle" }),
    );
    await Promise.all([first.close(), second.close()]);
  });
});
