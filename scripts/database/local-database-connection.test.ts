import assert from "node:assert/strict";
import test from "node:test";

import { resolveLocalDatabaseConnectionUrl } from "./local-database-connection.js";
import { isLocalPrismaIntrospectionUrl } from "./local-prisma-introspection.js";
import { localSupabaseDatabasePort } from "./supabase-runtime.js";

function hasExactLocalShape(value: unknown): boolean {
  try {
    if (typeof value !== "string") return false;
    const parsed = new URL(value);
    return (
      parsed.toString() === value &&
      parsed.protocol === "postgresql:" &&
      parsed.username === "postgres" &&
      parsed.password === "postgres" &&
      parsed.hostname === "127.0.0.1" &&
      parsed.port === String(localSupabaseDatabasePort) &&
      parsed.pathname === "/postgres" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

test("resolves only the canonical pinned local owner connection", () => {
  const first = resolveLocalDatabaseConnectionUrl();
  const second = resolveLocalDatabaseConnectionUrl();
  assert.equal(hasExactLocalShape(first), true);
  assert.equal(isLocalPrismaIntrospectionUrl(first), true);
  assert.equal(second === first, true);
  assert.equal(resolveLocalDatabaseConnectionUrl.length, 0);
});

test("does not inspect a caller receiver or supplied arguments", () => {
  let reads = 0;
  const planted = new Proxy(Object.create(null) as object, {
    get: () => {
      reads += 1;
      throw new Error("planted-sensitive-value");
    },
  });
  const resolved = Reflect.apply(resolveLocalDatabaseConnectionUrl, planted, [
    planted,
  ]);
  assert.equal(hasExactLocalShape(resolved), true);
  assert.equal(reads, 0);
});

test("does not dispatch the credential through mutable built-ins", () => {
  const previousUrlToString = Object.getOwnPropertyDescriptor(
    URL.prototype,
    "toString",
  );
  const previousRegExpTest = Object.getOwnPropertyDescriptor(
    RegExp.prototype,
    "test",
  );
  let resolved: unknown;
  const planted = () => {
    throw new Error("planted-sensitive-built-in");
  };
  Object.defineProperty(URL.prototype, "toString", {
    configurable: true,
    value: planted,
    writable: true,
  });
  Object.defineProperty(RegExp.prototype, "test", {
    configurable: true,
    value: planted,
    writable: true,
  });
  try {
    resolved = resolveLocalDatabaseConnectionUrl();
  } finally {
    if (previousUrlToString === undefined) {
      Reflect.deleteProperty(URL.prototype, "toString");
    } else {
      Object.defineProperty(URL.prototype, "toString", previousUrlToString);
    }
    if (previousRegExpTest === undefined) {
      Reflect.deleteProperty(RegExp.prototype, "test");
    } else {
      Object.defineProperty(RegExp.prototype, "test", previousRegExpTest);
    }
  }

  assert.equal(hasExactLocalShape(resolved), true);
  assert.equal(isLocalPrismaIntrospectionUrl(resolved), true);
});
