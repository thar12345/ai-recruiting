import assert from "node:assert/strict";
import test from "node:test";

import { localSupabaseCommandSucceeded } from "./local-supabase-command-result.js";

function successfulResult(): object {
  return Object.freeze({ signal: null, status: 0, stdout: null });
}

test("accepts only the exact normalized success projection", () => {
  assert.equal(localSupabaseCommandSucceeded(successfulResult()), true);
  assert.equal(
    localSupabaseCommandSucceeded(
      Object.freeze({ signal: null, status: 0, stdout: "" }),
    ),
    true,
  );

  for (const value of [
    null,
    undefined,
    [],
    () => successfulResult(),
    Object.freeze({ signal: null, status: 1, stdout: null }),
    Object.freeze({ signal: "SIGKILL", status: null, stdout: null }),
    Object.freeze({ signal: null, status: null, stdout: null }),
    Object.freeze({ signal: null, status: 0 }),
    Object.freeze({ extra: true, signal: null, status: 0, stdout: null }),
    Object.freeze({
      error: new Error("credential-bearing command failure"),
      signal: null,
      status: null,
      stdout: null,
    }),
  ]) {
    assert.equal(localSupabaseCommandSucceeded(value), false);
  }
});

test("never reads command output", () => {
  let stdoutReads = 0;
  const value = Object.create(null) as object;
  Object.defineProperties(value, {
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: {
      enumerable: true,
      get: () => {
        stdoutReads += 1;
        throw new Error("credential-bearing command output");
      },
    },
  });

  assert.equal(localSupabaseCommandSucceeded(value), true);
  assert.equal(stdoutReads, 0);
});

test("rejects an error accessor without invoking it", () => {
  let errorReads = 0;
  const value = Object.create(null) as object;
  Object.defineProperties(value, {
    error: {
      get: () => {
        errorReads += 1;
        throw new Error("credential-bearing command error");
      },
    },
    signal: { enumerable: true, value: null },
    status: { enumerable: true, value: 0 },
    stdout: { enumerable: true, value: null },
  });

  assert.equal(localSupabaseCommandSucceeded(value), false);
  assert.equal(errorReads, 0);
});

test("drains rejected output values without exposing or awaiting them", async () => {
  const rejectedOutput = Promise.reject(
    new Error("credential-bearing command output rejection"),
  );
  const value = Object.freeze({
    signal: null,
    status: 0,
    stdout: rejectedOutput,
  });

  assert.equal(localSupabaseCommandSucceeded(value), true);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("rejects native promises and callable or proxy projections", async () => {
  const decoratedPromise = Object.assign(
    Promise.reject(new Error("credential-bearing command rejection")),
    { signal: null, status: 0, stdout: null },
  );
  assert.equal(localSupabaseCommandSucceeded(decoratedPromise), false);

  let descriptorReads = 0;
  let enumerationReads = 0;
  const projection = new Proxy(Object.create(null) as object, {
    getOwnPropertyDescriptor: () => {
      descriptorReads += 1;
      throw new Error("credential-bearing descriptor failure");
    },
    ownKeys: () => {
      enumerationReads += 1;
      throw new Error("credential-bearing enumeration failure");
    },
  });
  assert.equal(localSupabaseCommandSucceeded(projection), false);
  assert.equal(descriptorReads, 0);
  assert.equal(enumerationReads, 0);

  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("fails closed when accessor reads mutate the projection", () => {
  let signalReads = 0;
  const value = Object.create(null) as object;
  Object.defineProperties(value, {
    signal: {
      enumerable: true,
      get: () => {
        signalReads += 1;
        Reflect.deleteProperty(value, "stdout");
        return null;
      },
    },
    status: { enumerable: true, value: 0 },
    stdout: { configurable: true, enumerable: true, value: null },
  });

  assert.equal(localSupabaseCommandSucceeded(value), false);
  assert.equal(signalReads, 0);
});

test("drains rejected data from every extra own property before rejecting", async () => {
  const symbol = Symbol("credential-bearing-symbol");
  const value = {
    extra: Promise.reject(
      new Error("credential-bearing enumerable command rejection"),
    ),
    signal: null,
    status: 0,
    stdout: null,
  } as Record<PropertyKey, unknown>;
  Object.defineProperty(value, "hidden", {
    value: Promise.reject(
      new Error("credential-bearing hidden command rejection"),
    ),
  });
  Object.defineProperty(value, symbol, {
    value: Promise.reject(
      new Error("credential-bearing symbol command rejection"),
    ),
  });

  assert.equal(localSupabaseCommandSucceeded(value), false);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("rejects extra accessors without invoking them", () => {
  let extraReads = 0;
  const value = { signal: null, status: 0, stdout: null } as Record<
    string,
    unknown
  >;
  Object.defineProperty(value, "extra", {
    enumerable: true,
    get: () => {
      extraReads += 1;
      return Promise.reject(
        new Error("credential-bearing accessor command rejection"),
      );
    },
  });

  assert.equal(localSupabaseCommandSucceeded(value), false);
  assert.equal(extraReads, 0);
});

test("never invokes recognized accessors that could hide transient rejections", async () => {
  let signalReads = 0;
  let statusReads = 0;
  const value = Object.create(null) as Record<string, unknown>;
  Object.defineProperties(value, {
    signal: {
      enumerable: true,
      get: () => {
        signalReads += 1;
        value.transient = Promise.reject(
          new Error("credential-bearing transient command rejection"),
        );
        return null;
      },
    },
    status: {
      enumerable: true,
      get: () => {
        statusReads += 1;
        Reflect.deleteProperty(value, "transient");
        return 0;
      },
    },
    stdout: { enumerable: true, value: null },
  });

  assert.equal(localSupabaseCommandSucceeded(value), false);
  assert.equal(signalReads, 0);
  assert.equal(statusReads, 0);
  await new Promise<void>((resolve) => setImmediate(resolve));
});
