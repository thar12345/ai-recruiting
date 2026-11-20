import { withDeferredRecoveryForeignKeys } from "./recovery-foreign-keys.js";

interface RecoveryCatalogClient {
  query(sql: string): Promise<{ readonly rows: readonly unknown[] }>;
}

interface SnapshotTrigger {
  readonly table_name: string;
  readonly trigger_name: string;
  readonly enabled: "O" | "A" | "R" | "D";
  readonly definition: string;
}

const inventorySql = `select relation.relname as table_name,
    trigger_row.tgname as trigger_name, trigger_row.tgenabled as enabled,
    pg_catalog.pg_get_triggerdef(trigger_row.oid) as definition
  from pg_catalog.pg_trigger trigger_row
  join pg_catalog.pg_class relation on relation.oid=trigger_row.tgrelid
  join pg_catalog.pg_namespace namespace on namespace.oid=relation.relnamespace
  where namespace.nspname='app' and not trigger_row.tgisinternal
    and trigger_row.tgconstraint=0 and (trigger_row.tgtype & 4)=4
  order by relation.relname,trigger_row.tgname`;

function trigger(value: unknown): SnapshotTrigger {
  const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
  if (
    typeof value !== "object" ||
    value === null ||
    !("table_name" in value) ||
    typeof value.table_name !== "string" ||
    !identifier.test(value.table_name) ||
    !("trigger_name" in value) ||
    typeof value.trigger_name !== "string" ||
    !identifier.test(value.trigger_name) ||
    !("enabled" in value) ||
    (value.enabled !== "O" &&
      value.enabled !== "A" &&
      value.enabled !== "R" &&
      value.enabled !== "D") ||
    !("definition" in value) ||
    typeof value.definition !== "string" ||
    value.definition.length === 0
  )
    throw new Error("Recovery snapshot trigger inventory is invalid.");
  return {
    table_name: value.table_name,
    trigger_name: value.trigger_name,
    enabled: value.enabled,
    definition: value.definition,
  };
}

async function inventory(
  client: RecoveryCatalogClient,
): Promise<readonly SnapshotTrigger[]> {
  return (await client.query(inventorySql)).rows.map(trigger);
}

async function configure(
  client: RecoveryCatalogClient,
  triggers: readonly SnapshotTrigger[],
  restore: boolean,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    for (const item of triggers) {
      const mode = !restore
        ? "disable"
        : item.enabled === "A"
          ? "enable always"
          : "enable";
      await client.query(
        `alter table app."${item.table_name}" ${mode} trigger "${item.trigger_name}"`,
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

/** Only for a verified isolated recovery target. A snapshot preserves historical
 * command results; replaying ordinary INSERT triggers can reject valid history,
 * rewrite it, or enqueue new work. Constraint triggers remain active and foreign
 * keys check the complete archive at commit. */
export async function withRecoverySnapshotData<T>(
  client: RecoveryCatalogClient,
  restoreArchive: () => Promise<T>,
): Promise<T> {
  const original = await inventory(client);
  const changed = original.filter(
    (item) => item.enabled === "O" || item.enabled === "A",
  );
  for (const table of new Set(changed.map((item) => item.table_name))) {
    const result = await client.query(
      `select exists(select 1 from app."${table}") as populated`,
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      typeof row !== "object" ||
      row === null ||
      !("populated" in row) ||
      row.populated !== false
    )
      throw new Error("Recovery snapshot trigger tables must be empty.");
  }
  return withDeferredRecoveryForeignKeys(client, async () => {
    await configure(client, changed, false);
    try {
      return await restoreArchive();
    } finally {
      await configure(client, changed, true);
      if (JSON.stringify(await inventory(client)) !== JSON.stringify(original))
        throw new Error(
          "Recovery snapshot trigger inventory was not restored.",
        );
    }
  });
}
