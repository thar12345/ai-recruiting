import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { verifyScopedSendingIntegration } from "./verify-scoped-sending-integration.js";

/** The fixed synthetic cohort gets its own database so committed worker effects
 * never require deleting append-only history from the shared runtime fixture. */
export async function verifyScopedSendingLocally(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if ("failure" in prepared) throw new Error("scoped_local_prepare_failed");
  const databaseName = `sending_scoped_${randomUUID().replaceAll("-", "")}`;
  const databaseMarker = `scoped-integration:${randomUUID()}`;
  const sourceUrl = resolveLocalDatabaseConnectionUrl();
  const targetUrl = new URL(sourceUrl);
  // The local platform administrator may assume the protected fixture roles
  // without changing the cluster's canonical postgres/runtime membership edges.
  // The harness explicitly assumes provena_worker before repository execution.
  targetUrl.username = "supabase_admin";
  targetUrl.pathname = `/${databaseName}`;
  const client = (connectionString: string) =>
    new Client({
      connectionString,
      application_name: "provena_scoped_sending_integration",
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
    });
  const source = client(sourceUrl);
  const owner = client(targetUrl.href);
  const worker = client(targetUrl.href);
  let created = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    assert.ok("state" in topology && topology.state === "ready");
    await source.connect();
    const empty = await source.query<{ count: string }>(
      "select ((select count(*) from app.companies) + (select count(*) from app.provider_connections) + (select count(*) from app.members))::text as count",
    );
    assert.equal(empty.rows[0]?.count, "0", "requires an empty local baseline");
    stage = "fixture";
    const container = `supabase_db_${prepared.session.runtime.identity.projectId}`;
    const dump = execFileSync(
      "docker",
      [
        "exec",
        container,
        "pg_dump",
        "-U",
        "supabase_admin",
        "-d",
        "postgres",
        "-Fc",
      ],
      {
        maxBuffer: 64 * 1024 * 1024,
        timeout: 30_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await source.query(`create database "${databaseName}" template template0`);
    created = true;
    await source.query(
      `comment on database "${databaseName}" is '${databaseMarker}'`,
    );
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        container,
        "pg_restore",
        "-U",
        "supabase_admin",
        "-d",
        databaseName,
        "--exit-on-error",
      ],
      {
        input: dump,
        maxBuffer: 1024 * 1024,
        timeout: 30_000,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    await owner.connect();
    await worker.connect();
    stage = "exercise";
    await verifyScopedSendingIntegration({
      owner,
      worker,
      databaseName,
      databaseMarker,
    });
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    throw new Error("scoped_sending_integration_failed");
  } finally {
    await Promise.allSettled([owner.end(), worker.end()]);
    try {
      if (created) {
        const marker = await source.query<{ marker: string }>(
          "select pg_catalog.shobj_description(oid, 'pg_database') as marker from pg_catalog.pg_database where datname=$1",
          [databaseName],
        );
        assert.equal(marker.rows[0]?.marker, databaseMarker);
        await source.query(`drop database "${databaseName}"`);
      }
    } catch (caught) {
      reportWorkflowRuntimeChildFailure("cleanup", caught);
      throw new Error("scoped_sending_integration_cleanup_failed");
    } finally {
      await source.end();
      if (!prepared.session.dispose()) {
        reportWorkflowRuntimeChildFailure("cleanup");
        throw new Error("scoped_local_session_cleanup_failed");
      }
    }
  }
}
