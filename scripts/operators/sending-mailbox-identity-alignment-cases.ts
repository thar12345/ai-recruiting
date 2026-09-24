import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  executeSendingMailboxIdentityAlignment,
  parseSendingMailboxIdentityAlignmentRequest,
} from "./sending-mailbox-identity-alignment.js";
import { id, apiKey, config } from "./scoped-sending-empty-campaign-fixture.js";
import { createHash } from "node:crypto";
import type { ScopedOperatorClient } from "./scoped-sending-authority.js";

const baseTime = Date.parse("2026-09-22T12:00:00.000Z");
const email = "synthetic@example.test";
const request = {
  operation: "align_mailbox_identity",
  actorMemberId: id(4),
  actorAuthUserId: id(5),
  idempotencyKey: id(6),
  correlationId: id(7),
  request: {
    grantId: id(50),
    providerCredentialSha256: `sha256:${createHash("sha256").update(apiKey).digest("hex")}`,
  },
};
const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../packages/integrations/test/fixtures/instantly/account-warming-documented.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Record<string, unknown>;
const scenarios = [
  "matches",
  "corrects",
  "replayed",
  "reconcile_match",
  "reconcile_mismatch",
  "wrong_workspace",
  "wrong_account",
  "missing_identity",
  "expired",
  "expired_workspace",
  "refused_admission",
  "expired_admission",
  "rejected_patch",
  "lost_patch",
  "wrong_readback",
  "expired_patch",
  "finish_refused",
  "wrong_generation",
  "unknown_mode",
  "wrong_receipt",
] as const;
async function main() {
  globalThis.fetch = async () => {
    throw new Error("Unexpected global network");
  };
  assert.ok(parseSendingMailboxIdentityAlignmentRequest(request));
  assert.equal(
    parseSendingMailboxIdentityAlignmentRequest({
      ...request,
      request: { ...request.request, firstName: "Replacement" },
    }),
    null,
  );
  assert.equal(
    parseSendingMailboxIdentityAlignmentRequest({
      ...request,
      actorMemberId: "bad",
    }),
    null,
  );
  for (const scenario of scenarios) {
    let time = baseTime,
      connected = false,
      closed = false,
      admitted = false,
      finished = false,
      accountReads = 0,
      patchCalls = 0;
    const http: string[] = [];
    const prepared = {
      schemaVersion: 1,
      outcome: scenario === "replayed" ? "replayed" : "ready",
      alignmentId: id(70),
      grantId: request.request.grantId,
      sendingInboxId: id(2),
      providerConnectionId: id(3),
      providerWorkspaceKey: id(9),
      firstName: "Synthetic",
      lastName: "Sender",
      identityRevision: "2",
      claimGeneration:
        scenario === "wrong_generation" ? "9223372036854775808" : "19",
      mailboxEmail: email,
      expiresAt: new Date(
        baseTime + (scenario === "expired" ? -1 : 60_000),
      ).toISOString(),
      mode: scenario.startsWith("reconcile_")
        ? "reconcile_only"
        : scenario === "unknown_mode"
          ? "unknown"
          : "perform",
    };
    const client: ScopedOperatorClient = {
      connect: async () => {
        connected = true;
      },
      end: async () => {
        closed = true;
      },
      query: async (sql, values) => {
        if (sql.includes("prepare_sending_mailbox_identity_alignment")) {
          assert.deepEqual(values, [
            JSON.stringify(request.request),
            request.actorMemberId,
            request.actorAuthUserId,
            request.idempotencyKey,
            request.correlationId,
          ]);
          return { rows: [{ result: prepared }] };
        }
        if (sql.includes("admit_sending_mailbox_identity_alignment")) {
          assert.equal(accountReads, 1);
          assert.equal(patchCalls, 0);
          assert.deepEqual(values, [
            id(70),
            request.actorMemberId,
            request.actorAuthUserId,
            request.idempotencyKey,
            request.correlationId,
            "19",
          ]);
          if (scenario === "refused_admission")
            return {
              rows: [{ result: { schemaVersion: 1, outcome: "refused" } }],
            };
          admitted = true;
          if (scenario === "expired_admission") time += 61_000;
          return {
            rows: [
              {
                result: {
                  schemaVersion: 1,
                  outcome: "admitted",
                  expiresAt: prepared.expiresAt,
                },
              },
            ],
          };
        }
        if (sql.includes("finish_sending_mailbox_identity_alignment")) {
          finished = true;
          assert.equal(values?.[5], "19");
          assert.deepEqual(JSON.parse(String(values?.[6])), {
            email,
            firstName: "Synthetic",
            lastName: "Sender",
          });
          return {
            rows: [
              {
                result: {
                  schemaVersion: 1,
                  outcome:
                    scenario === "finish_refused" ? "refused" : "confirmed",
                  alignmentId: scenario === "wrong_receipt" ? id(71) : id(70),
                  grantId: request.request.grantId,
                  sendingInboxId: id(2),
                },
              },
            ],
          };
        }
        assert.ok(
          [
            "begin",
            "commit",
            "rollback",
            "set local role provena_release_operator",
            "set local search_path = ''",
            "set local lock_timeout = '2s'",
            "set local statement_timeout = '10s'",
          ].includes(sql),
        );
        return { rows: [] };
      },
    };
    const fetchApi: typeof fetch = async (input, init) => {
      const wire = new Request(input, init);
      const url = new URL(wire.url);
      http.push(`${wire.method} ${url.pathname}`);
      assert.equal(url.origin, "https://api.instantly.ai");
      assert.equal(wire.redirect, "error");
      if (url.pathname === "/api/v2/workspaces/current") {
        assert.equal(wire.method, "GET");
        if (scenario === "expired_workspace") time += 61_000;
        return Response.json({
          id: scenario === "wrong_workspace" ? id(99) : id(9),
        });
      }
      assert.equal(
        decodeURIComponent(url.pathname),
        `/api/v2/accounts/${email}`,
      );
      if (wire.method === "PATCH") {
        assert.ok(admitted);
        assert.equal(++patchCalls, 1);
        // These exact two fields exclude signature, warmup, slow-ramp and caps.
        assert.deepEqual(await wire.json(), {
          first_name: "Synthetic",
          last_name: "Sender",
        });
        if (scenario === "lost_patch")
          throw new Error("synthetic transport loss");
        if (scenario === "expired_patch") time += 61_000;
        return scenario === "rejected_patch"
          ? Response.json({ message: "synthetic rejection" }, { status: 429 })
          : Response.json({ success: true });
      }
      assert.equal(wire.method, "GET");
      accountReads++;
      const matched =
        [
          "matches",
          "reconcile_match",
          "finish_refused",
          "wrong_receipt",
        ].includes(scenario) ||
        (accountReads === 2 && scenario !== "wrong_readback");
      return Response.json({
        ...fixture,
        email: scenario === "wrong_account" ? "other@example.test" : email,
        first_name:
          scenario === "missing_identity"
            ? null
            : matched
              ? " Synthetic "
              : "Other",
        last_name: matched ? "Sender " : "Identity",
      });
    };
    const success = [
      "matches",
      "corrects",
      "replayed",
      "reconcile_match",
    ].includes(scenario);
    const execution = executeSendingMailboxIdentityAlignment(config, request, {
      createClient: () => client,
      fetchApi,
      now: () => time,
    });
    if (success)
      assert.deepEqual(await execution, {
        outcome: scenario === "replayed" ? "replayed" : "confirmed",
        alignmentId: id(70),
        grantId: request.request.grantId,
        sendingInboxId: id(2),
      });
    else
      await assert.rejects(
        execution,
        /^Error: Sending mailbox identity alignment failed\.$/,
      );
    assert.ok(connected && closed);
    assert.equal(
      patchCalls,
      [
        "corrects",
        "rejected_patch",
        "lost_patch",
        "wrong_readback",
        "expired_patch",
      ].includes(scenario)
        ? 1
        : 0,
      scenario,
    );
    if (
      ["replayed", "expired", "wrong_generation", "unknown_mode"].includes(
        scenario,
      )
    )
      assert.equal(http.length, 0, scenario);
    if (scenario === "reconcile_mismatch") assert.equal(admitted, false);
    if (
      [
        "reconcile_mismatch",
        "wrong_readback",
        "rejected_patch",
        "lost_patch",
        "expired_patch",
        "refused_admission",
      ].includes(scenario)
    )
      assert.equal(finished, false, scenario);
  }
  for (const invalid of [
    { ...config, environment: "staging" as const },
    {
      ...config,
      directUrl:
        "postgresql://postgres:synthetic@remote.example:54322/postgres",
    },
    { ...config, apiKey: "different-key" },
  ]) {
    await assert.rejects(
      executeSendingMailboxIdentityAlignment(invalid, request, {
        createClient: () => {
          throw new Error("must refuse before connection");
        },
        fetchApi: async () => {
          throw new Error("must refuse before HTTP");
        },
      }),
      /^Error: Sending mailbox identity alignment failed\.$/,
    );
  }
}
void main();
