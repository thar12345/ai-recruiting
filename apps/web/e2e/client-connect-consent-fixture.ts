import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";

type Inviter = Readonly<{ memberId: string; authUserId: string }>;
type Login = "owner" | "web" | "worker";

/** The loopback address the assistant listens on, as a desktop client would. */
export const consentCallbackUri = "http://127.0.0.1:59999/callback";
export const consentIssuer = "http://127.0.0.1:3001";
const consentResource = "http://127.0.0.1:3001/mcp";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function withClient<T>(
  login: Login,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      login === "owner"
        ? resolveLocalDatabaseConnectionUrl()
        : login === "web"
          ? localWebDatabaseUrl
          : localWorkerDatabaseUrl,
    application_name: "provena_e2e_client_connect_consent",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (login === "owner")
      await client.query("set local role provena_migrator");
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
 * An invitation from the real create door, with a token generated here so the
 * raw token reaches the browser exactly as a Member would send it. It names an
 * existing Company, or proposes a new one with an explicit data-use choice.
 */
export async function createConsentInvitationFixture(
  inviter: Inviter,
  company:
    | Readonly<{ companyId: string }>
    | Readonly<{ proposedName: string; trainingUse: "allowed" | "denied" }>,
  options: Readonly<{ contactEmail?: string; contactName?: string }> = {},
) {
  const token = randomBytes(32).toString("base64url");
  const contactEmail =
    options.contactEmail ?? `consent-${randomUUID().slice(0, 8)}@example.test`;
  const receipt = await withClient("web", async (client) => {
    const result = await client.query<{ value: unknown }>(
      `select private.create_client_connect_invitation(
         $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::text,$9::uuid,$10::uuid) as value`,
      [
        inviter.memberId,
        inviter.authUserId,
        "companyId" in company ? company.companyId : null,
        "proposedName" in company ? company.proposedName : null,
        "proposedName" in company ? company.trainingUse : null,
        contactEmail,
        options.contactName ?? null,
        sha256(token),
        randomUUID(),
        randomUUID(),
      ],
    );
    return z
      .object({ outcome: z.literal("accepted"), invitationId: z.uuid() })
      .passthrough()
      .parse(result.rows[0]?.value);
  });
  return {
    token,
    contactEmail,
    path: `/connect/mcp/${token}`,
    invitationId: receipt.invitationId,
  };
}

/**
 * A sign-in the authorize route would have stored: a dynamic client whose only
 * redirect is the loopback callback, and a handle begun through the real worker
 * door. Only the handle's hash reaches the database. A retry from the same
 * assistant passes the first call's `clientId`, as a real client registering
 * the same metadata again gets the same client back.
 */
export async function beginConsentAuthorizationFixture(
  existingClientId?: string,
) {
  const handle = randomBytes(32).toString("base64url");
  const state = `state ${randomUUID().slice(0, 8)}&x=1`;
  const clientId = await withClient("worker", async (client) => {
    let clientId = existingClientId;
    if (clientId === undefined) {
      const registered = await client.query<{ value: unknown }>(
        "select private.register_mcp_oauth_client('dynamic', null, 'Synthetic assistant', $1::jsonb, $2::text) as value",
        [
          JSON.stringify([consentCallbackUri]),
          sha256(`client-${randomUUID()}`),
        ],
      );
      clientId = z
        .object({ outcome: z.literal("registered"), clientId: z.string() })
        .passthrough()
        .parse(registered.rows[0]?.value).clientId;
    }
    const began = await client.query<{ value: unknown }>(
      "select private.begin_mcp_authorization($1::text,$2::text,$3::text,$4::text,$5::text[],$6::text,$7::text) as value",
      [
        clientId,
        consentCallbackUri,
        createHash("sha256")
          .update(`verifier-${randomUUID()}`)
          .digest("base64url"),
        consentResource,
        ["context:write"],
        state,
        sha256(handle),
      ],
    );
    z.object({ outcome: z.literal("accepted") })
      .passthrough()
      .parse(began.rows[0]?.value);
    return clientId;
  });
  return { handle, state, clientId, path: `/connect/mcp/authorize/${handle}` };
}

/** Moves the ten-minute window of one handle into the past. */
export async function expireConsentHandleFixture(handle: string) {
  await withClient("owner", async (client) => {
    await client.query(
      `update app.mcp_oauth_authorization_requests
       set created_at = created_at - interval '11 minutes',
         expires_at = expires_at - interval '11 minutes'
       where handle_hash = $1`,
      [sha256(handle)],
    );
  });
}

export type ConsentFixtureState = Readonly<{
  handleConsumed: boolean;
  inviteStatus: string;
  reviewReason: string | null;
  reviewCompanyId: string | null;
  confirmedCompanyName: string | null;
  connections: readonly Readonly<{
    id: string;
    companyId: string;
    contactEmail: string;
    contactName: string;
    contactTitle: string;
    assistant: string;
    status: string;
    domainMismatch: boolean;
  }>[];
  sources: Readonly<Record<string, boolean>>;
  grants: readonly Readonly<{ companyId: string; connectionId: string }>[];
}>;

/** What the database holds for one handle and one invitation. */
export async function readConsentFixtureState(
  handle: string,
  invitationId: string,
): Promise<ConsentFixtureState> {
  return withClient("owner", async (client) => {
    const request = await client.query<{ consumed: boolean }>(
      "select consumed_at is not null as consumed from app.mcp_oauth_authorization_requests where handle_hash = $1",
      [sha256(handle)],
    );
    const invite = await client.query<{
      status: string;
      review_reason: string | null;
      review_company_id: string | null;
      confirmed_company_name: string | null;
    }>(
      "select status, review_reason, review_company_id, confirmed_company_name from app.client_connect_invitations where id = $1",
      [invitationId],
    );
    const connections = await client.query<{
      id: string;
      company_id: string;
      contact_email: string;
      contact_name: string;
      contact_title: string;
      assistant: string;
      status: string;
      company_domain_mismatch: boolean;
    }>(
      `select id, company_id, contact_email::text, contact_name, contact_title, assistant, status,
         company_domain_mismatch
       from app.client_connections where invitation_id = $1`,
      [invitationId],
    );
    const sources = await client.query<{
      source_group: string;
      granted: boolean;
    }>(
      `select source_group, granted from app.client_connection_source_grants
       where connection_id in (select id from app.client_connections where invitation_id = $1)`,
      [invitationId],
    );
    const grants = await client.query<{
      company_id: string;
      connection_id: string;
    }>(
      `select grant_row.company_id, grant_row.connection_id from app.mcp_oauth_grants grant_row
       join app.mcp_oauth_authorization_requests request on request.id = grant_row.authorization_request_id
       where request.handle_hash = $1`,
      [sha256(handle)],
    );
    const requestRow = request.rows[0];
    const inviteRow = invite.rows[0];
    if (requestRow === undefined || inviteRow === undefined)
      throw new Error("Synthetic consent rows missing");
    return {
      handleConsumed: requestRow.consumed,
      inviteStatus: inviteRow.status,
      reviewReason: inviteRow.review_reason,
      reviewCompanyId: inviteRow.review_company_id,
      confirmedCompanyName: inviteRow.confirmed_company_name,
      connections: connections.rows.map((row) => ({
        id: row.id,
        companyId: row.company_id,
        contactEmail: row.contact_email,
        contactName: row.contact_name,
        contactTitle: row.contact_title,
        assistant: row.assistant,
        status: row.status,
        domainMismatch: row.company_domain_mismatch,
      })),
      sources: Object.fromEntries(
        sources.rows.map((row) => [row.source_group, row.granted]),
      ),
      grants: grants.rows.map((row) => ({
        companyId: row.company_id,
        connectionId: row.connection_id,
      })),
    };
  });
}

/** The Companies with this exact name, with what creation at consent leaves behind. */
export async function readCompaniesNamed(name: string) {
  return withClient("owner", async (client) => {
    const result = await client.query<{
      id: string;
      primary_domain: string | null;
      created_by_member_id: string;
      training_use: string | null;
      brain_jobs: string;
    }>(
      `select company.id, company.primary_domain::text, company.created_by_member_id,
         (select policy.training_use from app.company_data_use_policies policy
           where policy.company_id = company.id order by policy.recorded_at desc limit 1) as training_use,
         (select count(*) from app.job_runs job
           where job.job_type = 'generate-company-brain-v1' and job.subject_type = 'company_brain'
             and job.subject_id = (select brain.id from app.company_brains brain where brain.company_id = company.id))::text as brain_jobs
       from app.companies company where company.name = $1`,
      [name],
    );
    return result.rows.map((row) => ({
      id: row.id,
      primaryDomain: row.primary_domain,
      createdByMemberId: row.created_by_member_id,
      trainingUse: row.training_use,
      brainJobs: Number(row.brain_jobs),
    }));
  });
}
