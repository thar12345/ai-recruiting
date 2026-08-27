import { types as utilityTypes } from "node:util";

const nativePromiseConstructor = Promise;
const nativePromiseThen = nativePromiseConstructor.prototype.then;
const isNativePromise = utilityTypes.isPromise;
const isNativeProxy = utilityTypes.isProxy;
const nativeObjectHasOwn = Object.hasOwn;
const safePromiseConstructor = Object.freeze({
  [Symbol.species]: nativePromiseConstructor,
});
const discardPromiseSettlement = (): undefined => undefined;
const maximumPromiseContainmentAttempts = 16;

interface PromiseContainmentState {
  remaining: number;
  readonly visited: Set<object>;
}

type PromiseSettlementHandler = (value: unknown) => undefined;

export type LocalSupabaseAsyncObservation =
  | { readonly reason: unknown; readonly state: "rejected" }
  | { readonly state: "fulfilled"; readonly value: unknown }
  | { readonly state: "unavailable" };

/**
 * Freeze a record that will cross a Promise resolution boundary.
 *
 * Promise resolution reads an inherited `then` property. The immutable own
 * shadow keeps infrastructure results inert even if cleanup or another
 * capability later pollutes `Object.prototype`.
 */
export function freezeLocalSupabaseAsyncResult<Value extends object>(
  value: Value,
): Readonly<Value> {
  Object.defineProperty(value, "then", {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
  return Object.freeze(value);
}

export function isLocalSupabaseProxy(value: unknown): boolean {
  if (
    (typeof value !== "object" || value === null) &&
    typeof value !== "function"
  ) {
    return false;
  }
  try {
    return Reflect.apply(isNativeProxy, utilityTypes, [value]) === true;
  } catch {
    return true;
  }
}

export function isLocalSupabaseNativePromise(value: unknown): boolean {
  try {
    return Reflect.apply(isNativePromise, utilityTypes, [value]) === true;
  } catch {
    return false;
  }
}

function sinkDirectPromiseDataProperty(
  value: unknown,
  property: PropertyKey,
  state: PromiseContainmentState,
): void {
  if (
    (typeof value !== "object" || value === null) &&
    typeof value !== "function"
  ) {
    return;
  }
  // Reflective Proxy traps can return rejected Promises that the engine
  // discards while normalizing a descriptor. Never invoke those traps merely
  // to search an untrusted constructor for additional rejection evidence.
  if (isLocalSupabaseProxy(value)) return;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, property);
    if (
      descriptor !== undefined &&
      Reflect.apply(nativeObjectHasOwn, Object, [descriptor, "value"]) === true
    ) {
      sinkRejectedNativePromise(descriptor.value, state);
    }
  } catch (caught) {
    sinkRejectedNativePromise(caught, state);
  }
}

function sinkRejectedNativePromise(
  value: unknown,
  state: PromiseContainmentState,
  onFulfilled: PromiseSettlementHandler = discardPromiseSettlement,
  onRejected: PromiseSettlementHandler = discardPromiseSettlement,
): boolean {
  if (state.remaining <= 0 || !isLocalSupabaseNativePromise(value)) {
    return false;
  }
  if (typeof value !== "object" || value === null) return false;
  if (state.visited.has(value)) return false;
  state.visited.add(value);
  state.remaining -= 1;

  const caughtValues: unknown[] = [];
  let constructorDescriptor: PropertyDescriptor | undefined;
  let constructorWasMasked = false;
  try {
    constructorDescriptor = Object.getOwnPropertyDescriptor(
      value,
      "constructor",
    );
    if (
      constructorDescriptor !== undefined &&
      Reflect.apply(nativeObjectHasOwn, Object, [
        constructorDescriptor,
        "value",
      ]) === true
    ) {
      const suppliedConstructor = constructorDescriptor.value;
      sinkRejectedNativePromise(suppliedConstructor, state);
      sinkDirectPromiseDataProperty(suppliedConstructor, Symbol.species, state);
    }
    const writableDataConstructor =
      constructorDescriptor !== undefined &&
      Reflect.apply(nativeObjectHasOwn, Object, [
        constructorDescriptor,
        "value",
      ]) === true &&
      constructorDescriptor.writable === true;
    if (constructorDescriptor === undefined) {
      Object.defineProperty(value, "constructor", {
        configurable: true,
        value: safePromiseConstructor,
      });
      constructorWasMasked = true;
    } else if (constructorDescriptor.configurable === true) {
      Object.defineProperty(value, "constructor", {
        configurable: true,
        value: safePromiseConstructor,
      });
      constructorWasMasked = true;
    } else if (writableDataConstructor) {
      Object.defineProperty(value, "constructor", {
        value: safePromiseConstructor,
      });
      constructorWasMasked = true;
    }
  } catch (caught) {
    caughtValues.push(caught);
  }

  let derivedPromise: unknown;
  let derivedPromiseWasReturned = false;
  try {
    derivedPromise = Reflect.apply(nativePromiseThen, value, [
      onFulfilled,
      onRejected,
    ]);
    derivedPromiseWasReturned = true;
  } catch (caught) {
    caughtValues.push(caught);
  } finally {
    if (constructorWasMasked) {
      try {
        if (constructorDescriptor === undefined) {
          Reflect.deleteProperty(value, "constructor");
        } else {
          Object.defineProperty(value, "constructor", constructorDescriptor);
        }
      } catch (caught) {
        caughtValues.push(caught);
      }
    }
  }

  if (!constructorWasMasked && derivedPromiseWasReturned) {
    sinkRejectedNativePromise(derivedPromise, state);
  }
  for (const caught of caughtValues) {
    sinkRejectedNativePromise(caught, state);
  }
  return derivedPromiseWasReturned;
}

export function sinkRejectedLocalSupabasePromise(value: unknown): void {
  // A configurable own constructor mask bypasses hostile Promise subclass
  // species while preserving the instance exactly after a handler attaches.
  // ECMAScript exposes no local way to attach to a non-extensible native
  // Promise whose immutable constructor path throws before PerformPromiseThen.
  sinkRejectedNativePromise(value, {
    remaining: maximumPromiseContainmentAttempts,
    visited: new Set<object>(),
  });
}

export async function observeLocalSupabaseAsyncValue(
  value: unknown,
): Promise<LocalSupabaseAsyncObservation> {
  if (!isLocalSupabaseNativePromise(value)) {
    return freezeLocalSupabaseAsyncResult({ state: "unavailable" });
  }

  let observation: LocalSupabaseAsyncObservation | undefined;
  let releaseSignal: (() => void) | undefined;
  const signal = new nativePromiseConstructor<void>((resolve) => {
    releaseSignal = resolve;
  });
  const settle = (next: LocalSupabaseAsyncObservation): undefined => {
    if (observation === undefined) {
      observation = freezeLocalSupabaseAsyncResult(next);
      releaseSignal?.();
    }
    return undefined;
  };
  const attached = sinkRejectedNativePromise(
    value,
    {
      remaining: maximumPromiseContainmentAttempts,
      visited: new Set<object>(),
    },
    (fulfilled) => settle({ state: "fulfilled", value: fulfilled }),
    (reason) => settle({ reason, state: "rejected" }),
  );
  if (!attached)
    return freezeLocalSupabaseAsyncResult({ state: "unavailable" });
  await signal;
  return (
    observation ?? freezeLocalSupabaseAsyncResult({ state: "unavailable" })
  );
}
