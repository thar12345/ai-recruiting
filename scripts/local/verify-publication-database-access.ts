import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import {
  createCampaignPublicationRepository,
  type CampaignPublicationQueryExecutor,
} from "../../packages/database/src/campaign-publication-repository.ts";
import { createDatabase } from "../../packages/database/src/client.ts";
import { cleanUpWithoutOutranking } from "./cleanup-diagnostics.ts";

type Fixture = Readonly<{
  authId: string;
  memberId: string;
  companyId: string;
  roleId: string;
  brainId: string;
  brainVersionId: string;
  campaignId: string;
  versionId: string;
  personIds: readonly string[];
  candidacyIds: readonly string[];
}>;
function connection(url: string, name: string): Client {
  return new Client({
    connectionString: url,
    application_name: name,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}
async function seed(owner: Client, fixtures: Fixture[]): Promise<Fixture> {
  const fixture: Fixture = {
    authId: randomUUID(),
    memberId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    brainId: randomUUID(),
    brainVersionId: randomUUID(),
    campaignId: randomUUID(),
    versionId: randomUUID(),
    personIds: [randomUUID(), randomUUID(), randomUUID()],
    candidacyIds: [randomUUID(), randomUUID(), randomUUID()],
  };
  fixtures.push(fixture);
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      fixture.authId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1::uuid,$2::uuid,$3,'Synthetic publication CPL')",
      [
        fixture.memberId,
        fixture.authId,
        `publication-${fixture.memberId}@example.test`,
      ],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic publication Company',$2,'UTC',$3::uuid)",
      [fixture.companyId, `publication-${fixture.companyId}`, fixture.memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Synthetic publication Role','active','UTC',$3::uuid)",
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [fixture.brainId, fixture.roleId],
    );
    await owner.query(
      "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1::uuid,$2::uuid,1,'human_edit',1,'synthetic-concurrency','{}',$3::uuid)",
      [fixture.brainVersionId, fixture.brainId, fixture.memberId],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$2::uuid,latest_approved_version_id=$2::uuid where id=$1::uuid",
      [fixture.brainId, fixture.brainVersionId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [fixture.campaignId, fixture.companyId, fixture.roleId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1::uuid,$2::uuid,$3::uuid,1,1,$4::uuid,'cpl_edited',repeat('a',64))",
      [
        fixture.versionId,
        fixture.campaignId,
        fixture.companyId,
        fixture.memberId,
      ],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1::uuid,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),($1::uuid,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [fixture.versionId],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2::uuid,client_reviewed_version_id=$2::uuid,client_reviewed_by_member_id=$3::uuid,client_reviewed_at=now() where id=$1::uuid",
      [fixture.campaignId, fixture.versionId, fixture.memberId],
    );
    for (let n = 0; n < fixture.personIds.length; n++) {
      const eventId = randomUUID();
      await owner.query(
        "insert into app.people(id,full_name) values($1::uuid,'Synthetic publication Person')",
        [fixture.personIds[n]],
      );
      await owner.query(
        "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1::uuid,$2::uuid,$3::uuid,'surfaced',$4::uuid,now())",
        [
          fixture.candidacyIds[n],
          fixture.roleId,
          fixture.personIds[n],
          eventId,
        ],
      );
      await owner.query(
        "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1::uuid,$2::uuid,1,$3::uuid,$4::uuid,null,'surfaced','system','publication_fixture',now())",
        [eventId, fixture.candidacyIds[n], fixture.roleId, fixture.companyId],
      );
      const result = await owner.query<{ outcome: string }>(
        "select outcome from private.transition_candidate($1::uuid,'cpl_approved','member',$2::uuid,null,null,null,'review_action',null,null,null,now(),null,null,null)",
        [fixture.candidacyIds[n], fixture.memberId],
      );
      assert.equal(result.rows[0]?.outcome, "transitioned");
    }
    await owner.query("commit");
    await owner.query("set role provena_migrator");
    return fixture;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}
async function clean(
  owner: Client,
  fixtures: readonly Fixture[],
): Promise<void> {
  await owner.query("reset role");
  for (const fixture of fixtures) {
    await owner.query("begin");
    try {
      // Only this lane's complete random-ID synthetic graphs are removed. As in
      // the other foundation lanes, immutable history requires owner cleanup.
      await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "delete from app.idempotency_records where scope='role_brain_edit:' || $1::text or (scope='campaign.save_sequence' and resource_id in(select id from app.campaign_versions where campaign_id=$2::uuid))",
        [fixture.brainId, fixture.campaignId],
      );
      await owner.query(
        "delete from app.audit_events where member_id=$1::uuid",
        [fixture.memberId],
      );
      await owner.query(
        "delete from app.outbox_events where payload_json->>'roleId'=$1::text",
        [fixture.roleId],
      );
      await owner.query(
        "delete from app.campaign_batch_dismissals where batch_id in(select id from app.campaign_publication_batches where campaign_id=$1::uuid)",
        [fixture.campaignId],
      );
      await owner.query(
        "delete from app.contact_safety_checks where role_id=$1::uuid",
        [fixture.roleId],
      );
      await owner.query(
        "delete from app.campaign_memberships where role_id=$1::uuid",
        [fixture.roleId],
      );
      await owner.query(
        "delete from app.campaign_publication_batches where campaign_id=$1::uuid",
        [fixture.campaignId],
      );
      await owner.query(
        "delete from app.candidate_state_events where role_id=$1::uuid",
        [fixture.roleId],
      );
      await owner.query("delete from app.candidacies where role_id=$1::uuid", [
        fixture.roleId,
      ]);
      await owner.query(
        "delete from app.campaign_steps where campaign_version_id in(select id from app.campaign_versions where campaign_id=$1::uuid)",
        [fixture.campaignId],
      );
      await owner.query(
        "delete from app.campaign_versions where campaign_id=$1::uuid",
        [fixture.campaignId],
      );
      await owner.query("delete from app.campaigns where id=$1::uuid", [
        fixture.campaignId,
      ]);
      await owner.query(
        "delete from app.role_brain_items where role_brain_version_id in(select id from app.role_brain_versions where role_brain_id=$1::uuid)",
        [fixture.brainId],
      );
      await owner.query(
        "delete from app.role_brain_versions where role_brain_id=$1::uuid",
        [fixture.brainId],
      );
      await owner.query("delete from app.role_brains where id=$1::uuid", [
        fixture.brainId,
      ]);
      await owner.query("delete from app.strategies where role_id=$1::uuid", [
        fixture.roleId,
      ]);
      await owner.query("delete from app.roles where id=$1::uuid", [
        fixture.roleId,
      ]);
      await owner.query(
        "delete from app.suppression_events where suppression_id in(select id from app.company_suppressions where company_id=$1::uuid)",
        [fixture.companyId],
      );
      await owner.query(
        "delete from app.company_suppression_identifiers where company_id=$1::uuid",
        [fixture.companyId],
      );
      await owner.query(
        "delete from app.company_suppressions where company_id=$1::uuid",
        [fixture.companyId],
      );
      await owner.query(
        "delete from app.contact_safety_subjects where company_id=$1::uuid",
        [fixture.companyId],
      );
      await owner.query(
        "delete from app.person_identifiers where person_id=any($1::uuid[])",
        [fixture.personIds],
      );
      await owner.query(
        "delete from app.contact_methods where person_id=any($1::uuid[])",
        [fixture.personIds],
      );
      await owner.query("delete from app.people where id=any($1::uuid[])", [
        fixture.personIds,
      ]);
      await owner.query("delete from app.companies where id=$1::uuid", [
        fixture.companyId,
      ]);
      await owner.query("delete from app.members where id=$1::uuid", [
        fixture.memberId,
      ]);
      await owner.query("reset role");
      await owner.query("delete from auth.users where id=$1::uuid", [
        fixture.authId,
      ]);
      await owner.query("commit");
      assert.equal(
        (
          await owner.query<{ count: string }>(
            "select count(*)::text from app.roles where id=$1::uuid",
            [fixture.roleId],
          )
        ).rows[0]?.count,
        "0",
      );
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  }
}

/**
 * Asserts the rows whose survival is not this lane's problem but the next run's.
 *
 * `apps/web/e2e/local-auth-runtime.ts` refuses every browser session while an
 * unexpected Member exists, so one left behind here fails eleven browser tests
 * before their first assertion, naming neither this lane nor this fixture.
 * `clean` asserts its Roles are gone and has never asserted its Members were,
 * so a cleanup that fails partway is silent exactly where it is most expensive.
 */
async function requireFixturesAbsent(
  owner: Client,
  fixtures: readonly Fixture[],
): Promise<void> {
  await owner.query("reset role");
  const users = await owner.query<{ readonly count: string }>(
    "select count(*)::text as count from auth.users where id=any($1::uuid[])",
    [fixtures.map((fixture) => fixture.authId)],
  );
  await owner.query("set role provena_migrator");
  const members = await owner.query<{ readonly count: string }>(
    "select count(*)::text as count from app.members where id=any($1::uuid[])",
    [fixtures.map((fixture) => fixture.memberId)],
  );
  await owner.query("reset role");
  assert.equal(
    members.rows[0]?.count,
    "0",
    "publication fixture Members survived cleanup",
  );
  assert.equal(
    users.rows[0]?.count,
    "0",
    "publication fixture auth users survived cleanup",
  );
}
async function publish(
  client: Client,
  fixture: Fixture,
  ids: readonly string[],
  key = randomUUID(),
): Promise<{
  outcome: string;
  batch_id: string | null;
  published_count: number | null;
}> {
  const result = await client.query<{
    outcome: string;
    batch_id: string | null;
    published_count: number | null;
  }>(
    "select outcome,batch_id,published_count from private.publish_campaign_members($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5::text,$6::uuid)",
    [fixture.memberId, fixture.authId, fixture.roleId, ids, key, randomUUID()],
  );
  const row = result.rows[0];
  assert.ok(row);
  return row;
}
async function pid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  assert.ok(value);
  return value;
}
async function requireBlocked(owner: Client, targetPid: number): Promise<void> {
  const until = Date.now() + 5_000;
  while (Date.now() < until) {
    const result = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1))>0 as blocked",
      [targetPid],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    "Publication concurrency did not reach the expected database lock.",
  );
}
const steps = [
  {
    dayOffset: 0,
    subject: "Changed synthetic subject",
    body: "<p>Changed synthetic copy.</p>",
    variables: [],
  },
  {
    dayOffset: 3,
    subject: null,
    body: "<p>Changed follow-up.</p>",
    variables: [],
  },
];
const brainSections = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
];
const brainSnapshot = brainSections.map((section, index) => ({
  section,
  coverage: index === 0 ? "covered" : "not_covered",
  items:
    index === 0
      ? [
          {
            displayText: "Synthetic changed criterion",
            evidenceExemptionReason: "Synthetic fixture evidence",
            evidenceLineIds: [],
            sourceItemId: null,
          },
        ]
      : [],
}));
type Gate = "sequence" | "review" | "brain" | "archive" | "suppression";
async function gateWrite(
  client: Client,
  fixture: Fixture,
  gate: Gate,
): Promise<void> {
  let result;
  switch (gate) {
    case "sequence":
      result = await client.query<{ outcome: string }>(
        "select outcome from private.save_campaign_sequence($1::uuid,$2::uuid,$3::uuid,0,$4::uuid,$5::jsonb,'cpl_edited',null,null,$6::text,$7::uuid)",
        [
          fixture.memberId,
          fixture.authId,
          fixture.roleId,
          fixture.versionId,
          JSON.stringify(steps),
          randomUUID(),
          randomUUID(),
        ],
      );
      assert.equal(result.rows[0]?.outcome, "saved");
      return;
    case "review":
      result = await client.query<{ outcome: string }>(
        "select outcome from private.set_campaign_client_review($1::uuid,$2::uuid,$3::uuid,0,$4::uuid,false,$5::uuid)",
        [
          fixture.memberId,
          fixture.authId,
          fixture.roleId,
          fixture.versionId,
          randomUUID(),
        ],
      );
      assert.equal(result.rows[0]?.outcome, "withdrawn");
      return;
    case "brain":
      result = await client.query<{ outcome: string }>(
        "select outcome from private.edit_role_brain($1::uuid,$2::uuid,$3::uuid,0,$4::uuid,$5::jsonb,$6::uuid,$7::uuid)",
        [
          fixture.memberId,
          fixture.authId,
          fixture.roleId,
          fixture.brainVersionId,
          JSON.stringify(brainSnapshot),
          randomUUID(),
          randomUUID(),
        ],
      );
      assert.equal(result.rows[0]?.outcome, "created");
      return;
    case "archive":
      await client.query(
        "update app.roles set status='archived', archived_at=now() where id=$1::uuid",
        [fixture.roleId],
      );
      return;
    case "suppression":
      result = await client.query<{ outcome: string }>(
        "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic subject','manual','manual',$4::jsonb,now(),$5::uuid)",
        [
          fixture.memberId,
          fixture.authId,
          fixture.companyId,
          JSON.stringify([
            {
              kind: "linkedin_url",
              rawValue: `linkedin.com/in/pub-${fixture.personIds[0]}`,
              normalizedValue: `linkedin.com/in/pub-${fixture.personIds[0]}`,
            },
          ]),
          randomUUID(),
        ],
      );
      assert.equal(result.rows[0]?.outcome, "created");
  }
}

/** Called only after the existing worker-foundation local-target preflight. */
export async function verifyPublicationDatabaseAccess(
  ownerUrl: string,
  webUrl: string,
): Promise<void> {
  const owner = connection(ownerUrl, "provena_publication_verify_owner");
  const first = connection(webUrl, "provena_publication_verify_first");
  const second = connection(webUrl, "provena_publication_verify_second");
  const writer = connection(ownerUrl, "provena_publication_verify_writer");
  const fixtures: Fixture[] = [];
  let scenario = "initialization";
  let failureInFlight = false;
  try {
    const connections = await Promise.allSettled([
      owner.connect(),
      first.connect(),
      second.connect(),
      writer.connect(),
    ]);
    const failed = connections.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    await writer.query("set role provena_migrator");
    const firstPid = await pid(first);
    const secondPid = await pid(second);
    const writerPid = await pid(writer);
    scenario = "same-key replay";
    let fixture = await seed(owner, fixtures);
    let key = randomUUID();
    let results = await Promise.all([
      publish(first, fixture, fixture.candidacyIds, key),
      publish(second, fixture, [...fixture.candidacyIds].reverse(), key),
    ]);
    assert.deepEqual(results.map((result) => result.outcome).sort(), [
      "published",
      "replayed",
    ]);
    assert.equal(results[0]?.batch_id, results[1]?.batch_id);
    scenario = "different-key overlap";
    fixture = await seed(owner, fixtures);
    results = await Promise.all([
      publish(first, fixture, fixture.candidacyIds.slice(0, 2)),
      publish(second, fixture, fixture.candidacyIds.slice(1)),
    ]);
    assert.deepEqual(
      results.map((result) => result.published_count).sort(),
      [1, 2],
    );
    scenario = "same-key different selection";
    fixture = await seed(owner, fixtures);
    key = randomUUID();
    results = await Promise.all([
      publish(first, fixture, fixture.candidacyIds.slice(0, 1), key),
      publish(second, fixture, fixture.candidacyIds.slice(1), key),
    ]);
    assert.deepEqual(results.map((result) => result.outcome).sort(), [
      "idempotency_conflict",
      "published",
    ]);
    for (const gate of [
      "sequence",
      "review",
      "brain",
      "archive",
      "suppression",
    ] as const) {
      for (const publisherFirst of [false, true]) {
        scenario = `${gate}: ${publisherFirst ? "publication" : "mutation"} first`;
        fixture = await seed(owner, fixtures);
        await owner.query(
          "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2,$3,now(),now())",
          [
            fixture.personIds[0],
            `https://www.linkedin.com/in/pub-${fixture.personIds[0]}/?source=fixture`,
            `legacy-${fixture.personIds[0]}`,
          ],
        );
        await writer.query("begin");
        await first.query("begin");
        let writePromise: Promise<void> | undefined;
        let publicationPromise: ReturnType<typeof publish> | undefined;
        try {
          if (publisherFirst) {
            assert.equal(
              (await publish(first, fixture, fixture.candidacyIds.slice(0, 1)))
                .outcome,
              "published",
            );
            writePromise = gateWrite(writer, fixture, gate);
            void writePromise.catch(() => undefined);
            await requireBlocked(owner, writerPid);
            await first.query("commit");
            await writePromise;
            await writer.query("commit");
            assert.equal(
              (
                await owner.query<{ count: string }>(
                  "select count(*)::text from app.campaign_publication_batches where campaign_id=$1::uuid",
                  [fixture.campaignId],
                )
              ).rows[0]?.count,
              "1",
            );
            if (gate === "suppression")
              assert.equal(
                (
                  await owner.query<{ blocked_reason: string }>(
                    "select blocked_reason from app.campaign_memberships where campaign_id=$1::uuid",
                    [fixture.campaignId],
                  )
                ).rows[0]?.blocked_reason,
                "suppressed",
              );
          } else {
            await gateWrite(writer, fixture, gate);
            publicationPromise = publish(
              first,
              fixture,
              fixture.candidacyIds.slice(0, 1),
            );
            void publicationPromise.catch(() => undefined);
            await requireBlocked(owner, firstPid);
            await writer.query("commit");
            const expected =
              gate === "brain"
                ? "role_brain_not_approved"
                : gate === "archive"
                  ? "role_not_found"
                  : gate === "suppression"
                    ? "nothing_published"
                    : "client_review_required";
            assert.equal((await publicationPromise).outcome, expected);
            await first.query("commit");
          }
        } finally {
          await Promise.allSettled([
            writer.query("rollback"),
            first.query("rollback"),
          ]);
          await Promise.allSettled([writePromise, publicationPromise]);
        }
      }
    }
    for (const transport of ["direct", "prisma"] as const) {
      scenario = `discovered Person set changes: ${transport}`;
      const prismaDatabase =
        transport === "prisma"
          ? createDatabase(webUrl, { runtime: "web" })
          : null;
      fixture = await seed(owner, fixtures);
      const newPersonId = randomUUID();
      fixtures[fixtures.length - 1] = {
        ...fixture,
        personIds: [...fixture.personIds, newPersonId],
      };
      await owner.query(
        "insert into app.people(id,full_name) values($1::uuid,'Synthetic changed identity Person')",
        [newPersonId],
      );
      await writer.query("begin");
      await writer.query(
        "select id from app.people where id=any($1::uuid[]) order by id for no key update",
        [[fixture.personIds[0], newPersonId]],
      );
      let attempts = 0;
      const retrying = createCampaignPublicationRepository(
        async (sql, ...values) => {
          attempts += 1;
          const text = sql.reduce(
            (text, part, index) =>
              text + (index === 0 ? "" : `$${index}`) + part,
            "",
          );
          return (await second.query(text, [...values])).rows;
        },
        () => new Error("Synthetic publication adapter failure"),
      );
      const retryPromise = (prismaDatabase ?? retrying).publishCampaignMembers({
        actorMemberId: fixture.memberId,
        actorAuthUserId: fixture.authId,
        roleId: fixture.roleId,
        candidacyIds: fixture.candidacyIds.slice(0, 1),
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      });
      void retryPromise.catch(() => undefined);
      try {
        if (transport === "direct") await requireBlocked(owner, secondPid);
        else {
          const deadline = Date.now() + 5000;
          let blocked = false;
          while (Date.now() < deadline) {
            const result = await owner.query<{ blocked: boolean }>(
              "select exists(select 1 from pg_catalog.pg_stat_activity where $1::integer=any(pg_catalog.pg_blocking_pids(pid))) as blocked",
              [writerPid],
            );
            if (result.rows[0]?.blocked) {
              blocked = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          assert.ok(
            blocked,
            "Prisma publication reached the locked Person before reassignment",
          );
        }
        await writer.query(
          "update app.candidacies set person_id=$2::uuid where id=$1::uuid",
          [fixture.candidacyIds[0], newPersonId],
        );
        await writer.query("commit");
        assert.equal((await retryPromise).outcome, "published");
        if (transport === "direct") assert.equal(attempts, 2);
        assert.equal(
          (
            await owner.query<{ person_id: string }>(
              "select person_id from app.campaign_memberships where candidacy_id=$1::uuid",
              [fixture.candidacyIds[0]],
            )
          ).rows[0]?.person_id,
          newPersonId,
        );
      } finally {
        await writer.query("rollback");
        await Promise.allSettled([retryPromise]);
        await prismaDatabase?.close();
      }
    }

    scenario = "crossed Company suppression with overlapping global Persons";
    const crossed = [await seed(owner, fixtures), await seed(owner, fixtures)];
    const sharedProfile = `linkedin.com/in/crossed-${randomUUID()}`;
    for (const item of crossed) {
      for (const personId of item.personIds.slice(0, 2))
        await owner.query(
          "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2,$3,now(),now())",
          [
            personId,
            `https://www.${sharedProfile}/?fixture=true`,
            `legacy-${personId}`,
          ],
        );
      assert.equal(
        (await publish(first, item, item.candidacyIds.slice(0, 2)))
          .published_count,
        2,
      );
    }
    const crossResults = await Promise.all(
      crossed.map((item, index) =>
        (index === 0 ? first : second).query<{ outcome: string }>(
          "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic shared subject','manual','manual',$4::jsonb,now(),$5::uuid)",
          [
            item.memberId,
            item.authId,
            item.companyId,
            JSON.stringify([
              {
                kind: "linkedin_url",
                rawValue: sharedProfile,
                normalizedValue: sharedProfile,
              },
            ]),
            randomUUID(),
          ],
        ),
      ),
    );
    assert.ok(
      crossResults.every((result) => result.rows[0]?.outcome === "created"),
    );
    for (const item of crossed)
      assert.equal(
        (
          await owner.query<{ count: string }>(
            "select count(*)::text from app.campaign_memberships where campaign_id=$1::uuid and blocked_reason='suppressed'",
            [item.campaignId],
          )
        ).rows[0]?.count,
        "2",
      );

    scenario = "one read-only snapshot and failed optional reader";
    fixture = await seed(owner, fixtures);
    const snapshotPublication = await publish(
      first,
      fixture,
      fixture.candidacyIds.slice(0, 1),
    );
    assert.equal(snapshotPublication.outcome, "published");
    let readOnlyRefused = false;
    let capturedHandle: CampaignPublicationQueryExecutor | undefined;
    let laterReaderObserved = false;
    const snapshotFixture = fixture;
    const database = createDatabase(webUrl, {
      runtime: "web",
      campaignMembersReaders: {
        enrichment: (execute) => ({
          loadEnrichmentMemberFacets: async () => {
            capturedHandle = execute;
            await owner.query(
              "update app.campaign_memberships set status='blocked',blocked_reason='send_check_blocked' where campaign_id=$1::uuid",
              [snapshotFixture.campaignId],
            );
            // A real protected mutation is refused by this read-only transaction;
            // the next optional reader must survive its savepoint rollback.
            try {
              await execute`select private.dismiss_publication_batch_summary(${snapshotFixture.memberId}::uuid,
            ${snapshotFixture.authId}::uuid,${snapshotPublication.batch_id}::uuid)`;
            } catch (error) {
              assert.ok(
                typeof error === "object" && error !== null && "meta" in error,
              );
              const meta = error.meta;
              assert.ok(
                typeof meta === "object" &&
                  meta !== null &&
                  "driverAdapterError" in meta,
              );
              const adapter = meta.driverAdapterError;
              assert.ok(
                typeof adapter === "object" &&
                  adapter !== null &&
                  "cause" in adapter,
              );
              const cause = adapter.cause;
              assert.ok(
                typeof cause === "object" &&
                  cause !== null &&
                  "originalCode" in cause,
              );
              assert.equal(cause.originalCode, "25006");
              readOnlyRefused = true;
              throw error;
            }
            throw new Error(
              "The snapshot unexpectedly accepted a protected mutation.",
            );
          },
        }),
        sending: (execute) => ({
          loadMemberSendingFacets: async () => {
            assert.equal(execute, capturedHandle);
            const rows =
              await execute`select current_setting('transaction_isolation') as isolation, current_setting('transaction_read_only') as read_only`;
            assert.deepEqual(rows, [
              { isolation: "repeatable read", read_only: "on" },
            ]);
            const observed =
              await execute`select summary_json->'statusCounts'->>'pending_enrichment' as pending
          from private.load_campaign_members(${snapshotFixture.memberId}::uuid,${snapshotFixture.authId}::uuid,${snapshotFixture.roleId}::uuid,0,50)
          where summary_json is not null`;
            assert.deepEqual(observed, [{ pending: "1" }]);
            laterReaderObserved = true;
            return { kind: "unavailable" };
          },
        }),
      },
    });
    try {
      const snapshot = await database.loadCampaignMembersSnapshot({
        actorMemberId: fixture.memberId,
        actorAuthUserId: fixture.authId,
        roleId: fixture.roleId,
        offset: 0,
        limit: 50,
      });
      assert.equal(snapshot.outcome, "loaded");
      if (snapshot.outcome !== "loaded")
        throw new Error("Snapshot unavailable");
      assert.equal(
        snapshot.snapshot.base.summary.statusCounts.pending_enrichment,
        1,
      );
      assert.equal(snapshot.snapshot.batches.kind, "available");
      if (snapshot.snapshot.batches.kind === "available")
        assert.equal(
          snapshot.snapshot.batches.value[0]?.statusCounts.pending_enrichment,
          1,
        );
      assert.equal(snapshot.snapshot.enrichment.kind, "unavailable");
      assert.ok(laterReaderObserved);
      assert.ok(readOnlyRefused);
      assert.equal(snapshot.snapshot.buckets.still_finding, 1);
    } finally {
      await database.close();
    }
    const fresh = createDatabase(webUrl, { runtime: "web" });
    try {
      const snapshot = await fresh.loadCampaignMembersSnapshot({
        actorMemberId: fixture.memberId,
        actorAuthUserId: fixture.authId,
        roleId: fixture.roleId,
        offset: 0,
        limit: 50,
      });
      assert.equal(snapshot.outcome, "loaded");
      if (snapshot.outcome === "loaded")
        assert.equal(snapshot.snapshot.buckets.blocked, 1);
    } finally {
      await fresh.close();
    }

    for (const code of ["40001", "40P01"] as const) {
      scenario = `whole snapshot retries actual Prisma ${code}`;
      const retryFixture = await seed(owner, fixtures);
      await publish(first, retryFixture, retryFixture.candidacyIds.slice(0, 1));
      const handles: CampaignPublicationQueryExecutor[] = [];
      let sendingReads = 0;
      const retryingRead = createDatabase(webUrl, {
        runtime: "web",
        campaignMembersReaders: {
          enrichment: (execute) => ({
            loadEnrichmentMemberFacets: async () => {
              handles.push(execute);
              if (handles.length === 1) {
                await owner.query(
                  "update app.campaign_memberships set status='blocked',blocked_reason='send_check_blocked' where campaign_id=$1::uuid",
                  [retryFixture.campaignId],
                );
                // No schema object or provider is created: this statement only
                // raises the exact rollback code through the real Prisma driver.
                if (code === "40001")
                  await execute`do $retry$ begin raise exception using errcode='40001',message='Synthetic read retry'; end $retry$`;
                else
                  await execute`do $retry$ begin raise exception using errcode='40P01',message='Synthetic read retry'; end $retry$`;
              }
              return { kind: "unavailable" };
            },
          }),
          sending: () => ({
            loadMemberSendingFacets: async () => {
              sendingReads += 1;
              return { kind: "unavailable" };
            },
          }),
        },
      });
      try {
        const result = await retryingRead.loadCampaignMembersSnapshot({
          actorMemberId: retryFixture.memberId,
          actorAuthUserId: retryFixture.authId,
          roleId: retryFixture.roleId,
          offset: 0,
          limit: 50,
        });
        assert.equal(result.outcome, "loaded");
        if (result.outcome !== "loaded")
          throw new Error("Retried snapshot unavailable");
        assert.equal(result.snapshot.base.summary.statusCounts.blocked, 1);
        assert.equal(
          result.snapshot.base.summary.statusCounts.pending_enrichment,
          0,
        );
        assert.equal(result.snapshot.buckets.blocked, 1);
        assert.equal(handles.length, 2);
        assert.notEqual(handles[0], handles[1]);
        assert.equal(sendingReads, 1);
      } finally {
        await retryingRead.close();
      }
    }
  } catch (error) {
    failureInFlight = true;
    console.error(`Publication database scenario failed: ${scenario}.`);
    throw error;
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
      writer.query("rollback"),
    ]);
    await cleanUpWithoutOutranking(
      async () => {
        try {
          if (fixtures.length > 0) {
            await clean(owner, fixtures);
            await requireFixturesAbsent(owner, fixtures);
          }
        } finally {
          await Promise.all([
            owner.end(),
            first.end(),
            second.end(),
            writer.end(),
          ]);
        }
      },
      {
        failureInFlight,
        report: (described) =>
          console.error(
            `Publication database cleanup failed after ${scenario}: ${described}.`,
          ),
      },
    );
  }
}
