import assert from "node:assert/strict";
import test from "node:test";

import PgClient from "pg/lib/client.js";

import {
  resolveLocalDatabaseConnectionUrl,
  type LocalDatabaseConnectionUrl,
} from "./local-database-connection.js";
import {
  createLocalDatabaseStateClient,
  type LocalDatabaseStateClientDependencies,
  LocalDatabaseStateClientError,
  type LocalDatabaseStatePgConfig,
  type LocalDatabaseStatePgDriver,
} from "./local-database-state-client.js";

const canonicalUrl = resolveLocalDatabaseConnectionUrl();
const fixedMessage = "The local database client is unavailable.";

interface SuccessfulFixture {
  readonly calls: string[];
  readonly createReceivers: unknown[];
  readonly dependencies: LocalDatabaseStateClientDependencies;
  readonly driverReceivers: unknown[];
  readonly queryTexts: string[];
  readonly readConfig: () => LocalDatabaseStatePgConfig | undefined;
  readonly rows: unknown[];
}

function successfulDriver(
  result: unknown = { command: "SELECT", rowCount: 0, rows: [] },
): LocalDatabaseStatePgDriver {
  return {
    connect: (callback) => {
      callback(null);
    },
    end: (callback) => {
      callback();
    },
    query: (_text, callback) => {
      callback(null, result);
    },
  };
}

function successfulFixture(): SuccessfulFixture {
  const calls: string[] = [];
  const createReceivers: unknown[] = [];
  const driverReceivers: unknown[] = [];
  const queryTexts: string[] = [];
  const rows: unknown[] = [{ value: "one" }];
  let config: LocalDatabaseStatePgConfig | undefined;
  const result = Object.create(null) as Record<PropertyKey, unknown>;
  Object.defineProperties(result, {
    command: { enumerable: true, value: "SELECT" },
    diagnostic: {
      enumerable: true,
      get: () => {
        throw new Error("unrelated-sensitive-diagnostic");
      },
    },
    rowCount: { enumerable: true, value: 1 },
    rows: { enumerable: true, value: rows },
  });

  const driver = Object.freeze({
    connect: function (this: unknown, callback: (error?: unknown) => void) {
      calls.push("connect");
      driverReceivers.push(this);
      callback(null);
    },
    end: function (this: unknown, callback: (error?: unknown) => void) {
      calls.push("end");
      driverReceivers.push(this);
      callback();
    },
    query: function (
      this: unknown,
      text: string,
      callback: (error: unknown, value?: unknown) => void,
    ) {
      calls.push("query");
      driverReceivers.push(this);
      queryTexts.push(text);
      callback(null, result);
    },
  } satisfies LocalDatabaseStatePgDriver);

  const dependencies = Object.freeze({
    createClient: function (
      this: unknown,
      suppliedConfig: LocalDatabaseStatePgConfig,
    ): LocalDatabaseStatePgDriver {
      calls.push("create");
      createReceivers.push(this);
      config = suppliedConfig;
      return driver;
    },
  } satisfies LocalDatabaseStateClientDependencies);

  return {
    calls,
    createReceivers,
    dependencies,
    driverReceivers,
    queryTexts,
    readConfig: () => config,
    rows,
  };
}

function assertInertReceiver(value: unknown): void {
  assert.equal(typeof value, "object");
  assert.notEqual(value, null);
  assert.equal(Object.getPrototypeOf(value), null);
  assert.equal(Object.isFrozen(value), true);
}

function assertFixedError(error: unknown): boolean {
  assert.equal(error instanceof LocalDatabaseStateClientError, true);
  assert.equal((error as Error).name, "LocalDatabaseStateClientError");
  assert.equal((error as Error).message, fixedMessage);
  assert.equal((error as Error).message.includes(canonicalUrl), false);
  assert.equal(Object.hasOwn(error as object, "cause"), false);
  return true;
}

function dependenciesForDriver(
  driver: unknown,
): LocalDatabaseStateClientDependencies {
  return {
    createClient: () => driver as LocalDatabaseStatePgDriver,
  };
}

function queryDriver(value: unknown): LocalDatabaseStatePgDriver {
  return {
    connect: (callback) => {
      callback(null);
    },
    end: (callback) => {
      callback();
    },
    query: (_text, callback) => {
      callback(null, value);
    },
  };
}

test("pins one null-prototype pg client configuration", async () => {
  const fixture = successfulFixture();
  const client = createLocalDatabaseStateClient(
    canonicalUrl,
    fixture.dependencies,
  );
  const config = fixture.readConfig();
  assert.notEqual(config, undefined);
  assert.equal(Object.getPrototypeOf(config), null);
  assert.equal(Object.isFrozen(config), true);
  const enumerableConfigNames = [
    "application_name",
    "binary",
    "client_encoding",
    "connectionTimeoutMillis",
    "database",
    "enableChannelBinding",
    "host",
    "idle_in_transaction_session_timeout",
    "keepAlive",
    "lock_timeout",
    "options",
    "pipeline",
    "port",
    "query_timeout",
    "replication",
    "ssl",
    "sslnegotiation",
    "statement_timeout",
    "user",
  ];
  assert.deepEqual(Object.keys(config ?? {}).sort(), enumerableConfigNames);
  assert.deepEqual(
    Object.getOwnPropertyNames(config ?? {}).sort(),
    [...enumerableConfigNames, "password"].sort(),
  );
  assert.equal(config?.application_name, "provena_local_database_state");
  assert.equal(config?.binary, false);
  assert.equal(config?.client_encoding, "UTF8");
  assert.equal(config?.connectionTimeoutMillis, 10_000);
  assert.equal(config?.database === "postgres", true);
  assert.equal(config?.enableChannelBinding, false);
  assert.equal(config?.host === "127.0.0.1", true);
  assert.equal(config?.idle_in_transaction_session_timeout, 30_000);
  assert.equal(config?.keepAlive, false);
  assert.equal(config?.lock_timeout, 1_000);
  assert.equal(config?.options, "-c search_path=");
  const password = Object.getOwnPropertyDescriptor(config, "password");
  assert.equal(password?.enumerable, false);
  assert.equal(password?.configurable, false);
  assert.equal(password?.writable, false);
  assert.equal(password?.value === "postgres", true);
  assert.equal(config?.pipeline, false);
  assert.equal(config?.port === 54_322, true);
  assert.equal(config?.query_timeout, 35_000);
  assert.equal(config?.replication, "false");
  assert.equal(config?.ssl, false);
  assert.equal(config?.sslnegotiation, "postgres");
  assert.equal(config?.statement_timeout, 30_000);
  assert.equal(config?.user === "postgres", true);
  assert.deepEqual(fixture.calls, ["create"]);

  const plantedReceiver = new Proxy(Object.create(null) as object, {
    get: () => {
      throw new Error("planted-sensitive-receiver");
    },
  });
  assert.equal(
    await Reflect.apply(client.connect, plantedReceiver, [plantedReceiver]),
    true,
  );
  const result = await Reflect.apply(client.query, plantedReceiver, [
    "select 1",
    plantedReceiver,
  ]);
  fixture.rows.push({ value: "late" });
  assert.deepEqual(Object.keys(result), ["command", "rowCount", "rows"]);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.rows), true);
  assert.notEqual(result.rows, fixture.rows);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0], fixture.rows[0]);
  assert.equal(result.command, "SELECT");
  assert.equal(result.rowCount, 1);
  assert.equal(await Reflect.apply(client.end, plantedReceiver, []), true);

  assert.equal(Object.isFrozen(client), true);
  assert.deepEqual(Object.keys(client).sort(), ["connect", "end", "query"]);
  assert.deepEqual(fixture.calls, ["create", "connect", "query", "end"]);
  assert.deepEqual(fixture.queryTexts, ["select 1"]);
  assert.equal(fixture.createReceivers.length, 1);
  assertInertReceiver(fixture.createReceivers[0]);
  assert.equal(fixture.driverReceivers.length, 3);
  for (const receiver of fixture.driverReceivers) assertInertReceiver(receiver);
  assert.equal(fixture.driverReceivers[0], fixture.driverReceivers[1]);
  assert.equal(fixture.driverReceivers[1], fixture.driverReceivers[2]);
});

test("does not expose configuration through inherited optional pg fields", () => {
  const properties = [
    "Promise",
    "connection",
    "connectionString",
    "scramMaxIterations",
    "stream",
    "types",
  ];
  const previous = new Map<PropertyKey, PropertyDescriptor | undefined>();
  let inheritedReads = 0;
  let receivedExactConnection = false;
  for (const property of properties) {
    previous.set(
      property,
      Object.getOwnPropertyDescriptor(Object.prototype, property),
    );
    Object.defineProperty(Object.prototype, property, {
      configurable: true,
      get: () => {
        inheritedReads += 1;
        throw new Error(canonicalUrl);
      },
    });
  }
  try {
    createLocalDatabaseStateClient(canonicalUrl, {
      createClient: (config) => {
        receivedExactConnection =
          config.host === "127.0.0.1" &&
          config.port === 54_322 &&
          config.user === "postgres" &&
          config.password === "postgres" &&
          config.database === "postgres";
        assert.equal(
          (config as ClientConfigWithOptionalFields).Promise,
          undefined,
        );
        assert.equal(
          (config as ClientConfigWithOptionalFields).connection,
          undefined,
        );
        assert.equal(config.connectionString, undefined);
        assert.equal(
          (config as ClientConfigWithOptionalFields).scramMaxIterations,
          undefined,
        );
        assert.equal(
          (config as ClientConfigWithOptionalFields).stream,
          undefined,
        );
        assert.equal(
          (config as ClientConfigWithOptionalFields).types,
          undefined,
        );
        return successfulDriver();
      },
    });
  } finally {
    for (const property of properties) {
      const descriptor = previous.get(property);
      if (descriptor === undefined) {
        Reflect.deleteProperty(Object.prototype, property);
      } else {
        Object.defineProperty(Object.prototype, property, descriptor);
      }
    }
  }
  assert.equal(receivedExactConnection, true);
  assert.equal(inheritedReads, 0);
});

interface ClientConfigWithOptionalFields {
  readonly Promise?: unknown;
  readonly connection?: unknown;
  readonly scramMaxIterations?: unknown;
  readonly stream?: unknown;
  readonly types?: unknown;
}

test("rejects noncanonical endpoints before observing dependencies", () => {
  let dependencyReads = 0;
  const dependencies = new Proxy(Object.create(null) as object, {
    get: () => {
      dependencyReads += 1;
      throw new Error(canonicalUrl);
    },
  });
  const trappedUrl = new Proxy(Object.create(null) as object, {
    get: () => {
      throw new Error(canonicalUrl);
    },
  });
  const invalidValues: unknown[] = [
    "",
    canonicalUrl.replace("54322", "54323"),
    `${canonicalUrl}?sslmode=require`,
    new String(canonicalUrl),
    trappedUrl,
  ];

  for (const value of invalidValues) {
    assert.throws(
      () =>
        createLocalDatabaseStateClient(
          value as LocalDatabaseConnectionUrl,
          dependencies as LocalDatabaseStateClientDependencies,
        ),
      assertFixedError,
    );
  }
  assert.equal(dependencyReads, 0);
});

test("captures dependencies and driver methods once as own data", async () => {
  const calls: string[] = [];
  const driver = {
    connect: (callback) => {
      calls.push("original-connect");
      callback();
    },
    end: (callback) => {
      calls.push("original-end");
      callback();
    },
    query: (_text, callback) => {
      calls.push("original-query");
      callback(null, { command: "SELECT", rowCount: 0, rows: [] });
    },
  } satisfies LocalDatabaseStatePgDriver;
  const dependencies = {
    createClient: () => driver,
  } satisfies LocalDatabaseStateClientDependencies;
  const client = createLocalDatabaseStateClient(canonicalUrl, dependencies);

  driver.connect = () => {
    calls.push("replacement-connect");
  };
  driver.end = () => {
    calls.push("replacement-end");
  };
  driver.query = () => {
    calls.push("replacement-query");
  };
  dependencies.createClient = () => {
    throw new Error(canonicalUrl);
  };

  await client.connect();
  await client.query("select 1");
  await client.end();
  assert.deepEqual(calls, [
    "original-connect",
    "original-query",
    "original-end",
  ]);
});

test("does not invoke dependency or driver accessors", () => {
  let reads = 0;
  const dependencyAccessor = Object.create(null) as object;
  Object.defineProperty(dependencyAccessor, "createClient", {
    get: () => {
      reads += 1;
      throw new Error(canonicalUrl);
    },
  });
  assert.throws(
    () =>
      createLocalDatabaseStateClient(
        canonicalUrl,
        dependencyAccessor as LocalDatabaseStateClientDependencies,
      ),
    assertFixedError,
  );

  const driverAccessor = Object.create(null) as Record<PropertyKey, unknown>;
  Object.defineProperties(driverAccessor, {
    connect: {
      get: () => {
        reads += 1;
        throw new Error(canonicalUrl);
      },
    },
    end: { value: () => undefined },
    query: { value: () => undefined },
  });
  assert.throws(
    () =>
      createLocalDatabaseStateClient(
        canonicalUrl,
        dependenciesForDriver(driverAccessor),
      ),
    assertFixedError,
  );
  assert.equal(reads, 0);
});

test("redacts factory failures and contains rejected factory values", async () => {
  const rejected = Promise.reject(new Error(canonicalUrl));
  const failures: unknown[] = [
    {
      createClient: () => {
        throw new Error(canonicalUrl);
      },
    },
    { createClient: () => rejected },
    { createClient: () => null },
  ];

  for (const dependencies of failures) {
    assert.throws(
      () =>
        createLocalDatabaseStateClient(
          canonicalUrl,
          dependencies as LocalDatabaseStateClientDependencies,
        ),
      assertFixedError,
    );
  }
  await new Promise((resolve) => setImmediate(resolve));
});

test("fails closed on throws, callback errors, and non-undefined returns", async () => {
  let thenReads = 0;
  const thenable = Object.create(null) as object;
  Object.defineProperty(thenable, "then", {
    get: () => {
      thenReads += 1;
      throw new Error(canonicalUrl);
    },
  });
  const operations: Array<(callback: (error?: unknown) => void) => unknown> = [
    () => {
      throw new Error(canonicalUrl);
    },
    (callback) => {
      callback(new Error(canonicalUrl));
    },
    (callback) => {
      callback();
      throw new Error(canonicalUrl);
    },
    (callback) => {
      callback();
      return true;
    },
    () => Promise.reject(new Error(canonicalUrl)),
    () => thenable,
    (callback) => {
      callback();
      callback();
    },
  ];

  for (const operation of operations) {
    const client = createLocalDatabaseStateClient(
      canonicalUrl,
      dependenciesForDriver({
        ...successfulDriver(),
        connect: operation,
      } satisfies LocalDatabaseStatePgDriver),
    );
    await assert.rejects(() => client.connect(), assertFixedError);
  }

  const endClient = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver({
      ...successfulDriver(),
      end: (callback) => callback(new Error(canonicalUrl)),
    } satisfies LocalDatabaseStatePgDriver),
  );
  await assert.rejects(() => endClient.end(), assertFixedError);

  const queryClient = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver({
      ...successfulDriver(),
      query: (_text, callback) => callback(new Error(canonicalUrl)),
    } satisfies LocalDatabaseStatePgDriver),
  );
  await assert.rejects(() => queryClient.query("select 1"), assertFixedError);
  assert.equal(thenReads, 0);
});

test("fails closed on every invalid query callback dispatch", async () => {
  let thenReads = 0;
  const thenable = Object.create(null) as object;
  Object.defineProperty(thenable, "then", {
    get: () => {
      thenReads += 1;
      throw new Error(canonicalUrl);
    },
  });
  const validResult = { command: "SELECT", rowCount: 0, rows: [] };
  const operations: Array<
    (callback: (error: unknown, result?: unknown) => void) => unknown
  > = [
    (callback) => {
      callback(null, validResult);
      throw new Error(canonicalUrl);
    },
    (callback) => {
      callback(null, validResult);
      return true;
    },
    () => Promise.reject(new Error(canonicalUrl)),
    () => thenable,
    (callback) => {
      callback(null, validResult);
      callback(null, validResult);
    },
  ];

  for (const operation of operations) {
    const client = createLocalDatabaseStateClient(
      canonicalUrl,
      dependenciesForDriver({
        ...successfulDriver(),
        query: (_text, callback) => operation(callback),
      } satisfies LocalDatabaseStatePgDriver),
    );
    await assert.rejects(() => client.query("select 1"), assertFixedError);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(thenReads, 0);
});

test("accepts asynchronous callback completion without callback throws", async () => {
  let callbackThrew = false;
  const client = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver({
      connect: (callback) => {
        setImmediate(() => {
          try {
            callback(null);
          } catch {
            callbackThrew = true;
          }
        });
      },
      end: (callback) => callback(),
      query: (_text, callback) => {
        setImmediate(() => {
          try {
            callback(null, { command: "SELECT", rowCount: 0, rows: [] });
          } catch {
            callbackThrew = true;
          }
        });
      },
    } satisfies LocalDatabaseStatePgDriver),
  );
  assert.equal(await client.connect(), true);
  assert.equal((await client.query("select 1")).command, "SELECT");
  assert.equal(callbackThrew, false);
});

test("captures a synchronous query result before the driver can mutate it", async () => {
  const firstRow = { value: "first" };
  const rows: unknown[] = [firstRow];
  const rawResult = { command: "SELECT", rowCount: 1, rows };
  const client = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver({
      ...successfulDriver(),
      query: (_text, callback) => {
        callback(null, rawResult);
        rawResult.command = "UPDATE";
        rawResult.rowCount = 2;
        rows[0] = { value: "replacement" };
        rows.push({ value: "late" });
      },
    } satisfies LocalDatabaseStatePgDriver),
  );
  const result = await client.query("select 1");
  assert.equal(result.command, "SELECT");
  assert.equal(result.rowCount, 1);
  assert.deepEqual(result.rows, [firstRow]);
});

test("rejects malformed query projections without invoking traps", async () => {
  let reads = 0;
  const accessorResult = Object.create(null) as Record<PropertyKey, unknown>;
  Object.defineProperties(accessorResult, {
    command: {
      get: () => {
        reads += 1;
        throw new Error(canonicalUrl);
      },
    },
    rowCount: { value: 0 },
    rows: { value: [] },
  });
  const resultProxy = new Proxy(
    { command: "SELECT", rowCount: 0, rows: [] },
    {
      get: () => {
        reads += 1;
        throw new Error(canonicalUrl);
      },
    },
  );
  const proxiedRows = new Proxy([] as unknown[], {
    get: () => {
      reads += 1;
      throw new Error(canonicalUrl);
    },
  });
  const sparseRows = new Array<unknown>(1);
  const accessorRows: unknown[] = [];
  Object.defineProperty(accessorRows, "0", {
    get: () => {
      reads += 1;
      throw new Error(canonicalUrl);
    },
  });
  Object.defineProperty(accessorRows, "length", { value: 1 });
  const oversizedRows = new Array<unknown>(10_002).fill(null);
  const invalidResults: unknown[] = [
    null,
    {},
    accessorResult,
    resultProxy,
    { command: "", rowCount: 0, rows: [] },
    { command: "S".repeat(65), rowCount: 0, rows: [] },
    { command: "SELECT", rowCount: -1, rows: [] },
    { command: "SELECT", rowCount: 0.5, rows: [] },
    { command: "SELECT", rowCount: "0", rows: [] },
    { command: "SELECT", rowCount: 0, rows: {} },
    { command: "SELECT", rowCount: 0, rows: proxiedRows },
    { command: "SELECT", rowCount: 0, rows: sparseRows },
    { command: "SELECT", rowCount: 0, rows: accessorRows },
    { command: "SELECT", rowCount: 0, rows: oversizedRows },
  ];

  for (const result of invalidResults) {
    const client = createLocalDatabaseStateClient(
      canonicalUrl,
      dependenciesForDriver(queryDriver(result)),
    );
    await assert.rejects(() => client.query("select 1"), assertFixedError);
  }
  assert.equal(reads, 0);
});

test("drains every bounded row before rejecting an invalid row set", async () => {
  let reads = 0;
  const rejected = Promise.reject(new Error(canonicalUrl));
  const rows: unknown[] = [];
  Object.defineProperty(rows, "0", {
    get: () => {
      reads += 1;
      throw new Error(canonicalUrl);
    },
  });
  Object.defineProperty(rows, "1", { value: rejected });
  Object.defineProperty(rows, "length", { value: 2 });
  const client = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver(
      queryDriver({ command: "SELECT", rowCount: 2, rows }),
    ),
  );
  await assert.rejects(() => client.query("select 1"), assertFixedError);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 0);
});

test("rejects invalid query text before invoking the driver", async () => {
  let calls = 0;
  const client = createLocalDatabaseStateClient(
    canonicalUrl,
    dependenciesForDriver({
      ...successfulDriver(),
      query: () => {
        calls += 1;
      },
    }),
  );
  for (const text of ["", "s".repeat(64 * 1_024 + 1)]) {
    await assert.rejects(() => client.query(text), assertFixedError);
  }
  await assert.rejects(
    () => client.query(null as unknown as string),
    assertFixedError,
  );
  assert.equal(calls, 0);
});

test("projects raw callback results before inherited then can run", async () => {
  const rawResult = { command: "SELECT", rowCount: 0, rows: [] };
  const previousThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  let thenCalls = 0;
  Object.defineProperty(Object.prototype, "then", {
    configurable: true,
    value: () => {
      thenCalls += 1;
      throw new Error(canonicalUrl);
    },
  });
  try {
    const client = createLocalDatabaseStateClient(
      canonicalUrl,
      dependenciesForDriver(queryDriver(rawResult)),
    );
    const result = await client.query("select 1");
    const thenDescriptor = Object.getOwnPropertyDescriptor(result, "then");
    assert.equal(thenDescriptor?.value, undefined);
    assert.equal(thenDescriptor?.enumerable, false);
  } finally {
    if (previousThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", previousThen);
    }
  }
  assert.equal(thenCalls, 0);
});

test("the system constructor rejects Object prototype drift before invoking pg", () => {
  let writes = 0;
  let sawCredential = false;
  for (const property of ["connectionParameters", "connectionString"]) {
    const previous = Object.getOwnPropertyDescriptor(
      Object.prototype,
      property,
    );
    Object.defineProperty(Object.prototype, property, {
      configurable: true,
      set: (value: unknown) => {
        writes += 1;
        sawCredential =
          value === canonicalUrl ||
          (typeof value === "object" &&
            value !== null &&
            (value as { readonly password?: unknown }).password === "postgres");
      },
    });
    try {
      assert.throws(
        () => createLocalDatabaseStateClient(canonicalUrl),
        assertFixedError,
      );
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(Object.prototype, property);
      } else {
        Object.defineProperty(Object.prototype, property, previous);
      }
    }
  }
  assert.equal(writes, 0);
  assert.equal(sawCredential, false);
});

test("captures public pg methods before credentials exist", async () => {
  const prototype = PgClient.prototype as unknown as object;
  const properties = ["connect", "end", "on", "query"] as const;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  let calls = 0;
  let client: ReturnType<typeof createLocalDatabaseStateClient> | undefined;
  for (const property of properties) {
    previous.set(
      property,
      Object.getOwnPropertyDescriptor(prototype, property),
    );
    Object.defineProperty(prototype, property, {
      configurable: true,
      value: () => {
        calls += 1;
        throw new Error(canonicalUrl);
      },
      writable: true,
    });
  }
  try {
    client = createLocalDatabaseStateClient(canonicalUrl);
  } finally {
    for (const property of properties) {
      const descriptor = previous.get(property);
      if (descriptor === undefined) {
        Reflect.deleteProperty(prototype, property);
      } else {
        Object.defineProperty(prototype, property, descriptor);
      }
    }
  }
  assert.equal(await client?.end(), true);
  assert.equal(calls, 0);
});

test("the system adapter constructs and closes without connecting", async () => {
  const client = createLocalDatabaseStateClient(canonicalUrl);
  assert.equal(await client.end(), true);
});
