/**
 * Every `pg_catalog.<name>` this repository is allowed to write.
 *
 * A name earns a place here by having been executed: `least`/`greatest` are
 * expressions rather than catalog functions, and `boolean`/`integer` are SQL
 * aliases rather than catalog type names, so `pg_catalog.least(...)` fails when
 * a migration first applies and `::pg_catalog.boolean` fails when a statement
 * first runs. Both read as correctly-qualified neighbours and pass every static
 * check, so the guard is the general form instead of a list of known traps:
 * a reference to a name that is not listed here is unproven.
 *
 * Adding a name is a deliberate one-line edit that a reviewer sees. Confirm the
 * new reference actually resolves — `\df pg_catalog.<name>` or
 * `\dT pg_catalog.<name>` against a running database — before listing it.
 *
 * A name stays listed after its last use disappears: it was proven by running,
 * and deleting the last call site does not unprove it.
 */
export const provenPgCatalogNames: readonly string[] = [
  '"C"',
  "array_agg",
  "array_append",
  "array_length",
  "array_position",
  "bool",
  "bool_or",
  "btrim",
  "cardinality",
  "char_length",
  "chr",
  "clock_timestamp",
  "convert_to",
  "count",
  "date_part",
  "date_trunc",
  "encode",
  "format",
  "gen_random_uuid",
  "generate_series",
  "int2",
  "int4",
  "int8",
  "jsonb",
  "jsonb_agg",
  "jsonb_array_elements",
  "jsonb_array_elements_text",
  "jsonb_array_length",
  "jsonb_build_array",
  "jsonb_build_object",
  "jsonb_each",
  "jsonb_each_text",
  "jsonb_object_agg",
  "jsonb_object_keys",
  "jsonb_path_query",
  "jsonb_set",
  "jsonb_typeof",
  "jsonpath",
  "lag",
  "left",
  "length",
  "lower",
  "lpad",
  "make_interval",
  "max",
  "min",
  "normalize",
  "num_nonnulls",
  "octet_length",
  "pg_auth_members",
  "pg_extension",
  "pg_get_functiondef",
  "pg_namespace",
  "pg_roles",
  "pg_timezone_names",
  "regexp_replace",
  "regprocedure",
  "replace",
  "round",
  "row_number",
  "sha256",
  "split_part",
  "string_agg",
  "strpos",
  "substr",
  "substring",
  "text",
  "timestamptz",
  "timezone",
  "to_char",
  "to_jsonb",
  "to_regprocedure",
  "transaction_timestamp",
  "trunc",
  "unnest",
  "uuid",
];
