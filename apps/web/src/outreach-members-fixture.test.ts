// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  connections: [] as Array<{
    application_name: string;
    connectionString: string;
  }>,
  events: [] as string[],
  queries: [] as Array<{
    login: "owner" | "worker";
    sql: string;
    values: readonly unknown[];
  }>,
  failWorkerQuery: null as string | null,
  missingScope: false,
  providerEffects: 3,
  scope: {
    enrollment_id: "11111111-1111-4111-8111-111111111111",
    version_id: "22222222-2222-4222-8222-222222222222",
    execution_id: "33333333-3333-4333-8333-333333333333",
    occurred_at: new Date("2026-09-10T10:00:00.000Z"),
    provider_connection_id: "44444444-4444-4444-8444-444444444444",
    provider_campaign_id: "55555555-5555-4555-8555-555555555555",
    campaign_external_id: "synthetic-provider-campaign",
    lead_email: "synthetic-candidate@example.test",
    mailbox_address: "synthetic-sender@example.test",
  },
}));

vi.mock("pg", () => ({
  Client: class {
    readonly login: "owner" | "worker";
    constructor(options: {
      application_name: string;
      connectionString: string;
    }) {
      this.login =
        options.application_name === "provena_e2e_members_worker"
          ? "worker"
          : "owner";
      database.connections.push(options);
      database.events.push(`${this.login}:construct`);
    }
    async connect() {
      database.events.push(`${this.login}:connect`);
    }
    async end() {
      database.events.push(`${this.login}:end`);
    }
    async query(statement: string, values: readonly unknown[] = []) {
      const sql = statement.replace(/\s+/gu, " ").trim();
      database.events.push(`${this.login}:${sql}`);
      database.queries.push({ login: this.login, sql, values });
      // Canonical fixture ownership is not worker authority. This deliberately
      // rejects the SET ROLE path that a permissive local owner hid from CI.
      if (/\bset\b.*\brole\s+provena_worker\b|\bgrant\b/iu.test(sql))
        throw new Error("Unexpected runtime privilege change");
      if (
        this.login === "worker" &&
        sql.includes(database.failWorkerQuery ?? "\u0000")
      )
        throw new Error("Synthetic worker query failure");
      if (
        [
          "begin",
          "commit",
          "rollback",
          "set local role provena_migrator",
          "set constraints all deferred",
        ].includes(sql)
      )
        return { rows: [] };
      if (this.login === "owner") {
        if (
          sql ===
          "select count(*)::integer as total from app.idempotency_records where scope = 'provider_effect:instantly'"
        )
          return { rows: [{ total: database.providerEffects }] };
        if (sql.startsWith("select enrollment.id as enrollment_id"))
          return { rows: database.missingScope ? [] : [database.scope] };
        if (sql.startsWith("select id from app.enrollment_control_transitions"))
          return {
            rows: database.missingScope ? [] : [{ id: "synthetic-transition" }],
          };
        throw new Error("Unexpected owner operation");
      }
      if (sql.includes("private.record_sending_observation("))
        return { rows: [{ observation_id: "synthetic-observation" }] };
      if (sql.includes("private.record_send_confirmed("))
        return {
          rows: [{ outcome: "recorded", message_id: "synthetic-message" }],
        };
      if (sql.includes("private.settle_sending_observation_attribution("))
        return { rows: [{ outcome: "settled" }] };
      if (sql.includes("private.record_reply("))
        return { rows: [{ outcome: "recorded" }] };
      if (sql.includes("private.claim_enrollment_control_request("))
        return {
          rows: [
            {
              outcome: "claimed",
              control_generation: "7",
              provider_campaign_id: database.scope.provider_campaign_id,
            },
          ],
        };
      if (sql.includes("private.mark_enrollment_control_request_dispatched("))
        return { rows: [{ outcome: "dispatched" }] };
      if (sql.includes("private.record_enrollment_stopped("))
        return { rows: [{ outcome: "stopped" }] };
      if (sql.includes("private.record_enrollment_resumed("))
        return { rows: [{ outcome: "resumed" }] };
      throw new Error("Unexpected worker operation");
    }
  },
}));

import {
  applySyntheticMemberSendingObservation,
  confirmSyntheticMemberSendingControl,
  readInstantlyProviderEffectCount,
} from "../e2e/outreach-members-fixture";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment";

const roleId = "synthetic-role";
const membershipId = "synthetic-membership";

function workerQueries() {
  return database.queries.filter((query) => query.login === "worker");
}

function expectSeparatedWorkerTransaction(success: boolean) {
  expect(
    database.connections.map(({ connectionString }) => connectionString),
  ).toEqual([resolveLocalDatabaseConnectionUrl(), localWorkerDatabaseUrl]);
  const ownerCommit = database.events.indexOf("owner:commit");
  const ownerEnd = database.events.indexOf("owner:end");
  const workerConstruct = database.events.indexOf("worker:construct");
  expect(ownerCommit).toBeGreaterThan(0);
  expect(ownerEnd).toBeGreaterThan(ownerCommit);
  expect(workerConstruct).toBeGreaterThan(ownerEnd);
  expect(database.events.indexOf("worker:connect")).toBeGreaterThan(
    workerConstruct,
  );
  const queries = workerQueries();
  expect(queries[0]?.sql).toBe("begin");
  expect(queries.at(-1)?.sql).toBe(success ? "commit" : "rollback");
  expect(database.events.at(-1)).toBe("worker:end");
  for (const { sql } of queries) {
    expect(sql).not.toMatch(/\b(?:set|grant)\b/iu);
    expect(sql).not.toMatch(/\bapp\./iu);
    expect(sql).toMatch(/^(?:begin|commit|rollback|select .*private\.)/u);
  }
  expect(
    database.queries
      .filter((query) => query.login === "owner")
      .every(({ sql }) => !sql.includes("private.")),
  ).toBe(true);
}

beforeEach(() => {
  database.connections.length = 0;
  database.events.length = 0;
  database.queries.length = 0;
  database.failWorkerQuery = null;
  database.missingScope = false;
  database.providerEffects = 3;
});

describe("Sending browser fixtures use the real worker login", () => {
  it("retains a nonzero global provider-effect baseline without opening a worker or altering history", async () => {
    await expect(readInstantlyProviderEffectCount()).resolves.toBe(3);
    expect(database.connections).toHaveLength(1);
    expect(database.events.slice(-2)).toEqual(["owner:commit", "owner:end"]);
    expect(
      database.queries.filter(({ sql }) => sql.startsWith("select")),
    ).toEqual([
      {
        login: "owner",
        sql: "select count(*)::integer as total from app.idempotency_records where scope = 'provider_effect:instantly'",
        values: [],
      },
    ]);
    expect(
      database.queries.every(
        ({ sql }) => !/\b(?:insert|update|delete|grant)\b/iu.test(sql),
      ),
    ).toBe(true);
  });

  it.each(["first_send", "final_send"] as const)(
    "records and attributes %s only after committing the owner scope",
    async (event) => {
      await applySyntheticMemberSendingObservation(roleId, membershipId, event);
      expectSeparatedWorkerTransaction(true);
      expect(
        database.queries.find(
          ({ login, sql }) => login === "owner" && sql.startsWith("select"),
        )?.values,
      ).toEqual([roleId, membershipId, event === "final_send" ? 2 : 1]);
      expect(
        workerQueries()
          .filter(({ sql }) => sql.startsWith("select"))
          .map(({ sql }) => /private\.([a-z_]+)/u.exec(sql)?.[1]),
      ).toEqual([
        "record_sending_observation",
        "record_send_confirmed",
        "settle_sending_observation_attribution",
      ]);
      const attribution = workerQueries().find(({ sql }) =>
        sql.includes("settle_sending_observation_attribution"),
      );
      expect(attribution?.values.slice(0, 4)).toEqual([
        "synthetic-observation",
        database.scope.execution_id,
        database.scope.version_id,
        "synthetic-message",
      ]);
    },
  );

  it("records a matched reply on the worker connection without send attribution", async () => {
    await applySyntheticMemberSendingObservation(roleId, membershipId, "reply");
    expectSeparatedWorkerTransaction(true);
    expect(
      workerQueries()
        .filter(({ sql }) => sql.startsWith("select"))
        .map(({ sql }) => /private\.([a-z_]+)/u.exec(sql)?.[1]),
    ).toEqual(["record_sending_observation", "record_reply"]);
    expect(
      workerQueries()
        .find(({ sql }) => sql.includes("private.record_reply("))
        ?.values.slice(0, 4),
    ).toEqual([
      database.scope.enrollment_id,
      "synthetic-observation",
      database.scope.provider_connection_id,
      database.scope.provider_campaign_id,
    ]);
  });

  it.each([
    ["stop", "manual", "record_enrollment_stopped"],
    ["resume", "mailbox_unusable", "record_enrollment_resumed"],
  ] as const)(
    "claims, dispatches and confirms %s with the same worker transaction",
    async (kind, cause, command) => {
      await confirmSyntheticMemberSendingControl(
        roleId,
        membershipId,
        kind,
        cause,
      );
      expectSeparatedWorkerTransaction(true);
      expect(
        database.queries.find(
          ({ login, sql }) => login === "owner" && sql.startsWith("select"),
        )?.values,
      ).toEqual([roleId, membershipId, kind, cause]);
      const queries = workerQueries().filter(({ sql }) =>
        sql.startsWith("select"),
      );
      expect(
        queries.map(({ sql }) => /private\.([a-z_]+)/u.exec(sql)?.[1]),
      ).toEqual([
        "claim_enrollment_control_request",
        "mark_enrollment_control_request_dispatched",
        command,
      ]);
      const claimToken = queries[0]?.values[1];
      expect(claimToken).toEqual(expect.any(String));
      expect(queries[1]?.values).toEqual(["synthetic-transition", claimToken]);
      expect(queries[2]?.values).toEqual([
        "synthetic-transition",
        claimToken,
        "7",
        database.scope.provider_campaign_id,
      ]);
    },
  );

  it("rolls back and closes the worker if send recording fails", async () => {
    database.failWorkerQuery = "private.record_send_confirmed(";
    await expect(
      applySyntheticMemberSendingObservation(
        roleId,
        membershipId,
        "first_send",
      ),
    ).rejects.toThrow("Synthetic Members worker failed");
    expectSeparatedWorkerTransaction(false);
    expect(
      workerQueries().some(({ sql }) =>
        sql.includes("settle_sending_observation_attribution"),
      ),
    ).toBe(false);
    expect(database.events).not.toContain("worker:commit");
  });

  it("rolls back and closes the worker if control readback fails", async () => {
    database.failWorkerQuery = "private.record_enrollment_resumed(";
    await expect(
      confirmSyntheticMemberSendingControl(
        roleId,
        membershipId,
        "resume",
        "mailbox_unusable",
      ),
    ).rejects.toThrow("Synthetic Members worker failed");
    expectSeparatedWorkerTransaction(false);
    expect(database.events).not.toContain("worker:commit");
  });

  it("opens no worker connection when the owner cannot resolve exact scope", async () => {
    database.missingScope = true;
    await expect(
      applySyntheticMemberSendingObservation(
        roleId,
        membershipId,
        "first_send",
      ),
    ).rejects.toThrow("exactly one execution");
    expect(database.connections).toHaveLength(1);
    expect(database.events.slice(-2)).toEqual(["owner:rollback", "owner:end"]);
  });
});
