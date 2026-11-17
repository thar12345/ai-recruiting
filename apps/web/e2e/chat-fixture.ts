import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  startChatWorker,
  type ChatActor,
  type ChatWorker,
} from "./chat-worker-client";
import { ensureApprovedRoleBrain } from "./sourcing-fixture";
import type { SyntheticSession } from "./synthetic-member-session";

/**
 * Synthetic chats for the browser suite, written through the same doors and the
 * same runner the app uses, with a scripted model, so a seeded chat has the rows
 * a real one has. The doors run in a server-only worker process; this process
 * seeds the Company, Roles and Member rows and removes every row again in
 * `dispose`.
 */

const fixtureFailureMessage = "Synthetic chat fixture failed.";

export type ChatFixture = Readonly<{
  /** The Company and Roles the focus pickers offer. */
  acme: Readonly<{ companyId: string; name: string }>;
  acmeRole: Readonly<{ roleId: string; title: string }>;
  actor: ChatActor;
  /**
   * Adds active Companies named to sort before every real name, enough to fill
   * the first page of the Company picker, so a Company after them can be
   * reached only by searching. `dispose` removes them.
   */
  addFillerCompanies: (count: number) => Promise<void>;
  /** A chat of the signed-in Member holding words only they wrote. */
  memberWords: Readonly<{ chatId: string; token: string }>;
  /** A chat whose roles_list result holds a token no search may find. */
  toolResult: Readonly<{ chatId: string; token: string }>;
  titled: Readonly<{ chatId: string; title: string }>;
  /** A turn still running, with a lease that has not expired. */
  running: Readonly<{ chatId: string; turnId: string }>;
  /** A turn whose lease has passed, so the load marks it interrupted. */
  interrupted: Readonly<{ chatId: string; turnId: string }>;
  /** The teammate's identity, to script a chat as them for the signed-in Member to read. */
  teammateActor: ChatActor;
  /** A teammate's chats the signed-in Member may or may not read. */
  teammate: Readonly<{
    linkChatId: string;
    linkTitle: string;
    privateChatId: string;
  }>;
  dispose: () => Promise<void>;
  enroll: () => Promise<void>;
  withdraw: () => Promise<void>;
  /** Runs a scripted turn through the app's doors, for the browser's own requests. */
  worker: ChatWorker;
  queryOwner: <Row extends Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[],
  ) => Promise<Row[]>;
}>;

function fail(): never {
  throw new Error(fixtureFailureMessage);
}

export async function createChatFixture(
  session: SyntheticSession,
): Promise<ChatFixture> {
  const owner = new Client({
    application_name: "provena_e2e_chat_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
  const actor: ChatActor = {
    authUserId: session.ids.authUserId,
    memberId: session.ids.memberId,
  };
  const teammate: ChatActor = {
    authUserId: randomUUID(),
    memberId: randomUUID(),
  };
  const unique = randomUUID().slice(0, 8);
  const fillerSlugPrefix = `chat-e2e-filler-${unique}-`;
  const companyId = randomUUID();
  const roleId = randomUUID();
  const toolTokenRoleId = randomUUID();
  const memberWordsToken = `Zebrafinch${unique}`;
  const toolResultToken = `Quokkamark${unique}`;
  const titledTitle = `Acme sourcing ${unique}`;
  const teammateLinkTitle = `Teammate notes ${unique}`;
  let promptId: string | null = null;
  let promptInserted = false;
  const worker = startChatWorker();

  const queryOwner = async <Row extends Record<string, unknown>>(
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<Row[]> => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const result = await owner.query<Row>(sql, [...values]);
      await owner.query("commit");
      return result.rows;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  };

  const dispose = async (): Promise<void> => {
    try {
      await worker.close();
      for (const member of [actor, teammate]) {
        await owner.query("begin");
        try {
          await owner.query("set local session_replication_role = replica");
          await owner.query("set local role provena_migrator");
          const owned =
            "(select id from app.agent_conversations where owner_member_id = $1::uuid)";
          // Audit rows go first: they point at the turns, tool calls and
          // proposals below, and a confirmed run's own row (which is not an
          // agent.* action) names its proposal.
          await owner.query(
            `delete from app.audit_events
             where (member_id = $1::uuid and action like 'agent.%')
                or (resource_type = 'member' and resource_id = $1::uuid
                    and action like 'member.chat_pilot_%')
                or agent_turn_id in (
                  select id from app.agent_turns
                  where requested_by_member_id = $1::uuid)
                or agent_proposed_action_id in (
                  select id from app.agent_proposed_actions
                  where conversation_id in ${owned})`,
            [member.memberId],
          );
          // A proposal and its tool call point at each other and a proposed
          // call must name its proposal, so the call is cancelled first.
          await owner.query(
            `update app.agent_tool_calls
             set status = 'cancelled', proposed_action_id = null
             where conversation_id in ${owned}
               and proposed_action_id is not null`,
            [member.memberId],
          );
          await owner.query(
            `delete from app.agent_job_watches where conversation_id in ${owned}`,
            [member.memberId],
          );
          await owner.query(
            `delete from app.agent_proposed_actions where conversation_id in ${owned}`,
            [member.memberId],
          );
          await owner.query(
            `delete from app.agent_sourcing_briefs where conversation_id in ${owned}`,
            [member.memberId],
          );
          await owner.query(
            `delete from app.agent_tool_calls where conversation_id in ${owned}`,
            [member.memberId],
          );
          await owner.query(
            `delete from app.agent_messages where conversation_id in ${owned}`,
            [member.memberId],
          );
          const runs = await owner.query<{ ai_run_id: string }>(
            "select ai_run_id from app.agent_turns where requested_by_member_id = $1::uuid",
            [member.memberId],
          );
          await owner.query(
            "delete from app.agent_turns where requested_by_member_id = $1::uuid",
            [member.memberId],
          );
          await owner.query(
            "delete from app.ai_runs where id = any($1::uuid[])",
            [runs.rows.map((row) => row.ai_run_id)],
          );
          await owner.query(
            "delete from app.agent_conversations where owner_member_id = $1::uuid",
            [member.memberId],
          );
          await owner.query(
            "delete from app.chat_pilot_members where member_id = $1::uuid",
            [member.memberId],
          );
          await owner.query("commit");
        } catch {
          await owner.query("rollback").catch(() => undefined);
          fail();
        }
      }
      await owner.query("begin");
      await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      // A draft Role the agent created leaves rows a seeded Role does not.
      const companyRoles =
        "(select id from app.roles where company_id = $1::uuid)";
      await owner.query(
        `delete from app.idempotency_records
         where scope = 'role.create_draft' and resource_id in ${companyRoles}`,
        [companyId],
      );
      await owner.query(
        `delete from app.role_brain_versions
         where role_brain_id in (
           select id from app.role_brains where role_id in ${companyRoles})`,
        [companyId],
      );
      for (const table of [
        "job_description_versions",
        "role_brains",
        "role_target_events",
      ]) {
        await owner.query(
          `delete from app.${table} where role_id in ${companyRoles}`,
          [companyId],
        );
      }
      await owner.query("delete from app.roles where company_id = $1::uuid", [
        companyId,
      ]);
      await owner.query("delete from app.companies where slug like $1", [
        `${fillerSlugPrefix}%`,
      ]);
      await owner.query("delete from app.companies where id = $1::uuid", [
        companyId,
      ]);
      await owner.query("delete from app.members where id = $1::uuid", [
        teammate.memberId,
      ]);
      if (promptInserted && promptId !== null) {
        await owner.query(
          "update app.ai_prompt_versions set retired_at = pg_catalog.clock_timestamp() where id = $1::uuid",
          [promptId],
        );
      }
      await owner.query("commit");
      await owner.query("delete from auth.users where id = $1::uuid", [
        teammate.authUserId,
      ]);
    } finally {
      await owner.end().catch(() => undefined);
    }
  };

  try {
    await owner.connect();
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      teammate.authUserId,
    ]);
    await queryOwner(
      `insert into app.members(id, auth_user_id, email, display_name, status)
       values ($1::uuid, $2::uuid, $3, 'Synthetic Teammate', 'active')`,
      [
        teammate.memberId,
        teammate.authUserId,
        `chat-teammate-${teammate.memberId}@example.invalid`,
      ],
    );
    await queryOwner(
      `insert into app.companies(id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, 'Acme Synthetic', $2, 'UTC', $3::uuid)`,
      [companyId, `chat-e2e-${companyId}`, actor.memberId],
    );
    await queryOwner(
      `insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
       values ($1::uuid, $2::uuid, 'Founding Engineer', 'active', 'UTC', $3::uuid),
              ($4::uuid, $2::uuid, $5, 'active', 'UTC', $3::uuid)`,
      [roleId, companyId, actor.memberId, toolTokenRoleId, toolResultToken],
    );
    // The search brief is locked until the Role's current Role Brain is
    // approved, so the Role the brief tools run on is seeded with one.
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        "insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)",
        [randomUUID(), roleId],
      );
      await ensureApprovedRoleBrain(owner, roleId, actor.memberId);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }

    const active = await queryOwner<{ id: string }>(
      `select id from app.ai_prompt_versions
       where capability = 'agent_chat_turn'
         and activated_at is not null and retired_at is null`,
    );
    promptId = active[0]?.id ?? null;
    if (promptId === null) {
      promptId = randomUUID();
      promptInserted = true;
      await queryOwner(
        `insert into app.ai_prompt_versions(
           id, capability, version_number, provider, model_default,
           prompt_template, output_schema_json, schema_hash)
         select $1::uuid, 'agent_chat_turn',
           coalesce(max(version_number), 0) + 1, 'synthetic-provider',
           'synthetic-model', 'Synthetic chat shell prompt',
           '{"type":"string"}'::jsonb, 'sha256:synthetic-chat-shell'
         from app.ai_prompt_versions where capability = 'agent_chat_turn'`,
        [promptId],
      );
      await queryOwner(
        "update app.ai_prompt_versions set activated_at = pg_catalog.clock_timestamp() where id = $1::uuid",
        [promptId],
      );
    }

    const titled = await worker.scriptedTurn({
      actor: actor,
      conversationId: null,
      message: "Plan the Acme search",
      script: [
        {
          toolCalls: [
            {
              input: { title: titledTitle },
              toolName: "conversation_rename",
            },
          ],
        },
        { text: ["Here is a plan."] },
      ],
    });
    const memberWords = await worker.scriptedTurn({
      actor: actor,
      conversationId: null,
      message: `Notes about ${memberWordsToken} for later`,
      script: [{ text: ["Noted."] }],
    });
    const toolResult = await worker.scriptedTurn({
      actor: actor,
      conversationId: null,
      message: "Which roles do I have?",
      script: [
        {
          toolCalls: [
            {
              input: { companyId: null, status: null },
              toolName: "roles_list",
            },
          ],
        },
        { text: ["Here are your roles."] },
      ],
    });
    const running = await worker.unfinishedTurn({
      actor,
      message: "A question still being answered",
    });
    const interrupted = await worker.unfinishedTurn({
      actor,
      message: "A question that was cut off",
    });
    await queryOwner(
      "update app.agent_turns set lease_expires_at = pg_catalog.clock_timestamp() - interval '1 minute' where id = $1::uuid",
      [interrupted.turnId],
    );
    const teammateLink = await worker.scriptedTurn({
      actor: teammate,
      conversationId: null,
      message: "Shared question",
      script: [
        {
          toolCalls: [
            {
              input: { title: teammateLinkTitle },
              toolName: "conversation_rename",
            },
          ],
        },
        { text: ["Shared answer."] },
      ],
    });
    const teammatePrivate = await worker.scriptedTurn({
      actor: teammate,
      conversationId: null,
      message: "Private question",
      script: [{ text: ["Private answer."] }],
    });
    await worker.setVisibility({
      actor: teammate,
      conversationId: teammateLink.conversationId,
      expectedLockVersion: String(
        (
          await queryOwner<{ lock_version: string }>(
            "select lock_version::text from app.agent_conversations where id = $1::uuid",
            [teammateLink.conversationId],
          )
        )[0]?.lock_version ?? "0",
      ),
      visibility: "link",
    });

    return Object.freeze({
      acme: { companyId, name: "Acme Synthetic" },
      acmeRole: { roleId, title: "Founding Engineer" },
      actor,
      addFillerCompanies: async (count) => {
        await queryOwner(
          `insert into app.companies(id, name, slug, time_zone, created_by_member_id)
           select pg_catalog.gen_random_uuid(),
                  pg_catalog.format('000 Filler %s %s', $2::text, n),
                  pg_catalog.format('%s%s', $3::text, n), 'UTC', $1::uuid
           from pg_catalog.generate_series(1, $4::int) as n`,
          [actor.memberId, unique, fillerSlugPrefix, count],
        );
      },
      dispose,
      enroll: async () => {
        await queryOwner(
          "select * from private.set_chat_pilot_enrollment($1::extensions.citext, true)",
          [session.member.email],
        );
      },
      interrupted: {
        chatId: interrupted.conversationId,
        turnId: interrupted.turnId,
      },
      memberWords: {
        chatId: memberWords.conversationId,
        token: memberWordsToken,
      },
      queryOwner,
      running: { chatId: running.conversationId, turnId: running.turnId },
      teammateActor: teammate,
      teammate: {
        linkChatId: teammateLink.conversationId,
        linkTitle: teammateLinkTitle,
        privateChatId: teammatePrivate.conversationId,
      },
      titled: { chatId: titled.conversationId, title: titledTitle },
      toolResult: {
        chatId: toolResult.conversationId,
        token: toolResultToken,
      },
      worker,
      withdraw: async () => {
        await queryOwner(
          "select * from private.set_chat_pilot_enrollment($1::extensions.citext, false)",
          [session.member.email],
        );
      },
    });
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error instanceof Error && error.message === fixtureFailureMessage
      ? error
      : new Error(fixtureFailureMessage);
  }
}
