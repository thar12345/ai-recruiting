import type { ClientConfig } from "pg";
import PgClient from "pg/lib/client.js";

import {
  resolveLocalDatabaseConnectionUrl,
  type LocalDatabaseConnectionUrl,
} from "./local-database-connection.js";
import type {
  LocalDatabaseStateClient,
  LocalDatabaseStateQueryResult,
} from "./local-database-state-reader.js";
import {
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";

const applicationName = "provena_local_database_state" as const;
const connectionTimeoutMilliseconds = 10_000;
const idleTransactionTimeoutMilliseconds = 30_000;
const lockTimeoutMilliseconds = 1_000;
const localDatabaseHost = "127.0.0.1" as const;
const localDatabaseName = "postgres" as const;
const localDatabasePassword = "postgres" as const;
const localDatabasePort = 54_322 as const;
const localDatabaseUser = "postgres" as const;
const maximumCommandUnits = 64;
const maximumQueryUnits = 64 * 1_024;
const maximumRows = 10_001;
const queryTimeoutMilliseconds = 35_000;
const statementTimeoutMilliseconds = 30_000;
const failureMessage = "The local database client is unavailable.";
const expectedLocalDatabaseConnectionUrl =
  `postgresql://${localDatabaseUser}:${localDatabasePassword}` +
  `@${localDatabaseHost}:${localDatabasePort}/${localDatabaseName}`;

const nativeArrayConstructor = Array;
const nativeArrayIsArray = Array.isArray;
const nativeNumberIsSafeInteger = Number.isSafeInteger;
const nativeObjectCreate = Object.create;
const nativeObjectDefineProperty = Object.defineProperty;
const nativeObjectFreeze = Object.freeze;
const nativeObjectGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const nativeObjectGetPrototypeOf = Object.getPrototypeOf;
const nativeObjectHasOwn = Object.hasOwn;
const nativeObjectIsExtensible = Object.isExtensible;
const nativeObjectPrototype = Object.prototype;
const nativePromiseConstructor = Promise;
const nativePgClientConnect = PgClient.prototype.connect;
const nativePgClientEnd = PgClient.prototype.end;
const nativePgClientOn = PgClient.prototype.on;
const nativePgClientQuery = PgClient.prototype.query;
const nativeReflectApply = Reflect.apply;
const nativeReflectOwnKeys = Reflect.ownKeys;
const nativeStringConstructor = String;
const descriptorFields = nativeObjectFreeze([
  "configurable",
  "enumerable",
  "get",
  "set",
  "value",
  "writable",
] as const);

type LocalDatabaseStatePgOperationCallback = (error?: unknown) => void;
type LocalDatabaseStatePgQueryCallback = (
  error: unknown,
  result?: unknown,
) => void;

/**
 * The pinned JavaScript driver accepts PostgreSQL's startup `replication`
 * parameter even though it is not represented by its public ClientConfig
 * type. Setting it to the truthy string `false` prevents ambient
 * PGREPLICATION from changing this normal SQL connection.
 */
export type LocalDatabaseStatePgConfig = Readonly<
  ClientConfig & {
    readonly binary: false;
    readonly replication: "false";
  }
>;

/**
 * A callback-only projection of the pinned driver. Keeping raw pg results out
 * of Promise resolution prevents inherited `then` pollution from observing a
 * database row before this adapter can validate and shield it.
 */
export interface LocalDatabaseStatePgDriver {
  readonly connect: (
    callback: LocalDatabaseStatePgOperationCallback,
  ) => unknown;
  readonly end: (callback: LocalDatabaseStatePgOperationCallback) => unknown;
  readonly query: (
    text: string,
    callback: LocalDatabaseStatePgQueryCallback,
  ) => unknown;
}

export interface LocalDatabaseStateClientDependencies {
  readonly createClient: (
    config: LocalDatabaseStatePgConfig,
  ) => LocalDatabaseStatePgDriver;
}

interface CapturedDependencies {
  readonly createClient: (config: LocalDatabaseStatePgConfig) => unknown;
}

interface CapturedDriver {
  readonly connect: (
    callback: LocalDatabaseStatePgOperationCallback,
  ) => unknown;
  readonly end: (callback: LocalDatabaseStatePgOperationCallback) => unknown;
  readonly query: (
    text: string,
    callback: LocalDatabaseStatePgQueryCallback,
  ) => unknown;
}

type OwnData =
  | { readonly state: "missing" | "unavailable" }
  | { readonly state: "value"; readonly value: unknown };

interface ObjectPrototypeSnapshotEntry {
  readonly descriptor: PropertyDescriptor;
  readonly key: PropertyKey;
}

const objectPrototypeSnapshot = snapshotObjectPrototype();
const objectPrototypeParent = nativeObjectGetPrototypeOf(nativeObjectPrototype);
const objectPrototypeWasExtensible = nativeObjectIsExtensible(
  nativeObjectPrototype,
);

export class LocalDatabaseStateClientError extends Error {
  constructor() {
    super(failureMessage);
    this.name = "LocalDatabaseStateClientError";
  }
}

function sink(caught: unknown): void {
  try {
    sinkRejectedLocalSupabasePromise(caught);
  } catch {
    // Error containment must never become a second driver failure.
  }
}

function failure(caught?: unknown): LocalDatabaseStateClientError {
  sink(caught);
  return new LocalDatabaseStateClientError();
}

function ownData(value: object, property: PropertyKey): OwnData {
  if (isLocalSupabaseProxy(value)) return { state: "unavailable" };
  try {
    const descriptor = nativeReflectApply(
      nativeObjectGetOwnPropertyDescriptor,
      Object,
      [value, property],
    );
    if (descriptor === undefined) return { state: "missing" };
    if (
      nativeReflectApply(nativeObjectHasOwn, Object, [descriptor, "value"]) !==
      true
    ) {
      return { state: "unavailable" };
    }
    sink(descriptor.value);
    return { state: "value", value: descriptor.value };
  } catch (caught) {
    sink(caught);
    return { state: "unavailable" };
  }
}

function isRecord(value: unknown): value is object {
  try {
    sink(value);
    return (
      typeof value === "object" &&
      value !== null &&
      !nativeArrayIsArray(value) &&
      !isLocalSupabaseNativePromise(value) &&
      !isLocalSupabaseProxy(value)
    );
  } catch (caught) {
    sink(caught);
    return false;
  }
}

function ownFunction(
  value: object,
  property: string,
): ((...args: never[]) => unknown) | null {
  const captured = ownData(value, property);
  return captured.state === "value" &&
    typeof captured.value === "function" &&
    !isLocalSupabaseProxy(captured.value)
    ? (captured.value as (...args: never[]) => unknown)
    : null;
}

function inertReceiver(): object {
  return nativeObjectFreeze(nativeObjectCreate(null) as object);
}

function snapshotDescriptor(value: PropertyDescriptor): PropertyDescriptor {
  const snapshot = nativeObjectCreate(null) as PropertyDescriptor;
  for (const field of descriptorFields) {
    if (
      nativeReflectApply(nativeObjectHasOwn, Object, [value, field]) === true
    ) {
      nativeObjectDefineProperty(
        snapshot,
        field,
        dataDescriptor(value[field], false, true, false),
      );
    }
  }
  return nativeObjectFreeze(snapshot);
}

function snapshotObjectPrototype(): readonly ObjectPrototypeSnapshotEntry[] {
  const keys = nativeReflectApply(nativeReflectOwnKeys, Reflect, [
    nativeObjectPrototype,
  ]);
  const snapshot = new nativeArrayConstructor<ObjectPrototypeSnapshotEntry>(
    keys.length,
  );
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const descriptor = nativeReflectApply(
      nativeObjectGetOwnPropertyDescriptor,
      Object,
      [nativeObjectPrototype, key],
    );
    if (descriptor === undefined) throw failure();
    const entry = nativeObjectFreeze({
      descriptor: snapshotDescriptor(descriptor),
      key,
    });
    nativeObjectDefineProperty(
      snapshot,
      nativeStringConstructor(index),
      dataDescriptor(entry, true, true, true),
    );
  }
  return nativeObjectFreeze(snapshot);
}

function descriptorsMatch(
  left: PropertyDescriptor,
  right: PropertyDescriptor,
): boolean {
  for (const field of descriptorFields) {
    const leftHas =
      nativeReflectApply(nativeObjectHasOwn, Object, [left, field]) === true;
    const rightHas =
      nativeReflectApply(nativeObjectHasOwn, Object, [right, field]) === true;
    if (leftHas !== rightHas || (leftHas && left[field] !== right[field])) {
      return false;
    }
  }
  return true;
}

/**
 * Detect main-realm Object prototype drift after this trusted module loads.
 * This targeted credential guard is not an arbitrary in-process sandbox; the
 * dedicated CLI must start from repository-pinned trusted code.
 */
function objectPrototypeIsCurrent(): boolean {
  try {
    if (
      nativeObjectGetPrototypeOf(nativeObjectPrototype) !==
        objectPrototypeParent ||
      nativeObjectIsExtensible(nativeObjectPrototype) !==
        objectPrototypeWasExtensible
    ) {
      return false;
    }
    const keys = nativeReflectApply(nativeReflectOwnKeys, Reflect, [
      nativeObjectPrototype,
    ]);
    if (keys.length !== objectPrototypeSnapshot.length) return false;
    for (let index = 0; index < keys.length; index += 1) {
      const expected = objectPrototypeSnapshot[index];
      if (expected === undefined || keys[index] !== expected.key) return false;
      const descriptor = nativeReflectApply(
        nativeObjectGetOwnPropertyDescriptor,
        Object,
        [nativeObjectPrototype, expected.key],
      );
      if (
        descriptor === undefined ||
        !descriptorsMatch(descriptor, expected.descriptor)
      ) {
        return false;
      }
    }
    return true;
  } catch (caught) {
    sink(caught);
    return false;
  }
}

function captureDependencies(
  value: LocalDatabaseStateClientDependencies,
): CapturedDependencies | null {
  if (!isRecord(value)) return null;
  const createClient = ownFunction(value, "createClient");
  if (createClient === null) return null;
  const receiver = inertReceiver();
  return nativeObjectFreeze({
    createClient: (config: LocalDatabaseStatePgConfig): unknown =>
      nativeReflectApply(createClient, receiver, [config]),
  });
}

function captureDriver(value: unknown): CapturedDriver | null {
  if (!isRecord(value)) return null;
  const connect = ownFunction(value, "connect");
  const end = ownFunction(value, "end");
  const query = ownFunction(value, "query");
  if (connect === null || end === null || query === null) return null;
  const receiver = inertReceiver();
  return nativeObjectFreeze({
    connect: (callback: LocalDatabaseStatePgOperationCallback): unknown =>
      nativeReflectApply(connect, receiver, [callback]),
    end: (callback: LocalDatabaseStatePgOperationCallback): unknown =>
      nativeReflectApply(end, receiver, [callback]),
    query: (
      text: string,
      callback: LocalDatabaseStatePgQueryCallback,
    ): unknown => nativeReflectApply(query, receiver, [text, callback]),
  });
}

function createSystemDriver(
  config: LocalDatabaseStatePgConfig,
): LocalDatabaseStatePgDriver {
  if (!objectPrototypeIsCurrent()) throw failure();
  const client = new PgClient(config);
  const discardIdleError = (caught: unknown): void => sink(caught);
  nativeReflectApply(nativePgClientOn, client, ["error", discardIdleError]);
  return nativeObjectFreeze({
    connect: (callback: LocalDatabaseStatePgOperationCallback): unknown =>
      nativeReflectApply(nativePgClientConnect, client, [callback]),
    end: (callback: LocalDatabaseStatePgOperationCallback): unknown =>
      nativeReflectApply(nativePgClientEnd, client, [callback]),
    query: (
      text: string,
      callback: LocalDatabaseStatePgQueryCallback,
    ): unknown =>
      nativeReflectApply(nativePgClientQuery, client, [text, callback]),
  });
}

const systemDependencies = nativeObjectFreeze({
  createClient: createSystemDriver,
} satisfies LocalDatabaseStateClientDependencies);

function dataDescriptor(
  data: unknown,
  configurable: boolean,
  enumerable: boolean,
  writable: boolean,
): PropertyDescriptor {
  const descriptor = nativeObjectCreate(null) as PropertyDescriptor;
  descriptor.configurable = configurable;
  descriptor.enumerable = enumerable;
  descriptor.value = data;
  descriptor.writable = writable;
  return descriptor;
}

function defineData(value: object, property: string, data: unknown): void {
  nativeObjectDefineProperty(
    value,
    property,
    dataDescriptor(data, false, true, false),
  );
}

function createConfig(): LocalDatabaseStatePgConfig {
  const config = nativeObjectCreate(null) as object;
  defineData(config, "application_name", applicationName);
  defineData(config, "binary", false);
  defineData(config, "client_encoding", "UTF8");
  defineData(config, "connectionTimeoutMillis", connectionTimeoutMilliseconds);
  defineData(config, "enableChannelBinding", false);
  defineData(
    config,
    "idle_in_transaction_session_timeout",
    idleTransactionTimeoutMilliseconds,
  );
  defineData(config, "keepAlive", false);
  defineData(config, "lock_timeout", lockTimeoutMilliseconds);
  defineData(config, "options", "-c search_path=");
  defineData(config, "pipeline", false);
  defineData(config, "database", localDatabaseName);
  defineData(config, "host", localDatabaseHost);
  nativeObjectDefineProperty(
    config,
    "password",
    dataDescriptor(localDatabasePassword, false, false, false),
  );
  defineData(config, "port", localDatabasePort);
  defineData(config, "query_timeout", queryTimeoutMilliseconds);
  defineData(config, "replication", "false");
  defineData(config, "ssl", false);
  defineData(config, "sslnegotiation", "postgres");
  defineData(config, "statement_timeout", statementTimeoutMilliseconds);
  defineData(config, "user", localDatabaseUser);
  return nativeObjectFreeze(config) as LocalDatabaseStatePgConfig;
}

function callbackErrorSucceeded(value: unknown): boolean {
  return value === undefined || value === null;
}

function normalizeOperation(
  operation: (callback: LocalDatabaseStatePgOperationCallback) => unknown,
): Promise<true> {
  return new nativePromiseConstructor<true>((resolve, reject) => {
    let callbackCount = 0;
    let callbackError: unknown;
    let invocationComplete = false;
    let settled = false;

    const rejectFixed = (caught?: unknown): void => {
      sink(caught);
      if (settled) return;
      settled = true;
      reject(failure());
    };
    const finish = (): void => {
      if (settled || !invocationComplete || callbackCount === 0) return;
      if (callbackCount !== 1 || !callbackErrorSucceeded(callbackError)) {
        rejectFixed(callbackError);
        return;
      }
      settled = true;
      resolve(true);
    };
    const callback = (error?: unknown): void => {
      try {
        sink(error);
        if (settled) return;
        callbackCount += 1;
        if (callbackCount === 1) callbackError = error;
        finish();
      } catch (caught) {
        rejectFixed(caught);
      }
    };

    let returned: unknown;
    try {
      returned = operation(callback);
      sink(returned);
    } catch (caught) {
      rejectFixed(caught);
      return;
    }
    if (returned !== undefined) {
      rejectFixed(returned);
      return;
    }
    invocationComplete = true;
    finish();
  });
}

function cloneRows(value: unknown): readonly unknown[] | null {
  if (isLocalSupabaseProxy(value) || !nativeArrayIsArray(value)) return null;
  const length = ownData(value, "length");
  if (
    length.state !== "value" ||
    typeof length.value !== "number" ||
    !nativeNumberIsSafeInteger(length.value) ||
    length.value < 0 ||
    length.value > maximumRows
  ) {
    return null;
  }

  const rows = new nativeArrayConstructor<unknown>(length.value);
  let valid = true;
  for (let index = 0; index < length.value; index += 1) {
    const property = nativeStringConstructor(index);
    const row = ownData(value, property);
    if (row.state !== "value") {
      valid = false;
      continue;
    }
    nativeObjectDefineProperty(
      rows,
      property,
      dataDescriptor(row.value, true, true, true),
    );
  }
  return valid ? nativeObjectFreeze(rows) : null;
}

function projectQueryResult(value: unknown): LocalDatabaseStateQueryResult {
  if (!isRecord(value)) throw failure();
  const command = ownData(value, "command");
  const rowCount = ownData(value, "rowCount");
  const suppliedRows = ownData(value, "rows");
  const rows =
    suppliedRows.state === "value" ? cloneRows(suppliedRows.value) : null;
  if (
    command.state !== "value" ||
    typeof command.value !== "string" ||
    command.value.length === 0 ||
    command.value.length > maximumCommandUnits ||
    rowCount.state !== "value" ||
    (rowCount.value !== null &&
      (typeof rowCount.value !== "number" ||
        !nativeNumberIsSafeInteger(rowCount.value) ||
        rowCount.value < 0)) ||
    rows === null
  ) {
    throw failure();
  }

  const result = {
    command: command.value,
    rowCount: rowCount.value,
    rows,
  };
  nativeObjectDefineProperty(
    result,
    "then",
    dataDescriptor(undefined, false, false, false),
  );
  return nativeObjectFreeze(result);
}

function normalizeQuery(
  driver: CapturedDriver,
  text: string,
): Promise<LocalDatabaseStateQueryResult> {
  if (
    typeof text !== "string" ||
    text.length === 0 ||
    text.length > maximumQueryUnits
  ) {
    return new nativePromiseConstructor((_resolve, reject) => {
      reject(failure());
    });
  }

  return new nativePromiseConstructor<LocalDatabaseStateQueryResult>(
    (resolve, reject) => {
      let callbackCount = 0;
      let callbackError: unknown;
      let callbackProjection: LocalDatabaseStateQueryResult | undefined;
      let callbackProjectionFailed = false;
      let invocationComplete = false;
      let settled = false;

      const rejectFixed = (caught?: unknown): void => {
        sink(caught);
        if (settled) return;
        settled = true;
        reject(failure());
      };
      const finish = (): void => {
        if (settled || !invocationComplete || callbackCount === 0) return;
        if (callbackCount !== 1 || !callbackErrorSucceeded(callbackError)) {
          rejectFixed(callbackError);
          return;
        }
        if (callbackProjectionFailed || callbackProjection === undefined) {
          rejectFixed();
          return;
        }
        settled = true;
        resolve(callbackProjection);
      };
      const callback = (error: unknown, result?: unknown): void => {
        try {
          sink(error);
          sink(result);
          if (settled) return;
          callbackCount += 1;
          if (callbackCount === 1) {
            callbackError = error;
            if (callbackErrorSucceeded(error)) {
              try {
                callbackProjection = projectQueryResult(result);
              } catch (caught) {
                sink(caught);
                callbackProjectionFailed = true;
              }
            }
          }
          finish();
        } catch (caught) {
          rejectFixed(caught);
        }
      };

      let returned: unknown;
      try {
        returned = driver.query(text, callback);
        sink(returned);
      } catch (caught) {
        rejectFixed(caught);
        return;
      }
      if (returned !== undefined) {
        rejectFixed(returned);
        return;
      }
      invocationComplete = true;
      finish();
    },
  );
}

/**
 * Construct the narrow node-postgres adapter used by the local migration-state
 * reader. Construction performs no network access. The credential-bearing URL
 * must equal the repository's canonical local connection exactly; callers are
 * still responsible for holding the lifecycle lock and proving the current
 * worktree's topology ready before calling `connect`.
 */
export function createLocalDatabaseStateClient(
  connectionUrl: LocalDatabaseConnectionUrl,
  suppliedDependencies: LocalDatabaseStateClientDependencies = systemDependencies,
): LocalDatabaseStateClient {
  const canonicalConnectionUrl = resolveLocalDatabaseConnectionUrl();
  if (
    typeof connectionUrl !== "string" ||
    connectionUrl !== canonicalConnectionUrl ||
    canonicalConnectionUrl !== expectedLocalDatabaseConnectionUrl
  ) {
    throw failure();
  }

  const dependencies = captureDependencies(suppliedDependencies);
  if (dependencies === null) throw failure();
  let suppliedDriver: unknown;
  try {
    suppliedDriver = dependencies.createClient(createConfig());
    sink(suppliedDriver);
  } catch (caught) {
    throw failure(caught);
  }
  const driver = captureDriver(suppliedDriver);
  if (driver === null) throw failure();

  return nativeObjectFreeze({
    connect: (): Promise<true> => normalizeOperation(driver.connect),
    end: (): Promise<true> => normalizeOperation(driver.end),
    query: (text: string): Promise<LocalDatabaseStateQueryResult> =>
      normalizeQuery(driver, text),
  });
}
