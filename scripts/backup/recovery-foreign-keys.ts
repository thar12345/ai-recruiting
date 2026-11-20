interface RecoveryCatalogClient {
  query(sql: string): Promise<{ readonly rows: readonly unknown[] }>;
}

interface ForeignKey {
  readonly table_name: string;
  readonly constraint_name: string;
  readonly deferrable: boolean;
  readonly initially_deferred: boolean;
}

const inventorySql = `select relation.relname as table_name,
    constraint_row.conname as constraint_name,
    constraint_row.condeferrable as deferrable,
    constraint_row.condeferred as initially_deferred
  from pg_catalog.pg_constraint constraint_row
  join pg_catalog.pg_class relation on relation.oid=constraint_row.conrelid
  join pg_catalog.pg_namespace namespace on namespace.oid=relation.relnamespace
  where namespace.nspname='app' and constraint_row.contype='f'
  order by relation.relname,constraint_row.conname`;

function foreignKey(value: unknown): ForeignKey {
  const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
  if (
    typeof value !== "object" ||
    value === null ||
    !("table_name" in value) ||
    typeof value.table_name !== "string" ||
    !identifier.test(value.table_name) ||
    !("constraint_name" in value) ||
    typeof value.constraint_name !== "string" ||
    !identifier.test(value.constraint_name) ||
    !("deferrable" in value) ||
    typeof value.deferrable !== "boolean" ||
    !("initially_deferred" in value) ||
    typeof value.initially_deferred !== "boolean" ||
    (!value.deferrable && value.initially_deferred)
  )
    throw new Error("Recovery foreign-key inventory is invalid.");
  return {
    table_name: value.table_name,
    constraint_name: value.constraint_name,
    deferrable: value.deferrable,
    initially_deferred: value.initially_deferred,
  };
}

async function inventory(
  client: RecoveryCatalogClient,
): Promise<readonly ForeignKey[]> {
  return (await client.query(inventorySql)).rows.map(foreignKey);
}

async function configure(
  client: RecoveryCatalogClient,
  keys: readonly ForeignKey[],
  restore: boolean,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    for (const key of keys) {
      const mode =
        !restore || key.initially_deferred
          ? "deferrable initially deferred"
          : key.deferrable
            ? "deferrable initially immediate"
            : "not deferrable initially immediate";
      await client.query(
        `alter table app."${key.table_name}" alter constraint "${key.constraint_name}" ${mode}`,
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

/** Only for an isolated, verified recovery target. The archive must restore in
 * one transaction: circular references are checked at its commit, with foreign-key
 * triggers still enabled. The checked migrations' timing is restored even when
 * archive restoration fails; a failure never reports a verified recovery. */
export async function withDeferredRecoveryForeignKeys<T>(
  client: RecoveryCatalogClient,
  restoreArchive: () => Promise<T>,
): Promise<T> {
  const original = await inventory(client);
  const changed = original.filter((key) => !key.initially_deferred);
  await configure(client, changed, false);
  try {
    return await restoreArchive();
  } finally {
    await configure(client, changed, true);
    if (JSON.stringify(await inventory(client)) !== JSON.stringify(original))
      throw new Error("Recovery foreign-key timing was not restored.");
  }
}
