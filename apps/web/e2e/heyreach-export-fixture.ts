import { randomUUID } from "node:crypto";
import { Client } from "pg";
import {
  createHeyReachExport,
  type HeyReachExportPorts,
  type HeyReachExportQuery,
} from "@provena/application";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createMembersFixture } from "./outreach-members-fixture";

/** Local synthetic history only, retained for the suite's normal reset. Real
 * active-pair protected commands and an injected authenticated Storage client
 * execute the production application use case; there is no mounted test route. */
export async function createHeyReachBrowserFixture(
  memberId: string,
  authId: string,
  options: Readonly<{ includeBounced?: boolean }> = {},
) {
  const fixture = await createMembersFixture(memberId, [
    { name: "Synthetic CSV Candidate", status: "linkedin_only" },
    { name: "No URL Candidate", status: "linkedin_only" },
    ...(options.includeBounced === true
      ? [
          {
            name: "Synthetic Bounced Candidate",
            status: "linkedin_only" as const,
          },
        ]
      : []),
  ]);
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_export_fixture",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("set role provena_migrator");
    await owner.query(
      "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at) select person_id,'linkedin_url',$2,$3,now(),now() from app.campaign_memberships where id=$1::uuid",
      [
        fixture.membershipIds[0],
        `https://www.linkedin.com/in/export-${fixture.roleId}`,
        `linkedin.com/in/export-${fixture.roleId}`,
      ],
    );
    await owner.query(
      "update app.people set first_name='Synthetic',last_name='CSV Candidate',current_company_name='Example, Inc.' where id in(select person_id from app.campaign_memberships where id=$1::uuid)",
      [fixture.membershipIds[0]],
    );
    if (options.includeBounced === true) {
      await owner.query(
        "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at) select person_id,'linkedin_url',$2,$3,now(),now() from app.campaign_memberships where id=$1::uuid",
        [
          fixture.membershipIds[2],
          `https://www.linkedin.com/in/bounced-${fixture.roleId}`,
          `linkedin.com/in/bounced-${fixture.roleId}`,
        ],
      );
      await owner.query(
        `update app.campaign_memberships
            set status = 'blocked', blocked_reason = 'email_bounced',
                linkedin_only_at = null, selected_contact_method_id = null
          where id = $1::uuid`,
        [fixture.membershipIds[2]],
      );
      await owner.query(
        "update app.people set first_name='Synthetic', last_name='Bounced Candidate' where id in(select person_id from app.campaign_memberships where id=$1::uuid)",
        [fixture.membershipIds[2]],
      );
    }
  } finally {
    await owner.end();
  }
  const request = {
    roleId: fixture.roleId,
    scope: { kind: "campaign" } as const,
    idempotencyKey: randomUUID(),
  };
  async function perform(
    upload: HeyReachExportPorts["uploadExportObject"],
    options: Readonly<{ loseCommitResponse?: boolean }> = {},
  ) {
    const web = new Client({
      connectionString: resolveLocalDatabaseConnectionUrl(),
      application_name: "provena_e2e_export_command",
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
    });
    try {
      await web.connect();
      let replayReads = 0;
      // The command must run as the real runtime role, because the export
      // functions are granted to provena_web alone. The local owner holds the
      // admin option but not SET, so take it the way the pgTAP suites do;
      // inherit stays false so nothing leaks in from the owner.
      await web.query(
        "grant provena_web to current_user with inherit false, set true",
      );
      await web.query("set role provena_web");
      const args = (q: HeyReachExportQuery) => [
        q.actor.actorMemberId,
        q.actor.actorAuthUserId,
        q.request.roleId,
        JSON.stringify(q.request.scope),
      ];
      // The use case matches each port result on its exact key set, so an
      // outcome carrying no payload must arrive as {outcome} alone. Returning
      // the raw row keeps a null receipt or snapshot alongside it, which
      // matches nothing and surfaces as export_outcome_unknown rather than the
      // real outcome. createHeyReachExportRepository narrows the same way.
      const narrow = (row: Record<string, unknown>, payload: string) =>
        row[payload] === null ? { outcome: row.outcome } : row;
      return await createHeyReachExport(
        {
          actor: { actorMemberId: memberId, actorAuthUserId: authId },
          request,
          correlationId: randomUUID(),
        },
        {
          loadExportReplay: async (q) => {
            replayReads += 1;
            if (options.loseCommitResponse === true && replayReads > 1)
              throw new Error("synthetic_export_resolution_response_lost");
            return narrow(
              (
                await web.query(
                  "select outcome,receipt_json as receipt from private.load_heyreach_export_replay($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::uuid)",
                  [...args(q), q.request.idempotencyKey],
                )
              ).rows[0],
              "receipt",
            );
          },
          loadExportCandidates: async (q) =>
            narrow(
              (
                await web.query(
                  "select outcome,snapshot_json as snapshot from private.load_heyreach_export_candidates($1::uuid,$2::uuid,$3::uuid,$4::jsonb)",
                  args(q),
                )
              ).rows[0],
              "snapshot",
            ),
          commitExport: async (c) => {
            const committed = narrow(
              (
                await web.query(
                  "select outcome,receipt_json as receipt from private.create_heyreach_export($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::jsonb,$6::uuid,$7::text,$8::text,$9::bigint,$10::uuid,$11::uuid)",
                  [
                    ...args(c),
                    JSON.stringify(c.members),
                    c.artifact.artifactId,
                    c.artifact.objectPath,
                    c.artifact.sha256,
                    c.artifact.sizeBytes,
                    c.request.idempotencyKey,
                    c.correlationId,
                  ],
                )
              ).rows[0],
              "receipt",
            );
            if (options.loseCommitResponse === true)
              throw new Error("synthetic_export_commit_response_lost");
            return committed;
          },
          allocateArtifactId: () => randomUUID(),
          uploadExportObject: upload,
        },
      );
    } finally {
      await web.end();
    }
  }
  async function archive() {
    const owner = new Client({
      connectionString: resolveLocalDatabaseConnectionUrl(),
      application_name: "provena_e2e_export_archive",
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
    });
    try {
      await owner.connect();
      await owner.query("set role provena_migrator");
      await owner.query(
        "update app.roles set status='archived',archived_at=now() where id=$1::uuid",
        [fixture.roleId],
      );
    } finally {
      await owner.end();
    }
  }
  return { ...fixture, request, perform, archive };
}
