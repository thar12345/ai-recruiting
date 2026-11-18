// Disposable-local race verifier for the protected Candidate Review decisions,
// including the D4 path over a row stored as skipped.
// The fixture is deliberately sourced through production ingestion functions.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localWebDatabaseUrl } from "./environment.js";

const url = resolveLocalDatabaseConnectionUrl();
const makeClient = (name: string, connectionString: string = url) =>
  new Client({
    application_name: name,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
type Fixture = {
  auth: [string, string];
  members: [string, string];
  company: string;
  role: string;
  run: string;
  strategy: string;
  results: string[];
  candidacies: string[];
  profiles: string[];
};

async function setup(db: Client): Promise<Fixture> {
  const auth: [string, string] = [randomUUID(), randomUUID()],
    members: [string, string] = [randomUUID(), randomUUID()];
  const company = randomUUID(),
    role = randomUUID(),
    brain = randomUUID(),
    brainVersion = randomUUID(),
    strategyId = randomUUID(),
    strategy = randomUUID();
  await db.query("begin");
  try {
    await db.query("insert into auth.users(id) values($1),($2)", auth);
    await db.query("set local role provena_migrator");
    await db.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1,$2,$3,'Race A'),($4,$5,$6,'Race B')",
      [
        members[0],
        auth[0],
        `${members[0]}@example.test`,
        members[1],
        auth[1],
        `${members[1]}@example.test`,
      ],
    );
    await db.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1,'Review race',$2,'UTC',$3)",
      [company, `review-race-${company}`, members[0]],
    );
    await db.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'Review race','active','UTC',$3)",
      [role, company, members[0]],
    );
    await db.query("insert into app.role_brains(id,role_id) values($1,$2)", [
      brain,
      role,
    ]);
    await db.query(
      "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1,$2,1,'human_edit',1,$3,'{}',$4)",
      [brainVersion, brain, randomUUID(), members[0]],
    );
    await db.query(
      "update app.role_brains set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [brain, brainVersion],
    );
    await db.query("insert into app.strategies(id,role_id) values($1,$2)", [
      strategyId,
      role,
    ]);
    await db.query(
      `insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id)
    values($1,$2,1,'human_edit',$3,'{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}','All','None','race',$4)`,
      [strategy, strategyId, brainVersion, members[0]],
    );
    await db.query(
      "update app.strategies set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [strategyId, strategy],
    );
    const request = await db.query<{ job_id: string; run_id: string }>(
      "select job_id,run_id from private.request_sourcing_run($1,$2,$3,$4,null,300,null,$5,$6)",
      [
        members[0],
        auth[0],
        role,
        strategy,
        `race-${randomUUID()}`,
        randomUUID(),
      ],
    );
    const { job_id: job, run_id: run } = request.rows[0]!;
    const claim = await db.query<{ claim_token: string }>(
      "select claim_token from private.claim_sourcing_run($1)",
      [job],
    );
    const people = Array.from({ length: 16 }, (_, i) => ({
      providerRank: i + 1,
      providerPersonId: `race-${randomUUID()}`,
      linkedinUrl: `https://www.linkedin.com/in/${randomUUID()}`,
      firstName: "Race",
      lastName: String(i + 1),
      fullName: `Race ${i + 1}`,
      headline: "Engineer",
      currentTitle: "Engineer",
      currentCompanyName: "Fixture",
      photoUrl: null,
      profileJson: {
        schemaVersion: 2,
        fullName: `Race ${i + 1}`,
        location: "Toronto",
        linkedinUrl: `https://www.linkedin.com/in/${randomUUID()}`,
        photoUrl: null,
        currentEmployment: [],
        pastEmployment: [],
        schools: [],
      },
      contentChecksum: randomUUID(),
      matchRank: i + 1,
      matchScore: 100 - i,
      signalScores: {
        schemaVersion: 1,
        criteria: [],
        judgementPending: 0,
        facts: {
          tenure: { averageMonths: null, currentMonths: null, employers: 0 },
          trajectory: { label: "unknown", promotions: 0, spanMonths: null },
        },
      },
    }));
    await db.query(
      "select outcome from private.persist_sourcing_run_chunk($1,$2,$3::jsonb)",
      [job, claim.rows[0]!.claim_token, JSON.stringify(people)],
    );
    await db.query(
      "select outcome from private.complete_sourcing_run($1,$2,16,16,null)",
      [job, claim.rows[0]!.claim_token],
    );
    const rows = await db.query<{
      id: string;
      candidacy_id: string;
      profile_snapshot_id: string;
    }>(
      "select id,candidacy_id,profile_snapshot_id from app.sourcing_run_results where sourcing_run_id=$1 order by match_rank",
      [run],
    );
    const fixture = {
      auth,
      members,
      company,
      role,
      run,
      strategy,
      results: rows.rows.map((x) => x.id),
      candidacies: rows.rows.map((x) => x.candidacy_id),
      profiles: rows.rows.map((x) => x.profile_snapshot_id),
    };
    await db.query("commit");
    return fixture;
  } catch (error) {
    await db.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function reject(
  db: Client,
  f: Fixture,
  i: number,
  actor = 0,
  key = randomUUID(),
  code = "too_senior",
  expectedDisposition = "pending",
) {
  return db.query<{ outcome: string }>(
    "select outcome from private.reject_reviewed_candidate($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,'standard',$12,1,null,null,null)",
    [
      f.members[actor],
      f.auth[actor],
      f.role,
      f.run,
      f.results[i],
      f.candidacies[i],
      f.profiles[i],
      f.strategy,
      expectedDisposition,
      key,
      randomUUID(),
      code,
    ],
  );
}

async function approve(
  db: Client,
  f: Fixture,
  i: number,
  actor = 0,
  key = randomUUID(),
  expectedDisposition = "pending",
) {
  return db.query<{ outcome: string }>(
    "select outcome from private.approve_reviewed_candidate($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,null,array['strong_trajectory'],2,null,null)",
    [
      f.members[actor],
      f.auth[actor],
      f.role,
      f.run,
      f.results[i],
      f.candidacies[i],
      f.profiles[i],
      f.strategy,
      expectedDisposition,
      key,
      randomUUID(),
    ],
  );
}

type Decision = { action: string; lock: string };

async function currentDecision(
  owner: Client,
  f: Fixture,
  i: number,
): Promise<Decision> {
  const result = await owner.query<{ action: string; lock: string }>(
    `select ca.lock_version::text lock,
      (select ra.id::text from app.review_actions ra
        where ra.candidacy_id=ca.id and ra.action in ('approve','reject')
          and not exists (select 1 from app.review_actions s where s.supersedes_review_action_id=ra.id)) action
     from app.candidacies ca where ca.id=$1`,
    [f.candidacies[i]],
  );
  return result.rows[0]!;
}

async function switchToApproved(
  db: Client,
  f: Fixture,
  i: number,
  current: Decision,
  actor = 0,
  key = randomUUID(),
) {
  return db.query<{ outcome: string }>(
    "select outcome from private.switch_reviewed_candidate_to_approved($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,null,array['strong_trajectory'],2,null,null)",
    [
      f.members[actor],
      f.auth[actor],
      f.role,
      f.run,
      f.results[i],
      f.candidacies[i],
      f.profiles[i],
      f.strategy,
      current.lock,
      current.action,
      key,
      randomUUID(),
    ],
  );
}

async function switchToRejected(
  db: Client,
  f: Fixture,
  i: number,
  current: Decision,
  actor = 0,
  key = randomUUID(),
) {
  return db.query<{ outcome: string }>(
    "select outcome from private.switch_reviewed_candidate_to_rejected($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'standard','too_senior',1,null,null,null,null,null)",
    [
      f.members[actor],
      f.auth[actor],
      f.role,
      f.run,
      f.results[i],
      f.candidacies[i],
      f.profiles[i],
      f.strategy,
      current.lock,
      current.action,
      key,
      randomUUID(),
    ],
  );
}

async function publish(db: Client, f: Fixture, i: number) {
  return db.query<{ outcome: string; published_count: number | null }>(
    "select outcome,published_count from private.publish_campaign_members($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5::text,$6::uuid)",
    [
      f.members[0],
      f.auth[0],
      f.role,
      [f.candidacies[i]],
      randomUUID(),
      randomUUID(),
    ],
  );
}

async function requireBlockedBy(
  observer: Client,
  blocked: number,
  blocker: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ blocked: boolean }>(
      "select $1::integer=any(pg_catalog.pg_blocking_pids($2::integer)) as blocked",
      [blocker, blocked],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("expected database lock wait was not observed");
}

async function main(): Promise<void> {
  if (!process.argv.includes("--confirm-disposable-local"))
    throw new Error("Pass --confirm-disposable-local.");
  const owner = makeClient("candidate_review_race_owner"),
    a = makeClient("candidate_review_race_a", localWebDatabaseUrl),
    b = makeClient("candidate_review_race_b", localWebDatabaseUrl);
  await Promise.all([owner.connect(), a.connect(), b.connect()]);
  let fixture: Fixture | undefined;
  try {
    fixture = await setup(owner);
    await owner.query("set role provena_migrator");
    const ownerPid = (
      await owner.query<{ pid: number }>("select pg_backend_pid() pid")
    ).rows[0]!.pid;
    const aPid = (await a.query<{ pid: number }>("select pg_backend_pid() pid"))
      .rows[0]!.pid;
    const bPid = (await b.query<{ pid: number }>("select pg_backend_pid() pid"))
      .rows[0]!.pid;
    const key = randomUUID();
    await a.query("begin");
    const firstSame = await approve(a, fixture, 0, 0, key);
    const secondSame = approve(b, fixture, 0, 0, key);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    const same = [firstSame, await secondSame];
    if (
      same
        .map((x) => x.rows[0]?.outcome)
        .sort()
        .join() !== "approved,replayed"
    )
      throw new Error("same-key race failed");
    await a.query("begin");
    const firstReviewer = await approve(a, fixture, 1, 0);
    const secondReviewer = approve(b, fixture, 1, 1);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    const reviewers = [firstReviewer, await secondReviewer];
    if (
      reviewers
        .map((x) => x.rows[0]?.outcome)
        .sort()
        .join() !== "approved,state_conflict"
    )
      throw new Error("different-reviewer race failed");
    await owner.query("begin");
    await owner.query(
      "update app.roles set status='archived',archived_at=now() where id=$1",
      [fixture.role],
    );
    const revoked = approve(a, fixture, 2);
    await requireBlockedBy(owner, aPid, ownerPid);
    await owner.query("commit");
    if ((await revoked).rows[0]?.outcome !== "role_inactive")
      throw new Error("role revocation race failed");
    await owner.query("set role provena_migrator");
    await owner.query(
      "update app.roles set status='active',archived_at=null where id=$1",
      [fixture.role],
    );
    await owner.query("begin");
    await owner.query(
      "select id from app.people where id=(select person_id from app.candidacies where id=$1) for update",
      [fixture.candidacies[3]],
    );
    const suppressed = approve(a, fixture, 3);
    await requireBlockedBy(owner, aPid, ownerPid);
    await owner.query(
      "insert into app.company_suppressions(company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id) select $1,person_id,'client_dnc','cpl_manual',true,'member',$2 from app.candidacies where id=$3",
      [fixture.company, fixture.members[0], fixture.candidacies[3]],
    );
    await owner.query("commit");
    if ((await suppressed).rows[0]?.outcome !== "suppressed")
      throw new Error("suppression race failed");

    await a.query("begin");
    const approveWins = await approve(a, fixture, 4);
    const rejectLoses = reject(b, fixture, 4, 1);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [approveWins.rows[0]?.outcome, (await rejectLoses).rows[0]?.outcome]
        .sort()
        .join() !== "approved,state_conflict"
    )
      throw new Error("approve-versus-reject approve-winner race failed");

    await a.query("begin");
    const rejectWins = await reject(a, fixture, 5);
    const approveLoses = approve(b, fixture, 5, 1);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [rejectWins.rows[0]?.outcome, (await approveLoses).rows[0]?.outcome]
        .sort()
        .join() !== "rejected,state_conflict"
    )
      throw new Error("approve-versus-reject reject-winner race failed");

    const rejectKey = randomUUID();
    await a.query("begin");
    const firstReject = await reject(a, fixture, 6, 0, rejectKey);
    const secondReject = reject(b, fixture, 6, 0, rejectKey);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [firstReject.rows[0]?.outcome, (await secondReject).rows[0]?.outcome]
        .sort()
        .join() !== "rejected,replayed"
    )
      throw new Error("same-key rejection race failed");

    await a.query("begin");
    const firstReason = await reject(
      a,
      fixture,
      7,
      0,
      randomUUID(),
      "too_senior",
    );
    const secondReason = reject(b, fixture, 7, 1, randomUUID(), "too_junior");
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [firstReason.rows[0]?.outcome, (await secondReason).rows[0]?.outcome]
        .sort()
        .join() !== "rejected,state_conflict"
    )
      throw new Error("different-reviewer rejection race failed");

    // D4: a row the retired Skip command left as skipped is decided like a
    // pending one, and the two terminal commands still serialize over it.
    await owner.query("set role provena_migrator");
    await owner.query(
      "update app.sourcing_run_results set review_disposition='skipped',reviewed_at=now() where id=$1",
      [fixture.results[8]],
    );
    await a.query("begin");
    const approveSkipped = await approve(
      a,
      fixture,
      8,
      0,
      randomUUID(),
      "skipped",
    );
    const rejectSkipped = reject(
      b,
      fixture,
      8,
      1,
      randomUUID(),
      "too_senior",
      "skipped",
    );
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [approveSkipped.rows[0]?.outcome, (await rejectSkipped).rows[0]?.outcome]
        .sort()
        .join() !== "approved,state_conflict"
    )
      throw new Error("stored-skipped Approve-versus-Reject race failed");

    const residue = await owner.query<{
      feedback_count: string;
      orphan_count: string;
      skip_count: string;
      terminal_count: string;
      terminal_lineage_count: string;
      losing_action_count: string;
    }>(
      `select
        (select count(*)::text from app.feedback_events where role_id=$1 and kind='cpl_rejection') feedback_count,
        (select count(*)::text from app.feedback_events f left join app.review_actions r on r.feedback_event_id=f.id where f.role_id=$1 and f.kind='cpl_rejection' and r.id is null) orphan_count,
        (select count(*)::text from app.review_actions where sourcing_run_result_id=any($2::uuid[]) and action='skip') skip_count,
        (select count(*)::text from app.review_actions where sourcing_run_result_id=any($2::uuid[]) and action in ('approve','reject')) terminal_count,
        (select count(*)::text
          from app.review_actions r
          join app.sourcing_run_results rr on rr.id=r.sourcing_run_result_id
          join app.candidate_state_events e on e.source_type='review_action' and e.source_id=r.id
          left join app.feedback_events f on f.id=r.feedback_event_id
          where rr.id=any($2::uuid[]) and r.action in ('approve','reject')
            and r.actor_member_id=$3 and e.actor_member_id=r.actor_member_id
            and e.actor_kind='member' and e.candidacy_id=r.candidacy_id
            and e.role_id=$1 and e.occurred_at=r.occurred_at
            and e.from_state='surfaced'
            and e.to_state::text=case r.action when 'approve' then 'cpl_approved' else 'cpl_rejected' end
            and rr.review_disposition::text=case r.action when 'approve' then 'approved' else 'rejected' end
            and e.metadata_json->>'sourcingRunResultId'=rr.id::text
            and e.metadata_json->>'profileSnapshotId'=rr.profile_snapshot_id::text
            and e.metadata_json->>'strategyVersionId'=rr.strategy_version_id::text
            and f.actor_member_id=r.actor_member_id and f.candidacy_id=r.candidacy_id
            and f.source_type='review_action' and f.source_id=r.id
            and f.occurred_at=r.occurred_at
            and (r.action='approve' and f.kind='cpl_approval' or r.action='reject'
              and f.kind='cpl_rejection' and e.metadata_json->>'feedbackEventId'=f.id::text)) terminal_lineage_count,
        (select count(*)::text from app.review_actions where sourcing_run_result_id=any($2::uuid[]) and actor_member_id=$4) losing_action_count`,
      [fixture.role, fixture.results, fixture.members[0], fixture.members[1]],
    );
    if (
      residue.rows[0]?.feedback_count !== "3" ||
      residue.rows[0]?.orphan_count !== "0" ||
      residue.rows[0]?.skip_count !== "0" ||
      residue.rows[0]?.terminal_count !== "7" ||
      residue.rows[0]?.terminal_lineage_count !== "7" ||
      residue.rows[0]?.losing_action_count !== "0"
    )
      throw new Error("candidate decision race residue check failed");
    // PRO-527: switching a decision between rejected and approved. Results
    // 9 to 14 were not touched by the races above, so the residue counts
    // checked there stay valid and these races check their own.
    for (const index of [9, 10, 11, 12])
      if ((await approve(a, fixture, index, 0)).rows[0]?.outcome !== "approved")
        throw new Error("switch fixture approval failed");
    if ((await reject(a, fixture, 14, 0)).rows[0]?.outcome !== "rejected")
      throw new Error("switch fixture rejection failed");

    // The same key from two sessions switches once and replays once.
    const sameKey = randomUUID();
    const sameCurrent = await currentDecision(owner, fixture, 9);
    await a.query("begin");
    const firstSwitch = await switchToRejected(
      a,
      fixture,
      9,
      sameCurrent,
      0,
      sameKey,
    );
    const secondSwitch = switchToRejected(
      b,
      fixture,
      9,
      sameCurrent,
      0,
      sameKey,
    );
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [firstSwitch.rows[0]?.outcome, (await secondSwitch).rows[0]?.outcome]
        .sort()
        .join() !== "rejected,replayed"
    )
      throw new Error("same-key switch race failed");

    // Two Members switch the same rejected candidate: one wins, the other is
    // fenced out by the decision it saw.
    const rejectedCurrent = await currentDecision(owner, fixture, 14);
    await a.query("begin");
    const firstMember = await switchToApproved(
      a,
      fixture,
      14,
      rejectedCurrent,
      0,
    );
    const secondMember = switchToApproved(b, fixture, 14, rejectedCurrent, 1);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [firstMember.rows[0]?.outcome, (await secondMember).rows[0]?.outcome]
        .sort()
        .join() !== "approved,state_conflict"
    )
      throw new Error("two-member switch race failed");

    // A switch and a decide door over the same approved candidate: the
    // decide door finds the Candidacy already decided.
    const decideCurrent = await currentDecision(owner, fixture, 10);
    await a.query("begin");
    const switchWins = await switchToRejected(a, fixture, 10, decideCurrent, 0);
    const decideLoses = reject(b, fixture, 10, 1);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      [switchWins.rows[0]?.outcome, (await decideLoses).rows[0]?.outcome]
        .sort()
        .join() !== "rejected,state_conflict"
    )
      throw new Error("switch-versus-decide race failed");

    // Publishing hands the Candidacy to a campaign. Whichever of publish and
    // a switch to rejected takes the Candidacy first decides the outcome.
    const campaign = randomUUID(),
      campaignVersion = randomUUID();
    await owner.query("begin");
    await owner.query("set constraints all deferred");
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [campaign, fixture.company, fixture.role, fixture.members[0]],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))",
      [campaignVersion, campaign, fixture.company, fixture.members[0]],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [campaignVersion],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,client_reviewed_at=now() where id=$1",
      [campaign, campaignVersion, fixture.members[0]],
    );
    await owner.query("commit");

    const publishFirstCurrent = await currentDecision(owner, fixture, 11);
    await a.query("begin");
    const publishWins = await publish(a, fixture, 11);
    const switchLoses = switchToRejected(
      b,
      fixture,
      11,
      publishFirstCurrent,
      1,
    );
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      publishWins.rows[0]?.published_count !== 1 ||
      (await switchLoses).rows[0]?.outcome !== "candidate_published"
    )
      throw new Error("publish-versus-switch publish-winner race failed");

    const switchFirstCurrent = await currentDecision(owner, fixture, 12);
    await a.query("begin");
    const switchBeatsPublish = await switchToRejected(
      a,
      fixture,
      12,
      switchFirstCurrent,
      0,
    );
    const publishLoses = publish(b, fixture, 12);
    await requireBlockedBy(owner, bPid, aPid);
    await a.query("commit");
    if (
      switchBeatsPublish.rows[0]?.outcome !== "rejected" ||
      (await publishLoses).rows[0]?.published_count !== 0
    )
      throw new Error("publish-versus-switch switch-winner race failed");

    const switched = await owner.query<{
      broken_count: string;
      losing_member_count: string;
      mismatched_count: string;
      original_count: string;
      published_state: string;
    }>(
      `select
        (select count(*)::text from app.candidacies ca
          where ca.id=any($1::uuid[])
            and (select count(*) from app.review_actions ra
              where ra.candidacy_id=ca.id and ra.action in ('approve','reject')
                and not exists (select 1 from app.review_actions s where s.supersedes_review_action_id=ra.id)) <> 1) broken_count,
        (select count(*)::text from app.review_actions
          where candidacy_id=any($1::uuid[]) and actor_member_id=$3 and supersedes_review_action_id is not null) losing_member_count,
        (select count(*)::text from app.review_actions ra
          join app.candidacies ca on ca.id=ra.candidacy_id
          where ca.id=any($1::uuid[]) and ca.id<>$2 and ra.action in ('approve','reject')
            and not exists (select 1 from app.review_actions s where s.supersedes_review_action_id=ra.id)
            and ca.current_pipeline_state::text <> case ra.action when 'approve' then 'cpl_approved' else 'cpl_rejected' end) mismatched_count,
        (select count(*)::text from app.review_actions ra
          where ra.candidacy_id=any($1::uuid[]) and ra.supersedes_review_action_id is null) original_count,
        (select current_pipeline_state::text from app.candidacies where id=$2) published_state`,
      [
        [9, 10, 11, 12, 14].map((i) => fixture!.candidacies[i]),
        fixture.candidacies[11],
        fixture.members[1],
      ],
    );
    if (
      switched.rows[0]?.broken_count !== "0" ||
      switched.rows[0]?.losing_member_count !== "0" ||
      switched.rows[0]?.mismatched_count !== "0" ||
      switched.rows[0]?.original_count !== "5" ||
      switched.rows[0]?.published_state !== "published"
    )
      throw new Error("candidate decision switch race residue check failed");
    process.stdout.write("Candidate review concurrency verification passed.\n");
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await a.query("rollback").catch(() => undefined);
    await b.query("rollback").catch(() => undefined);
    try {
      if (fixture) {
        await owner.query("set role provena_migrator");
        const revoked = await owner.query(
          "update app.members set status='revoked',revoked_at=now() where id=any($1::uuid[]) returning id",
          [fixture.members],
        );
        if (revoked.rowCount !== 2)
          throw new Error("fixture Member revocation failed");
        const active = await owner.query<{ count: string }>(
          "select count(*)::text count from app.members where id=any($1::uuid[]) and status='active'",
          [fixture.members],
        );
        if (active.rows[0]?.count !== "0")
          throw new Error("active fixture Member residue remains");
      }
    } finally {
      await Promise.all([owner.end(), a.end(), b.end()]);
    }
  }
}

void main();
