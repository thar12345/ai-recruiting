import { pathToFileURL } from "node:url";

import { readCheckedMigrationInventory } from "./checked-migration-inventory.js";
import { resolveLocalDatabaseConnectionUrl } from "./local-database-connection.js";
import { createLocalDatabaseStateClient } from "./local-database-state-client.js";
import { readLocalDatabaseState } from "./local-database-state-reader.js";
import { verifyLocalDatabaseState } from "./local-database-state.js";
import {
  freezeLocalSupabaseAsyncResult,
  sinkRejectedLocalSupabasePromise,
} from "./local-supabase-async-boundary.js";
import { verifyLocalSupabaseDiffResult } from "./local-supabase-diff.js";
import {
  introspectLocalPrismaProjection,
  LocalPrismaIntrospectionError,
  readCheckedPrismaSchema,
} from "./local-prisma-introspection.js";
import {
  prismaProjectionDifferenceCoordinates,
  PrismaProjectionError,
  verifyPrismaProjection,
} from "./prisma-projection.js";
import {
  runLocalSupabaseLifecycleOperation,
  systemLocalSupabaseLifecycleDependencies,
  type CapturedLocalSupabaseLifecycleResult,
  type LocalSupabaseLifecycleContext,
  type LocalSupabaseLifecycleDependencies,
  type LocalSupabaseLifecycleResult,
  type LocalSupabaseLifecycleTopology,
} from "./local-supabase-transaction.js";
import {
  localSupabaseIdentity,
  type LocalSupabaseIdentity,
} from "./supabase-identity.js";
import type { LocalPrismaIntrospectionResult } from "./local-prisma-introspection.js";
import type { DatabaseMigrationState } from "./local-database-state.js";
import type { MigrationFile } from "./migration-contract.js";

const passedResult = freezeLocalSupabaseAsyncResult({
  state: "passed" as const,
});

export type LocalDatabaseDriftResult = LocalSupabaseLifecycleResult<
  "passed",
  "database" | "diff" | "inventory" | "prisma"
>;

export interface LocalDatabaseDriftDependencies extends LocalSupabaseLifecycleDependencies {
  readonly introspectPrisma: () => LocalPrismaIntrospectionResult;
  readonly reportPrismaDiagnostic?: (message: string) => void;
  readonly readPrismaSchema: () => string;
  readonly readDatabaseState: () => Promise<DatabaseMigrationState>;
  readonly readInventory: () => Promise<readonly MigrationFile[]>;
}

const driftFailures = new Set([
  "busy",
  "cleanup",
  "database",
  "diff",
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
  "inventory",
  "lock",
  "prisma",
  "probe",
  "session",
  "topology",
] as const);

const systemDependencies = Object.freeze({
  ...systemLocalSupabaseLifecycleDependencies,
  introspectPrisma: (): LocalPrismaIntrospectionResult =>
    introspectLocalPrismaProjection(resolveLocalDatabaseConnectionUrl()),
  readDatabaseState: async (): Promise<DatabaseMigrationState> =>
    readLocalDatabaseState(
      createLocalDatabaseStateClient(resolveLocalDatabaseConnectionUrl()),
    ),
  readInventory: (): Promise<readonly MigrationFile[]> =>
    readCheckedMigrationInventory(),
  readPrismaSchema: (): string => readCheckedPrismaSchema(),
  reportPrismaDiagnostic: (message: string): void =>
    console.error(`Prisma drift diagnostic: ${message}`),
} satisfies LocalDatabaseDriftDependencies);

function reportPrismaDiagnostic(
  context: LocalSupabaseLifecycleContext,
  dependencies: LocalDatabaseDriftDependencies,
  message: string,
): void {
  try {
    if (!context.identityIsCurrent()) return;
    dependencies.reportPrismaDiagnostic?.(message);
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
  }
}

function introspectionReason(caught: unknown): string {
  try {
    if (!(caught instanceof LocalPrismaIntrospectionError)) return "unknown";
    switch (caught.message) {
      case "The local Prisma introspection URL is invalid.":
        return "url";
      case "The checked Prisma schema did not pass the pinned Prisma checks.":
        return "checked_schema";
      case "The isolated Prisma introspection workspace could not be verified.":
        return "workspace";
      case "The checked Prisma schema could not be verified safely.":
        return "checked_schema_read";
      case "The repository-pinned Prisma CLI installation could not be verified.":
        return "installation";
      case "The local app schema could not be introspected with pinned Prisma.":
        return "pull_or_sanitize";
      case "The isolated Prisma introspection workspace could not be removed safely.":
        return "cleanup";
      default:
        return "unknown";
    }
  } catch {
    return "unknown";
  }
}

function projectionReason(caught: unknown): string {
  try {
    if (!(caught instanceof PrismaProjectionError)) return "unknown";
    switch (caught.message) {
      case "Repeated Prisma introspection produced different query projections.":
        return "nonrepeatable";
      case "The checked Prisma query projection does not match the migrated app schema.":
        return "mismatch";
      default:
        return "projection_validation";
    }
  } catch {
    return "unknown";
  }
}

function failure(
  value: Extract<
    LocalDatabaseDriftResult,
    { readonly failure: string }
  >["failure"],
): LocalDatabaseDriftResult {
  return freezeLocalSupabaseAsyncResult({ failure: value });
}

function topologyFailed(
  value: LocalSupabaseLifecycleTopology,
): value is Extract<
  LocalSupabaseLifecycleTopology,
  { readonly failure: string }
> {
  return "failure" in value;
}

async function requireReady(
  context: LocalSupabaseLifecycleContext,
): Promise<LocalDatabaseDriftResult | null> {
  const topology = await context.verifyTopology();
  if (topologyFailed(topology)) return failure(topology.failure);
  if (topology.state !== "ready") return failure("topology");
  return context.identityIsCurrent() ? null : failure("identity");
}

function componentFailure(
  context: LocalSupabaseLifecycleContext,
  component: "database" | "diff" | "inventory" | "prisma",
  caught: unknown,
): LocalDatabaseDriftResult {
  sinkRejectedLocalSupabasePromise(caught);
  return context.identityIsCurrent() ? failure(component) : failure("identity");
}

async function executeDriftVerification(
  context: LocalSupabaseLifecycleContext,
  dependencies: LocalDatabaseDriftDependencies,
): Promise<LocalDatabaseDriftResult> {
  let unavailable = await requireReady(context);
  if (unavailable !== null) return unavailable;

  let firstInventory: readonly MigrationFile[];
  try {
    firstInventory = await dependencies.readInventory();
  } catch (caught) {
    return componentFailure(context, "inventory", caught);
  }

  unavailable = await requireReady(context);
  if (unavailable !== null) return unavailable;

  let firstState: DatabaseMigrationState;
  try {
    firstState = await dependencies.readDatabaseState();
    verifyLocalDatabaseState(firstInventory, firstState);
  } catch (caught) {
    return componentFailure(context, "database", caught);
  }

  unavailable = await requireReady(context);
  if (unavailable !== null) return unavailable;
  try {
    verifyLocalSupabaseDiffResult(context.runtime.runSupabase("diff"));
  } catch (caught) {
    return componentFailure(context, "diff", caught);
  }

  unavailable = await requireReady(context);
  if (unavailable !== null) return unavailable;
  let projection: LocalPrismaIntrospectionResult;
  try {
    projection = dependencies.introspectPrisma();
  } catch (caught) {
    reportPrismaDiagnostic(
      context,
      dependencies,
      `stage=introspection reason=${introspectionReason(caught)}`,
    );
    return componentFailure(context, "prisma", caught);
  }
  try {
    verifyPrismaProjection(
      projection.checkedSchema,
      projection.firstEnrichedLiveSchema,
      projection.secondEnrichedLiveSchema,
    );
  } catch (caught) {
    reportPrismaDiagnostic(
      context,
      dependencies,
      `stage=projection reason=${projectionReason(caught)}`,
    );
    try {
      const coordinates = prismaProjectionDifferenceCoordinates(
        projection.checkedSchema,
        projection.firstEnrichedLiveSchema,
        projection.secondEnrichedLiveSchema,
      );
      for (const coordinate of coordinates) {
        reportPrismaDiagnostic(
          context,
          dependencies,
          `difference=${coordinate}`,
        );
      }
    } catch (diagnosticFailure) {
      sinkRejectedLocalSupabasePromise(diagnosticFailure);
      reportPrismaDiagnostic(context, dependencies, "difference=unavailable");
    }
    return componentFailure(context, "prisma", caught);
  }

  unavailable = await requireReady(context);
  if (unavailable !== null) return unavailable;

  let finalState: DatabaseMigrationState;
  try {
    finalState = await dependencies.readDatabaseState();
  } catch (caught) {
    return componentFailure(context, "database", caught);
  }

  let finalInventory: readonly MigrationFile[];
  try {
    finalInventory = await dependencies.readInventory();
    verifyLocalDatabaseState(finalInventory, firstState);
  } catch (caught) {
    return componentFailure(context, "inventory", caught);
  }

  try {
    verifyLocalDatabaseState(finalInventory, finalState);
  } catch (caught) {
    return componentFailure(context, "database", caught);
  }

  try {
    if (dependencies.readPrismaSchema() !== projection.checkedSchema) {
      reportPrismaDiagnostic(
        context,
        dependencies,
        "stage=checked_schema reason=changed_during_run",
      );
      return failure("prisma");
    }
  } catch (caught) {
    return componentFailure(context, "prisma", caught);
  }

  unavailable = await requireReady(context);
  return unavailable ?? passedResult;
}

function captureDriftResult(
  value: unknown,
): CapturedLocalSupabaseLifecycleResult<LocalDatabaseDriftResult> | null {
  if (typeof value !== "object" || value === null) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1) return null;

  if (keys[0] === "state" && Reflect.get(value, "state") === "passed") {
    return Object.freeze({ cleanup: false, result: passedResult });
  }

  const suppliedFailure = Reflect.get(value, "failure");
  if (
    keys[0] !== "failure" ||
    typeof suppliedFailure !== "string" ||
    !driftFailures.has(
      suppliedFailure as Extract<
        LocalDatabaseDriftResult,
        { readonly failure: string }
      >["failure"],
    )
  ) {
    return null;
  }
  const result = failure(
    suppliedFailure as Extract<
      LocalDatabaseDriftResult,
      { readonly failure: string }
    >["failure"],
  );
  return Object.freeze({
    cleanup: suppliedFailure === "cleanup",
    result,
  });
}

/**
 * Verify migration history, the live schemas, and the checked Prisma projection
 * while one protected local Supabase lifecycle lock remains held.
 */
export async function verifyLocalDatabaseDrift(
  suppliedDependencies: LocalDatabaseDriftDependencies = systemDependencies,
  suppliedIdentity: LocalSupabaseIdentity = localSupabaseIdentity,
): Promise<LocalDatabaseDriftResult> {
  return runLocalSupabaseLifecycleOperation(
    (context) => executeDriftVerification(context, suppliedDependencies),
    captureDriftResult,
    suppliedDependencies,
    suppliedIdentity,
  );
}

interface VerifyDriftCliDependencies {
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly verify: () => Promise<LocalDatabaseDriftResult>;
}

const systemCliDependencies = Object.freeze({
  stderr: (message: string): void => console.error(message),
  stdout: (message: string): void => console.log(message),
  verify: (): Promise<LocalDatabaseDriftResult> => verifyLocalDatabaseDrift(),
} satisfies VerifyDriftCliDependencies);

export async function runVerifyDriftCli(
  arguments_: readonly string[],
  dependencies: VerifyDriftCliDependencies = systemCliDependencies,
): Promise<number> {
  if (arguments_.length !== 0) {
    dependencies.stderr("Usage: pnpm db:drift");
    return 2;
  }

  try {
    const result = await dependencies.verify();
    if ("state" in result && result.state === "passed") {
      dependencies.stdout("Local database drift checks passed.");
      return 0;
    }
    const category = "failure" in result ? result.failure : "unknown";
    dependencies.stderr(
      `Local database drift checks failed (failure: ${category}).`,
    );
    return 1;
  } catch (caught) {
    sinkRejectedLocalSupabasePromise(caught);
    dependencies.stderr("Local database drift checks failed.");
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runVerifyDriftCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
