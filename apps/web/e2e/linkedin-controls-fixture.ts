import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWorkerDatabaseUrl,
  localWebDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { createLinkedInMembersFixture } from "./linkedin-members-fixture";

async function withClient<T>(
  worker: boolean | "web",
  read: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      worker === true
        ? localWorkerDatabaseUrl
        : worker === "web"
          ? localWebDatabaseUrl
          : resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_linkedin_controls",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (worker === false) await client.query("set local role provena_migrator");
    const value = await read(client);
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}
export async function createLinkedInControlsFixture(memberId: string) {
  const fixture = await createLinkedInMembersFixture(memberId);
  const enrollmentId = await withClient(false, async (client) => {
    const row = await client.query<{ id: string }>(
      "select id from app.sequence_enrollments where campaign_membership_id=$1 and channel='linkedin'",
      [fixture.membershipIds[1]],
    );
    return z.uuid().parse(row.rows[0]?.id);
  });
  const stageId = await withClient(true, async (client) => {
    const result = await client.query<{ result: unknown }>(
      "select private.request_linkedin_stage_for_enrollment($1,'invite',$2) as result",
      [enrollmentId, randomUUID()],
    );
    return z
      .object({ outcome: z.literal("accepted"), stageId: z.uuid() })
      .parse(result.rows[0]?.result).stageId;
  });
  // There is no offline provider resource observation producer. Synthetic
  // resource identities match the 321 delivery-ledger fixture; no stage is
  // marked prepared and no provider is called.
  await withClient(false, async (client) => {
    await client.query(
      "update app.linkedin_campaign_stages set provider_list_id='601',provider_campaign_id='701' where id=$1",
      [stageId],
    );
  });
  await withClient(true, async (client) => {
    const participation = await client.query<{ result: unknown }>(
      "select private.ensure_linkedin_stage_participation($1,$2,$3) as result",
      [enrollmentId, stageId, randomUUID()],
    );
    const participant = z
      .object({
        outcome: z.literal("replayed"),
        participation: z.object({ participationId: z.uuid() }),
      })
      .parse(participation.rows[0]?.result);
    const subject = await client.query<{ result: unknown }>(
      "select private.ensure_linkedin_delivery_effect_subject('import',$1,$2::uuid[],$3) as result",
      [stageId, [participant.participation.participationId], randomUUID()],
    );
    const effect = z
      .object({
        outcome: z.literal("created"),
        subject: z.object({ subjectId: z.uuid() }),
      })
      .parse(subject.rows[0]?.result);
    const risk = await client.query<{ result: unknown }>(
      "select private.record_linkedin_delivery_effect_evidence($1,0,jsonb_build_object('kind','dispatch_risk','observedAt',clock_timestamp())) as result",
      [effect.subject.subjectId],
    );
    z.object({ outcome: z.literal("recorded") }).parse(risk.rows[0]?.result);
  });
  return { ...fixture, stageId };
}
export async function readLinkedInControlFootprint(roleId: string) {
  return withClient(false, async (client) => {
    const activation = await client.query<{
      enabled: boolean;
      generation: string;
      pause_kind: string | null;
    }>(
      "select enabled,generation::text,pause_kind from app.linkedin_role_activations where role_id=$1",
      [roleId],
    );
    const members = await client.query<{
      membership_id: string;
      status: string;
      version_id: string;
      sender_context_id: string;
      sender_account_id: string;
      reserved: boolean;
      possible_dispatch: boolean;
    }>(
      `select enrollment.campaign_membership_id as membership_id,enrollment.status::text as status,
     enrollment.linkedin_version_id::text as version_id,enrollment.linkedin_sender_context_id::text as sender_context_id,enrollment.linkedin_sender_account_id::text as sender_account_id,
     exists(select 1 from app.outreach_person_reservations reservation where reservation.enrollment_id=enrollment.id and reservation.released_at is null) as reserved,
     exists(select 1 from app.linkedin_stage_participations participant join app.linkedin_delivery_effect_members member on member.participation_id=participant.id join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id where participant.enrollment_id=enrollment.id and subject.possible_dispatch_at is not null) as possible_dispatch
    from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    where membership.role_id=$1 and enrollment.channel='linkedin' order by enrollment.campaign_membership_id`,
      [roleId],
    );
    const intents = await client.query<{ kind: string; target_type: string }>(
      "select kind,target_json->>'type' as target_type from app.linkedin_control_intents where role_id=$1 order by id",
      [roleId],
    );
    return {
      activation: activation.rows[0],
      members: members.rows,
      intents: intents.rows,
    };
  });
}

export async function stopSyntheticLinkedInMember(
  roleId: string,
  membershipId: string,
  memberId: string,
) {
  const scope = await withClient(false, async (client) => {
    const result = await client.query<{
      company_id: string;
      auth_user_id: string;
      enrollment_id: string;
    }>(
      "select role.company_id,actor.auth_user_id,enrollment.id as enrollment_id from app.roles role join app.members actor on actor.id=$2 join app.campaign_memberships membership on membership.role_id=role.id and membership.id=$3 join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id and enrollment.channel='linkedin' where role.id=$1",
      [roleId, memberId, membershipId],
    );
    return z
      .object({
        company_id: z.uuid(),
        auth_user_id: z.uuid(),
        enrollment_id: z.uuid(),
      })
      .parse(result.rows[0]);
  });
  await withClient("web", async (client) => {
    const result = await client.query<{ result: unknown }>(
      "select private.stop_linkedin_enrollment($1,$2,$3::jsonb) as result",
      [
        memberId,
        scope.auth_user_id,
        JSON.stringify({
          companyId: scope.company_id,
          roleId,
          enrollmentId: scope.enrollment_id,
          expectedStatus: "pending",
          idempotencyKey: randomUUID(),
          correlationId: randomUUID(),
        }),
      ],
    );
    z.object({ outcome: z.literal("stopped") }).parse(result.rows[0]?.result);
  });
}

const controlFence = z.object({
  executionId: z.uuid(),
  claimToken: z.string().min(1),
  claimGeneration: z.number().int(),
});
export type LinkedInControlFence = z.infer<typeof controlFence>;
const controlClaim = controlFence.extend({
  operation: z.enum(["pause_campaign", "stop_lead"]),
  roleId: z.uuid(),
});

/**
 * Stands in for the dark HeyReach processor: it claims this role's remote
 * control executions through the worker door, so the browser sees the states
 * the processor would record without any provider call. Executions of other
 * fixtures that the same claim returns are left to their lease.
 */
export async function claimLinkedInControlExecutions(roleId: string) {
  const fences = new Map<
    "pause_campaign" | "stop_lead",
    LinkedInControlFence
  >();
  // The worker door claims at most 10 per call; other fixtures' due work may
  // be claimed first and is left to its lease.
  for (let attempt = 0; attempt < 10 && fences.size < 2; attempt += 1) {
    const claims = await withClient(true, async (client) => {
      const result = await client.query<{ result: unknown }>(
        "select private.claim_linkedin_control_executions($1,$2,$3) as result",
        [10, randomUUID(), 300],
      );
      return z
        .object({
          outcome: z.literal("claimed"),
          claims: z.array(controlClaim),
        })
        .parse(result.rows[0]?.result).claims;
    });
    for (const claim of claims)
      if (claim.roleId === roleId && !fences.has(claim.operation))
        fences.set(claim.operation, controlFence.parse(claim));
  }
  const pause = fences.get("pause_campaign");
  const stop = fences.get("stop_lead");
  if (!pause || !stop)
    throw new Error("The role's LinkedIn control executions were not claimed.");
  return { pause, stop };
}

export async function recordLinkedInControlStep(
  fence: LinkedInControlFence,
  step: "dispatching" | Readonly<Record<string, unknown>>,
) {
  await withClient(true, async (client) => {
    const result =
      step === "dispatching"
        ? await client.query<{ result: unknown }>(
            "select private.mark_linkedin_control_dispatching($1,$2,$3) as result",
            [fence.executionId, fence.claimToken, fence.claimGeneration],
          )
        : await client.query<{ result: unknown }>(
            "select private.record_linkedin_control_result($1,$2,$3,$4::jsonb) as result",
            [
              fence.executionId,
              fence.claimToken,
              fence.claimGeneration,
              JSON.stringify(step),
            ],
          );
    z.object({ outcome: z.literal("recorded") }).parse(result.rows[0]?.result);
  });
}

export async function readLinkedInResumeReceipts(roleId: string) {
  return withClient(false, async (client) => {
    const result = await client.query<{ count: string }>(
      "select count(*)::text as count from app.linkedin_role_resumes where role_id=$1",
      [roleId],
    );
    return Number(result.rows[0]?.count);
  });
}
