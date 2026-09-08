import { randomUUID } from "node:crypto";

import type { CampaignMembershipStatus } from "@provena/domain";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  appendConcurrentSequenceVersion,
  createOutreachFixture,
  markSequenceClientReviewed,
  type OutreachFixtureState,
} from "./outreach-fixture";

type MembersFixturePerson = Readonly<{
  name: string;
  status: CampaignMembershipStatus;
  batch?: number;
}>;

async function withMembersFixtureOwner<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const owner = new Client({
    application_name: "provena_e2e_members_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const result = await operation(owner);
    await owner.query("commit");
    return result;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error("Synthetic Members fixture failed", { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Synthetic local rows only. History uses the protected legal transitions and is never deleted. */
export async function createMembersFixture(
  memberId: string,
  people: readonly MembersFixturePerson[],
  options: Readonly<{
    archived?: boolean;
    reviewed?: boolean;
    brainApproved?: boolean;
    sequence?: boolean;
    launched?: boolean;
    excludedName?: string;
    readyNames?: readonly string[];
    /**
     * The Role's sending state. `ready` gives it a warmed mailbox; `warming`
     * gives it a domain still warming and no mailbox that can send, which is
     * the state Publish has to work in (requirements: publishing runs
     * enrichment, and sending starts at Launch).
     */
    sending?: OutreachFixtureState;
  }> = {},
) {
  const fixture = await createOutreachFixture(
    options.sending ?? "ready",
    memberId,
    {
      approveRoleBrain: options.brainApproved ?? true,
    },
  );
  if (options.sequence !== false) {
    await appendConcurrentSequenceVersion(fixture.roleId, memberId);
    if (options.reviewed !== false && options.brainApproved !== false)
      await markSequenceClientReviewed(fixture.roleId, memberId);
  }
  const result = await withMembersFixtureOwner(async (owner) => {
    const campaign = await owner.query<{
      id: string;
      current_version_id: string;
    }>(
      "select id, current_version_id from app.campaigns where role_id=$1::uuid",
      [fixture.roleId],
    );
    const current = campaign.rows[0];
    if (current === undefined) throw new Error("Synthetic campaign missing");
    async function candidate(name: string, ready: boolean) {
      const personId = randomUUID();
      await owner.query(
        "insert into app.people(id,full_name,current_title,current_company_name) values($1::uuid,$2,'Engineer','Synthetic Company')",
        [personId, name],
      );
      const opened = await owner.query<{ candidacy_id: string }>(
        "select candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'publication_fixture',null,now(),null,null)",
        [fixture.roleId, personId],
      );
      const candidacyId = opened.rows[0]?.candidacy_id;
      if (candidacyId === undefined)
        throw new Error("Synthetic candidacy missing");
      if (ready)
        await owner.query(
          "select private.transition_candidate($1::uuid,'cpl_approved','member',$2::uuid,null,null,null,'review_action',null,null,null,now(),null,null,null)",
          [candidacyId, memberId],
        );
      return { personId, candidacyId };
    }
    const candidates = [];
    for (const person of people)
      candidates.push({
        ...person,
        ...(await candidate(person.name, true)),
        membershipId: randomUUID(),
      });
    const excluded =
      options.excludedName === undefined
        ? null
        : await candidate(options.excludedName, false);
    for (const readyName of options.readyNames ?? [])
      await candidate(readyName, true);
    const batchSlots = [
      ...new Set(candidates.map((person) => person.batch ?? 0)),
    ];
    const batches: string[] = [];
    for (const slot of batchSlots) {
      const batchId = randomUUID();
      batches.push(batchId);
      const batchPeople = candidates.filter(
        (person) => (person.batch ?? 0) === slot,
      );
      const exclusions = {
        schemaVersion: 1,
        excluded:
          excluded === null || slot !== Math.max(...batchSlots)
            ? []
            : [
                {
                  candidacyId: excluded.candidacyId,
                  reason: "not_in_ready_pool",
                },
              ],
      };
      await owner.query(
        "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash,excluded_json) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,now()-interval '7 minutes'+$6::integer*interval '1 minute',private.campaign_publication_request_hash($7::uuid[]),$8::jsonb)",
        [
          batchId,
          current.id,
          current.current_version_id,
          memberId,
          randomUUID(),
          slot,
          batchPeople.map((person) => person.candidacyId),
          JSON.stringify(exclusions),
        ],
      );
      for (const person of batchPeople) {
        const contactId =
          person.status === "email_eligible" ? randomUUID() : null;
        if (contactId !== null)
          await owner.query(
            "insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values($1::uuid,$2::uuid,'email','personal','synthetic-member@example.test','synthetic-member@example.test','verified',now(),now(),now())",
            [contactId, person.personId],
          );
        await owner.query(
          "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,selected_contact_method_id,published_at,linkedin_only_at,blocked_reason) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::app.campaign_member_status,$9::uuid,now()-interval '6 minutes',case when $8='linkedin_only' then now() end,case when $8='blocked' then 'suppressed' end)",
          [
            person.membershipId,
            current.id,
            current.current_version_id,
            batchId,
            person.candidacyId,
            fixture.roleId,
            person.personId,
            person.status,
            contactId,
          ],
        );
        await owner.query(
          "select private.transition_candidate($1::uuid,'published','member',$2::uuid,null,null,null,'campaign_membership',$3::uuid,null,null,now(),null,null,null)",
          [person.candidacyId, memberId, person.membershipId],
        );
      }
    }
    if (options.launched)
      await owner.query(
        "update app.campaigns set status='launched',launched_version_id=current_version_id,launched_at=now() where id=$1::uuid",
        [current.id],
      );
    if (options.archived)
      await owner.query(
        "update app.roles set status='archived',archived_at=now() where id=$1::uuid",
        [fixture.roleId],
      );
    return {
      batches,
      membershipIds: candidates.map((person) => person.membershipId),
    };
  });
  return { ...fixture, ...result };
}

export async function readMembersDismissals(
  batchId: string,
): Promise<readonly string[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ member_id: string }>(
      "select member_id from app.campaign_batch_dismissals where batch_id=$1::uuid order by member_id",
      [batchId],
    );
    return result.rows.map((row) => row.member_id);
  });
}

/** What the protected command actually committed, read back independently of the screen. */
export async function readPublishedMemberships(
  roleId: string,
): Promise<readonly Readonly<{ fullName: string; batchId: string }>[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      full_name: string;
      publication_batch_id: string;
    }>(
      `select people.full_name, memberships.publication_batch_id
         from app.campaign_memberships as memberships
         join app.people as people on people.id = memberships.person_id
        where memberships.role_id = $1::uuid
        order by people.full_name`,
      [roleId],
    );
    return result.rows.map((row) => ({
      fullName: row.full_name,
      batchId: row.publication_batch_id,
    }));
  });
}

/** The status the protected command actually gave each published membership. */
export async function readPublishedMembershipStatuses(
  roleId: string,
): Promise<readonly Readonly<{ fullName: string; status: string }>[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ full_name: string; status: string }>(
      `select people.full_name, memberships.status::text as status
         from app.campaign_memberships as memberships
         join app.people as people on people.id = memberships.person_id
        where memberships.role_id = $1::uuid
        order by people.full_name`,
      [roleId],
    );
    return result.rows.map((row) => ({
      fullName: row.full_name,
      status: row.status,
    }));
  });
}

/**
 * The campaign row itself, so a case about publishing into a launched campaign
 * can show the launch was left alone rather than only that no error appeared.
 */
export async function readCampaignLaunchState(roleId: string): Promise<
  Readonly<{
    status: string;
    launchedVersionId: string | null;
    launchedAt: string | null;
  }>
> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      status: string;
      launched_version_id: string | null;
      launched_at: Date | null;
    }>(
      "select status::text as status, launched_version_id, launched_at from app.campaigns where role_id=$1::uuid",
      [roleId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic campaign missing");
    return {
      status: row.status,
      launchedVersionId: row.launched_version_id,
      launchedAt:
        row.launched_at === null ? null : row.launched_at.toISOString(),
    };
  });
}

/**
 * A publication that lands while someone's dialog is open, through the same
 * protected command the route calls rather than through fabricated rows.
 *
 * It runs as the session's own Member because a second actor needs a second
 * synthetic auth identity, and `already_published` does not depend on who
 * published first. What this reproduces is the race the dialog cannot see: the
 * pool it read is stale by the time its own locked command runs.
 */
export async function publishWhileDialogOpen(
  roleId: string,
  memberId: string,
  authUserId: string,
  fullName: string,
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const candidacy = await owner.query<{ id: string }>(
      `select candidacies.id
         from app.candidacies as candidacies
         join app.people as people on people.id = candidacies.person_id
        where candidacies.role_id = $1::uuid and people.full_name = $2`,
      [roleId, fullName],
    );
    const id = candidacy.rows[0]?.id;
    if (id === undefined)
      throw new Error("Synthetic overlapping candidacy missing");
    const result = await owner.query<{ outcome: string }>(
      "select outcome from private.publish_campaign_members($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5,$6::uuid)",
      [memberId, authUserId, roleId, [id], randomUUID(), randomUUID()],
    );
    const outcome = result.rows[0]?.outcome;
    if (outcome !== "published")
      throw new Error(`Synthetic overlapping publish returned ${outcome}`);
  });
}

/**
 * Withdraw the client sign-off a dialog was opened under, so the next confirm
 * meets the protected command's own refusal rather than a gate the screen
 * already knew about.
 */
export async function clearSequenceClientReview(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      `update app.campaigns
       set client_reviewed_version_id = null,
           client_reviewed_by_member_id = null,
           client_reviewed_at = null
       where role_id = $1::uuid`,
      [roleId],
    );
  });
}

export async function settlePendingMembers(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      "update app.campaign_memberships set status='linkedin_only',linkedin_only_at=now(),enrichment_completed_at=now() where role_id=$1::uuid and status='pending_enrichment'",
      [roleId],
    );
  });
}
