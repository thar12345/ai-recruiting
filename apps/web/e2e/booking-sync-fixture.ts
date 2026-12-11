import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

async function withClient<T>(
  worker: boolean,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: worker
      ? localWorkerDatabaseUrl
      : resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_booking_sync",
    connectionTimeoutMillis: 10000,
    query_timeout: 10000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (!worker) await client.query("set local role provena_migrator");
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * A fresh Company with one live Role naming a synthetic hiring manager. With
 * `calendlyLink`, the Role's booking link is on Calendly, so a cal.com
 * connection shows the Company card's link-tool warning; `schedulingUrl`
 * names the link outright.
 */
export async function createBookingSyncFixture(
  memberId: string,
  options: Readonly<{ calendlyLink?: boolean; schedulingUrl?: string }> = {},
) {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const email = `manager-${suffix}@example.test`;
  const schedulingUrl =
    options.schedulingUrl ??
    (options.calendlyLink === true
      ? `https://calendly.com/synthetic-${suffix}/intro`
      : null);
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,$2,$3,'America/New_York',$4)`,
      [companyId, `Booking Co ${suffix}`, `booking-co-${suffix}`, memberId],
    );
    await client.query(
      `insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_email,scheduling_url,created_by_member_id)
       values($1,$2,'Founding Engineer','active','America/New_York',$3,$4,$5)`,
      [roleId, companyId, email, schedulingUrl, memberId],
    );
  });
  return {
    companyId,
    companySlug: `booking-co-${suffix}`,
    roleId,
    roleTitle: "Founding Engineer",
    email,
  };
}

/** Another live Role for the fixture's hiring manager, with its own link. */
export async function addSyntheticBookingRole(
  fixture: Readonly<{ companyId: string; email: string }>,
  memberId: string,
  title: string,
  schedulingUrl: string | null,
) {
  const roleId = randomUUID();
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_email,scheduling_url,created_by_member_id)
       values($1,$2,$3,'active','America/New_York',$4,$5,$6)`,
      [
        roleId,
        fixture.companyId,
        title,
        fixture.email,
        schedulingUrl,
        memberId,
      ],
    );
  });
  return roleId;
}

const envelope = (tag: string) =>
  `v1.1.${"A".repeat(16)}.${tag.padEnd(22, "x")}`;

/**
 * A live Calendly connection for the fixture's hiring manager, written as
 * stored rows, with the user's own scheduling page that setup records when
 * `schedulingUrl` is given. While it is live, cal.com setup is refused.
 */
export async function connectSyntheticCalendly(
  fixture: Readonly<{ companyId: string; email: string }>,
  memberId: string,
  options: Readonly<{ schedulingUrl?: string }> = {},
) {
  const connectionId = randomUUID();
  const suffix = connectionId.slice(0, 8);
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,
         config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'calendly','company',$2,$3,'Calendly','connected','{}','{}',now(),$4)`,
      [
        connectionId,
        `${fixture.companyId}:${fixture.email}`,
        fixture.companyId,
        memberId,
      ],
    );
    await client.query(
      `insert into app.booking_accounts(provider_connection_id,provider,company_id,hiring_manager_email,auth_kind,
         access_token_envelope,provider_user_id,provider_email,subscription_id,webhook_secret_envelope,subscription_creator,
         provider_scheduling_url)
       values($1,'calendly',$2,$3,'oauth',$4,$5,$3,$6,$7,$5,$8)`,
      [
        connectionId,
        fixture.companyId,
        fixture.email,
        envelope("access"),
        `https://api.calendly.com/users/e2e${suffix}`,
        `https://api.calendly.com/webhook_subscriptions/e2e${suffix}`,
        envelope("secret"),
        options.schedulingUrl ?? null,
      ],
    );
  });
  return connectionId;
}

/**
 * A live cal.com connection for the fixture's hiring manager, written as
 * stored rows as `connectSyntheticCalendly` does. While it is live, Calendly
 * setup is refused.
 */
export async function connectSyntheticCalcom(
  fixture: Readonly<{ companyId: string; email: string }>,
  memberId: string,
) {
  const connectionId = randomUUID();
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,
         config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'calcom','company',$2,$3,'cal.com','connected','{}','{}',now(),$4)`,
      [
        connectionId,
        `${fixture.companyId}:${fixture.email}`,
        fixture.companyId,
        memberId,
      ],
    );
    await client.query(
      `insert into app.booking_accounts(provider_connection_id,provider,company_id,hiring_manager_email,auth_kind,
         access_token_envelope,subscription_id,webhook_secret_envelope)
       values($1,'calcom',$2,$3,'api_key',$4,'4242',$5)`,
      [
        connectionId,
        fixture.companyId,
        fixture.email,
        envelope("access"),
        envelope("secret"),
      ],
    );
  });
  return connectionId;
}

/**
 * Stands in for cal.com: the setup claim and settlement go through the same
 * worker doors the setup worker uses, so no provider is contacted.
 */
export async function settleSyntheticCalcom(
  email: string,
  outcome: "connected" | "torn_down",
) {
  const connectionId = await withClient(false, async (client) => {
    const result = await client.query<{ id: string }>(
      `select a.provider_connection_id as id from app.booking_accounts a
       where a.hiring_manager_email=$1 and a.provider='calcom' and a.work_status='pending'`,
      [email],
    );
    const id = result.rows[0]?.id;
    if (id === undefined) throw new Error("Synthetic cal.com work missing");
    return id;
  });
  await withClient(true, async (client) => {
    const claimToken = randomUUID();
    const claimed = await client.query<{ value: unknown }>(
      "select private.claim_booking_connection_work('calcom',$1,$2) as value",
      [connectionId, claimToken],
    );
    z.object({
      connectionId: z.literal(connectionId),
      provider: z.literal("calcom"),
      operation: z.enum(outcome === "connected" ? ["setup"] : ["teardown"]),
    })
      .passthrough()
      .parse(claimed.rows[0]?.value);
    const settlement =
      outcome === "connected"
        ? {
            outcome,
            accessTokenEnvelope: envelope("access"),
            refreshTokenEnvelope: null,
            accessTokenExpiresAt: null,
            providerUserId: "4242",
            providerEmail: email,
            subscriptionId: "4242",
            webhookSecretEnvelope: envelope("secret"),
            subscriptionCreator: null,
            subscriptionResourceId: null,
            subscriptionExpiresAt: null,
            syncToken: null,
          }
        : { outcome };
    const settled = await client.query<{ value: string }>(
      "select private.settle_booking_connection_work($1,$2,$3::jsonb) as value",
      [connectionId, claimToken, JSON.stringify(settlement)],
    );
    if (settled.rows[0]?.value !== "settled")
      throw new Error("Synthetic cal.com settlement lost");
  });
}

/** The stored sign-in state for one Calendly consent URL's `state`. */
export async function readSyntheticCalendlyState(state: string) {
  const stateHash = createHash("sha256").update(state).digest("hex");
  return withClient(false, async (client) => {
    const result = await client.query<{
      provider: string;
      consumed: boolean;
      envelope_only: boolean;
    }>(
      `select provider, consumed_at is not null as consumed,
         coalesce(pkce_verifier_ciphertext_or_secret_ref, '') ~ '^v1[.]' as envelope_only
       from app.oauth_states where state_hash=$1`,
      [stateHash],
    );
    return result.rows[0] ?? null;
  });
}

/**
 * Stands in for the Calendly setup worker refusing a token that lacks a
 * scope: the claim and settlement go through the worker doors, so Calendly is
 * never contacted. The one-time code counts as spent, as it would be.
 */
export async function failSyntheticCalendlySetup(
  email: string,
  errorCode: string,
) {
  const connectionId = await withClient(false, async (client) => {
    const result = await client.query<{ id: string; code_sealed: boolean }>(
      `select a.provider_connection_id as id,
         coalesce(a.pending_credential_envelope, '') ~ '^v1[.]' as code_sealed
       from app.booking_accounts a
       where a.hiring_manager_email=$1 and a.provider='calendly' and a.work_status='pending'`,
      [email],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic Calendly work missing");
    if (!row.code_sealed) throw new Error("Calendly code stored unsealed");
    return row.id;
  });
  await withClient(true, async (client) => {
    const claimToken = randomUUID();
    const claimed = await client.query<{ value: unknown }>(
      "select private.claim_booking_connection_work('calendly',$1,$2) as value",
      [connectionId, claimToken],
    );
    z.object({
      connectionId: z.literal(connectionId),
      provider: z.literal("calendly"),
      operation: z.literal("setup"),
      authKind: z.literal("oauth"),
    })
      .passthrough()
      .parse(claimed.rows[0]?.value);
    const settled = await client.query<{ value: string }>(
      "select private.settle_booking_connection_work($1,$2,$3::jsonb) as value",
      [
        connectionId,
        claimToken,
        JSON.stringify({
          outcome: "failed",
          errorCode,
          retryable: false,
          credentialConsumed: true,
        }),
      ],
    );
    if (settled.rows[0]?.value !== "settled")
      throw new Error("Synthetic Calendly settlement lost");
  });
}

export async function readSyntheticCalcom(email: string) {
  return withClient(false, async (client) => {
    const result = await client.query<{
      status: string;
      work: string;
      envelope_only: boolean;
    }>(
      `select c.status::text as status, a.work_status as work,
         coalesce(a.access_token_envelope, '') !~ '^cal_' as envelope_only
       from app.booking_accounts a join app.provider_connections c on c.id=a.provider_connection_id
       where a.hiring_manager_email=$1 and a.provider='calcom'`,
      [email],
    );
    return result.rows[0] ?? null;
  });
}

/**
 * A connected hiring manager at a fresh Company whose one candidate is
 * introduced on two Roles, so a booking from their address is ambiguous. The
 * booking goes through the worker's apply door, as a webhook would.
 */
export async function createAmbiguousBookingFixture(memberId: string) {
  const fixture = await createBookingSyncFixture(memberId);
  const designerRoleId = randomUUID();
  const personId = randomUUID();
  const connectionId = randomUUID();
  const suffix = fixture.companySlug.slice(-8);
  const candidateEmail = `candidate-${suffix}@example.test`;
  const candidacies = await withClient(false, async (client) => {
    await client.query(
      `insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_email,created_by_member_id)
       values($1,$2,'Product Designer','active','America/New_York',$3,$4)`,
      [designerRoleId, fixture.companyId, fixture.email, memberId],
    );
    await client.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,
         config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'calcom','company',$2,$3,'cal.com','connected','{}','{}',now(),$4)`,
      [
        connectionId,
        `${fixture.companyId}:${fixture.email}`,
        fixture.companyId,
        memberId,
      ],
    );
    await client.query(
      `insert into app.booking_accounts(provider_connection_id,provider,company_id,hiring_manager_email,auth_kind,
         access_token_envelope,subscription_id,webhook_secret_envelope)
       values($1,'calcom',$2,$3,'api_key',$4,'4242',$5)`,
      [
        connectionId,
        fixture.companyId,
        fixture.email,
        envelope("access"),
        envelope("secret"),
      ],
    );
    await client.query("insert into app.people(id,full_name) values($1,$2)", [
      personId,
      `Cy Booking ${suffix}`,
    ]);
    await client.query(
      `insert into app.contact_methods(person_id,classification,value,normalized_value,first_seen_at,last_seen_at)
       values($1,'personal',$2,$2,now(),now())`,
      [personId, candidateEmail],
    );
    const opened = await client.query<{ id: string; role_id: string }>(
      `select (private.open_candidacy(r.id,$1,'system',null,null,null,null,'calcom_e2e',
         null,now(),null,null)).candidacy_id as id, r.id as role_id
       from unnest($2::uuid[]) as r(id)`,
      [personId, [fixture.roleId, designerRoleId]],
    );
    await client.query(
      "update app.candidacies set current_pipeline_state='introduced' where id = any($1::uuid[])",
      [opened.rows.map((row) => row.id)],
    );
    return opened.rows;
  });
  const applied = await withClient(true, async (client) => {
    const result = await client.query<{ value: unknown }>(
      "select private.apply_meeting_booking($1,$2::jsonb,$3) as value",
      [
        connectionId,
        JSON.stringify({
          uid: `e2e-${suffix}`,
          previousUid: null,
          status: "accepted",
          startAt: "2026-12-01T15:00:00Z",
          endAt: "2026-12-01T15:30:00Z",
          eventTypeRef: "7",
          attendeeEmails: [candidateEmail],
          declinedAttendeeEmails: [],
          provenaRef: null,
          providerUpdatedAt: "2026-11-25T10:00:00Z",
        }),
        randomUUID(),
      ],
    );
    return z
      .object({ outcome: z.literal("ambiguous") })
      .passthrough()
      .parse(result.rows[0]?.value);
  });
  const designer = candidacies.find((row) => row.role_id === designerRoleId);
  if (designer === undefined) throw new Error("Synthetic candidacy missing");
  return {
    ...fixture,
    outcome: applied.outcome,
    designerRoleId,
    designerCandidacyId: designer.id,
    candidateEmail,
    candidateName: `Cy Booking ${suffix}`,
  };
}

export async function readCandidacyState(candidacyId: string) {
  return withClient(false, async (client) => {
    const result = await client.query<{ state: string }>(
      "select current_pipeline_state::text as state from app.candidacies where id=$1",
      [candidacyId],
    );
    return result.rows[0]?.state ?? null;
  });
}

/** Runs the worker's not-booked sweep as if `days` days had passed. */
export async function runUnbookedSweepAfter(days: number) {
  return withClient(true, async (client) => {
    const result = await client.query<{ value: unknown }>(
      "select private.raise_unbooked_candidate_tasks(now() + make_interval(days => $1), 100) as value",
      [days],
    );
    return z
      .object({
        schemaVersion: z.literal(1),
        raisedCount: z.number().int().nonnegative(),
        closedCount: z.number().int().nonnegative(),
      })
      .parse(result.rows[0]?.value);
  });
}
