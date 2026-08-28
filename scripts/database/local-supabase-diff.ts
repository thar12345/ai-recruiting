import { Buffer } from "node:buffer";

import {
  isLocalSupabaseNativePromise,
  isLocalSupabaseProxy,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";

const maximumOutputUnits = 16 * 1_024 * 1_024;
const maximumOutputBytes = 16 * 1_024 * 1_024;
const invalidResultMessage =
  "The local Supabase schema diff result could not be verified.";
const driftMessage =
  "The local Supabase schema differs from the checked migrations.";
const expectedResultKeys = ["signal", "status", "stdout"] as const;
const expectedPayloadKeys = [
  "diff",
  "file",
  "schemas",
  "engine",
  "message",
] as const;
const exactEmptyPayload =
  '{"diff":"","file":null,"schemas":["app","private"],"engine":"pg-delta","message":"Diff generated."}' as const;
const exactEmptyOutput = `${exactEmptyPayload}\n` as const;
const exactEmptyWindowsOutput = `${exactEmptyPayload}\r\n` as const;
const nativeArrayIsArray = Array.isArray;
const nativeBufferByteLength = Buffer.byteLength;
const nativeJsonParse = JSON.parse;
const nativeObjectCreate = Object.create;
const nativeObjectFreeze = Object.freeze;
const nativeObjectGetOwnPropertyDescriptors = Object.getOwnPropertyDescriptors;
const nativeObjectGetPrototypeOf = Object.getPrototypeOf;
const nativeReflectGetOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
const nativeReflectOwnKeys = Reflect.ownKeys;

type CapturedValues = Readonly<Record<string, unknown>>;

export class LocalSupabaseDiffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalSupabaseDiffError";
  }
}

function failure(message = invalidResultMessage): LocalSupabaseDiffError {
  return new LocalSupabaseDiffError(message);
}

function isExpectedKey(
  expectedKeys: readonly string[],
  candidate: string,
): boolean {
  for (let index = 0; index < expectedKeys.length; index += 1) {
    if (expectedKeys[index] === candidate) return true;
  }
  return false;
}

function hasCapturedKey(value: CapturedValues, key: string): boolean {
  return nativeReflectGetOwnPropertyDescriptor(value, key) !== undefined;
}

function exactOwnData(
  value: unknown,
  expectedKeys: readonly string[],
): CapturedValues | null {
  sinkRejectedLocalSupabasePromise(value);
  if (
    ((typeof value !== "object" || value === null) &&
      typeof value !== "function") ||
    isLocalSupabaseProxy(value)
  ) {
    return null;
  }

  try {
    const descriptors = nativeObjectGetOwnPropertyDescriptors(value);
    const keys = nativeReflectOwnKeys(descriptors);
    const captured = nativeObjectCreate(null) as Record<string, unknown>;
    let valid = true;
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (key === undefined) {
        valid = false;
        continue;
      }
      const descriptorEntry = nativeReflectGetOwnPropertyDescriptor(
        descriptors,
        key,
      );
      const descriptor = descriptorEntry?.value as
        PropertyDescriptor | undefined;
      const dataEntry =
        descriptor === undefined
          ? undefined
          : nativeReflectGetOwnPropertyDescriptor(descriptor, "value");
      if (dataEntry !== undefined) {
        sinkRejectedLocalSupabasePromise(dataEntry.value);
      }
      if (
        typeof key !== "string" ||
        dataEntry === undefined ||
        !isExpectedKey(expectedKeys, key)
      ) {
        valid = false;
        continue;
      }
      captured[key] = dataEntry.value;
    }
    if (
      typeof value !== "object" ||
      nativeArrayIsArray(value) ||
      isLocalSupabaseNativePromise(value) ||
      nativeObjectGetPrototypeOf(value) !== Object.prototype
    ) {
      return null;
    }
    if (!valid || keys.length !== expectedKeys.length) return null;
    for (let index = 0; index < expectedKeys.length; index += 1) {
      const expected = expectedKeys[index];
      if (expected === undefined || !hasCapturedKey(captured, expected)) {
        return null;
      }
    }
    return nativeObjectFreeze(captured);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

function boundedOutput(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximumOutputUnits ||
    value[0] === "\uFEFF"
  ) {
    return false;
  }
  try {
    for (let index = 0; index < value.length; index += 1) {
      if (value[index] === "\0") return false;
    }
    return nativeBufferByteLength(value, "utf8") <= maximumOutputBytes;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function exactSchemas(value: unknown): boolean {
  if (!nativeArrayIsArray(value) || isLocalSupabaseProxy(value)) return false;
  try {
    const keys = nativeReflectOwnKeys(value);
    const zero = nativeReflectGetOwnPropertyDescriptor(value, "0");
    const one = nativeReflectGetOwnPropertyDescriptor(value, "1");
    const length = nativeReflectGetOwnPropertyDescriptor(value, "length");
    const zeroValue =
      zero === undefined
        ? undefined
        : nativeReflectGetOwnPropertyDescriptor(zero, "value");
    const oneValue =
      one === undefined
        ? undefined
        : nativeReflectGetOwnPropertyDescriptor(one, "value");
    const lengthValue =
      length === undefined
        ? undefined
        : nativeReflectGetOwnPropertyDescriptor(length, "value");
    return (
      nativeObjectGetPrototypeOf(value) === Array.prototype &&
      keys.length === 3 &&
      zeroValue?.value === "app" &&
      oneValue?.value === "private" &&
      lengthValue?.value === 2
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return false;
  }
}

function parsePayload(output: string): CapturedValues | null {
  try {
    return exactOwnData(
      nativeJsonParse(output) as unknown,
      expectedPayloadKeys,
    );
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    return null;
  }
}

/**
 * Prove that the protected pinned Supabase schema-diff command completed and
 * found no changes between checked migrations and the live local `app` and
 * `private` schemas. SQL diff text and malformed command output never cross
 * this boundary or appear in its fixed errors.
 */
export function verifyLocalSupabaseDiffResult(value: unknown): void {
  let outcome: "drift" | "invalid" | "valid" = "invalid";
  try {
    const result = exactOwnData(value, expectedResultKeys);
    const output = result?.stdout;
    if (
      result === null ||
      result.signal !== null ||
      result.status !== 0 ||
      !boundedOutput(output)
    ) {
      outcome = "invalid";
    } else {
      const payload = parsePayload(output);
      const diff = payload?.diff;
      if (
        payload === null ||
        payload.engine !== "pg-delta" ||
        payload.file !== null ||
        payload.message !== "Diff generated." ||
        !exactSchemas(payload.schemas) ||
        typeof diff !== "string"
      ) {
        outcome = "invalid";
      } else if (diff !== "") {
        outcome = "drift";
      } else {
        outcome =
          output === exactEmptyOutput || output === exactEmptyWindowsOutput
            ? "valid"
            : "invalid";
      }
    }
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    outcome = "invalid";
  }
  if (outcome === "drift") throw failure(driftMessage);
  if (outcome !== "valid") throw failure();
}
