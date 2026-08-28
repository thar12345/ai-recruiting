import { isLocalSupabaseProxy } from "./local-supabase-async-boundary.js";
import {
  captureLocalSupabasePropertyReader,
  isLocalSupabaseRecordShape,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-transaction.js";

interface CapturedOwnProperties {
  readonly descriptors: PropertyDescriptorMap;
  readonly keys: readonly string[];
}

function captureOwnProperties(value: object): CapturedOwnProperties | null {
  if (isLocalSupabaseProxy(value)) return null;
  try {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    for (const key of keys) {
      const descriptorEntry = Reflect.getOwnPropertyDescriptor(
        descriptors,
        key,
      );
      const descriptor = descriptorEntry?.value as
        PropertyDescriptor | undefined;
      const dataEntry =
        descriptor === undefined
          ? undefined
          : Reflect.getOwnPropertyDescriptor(descriptor, "value");
      if (dataEntry !== undefined) {
        sinkRejectedLocalSupabasePromise(dataEntry.value);
      }
    }
    if (
      !isLocalSupabaseRecordShape(value) ||
      !keys.every((key): key is string => typeof key === "string")
    ) {
      return null;
    }
    return Object.freeze({
      descriptors,
      keys: Object.freeze(keys.sort()),
    });
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function capturedDescriptor(
  descriptors: PropertyDescriptorMap,
  property: string,
): PropertyDescriptor | null {
  const entry = Reflect.getOwnPropertyDescriptor(descriptors, property);
  const descriptor = entry?.value;
  return typeof descriptor === "object" && descriptor !== null
    ? (descriptor as PropertyDescriptor)
    : null;
}

function capturedDataValue(
  descriptors: PropertyDescriptorMap,
  property: string,
): { readonly value: unknown } | null {
  const descriptor = capturedDescriptor(descriptors, property);
  if (descriptor === null) return null;
  const entry = Reflect.getOwnPropertyDescriptor(descriptor, "value");
  return entry === undefined ? null : Object.freeze({ value: entry.value });
}

function keysMatch(
  actual: readonly string[] | null,
  expected: readonly string[],
): boolean {
  return (
    actual !== null &&
    actual.length === expected.length &&
    expected.every((key, index) => actual[index] === key)
  );
}

function isPropertyContainer(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

/**
 * Accept only the exact, normalized success projection emitted by the protected
 * local Supabase runtime. Command output is deliberately never read.
 */
export function localSupabaseCommandSucceeded(value: unknown): boolean {
  try {
    if (!isPropertyContainer(value)) return false;
    const own = captureOwnProperties(value);
    const readError = captureLocalSupabasePropertyReader(
      value,
      "error",
      "skip",
      "inherited",
    );
    const suppliedError = readError();
    const signal =
      own === null ? null : capturedDataValue(own.descriptors, "signal");
    const status =
      own === null ? null : capturedDataValue(own.descriptors, "status");
    const stdout =
      own === null ? null : capturedDescriptor(own.descriptors, "stdout");
    if (
      own === null ||
      !keysMatch(own.keys, ["signal", "status", "stdout"]) ||
      suppliedError.state !== "missing" ||
      signal === null ||
      status === null ||
      stdout === null
    ) {
      return false;
    }
    return signal.value === null && status.value === 0;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}
