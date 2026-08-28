import assert from "node:assert/strict";
import test from "node:test";

import { sinkRejectedLocalSupabasePromise } from "./local-supabase-async-boundary.js";

function rejectedValue(label: string): Promise<never> {
  return Promise.reject(new Error(`credential-bearing ${label} rejection`));
}

class ThrowingSpeciesPromise extends Promise<never> {
  static override get [Symbol.species](): PromiseConstructor {
    throw new Error("credential-bearing Promise species failure");
  }
}

const rejectingPromiseSpecies = function (
  executor: (
    resolve: (value: unknown) => void,
    reject: (reason?: unknown) => void,
  ) => void,
): Promise<never> {
  executor(
    () => undefined,
    () => undefined,
  );
  return rejectedValue("derived Promise");
} as unknown as PromiseConstructor;

class RejectingSpeciesPromise<Value> extends Promise<Value> {
  static override get [Symbol.species](): PromiseConstructor {
    return rejectingPromiseSpecies;
  }
}

test("contains a rejected extensible Promise with hostile species", async () => {
  const rejected = new ThrowingSpeciesPromise((_resolve, reject) => {
    reject(new Error("credential-bearing subclass rejection"));
  });
  assert.equal(
    Object.getOwnPropertyDescriptor(rejected, "constructor"),
    undefined,
  );

  sinkRejectedLocalSupabasePromise(rejected);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(
    Object.getOwnPropertyDescriptor(rejected, "constructor"),
    undefined,
  );
});

test("drains rejected data from a masked Promise constructor path", async () => {
  const rejectedConstructor = rejectedValue("constructor");
  const rejectedSpecies = rejectedValue("species");
  const constructor = Object.freeze({
    [Symbol.species]: rejectedSpecies,
  });
  const rejectedSource = rejectedValue("source");
  Object.defineProperty(rejectedSource, "constructor", {
    configurable: true,
    value: rejectedConstructor,
  });
  const speciesSource = rejectedValue("species source");
  Object.defineProperty(speciesSource, "constructor", {
    configurable: true,
    value: constructor,
  });

  sinkRejectedLocalSupabasePromise(rejectedSource);
  sinkRejectedLocalSupabasePromise(speciesSource);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(rejectedSource.constructor, rejectedConstructor);
  assert.equal(speciesSource.constructor, constructor);
});

test("does not inspect a Proxy-backed Promise constructor path", async () => {
  let descriptorReads = 0;
  const constructor = new Proxy(Object.create(null) as object, {
    getOwnPropertyDescriptor: () => {
      descriptorReads += 1;
      return rejectedValue(
        "Proxy constructor descriptor",
      ) as unknown as PropertyDescriptor;
    },
  });
  const rejected = rejectedValue("Proxy-constructor source");
  Object.defineProperty(rejected, "constructor", {
    configurable: true,
    value: constructor,
  });

  sinkRejectedLocalSupabasePromise(rejected);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(descriptorReads, 0);
  assert.equal(rejected.constructor, constructor);
});

test("restores a non-configurable writable Promise constructor", async () => {
  const rejected = rejectedValue("writable-constructor");
  Object.defineProperty(rejected, "constructor", {
    configurable: false,
    enumerable: true,
    value: 1,
    writable: true,
  });
  const original = Object.getOwnPropertyDescriptor(rejected, "constructor");

  sinkRejectedLocalSupabasePromise(rejected);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(
    Object.getOwnPropertyDescriptor(rejected, "constructor"),
    original,
  );
});

test("contains a rejected Promise returned by immutable hostile species", async () => {
  const fulfilled = new RejectingSpeciesPromise<void>((resolve) => resolve());
  Object.freeze(fulfilled);

  sinkRejectedLocalSupabasePromise(fulfilled);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

test("bounds fresh immutable Promise species containment chains", async () => {
  let speciesCalls = 0;
  const chainedSpecies = function (
    executor: (
      resolve: (value: unknown) => void,
      reject: (reason?: unknown) => void,
    ) => void,
  ): Promise<void> {
    speciesCalls += 1;
    executor(
      () => undefined,
      () => undefined,
    );
    return Object.freeze(new ChainedSpeciesPromise((resolve) => resolve()));
  } as unknown as PromiseConstructor;
  class ChainedSpeciesPromise extends Promise<void> {
    static override get [Symbol.species](): PromiseConstructor {
      return chainedSpecies;
    }
  }
  const fulfilled = Object.freeze(
    new ChainedSpeciesPromise((resolve) => resolve()),
  );

  sinkRejectedLocalSupabasePromise(fulfilled);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(speciesCalls > 0, true);
  assert.equal(speciesCalls <= 16, true);
});

test("does not assimilate a fulfilled value while sinking a Promise", async () => {
  const fulfilledValue = Object.create(null) as {
    then?: (_resolve: unknown, reject: (reason: Error) => void) => void;
  };
  const fulfilled = Promise.resolve(fulfilledValue);
  fulfilledValue.then = (_resolve, reject) => {
    reject(new Error("credential-bearing late thenable rejection"));
  };

  sinkRejectedLocalSupabasePromise(fulfilled);
  await new Promise<void>((resolve) => setImmediate(resolve));
});
