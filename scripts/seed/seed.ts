import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import {
  candidates,
  company,
  companyBrainLegacyVersion,
  companyBrainVersion,
  cplMember,
  fixtureId,
  pathTo,
  role,
  roleBrainItems,
  roleBrainSectionCoverage,
  roleBrainVersion,
  sendingDomain,
  companySuppressions,
  sendingInboxes,
  slackFixture,
  sourceTypeFor,
  transcript,
  transcriptLines,
  type FixtureCandidate,
  type FixturePipelineState,
} from "./fixture.js";

const failureMessage = "Development seed failed.";
const dayInMilliseconds = 86_400_000;

export type SeedSummary = Readonly<{
  candidates: number;
  readyPool: number;
  status: "already_seeded" | "seeded";
}>;

type QueryRunner = (
  statement: string,
  values?: readonly unknown[],
) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;

function fail(): never {
  throw new Error(failureMessage);
}

function daysAgo(reference: Date, days: number): Date {
  return new Date(reference.getTime() - days * dayInMilliseconds);
}

function hoursAgo(reference: Date, hours: number): Date {
  return new Date(reference.getTime() - hours * (dayInMilliseconds / 24));
}

/**
 * Space one candidate's history across the days before the run so the health
 * numbers, pending ages, and "approved this week" counts the screens compute
 * from the log land on believable values.
 */
function transitionTimestamps(
  reference: Date,
  path: readonly FixturePipelineState[],
): readonly Date[] {
  const oldestDaysAgo = Math.min(18, 4 + path.length * 2);
  return path.map((_state, index) =>
    hoursAgo(
      reference,
      (oldestDaysAgo - (index * oldestDaysAgo) / (path.length + 1)) * 24,
    ),
  );
}

async function seedMemberAndCompany(
  query: QueryRunner,
  now: Date,
): Promise<void> {
  const memberId = fixtureId(cplMember.label);
  const companyId = fixtureId(company.label);

  // The fixture CPL is an attribution record for seeded rows, not an operator
  // who can sign in: it is deliberately not on the active allowlist. Seeding an
  // active Member would silently widen a security boundary and would make the
  // signed-in operator no longer the final active Member, which the Settings
  // guards and their end-to-end coverage depend on.
  await query(
    `insert into app.members (
       id, email, display_name, status, revoked_at
     )
     values (
       $1::uuid, $2::extensions.citext, $3::text, 'revoked', $4::timestamptz
     )`,
    [memberId, cplMember.email, cplMember.displayName, daysAgo(now, 30)],
  );

  await query(
    `insert into app.companies (
       id, name, slug, primary_domain, status, time_zone, created_by_member_id
     )
     values (
       $1::uuid, $2::text, $3::extensions.citext, $4::extensions.citext,
       'active', $5::text, $6::uuid
     )`,
    [
      companyId,
      company.name,
      company.slug,
      company.primaryDomain,
      company.timeZone,
      memberId,
    ],
  );

  const companyBrainId = fixtureId("company-brain:warp");
  const legacyCompanyBrainVersionId = fixtureId("company-brain-version:warp:1");
  const companyBrainVersionId = fixtureId("company-brain-version:warp:2");
  const companyBrainJobId = fixtureId("company-brain-job:warp:initial");
  const companyBrainAiRunId = fixtureId("company-brain-ai-run:warp:initial");
  await query(
    `insert into app.company_brains (id, company_id, current_version_id)
     values ($1::uuid, $2::uuid, null)`,
    [companyBrainId, companyId],
  );
  await query(
    `insert into app.company_brain_versions (
       id, company_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id, created_at
     )
     values (
       $1::uuid, $2::uuid, $3::integer, 'ai', 1, $4::text, $5::jsonb,
       $6::uuid, $7::timestamptz
     )`,
    [
      legacyCompanyBrainVersionId,
      companyBrainId,
      companyBrainLegacyVersion.number,
      companyBrainLegacyVersion.checksum,
      JSON.stringify(
        Object.fromEntries(
          company.brain.map((item) => [item.section, true] as const),
        ),
      ),
      memberId,
      daysAgo(now, 26),
    ],
  );
  for (const [ordinal, item] of company.brain.entries()) {
    await query(
      `insert into app.company_brain_items (
         id, company_brain_version_id, section, display_text, ordinal
       )
       values ($1::uuid, $2::uuid, $3::text, $4::text, $5::integer)`,
      [
        fixtureId(`company-brain-item:${item.section}`),
        legacyCompanyBrainVersionId,
        item.section,
        item.text,
        ordinal,
      ],
    );
  }
  await query(
    `insert into app.job_runs (
       id, job_type, workload_lane, subject_type, subject_id, status,
       attempt_number, idempotency_key, input_json, output_summary_json,
       started_at, completed_at, heartbeat_at, correlation_id,
       execution_attempt_count, trigger_kind
     ) values (
       $1::uuid, 'generate-company-brain-v1', 'interactive',
       'company_brain', $2::uuid, 'succeeded', 1, $3::text, $4::jsonb,
       $5::jsonb, $6::timestamptz, $6::timestamptz, $6::timestamptz,
       $7::uuid, 1, 'initial'
     )`,
    [
      companyBrainJobId,
      companyBrainId,
      `company-brain.generate:seed:${companyId}`,
      JSON.stringify({ companyId, companyBrainId }),
      JSON.stringify({
        coverage: "full",
        itemCount: company.brain.length,
        versionId: companyBrainVersionId,
      }),
      daysAgo(now, 25),
      fixtureId("correlation:company-brain:warp:initial"),
    ],
  );
  await query(
    `insert into app.ai_runs (
       id, capability, prompt_version_id, provider, model, status,
       idempotency_key, input_manifest_json, output_json,
       output_schema_version, input_token_count, output_token_count,
       total_token_count, cost_minor, started_at, completed_at,
       job_run_id, execution_attempt_number, provider_response_id,
       tool_call_count, usage_measurement_status, cost_calculation_status
     ) values (
       $1::uuid, 'company_brain_generation',
       'a3000000-0000-4000-8000-000000000001'::uuid,
       'openai', 'gpt-5.6-luna', 'succeeded', $2::text, $3::jsonb,
       $4::jsonb, 1, 0, 0, 0, 0, $5::timestamptz, $5::timestamptz,
       $6::uuid, 1, 'synthetic-seed', 1, 'reported', 'unknown'
     )`,
    [
      companyBrainAiRunId,
      `company-brain.generate:seed:${companyId}:1`,
      JSON.stringify({
        companyId,
        companyName: company.name,
        companyDomain: company.primaryDomain,
        requestedSections: company.brain.map((item) => item.section),
      }),
      JSON.stringify({ fixture: "source-grounded-v2" }),
      daysAgo(now, 25),
      companyBrainJobId,
    ],
  );
  await query(
    `insert into app.ai_run_sources (
       ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
     ) values ($1::uuid, 0, 'company', $2::uuid, $3::text, $4::text)`,
    [
      companyBrainAiRunId,
      companyId,
      companyBrainVersion.checksum,
      company.name,
    ],
  );
  await query(
    `insert into app.company_brain_versions (
       id, company_brain_id, version_number, parent_version_id, source, schema_version,
       content_checksum, section_coverage_json, ai_run_id, created_at
     ) values (
       $1::uuid, $2::uuid, $3::integer, $4::uuid, 'ai', 2, $5::text, $6::jsonb,
       $7::uuid, $8::timestamptz
     )`,
    [
      companyBrainVersionId,
      companyBrainId,
      companyBrainVersion.number,
      legacyCompanyBrainVersionId,
      companyBrainVersion.checksum,
      JSON.stringify(
        Object.fromEntries(
          company.brain.map(
            (item) =>
              [
                item.section,
                {
                  coverage: "supported",
                  provenance: "ai_researched",
                  researched_at: daysAgo(now, 25).toISOString(),
                  human_edit_reason: null,
                },
              ] as const,
          ),
        ),
      ),
      companyBrainAiRunId,
      daysAgo(now, 25),
    ],
  );
  for (const [ordinal, item] of company.brain.entries()) {
    const itemId = fixtureId(`company-brain-item:v2:${item.section}`);
    await query(
      `insert into app.company_brain_items (
         id, company_brain_version_id, section, display_text, ordinal,
         stable_key, origin_kind, parent_item_id
       ) values (
         $1::uuid, $2::uuid, $3::text, $4::text, $5::integer,
         $6::text, 'web_researched', $7::uuid
       )`,
      [
        itemId,
        companyBrainVersionId,
        item.section,
        item.text,
        ordinal,
        `${item.section}:primary`,
        fixtureId(`company-brain-item:${item.section}`),
      ],
    );
    await query(
      `insert into app.company_brain_sources (
         id, company_brain_version_id, company_brain_item_id, url, title,
         publisher, retrieved_at, content_checksum
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text,
         $7::timestamptz, $8::text
       )`,
      [
        fixtureId(`company-brain-source:v2:${item.section}`),
        companyBrainVersionId,
        itemId,
        "https://warp.example.invalid/company",
        "Warp company overview",
        company.primaryDomain,
        daysAgo(now, 25),
        companyBrainVersion.sourceChecksum,
      ],
    );
  }
  await query(
    `update app.company_brains
     set current_version_id = $2::uuid
     where id = $1::uuid`,
    [companyBrainId, companyBrainVersionId],
  );
}

/**
 * The Slack side exists only so the role's publish gate can be green. It is a
 * synthetic Provena-workspace installation with no credential reference; the
 * real installation flow belongs to the Slack Connect slice.
 *
 * The connection is workspace-scoped rather than global. That is both more
 * accurate — the app is installed into one workspace — and it keeps the fixture
 * out of the single global slot, which the schema baseline test claims.
 */
async function seedSlackChannel(
  query: QueryRunner,
  now: Date,
): Promise<string> {
  const memberId = fixtureId(cplMember.label);
  const companyId = fixtureId(company.label);
  const connectionId = fixtureId("provider-connection:slack");
  const installationId = fixtureId("slack-installation:provena");
  const channelRowId = fixtureId("slack-channel:warp-recruiting");

  await query(
    `insert into app.provider_connections (
       id, provider, scope_type, scope_key, display_name, status, config_json,
       capabilities_json, connected_at, created_by_member_id
     )
     values (
       $1::uuid, 'slack', 'workspace', $2::text, $3::text, 'connected',
       '{}'::jsonb, '{}'::jsonb, $4::timestamptz, $5::uuid
     )`,
    [
      connectionId,
      slackFixture.teamId,
      "Provena Slack workspace",
      daysAgo(now, 40),
      memberId,
    ],
  );
  await query(
    `insert into app.slack_installations (
       id, provider_connection_id, installation_type, app_id, team_id,
       team_name, bot_user_id, granted_scopes_json, status, installed_at
     )
     values (
       $1::uuid, $2::uuid, 'provena_workspace', $3::text,
       $4::text, 'Provena', $5::text, '[]'::jsonb,
       'connected', $6::timestamptz
     )`,
    [
      installationId,
      connectionId,
      slackFixture.appId,
      slackFixture.teamId,
      slackFixture.botUserId,
      daysAgo(now, 40),
    ],
  );
  await query(
    `insert into app.slack_channels (
       id, company_id, slack_installation_id, channel_id, channel_name,
       is_slack_connect, remote_team_ids_json, status,
       bot_membership_verified_at
     )
     values (
       $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, true,
       '[]'::jsonb, 'connected', $6::timestamptz
     )`,
    [
      channelRowId,
      companyId,
      installationId,
      role.slackChannelId,
      role.slackChannelName,
      daysAgo(now, 30),
    ],
  );

  return channelRowId;
}

async function seedRole(
  query: QueryRunner,
  now: Date,
  slackChannelRowId: string,
): Promise<void> {
  const memberId = fixtureId(cplMember.label);
  const companyId = fixtureId(company.label);
  const roleId = fixtureId(role.label);
  const jobDescriptionId = fixtureId("job-description:warp-senior-sdr:1");

  await query(
    `insert into app.roles (
       id, company_id, title, status, hiring_manager_name, hiring_manager_email,
       scheduling_url, assigned_member_id, weekly_approval_target,
       client_review_enabled, time_zone, intake_occurred_at,
       created_by_member_id, activated_at
     )
     values (
       $1::uuid, $2::uuid, $3::text, 'active', $4::text,
       $5::extensions.citext, $6::text, $7::uuid, $8::smallint, true,
       $9::text, $10::timestamptz, $7::uuid, $11::timestamptz
     )`,
    [
      roleId,
      companyId,
      role.title,
      role.hiringManagerName,
      role.hiringManagerEmail,
      role.schedulingUrl,
      memberId,
      role.weeklyApprovalTarget,
      role.timeZone,
      daysAgo(now, transcript.capturedDaysAgo),
      daysAgo(now, 24),
    ],
  );

  await query(
    `insert into app.job_description_versions (
       id, role_id, version_number, source_kind, source_url, effective_text,
       content_checksum, fetch_status, fetched_at, created_by_member_id,
       created_at
     )
     values (
       $1::uuid, $2::uuid, 1, 'url', $3::text, $4::text, $5::text,
       'succeeded', $6::timestamptz, $7::uuid, $6::timestamptz
     )`,
    [
      jobDescriptionId,
      roleId,
      role.jobDescriptionUrl,
      role.jobDescription,
      fixtureId("job-description-checksum:warp-senior-sdr:1"),
      daysAgo(now, 25),
      memberId,
    ],
  );

  await query(
    `update app.roles
     set current_job_description_id = $2::uuid, slack_channel_id = $3::uuid
     where id = $1::uuid`,
    [roleId, jobDescriptionId, slackChannelRowId],
  );
}

async function seedRoleBrain(query: QueryRunner, now: Date): Promise<void> {
  const memberId = fixtureId(cplMember.label);
  const roleId = fixtureId(role.label);
  const transcriptId = fixtureId(transcript.label);
  const brainId = fixtureId("role-brain:warp-senior-sdr");
  const versionId = fixtureId("role-brain-version:warp-senior-sdr:2");
  const capturedAt = daysAgo(now, transcript.capturedDaysAgo);

  await query(
    `insert into app.intake_transcripts (
       id, role_id, version_number, source_kind, raw_text, captured_at,
       content_checksum, created_by_member_id, created_at
     )
     values (
       $1::uuid, $2::uuid, 1, 'granola_paste', $3::text, $4::timestamptz,
       $5::text, $6::uuid, $4::timestamptz
     )`,
    [
      transcriptId,
      roleId,
      transcriptLines.join("\n"),
      capturedAt,
      transcript.checksum,
      memberId,
    ],
  );

  const transcriptLineIds = new Map<number, string>();
  for (const [index, text] of transcriptLines.entries()) {
    const lineNumber = index + 1;
    const lineId = fixtureId(`transcript-line:${lineNumber}`);
    transcriptLineIds.set(lineNumber, lineId);
    await query(
      `insert into app.transcript_lines (
         id, transcript_id, line_number, text, content_checksum
       )
       values ($1::uuid, $2::uuid, $3::integer, $4::text, $5::text)`,
      [
        lineId,
        transcriptId,
        lineNumber,
        text,
        fixtureId(`transcript-line-checksum:${lineNumber}`),
      ],
    );
  }

  await query(
    `insert into app.role_brains (id, role_id, current_version_id)
     values ($1::uuid, $2::uuid, null)`,
    [brainId, roleId],
  );
  await query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, transcript_id,
       created_by_member_id, created_at
     )
     values (
       $1::uuid, $2::uuid, $3::integer, 'human_edit', 1, $4::text, $5::jsonb,
       $6::uuid, $7::uuid, $8::timestamptz
     )`,
    [
      versionId,
      brainId,
      roleBrainVersion.number,
      roleBrainVersion.checksum,
      JSON.stringify(roleBrainSectionCoverage),
      transcriptId,
      memberId,
      daysAgo(now, 23),
    ],
  );

  for (const [ordinal, item] of roleBrainItems.entries()) {
    const itemId = fixtureId(`role-brain-item:${item.stableKey}`);
    await query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text, ordinal,
         origin_kind
       )
       values (
         $1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::integer,
         'ai_extracted'
       )`,
      [itemId, versionId, item.stableKey, item.section, item.text, ordinal],
    );

    const lineId =
      item.evidenceLine === null
        ? undefined
        : transcriptLineIds.get(item.evidenceLine);
    if (lineId !== undefined && item.evidenceLine !== null) {
      await query(
        `insert into app.role_brain_item_evidence (
           role_brain_item_id, transcript_line_id, supporting_excerpt
         )
         values ($1::uuid, $2::uuid, $3::text)`,
        [itemId, lineId, transcriptLines[item.evidenceLine - 1] ?? null],
      );
    }
  }

  await query(
    `update app.role_brains
     set current_version_id = $2::uuid
     where id = $1::uuid`,
    [brainId, versionId],
  );
  await query(
    `insert into app.role_brain_approvals (
       id, role_brain_version_id, approved_by_member_id, approved_at
     )
     values ($1::uuid, $2::uuid, $3::uuid, $4::timestamptz)`,
    [
      fixtureId("role-brain-approval:warp-senior-sdr:2"),
      versionId,
      memberId,
      daysAgo(now, 22),
    ],
  );
}

async function seedSendingInfrastructure(
  query: QueryRunner,
  now: Date,
): Promise<void> {
  const memberId = fixtureId(cplMember.label);
  const companyId = fixtureId(company.label);
  const roleId = fixtureId(role.label);
  const domainId = fixtureId(sendingDomain.label);
  const orderedAt = daysAgo(now, 24);

  await query(
    `insert into app.sending_domains (
       id, company_id, role_id, domain_name, status, ordered_at,
       provisioning_started_at, safe_to_send_at, created_by_member_id
     )
     values (
       $1::uuid, $2::uuid, $3::uuid, $4::extensions.citext, 'ready',
       $5::timestamptz, $5::timestamptz, $6::timestamptz, $7::uuid
     )`,
    [
      domainId,
      companyId,
      roleId,
      sendingDomain.name,
      orderedAt,
      daysAgo(now, 21),
      memberId,
    ],
  );

  // PRD V1-OUT-25 and V1-INT-15. Written directly rather than through
  // private.apply_company_suppression, because that command requires an active
  // Member session and the fixture CPL is deliberately not on the allowlist.
  for (const entry of companySuppressions) {
    const suppressionId = fixtureId(entry.label);
    await query(
      `insert into app.company_suppressions (
         id, company_id, display_name, reason, source_type,
         created_by_actor_kind, created_by_member_id, created_at
       )
       values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text,
         'member'::app.actor_kind, $6::uuid, $7::timestamptz)`,
      [
        suppressionId,
        companyId,
        entry.displayName,
        entry.reason,
        entry.sourceType,
        memberId,
        daysAgo(now, 12),
      ],
    );
    await query(
      `insert into app.company_suppression_identifiers (
         id, suppression_id, company_id, kind, raw_value, normalized_value
       )
       values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text)`,
      [
        fixtureId(`${entry.label}-identifier`),
        suppressionId,
        companyId,
        entry.identifierKind,
        entry.identifierValue,
        entry.identifierValue,
      ],
    );
    await query(
      `insert into app.suppression_events (
         id, suppression_id, action, reason, actor_kind, actor_member_id,
         occurred_at
       )
       values ($1::uuid, $2::uuid, 'added', $3::text, 'member'::app.actor_kind,
         $4::uuid, $5::timestamptz)`,
      [
        fixtureId(`${entry.label}-event`),
        suppressionId,
        entry.reason,
        memberId,
        daysAgo(now, 12),
      ],
    );
  }

  // PRD V1-OUT-26/27: the readiness gate reads the warm-up clock and the health
  // score, so the fixture writes those and lets the derived safe-to-send date
  // and warm-up status follow from the checked policy rather than restating a
  // date the gate would disagree with.
  for (const inbox of sendingInboxes) {
    await query(
      `insert into app.sending_inboxes (
         id, sending_domain_id, company_id, local_part, email,
         first_name, last_name, title,
         warmup_status, warmup_enabled, slow_ramp_enabled,
         warmup_started_at, warmup_health_score, safe_to_send_at,
         health_status, last_health_sync_at
       )
       select
         $1::uuid, $2::uuid, $3::uuid, $4::text, $5::extensions.citext,
         $9::text, $10::text, $11::text,
         case
           when private.inbox_warmup_is_ready(
             $6::timestamptz,
             $7::smallint,
             policy.minimum_warmup_hours,
             policy.minimum_health_score,
             $8::timestamptz
           )
           then 'ready'::app.inbox_warmup_status
           else 'warming'::app.inbox_warmup_status
         end,
         true,
         true,
         $6::timestamptz,
         $7::smallint,
         private.inbox_safe_to_send_at($6::timestamptz, policy.minimum_warmup_hours),
         case when $7::smallint >= policy.minimum_health_score
           then 'healthy' else 'warming' end,
         $8::timestamptz
       from app.sending_policy as policy
       where policy.id`,
      [
        fixtureId(inbox.label),
        domainId,
        companyId,
        inbox.localPart,
        `${inbox.localPart}@${sendingDomain.name}`,
        daysAgo(now, inbox.warmupStartedDaysAgo),
        inbox.healthScore,
        hoursAgo(now, 2),
        inbox.firstName,
        inbox.lastName,
        inbox.title,
      ],
    );
  }

  await seedCampaign(query, now);
}

/**
 * PRD V1-OUT-3/7: one campaign per Role, and its version carries the sequence
 * alone. Who the mail comes from is a fact about each of the Role's mailboxes,
 * so the seed writes it there and the version has nothing to disagree with.
 */
async function seedCampaign(query: QueryRunner, now: Date): Promise<void> {
  const memberId = fixtureId(cplMember.label);
  const companyId = fixtureId(company.label);
  const roleId = fixtureId(role.label);
  const campaignId = fixtureId("campaign:sr-sdr");
  const versionId = fixtureId("campaign-version:sr-sdr-1");

  await query("set constraints all deferred");
  await query(
    `insert into app.campaigns (
       id, company_id, role_id, status, current_version_id,
       created_by_member_id, created_at, updated_at
     )
     values (
       $1::uuid, $2::uuid, $3::uuid, 'draft', $4::uuid, $5::uuid,
       $6::timestamptz, $6::timestamptz
     )`,
    [campaignId, companyId, roleId, versionId, memberId, daysAgo(now, 20)],
  );

  // The seed writes the version a Role has before anyone writes copy: it
  // records where it came from and the hash of the nothing it holds, which is
  // what `private.save_campaign_sequence` compares a first save against.
  await query(
    `insert into app.campaign_versions (
       id, campaign_id, company_id, version_number, schema_version,
       created_by_member_id, created_at, origin, content_hash
     )
     values (
       $1::uuid, $2::uuid, $3::uuid, 1, 1, $4::uuid, $5::timestamptz,
       'cpl_edited', private.campaign_sequence_content_hash('[]'::jsonb)
     )`,
    [versionId, campaignId, companyId, memberId, daysAgo(now, 20)],
  );
}

async function seedPerson(
  query: QueryRunner,
  now: Date,
  candidate: FixtureCandidate,
): Promise<string> {
  const personId = fixtureId(`person:${candidate.slug}`);
  const snapshotId = fixtureId(`person-snapshot:${candidate.slug}`);
  const [firstName, ...restOfName] = candidate.name.split(" ");
  const lastName = restOfName.join(" ");
  const observedAt = daysAgo(now, 20);

  await query(
    `insert into app.people (
       id, first_name, last_name, full_name, current_headline,
       current_company_name, current_title, country_code
     )
     values (
       $1::uuid, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, 'US'
     )`,
    [
      personId,
      firstName ?? candidate.name,
      lastName === "" ? null : lastName,
      candidate.name,
      candidate.headline,
      candidate.company,
      candidate.title,
    ],
  );

  const linkedInUrl = `https://www.linkedin.com/in/${candidate.slug}-fixture`;
  await query(
    `insert into app.person_identifiers (
       id, person_id, kind, raw_value, normalized_value, first_seen_at,
       last_seen_at
     )
     values (
       $1::uuid, $2::uuid, 'linkedin_url', $3::text, $3::text, $4::timestamptz,
       $4::timestamptz
     )`,
    [
      fixtureId(`person-identifier:${candidate.slug}`),
      personId,
      linkedInUrl,
      observedAt,
    ],
  );

  await query(
    `insert into app.person_profile_snapshots (
       id, person_id, profile_schema_version, first_name, last_name, full_name,
       current_headline, current_company_name, current_title, country_code,
       profile_json, content_checksum, observed_at
     )
     values (
       $1::uuid, $2::uuid, 1, $3::text, $4::text, $5::text, $6::text, $7::text,
       $8::text, 'US', $9::jsonb, $10::text, $11::timestamptz
     )`,
    [
      snapshotId,
      personId,
      firstName ?? candidate.name,
      lastName === "" ? null : lastName,
      candidate.name,
      candidate.headline,
      candidate.company,
      candidate.title,
      JSON.stringify({
        company: candidate.company,
        headline: candidate.headline,
        linkedInUrl,
        title: candidate.title,
      }),
      fixtureId(`person-snapshot-checksum:${candidate.slug}`),
      observedAt,
    ],
  );

  await query(
    `update app.people
     set current_profile_snapshot_id = $2::uuid
     where id = $1::uuid`,
    [personId, snapshotId],
  );

  if (candidate.email !== null) {
    const verified = candidate.email.verified;
    await query(
      `insert into app.contact_methods (
         id, person_id, kind, classification, value, normalized_value,
         verification_status, verified_at, first_seen_at, last_seen_at,
         invalidated_at, invalid_reason
       )
       values (
         $1::uuid, $2::uuid, 'email', 'personal', $3::extensions.citext,
         $3::extensions.citext, $4::app.contact_verification, $5::timestamptz,
         $6::timestamptz, $6::timestamptz, $7::timestamptz, $8::text
       )`,
      [
        fixtureId(`contact-method:${candidate.slug}`),
        personId,
        candidate.email.address,
        verified ? "verified" : "invalid",
        verified ? daysAgo(now, 14) : null,
        daysAgo(now, 14),
        verified ? null : daysAgo(now, 14),
        verified ? null : "mailbox_not_found",
      ],
    );
  }

  return snapshotId;
}

async function openCandidacy(
  query: QueryRunner,
  now: Date,
  personId: string,
  candidate: FixtureCandidate,
  snapshotId: string,
): Promise<string> {
  const opened = await query(
    `select result.outcome, result.candidacy_id
     from private.open_candidacy(
       $1::uuid, $2::uuid, 'member', $3::uuid, null, null, null,
       'sourcing_run', null, $4::timestamptz, null, null
     ) as result`,
    [
      fixtureId(role.label),
      personId,
      fixtureId(cplMember.label),
      daysAgo(now, 20),
    ],
  );
  const row = opened.rows[0];
  if (row?.outcome !== "opened" || typeof row.candidacy_id !== "string") {
    fail();
  }

  // Tier, score, and the ranking reason are written by the scoring agent in
  // the sourcing slice. The fixture sets them directly so review and publish
  // screens have something honest to render before that slice exists.
  await query(
    `update app.candidacies
     set current_tier = $2::smallint,
         current_score = $3::numeric,
         current_ranking_reason = $4::text,
         current_profile_snapshot_id = $5::uuid
     where id = $1::uuid`,
    [
      row.candidacy_id,
      candidate.tier,
      candidate.score,
      candidate.why,
      snapshotId,
    ],
  );

  return row.candidacy_id;
}

async function walkPipeline(
  query: QueryRunner,
  now: Date,
  candidacyId: string,
  candidate: FixtureCandidate,
): Promise<void> {
  const path = pathTo(candidate.finalState);
  const timestamps = transitionTimestamps(now, path);

  for (const [index, state] of path.entries()) {
    const isOutcome = state === "cpl_rejected" || state === "client_passed";
    const membershipId =
      state === "published" ? fixtureId(`membership:${candidate.slug}`) : null;
    if (membershipId !== null) {
      await query(
        `insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
        publication_batch_id, candidacy_id, role_id, person_id, status, published_at)
        values($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, 'pending_enrichment', $8::timestamptz)`,
        [
          membershipId,
          fixtureId("campaign:sr-sdr"),
          fixtureId("campaign-version:sr-sdr-1"),
          fixtureId("publication-batch:sr-sdr"),
          candidacyId,
          fixtureId(role.label),
          fixtureId(`person:${candidate.slug}`),
          timestamps[index] ?? now,
        ],
      );
    }
    const result = await query(
      `select result.outcome
       from private.transition_candidate(
         $1::uuid, $2::app.candidate_pipeline_state, 'member', $3::uuid,
         null, null, null, $4::text, $7::uuid, $5::text, null, $6::timestamptz,
         null, null, null
       ) as result`,
      [
        candidacyId,
        state,
        fixtureId(cplMember.label),
        sourceTypeFor(state),
        isOutcome ? candidate.outcomeReason : null,
        timestamps[index] ?? now,
        membershipId,
      ],
    );
    if (result.rows[0]?.outcome !== "transitioned") fail();
  }
}

/**
 * Rejections and client passes are the learning corpus the strategy work reads
 * back, so the fixture records them the same way the product will.
 */
async function seedFeedbackEvent(
  query: QueryRunner,
  now: Date,
  candidacyId: string,
  candidate: FixtureCandidate,
): Promise<void> {
  if (candidate.outcomeReason === null) return;

  const isClientPass = candidate.finalState === "client_passed";
  await query(
    `insert into app.feedback_events (
       id, company_id, role_id, candidacy_id, kind, reason_text, actor_kind,
       actor_member_id, occurred_at, source_type, source_id
     )
     values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::app.feedback_kind,
       $6::text, 'member', $7::uuid, $8::timestamptz, $9::text, $10::uuid
     )`,
    [
      fixtureId(`feedback-event:${candidate.slug}`),
      fixtureId(company.label),
      fixtureId(role.label),
      candidacyId,
      isClientPass ? "client_pass" : "cpl_rejection",
      candidate.outcomeReason,
      fixtureId(cplMember.label),
      daysAgo(now, 6),
      isClientPass ? "submission_decision" : "review_action",
      fixtureId(`feedback-source:${candidate.slug}`),
    ],
  );
}

async function alreadySeeded(query: QueryRunner): Promise<boolean> {
  const result = await query(
    `select 1 as present
     from app.companies as existing
     where existing.id = $1::uuid`,
    [fixtureId(company.label)],
  );
  return result.rows.length > 0;
}

async function applySeed(query: QueryRunner, now: Date): Promise<SeedSummary> {
  if (await alreadySeeded(query)) {
    return Object.freeze({
      candidates: 0,
      readyPool: 0,
      status: "already_seeded",
    });
  }

  await seedMemberAndCompany(query, now);
  const slackChannelRowId = await seedSlackChannel(query, now);
  await seedRole(query, now, slackChannelRowId);
  await seedRoleBrain(query, now);
  await seedSendingInfrastructure(query, now);

  const opened: { candidacyId: string; candidate: FixtureCandidate }[] = [];
  for (const candidate of candidates) {
    const snapshotId = await seedPerson(query, now, candidate);
    const candidacyId = await openCandidacy(
      query,
      now,
      fixtureId(`person:${candidate.slug}`),
      candidate,
      snapshotId,
    );
    opened.push({ candidacyId, candidate });
  }

  const published = opened.filter(({ candidate }) =>
    pathTo(candidate.finalState).includes("published"),
  );
  if (published.length > 0) {
    // Upstream-only owner fixture: one immutable batch, no publish command or
    // outbox intent. Each later published transition names its actual member.
    await query(
      `insert into app.campaign_publication_batches(
      id, campaign_id, campaign_version_id, published_by_member_id,
      idempotency_key, confirmed_at, request_hash, excluded_json)
      values($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'seed-membership-history', $5::timestamptz,
        private.campaign_publication_request_hash($6::uuid[]), '{"schemaVersion":1,"excluded":[]}'::jsonb)`,
      [
        fixtureId("publication-batch:sr-sdr"),
        fixtureId("campaign:sr-sdr"),
        fixtureId("campaign-version:sr-sdr-1"),
        fixtureId(cplMember.label),
        daysAgo(now, 15),
        published.map(({ candidacyId }) => candidacyId),
      ],
    );
  }
  for (const { candidacyId, candidate } of opened) {
    await walkPipeline(query, now, candidacyId, candidate);
    await seedFeedbackEvent(query, now, candidacyId, candidate);
  }

  return Object.freeze({
    candidates: candidates.length,
    readyPool: candidates.filter(
      (candidate) => candidate.finalState === "cpl_approved",
    ).length,
    status: "seeded",
  });
}

/**
 * Load the development fixture into the pinned local Supabase database. This
 * writes as the migration owner because the V1 product tables are default-deny
 * until each feature slice grants its own runtime access, and it refuses to run
 * against anything but the verified local stack.
 */
export async function seedDevelopmentFixture(): Promise<SeedSummary> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();

  const owner = new Client({
    application_name: "provena_development_seed",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  });

  let connected = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();

    await owner.connect();
    connected = true;

    const query: QueryRunner = async (statement, values) =>
      owner.query(statement, values === undefined ? undefined : [...values]);

    await query("begin");
    try {
      await query("set local role provena_migrator");
      const summary = await applySeed(query, new Date());
      await query("commit");
      return summary;
    } catch (error) {
      await query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    if (connected) await owner.end().catch(() => undefined);
    prepared.session.dispose();
  }
}

export async function runDevelopmentSeedCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm db:seed");
    return 2;
  }
  try {
    const summary = await seedDevelopmentFixture();
    console.log(
      summary.status === "already_seeded"
        ? "Development fixture already present; nothing changed. Run pnpm db:reset first to rebuild it."
        : `Seeded the Warp fixture: ${String(summary.candidates)} candidates, ${String(summary.readyPool)} in the Ready pool.`,
    );
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runDevelopmentSeedCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
