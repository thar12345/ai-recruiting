const localDatabaseHost = "127.0.0.1" as const;
const localDatabaseName = "postgres" as const;
const localDatabasePassword = "postgres" as const;
const localDatabasePort = 54_322 as const;
const localDatabaseUser = "postgres" as const;
declare const localDatabaseConnectionBrand: unique symbol;

/**
 * A credential-bearing URL for the repository-pinned local Supabase database.
 * The brand prevents unrelated strings from entering later local adapters by
 * accident; it is not an ownership or readiness proof.
 */
export type LocalDatabaseConnectionUrl = string & {
  readonly [localDatabaseConnectionBrand]: true;
};

const localDatabaseConnectionUrl =
  (`postgresql://${localDatabaseUser}:${localDatabasePassword}` +
    `@${localDatabaseHost}:${localDatabasePort}/${localDatabaseName}`) as LocalDatabaseConnectionUrl;

/**
 * Describe the deterministic owner connection created by the pinned local
 * Supabase CLI. This performs no environment, filesystem, Docker, CLI, or
 * network access and must never be used to infer that the current worktree
 * owns the process listening on the fixed port.
 *
 * Callers must consume the URL without logging it, under the local lifecycle
 * lock, only after the exact worktree-derived topology is verified `ready`.
 */
export function resolveLocalDatabaseConnectionUrl(): LocalDatabaseConnectionUrl {
  return localDatabaseConnectionUrl;
}
