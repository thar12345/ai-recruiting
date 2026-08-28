import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Client } from "pg";

export type DatabaseTableDisposition =
  "excluded" | "exported" | "migration-recreated";
export type StorageBucketDisposition = "excluded" | "exported";

interface ClassifiedDatabaseTable {
  readonly disposition: DatabaseTableDisposition;
  readonly name: string;
}

interface ClassifiedStorageBucket {
  readonly disposition: StorageBucketDisposition;
  readonly name: string;
}

export interface ProductionBackupClassification {
  readonly databaseTables: readonly ClassifiedDatabaseTable[];
  readonly formatVersion: 1;
  readonly storageBuckets: readonly ClassifiedStorageBucket[];
}

export interface DatabaseTableInventoryRow {
  readonly backup_restrictive_filter: boolean;
  readonly backup_select: boolean;
  readonly backup_select_policy: boolean;
  readonly name: string;
  readonly row_security: boolean;
}

export interface VerifiedDatabaseClassification {
  readonly excludedTables: readonly string[];
  readonly exportedTables: readonly string[];
}

const classificationPath = fileURLToPath(
  new URL(
    "../../infrastructure/backups/production-classification.json",
    import.meta.url,
  ),
);
const databaseTableName = /^app[.][a-z][a-z0-9_]{0,62}$/u;
const storageBucketName = /^[a-z0-9][a-z0-9_-]{0,62}$/u;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  return (
    Object.keys(value).sort().join("\n") === [...expected].sort().join("\n")
  );
}

function classifiedEntries<T extends string>(
  value: unknown,
  namePattern: RegExp,
  dispositions: ReadonlySet<string>,
): readonly { readonly disposition: T; readonly name: string }[] {
  if (!Array.isArray(value)) throw new Error("Invalid backup classification.");
  const entries = value.map((entry) => {
    if (
      !record(entry) ||
      !exactKeys(entry, ["disposition", "name"]) ||
      typeof entry.name !== "string" ||
      !namePattern.test(entry.name) ||
      typeof entry.disposition !== "string" ||
      !dispositions.has(entry.disposition)
    ) {
      throw new Error("Invalid backup classification.");
    }
    return Object.freeze({
      disposition: entry.disposition as T,
      name: entry.name,
    });
  });
  const names = entries.map(({ name }) => name);
  if (
    new Set(names).size !== names.length ||
    names.join("\n") !== [...names].sort().join("\n")
  ) {
    throw new Error("Invalid backup classification.");
  }
  return Object.freeze(entries);
}

export function parseProductionBackupClassification(
  value: unknown,
): ProductionBackupClassification {
  if (
    !record(value) ||
    !exactKeys(value, ["databaseTables", "formatVersion", "storageBuckets"]) ||
    value.formatVersion !== 1
  ) {
    throw new Error("Invalid backup classification.");
  }
  return Object.freeze({
    databaseTables: classifiedEntries<DatabaseTableDisposition>(
      value.databaseTables,
      databaseTableName,
      new Set(["excluded", "exported", "migration-recreated"]),
    ),
    formatVersion: 1,
    storageBuckets: classifiedEntries<StorageBucketDisposition>(
      value.storageBuckets,
      storageBucketName,
      new Set(["excluded", "exported"]),
    ),
  });
}

export function readProductionBackupClassification(): ProductionBackupClassification {
  return parseProductionBackupClassification(
    JSON.parse(readFileSync(classificationPath, "utf8")) as unknown,
  );
}

export async function readDatabaseTableInventory(
  client: Pick<Client, "query">,
): Promise<readonly DatabaseTableInventoryRow[]> {
  const result = await client.query<DatabaseTableInventoryRow>(
    `select
       namespace.nspname || '.' || relation.relname as name,
       pg_catalog.has_table_privilege(
         'provena_backup',
         relation.oid,
         'SELECT'
       ) as backup_select,
       relation.relrowsecurity as row_security,
       exists (
         select 1
         from pg_catalog.pg_policy as policy
         inner join pg_catalog.pg_roles as policy_role
           on policy_role.oid = any(policy.polroles)
         where policy.polrelid = relation.oid
           and policy_role.rolname = 'provena_backup'
           and policy.polpermissive
           and policy.polcmd in ('*', 'r')
           and pg_catalog.pg_get_expr(
             policy.polqual,
             policy.polrelid
           ) = 'true'
       ) as backup_select_policy,
       exists (
         select 1
         from pg_catalog.pg_policy as policy
         where policy.polrelid = relation.oid
           and not policy.polpermissive
           and policy.polcmd in ('*', 'r')
           and (
             0::oid = any(policy.polroles)
             or exists (
               select 1
               from pg_catalog.pg_roles as policy_role
               where policy_role.oid = any(policy.polroles)
                 and policy_role.rolname = 'provena_backup'
             )
           )
           and pg_catalog.pg_get_expr(
             policy.polqual,
             policy.polrelid
           ) <> 'true'
       ) as backup_restrictive_filter
     from pg_catalog.pg_class as relation
     inner join pg_catalog.pg_namespace as namespace
       on namespace.oid = relation.relnamespace
     where namespace.nspname = 'app'
       and relation.relkind in ('p', 'r')
     order by (namespace.nspname || '.' || relation.relname)
       collate pg_catalog."C" asc`,
  );
  return result.rows;
}

export function verifyDatabaseBackupClassification(
  classification: ProductionBackupClassification,
  inventory: readonly DatabaseTableInventoryRow[],
): VerifiedDatabaseClassification {
  const expectedNames = classification.databaseTables.map(({ name }) => name);
  const actualNames = inventory.map(({ name }) => name);
  if (
    new Set(actualNames).size !== actualNames.length ||
    expectedNames.join("\n") !== actualNames.join("\n")
  ) {
    throw new Error("The production backup classification is incomplete.");
  }

  const inventoryByName = new Map(inventory.map((row) => [row.name, row]));
  const exportedTables: string[] = [];
  const excludedTables: string[] = [];
  for (const table of classification.databaseTables) {
    const row = inventoryByName.get(table.name);
    if (row === undefined) {
      throw new Error("The production backup classification is incomplete.");
    }
    if (table.disposition === "exported") {
      if (
        !row.backup_select ||
        (row.row_security &&
          (!row.backup_select_policy || row.backup_restrictive_filter))
      ) {
        throw new Error(
          "An exported table is not readable by the backup role.",
        );
      }
      exportedTables.push(table.name);
    } else {
      excludedTables.push(table.name);
    }
  }
  return Object.freeze({
    excludedTables: Object.freeze(excludedTables),
    exportedTables: Object.freeze(exportedTables),
  });
}
