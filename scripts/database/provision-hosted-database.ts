import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  loadHostedDatabaseProvisioningConfig,
  type HostedDatabaseProvisioningConfig,
  type HostedEnvironment,
  type HostedDatabaseSlot,
} from "../../packages/config/src/release.js";
import { createDatabase } from "../../packages/database/src/client.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  verifiedPostgresConnection,
  verifiedSupabaseCliDatabaseUrl,
  withSupabaseRootCertificateFile,
} from "../../packages/database/src/transport-security.js";
import { stagingMaintenanceSources } from "../backup/staging-maintenance-source-profile.js";
import { readCheckedMigrationInventory } from "./checked-migration-inventory.js";
import { verifyLocalDatabaseState } from "./local-database-state.js";
import type {
  DatabaseMigrationState,
  AppliedMigration,
  CompatibilityRevision,
} from "./local-database-state.js";
import type { MigrationFile } from "./migration-contract.js";
import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

const failureMessage = "Hosted database provisioning failed.";
const sslPollDeadlineMilliseconds = 5 * 60_000;
const sslPollIntervalMilliseconds = 5_000;
const sslPollRequestTimeoutMilliseconds = 10_000;

interface SupabaseCommandResult {
  readonly status: number | null;
  readonly stdout?: string;
}

interface HostedDatabaseProvisioningDependencies {
  readonly loadConfig: (
    environmentName: HostedEnvironment,
  ) => HostedDatabaseProvisioningConfig;
  readonly nowMilliseconds: () => number;
  readonly provisionAndVerify: (
    config: HostedDatabaseProvisioningConfig,
    inventory: readonly MigrationFile[],
  ) => Promise<void>;
  readonly readInventory: () => Promise<readonly MigrationFile[]>;
  readonly runSupabase: (
    arguments_: readonly string[],
    captureOutput: boolean,
    timeoutMilliseconds?: number,
  ) => SupabaseCommandResult;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly verifyReleaseCompatibility: (
    config: HostedDatabaseProvisioningConfig,
    inventory: readonly MigrationFile[],
    emptyStagingUpgrade?: boolean,
    stagingContractBridge?: boolean,
    scopedSendingContractBridge?: boolean,
    slackContractBridge?: boolean,
    sourcingContractBridge?: boolean,
    reviewContractBridge?: boolean,
    outreachContractBridge?: boolean,
    linkedInStagingBridge?: boolean,
    linkedInProductionBridge?: boolean,
    runtimeContractBridge?: boolean,
  ) => Promise<void>;
  readonly waitForSsl: (milliseconds: number) => Promise<void>;
}

interface HostedProject {
  readonly database?: { readonly postgres_engine?: unknown };
  readonly id?: unknown;
  readonly organization_id?: unknown;
  readonly region?: unknown;
  readonly status?: unknown;
}

interface RuntimeProfile {
  readonly connectionString: string;
  readonly group: "provena_web" | "provena_worker";
  readonly idleTransactionTimeout: number;
  readonly lockTimeout: number;
  readonly login: string;
  readonly password: string;
  readonly runtime: "web" | "worker";
  readonly statementTimeout: number;
}

interface RuntimeHealthRow {
  readonly current_revision: string | null;
  readonly idle_transaction_timeout_ms: number;
  readonly lock_timeout_ms: number;
  readonly login: string;
  readonly minimum_runtime_revision: string | null;
  readonly statement_timeout_ms: number;
}

interface HostedRuntimeConnection {
  readonly connect: () => Promise<unknown>;
  readonly end: () => Promise<unknown>;
}

interface HostedSchemaDiscoveryRow {
  readonly has_migration_ledger: boolean;
  readonly has_revision_table: boolean;
  readonly has_state_function: boolean;
}

interface RoleRow {
  readonly direct_membership_count: number;
  readonly effective_membership_count: number;
  readonly expected_membership: boolean;
  readonly role_bypass_rls: boolean;
  readonly role_can_login: boolean;
  readonly role_connection_limit: number;
  readonly role_create_database: boolean;
  readonly role_create_role: boolean;
  readonly role_inherit: boolean;
  readonly role_name: string;
  readonly role_replication: boolean;
  readonly role_superuser: boolean;
}

interface SendingReleaseOperatorBoundaryRow {
  readonly any_schema_create: boolean;
  readonly app_schema_create: boolean;
  readonly app_schema_usage: boolean;
  readonly authority_read_acl_grants: string[];
  readonly authority_read_forbidden_execute_count: number;
  readonly authority_read_operator_execute: boolean;
  readonly authority_read_worker_execute: boolean;
  readonly direct_ledger_privilege_count: number;
  readonly effect_admission_acl_grants: string[];
  readonly effect_admission_forbidden_execute_count: number;
  readonly effect_admission_operator_execute: boolean;
  readonly effect_admission_worker_execute: boolean;
  readonly explicit_set_membership_count: number;
  readonly incoming_membership_count: number;
  readonly operator_owned_function_count: number;
  readonly operator_owned_ledger_count: number;
  readonly outgoing_membership_count: number;
  readonly platform_admin_membership_count: number;
  readonly private_schema_create: boolean;
  readonly private_schema_usage: boolean;
  readonly role_bypass_rls: boolean;
  readonly role_can_login: boolean;
  readonly role_connection_limit: number;
  readonly role_create_database: boolean;
  readonly role_create_role: boolean;
  readonly role_inherit: boolean;
  readonly role_replication: boolean;
  readonly role_superuser: boolean;
  readonly unexpected_incoming_membership_count: number;
  readonly write_function_acl_grants: string[];
  readonly write_function_forbidden_execute_count: number;
  readonly write_function_operator_execute_count: number;
}

interface SslEnforcementStatus {
  readonly appliedSuccessfully: boolean;
  readonly database: boolean;
}

export class HostedDatabaseProvisioningError extends Error {
  constructor() {
    super(failureMessage);
    this.name = "HostedDatabaseProvisioningError";
  }
}

function fail(): never {
  throw new HostedDatabaseProvisioningError();
}

// Empty-staging exceptions are release records, not a general permission to
// skip runtime compatibility. Every entry pins the observed hosted head/floor
// and the reviewed target head/floor; a later migration or floor advance must
// add a separately reviewed tuple rather than inheriting an older approval.
const reviewedEmptyStagingUpgrades = Object.freeze([
  Object.freeze({
    fromCurrent: "20260904040000",
    fromMinimum: "20260827114317",
    toCurrent: "20260906070000",
    toMinimum: "20260904200000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    toCurrent: "20260914010000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    toCurrent: "20260914020000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    toCurrent: "20260914060000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    toCurrent: "20260915070000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    toCurrent: "20260916082924",
    toMinimum: "20260908022000",
  }),
]);

// Non-empty staging contract bridges are separately reviewed maintenance
// transitions. They preserve every hosted row while database-independent
// deployables hold the canonical domains. Keep this list exact and staging-only;
// it is not permission to skip the normal serving-runtime compatibility check.
const reviewedStagingContractBridges = Object.freeze([
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    intermediateMinimums: Object.freeze([
      "20260904200000",
      "20260907053807",
      "20260907221500",
      "20260908021000",
      "20260908022000",
    ]),
    toCurrent: "20260914010000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    intermediateMinimums: Object.freeze([
      "20260904200000",
      "20260907053807",
      "20260907221500",
      "20260908021000",
      "20260908022000",
    ]),
    toCurrent: "20260914020000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    intermediateMinimums: Object.freeze([
      "20260904200000",
      "20260907053807",
      "20260907221500",
      "20260908021000",
      "20260908022000",
    ]),
    toCurrent: "20260914060000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    intermediateMinimums: Object.freeze([
      "20260904200000",
      "20260907053807",
      "20260907221500",
      "20260908021000",
      "20260908022000",
    ]),
    toCurrent: "20260915070000",
    toMinimum: "20260908022000",
  }),
  Object.freeze({
    fromCurrent: "20260906070000",
    fromMinimum: "20260904200000",
    intermediateMinimums: Object.freeze([
      "20260904200000",
      "20260907053807",
      "20260907221500",
      "20260908021000",
      "20260908022000",
    ]),
    toCurrent: "20260916082924",
    toMinimum: "20260908022000",
  }),
]);

function isReviewedEmptyStagingUpgrade(
  fromCurrent: string | null,
  fromMinimum: string | null,
  toCurrent: string,
  toMinimum: string,
): boolean {
  return reviewedEmptyStagingUpgrades.some(
    (upgrade) =>
      upgrade.fromCurrent === fromCurrent &&
      upgrade.fromMinimum === fromMinimum &&
      upgrade.toCurrent === toCurrent &&
      upgrade.toMinimum === toMinimum,
  );
}

function isReviewedStagingContractBridge(
  fromCurrent: string | null,
  fromMinimum: string | null,
  toCurrent: string,
  toMinimum: string,
): boolean {
  return reviewedStagingContractBridges.some(
    (bridge) =>
      fromCurrent !== null &&
      fromMinimum !== null &&
      bridge.fromCurrent <= fromCurrent &&
      fromCurrent <= bridge.toCurrent &&
      bridge.intermediateMinimums.includes(fromMinimum) &&
      fromMinimum <= fromCurrent &&
      bridge.toCurrent === toCurrent &&
      bridge.toMinimum === toMinimum,
  );
}

function isReviewedScopedSendingContractBridge(
  fromCurrent: string | null,
  fromMinimum: string | null,
  toCurrent: string,
  toMinimum: string,
): boolean {
  if (
    toCurrent !== "20261001020000" ||
    toMinimum !== "20261001020000" ||
    fromCurrent === null ||
    fromMinimum === null
  )
    return false;
  // The caller also requires an exact checked migration revision. These are
  // the only floor boundaries from the September 25 staging release through
  // the October 1 target; later revisions require another reviewed bridge.
  const boundaries = [
    ["20260924060000", "20260923073824"],
    ["20260925120000", "20260925120000"],
    ["20260926120000", "20260926120000"],
    ["20260927120000", "20260927120000"],
    ["20260927130000", "20260927130000"],
    ["20260927140000", "20260927140000"],
    ["20260928000000", "20260928000000"],
    ["20260928010000", "20260928010000"],
    ["20260929000000", "20260929000000"],
    ["20260930000000", "20260930000000"],
    ["20260930010000", "20260930010000"],
    ["20260930020000", "20260930020000"],
    ["20261001000000", "20261001000000"],
    ["20261001010000", "20261001010000"],
    ["20261001020000", "20261001020000"],
  ] as const;
  const boundary = boundaries.findLast(([revision]) => revision <= fromCurrent);
  return (
    fromCurrent <= toCurrent &&
    boundary !== undefined &&
    fromMinimum === boundary[1]
  );
}

// Preserve the historical Slack boundary for its pinned staging selector.
function isReviewedSlackContractBridge(
  currentRevision: string | null,
  minimumRuntimeRevision: string | null,
  targetRevision: string,
  targetMinimumRuntimeRevision: string,
): boolean {
  if (
    targetRevision !== "20261102070056" ||
    targetMinimumRuntimeRevision !== "20261101021046"
  )
    return false;
  return [
    ["20261030235629", "20261030202059"],
    ["20261031000100", "20261030202059"],
    ["20261031000200", "20261030202059"],
    ["20261031000300", "20261031000300"],
    ["20261031000400", "20261031000300"],
    ["20261031000500", "20261031000300"],
    ["20261031085646", "20261031000300"],
    ["20261031090000", "20261031000300"],
    ["20261101021039", "20261031000300"],
    ["20261101021043", "20261031000300"],
    ["20261101021046", "20261101021046"],
    ["20261102070056", "20261101021046"],
  ].some(
    ([revision, floor]) =>
      currentRevision === revision && minimumRuntimeRevision === floor,
  );
}

export function isReviewedCandidateReviewContractBridge(
  currentRevision: string | null,
  minimumRuntimeRevision: string | null,
  targetRevision: string,
  targetMinimumRuntimeRevision: string,
): boolean {
  return (
    currentRevision !== null &&
    currentRevision >= "20261012231252" &&
    isReviewedSlackContractBridge(
      currentRevision,
      minimumRuntimeRevision,
      targetRevision,
      targetMinimumRuntimeRevision,
    )
  );
}

const clientMailboxBridgeHead = "20261127071815";
const clientMailboxBridgeFloor = "20261117030958";
const chatSourceFloor = "20261101021046";

export function isReviewedClientMailboxContractBridge(
  environment: HostedDatabaseProvisioningConfig["environment"],
  currentRevision: string | null,
  minimumRuntimeRevision: string | null,
  targetRevision: string,
  targetFloor: string,
): boolean {
  if (
    targetRevision !== clientMailboxBridgeHead ||
    targetFloor !== clientMailboxBridgeFloor
  )
    return false;
  const productionOnly = [
    "20261116101100",
    "20261116101200",
    "20261116101300",
    "20261116101400",
    "20261116101500",
    "20261116101600",
    "20261116161317",
  ];
  if (currentRevision !== null && productionOnly.includes(currentRevision))
    return (
      environment === "production" && minimumRuntimeRevision === chatSourceFloor
    );
  return [
    ["20261116181739", chatSourceFloor],
    ["20261116211246", chatSourceFloor],
    ["20261117023118", chatSourceFloor],
    ["20261117024927", chatSourceFloor],
    ["20261117024934", "20261117024934"],
    ["20261117024942", "20261117024942"],
    ["20261117024949", "20261117024949"],
    ["20261117024959", "20261117024959"],
    ["20261117030944", "20261117024959"],
    ["20261117030957", "20261117030957"],
    [clientMailboxBridgeFloor, clientMailboxBridgeFloor],
    ["20261117094324", clientMailboxBridgeFloor],
    ["20261117234325", clientMailboxBridgeFloor],
    ["20261117235407", clientMailboxBridgeFloor],
    ["20261118002151", clientMailboxBridgeFloor],
    ["20261118015625", clientMailboxBridgeFloor],
    ["20261118022803", clientMailboxBridgeFloor],
    ["20261118161009", clientMailboxBridgeFloor],
    ["20261118161124", clientMailboxBridgeFloor],
    ["20261118221512", clientMailboxBridgeFloor],
    ["20261119165636", clientMailboxBridgeFloor],
    ["20261119192931", clientMailboxBridgeFloor],
    ["20261119224220", clientMailboxBridgeFloor],
    ["20261120005345", clientMailboxBridgeFloor],
    ["20261120034822", clientMailboxBridgeFloor],
    ["20261120060438", clientMailboxBridgeFloor],
    ["20261120100743", clientMailboxBridgeFloor],
    ["20261120105203", clientMailboxBridgeFloor],
    ["20261120105207", clientMailboxBridgeFloor],
    ["20261120142206", clientMailboxBridgeFloor],
    ["20261120180147", clientMailboxBridgeFloor],
    ["20261120212413", clientMailboxBridgeFloor],
    ["20261121004532", clientMailboxBridgeFloor],
    ["20261121065835", clientMailboxBridgeFloor],
    ["20261121073846", clientMailboxBridgeFloor],
    ["20261121141532", clientMailboxBridgeFloor],
    ["20261121160531", clientMailboxBridgeFloor],
    ["20261121174920", clientMailboxBridgeFloor],
    ["20261121181806", clientMailboxBridgeFloor],
    ["20261121201241", clientMailboxBridgeFloor],
    ["20261121232126", clientMailboxBridgeFloor],
    ["20261121232130", clientMailboxBridgeFloor],
    ["20261122023718", clientMailboxBridgeFloor],
    ["20261122031757", clientMailboxBridgeFloor],
    ["20261122060829", clientMailboxBridgeFloor],
    ["20261122093950", clientMailboxBridgeFloor],
    ["20261122125555", clientMailboxBridgeFloor],
    ["20261122154202", clientMailboxBridgeFloor],
    ["20261122204847", clientMailboxBridgeFloor],
    ["20261123020601", clientMailboxBridgeFloor],
    ["20261123043434", clientMailboxBridgeFloor],
    ["20261123072852", clientMailboxBridgeFloor],
    ["20261123082723", clientMailboxBridgeFloor],
    ["20261123113000", clientMailboxBridgeFloor],
    ["20261123132103", clientMailboxBridgeFloor],
    ["20261123161238", clientMailboxBridgeFloor],
    ["20261123191615", clientMailboxBridgeFloor],
    ["20261123224907", clientMailboxBridgeFloor],
    ["20261124031110", clientMailboxBridgeFloor],
    ["20261124072003", clientMailboxBridgeFloor],
    ["20261124163534", clientMailboxBridgeFloor],
    ["20261125001916", clientMailboxBridgeFloor],
    ["20261125070945", clientMailboxBridgeFloor],
    ["20261125120319", clientMailboxBridgeFloor],
    ["20261126213800", clientMailboxBridgeFloor],
    ["20261126213900", clientMailboxBridgeFloor],
    ["20261126214000", clientMailboxBridgeFloor],
    ["20261126214100", clientMailboxBridgeFloor],
    ["20261126214200", clientMailboxBridgeFloor],
    ["20261127011544", clientMailboxBridgeFloor],
    ["20261127024117", clientMailboxBridgeFloor],
    ["20261127041922", clientMailboxBridgeFloor],
    ["20261127053514", clientMailboxBridgeFloor],
    [clientMailboxBridgeHead, clientMailboxBridgeFloor],
  ].some(
    ([revision, floor]) =>
      currentRevision === revision && minimumRuntimeRevision === floor,
  );
}

const linkedInStagingTargetHead = "20261129093717";
const linkedInStagingTargetFloor = "20261127081500";
const linkedInSource = stagingMaintenanceSources.linkedin;

// Staging and production start from the same reviewed source window, so both
// bridges admit the same committed intermediate boundaries.
function isLinkedInBoundary(
  revision: string | null,
  floor: string | null,
): boolean {
  return [
    [linkedInSource.head, linkedInSource.floor],
    ["20261127081000", linkedInSource.floor],
    ["20261127081100", linkedInSource.floor],
    ["20261127081200", linkedInSource.floor],
    ["20261127081300", "20261127081300"],
    ["20261127081400", "20261127081300"],
    ["20261127081500", linkedInStagingTargetFloor],
    ["20261127081600", linkedInStagingTargetFloor],
    ["20261127081700", linkedInStagingTargetFloor],
    [linkedInStagingTargetHead, linkedInStagingTargetFloor],
  ].some(([head, minimum]) => revision === head && floor === minimum);
}

const runtimeBridgeBoundaries: readonly (readonly [string, string])[] = [
  ["20261129093717", "20261127081500"],
  ["20261129105209", "20261127081500"],
  ["20261129121209", "20261127081500"],
  ["20261129130512", "20261127081500"],
  ["20261129133957", "20261127081500"],
  ["20261129145229", "20261127081500"],
  ["20261129162814", "20261127081500"],
  ["20261129175350", "20261127081500"],
  ["20261129200342", "20261127081500"],
  ["20261129214437", "20261127081500"],
  ["20261129235314", "20261127081500"],
  ["20261130022912", "20261127081500"],
  ["20261130041901", "20261127081500"],
  ["20261130055611", "20261127081500"],
  ["20261130074140", "20261130074140"],
  ["20261130105750", "20261130074140"],
  ["20261130123050", "20261130074140"],
  ["20261130133836", "20261130074140"],
  ["20261130133837", "20261130074140"],
  ["20261130133838", "20261130074140"],
  ["20261130133839", "20261130074140"],
  ["20261130133840", "20261130074140"],
  ["20261130133841", "20261130074140"],
  ["20261130133842", "20261130074140"],
  ["20261130133843", "20261130074140"],
  ["20261130133844", "20261130074140"],
  ["20261130133845", "20261130074140"],
  ["20261130133846", "20261130074140"],
  ["20261130133847", "20261130074140"],
  ["20261130133848", "20261130074140"],
  ["20261130133849", "20261130074140"],
  ["20261130133850", "20261130074140"],
  ["20261130133851", "20261130074140"],
  ["20261130133852", "20261130074140"],
  ["20261130133853", "20261130074140"],
  ["20261130133854", "20261130074140"],
  ["20261130133855", "20261130074140"],
  ["20261130133856", "20261130133856"],
  ["20261130133857", "20261130133856"],
  ["20261130133858", "20261130133856"],
  ["20261130133859", "20261130133859"],
  ["20261130133900", "20261130133859"],
  ["20261130133901", "20261130133859"],
  ["20261130133902", "20261130133859"],
  ["20261130133903", "20261130133859"],
  ["20261130133904", "20261130133859"],
  ["20261130133905", "20261130133859"],
  ["20261130133906", "20261130133859"],
  ["20261130133907", "20261130133859"],
  ["20261130143747", "20261130133859"],
];

export async function verifyHostedReleaseCompatibility(
  config: HostedDatabaseProvisioningConfig,
  inventory: readonly MigrationFile[],
  emptyStagingUpgrade = false,
  stagingContractBridge = false,
  scopedSendingContractBridge = false,
  slackContractBridge = false,
  sourcingContractBridge = false,
  reviewContractBridge = false,
  outreachContractBridge = false,
  linkedInStagingBridge = false,
  linkedInProductionBridge = false,
  runtimeContractBridge = false,
): Promise<void> {
  if (
    (emptyStagingUpgrade ||
      stagingContractBridge ||
      scopedSendingContractBridge ||
      slackContractBridge ||
      linkedInStagingBridge) &&
    config.environment !== "staging"
  )
    fail();
  if (linkedInProductionBridge && config.environment !== "production") fail();
  if (
    [
      emptyStagingUpgrade,
      stagingContractBridge,
      scopedSendingContractBridge,
      slackContractBridge,
      sourcingContractBridge,
      reviewContractBridge,
      outreachContractBridge,
      linkedInStagingBridge,
      linkedInProductionBridge,
      runtimeContractBridge,
    ].filter(Boolean).length > 1
  )
    fail();
  // The bridge is pinned to the one release it was reviewed for. The checked
  // head is read through widened locals so this stays a runtime refusal once
  // the head moves past that release, rather than narrowing to a comparison
  // TypeScript can prove impossible and quietly drop.
  const checkedHead: string = MAX_SCHEMA_REVISION;
  const checkedFloor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    linkedInStagingBridge &&
    (config.projectRef !== "awlmdhtbmdygijyshhyp" ||
      checkedHead !== linkedInStagingTargetHead ||
      checkedFloor !== linkedInStagingTargetFloor)
  )
    fail();
  if (
    linkedInProductionBridge &&
    (config.projectRef !== "rnhlaavrhzcjalzhsomi" ||
      checkedHead !== linkedInStagingTargetHead ||
      checkedFloor !== linkedInStagingTargetFloor)
  )
    fail();
  if (
    scopedSendingContractBridge &&
    (checkedHead !== "20261001020000" || checkedFloor !== "20261001020000")
  )
    fail();
  if (
    slackContractBridge &&
    (config.projectRef !== "awlmdhtbmdygijyshhyp" ||
      checkedHead !== "20261102070056" ||
      checkedFloor !== "20261101021046")
  )
    fail();
  if (
    sourcingContractBridge &&
    (config.environment !== "production" ||
      config.projectRef !== "rnhlaavrhzcjalzhsomi" ||
      checkedHead !== "20261008010000" ||
      checkedFloor !== "20261008010000")
  )
    fail();
  if (
    reviewContractBridge &&
    (config.environment !== "production" ||
      config.projectRef !== "rnhlaavrhzcjalzhsomi" ||
      checkedHead !== "20261014222656" ||
      checkedFloor !== "20261014222656")
  )
    fail();
  if (
    outreachContractBridge &&
    (config.projectRef !==
      (config.environment === "production"
        ? "rnhlaavrhzcjalzhsomi"
        : "awlmdhtbmdygijyshhyp") ||
      checkedHead !== clientMailboxBridgeHead ||
      checkedFloor !== clientMailboxBridgeFloor)
  )
    fail();
  if (
    runtimeContractBridge &&
    (config.projectRef !==
      (config.environment === "staging"
        ? "awlmdhtbmdygijyshhyp"
        : "rnhlaavrhzcjalzhsomi") ||
      checkedHead !== "20261130143747" ||
      checkedFloor !== "20261130133859")
  )
    fail();
  const versions = inventory.map(({ version }) => version);
  if (
    !versions.includes(MAX_SCHEMA_REVISION) ||
    !versions.includes(MINIMUM_RUNTIME_SCHEMA_REVISION)
  ) {
    fail();
  }

  const client = new Client({
    application_name: "provena_hosted_release_preflight",
    ...verifiedPostgresConnection(config.directUrl),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    const discovery = await client.query<HostedSchemaDiscoveryRow>(
      `select
        pg_catalog.to_regclass(
          'supabase_migrations.schema_migrations'
        ) is not null as has_migration_ledger,
        pg_catalog.to_regclass('app.schema_revisions') is not null
          as has_revision_table,
        pg_catalog.to_regprocedure('private.current_schema_state()') is not null
          as has_state_function`,
    );
    const discovered = discovery.rows[0];
    if (discovery.rows.length !== 1 || discovered === undefined) fail();
    if (
      (scopedSendingContractBridge ||
        slackContractBridge ||
        sourcingContractBridge ||
        reviewContractBridge ||
        outreachContractBridge ||
        linkedInStagingBridge ||
        linkedInProductionBridge ||
        runtimeContractBridge) &&
      (!discovered.has_migration_ledger ||
        !discovered.has_revision_table ||
        !discovered.has_state_function)
    )
      fail();

    if (emptyStagingUpgrade) {
      if (
        !discovered.has_migration_ledger ||
        !discovered.has_revision_table ||
        !discovered.has_state_function
      )
        fail();
      const empty = await client.query<{ empty: boolean }>(
        `select
          not exists (select 1 from auth.users)
          and not exists (select 1 from auth.identities)
          and not exists (select 1 from app.members)
          and not exists (select 1 from app.companies)
          and not exists (select 1 from app.roles)
          and not exists (select 1 from app.sending_domains)
          and not exists (select 1 from app.sending_inboxes)
          and not exists (select 1 from app.job_runs)
          and not exists (select 1 from app.outbox_events)
          and not exists (select 1 from app.webhook_inbox)
          and not exists (select 1 from app.ai_runs) as empty`,
      );
      if (empty.rows.length !== 1 || empty.rows[0]?.empty !== true) fail();
    }

    if (!discovered.has_revision_table) {
      if (discovered.has_state_function) fail();
      if (discovered.has_migration_ledger) {
        const applied = await client.query<{ checked_migration_count: number }>(
          `select pg_catalog.count(*)::integer as checked_migration_count
           from supabase_migrations.schema_migrations as migration
           where migration.version = any($1::text[])`,
          [versions],
        );
        if (
          applied.rows.length !== 1 ||
          applied.rows[0]?.checked_migration_count !== 0
        ) {
          fail();
        }
      }
      return;
    }

    if (!discovered.has_migration_ledger) fail();

    await client.query("begin transaction read only");
    try {
      await client.query("set local role provena_migrator");
      if (discovered.has_state_function) {
        const state = await client.query<{
          current_revision: string | null;
          minimum_runtime_revision: string | null;
        }>(
          `select state.current_revision, state.minimum_runtime_revision
           from private.current_schema_state() as state`,
        );
        const row = state.rows[0];
        const admittedOutreachBoundary =
          outreachContractBridge &&
          row !== undefined &&
          isReviewedClientMailboxContractBridge(
            config.environment,
            row.current_revision,
            row.minimum_runtime_revision,
            checkedHead,
            checkedFloor,
          );
        const admittedRuntimeBoundary =
          runtimeContractBridge &&
          row !== undefined &&
          versions.includes(row.current_revision ?? "") &&
          runtimeBridgeBoundaries.some(
            ([head, floor]) =>
              row.current_revision === head &&
              row.minimum_runtime_revision === floor,
          );
        const admittedLinkedInBoundary =
          (linkedInStagingBridge || linkedInProductionBridge) &&
          row !== undefined &&
          isLinkedInBoundary(
            row.current_revision,
            row.minimum_runtime_revision,
          );
        if (
          state.rows.length !== 1 ||
          row === undefined ||
          (sourcingContractBridge &&
            !["20261007000000", "20261008000000", "20261008010000"].some(
              (revision) =>
                row.current_revision === revision &&
                row.minimum_runtime_revision === revision,
            )) ||
          (reviewContractBridge &&
            !isReviewedCandidateReviewContractBridge(
              row.current_revision,
              row.minimum_runtime_revision,
              MAX_SCHEMA_REVISION,
              MINIMUM_RUNTIME_SCHEMA_REVISION,
            )) ||
          (outreachContractBridge && !admittedOutreachBoundary) ||
          (runtimeContractBridge && !admittedRuntimeBoundary) ||
          ((linkedInStagingBridge || linkedInProductionBridge) &&
            !admittedLinkedInBoundary) ||
          (slackContractBridge &&
            !isReviewedSlackContractBridge(
              row.current_revision,
              row.minimum_runtime_revision,
              MAX_SCHEMA_REVISION,
              MINIMUM_RUNTIME_SCHEMA_REVISION,
            )) ||
          (row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION &&
            !(
              emptyStagingUpgrade &&
              isReviewedEmptyStagingUpgrade(
                row.current_revision,
                row.minimum_runtime_revision,
                MAX_SCHEMA_REVISION,
                MINIMUM_RUNTIME_SCHEMA_REVISION,
              )
            ) &&
            !(
              stagingContractBridge &&
              isReviewedStagingContractBridge(
                row.current_revision,
                row.minimum_runtime_revision,
                MAX_SCHEMA_REVISION,
                MINIMUM_RUNTIME_SCHEMA_REVISION,
              )
            ) &&
            !(
              scopedSendingContractBridge &&
              isReviewedScopedSendingContractBridge(
                row.current_revision,
                row.minimum_runtime_revision,
                MAX_SCHEMA_REVISION,
                MINIMUM_RUNTIME_SCHEMA_REVISION,
              )
            ) &&
            !(
              sourcingContractBridge &&
              ["20261007000000", "20261008000000", "20261008010000"].some(
                (revision) =>
                  row.current_revision === revision &&
                  row.minimum_runtime_revision === revision,
              )
            ) &&
            !(
              reviewContractBridge &&
              isReviewedCandidateReviewContractBridge(
                row.current_revision,
                row.minimum_runtime_revision,
                MAX_SCHEMA_REVISION,
                MINIMUM_RUNTIME_SCHEMA_REVISION,
              )
            ) &&
            !admittedOutreachBoundary &&
            !admittedLinkedInBoundary &&
            !admittedRuntimeBoundary &&
            !(
              slackContractBridge &&
              isReviewedSlackContractBridge(
                row.current_revision,
                row.minimum_runtime_revision,
                MAX_SCHEMA_REVISION,
                MINIMUM_RUNTIME_SCHEMA_REVISION,
              )
            )) ||
          typeof row.current_revision !== "string" ||
          (emptyStagingUpgrade &&
            (typeof row.minimum_runtime_revision !== "string" ||
              row.minimum_runtime_revision > row.current_revision)) ||
          !versions.includes(row.current_revision)
        ) {
          fail();
        }
      } else {
        const legacy = await client.query<{
          current_revision: string | null;
          maximum_revision: string | null;
          minimum_revision: string | null;
          revision_count: number;
        }>(
          `select
            private.current_schema_revision() as current_revision,
            pg_catalog.count(*)::integer as revision_count,
            pg_catalog.min(revision.revision) as minimum_revision,
            pg_catalog.max(revision.revision) as maximum_revision
           from app.schema_revisions as revision`,
        );
        const row = legacy.rows[0];
        if (
          legacy.rows.length !== 1 ||
          row === undefined ||
          row.revision_count !== 1 ||
          row.current_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION ||
          row.minimum_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION ||
          row.maximum_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION
        ) {
          fail();
        }
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    await client.end();
  }
}

function parsedJson(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    fail();
  }
}

export function verifyHostedProject(
  output: string,
  config: HostedDatabaseProvisioningConfig,
): void {
  const projects = parsedJson(output);
  if (!Array.isArray(projects)) fail();

  const project = projects.find(
    (candidate): candidate is HostedProject =>
      typeof candidate === "object" &&
      candidate !== null &&
      !Array.isArray(candidate) &&
      candidate.id === config.projectRef,
  );
  if (
    project === undefined ||
    project.organization_id !== config.organizationId ||
    project.region !== config.region ||
    project.status !== "ACTIVE_HEALTHY" ||
    project.database?.postgres_engine !== "17"
  ) {
    fail();
  }
}

function sslEnforcementStatus(output: string): SslEnforcementStatus {
  const value = parsedJson(output);
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("appliedSuccessfully" in value) ||
    typeof value.appliedSuccessfully !== "boolean" ||
    !("currentConfig" in value) ||
    typeof value.currentConfig !== "object" ||
    value.currentConfig === null ||
    Array.isArray(value.currentConfig) ||
    !("database" in value.currentConfig) ||
    typeof value.currentConfig.database !== "boolean"
  ) {
    fail();
  }
  return Object.freeze({
    appliedSuccessfully: value.appliedSuccessfully,
    database: value.currentConfig.database,
  });
}

export function sslEnforcementIsEnabled(output: string): boolean {
  const status = sslEnforcementStatus(output);
  return status.database && status.appliedSuccessfully;
}

export function verifySslEnforcement(output: string): void {
  if (!sslEnforcementIsEnabled(output)) fail();
}

function runtimeProfiles(
  config: HostedDatabaseProvisioningConfig,
): readonly RuntimeProfile[] {
  return [
    {
      connectionString: config.web.connectionString,
      group: "provena_web",
      idleTransactionTimeout: 10_000,
      lockTimeout: 2_000,
      login: config.web.login,
      password: config.web.password,
      runtime: "web",
      statementTimeout: 10_000,
    },
    {
      connectionString: config.worker.connectionString,
      group: "provena_worker",
      idleTransactionTimeout: 60_000,
      lockTimeout: 0,
      login: config.worker.login,
      password: config.worker.password,
      runtime: "worker",
      statementTimeout: 60_000,
    },
  ];
}

export function hostedRuntimeProvisioningSql(slot: HostedDatabaseSlot): string {
  const webLogin = `provena_web_login_${slot}`;
  const workerLogin = `provena_worker_login_${slot}`;

  return `
do $provision$
declare
  mapping record;
begin
  for mapping in
    select *
    from (
      values
        ('${webLogin}', 'provena_web', 'provena.web_password'),
        ('${workerLogin}', 'provena_worker', 'provena.worker_password')
    ) as mappings(login_name, group_name, password_setting)
  loop
    if exists (
      select 1
      from pg_catalog.pg_roles as role_row
      where role_row.rolname = mapping.login_name
        and (
          role_row.rolsuper
          or role_row.rolcreatedb
          or role_row.rolcreaterole
          or role_row.rolreplication
          or role_row.rolbypassrls
        )
    ) then
      raise exception 'hosted runtime login has elevated attributes';
    end if;

    if exists (
      select 1
      from pg_catalog.pg_auth_members as membership
      inner join pg_catalog.pg_roles as granted_role
        on granted_role.oid = membership.roleid
      inner join pg_catalog.pg_roles as member_role
        on member_role.oid = membership.member
      where (
        member_role.rolname = mapping.login_name
        and (
          granted_role.rolname <> mapping.group_name
          or membership.admin_option
          or not membership.inherit_option
          or membership.set_option
        )
      )
        or (
          granted_role.rolname = mapping.login_name
          and not (
            member_role.rolname = 'postgres'
            and membership.admin_option
            and not membership.inherit_option
            and not membership.set_option
          )
        )
    ) then
      raise exception 'hosted runtime login has unexpected memberships';
    end if;

    if not exists (
      select 1
      from pg_catalog.pg_roles as role_row
      where role_row.rolname = mapping.login_name
    ) then
      execute pg_catalog.format(
        'create role %I with login nocreatedb nocreaterole inherit connection limit -1 password %L valid until %L',
        mapping.login_name,
        pg_catalog.current_setting(mapping.password_setting),
        'infinity'
      );
    elsif exists (
      select 1
      from pg_catalog.pg_roles as role_row
      where role_row.rolname = mapping.login_name
        and not role_row.rolcanlogin
    ) then
      execute pg_catalog.format(
        'alter role %I with login nocreatedb nocreaterole inherit connection limit -1 password %L valid until %L',
        mapping.login_name,
        pg_catalog.current_setting(mapping.password_setting),
        'infinity'
      );
    else
      execute pg_catalog.format(
        'alter role %I with login nocreatedb nocreaterole inherit connection limit -1 valid until %L',
        mapping.login_name,
        'infinity'
      );
    end if;

    execute pg_catalog.format('alter role %I reset all', mapping.login_name);
  end loop;
end
$provision$;

revoke provena_web from ${webLogin};
grant provena_web to ${webLogin}
  with admin false, inherit true, set false;
alter role ${webLogin} set statement_timeout = '10s';
alter role ${webLogin} set lock_timeout = '2s';
alter role ${webLogin}
  set idle_in_transaction_session_timeout = '10s';

revoke provena_worker from ${workerLogin};
grant provena_worker to ${workerLogin}
  with admin false, inherit true, set false;
alter role ${workerLogin} set statement_timeout = '60s';
alter role ${workerLogin}
  set idle_in_transaction_session_timeout = '60s';
`.trim();
}

async function provisionRuntimeLogins(
  client: Client,
  config: HostedDatabaseProvisioningConfig,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '30s'");
    await client.query("set local password_encryption = 'scram-sha-256'");
    await client.query(
      "select pg_catalog.set_config('provena.web_password', $1, true)",
      [config.web.password],
    );
    await client.query(
      "select pg_catalog.set_config('provena.worker_password', $1, true)",
      [config.worker.password],
    );
    await client.query(hostedRuntimeProvisioningSql(config.slot));
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifyHostedMigrationState(
  client: Client,
  inventory: readonly MigrationFile[],
): Promise<void> {
  await client.query("begin isolation level repeatable read read only");
  try {
    await client.query("set local statement_timeout = '30s'");
    await client.query("set local lock_timeout = '1s'");
    const ledger = await client.query<AppliedMigration>(
      `select migration.version, migration.name, migration.statements
       from supabase_migrations.schema_migrations as migration
       order by migration.version collate pg_catalog."C" asc`,
    );
    const revisions = await client.query<CompatibilityRevision>(
      `select revision.revision, revision.release_sha as "releaseSha"
       from app.schema_revisions as revision
       order by revision.revision collate pg_catalog."C" asc`,
    );
    const normalizedRevisions = revisions.rows.map((revision) => {
      if (
        revision.releaseSha !== null &&
        (typeof revision.releaseSha !== "string" ||
          !/^[0-9a-f]{40}$/u.test(revision.releaseSha))
      ) {
        fail();
      }
      return Object.freeze({
        releaseSha: null,
        revision: revision.revision,
      });
    });

    const version = await client.query<{ server_version_num: string }>(
      "show server_version_num",
    );
    const serverVersion = Number(version.rows[0]?.server_version_num);
    if (serverVersion < 170_000 || serverVersion >= 180_000) fail();

    await client.query("set local role provena_migrator");
    const currentState = await client.query<{
      current_revision: string | null;
      minimum_runtime_revision: string | null;
    }>(
      `select state.current_revision, state.minimum_runtime_revision
       from private.current_schema_state() as state`,
    );
    if (currentState.rows.length !== 1) fail();

    const snapshot: DatabaseMigrationState = Object.freeze({
      currentRevision: currentState.rows[0]?.current_revision ?? null,
      history: ledger.rows,
      minimumRuntimeRevision:
        currentState.rows[0]?.minimum_runtime_revision ?? null,
      revisions: normalizedRevisions,
    });
    verifyLocalDatabaseState(inventory, snapshot);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifyRole(
  client: Client,
  profile: RuntimeProfile,
): Promise<void> {
  const result = await client.query<RoleRow>(
    `select
      role_row.rolname as role_name,
      role_row.rolcanlogin as role_can_login,
      role_row.rolsuper as role_superuser,
      role_row.rolcreatedb as role_create_database,
      role_row.rolcreaterole as role_create_role,
      role_row.rolinherit as role_inherit,
      role_row.rolreplication as role_replication,
      role_row.rolbypassrls as role_bypass_rls,
      role_row.rolconnlimit as role_connection_limit,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        where membership.member = role_row.oid
      ) as direct_membership_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_roles as candidate_role
        where candidate_role.oid <> role_row.oid
          and pg_catalog.pg_has_role(
            role_row.oid,
            candidate_role.oid,
            'MEMBER'
          )
      ) as effective_membership_count,
      exists (
        select 1
        from pg_catalog.pg_auth_members as membership
        inner join pg_catalog.pg_roles as granted_role
          on granted_role.oid = membership.roleid
        where membership.member = role_row.oid
          and granted_role.rolname = $2
          and not membership.admin_option
          and membership.inherit_option
          and not membership.set_option
      ) as expected_membership
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = $1`,
    [profile.login, profile.group],
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    row?.role_name !== profile.login ||
    row.role_can_login !== true ||
    row.role_superuser !== false ||
    row.role_create_database !== false ||
    row.role_create_role !== false ||
    row.role_inherit !== true ||
    row.role_replication !== false ||
    row.role_bypass_rls !== false ||
    row.role_connection_limit !== -1 ||
    row.direct_membership_count !== 1 ||
    row.effective_membership_count !== 1 ||
    row.expected_membership !== true
  ) {
    fail();
  }
}

const sendingReleaseOperatorFunctions = Object.freeze([
  "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)",
  "private.record_sending_release_capability_evidence(uuid, text, text, text[], timestamp with time zone, timestamp with time zone, text, uuid, uuid)",
  "private.revoke_sending_release_authorization(uuid, uuid, text, uuid, uuid)",
]);

const sendingReleaseAuthorityReadFunction =
  "private.current_sending_release_authority(uuid, text)";
const sendingReleaseEffectAdmissionFunction =
  "private.admit_sending_release_effect(uuid, uuid, bigint, uuid, bigint, text, uuid)";

export async function verifySendingReleaseOperatorBoundary(
  client: Client,
): Promise<void> {
  const result = await client.query<SendingReleaseOperatorBoundaryRow>(
    `select
      operator.rolcanlogin as role_can_login,
      operator.rolsuper as role_superuser,
      operator.rolcreatedb as role_create_database,
      operator.rolcreaterole as role_create_role,
      operator.rolinherit as role_inherit,
      operator.rolreplication as role_replication,
      operator.rolbypassrls as role_bypass_rls,
      operator.rolconnlimit as role_connection_limit,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        where membership.roleid = operator.oid
      ) as incoming_membership_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        inner join pg_catalog.pg_roles as member
          on member.oid = membership.member
        where membership.roleid = operator.oid
          and member.rolname = 'postgres'
          and not membership.admin_option
          and not membership.inherit_option
          and membership.set_option
      ) as explicit_set_membership_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        inner join pg_catalog.pg_roles as member
          on member.oid = membership.member
        where membership.roleid = operator.oid
          and member.rolname = 'postgres'
          and membership.admin_option
          and not membership.inherit_option
          and not membership.set_option
      ) as platform_admin_membership_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        inner join pg_catalog.pg_roles as member
          on member.oid = membership.member
        where membership.roleid = operator.oid
          and (
            member.rolname <> 'postgres'
            or membership.inherit_option
            or not (
              (
                not membership.admin_option
                and membership.set_option
              )
              or (
                membership.admin_option
                and not membership.set_option
              )
            )
          )
      ) as unexpected_incoming_membership_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_auth_members as membership
        where membership.member = operator.oid
      ) as outgoing_membership_count,
      pg_catalog.has_schema_privilege(operator.oid, 'private', 'USAGE')
        as private_schema_usage,
      pg_catalog.has_schema_privilege(operator.oid, 'private', 'CREATE')
        as private_schema_create,
      pg_catalog.has_schema_privilege(operator.oid, 'app', 'USAGE')
        as app_schema_usage,
      pg_catalog.has_schema_privilege(operator.oid, 'app', 'CREATE')
        as app_schema_create,
      exists (
        select 1
        from pg_catalog.pg_namespace as namespace
        where pg_catalog.has_schema_privilege(
          operator.oid,
          namespace.oid,
          'CREATE'
        )
      ) as any_schema_create,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_class as relation
        inner join pg_catalog.pg_namespace as namespace
          on namespace.oid = relation.relnamespace
        cross join lateral pg_catalog.aclexplode(
          coalesce(
            relation.relacl,
            pg_catalog.acldefault('r', relation.relowner)
          )
        ) as privilege
        where namespace.nspname = 'app'
          and relation.relname = any(array[
            'sending_release_capability_evidence',
            'sending_release_authorizations',
            'sending_release_authorization_revocations',
            'sending_release_effect_admissions'
          ]::text[])
          and privilege.grantee = operator.oid
      ) as direct_ledger_privilege_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_class as relation
        inner join pg_catalog.pg_namespace as namespace
          on namespace.oid = relation.relnamespace
        where namespace.nspname = 'app'
          and relation.relname = any(array[
            'sending_release_capability_evidence',
            'sending_release_authorizations',
            'sending_release_authorization_revocations',
            'sending_release_effect_admissions'
          ]::text[])
          and relation.relowner = operator.oid
      ) as operator_owned_ledger_count,
      coalesce((
        select pg_catalog.array_agg(
          namespace.nspname || '.' || function.proname || '(' ||
            pg_catalog.oidvectortypes(function.proargtypes) || ')=' ||
            case
              when privilege.grantee = 0 then 'PUBLIC'
              else grantee.rolname
            end || ':' || privilege.is_grantable::text
          order by namespace.nspname, function.proname,
            pg_catalog.oidvectortypes(function.proargtypes),
            privilege.grantee, privilege.is_grantable
        )
        from pg_catalog.pg_proc as function
        inner join pg_catalog.pg_namespace as namespace
          on namespace.oid = function.pronamespace
        cross join lateral pg_catalog.aclexplode(
          coalesce(
            function.proacl,
            pg_catalog.acldefault('f', function.proowner)
          )
        ) as privilege
        left join pg_catalog.pg_roles as grantee
          on grantee.oid = privilege.grantee
        where function.oid = any(array[
          'private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
          'private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
          'private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid
        ])
          and privilege.privilege_type = 'EXECUTE'
      ), array[]::text[]) as write_function_acl_grants,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_proc as function
        where function.oid = any(array[
          'private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
          'private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
          'private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid
        ])
          and pg_catalog.has_function_privilege(
            operator.oid,
            function.oid,
            'EXECUTE'
          )
      ) as write_function_operator_execute_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_roles as forbidden_role
        cross join pg_catalog.pg_proc as function
        where forbidden_role.rolname = any(array[
          'anon',
          'authenticated',
          'authenticator',
          'provena_backup',
          'provena_migrator',
          'provena_web',
          'provena_worker',
          'service_role',
          'supabase_auth_admin'
        ]::text[])
          and function.oid = any(array[
            'private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
            'private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
            'private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)'::pg_catalog.regprocedure::pg_catalog.oid
          ])
          and pg_catalog.has_function_privilege(
            forbidden_role.oid,
            function.oid,
            'EXECUTE'
          )
      ) as write_function_forbidden_execute_count,
      coalesce((
        select pg_catalog.array_agg(
          namespace.nspname || '.' || function.proname || '(' ||
            pg_catalog.oidvectortypes(function.proargtypes) || ')=' ||
            case
              when privilege.grantee = 0 then 'PUBLIC'
              else grantee.rolname
            end || ':' || privilege.is_grantable::text
          order by privilege.grantee, privilege.is_grantable
        )
        from pg_catalog.pg_proc as function
        inner join pg_catalog.pg_namespace as namespace
          on namespace.oid = function.pronamespace
        cross join lateral pg_catalog.aclexplode(
          coalesce(
            function.proacl,
            pg_catalog.acldefault('f', function.proowner)
          )
        ) as privilege
        left join pg_catalog.pg_roles as grantee
          on grantee.oid = privilege.grantee
        where function.oid =
          'private.current_sending_release_authority(uuid,text)'::pg_catalog.regprocedure::pg_catalog.oid
          and privilege.privilege_type = 'EXECUTE'
      ), array[]::text[]) as authority_read_acl_grants,
      pg_catalog.has_function_privilege(
        operator.oid,
        'private.current_sending_release_authority(uuid,text)'::pg_catalog.regprocedure::pg_catalog.oid,
        'EXECUTE'
      ) as authority_read_operator_execute,
      pg_catalog.has_function_privilege(
        worker.oid,
        'private.current_sending_release_authority(uuid,text)'::pg_catalog.regprocedure::pg_catalog.oid,
        'EXECUTE'
      ) as authority_read_worker_execute,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_roles as forbidden_role
        where forbidden_role.rolname = any(array[
          'anon',
          'authenticated',
          'authenticator',
          'provena_backup',
          'provena_migrator',
          'provena_release_operator',
          'provena_web',
          'service_role',
          'supabase_auth_admin'
        ]::text[])
          and pg_catalog.has_function_privilege(
            forbidden_role.oid,
            'private.current_sending_release_authority(uuid,text)'::pg_catalog.regprocedure::pg_catalog.oid,
            'EXECUTE'
          )
      ) as authority_read_forbidden_execute_count,
      coalesce((
        select pg_catalog.array_agg(
          namespace.nspname || '.' || function.proname || '(' ||
            pg_catalog.oidvectortypes(function.proargtypes) || ')=' ||
            case when privilege.grantee = 0 then 'PUBLIC' else grantee.rolname end ||
            ':' || privilege.is_grantable::text
          order by privilege.grantee, privilege.is_grantable
        )
        from pg_catalog.pg_proc as function
        inner join pg_catalog.pg_namespace as namespace
          on namespace.oid = function.pronamespace
        cross join lateral pg_catalog.aclexplode(
          coalesce(function.proacl, pg_catalog.acldefault('f', function.proowner))
        ) as privilege
        left join pg_catalog.pg_roles as grantee on grantee.oid = privilege.grantee
        where function.oid =
          'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::pg_catalog.regprocedure::pg_catalog.oid
          and privilege.privilege_type = 'EXECUTE'
      ), array[]::text[]) as effect_admission_acl_grants,
      pg_catalog.has_function_privilege(
        operator.oid,
        'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
        'EXECUTE'
      ) as effect_admission_operator_execute,
      pg_catalog.has_function_privilege(
        worker.oid,
        'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
        'EXECUTE'
      ) as effect_admission_worker_execute,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_roles as forbidden_role
        where forbidden_role.rolname = any(array[
          'anon', 'authenticated', 'authenticator', 'provena_backup',
          'provena_migrator', 'provena_release_operator', 'provena_web',
          'service_role', 'supabase_auth_admin'
        ]::text[])
          and pg_catalog.has_function_privilege(
            forbidden_role.oid,
            'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'::pg_catalog.regprocedure::pg_catalog.oid,
            'EXECUTE'
          )
      ) as effect_admission_forbidden_execute_count,
      (
        select pg_catalog.count(*)::integer
        from pg_catalog.pg_proc as function
        where function.proowner = operator.oid
      ) as operator_owned_function_count
    from pg_catalog.pg_roles as operator
    cross join pg_catalog.pg_roles as worker
    where operator.rolname = 'provena_release_operator'
      and worker.rolname = 'provena_worker'`,
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    row === undefined ||
    row.role_can_login ||
    row.role_superuser ||
    row.role_create_database ||
    row.role_create_role ||
    row.role_inherit ||
    row.role_replication ||
    row.role_bypass_rls ||
    row.role_connection_limit !== -1 ||
    row.explicit_set_membership_count !== 1 ||
    (row.platform_admin_membership_count !== 0 &&
      row.platform_admin_membership_count !== 1) ||
    row.incoming_membership_count !==
      row.explicit_set_membership_count + row.platform_admin_membership_count ||
    row.unexpected_incoming_membership_count !== 0 ||
    row.outgoing_membership_count !== 0 ||
    !row.private_schema_usage ||
    row.private_schema_create ||
    row.app_schema_usage ||
    row.app_schema_create ||
    row.any_schema_create ||
    row.direct_ledger_privilege_count !== 0 ||
    row.operator_owned_ledger_count !== 0 ||
    row.operator_owned_function_count !== 0 ||
    row.write_function_forbidden_execute_count !== 0 ||
    row.write_function_operator_execute_count !==
      sendingReleaseOperatorFunctions.length ||
    row.write_function_acl_grants.length !==
      sendingReleaseOperatorFunctions.length ||
    row.write_function_acl_grants.some(
      (signature, index) =>
        signature !==
        `${sendingReleaseOperatorFunctions[index]}=provena_release_operator:false`,
    ) ||
    row.authority_read_acl_grants.length !== 1 ||
    row.authority_read_acl_grants[0] !==
      `${sendingReleaseAuthorityReadFunction}=provena_worker:false` ||
    row.authority_read_forbidden_execute_count !== 0 ||
    row.authority_read_operator_execute ||
    !row.authority_read_worker_execute ||
    row.effect_admission_acl_grants.length !== 1 ||
    row.effect_admission_acl_grants[0] !==
      `${sendingReleaseEffectAdmissionFunction}=provena_worker:false` ||
    row.effect_admission_forbidden_execute_count !== 0 ||
    row.effect_admission_operator_execute ||
    !row.effect_admission_worker_execute
  ) {
    fail();
  }
}

function hasSqlState(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

export async function connectHostedRuntime<T extends HostedRuntimeConnection>(
  initial: T,
  retry: () => T,
): Promise<T> {
  try {
    await initial.connect();
    return initial;
  } catch (error) {
    await initial.end().catch(() => undefined);
    if (!hasSqlState(error, "28P01")) throw error;
  }

  const refreshed = retry();
  try {
    await refreshed.connect();
    return refreshed;
  } catch (error) {
    await refreshed.end().catch(() => undefined);
    throw error;
  }
}

async function verifyRuntime(profile: RuntimeProfile): Promise<void> {
  const createRuntimeClient = () =>
    new Client({
      application_name: `provena_hosted_health_${profile.runtime}`,
      ...verifiedPostgresConnection(profile.connectionString),
      connectionTimeoutMillis: 10_000,
      query_timeout: profile.statementTimeout,
    });
  const client = await connectHostedRuntime(
    createRuntimeClient(),
    createRuntimeClient,
  );
  try {
    const result = await client.query<RuntimeHealthRow>(
      `select
        current_user::text as login,
        state.current_revision,
        state.minimum_runtime_revision,
        (extract(epoch from current_setting('statement_timeout')::interval) * 1000)::integer
          as statement_timeout_ms,
        (extract(epoch from current_setting('lock_timeout')::interval) * 1000)::integer
          as lock_timeout_ms,
        (extract(epoch from current_setting('idle_in_transaction_session_timeout')::interval) * 1000)::integer
          as idle_transaction_timeout_ms
       from private.current_schema_state() as state`,
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row?.login !== profile.login ||
      row.current_revision !== MAX_SCHEMA_REVISION ||
      row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION ||
      row.statement_timeout_ms !== profile.statementTimeout ||
      row.lock_timeout_ms !== profile.lockTimeout ||
      row.idle_transaction_timeout_ms !== profile.idleTransactionTimeout
    ) {
      fail();
    }

    try {
      await client.query("select revision from app.schema_revisions limit 1");
      fail();
    } catch (error) {
      if (!hasSqlState(error, "42501")) throw error;
    }
  } finally {
    await client.end();
  }

  const database = createDatabase(profile.connectionString, {
    runtime: profile.runtime,
  });
  try {
    const compatibility = await database.checkSchemaCompatibility();
    if (
      compatibility.status !== "compatible" ||
      compatibility.currentRevision !== MAX_SCHEMA_REVISION ||
      compatibility.minimumRuntimeRevision !== MINIMUM_RUNTIME_SCHEMA_REVISION
    ) {
      fail();
    }
  } finally {
    await database.close();
  }
}

export async function provisionAndVerifyHostedDatabase(
  config: HostedDatabaseProvisioningConfig,
  inventory: readonly MigrationFile[],
): Promise<void> {
  const owner = new Client({
    application_name: "provena_hosted_database_provisioning",
    ...verifiedPostgresConnection(config.directUrl),
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  });
  try {
    await owner.connect();
    await verifyHostedMigrationState(owner, inventory);
    await verifySendingReleaseOperatorBoundary(owner);
    await provisionRuntimeLogins(owner, config);
    for (const profile of runtimeProfiles(config)) {
      await verifyRole(owner, profile);
    }
  } finally {
    await owner.end();
  }

  for (const profile of runtimeProfiles(config)) {
    await verifyRuntime(profile);
  }
}

async function readCommittedDatabaseInputs(): Promise<
  readonly MigrationFile[]
> {
  const status = spawnSync(
    "git",
    [
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
      "--ignored=matching",
      "--",
      "supabase/config.toml",
      "supabase/migrations",
      "supabase/tests",
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      maxBuffer: 1_048_576,
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    },
  );
  if (
    status.error !== undefined ||
    status.signal !== null ||
    status.status !== 0 ||
    status.stdout !== ""
  ) {
    fail();
  }
  return readCheckedMigrationInventory();
}

function successful(result: SupabaseCommandResult): boolean {
  return result.status === 0;
}

function captured(result: SupabaseCommandResult): string {
  if (!successful(result) || result.stdout === undefined) fail();
  return result.stdout;
}

function normalizedArguments(arguments_: readonly string[]): readonly string[] {
  return arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
}

async function waitForSslEnforcement(
  arguments_: readonly string[],
  dependencies: HostedDatabaseProvisioningDependencies,
): Promise<void> {
  const deadline = dependencies.nowMilliseconds() + sslPollDeadlineMilliseconds;
  while (true) {
    const remaining = deadline - dependencies.nowMilliseconds();
    if (remaining <= 0) fail();
    const result = dependencies.runSupabase(
      arguments_,
      true,
      Math.max(
        1,
        Math.min(sslPollRequestTimeoutMilliseconds, Math.floor(remaining)),
      ),
    );
    if (
      successful(result) &&
      result.stdout !== undefined &&
      sslEnforcementIsEnabled(result.stdout)
    ) {
      return;
    }
    const remainingAfterRequest = deadline - dependencies.nowMilliseconds();
    if (remainingAfterRequest <= 0) fail();
    await dependencies.waitForSsl(
      Math.min(sslPollIntervalMilliseconds, remainingAfterRequest),
    );
  }
}

export async function runHostedDatabaseProvisioningCli(
  arguments_: readonly string[],
  dependencies: HostedDatabaseProvisioningDependencies,
): Promise<number> {
  const normalized = normalizedArguments(arguments_);
  const environmentName = normalized[0];
  const mode = normalized[1];
  const emptyStagingUpgrade =
    mode === "--verify-empty-staging-upgrade" ||
    mode === "--apply-empty-staging-upgrade";
  const stagingContractBridge =
    mode === "--verify-staging-contract-bridge" ||
    mode === "--apply-staging-contract-bridge";
  const scopedSendingContractBridge =
    mode === "--verify-scoped-sending-contract-bridge" ||
    mode === "--apply-scoped-sending-contract-bridge";
  const slackContractBridge =
    mode === "--verify-slack-contract-bridge" ||
    mode === "--apply-slack-contract-bridge";
  const sourcingContractBridge =
    mode === "--verify-sourcing-contract-bridge" ||
    mode === "--apply-sourcing-contract-bridge";
  const reviewContractBridge =
    mode === "--verify-review-contract-bridge" ||
    mode === "--apply-review-contract-bridge";
  const outreachContractBridge =
    mode === "--verify-outreach-contract-bridge" ||
    mode === "--apply-outreach-contract-bridge";
  const linkedInStagingBridge =
    mode === "--verify-linkedin-staging-bridge" ||
    mode === "--apply-linkedin-staging-bridge";
  const linkedInProductionBridge =
    mode === "--verify-linkedin-production-bridge" ||
    mode === "--apply-linkedin-production-bridge";
  const runtimeContractBridge =
    mode === "--verify-runtime-contract-bridge" ||
    mode === "--apply-runtime-contract-bridge";
  const stagingException =
    emptyStagingUpgrade ||
    stagingContractBridge ||
    scopedSendingContractBridge ||
    slackContractBridge ||
    outreachContractBridge ||
    linkedInStagingBridge ||
    runtimeContractBridge;
  if (
    (normalized.length !== 1 &&
      !(
        normalized.length === 2 &&
        stagingException &&
        environmentName === "staging"
      ) &&
      !(
        normalized.length === 2 &&
        (sourcingContractBridge ||
          reviewContractBridge ||
          outreachContractBridge ||
          linkedInProductionBridge ||
          runtimeContractBridge) &&
        environmentName === "production"
      )) ||
    (environmentName !== "staging" && environmentName !== "production")
  ) {
    dependencies.stderr(
      "Usage: pnpm db:hosted:provision -- <staging|production> [--verify-empty-staging-upgrade|--apply-empty-staging-upgrade|--verify-staging-contract-bridge|--apply-staging-contract-bridge|--verify-scoped-sending-contract-bridge|--apply-scoped-sending-contract-bridge|--verify-slack-contract-bridge|--apply-slack-contract-bridge|--verify-sourcing-contract-bridge|--apply-sourcing-contract-bridge|--verify-review-contract-bridge|--apply-review-contract-bridge|--verify-outreach-contract-bridge|--apply-outreach-contract-bridge|--verify-linkedin-staging-bridge|--apply-linkedin-staging-bridge|--verify-linkedin-production-bridge|--apply-linkedin-production-bridge|--verify-runtime-contract-bridge|--apply-runtime-contract-bridge]",
    );
    return 2;
  }

  try {
    const config = dependencies.loadConfig(environmentName);
    if (config.environment !== environmentName) fail();
    const inventory = await dependencies.readInventory();
    verifyHostedProject(
      captured(
        dependencies.runSupabase(
          ["projects", "list", "--output", "json"],
          true,
        ),
      ),
      config,
    );
    await dependencies.verifyReleaseCompatibility(
      config,
      inventory,
      emptyStagingUpgrade,
      stagingContractBridge,
      scopedSendingContractBridge,
      slackContractBridge,
      sourcingContractBridge,
      reviewContractBridge,
      outreachContractBridge,
      linkedInStagingBridge,
      linkedInProductionBridge,
      ...(runtimeContractBridge ? [true] : []),
    );
    if (mode === "--verify-runtime-contract-bridge") {
      dependencies.stdout(
        "Runtime contract bridge preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-linkedin-production-bridge") {
      dependencies.stdout(
        "LinkedIn production bridge preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-linkedin-staging-bridge") {
      dependencies.stdout(
        "LinkedIn staging bridge preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-outreach-contract-bridge") {
      dependencies.stdout(
        "Outreach contract preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-review-contract-bridge") {
      dependencies.stdout(
        "Production candidate review contract preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-sourcing-contract-bridge") {
      dependencies.stdout(
        "Production Sourcing contract preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-empty-staging-upgrade") {
      dependencies.stdout(
        "Empty staging upgrade preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-scoped-sending-contract-bridge") {
      dependencies.stdout(
        "Scoped Sending staging bridge preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-staging-contract-bridge") {
      dependencies.stdout(
        "Staging contract bridge preflight passed; no database changes made.",
      );
      return 0;
    }
    if (mode === "--verify-slack-contract-bridge") {
      dependencies.stdout(
        "Slack staging bridge preflight passed; no database changes made.",
      );
      return 0;
    }

    const sslStatusArguments = [
      "ssl-enforcement",
      "get",
      "--project-ref",
      config.projectRef,
      "--output",
      "json",
      "--experimental",
    ] as const;
    const currentSslStatus = captured(
      dependencies.runSupabase(sslStatusArguments, true),
    );
    const currentSsl = sslEnforcementStatus(currentSslStatus);
    if (!currentSsl.database) {
      if (
        !successful(
          dependencies.runSupabase(
            [
              "ssl-enforcement",
              "update",
              "--project-ref",
              config.projectRef,
              "--enable-db-ssl-enforcement",
              "--experimental",
              "--yes",
            ],
            false,
          ),
        )
      ) {
        fail();
      }
    }
    if (!currentSsl.database || !currentSsl.appliedSuccessfully) {
      await waitForSslEnforcement(sslStatusArguments, dependencies);
    } else verifySslEnforcement(currentSslStatus);

    const migrationArguments = [
      "db",
      "push",
      "--db-url",
      config.directUrl,
      "--skip-vault",
      "--yes",
    ] as const;
    if (
      !successful(
        dependencies.runSupabase([...migrationArguments, "--dry-run"], false),
      )
    ) {
      fail();
    }
    if (!successful(dependencies.runSupabase(migrationArguments, false)))
      fail();

    await dependencies.provisionAndVerify(config, inventory);
    dependencies.stdout(
      `Hosted ${environmentName} database provisioning passed.`,
    );
    return 0;
  } catch {
    dependencies.stderr(
      `Hosted ${environmentName} database provisioning failed.`,
    );
    return 1;
  }
}

function runSupabase(
  arguments_: readonly string[],
  captureOutput: boolean,
  timeoutMilliseconds?: number,
): SupabaseCommandResult {
  const invoke = (commandArguments: readonly string[]) =>
    spawnSync(process.execPath, [supabaseCliEntrypoint, ...commandArguments], {
      cwd: repositoryRoot,
      encoding: "utf8",
      shell: false,
      stdio: captureOutput ? ["ignore", "pipe", "inherit"] : "inherit",
      ...(timeoutMilliseconds === undefined
        ? {}
        : { timeout: timeoutMilliseconds }),
    });
  const databaseUrlIndex = arguments_.indexOf("--db-url");
  const result =
    databaseUrlIndex < 0
      ? invoke(arguments_)
      : withSupabaseRootCertificateFile((rootCertificatePath) => {
          const databaseUrl = arguments_[databaseUrlIndex + 1];
          if (databaseUrl === undefined) fail();
          const commandArguments = [...arguments_];
          commandArguments[databaseUrlIndex + 1] =
            verifiedSupabaseCliDatabaseUrl(databaseUrl, rootCertificatePath);
          return invoke(commandArguments);
        });
  if (result.error !== undefined || result.signal !== null) {
    return { status: null };
  }
  return {
    status: result.status,
    ...(captureOutput && typeof result.stdout === "string"
      ? { stdout: result.stdout }
      : {}),
  };
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runHostedDatabaseProvisioningCli(process.argv.slice(2), {
    loadConfig: (environmentName) =>
      loadHostedDatabaseProvisioningConfig(environmentName),
    nowMilliseconds: () => performance.now(),
    provisionAndVerify: provisionAndVerifyHostedDatabase,
    readInventory: readCommittedDatabaseInputs,
    runSupabase,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
    verifyReleaseCompatibility: verifyHostedReleaseCompatibility,
    waitForSsl: (milliseconds) =>
      new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
      }),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
