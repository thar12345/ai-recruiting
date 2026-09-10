import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import {
  probeTcpPort,
  verifyLocalSupabaseTopology,
} from "../database/local-supabase-topology.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  OutreachLiveSnapshotError,
  outreachLivePrivateInputIsSafe,
  runOutreachLiveSnapshot,
  type OutreachLiveMode,
  type OutreachLivePlan,
  type OutreachLiveQuiescence,
  type OutreachLiveZeroAuthoritySnapshot,
} from "./outreach-live-snapshot-core.js";

export const outreachLivePrivateInputPath = path.join(
  localSupabaseIdentity.workdir,
  ".env.outreach-live.local",
);

async function readPrivateInput(): Promise<string> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const canonical = await realpath(outreachLivePrivateInputPath);
    handle = await open(
      outreachLivePrivateInputPath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const stats = await handle.stat();
    execFileSync(
      "git",
      ["check-ignore", "--quiet", "--no-index", "--", canonical],
      { cwd: localSupabaseIdentity.workdir, stdio: "ignore" },
    );
    if (
      !outreachLivePrivateInputIsSafe({
        canonicalPath: canonical,
        expectedPath: outreachLivePrivateInputPath,
        gitIgnored: true,
        isFile: stats.isFile(),
        isSymbolicLink: false,
        mode: stats.mode,
      })
    ) {
      throw new Error("unsafe input");
    }
    return await handle.readFile({ encoding: "utf8" });
  } catch {
    throw new OutreachLiveSnapshotError();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function inspectLocalState(
  allowlist: OutreachLivePlan["allowlist"],
): Promise<OutreachLiveQuiescence> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new OutreachLiveSnapshotError();
  let client: Client | undefined;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    const consumerPorts = await Promise.all([
      probeTcpPort("127.0.0.1", 3_001),
      probeTcpPort("127.0.0.1", 8_288),
    ]);
    client = new Client({
      application_name: "provena_outreach_live_snapshot",
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
    });
    await client.connect();
    const result = await client.query<{
      active_enrichment_work: number;
      active_enrollment_controls: number;
      active_outbox_events: number;
      active_provider_controls: number;
      active_provider_effects: number;
      active_provider_transitions: number;
      active_release_batches: number;
      exact_scope_ready: boolean;
    }>(
      `select
        (select count(*)::integer from app.enrichment_work_items
          where state in ('queued','processing','waiting')) as active_enrichment_work,
        (select count(*)::integer from app.enrollment_control_transitions
          where state in ('pending','running','ambiguous')) as active_enrollment_controls,
        (select count(*)::integer from app.outbox_events
          where status in ('pending','processing') and event_type in (
            'provena/role-sending.setup.requested.v1',
            'provena/enrollment.stop.requested.v1',
            'provena/enrollment.resume.requested.v1',
            'provena/role-sending.mailbox.requested.v1',
            'provena/publication.enrich.requested.v1',
            'provena/provider-campaign.launch.requested.v1',
            'provena/provider-command.execute.requested.v1'
          )) as active_outbox_events,
        (select count(*)::integer from app.provider_campaign_control_requests
          where state in ('queued','claimed')) as active_provider_controls,
        (select count(*)::integer from app.idempotency_records
          where status='processing' and scope in ('provider_effect:crust','provider_effect:instantly'))
          as active_provider_effects,
        (select count(*)::integer from app.provider_campaign_transitions
          where state in ('pending','running','ambiguous')) as active_provider_transitions,
        (select count(*)::integer from app.send_release_batches
          where state in ('prepared','running','ambiguous','partially_settled')) as active_release_batches,
        (
          exists(select 1 from app.roles role_row
            where role_row.id=$1::uuid and role_row.company_id=$2::uuid
              and role_row.status='active')
          and exists(select 1 from app.companies company
            where company.id=$2::uuid and company.status='active')
          and exists(select 1 from app.role_brains brain
            where brain.role_id=$1::uuid and brain.current_version_id is not null
              and brain.latest_approved_version_id=brain.current_version_id)
          and exists(select 1 from app.campaigns campaign
            where campaign.id=$3::uuid and campaign.role_id=$1::uuid
              and campaign.company_id=$2::uuid and campaign.current_version_id is not null
              and campaign.client_reviewed_version_id=campaign.current_version_id
              and campaign.status='draft')
          and exists(select 1 from app.sending_inboxes inbox
            join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
            where inbox.id=$4::uuid and domain_row.role_id=$1::uuid
              and inbox.warmup_status='ready' and inbox.health_status='healthy')
          and (select count(*) from app.candidacies candidacy
            where candidacy.id=any($5::uuid[]) and candidacy.person_id=any($6::uuid[])
              and candidacy.role_id=$1::uuid and candidacy.current_pipeline_state='cpl_approved'
              and not exists(select 1 from app.campaign_memberships membership
                where membership.candidacy_id=candidacy.id))=3
          and not exists(
            select 1 from unnest($5::uuid[],$6::uuid[]) as expected(candidacy_id,person_id)
            where not exists(select 1 from app.candidacies candidacy
              where candidacy.id=expected.candidacy_id
                and candidacy.person_id=expected.person_id and candidacy.role_id=$1::uuid)
              or private.find_person_suppression($2::uuid,expected.person_id) is not null
              or not exists(select 1 from app.person_identifiers identifier
                where identifier.person_id=expected.person_id
                  and identifier.kind='linkedin_url' and identifier.is_primary
                  and private.normalize_linkedin_url(identifier.raw_value) is not null)
          )
        ) as exact_scope_ready`,
      [
        allowlist.roleId,
        allowlist.companyId,
        allowlist.campaignId,
        allowlist.sendingInboxId,
        allowlist.candidacyIds,
        allowlist.personIds,
      ],
    );
    const row = result.rows[0];
    if (row === undefined) throw new OutreachLiveSnapshotError();
    return Object.freeze({
      activeEnrichmentWork: row.active_enrichment_work,
      activeEnrollmentControls: row.active_enrollment_controls,
      activeOutboxEvents: row.active_outbox_events,
      activeProviderControls: row.active_provider_controls,
      activeProviderEffects: row.active_provider_effects,
      activeProviderTransitions: row.active_provider_transitions,
      activeReleaseBatches: row.active_release_batches,
      consumersStopped: consumerPorts.every((result) => result === "refused"),
      exactScopeReady: row.exact_scope_ready,
      localTopologyReady: "state" in topology && topology.state === "ready",
    });
  } catch {
    throw new OutreachLiveSnapshotError();
  } finally {
    await client?.end().catch(() => undefined);
    prepared.session.dispose();
  }
}

export async function runOutreachLiveSnapshotCli(
  mode: OutreachLiveMode,
): Promise<OutreachLiveZeroAuthoritySnapshot> {
  const report = await runOutreachLiveSnapshot(mode, await readPrivateInput(), {
    databaseIdentity: localSupabaseIdentity.projectId,
    inspectLocalState,
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.status === "blocked") throw new OutreachLiveSnapshotError();
  return report;
}
