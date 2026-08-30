import { pathToFileURL } from "node:url";

import {
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
  WEB_MIN_SCHEMA_REVISION,
  WORKER_MIN_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { readCheckedMigrationInventory } from "./checked-migration-inventory.js";
import type { MigrationFile } from "./migration-contract.js";

const failureMessage =
  "The compiled schema compatibility range does not match checked migrations.";

export class SchemaRevisionContractError extends Error {
  constructor() {
    super(failureMessage);
    this.name = "SchemaRevisionContractError";
  }
}

export function verifySchemaRevisionBounds(
  migrations: readonly MigrationFile[],
): void {
  const versions = migrations.map(({ version }) => version);
  const latest = versions.at(-1);
  if (
    versions.length === 0 ||
    latest !== MAX_SCHEMA_REVISION ||
    !versions.includes(MIN_SCHEMA_REVISION) ||
    !versions.includes(MINIMUM_RUNTIME_SCHEMA_REVISION) ||
    !versions.includes(WEB_MIN_SCHEMA_REVISION) ||
    !versions.includes(WORKER_MIN_SCHEMA_REVISION) ||
    MIN_SCHEMA_REVISION > MAX_SCHEMA_REVISION ||
    MINIMUM_RUNTIME_SCHEMA_REVISION > MAX_SCHEMA_REVISION ||
    WEB_MIN_SCHEMA_REVISION < MIN_SCHEMA_REVISION ||
    WEB_MIN_SCHEMA_REVISION > MAX_SCHEMA_REVISION ||
    WORKER_MIN_SCHEMA_REVISION < MIN_SCHEMA_REVISION ||
    WORKER_MIN_SCHEMA_REVISION > MAX_SCHEMA_REVISION
  ) {
    throw new SchemaRevisionContractError();
  }
}

export async function verifyCheckedSchemaRevision(): Promise<void> {
  try {
    verifySchemaRevisionBounds(await readCheckedMigrationInventory());
  } catch {
    throw new SchemaRevisionContractError();
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void verifyCheckedSchemaRevision().then(
    () => {
      console.log("Schema compatibility bounds match checked migrations.");
    },
    () => {
      console.error(failureMessage);
      process.exitCode = 1;
    },
  );
}
