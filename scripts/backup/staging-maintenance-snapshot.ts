import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import {
  verifiedPostgresConnection,
  withSupabaseRootCertificateFile,
} from "@provena/database/transport-security";
import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";
import { postgresDumpImage } from "./create-production-backup.js";
import {
  installStagingBackupAge,
  runStagingBackupCommand,
} from "./staging-maintenance-age.js";
import {
  readStagingDatabaseInventory,
  stagingFileRecord,
  type StagingMaintenanceManifest,
  type StagingStorageObject,
} from "./staging-maintenance-inventory.js";
import {
  maintenanceEnvironmentMatches,
  stagingMaintenanceSourceProfile,
  stagingMaintenanceSources,
  type StagingMaintenanceSourceProfile,
} from "./staging-maintenance-source-profile.js";

export type StagingSnapshotRequest = Readonly<{
  sourceProfile?: StagingMaintenanceSourceProfile;
  projectRef: string;
  recipient: string;
  backupId: string;
  maintenanceEvidence: string;
  workersDrained: boolean;
}>;
type SourceEnvironment = ReturnType<typeof loadStagingBackupEnvironment>;
const failure = () => new Error("staging_maintenance_snapshot_failed");
const maxObjectBytes = 64 * 1024 * 1024;

export function validateStagingSnapshotRequest(
  request: StagingSnapshotRequest,
  env: SourceEnvironment,
): void {
  const profile = stagingMaintenanceSourceProfile(
    request.sourceProfile ?? "sending",
  );
  if (
    !maintenanceEnvironmentMatches(
      env.APP_ENV,
      env.GITHUB_REF,
      profile,
      request.projectRef,
      env.APP_VERSION,
    ) ||
    !/^[a-f0-9]{40}$/.test(env.APP_VERSION ?? "") ||
    !/^[a-z0-9]{20}$/.test(request.projectRef) ||
    request.projectRef !== env.SUPABASE_PROJECT_REF ||
    !/^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(request.recipient) ||
    !/^\d{4}-\d{2}-\d{2}-[1-9]\d*-[1-9]\d*$/.test(request.backupId) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(request.maintenanceEvidence) ||
    request.workersDrained !== true ||
    env.INNGEST_ENVIRONMENT !== env.APP_ENV ||
    [
      env.SENDING_RELEASE_ENABLED,
      env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      env.SND06_INACTIVE_CAMPAIGN_ENABLED,
      env.TRIAGE_REPLY_SEND_ENABLED,
    ].some((value) => value === "1") ||
    (profile !== "sending" && env.SLACK_CLIENT_APPROVAL_ENABLED === "1")
  )
    throw failure();
  for (const value of [
    env.DIRECT_URL,
    env.SUPABASE_ACCESS_TOKEN,
    env.SUPABASE_ORG_ID,
    env.SUPABASE_REGION,
    env.INNGEST_API_KEY,
    env.VERCEL_TOKEN,
    env.VERCEL_ORG_ID,
    env.VERCEL_WEB_PROJECT_ID,
    env.VERCEL_WORKFLOWS_PROJECT_ID,
    env.VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID,
    env.VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID,
    env.HEALTHCHECK_TOKEN,
  ])
    if (typeof value !== "string" || value.length === 0) throw failure();
  const url = new URL(env.DIRECT_URL!);
  const user = decodeURIComponent(url.username);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    (url.port !== "" && url.port !== "5432") ||
    decodeURIComponent(url.pathname) !== "/postgres" ||
    !url.password ||
    !(
      (url.hostname === `db.${request.projectRef}.supabase.co` &&
        user === "postgres") ||
      (url.hostname.endsWith(".pooler.supabase.com") &&
        user === `postgres.${request.projectRef}`)
    )
  )
    throw failure();
}

async function jsonGet(
  url: string,
  token: string,
  additional: Record<string, string> = {},
  fetchApi: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchApi(url, {
    headers: { Authorization: `Bearer ${token}`, ...additional },
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  });
  if (!response.ok) throw failure();
  return response.json();
}
const record = (value: unknown): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw failure();
  return value as Record<string, unknown>;
};

export function maintenanceAuthUrlsMatch(
  environment: string | undefined,
  auth: Record<string, unknown>,
): boolean {
  if (environment !== "staging" && environment !== "production") return false;
  const origin =
    environment === "production"
      ? "https://useprovena.ai"
      : "https://provena-web-staging.vercel.app";
  return (
    auth.site_url === origin &&
    auth.uri_allow_list === `${origin}/auth/callback`
  );
}

/** Every hosted operation here is an authenticated read. Archive/drain is operator-owned. */
export async function verifyStagingMaintenance(
  env: SourceEnvironment,
  fetchApi: typeof fetch = fetch,
): Promise<unknown> {
  const project = record(
    await jsonGet(
      `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}`,
      env.SUPABASE_ACCESS_TOKEN!,
      {},
      fetchApi,
    ),
  );
  if (
    project.id !== env.SUPABASE_PROJECT_REF ||
    project.organization_id !== env.SUPABASE_ORG_ID ||
    project.region !== env.SUPABASE_REGION ||
    project.status !== "ACTIVE_HEALTHY"
  )
    throw failure();
  const auth = record(
    await jsonGet(
      `https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/config/auth`,
      env.SUPABASE_ACCESS_TOKEN!,
      {},
      fetchApi,
    ),
  );
  const external = Object.entries(auth).filter(
    ([key]) => key.startsWith("external_") && key.endsWith("_enabled"),
  );
  if (
    !maintenanceAuthUrlsMatch(env.APP_ENV, auth) ||
    auth.hook_before_user_created_enabled !== true ||
    auth.hook_before_user_created_uri !==
      "pg-functions://postgres/private/before_user_created" ||
    external.length === 0 ||
    external.some(([, value]) => value !== false)
  )
    throw failure();
  const app = record(
    record(
      await jsonGet(
        "https://api.inngest.com/v2/apps/provena-workflows",
        env.INNGEST_API_KEY!,
        {},
        fetchApi,
      ),
    ).data,
  );
  if (app.id !== "provena-workflows" || app.isArchived !== true)
    throw failure();
  for (const [origin, deploymentId, projectId] of [
    [
      `provena-web-${env.APP_ENV}.vercel.app`,
      env.VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID,
      env.VERCEL_WEB_PROJECT_ID,
    ],
    [
      `provena-workflows-${env.APP_ENV}.vercel.app`,
      env.VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID,
      env.VERCEL_WORKFLOWS_PROJECT_ID,
    ],
  ] as const) {
    const deployment = record(
      await jsonGet(
        `https://api.vercel.com/v13/deployments/${origin}?teamId=${encodeURIComponent(env.VERCEL_ORG_ID!)}`,
        env.VERCEL_TOKEN!,
        {},
        fetchApi,
      ),
    );
    if (
      deployment.id !== deploymentId ||
      deployment.projectId !== projectId ||
      deployment.readyState !== "READY" ||
      deployment.target !== "production"
    )
      throw failure();
    const response = await fetchApi(`https://${origin}/api/ready`, {
      headers: { Authorization: `Bearer ${env.HEALTHCHECK_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    const body = record(await response.json());
    if (
      response.status !== 503 ||
      body.status !== "unavailable" ||
      body.reason !== "initializing" ||
      Object.keys(body).length !== 2
    )
      throw failure();
  }
  return auth;
}

export function stagingDumpArguments(
  root: string,
  envFile: string,
  certificate: string,
  snapshot: string,
  roles = false,
): string[] {
  if (!/^[0-9A-F]{8}-[0-9A-F]{8}-[1-9][0-9]*$/.test(snapshot)) throw failure();
  return [
    "run",
    "--rm",
    "--user",
    `${statSync(root).uid}:${statSync(root).gid}`,
    "--env-file",
    envFile,
    "--env",
    "PGSSLMODE=verify-full",
    "--env",
    "PGSSLROOTCERT=/root.crt",
    "--volume",
    `${certificate}:/root.crt:ro`,
    "--volume",
    `${root}:/backup`,
    postgresDumpImage,
    ...(roles
      ? [
          "pg_dumpall",
          "--roles-only",
          "--no-role-passwords",
          "--file=/backup/database/roles.sql",
        ]
      : [
          "pg_dump",
          "--format=custom",
          "--compress=gzip:9",
          `--snapshot=${snapshot}`,
          "--file=/backup/database/full.dump",
        ]),
  ];
}

export function storageObjectDownloadPath(
  bucket: string,
  name: string,
): string {
  if (
    !bucket ||
    !name ||
    [bucket, ...name.split("/")].some(
      (segment) =>
        segment === "." || segment === ".." || segment.includes("\0"),
    ) ||
    bucket.includes("/")
  )
    throw failure();
  return `${encodeURIComponent(bucket)}/${name.split("/").map(encodeURIComponent).join("/")}`;
}
async function downloadObject(
  url: string,
  key: string,
  destination: string,
): Promise<void> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, apikey: key },
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (!response.ok || response.body === null) throw failure();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxObjectBytes) throw failure();
    chunks.push(chunk);
  }
  await writeFile(destination, Buffer.concat(chunks), {
    flag: "wx",
    mode: 0o600,
  });
}

export async function captureStagingMaintenanceSnapshot(
  request: StagingSnapshotRequest,
  outputRoot: string,
  env = loadStagingBackupEnvironment(),
): Promise<void> {
  validateStagingSnapshotRequest(request, env);
  const source = stagingMaintenanceSources[request.sourceProfile ?? "sending"];
  const sourceHead = source.head;
  const sourceFloor = source.floor;
  if (!path.isAbsolute(outputRoot)) throw failure();
  await mkdir(outputRoot, { mode: 0o700 });
  const privateRoot = path.join(outputRoot, "private");
  const bundle = path.join(privateRoot, "bundle");
  await mkdir(privateRoot, { mode: 0o700 });
  for (const part of ["database", "platform", "storage/objects"])
    await mkdir(path.join(bundle, part), { recursive: true, mode: 0o700 });
  const client = new Client({
    ...verifiedPostgresConnection(env.DIRECT_URL!),
    application_name: "provena_staging_maintenance_snapshot",
    connectionTimeoutMillis: 10_000,
    query_timeout: 120_000,
  });
  let connected = false;
  try {
    const auth = await verifyStagingMaintenance(env);
    const age = await installStagingBackupAge(path.join(outputRoot, "tools"));
    // Check Bech32 recipient through the actual age implementation before source capture.
    await writeFile(
      path.join(privateRoot, "probe"),
      "staging-backup-recipient-check",
      { flag: "wx", mode: 0o600 },
    );
    runStagingBackupCommand(age.age, [
      "--encrypt",
      "--recipient",
      request.recipient,
      "--output",
      path.join(privateRoot, "probe.age"),
      path.join(privateRoot, "probe"),
    ]);
    await client.connect();
    connected = true;
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local statement_timeout = '120s'");
    const inventory = await readStagingDatabaseInventory(client);
    if (
      inventory.currentRevision !== sourceHead ||
      inventory.minimumRuntimeRevision !== sourceFloor
    )
      throw failure();
    const migrationNames = (
      await readdir(new URL("../../supabase/migrations/", import.meta.url))
    )
      .filter((name) => /^\d{14}_.+\.sql$/.test(name))
      .map((name) => name.slice(0, 14))
      .filter((version) => version <= sourceHead)
      .sort();
    if (
      JSON.stringify(inventory.migrationVersions) !==
      JSON.stringify(migrationNames)
    )
      throw failure();
    if (
      inventory.tables.some(
        (table) =>
          table.schema === "vault" &&
          table.table === "secrets" &&
          table.rows !== "0",
      )
    )
      throw new Error("staging_backup_vault_requires_managed_key_recovery");
    const snapshot = (
      await client.query<{ snapshot: string }>(
        "select pg_export_snapshot() as snapshot",
      )
    ).rows[0]?.snapshot;
    if (snapshot === undefined) throw failure();
    const objects = await client.query<{
      bucket_id: string;
      name: string;
      metadata: unknown;
    }>(
      'select bucket_id,name,metadata from storage.objects order by bucket_id collate "C",name collate "C"',
    );
    if (objects.rows.length > 10_000) throw failure();
    const databaseUrl = new URL(env.DIRECT_URL!);
    const pgEnvironment = {
      PGHOST: databaseUrl.hostname,
      PGPORT: databaseUrl.port || "5432",
      PGUSER: decodeURIComponent(databaseUrl.username),
      PGPASSWORD: decodeURIComponent(databaseUrl.password),
      PGDATABASE: "postgres",
      PGCONNECT_TIMEOUT: "10",
      PGOPTIONS: "-c default_transaction_read_only=on",
      PGAPPNAME: "provena_staging_readonly_dump",
    };
    if (Object.values(pgEnvironment).some((value) => /[\r\n\0]/.test(value)))
      throw failure();
    const envFile = path.join(privateRoot, "pg.env");
    writeFileSync(
      envFile,
      Object.entries(pgEnvironment)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n") + "\n",
      { mode: 0o600, flag: "wx" },
    );
    try {
      withSupabaseRootCertificateFile((certificate) => {
        runStagingBackupCommand(
          "docker",
          stagingDumpArguments(bundle, envFile, certificate, snapshot),
        );
        runStagingBackupCommand(
          "docker",
          stagingDumpArguments(bundle, envFile, certificate, snapshot, true),
        );
      });
    } finally {
      await rm(envFile, { force: true });
    }
    await writeFile(
      path.join(bundle, "database/inventory.json"),
      JSON.stringify(inventory),
      { mode: 0o600, flag: "wx" },
    );
    await writeFile(
      path.join(bundle, "platform/auth-config.json"),
      JSON.stringify(auth),
      { mode: 0o600, flag: "wx" },
    );
    const keys = await jsonGet(
      `https://api.supabase.com/v1/projects/${request.projectRef}/api-keys`,
      env.SUPABASE_ACCESS_TOKEN!,
    );
    if (!Array.isArray(keys)) throw failure();
    const serviceKey = keys
      .map(record)
      .find((key) => key.name === "service_role")?.api_key;
    if (typeof serviceKey !== "string" || !serviceKey) throw failure();
    const buckets = await jsonGet(
      `https://${request.projectRef}.supabase.co/storage/v1/bucket`,
      serviceKey,
      { apikey: serviceKey },
    );
    await writeFile(
      path.join(bundle, "platform/storage-buckets.json"),
      JSON.stringify(buckets),
      { mode: 0o600, flag: "wx" },
    );
    const storageObjects: StagingStorageObject[] = [];
    for (const [index, object] of objects.rows.entries()) {
      const archivePath = `storage/objects/${String(index).padStart(8, "0")}.bin`;
      const destination = path.join(bundle, archivePath);
      await downloadObject(
        `https://${request.projectRef}.supabase.co/storage/v1/object/authenticated/${storageObjectDownloadPath(object.bucket_id, object.name)}`,
        serviceKey,
        destination,
      );
      const file = await stagingFileRecord(destination, archivePath);
      const metadata = record(object.metadata);
      if (typeof metadata.size !== "number" || metadata.size !== file.bytes)
        throw failure();
      storageObjects.push({
        bucket: object.bucket_id,
        name: object.name,
        ...file,
      });
    }
    await client.query("commit");
    // A fresh snapshot detects writes during capture. Fail, don't describe an active source as quiesced.
    await client.query("begin isolation level repeatable read read only");
    const after = await readStagingDatabaseInventory(client);
    await client.query("commit");
    if (JSON.stringify(inventory) !== JSON.stringify(after)) throw failure();
    const afterAuth = await verifyStagingMaintenance(env);
    if (JSON.stringify(auth) !== JSON.stringify(afterAuth)) throw failure();
    const paths = [
      "database/full.dump",
      "database/roles.sql",
      "database/inventory.json",
      "platform/auth-config.json",
      "platform/storage-buckets.json",
      ...storageObjects.map((object) => object.path),
    ];
    const files = await Promise.all(
      paths.map((file) => stagingFileRecord(path.join(bundle, file), file)),
    );
    const manifest: StagingMaintenanceManifest = {
      formatVersion: 1,
      environment: env.APP_ENV === "production" ? "production" : "staging",
      projectRef: request.projectRef,
      gitSha: env.APP_VERSION!,
      backupId: request.backupId,
      createdAt: new Date().toISOString(),
      database: inventory,
      files,
      storageObjects,
    };
    await writeFile(
      path.join(bundle, "manifest.json"),
      JSON.stringify(manifest),
      { mode: 0o600, flag: "wx" },
    );
    const tarball = path.join(privateRoot, "snapshot.tar");
    runStagingBackupCommand("tar", ["-cf", tarball, "-C", bundle, "."]);
    const encrypted = path.join(outputRoot, "snapshot.tar.age");
    runStagingBackupCommand(age.age, [
      "--encrypt",
      "--recipient",
      request.recipient,
      "--output",
      encrypted,
      tarball,
    ]);
    const encryptedRecord = await stagingFileRecord(
      encrypted,
      "snapshot.tar.age",
    );
    await writeFile(
      path.join(outputRoot, "retention.json"),
      JSON.stringify({
        formatVersion: 1,
        environment: env.APP_ENV === "production" ? "production" : "staging",
        projectRef: request.projectRef,
        gitSha: env.APP_VERSION,
        backupId: request.backupId,
        recipient: request.recipient,
        maintenanceEvidence: request.maintenanceEvidence,
        encrypted: encryptedRecord,
        restoreVerified: false,
      }),
      { mode: 0o600, flag: "wx" },
    );
    if ((await stat(encrypted)).size === 0) throw failure();
  } finally {
    if (connected) await client.end();
    // No raw Auth, PII, credentials, or manifest can enter an artifact even on failure.
    await rm(privateRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  try {
    const [, , requestFile, outputRoot] = process.argv;
    if (!requestFile || !outputRoot || process.argv.length !== 4)
      throw failure();
    await captureStagingMaintenanceSnapshot(
      JSON.parse(await readFile(requestFile, "utf8")) as StagingSnapshotRequest,
      path.resolve(outputRoot),
    );
    process.stdout.write(
      "Encrypted staging snapshot captured; isolated restore verification remains required.\n",
    );
  } catch {
    process.stderr.write(
      "Staging maintenance snapshot failed; no restore proof recorded.\n",
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  void main();
