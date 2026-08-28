import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import {
  LocalSupabaseDiffError,
  verifyLocalSupabaseDiffResult,
} from "./local-supabase-diff.js";

const validPayload = Object.freeze({
  diff: "",
  file: null,
  schemas: Object.freeze(["app", "private"]),
  engine: "pg-delta",
  message: "Diff generated.",
});
const maximumOutputBytes = 16 * 1_024 * 1_024;
const noFailure = Symbol("no failure");

function result(payload: unknown = validPayload): object {
  return {
    signal: null,
    status: 0,
    stdout: `${JSON.stringify(payload)}\n`,
  };
}

function assertFixedFailure(
  value: unknown,
  expected: "drift" | "invalid" = "invalid",
): void {
  assert.throws(
    () => verifyLocalSupabaseDiffResult(value),
    (error: unknown) => {
      assert.equal(error instanceof LocalSupabaseDiffError, true);
      assert.equal(
        (error as Error).message,
        expected === "drift"
          ? "The local Supabase schema differs from the checked migrations."
          : "The local Supabase schema diff result could not be verified.",
      );
      assert.doesNotMatch((error as Error).message, /planted-sensitive/u);
      return true;
    },
  );
}

function assertFixedError(
  error: unknown,
  expected: "drift" | "invalid" = "invalid",
): void {
  assert.equal(error instanceof LocalSupabaseDiffError, true);
  assert.equal(
    (error as Error).message,
    expected === "drift"
      ? "The local Supabase schema differs from the checked migrations."
      : "The local Supabase schema diff result could not be verified.",
  );
  assert.doesNotMatch((error as Error).message, /planted-sensitive/u);
}

function verificationWithPollutedMethod(
  prototype: object,
  property: string,
  replacement: (...arguments_: unknown[]) => unknown,
  value: unknown = result(),
): unknown {
  const previous = Object.getOwnPropertyDescriptor(prototype, property);
  let caught: unknown = noFailure;
  Object.defineProperty(prototype, property, {
    configurable: true,
    value: replacement,
    writable: true,
  });
  try {
    try {
      verifyLocalSupabaseDiffResult(value);
    } catch (error) {
      caught = error;
    }
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(prototype, property);
    } else {
      Object.defineProperty(prototype, property, previous);
    }
  }
  return caught;
}

test("accepts the exact empty pinned pg-delta result", () => {
  assert.doesNotThrow(() => verifyLocalSupabaseDiffResult(result()));
  assert.doesNotThrow(() =>
    verifyLocalSupabaseDiffResult({
      signal: null,
      status: 0,
      stdout: `${JSON.stringify(validPayload)}\r\n`,
    }),
  );
});

test("reports nonempty SQL as fixed drift without exposing it", () => {
  assertFixedFailure(
    result({
      ...validPayload,
      diff: "create table planted_sensitive(value text);",
    }),
    "drift",
  );
  assertFixedFailure(result({ ...validPayload, diff: "\n" }), "drift");
});

test("rejects unsuccessful and non-exact command envelopes", () => {
  for (const value of [
    null,
    undefined,
    [],
    () => result(),
    { signal: null, status: 1, stdout: null },
    { signal: "SIGKILL", status: null, stdout: null },
    { signal: null, status: 0 },
    { extra: true, signal: null, status: 0, stdout: "{}" },
    {
      error: new Error("planted-sensitive-error"),
      signal: null,
      status: null,
      stdout: null,
    },
    Object.assign(
      Promise.reject(new Error("planted-sensitive-command-rejection")),
      { signal: null, status: 0, stdout: JSON.stringify(validPayload) },
    ),
  ]) {
    assertFixedFailure(value);
  }
});

test("rejects malformed, excessive, and non-string output", () => {
  for (const output of [
    null,
    "",
    "not-json",
    "null",
    "[]",
    "\uFEFF{}",
    Promise.reject(new Error("planted-sensitive-output-rejection")),
  ]) {
    assertFixedFailure({ signal: null, status: 0, stdout: output });
  }

  const emptyOutput = `${JSON.stringify(validPayload)}\n`;
  const exactBoundaryOutput = `${JSON.stringify({
    ...validPayload,
    diff: "x".repeat(maximumOutputBytes - Buffer.byteLength(emptyOutput)),
  })}\n`;
  assert.equal(Buffer.byteLength(exactBoundaryOutput), maximumOutputBytes);
  assertFixedFailure(
    { signal: null, status: 0, stdout: exactBoundaryOutput },
    "drift",
  );
  assertFixedFailure({
    signal: null,
    status: 0,
    stdout: `${exactBoundaryOutput}x`,
  });

  const excessiveMultibyteOutput = "\u0800".repeat(
    Math.floor(maximumOutputBytes / 3) + 1,
  );
  assert.equal(excessiveMultibyteOutput.length < maximumOutputBytes, true);
  assert.equal(
    Buffer.byteLength(excessiveMultibyteOutput) > maximumOutputBytes,
    true,
  );
  assertFixedFailure({
    signal: null,
    status: 0,
    stdout: excessiveMultibyteOutput,
  });
});

test("requires every exact pinned payload field", () => {
  const invalidPayloads = [
    { ...validPayload, diff: null },
    { ...validPayload, engine: "migra" },
    { ...validPayload, file: "schema.sql" },
    { ...validPayload, message: "Different message." },
    { ...validPayload, schemas: ["private", "app"] },
    { ...validPayload, schemas: ["app"] },
    { ...validPayload, schemas: ["app", "private", "public"] },
    { ...validPayload, extra: true },
    {
      diff: "",
      engine: "pg-delta",
      file: null,
      schemas: ["app", "private"],
    },
  ];
  for (const payload of invalidPayloads) assertFixedFailure(result(payload));
  for (const output of [
    '{"diff":"create table planted_sensitive(x int);","diff":"","file":null,"schemas":["app","private"],"engine":"pg-delta","message":"Diff generated."}\n',
    '{"diff":"","file":null,"schemas":["app","private"],"engine":"migra","engine":"pg-delta","message":"Diff generated."}\n',
    '{"diff":"","file":null,"schemas":["private"],"schemas":["app","private"],"engine":"pg-delta","message":"Diff generated."}\n',
    '\r\n { "schemas": ["app", "private"], "message": "Diff generated.", "file": null, "engine": "pg-delta", "diff": "" } \r\n',
  ]) {
    assertFixedFailure({ signal: null, status: 0, stdout: output });
  }
});

test("does not invoke command envelope accessors or proxy traps", () => {
  let accessorReads = 0;
  const accessorResult = { signal: null, status: 0 } as Record<string, unknown>;
  Object.defineProperty(accessorResult, "stdout", {
    enumerable: true,
    get: () => {
      accessorReads += 1;
      return "planted-sensitive-accessor";
    },
  });
  assertFixedFailure(accessorResult);
  assert.equal(accessorReads, 0);

  let proxyReads = 0;
  const proxyResult = new Proxy(result(), {
    ownKeys: () => {
      proxyReads += 1;
      throw new Error("planted-sensitive-proxy");
    },
  });
  assertFixedFailure(proxyResult);
  assert.equal(proxyReads, 0);
});

test("ignores inherited pollution and reads only exact own data", () => {
  const previousThen = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "then",
  );
  Object.defineProperty(Object.prototype, "then", {
    configurable: true,
    get: () => {
      throw new Error("planted-sensitive-inherited-then");
    },
  });
  try {
    assert.doesNotThrow(() => verifyLocalSupabaseDiffResult(result()));
  } finally {
    if (previousThen === undefined) {
      Reflect.deleteProperty(Object.prototype, "then");
    } else {
      Object.defineProperty(Object.prototype, "then", previousThen);
    }
  }
});

test("does not dispatch through mutable collection or primitive prototypes", () => {
  for (const [prototype, property] of [
    [String.prototype, "includes"],
    [String.prototype, "startsWith"],
    [Map.prototype, "get"],
    [Map.prototype, "has"],
    [Map.prototype, "set"],
    [Array.prototype, "includes"],
    [Array.prototype, "every"],
  ] as const) {
    const caught = verificationWithPollutedMethod(prototype, property, () => {
      throw new Error("planted-sensitive-built-in");
    });
    assert.equal(caught, noFailure);
  }

  const forgedValues = Object.freeze({
    diff: "",
    engine: "pg-delta",
    file: null,
    message: "Diff generated.",
    schemas: ["app", "private"],
    signal: null,
    status: 0,
    stdout: `${JSON.stringify(validPayload)}\n`,
  }) as Readonly<Record<string, unknown>>;
  const failedCommand = Object.freeze({
    signal: "SIGKILL",
    status: 99,
    stdout: "planted-sensitive-drift",
  });
  for (const [prototype, property, replacement] of [
    [
      Map.prototype,
      "get",
      (key: unknown) =>
        typeof key === "string" ? forgedValues[key] : undefined,
    ],
    [Map.prototype, "has", () => true],
    [
      Map.prototype,
      "set",
      function (this: unknown) {
        return this;
      },
    ],
    [Array.prototype, "includes", () => true],
    [Array.prototype, "every", () => true],
    [String.prototype, "includes", () => false],
    [String.prototype, "startsWith", () => false],
  ] as const) {
    const caught = verificationWithPollutedMethod(
      prototype,
      property,
      replacement,
      failedCommand,
    );
    assert.notEqual(caught, noFailure);
    assertFixedError(caught);
  }
});

test("contains rejected data fields before returning a fixed failure", async () => {
  const rejected = Promise.reject(new Error("planted-sensitive-rejection"));
  const rejectedFromArray = Promise.reject(
    new Error("planted-sensitive-array-rejection"),
  );
  const rejectedFromFunction = Promise.reject(
    new Error("planted-sensitive-function-rejection"),
  );
  const rejectedFromNullPrototype = Promise.reject(
    new Error("planted-sensitive-null-prototype-rejection"),
  );
  assertFixedFailure({
    extra: rejected,
    signal: null,
    status: 0,
    stdout: JSON.stringify(validPayload),
  });
  assertFixedFailure([rejectedFromArray]);
  const callable = () => undefined;
  Object.defineProperty(callable, "rejected", {
    value: rejectedFromFunction,
  });
  assertFixedFailure(callable);
  const nullPrototype = Object.create(null) as Record<string, unknown>;
  nullPrototype.rejected = rejectedFromNullPrototype;
  assertFixedFailure(nullPrototype);
  await new Promise<void>((resolve) => setImmediate(resolve));
});
