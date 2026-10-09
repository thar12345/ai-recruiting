import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { platform, tmpdir, userInfo } from "node:os";
import path from "node:path";
import { DatabaseSync, type DatabaseSyncOptions } from "node:sqlite";
import test, { type TestContext } from "node:test";

import {
  acquireLocalSupabaseLifecycleLock,
  type HeldLocalSupabaseLifecycleLock,
  type LocalSupabaseLifecycleLockAcquisition,
  type LocalSupabaseLifecycleLockDependencies,
  type LocalSupabaseLockDatabase,
} from "./local-supabase-lock.js";
import {
  resolveLocalSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";

const lockRootName = ".provena-os-local-supabase-locks-v1";

interface LockEnvironment {
  readonly accountDirectory: string;
  readonly dependencies: LocalSupabaseLifecycleLockDependencies;
  readonly lockFile: (identity: LocalSupabaseIdentity) => string;
  readonly lockRoot: string;
}

function assertAcquired(
  acquisition: LocalSupabaseLifecycleLockAcquisition,
): asserts acquisition is { readonly lock: HeldLocalSupabaseLifecycleLock } {
  assert.equal("lock" in acquisition, true);
}

function createRepositoryFixture(t: TestContext): LocalSupabaseIdentity {
  const root = mkdtempSync(path.join(tmpdir(), "provena-lock-repository-"));
  mkdirSync(path.join(root, "supabase"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{"name":"provena-os"}\n');
  writeFileSync(
    path.join(root, "supabase", "config.toml"),
    'project_id = "provena-os"\n',
  );
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return resolveLocalSupabaseIdentity(root);
}

function actualDatabase(
  filePath: string,
  options: DatabaseSyncOptions,
): LocalSupabaseLockDatabase {
  return new DatabaseSync(filePath, options);
}

function createLockEnvironment(t: TestContext): LockEnvironment {
  const accountDirectory = realpathSync.native(
    mkdtempSync(path.join(tmpdir(), "provena-lock-root-")),
  );
  const currentUid = platform() === "win32" ? null : userInfo().uid;
  const lockRoot = path.join(accountDirectory, lockRootName);
  t.after(() => rmSync(accountDirectory, { force: true, recursive: true }));
  return {
    accountDirectory,
    dependencies: {
      accountDirectory,
      currentUid,
      openDatabase: actualDatabase,
    },
    lockFile: (identity) => path.join(lockRoot, `${identity.projectId}.sqlite`),
    lockRoot,
  };
}

function exactLockRoot(environment: LockEnvironment): void {
  mkdirSync(environment.lockRoot, { mode: 0o700 });
}

function exactEmptyFile(filePath: string): void {
  const descriptor = openSync(filePath, "wx", 0o600);
  closeSync(descriptor);
}

test("serializes one worktree and releases idempotently", (t) => {
  const identity = createRepositoryFixture(t);
  const environment = createLockEnvironment(t);
  const first = acquireLocalSupabaseLifecycleLock(
    identity,
    environment.dependencies,
  );
  assertAcquired(first);

  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.lock), true);
  assert.deepEqual(
    acquireLocalSupabaseLifecycleLock(identity, environment.dependencies),
    { failure: "busy" },
  );
  assert.equal(
    Reflect.apply(first.lock.release, { hostile: true }, ["ignored"]),
    true,
  );
  assert.equal(first.lock.release(), true);

  const second = acquireLocalSupabaseLifecycleLock(
    identity,
    environment.dependencies,
  );
  assertAcquired(second);
  assert.equal(second.lock.release(), true);

  const lockFile = environment.lockFile(identity);
  const metadata = lstatSync(lockFile);
  assert.equal(metadata.isFile(), true);
  assert.equal(metadata.nlink, 1);
  assert.equal(metadata.size, 0);
  if (environment.dependencies.currentUid !== null) {
    assert.equal(metadata.uid, environment.dependencies.currentUid);
    assert.equal(metadata.mode & 0o777, 0o600);
    assert.equal(lstatSync(environment.lockRoot).mode & 0o777, 0o700);
  }
  assert.deepEqual(readdirSync(environment.lockRoot), [
    `${identity.projectId}.sqlite`,
  ]);
  assert.equal(existsSync(`${lockFile}-journal`), false);
  assert.equal(existsSync(`${lockFile}-shm`), false);
  assert.equal(existsSync(`${lockFile}-wal`), false);
});

test("uses one system lock when ambient temporary directories differ", (t) => {
  const identity = createRepositoryFixture(t);
  const alternateTemporaryDirectory = realpathSync.native(
    mkdtempSync(path.join(tmpdir(), "provena-lock-ambient-")),
  );
  const systemLockRoot = path.join(
    realpathSync.native(userInfo().homedir),
    lockRootName,
  );
  const systemLockFile = path.join(
    systemLockRoot,
    `${identity.projectId}.sqlite`,
  );
  t.after(() => {
    rmSync(alternateTemporaryDirectory, { force: true, recursive: true });
    rmSync(systemLockFile, { force: true });
  });

  const acquired = acquireLocalSupabaseLifecycleLock(identity);
  assertAcquired(acquired);
  try {
    const lockModule = new URL("./local-supabase-lock.ts", import.meta.url)
      .href;
    const identityModule = new URL("./supabase-identity.ts", import.meta.url)
      .href;
    const childSource = [
      `import { acquireLocalSupabaseLifecycleLock } from ${JSON.stringify(lockModule)};`,
      `import { resolveLocalSupabaseIdentity } from ${JSON.stringify(identityModule)};`,
      "const result = acquireLocalSupabaseLifecycleLock(resolveLocalSupabaseIdentity(process.argv[1]));",
      'if ("lock" in result) { result.lock.release(); process.stdout.write("acquired\\n"); }',
      "else { process.stdout.write(`${result.failure}\\n`); }",
    ].join("");
    const child = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        childSource,
        identity.workdir,
      ],
      {
        encoding: "utf8",
        env: {
          NODE_NO_WARNINGS: "1",
          SUPABASE_NO_UPDATE_NOTIFIER: "1",
          SUPABASE_TELEMETRY_DISABLED: "1",
          TEMP: alternateTemporaryDirectory,
          TMP: alternateTemporaryDirectory,
          TMPDIR: alternateTemporaryDirectory,
        },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 10_000,
        windowsHide: true,
      },
    );
    assert.equal(child.error, undefined);
    assert.equal(child.signal, null);
    assert.equal(child.status, 0);
    assert.equal(child.stdout, "busy\n");
    assert.equal(child.stderr, "");
  } finally {
    assert.equal(acquired.lock.release(), true);
  }
});

test("retries a failed close while retaining the real SQLite lock", (t) => {
  const identity = createRepositoryFixture(t);
  const environment = createLockEnvironment(t);
  let closeCalls = 0;
  const dependencies: LocalSupabaseLifecycleLockDependencies = {
    ...environment.dependencies,
    openDatabase: (filePath, options) => {
      const actual = new DatabaseSync(filePath, options);
      return {
        close: () => {
          closeCalls += 1;
          if (closeCalls === 1) throw new Error("transient close failure");
          actual.close();
        },
        enableDefensive: (active) => actual.enableDefensive(active),
        exec: (statement) => actual.exec(statement),
        location: (databaseName) => actual.location(databaseName),
      };
    },
  };
  const acquired = acquireLocalSupabaseLifecycleLock(identity, dependencies);
  assertAcquired(acquired);

  assert.equal(acquired.lock.release(), false);
  assert.deepEqual(
    acquireLocalSupabaseLifecycleLock(identity, environment.dependencies),
    { failure: "busy" },
  );
  assert.equal(acquired.lock.release(), true);
  assert.equal(acquired.lock.release(), true);
  assert.equal(closeCalls, 2);

  const recovered = acquireLocalSupabaseLifecycleLock(
    identity,
    environment.dependencies,
  );
  assertAcquired(recovered);
  assert.equal(recovered.lock.release(), true);
});

test("permits distinct physical worktree identities concurrently", (t) => {
  const firstIdentity = createRepositoryFixture(t);
  const secondIdentity = createRepositoryFixture(t);
  assert.notEqual(firstIdentity.projectId, secondIdentity.projectId);
  const environment = createLockEnvironment(t);

  const first = acquireLocalSupabaseLifecycleLock(
    firstIdentity,
    environment.dependencies,
  );
  const second = acquireLocalSupabaseLifecycleLock(
    secondIdentity,
    environment.dependencies,
  );
  assertAcquired(first);
  assertAcquired(second);
  assert.equal(first.lock.release(), true);
  assert.equal(second.lock.release(), true);
});

test(
  "retains exclusion while JavaScript is blocked and recovers after SIGKILL",
  { timeout: 15_000 },
  async (t) => {
    const identity = createRepositoryFixture(t);
    const environment = createLockEnvironment(t);
    const initialized = acquireLocalSupabaseLifecycleLock(
      identity,
      environment.dependencies,
    );
    assertAcquired(initialized);
    assert.equal(initialized.lock.release(), true);

    const childSource = [
      'import { writeSync } from "node:fs";',
      'import { DatabaseSync } from "node:sqlite";',
      "const database = new DatabaseSync(process.argv[1], { allowExtension: false, timeout: 0 });",
      "database.enableDefensive(true);",
      'database.exec("BEGIN EXCLUSIVE");',
      'writeSync(1, "locked\\n");',
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);",
    ].join("");
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        childSource,
        environment.lockFile(identity),
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    });
    await waitForChildLock(child);

    assert.deepEqual(
      acquireLocalSupabaseLifecycleLock(identity, environment.dependencies),
      { failure: "busy" },
    );
    const exited = new Promise<void>((resolve, reject) => {
      child.once("exit", () => resolve());
      child.once("error", reject);
    });
    assert.equal(child.kill("SIGKILL"), true);
    await exited;

    const recovered = acquireLocalSupabaseLifecycleLock(
      identity,
      environment.dependencies,
    );
    assertAcquired(recovered);
    assert.equal(recovered.lock.release(), true);
  },
);

async function waitForChildLock(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    if (child.stdout === null || child.stderr === null) {
      reject(new Error("lock child output is unavailable"));
      return;
    }
    let stderr = "";
    const exited = (code: number | null, signal: NodeJS.Signals | null) => {
      reject(
        new Error(`lock child exited before readiness: ${code}/${signal}`),
      );
    };
    child.once("exit", exited);
    child.once("error", reject);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 1_024) stderr = stderr.slice(-1_024);
    });
    child.stdout.once("data", (chunk: Buffer) => {
      child.off("exit", exited);
      if (chunk.toString("utf8") !== "locked\n") {
        reject(new Error("lock child emitted malformed readiness output"));
        return;
      }
      resolve();
    });
  });
}

test("fails closed on unsafe lock roots and database files", async (t) => {
  const cases = [
    "noncanonical account directory",
    "wrong root mode",
    "symlinked root",
    "nonempty database",
    "symlinked database",
    "hard-linked database",
    "wrong database mode",
  ] as const;
  for (const name of cases) {
    await t.test(name, (t) => {
      if (
        platform() === "win32" &&
        [
          "wrong root mode",
          "symlinked root",
          "symlinked database",
          "wrong database mode",
        ].includes(name)
      ) {
        t.skip("POSIX metadata contract");
        return;
      }
      const identity = createRepositoryFixture(t);
      const environment = createLockEnvironment(t);
      const dependencies = { ...environment.dependencies };
      const lockFile = environment.lockFile(identity);
      let preservedPath: string | undefined;

      switch (name) {
        case "noncanonical account directory":
          dependencies.accountDirectory = `${environment.accountDirectory}${path.sep}child${path.sep}..`;
          break;
        case "wrong root mode":
          // mkdir's mode is masked by the umask; a 077 umask (as in Codex
          // cloud) would leave the expected 0700 root, so set it explicitly.
          mkdirSync(environment.lockRoot);
          chmodSync(environment.lockRoot, 0o755);
          break;
        case "symlinked root": {
          const target = path.join(environment.accountDirectory, "target");
          mkdirSync(target, { mode: 0o700 });
          symlinkSync(target, environment.lockRoot, "dir");
          preservedPath = environment.lockRoot;
          break;
        }
        case "nonempty database":
          exactLockRoot(environment);
          writeFileSync(lockFile, "not a lock database", { mode: 0o600 });
          preservedPath = lockFile;
          break;
        case "symlinked database": {
          exactLockRoot(environment);
          const target = path.join(environment.lockRoot, "target.sqlite");
          exactEmptyFile(target);
          symlinkSync(target, lockFile, "file");
          preservedPath = lockFile;
          break;
        }
        case "hard-linked database": {
          exactLockRoot(environment);
          const target = path.join(environment.lockRoot, "target.sqlite");
          exactEmptyFile(target);
          linkSync(target, lockFile);
          preservedPath = lockFile;
          break;
        }
        case "wrong database mode":
          exactLockRoot(environment);
          exactEmptyFile(lockFile);
          chmodSync(lockFile, 0o644);
          preservedPath = lockFile;
          break;
      }

      assert.deepEqual(
        acquireLocalSupabaseLifecycleLock(identity, dependencies),
        {
          failure: "lock",
        },
      );
      if (preservedPath !== undefined) {
        assert.equal(existsSync(preservedPath), true);
      }
      if (name === "symlinked root" || name === "symlinked database") {
        assert.equal(lstatSync(preservedPath!).isSymbolicLink(), true);
      }
    });
  }
});

test("snapshots dependencies and uses exact hardened SQLite operations", (t) => {
  const identity = createRepositoryFixture(t);
  const environment = createLockEnvironment(t);
  const reads = {
    accountDirectory: 0,
    currentUid: 0,
    openDatabase: 0,
  };
  const operations: string[] = [];
  const optionSnapshots: DatabaseSyncOptions[] = [];
  let openReceiverIsInert = true;
  let replacementCalls = 0;
  let databaseReceiverIsExact = true;
  const databaseReads = {
    close: 0,
    enableDefensive: 0,
    exec: 0,
    location: 0,
  };
  let selectedOpen = function (
    this: unknown,
    filePath: string,
    options: DatabaseSyncOptions,
  ): LocalSupabaseLockDatabase {
    openReceiverIsInert =
      openReceiverIsInert &&
      typeof this === "object" &&
      this !== null &&
      Object.isFrozen(this) &&
      Object.getPrototypeOf(this) === null;
    optionSnapshots.push(options);
    const methods: LocalSupabaseLockDatabase = {
      close() {
        databaseReceiverIsExact = databaseReceiverIsExact && this === database;
        operations.push("close");
      },
      enableDefensive(active) {
        databaseReceiverIsExact = databaseReceiverIsExact && this === database;
        operations.push(`defensive:${String(active)}`);
      },
      exec(statement) {
        databaseReceiverIsExact = databaseReceiverIsExact && this === database;
        operations.push(statement);
      },
      location(databaseName) {
        databaseReceiverIsExact = databaseReceiverIsExact && this === database;
        operations.push(`location:${databaseName ?? ""}`);
        return filePath;
      },
    };
    const database = {} as LocalSupabaseLockDatabase;
    for (const name of [
      "close",
      "enableDefensive",
      "exec",
      "location",
    ] as const) {
      Object.defineProperty(database, name, {
        get: () => {
          databaseReads[name] += 1;
          return methods[name];
        },
      });
    }
    return database;
  };
  const dependencies = {} as LocalSupabaseLifecycleLockDependencies;
  for (const [name, value] of [
    ["accountDirectory", environment.accountDirectory],
    ["currentUid", environment.dependencies.currentUid],
  ] as const) {
    Object.defineProperty(dependencies, name, {
      get: () => {
        reads[name] += 1;
        return value;
      },
    });
  }
  Object.defineProperty(dependencies, "openDatabase", {
    get: () => {
      reads.openDatabase += 1;
      return selectedOpen;
    },
  });

  const acquired = acquireLocalSupabaseLifecycleLock(identity, dependencies);
  assertAcquired(acquired);
  selectedOpen = () => {
    replacementCalls += 1;
    throw new Error("replacement must remain unreachable");
  };
  assert.equal(acquired.lock.release(), true);

  assert.deepEqual(reads, {
    accountDirectory: 1,
    currentUid: 1,
    openDatabase: 1,
  });
  assert.equal(replacementCalls, 0);
  assert.equal(openReceiverIsInert, true);
  assert.equal(databaseReceiverIsExact, true);
  assert.deepEqual(databaseReads, {
    close: 1,
    enableDefensive: 1,
    exec: 1,
    location: 1,
  });
  assert.deepEqual(operations, [
    "location:main",
    "defensive:true",
    "BEGIN EXCLUSIVE",
    "close",
  ]);
  assert.equal(optionSnapshots.length, 1);
  assert.equal(Object.isFrozen(optionSnapshots[0]), true);
  assert.deepEqual(optionSnapshots[0], {
    allowExtension: false,
    enableDoubleQuotedStringLiterals: false,
    enableForeignKeyConstraints: false,
    open: true,
    readOnly: false,
    readBigInts: false,
    returnArrays: true,
    timeout: 0,
  });
});

test("closes rejected database capabilities when a close method is available", async (t) => {
  for (const name of [
    "missing defensive method",
    "missing exec method",
    "missing location method",
    "wrong location",
    "throwing location",
    "throwing defensive mode",
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const environment = createLockEnvironment(t);
      let closeCalls = 0;
      const database: Record<string, unknown> = {
        close: () => {
          closeCalls += 1;
        },
        enableDefensive: () => undefined,
        exec: () => undefined,
        location: (databaseName: string) =>
          databaseName === "main" ? environment.lockFile(identity) : null,
      };

      switch (name) {
        case "missing defensive method":
          database.enableDefensive = undefined;
          break;
        case "missing exec method":
          database.exec = undefined;
          break;
        case "missing location method":
          database.location = undefined;
          break;
        case "wrong location":
          database.location = () => `${environment.lockFile(identity)}-other`;
          break;
        case "throwing location":
          database.location = () => {
            throw new Error("sensitive location failure");
          };
          break;
        case "throwing defensive mode":
          database.enableDefensive = () => {
            throw new Error("sensitive defensive failure");
          };
          break;
      }

      assert.deepEqual(
        acquireLocalSupabaseLifecycleLock(identity, {
          ...environment.dependencies,
          openDatabase: () => database as unknown as LocalSupabaseLockDatabase,
        }),
        { failure: "lock" },
      );
      assert.equal(closeCalls, 1);
    });
  }
});

test("classifies only SQLite code 5 contention as busy", async (t) => {
  for (const [name, thrown, closeThrows, expected] of [
    [
      "busy",
      { code: "ERR_SQLITE_ERROR", errcode: 5 },
      false,
      { failure: "busy" },
    ],
    [
      "wrong SQLite code",
      { code: "ERR_SQLITE_ERROR", errcode: 6 },
      false,
      { failure: "lock" },
    ],
    [
      "wrong Node code",
      { code: "EACCES", errcode: 5 },
      false,
      { failure: "lock" },
    ],
    [
      "busy with failed close",
      { code: "ERR_SQLITE_ERROR", errcode: 5 },
      true,
      { failure: "lock" },
    ],
  ] as const) {
    await t.test(name, (t) => {
      const identity = createRepositoryFixture(t);
      const environment = createLockEnvironment(t);
      const dependencies: LocalSupabaseLifecycleLockDependencies = {
        ...environment.dependencies,
        openDatabase: (filePath) => ({
          close: () => {
            if (closeThrows) throw new Error("sensitive close failure");
          },
          enableDefensive: () => undefined,
          exec: () => {
            throw thrown;
          },
          location: () => filePath,
        }),
      };

      assert.deepEqual(
        acquireLocalSupabaseLifecycleLock(identity, dependencies),
        expected,
      );
    });
  }
});

test("closes the database when identity changes during acquire or release", async (t) => {
  await t.test("during database preparation", (t) => {
    const identity = createRepositoryFixture(t);
    const environment = createLockEnvironment(t);
    const operations: string[] = [];
    const dependencies: LocalSupabaseLifecycleLockDependencies = {
      ...environment.dependencies,
      openDatabase: (filePath) => ({
        close: () => operations.push("close"),
        enableDefensive: () => operations.push("defensive"),
        exec: (statement) => operations.push(statement),
        location: () => {
          operations.push("location");
          rmSync(path.join(identity.workdir, "package.json"));
          return filePath;
        },
      }),
    };

    assert.deepEqual(
      acquireLocalSupabaseLifecycleLock(identity, dependencies),
      { failure: "lock" },
    );
    assert.deepEqual(operations, ["location", "defensive", "close"]);
  });

  await t.test("during acquire", (t) => {
    const identity = createRepositoryFixture(t);
    const environment = createLockEnvironment(t);
    const operations: string[] = [];
    const dependencies: LocalSupabaseLifecycleLockDependencies = {
      ...environment.dependencies,
      openDatabase: (filePath) => ({
        close: () => operations.push("close"),
        enableDefensive: () => undefined,
        exec: (statement) => {
          operations.push(statement);
          if (statement === "BEGIN EXCLUSIVE") {
            rmSync(path.join(identity.workdir, "package.json"));
          }
        },
        location: () => filePath,
      }),
    };

    assert.deepEqual(
      acquireLocalSupabaseLifecycleLock(identity, dependencies),
      {
        failure: "lock",
      },
    );
    assert.deepEqual(operations, ["BEGIN EXCLUSIVE", "close"]);
  });

  await t.test("during release", (t) => {
    const identity = createRepositoryFixture(t);
    const environment = createLockEnvironment(t);
    let closed = 0;
    const dependencies: LocalSupabaseLifecycleLockDependencies = {
      ...environment.dependencies,
      openDatabase: (filePath) => ({
        close: () => {
          closed += 1;
        },
        enableDefensive: () => undefined,
        exec: () => undefined,
        location: () => filePath,
      }),
    };
    const acquired = acquireLocalSupabaseLifecycleLock(identity, dependencies);
    assertAcquired(acquired);
    rmSync(path.join(identity.workdir, "package.json"));

    assert.equal(acquired.lock.release(), false);
    assert.equal(acquired.lock.release(), false);
    assert.equal(closed, 1);
  });
});

test("rejects invalid identities and dependency snapshot races", (t) => {
  const identity = createRepositoryFixture(t);
  const environment = createLockEnvironment(t);
  assert.deepEqual(
    acquireLocalSupabaseLifecycleLock(
      { ...identity, projectId: "provena-os-0000000000000000000000000000" },
      environment.dependencies,
    ),
    { failure: "lock" },
  );
  if (environment.dependencies.currentUid !== null) {
    assert.deepEqual(
      acquireLocalSupabaseLifecycleLock(identity, {
        ...environment.dependencies,
        currentUid: environment.dependencies.currentUid + 1,
      }),
      { failure: "lock" },
    );
  }

  const dependencies = {} as LocalSupabaseLifecycleLockDependencies;
  Object.defineProperties(dependencies, {
    accountDirectory: { get: () => environment.accountDirectory },
    currentUid: {
      get: () => {
        rmSync(path.join(identity.workdir, "package.json"));
        return environment.dependencies.currentUid;
      },
    },
    openDatabase: { get: () => environment.dependencies.openDatabase },
  });
  assert.deepEqual(acquireLocalSupabaseLifecycleLock(identity, dependencies), {
    failure: "lock",
  });
});
