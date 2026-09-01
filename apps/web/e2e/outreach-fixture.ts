import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/**
 * Synthetic sending infrastructure for the browser tests. The Outreach tab's
 * five states are decided entirely by persisted rows, so each state here is a
 * different set of rows behind the same route rather than a different page.
 *
 * The rows are written directly rather than through the product commands on
 * purpose: publishing candidates and marking a sequence client-reviewed belong
 * to other slices, and this fixture must be able to reach the states they
 * produce without pretending to own them. The client-review columns are set
 * consistently because `campaigns_launch_requires_client_review_check` refuses
 * a launched campaign whose launched version was never reviewed.
 *
 * There is deliberately no teardown. Campaign versions, publication batches and
 * candidate state events carry a before-update-or-delete trigger that refuses
 * both, because they are product history; a test must not be able to remove
 * what production cannot. Every fixture therefore uses a fresh Company and Role
 * so nothing collides, and the local and CI databases are rebuilt by
 * `pnpm local:setup` rather than by deleting rows here.
 */

export type OutreachFixtureState =
  "live" | "no_domain" | "published" | "ready" | "warming";

export type OutreachFixture = Readonly<{
  companyId: string;
  companyName: string;
  domainName: string | null;
  /**
   * The shipped readiness threshold, read from `app.sending_warmup_policy`
   * rather than restated. The gate's copy names the number in force, so a
   * specification asserting a literal would fail the next time the policy row
   * moves - which is a settings change, not a code change.
   */
  minimumHealthScore: number;
  roleId: string;
  warmedInboxEmail: string | null;
  warmingInboxEmail: string | null;
}>;

const fixtureFailureMessage = "Synthetic outreach fixture setup failed.";
const missingPolicyMessage =
  "app.sending_warmup_policy holds no row, so the readiness gate has no threshold.";
const hourInMilliseconds = 3_600_000;

// A fixture failure is a test-authoring bug, so the database's own message is
// worth keeping: without it every schema mistake looks identical.
function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * hourInMilliseconds);
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function createOutreachFixture(
  state: OutreachFixtureState,
  memberId: string,
): Promise<OutreachFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const domainId = randomUUID();
  const warmedInboxId = randomUUID();
  const warmingInboxId = randomUUID();
  let minimumHealthScore: number | null = null;
  const campaignId = randomUUID();
  const versionId = randomUUID();
  const companyName = `Outreach ${suffix}`;
  const companySlug = `outreach-${suffix}`;
  const domainName = `${companySlug.replaceAll("-", "")}careers.example`;
  const warmedInboxEmail = `recruiting@${domainName}`;
  const warmingInboxEmail = `talent@${domainName}`;
  const hasDomain = state !== "no_domain";
  const hasWarmedInbox = state !== "no_domain" && state !== "warming";
  const isLive = state === "live";
  const isPublished = state === "published" || isLive;

  await withOwnerClient("provena_e2e_outreach_create", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query("set constraints all deferred");

      await owner.query(
        `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
         values ($1::uuid, $2::text, $3::extensions.citext, 'America/New_York', $4::uuid)`,
        [companyId, companyName, companySlug, memberId],
      );
      await owner.query(
        `insert into app.roles (
           id, company_id, title, status, time_zone,
           hiring_manager_name, hiring_manager_email, created_by_member_id
         )
         values (
           $1::uuid, $2::uuid, 'Senior SDR', 'active', 'America/New_York',
           'Sarah Chen', $3::extensions.citext, $4::uuid
         )`,
        [roleId, companyId, `sarah@${domainName}`, memberId],
      );

      if (hasDomain) {
        await owner.query(
          `insert into app.sending_domains (
             id, company_id, domain_name, status, ordered_at, created_by_member_id
           )
           values ($1::uuid, $2::uuid, $3::extensions.citext, $4::app.domain_status, $5::timestamptz, $6::uuid)`,
          [
            domainId,
            companyId,
            domainName,
            hasWarmedInbox ? "ready" : "warming",
            hoursAgo(600),
            memberId,
          ],
        );

        // The warming inbox is always present: the wireframe's second inbox is
        // headroom for another role and it keeps the mixed case on screen.
        await owner.query(
          `insert into app.sending_inboxes (
             id, sending_domain_id, company_id, local_part, email,
             warmup_status, warmup_enabled, slow_ramp_enabled,
             warmup_started_at, warmup_health_score, safe_to_send_at,
             provider_account_type, daily_cap_ceiling,
             health_status, last_health_sync_at,
             assigned_role_id, assigned_at
           )
           select
             $1::uuid, $2::uuid, $3::uuid, 'talent', $4::extensions.citext,
             'warming', true, true, $5::timestamptz, 61,
             private.inbox_safe_to_send_at($5::timestamptz, policy.minimum_warmup_hours),
             'airmail_mailbox', 20, 'warming', $6::timestamptz,
             $7::uuid, $6::timestamptz
           from app.sending_warmup_policy as policy
           where policy.id`,
          [
            warmingInboxId,
            domainId,
            companyId,
            warmingInboxEmail,
            hoursAgo(36),
            hoursAgo(2),
            roleId,
          ],
        );

        if (hasWarmedInbox) {
          await owner.query(
            `insert into app.sending_inboxes (
               id, sending_domain_id, company_id, local_part, email,
               warmup_status, warmup_enabled, slow_ramp_enabled,
               warmup_started_at, warmup_health_score, safe_to_send_at,
               provider_account_type, daily_cap_ceiling,
               health_status, last_health_sync_at,
               assigned_role_id, assigned_at
             )
             select
               $1::uuid, $2::uuid, $3::uuid, 'recruiting', $4::extensions.citext,
               'ready', true, true, $5::timestamptz, 96,
               private.inbox_safe_to_send_at($5::timestamptz, policy.minimum_warmup_hours),
               'dfy_mailbox', 30, 'healthy', $6::timestamptz,
               $7::uuid, $6::timestamptz
             from app.sending_warmup_policy as policy
             where policy.id`,
            [
              warmedInboxId,
              domainId,
              companyId,
              warmedInboxEmail,
              hoursAgo(500),
              hoursAgo(2),
              roleId,
            ],
          );
        }

        // The client-review pointer is not deferrable, so the campaign is
        // written as a draft first, the version next, and only then is the
        // launch recorded. That order is the one the product itself must use.
        await owner.query(
          `insert into app.campaigns (
             id, company_id, role_id, status, current_version_id,
             created_by_member_id
           )
           values ($1::uuid, $2::uuid, $3::uuid, 'draft', $4::uuid, $5::uuid)`,
          [campaignId, companyId, roleId, versionId, memberId],
        );
        await owner.query(
          `insert into app.campaign_versions (
             id, campaign_id, company_id, version_number, sending_inbox_id,
             sender_display_name, signature_text, schema_version,
             created_by_member_id
           )
           values (
             $1::uuid, $2::uuid, $3::uuid, 1, $4::uuid,
             'Sarah Chen at Warp', 'Sarah Chen', 1, $5::uuid
           )`,
          [
            versionId,
            campaignId,
            companyId,
            hasWarmedInbox ? warmedInboxId : warmingInboxId,
            memberId,
          ],
        );

        if (isLive) {
          await owner.query(
            `update app.campaigns
             set status = 'launched',
                 launched_version_id = $2::uuid,
                 launched_at = $3::timestamptz,
                 client_reviewed_version_id = $2::uuid,
                 client_reviewed_by_member_id = $4::uuid,
                 client_reviewed_at = $5::timestamptz
             where id = $1::uuid`,
            [campaignId, versionId, hoursAgo(24), memberId, hoursAgo(30)],
          );
        }
      }

      if (isPublished) {
        const personId = randomUUID();
        const candidacyId = randomUUID();
        const stateEventId = randomUUID();
        const batchId = randomUUID();

        await owner.query(
          `insert into app.people (id, full_name) values ($1::uuid, 'Published Fixture Person')`,
          [personId],
        );
        await owner.query(
          `insert into app.candidacies (
             id, role_id, person_id, current_pipeline_state,
             current_state_event_id, surfaced_at
           )
           values ($1::uuid, $2::uuid, $3::uuid, 'published', $4::uuid, $5::timestamptz)`,
          [candidacyId, roleId, personId, stateEventId, hoursAgo(72)],
        );
        // A candidacy's history must start at sequence one with `surfaced`
        // and walk legal edges from there, so the fixture writes the real
        // three-step path rather than a single fabricated event.
        const pipeline = [
          { from: null, to: "surfaced" },
          { from: "surfaced", to: "cpl_approved" },
          { from: "cpl_approved", to: "published" },
        ] as const;
        for (const [index, step] of pipeline.entries()) {
          await owner.query(
            `insert into app.candidate_state_events (
               id, candidacy_id, sequence_number, role_id, company_id,
               from_state, to_state, actor_kind, actor_member_id,
               source_type, occurred_at
             )
             values (
               $1::uuid, $2::uuid, $3::bigint, $4::uuid, $5::uuid,
               $6::app.candidate_pipeline_state,
               $7::app.candidate_pipeline_state,
               'member', $8::uuid, 'e2e_fixture', $9::timestamptz
             )`,
            [
              index === pipeline.length - 1 ? stateEventId : randomUUID(),
              candidacyId,
              index + 1,
              roleId,
              companyId,
              step.from,
              step.to,
              memberId,
              hoursAgo(72 - index * 4),
            ],
          );
        }

        await owner.query(
          `insert into app.campaign_publication_batches (
             id, campaign_id, campaign_version_id, published_by_member_id,
             idempotency_key, confirmed_at
           )
           values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::timestamptz)`,
          [
            batchId,
            campaignId,
            versionId,
            memberId,
            `e2e-${suffix}`,
            hoursAgo(48),
          ],
        );
        await owner.query(
          `insert into app.campaign_memberships (
             campaign_id, campaign_version_id, publication_batch_id,
             candidacy_id, role_id, person_id, status, published_at
           )
           values (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
             'pending_enrichment', $7::timestamptz
           )`,
          [
            campaignId,
            versionId,
            batchId,
            candidacyId,
            roleId,
            personId,
            hoursAgo(48),
          ],
        );
      }

      const policy = await owner.query<{ minimumHealthScore: number }>(
        `select policy_row.minimum_health_score as "minimumHealthScore"
         from app.sending_warmup_policy as policy_row
         where policy_row.id`,
      );
      minimumHealthScore = policy.rows[0]?.minimumHealthScore ?? null;

      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });

  if (minimumHealthScore === null) fail(new Error(missingPolicyMessage));

  return Object.freeze({
    companyId,
    companyName,
    domainName: hasDomain ? domainName : null,
    minimumHealthScore,
    roleId,
    warmedInboxEmail: hasWarmedInbox ? warmedInboxEmail : null,
    warmingInboxEmail: hasDomain ? warmingInboxEmail : null,
  });
}

/**
 * PRD V1-OUT-1 and ADR 0005: the confirmation must append exactly one durable
 * order intent. Counting it here is how the browser test proves the outbox row
 * was written without a provider call.
 */
export async function countOrderIntents(companyId: string): Promise<number> {
  return withOwnerClient("provena_e2e_outreach_count", async (owner) => {
    await owner.query("begin transaction read only");
    try {
      await owner.query("set local role provena_migrator");
      const result = await owner.query<{ readonly total: string }>(
        `select pg_catalog.count(*)::text as total
         from app.outbox_events as event_row
         where event_row.event_type = 'sending_domain.order_requested'
           and event_row.payload_json ->> 'companyId' = $1::text`,
        [companyId],
      );
      await owner.query("commit");
      const total = result.rows[0]?.total;
      if (total === undefined) fail(new Error("no count row"));
      return Number.parseInt(total, 10);
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}
