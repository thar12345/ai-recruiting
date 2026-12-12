import assert from "node:assert/strict";
import test from "node:test";
import type { Client } from "pg";
import {
  linkedInRecoveryFixture,
  linkedInRecoveryRowIncrements,
  seedLinkedInRecoveryFixture,
  verifyLinkedInRecoveryFixture,
  cleanLinkedInRecoveryFixture,
} from "./linkedin-recovery-fixture.js";

function fakeClient() {
  const calls: string[] = [];
  const parameters: (readonly unknown[])[] = [];
  const state = {
    changed: false,
    wrongGuard: false,
    release: "held",
    canonicalCreated: 0,
    ledgerOutcome: "recorded",
    ledgerUnknownPreserved: true,
    coherent: true,
    controlsCreated: 1,
    controlInventoryEmpty: false,
    resumeOutcome: "resumed",
  };
  const executionId = "00000000-0000-4000-8000-000000000906";
  let ledgerEnrollmentId: unknown;
  let ledgerStageId: unknown;
  const participationId = "00000000-0000-4000-8000-000000000903";
  const importSubjectId = "00000000-0000-4000-8000-000000000904";
  const startSubjectId = "00000000-0000-4000-8000-000000000905";
  let claims = 0;
  let settlements = 0;
  const client = {
    query: async (sql: string, values: readonly unknown[] = []) => {
      calls.push(sql);
      parameters.push(values);
      if (sql.includes("private.append_linkedin_role_control"))
        return { rows: [{ created: state.controlsCreated }] };
      if (sql.includes("private.materialize_linkedin_control_executions"))
        return { rows: [{ created: 1 }] };
      if (
        sql.startsWith("with leased as (update app.linkedin_control_executions")
      )
        return { rows: [{ id: executionId }] };
      if (sql.includes("private.mark_linkedin_control_dispatching"))
        return {
          rows: [{ result: { outcome: "recorded", state: "dispatching" } }],
        };
      if (sql.includes("private.record_linkedin_control_result")) {
        const kind = JSON.parse(String(values[3])).kind;
        return {
          rows: [
            {
              result: {
                outcome: "recorded",
                state: kind === "readback" ? "observed_paused" : "acknowledged",
              },
            },
          ],
        };
      }
      if (sql.includes("auth_user_id::text as auth"))
        return { rows: [{ auth: "00000000-0000-4000-8000-000000000003" }] };
      if (sql.includes("private.load_linkedin_control_executions"))
        return {
          rows: [
            {
              result: { outcome: "loaded", reviewFingerprint: "c".repeat(64) },
            },
          ],
        };
      if (sql.includes("private.resume_linkedin_role"))
        return {
          rows: [{ result: { outcome: state.resumeOutcome, generation: 3 } }],
        };
      if (sql.includes("private.load_linkedin_control_intents"))
        return {
          rows: [
            {
              result: {
                outcome: "loaded",
                intents: state.controlInventoryEmpty
                  ? []
                  : [
                      {
                        companyId: values[0],
                        roleId: values[1],
                        kind: "pause",
                        cause: "manual_pause",
                        target: {
                          type: "stage",
                          stageId: ledgerStageId,
                          providerCampaignId: "200",
                          providerAccountId: "501",
                        },
                      },
                    ],
              },
            },
          ],
        };
      if (sql.includes("private.ensure_linkedin_stage_participation")) {
        ledgerEnrollmentId = values[0];
        ledgerStageId = values[1];
        return {
          rows: [
            {
              result: {
                outcome: "created",
                participation: {
                  participationId,
                  stageId: ledgerStageId,
                  enrollmentId: ledgerEnrollmentId,
                },
              },
            },
          ],
        };
      }
      if (sql.includes("private.ensure_linkedin_delivery_effect_subject"))
        return {
          rows: [
            {
              result: {
                outcome: "created",
                subject: {
                  subjectId:
                    values[0] === "import" ? importSubjectId : startSubjectId,
                  stageId: ledgerStageId,
                  operation: values[0],
                  participationIds: [participationId],
                },
              },
            },
          ],
        };
      if (sql.includes("private.record_linkedin_delivery_effect_evidence"))
        return {
          rows: [
            {
              result: {
                outcome: values.length === 1 ? "replayed" : state.ledgerOutcome,
                revision: typeof values[1] === "number" ? values[1] + 1 : 2,
              },
            },
          ],
        };
      if (sql.includes("private.load_linkedin_delivery_control_targets"))
        return {
          rows: [
            {
              result: {
                outcome: "loaded",
                targets: [
                  {
                    participationId,
                    campaignLeadId: "600",
                    memberId: "ACoRecoverySynthetic",
                    state: "membership_observed",
                    subjects: [
                      {
                        subjectId: importSubjectId,
                        unknownAt: state.ledgerUnknownPreserved
                          ? "2026-11-22T12:00:00Z"
                          : null,
                      },
                      {
                        subjectId: startSubjectId,
                        unknownAt: "2026-11-22T12:00:00Z",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        };
      if (sql.includes(" as empty")) return { rows: [{ empty: true }] };
      if (sql.includes("private.claim_linkedin_inbox_poll")) {
        claims += 1;
        const enrollment = calls.findIndex((text) =>
          text.startsWith("insert into app.sequence_enrollments"),
        );
        return {
          rows: [
            {
              result: {
                outcome: "claimed",
                mode: claims === 1 ? "discovery" : "thread",
                enrollmentId: parameters[enrollment]?.[0],
                pollId: "00000000-0000-4000-8000-000000000901",
                claimToken: "00000000-0000-4000-8000-000000000902",
                generation: claims,
              },
            },
          ],
        };
      }
      if (sql.includes("private.settle_linkedin_inbox_discovery"))
        return { rows: [{ result: { outcome: "persisted" } }] };
      if (sql.includes("returning payload_json as fact"))
        return {
          rows: [
            {
              fact: {
                messageId: "synthetic-expired",
                direction: "unknown",
                body: "Synthetic expired fact",
              },
            },
          ],
        };
      if (sql.includes("private.redact_linkedin_inbox_observations"))
        return { rows: [{ affected: 1 }] };
      if (sql.includes("private.settle_linkedin_inbox_thread")) {
        settlements += 1;
        return {
          rows: [
            {
              result: {
                outcome: settlements === 1 ? "held" : "stale",
                observationsCreated: settlements === 1 ? 1 : 0,
                messagesCreated: state.canonicalCreated,
              },
            },
          ],
        };
      }
      if (sql.includes("as fingerprint from app.")) {
        const table = /as fingerprint from app\.([a-z_]+)/u.exec(sql)?.[1];
        assert.ok(table);
        return {
          rows: [
            {
              count: String(linkedInRecoveryRowIncrements[`app.${table}`]),
              fingerprint: (state.changed ? "b" : "a").repeat(64),
            },
          ],
        };
      }
      if (sql.includes(" as coherent"))
        return { rows: [{ coherent: state.coherent }] };
      if (
        sql.startsWith(
          "update app.linkedin_sequence_versions set connection_note='Changed'",
        ) ||
        sql.startsWith(
          "update app.linkedin_sequence_sender_contexts set first_name='Changed'",
        )
      )
        throw { code: state.wrongGuard ? "42703" : "P0001" };
      if (
        sql.startsWith(
          "update app.sequence_enrollments set linkedin_rendering_json",
        )
      )
        throw { code: "23514" };
      if (
        sql.startsWith("update app.linkedin_inbox_polls") ||
        sql.startsWith("update app.linkedin_message_observations") ||
        sql === "delete from app.linkedin_control_intents where role_id=$1" ||
        sql.startsWith("update app.linkedin_stage_participations") ||
        sql.startsWith("update app.linkedin_delivery_effect_subjects") ||
        sql.startsWith(
          "delete from app.linkedin_delivery_effect_members where subject_id=$1",
        ) ||
        sql ===
          "update app.linkedin_control_executions set possible_dispatch_at=null,revision=revision+1 where id=$1" ||
        sql ===
          "update app.linkedin_control_observations set reason_code='replayed' where execution_id=$1" ||
        sql ===
          "delete from app.linkedin_control_execution_intents where execution_id=$1" ||
        sql === "delete from app.linkedin_role_resumes where role_id=$1"
      )
        throw { code: "55000" };
      if (sql.includes("private.release_linkedin_pre_contact_reservation"))
        return { rows: [{ result: { outcome: state.release } }] };
      return { rows: [] };
    },
  } as unknown as Client;
  return { client, calls, state, parameters };
}
const companyId = "00000000-0000-4000-8000-000000000001";
const memberId = "00000000-0000-4000-8000-000000000002";

test("company-scoped provider fixture retains its Member creator provenance", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  await seedLinkedInRecoveryFixture(fake.client, fixture);
  const provider = fake.calls.findIndex((sql) =>
    sql.startsWith("insert into app.provider_connections"),
  );
  assert.match(fake.calls[provider] ?? "", /created_by_member_id/u);
  assert.deepEqual(fake.parameters[provider], [
    fixture.providerId,
    companyId,
    memberId,
  ]);
});

test("recovered LinkedIn graph retains pins and guards attempted work from release", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  const expected = await seedLinkedInRecoveryFixture(fake.client, fixture);
  fake.calls.length = 0;
  await verifyLinkedInRecoveryFixture(fake.client, expected);
  assert.equal(expected.fingerprint.length, 64);
  assert.equal(
    fake.calls.filter((sql) =>
      sql.startsWith("savepoint linkedin_recovery_guard"),
    ).length,
    15,
  );
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.release_linkedin_pre_contact_reservation"),
    ).length,
    1,
  );
  assert.ok(
    fake.calls.indexOf("set local role provena_worker") <
      fake.calls.findIndex((sql) =>
        sql.includes("private.release_linkedin_pre_contact_reservation"),
      ),
  );
  assert.ok(
    fake.calls.indexOf("reset role") >
      fake.calls.findIndex((sql) =>
        sql.includes("private.release_linkedin_pre_contact_reservation"),
      ),
  );
  assert.equal(fake.calls.at(-1), "rollback");
});
test("a changed restored row fails before any mutating recovery probe", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.calls.length = 0;
  fake.state.changed = true;
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.ok(!fake.calls.includes("begin"));
  assert.ok(
    !fake.calls.some((sql) =>
      sql.includes("private.release_linkedin_pre_contact_reservation"),
    ),
  );
});
test("a missing SQL column cannot masquerade as an immutable-history guard", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.state.wrongGuard = true;
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.equal(fake.calls.at(-1), "rollback");
});
test("uncertain attempted work must remain held after restore", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.state.release = "released";
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.equal(fake.calls.at(-1), "rollback");
});
test("cleanup deletes contact aliases only through the exact fixture role", async () => {
  const fake = fakeClient();
  await cleanLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  assert.match(
    fake.calls.find((sql) =>
      sql.startsWith("delete from app.outreach_contact_identity_keys"),
    ) ?? "",
    /contact_history_id in\(select id from app.outreach_contact_history where role_id=\$1\)/u,
  );
  assert.ok(
    !fake.calls.some((sql) =>
      sql.includes("not in(select id from app.outreach_contact_history)"),
    ),
  );
});
test("inbox fixture binds and redacts through protected worker doors without creating canonical inbound", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  assert.equal(expected.pollId, "00000000-0000-4000-8000-000000000901");
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.claim_linkedin_inbox_poll"),
    ).length,
    2,
  );
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.settle_linkedin_inbox_thread"),
    ).length,
    2,
  );
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.redact_linkedin_inbox_observations"),
    ).length,
    1,
  );
  assert.ok(
    !fake.calls.some((sql) => sql.startsWith("insert into app.messages")),
  );
});
test("unknown-direction synthetic transport refuses any canonical-message creation result", async () => {
  const fake = fakeClient();
  fake.state.canonicalCreated = 1;
  await assert.rejects(
    seedLinkedInRecoveryFixture(
      fake.client,
      linkedInRecoveryFixture(companyId, memberId),
    ),
    /Synthetic LinkedIn recovery proof failed/u,
  );
});

test("delivery recovery seeds protected membership and retains unknown import and Start separately", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  const expected = await seedLinkedInRecoveryFixture(fake.client, fixture);
  assert.equal(
    expected.participationId,
    "00000000-0000-4000-8000-000000000903",
  );
  assert.notEqual(expected.importSubjectId, expected.startSubjectId);
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.ensure_linkedin_stage_participation"),
    ).length,
    1,
  );
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.ensure_linkedin_delivery_effect_subject"),
    ).length,
    2,
  );
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.record_linkedin_delivery_effect_evidence"),
    ).length,
    4,
  );
  for (const table of [
    "linkedin_stage_participations",
    "linkedin_delivery_effect_subjects",
    "linkedin_delivery_effect_members",
  ]) {
    assert.ok(
      fake.calls.some((sql) =>
        sql.includes(`as fingerprint from app.${table}`),
      ),
    );
    assert.ok(
      !fake.calls.some((sql) => sql.startsWith(`insert into app.${table}`)),
    );
  }
  assert.equal(linkedInRecoveryRowIncrements["app.audit_events"], 4n);
  assert.equal(linkedInRecoveryRowIncrements["app.outbox_events"], 0n);
});
test("a stale protected delivery receipt cannot seed a successful backup expectation", async () => {
  const fake = fakeClient();
  fake.state.ledgerOutcome = "stale";
  await assert.rejects(
    seedLinkedInRecoveryFixture(
      fake.client,
      linkedInRecoveryFixture(companyId, memberId),
    ),
    /Synthetic LinkedIn recovery proof failed/u,
  );
});
test("restored delivery lineage cannot lose an uncertainty hold", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.state.ledgerUnknownPreserved = false;
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.equal(fake.calls.at(-1), "rollback");
});
test("semantically inconsistent restored pins fail before mutation probes", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.calls.length = 0;
  fake.state.coherent = false;
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.ok(!fake.calls.includes("begin"));
});
test("delivery cleanup deletes exact effect members before parent subjects", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  await cleanLinkedInRecoveryFixture(fake.client, fixture);
  const member = fake.calls.findIndex((sql) =>
    sql.startsWith("delete from app.linkedin_delivery_effect_members"),
  );
  const subject = fake.calls.findIndex((sql) =>
    sql.startsWith("delete from app.linkedin_delivery_effect_subjects"),
  );
  const participation = fake.calls.findIndex((sql) =>
    sql.startsWith("delete from app.linkedin_stage_participations"),
  );
  assert.ok(member >= 0 && subject > member && participation > subject);
  assert.match(
    fake.calls[member] ?? "",
    /subject_id in\(select id from app.linkedin_delivery_effect_subjects where stage_id=\$1\)/u,
  );
  assert.deepEqual(fake.parameters[member], [fixture.stageId]);
});

test("recovery refuses a missing original pause request at seed time", async () => {
  const fake = fakeClient();
  fake.state.controlsCreated = 0;
  await assert.rejects(
    seedLinkedInRecoveryFixture(
      fake.client,
      linkedInRecoveryFixture(companyId, memberId),
    ),
    /Synthetic LinkedIn recovery proof failed/u,
  );
});
test("restored stage pause remains visible through its original enrollment", async () => {
  const fake = fakeClient();
  const expected = await seedLinkedInRecoveryFixture(
    fake.client,
    linkedInRecoveryFixture(companyId, memberId),
  );
  fake.state.controlInventoryEmpty = true;
  await assert.rejects(
    verifyLinkedInRecoveryFixture(fake.client, expected),
    /Synthetic LinkedIn recovery proof failed/u,
  );
  assert.equal(fake.calls.at(-1), "rollback");
});

test("remote control recovery seeds every new table through fenced doors and Resume", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  const expected = await seedLinkedInRecoveryFixture(fake.client, fixture);
  assert.equal(expected.executionId, "00000000-0000-4000-8000-000000000906");
  assert.ok(
    !fake.calls.some((sql) =>
      sql.includes("private.claim_linkedin_control_executions"),
    ),
  );
  for (const door of [
    "private.mark_linkedin_control_dispatching",
    "private.load_linkedin_control_executions",
    "private.resume_linkedin_role",
  ])
    assert.equal(fake.calls.filter((sql) => sql.includes(door)).length, 1);
  assert.equal(
    fake.calls.filter((sql) =>
      sql.includes("private.record_linkedin_control_result"),
    ).length,
    2,
  );
  for (const table of [
    "linkedin_control_executions",
    "linkedin_control_execution_intents",
    "linkedin_control_observations",
    "linkedin_role_resumes",
  ]) {
    assert.ok(
      fake.calls.some((sql) =>
        sql.includes(`as fingerprint from app.${table}`),
      ),
    );
    assert.ok(
      !fake.calls.some((sql) => sql.startsWith(`insert into app.${table}`)),
    );
    assert.ok((linkedInRecoveryRowIncrements[`app.${table}`] ?? 0n) > 0n);
  }
  const resume = fake.calls.findIndex((sql) =>
    sql.includes("private.resume_linkedin_role"),
  );
  assert.equal(
    JSON.parse(String(fake.parameters[resume]?.[2])).correlationId,
    fixture.stageId,
  );
});
test("a refused Resume cannot seed a successful backup expectation", async () => {
  const fake = fakeClient();
  fake.state.resumeOutcome = "controls_in_flight";
  await assert.rejects(
    seedLinkedInRecoveryFixture(
      fake.client,
      linkedInRecoveryFixture(companyId, memberId),
    ),
    /Synthetic LinkedIn recovery proof failed/u,
  );
});
test("remote control cleanup deletes evidence and links before executions and receipts", async () => {
  const fake = fakeClient();
  const fixture = linkedInRecoveryFixture(companyId, memberId);
  await cleanLinkedInRecoveryFixture(fake.client, fixture);
  const index = (prefix: string) =>
    fake.calls.findIndex((sql) => sql.startsWith(prefix));
  const observation = index("delete from app.linkedin_control_observations");
  const link = index("delete from app.linkedin_control_execution_intents");
  const execution = index("delete from app.linkedin_control_executions");
  const receipt = index("delete from app.linkedin_role_resumes");
  const intent = index("delete from app.linkedin_control_intents");
  assert.ok(
    observation >= 0 &&
      link > observation &&
      execution > link &&
      receipt > execution &&
      intent > receipt,
  );
  assert.ok(
    fake.calls.includes("delete from app.idempotency_records where scope=$1"),
  );
});
