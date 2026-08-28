import "server-only";

export {
  createDatabase,
  RuntimeDatabaseError,
  type CreateDatabaseOptions,
  type Database,
  type DatabaseRuntime,
} from "./client.ts";
export {
  evaluateSchemaCompatibility,
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  type SchemaCompatibility,
} from "./schema-compatibility.ts";
