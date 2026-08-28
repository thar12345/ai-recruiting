import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  SchemaRevisionContractError,
  verifySchemaRevisionBounds,
} from "./verify-schema-revision.js";
import type { MigrationFile } from "./migration-contract.js";

function migration(version: string): MigrationFile {
  return {
    filename: `${version}_migration.sql`,
    name: "migration",
    statements: ["select 1;"],
    version,
  };
}

test("accepts a compiled range whose max is the latest checked migration", () => {
  assert.doesNotThrow(() =>
    verifySchemaRevisionBounds([
      migration(MIN_SCHEMA_REVISION),
      ...(MIN_SCHEMA_REVISION === MAX_SCHEMA_REVISION
        ? []
        : [migration(MAX_SCHEMA_REVISION)]),
    ]),
  );
});

test("rejects missing, stale, and future compatibility bounds", () => {
  for (const migrations of [
    [],
    [migration("20260827114316")],
    [migration(MIN_SCHEMA_REVISION), migration("20260827114318")],
  ]) {
    assert.throws(
      () => verifySchemaRevisionBounds(migrations),
      SchemaRevisionContractError,
    );
  }
});
