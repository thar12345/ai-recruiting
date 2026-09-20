/** Actual adapter + fake transport cases, run only in the server-only Node child. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  executeScopedSendingHealthProbe,
  scopedHealthProbeFetch,
  type ScopedSendingHealthRequest,
} from "./scoped-sending-health.js";
import type { ScopedOperatorClient } from "./scoped-sending-authority.js";

const id = (n: number) =>
  `85000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const apiKey = "synthetic-health-key-never-use";
const request: ScopedSendingHealthRequest = {
  projectRef: "awlmdhtbmdygijyshhyp",
  campaignId: id(1),
  sendingInboxId: id(2),
  providerConnectionId: id(3),
  providerWorkspaceKey: "synthetic-workspace",
  providerCredentialSha256: `sha256:${createHash("sha256").update(apiKey).digest("hex")}`,
  actorMemberId: id(4),
  actorAuthUserId: id(5),
  correlationId: id(6),
};
const config = {
  environment: "staging" as const,
  directUrl: `postgresql://postgres:synthetic@db.${request.projectRef}.supabase.co:5432/postgres?sslmode=require`,
  apiKey,
  projectRef: request.projectRef,
};
const plan = {
  subscriptions: {
    outreach: { plan_name: "synthetic", product_id: "synthetic" },
  },
};
const endpoint =
  "https://api.instantly.ai/api/v2/workspace-billing/plan-details";

async function main() {
  globalThis.fetch = async () => {
    throw new Error("Unexpected global network request");
  };
  for (const scenario of [
    "accepted",
    "rate_limited",
    "refused",
    "malformed",
    "transport_failed",
    "preflight_refused",
    "preflight_expired",
    "revoked_after_http",
    "expired_after_http",
    "sql_failed",
  ] as const) {
    const started = Date.now();
    let clock = started;
    let fetched = 0;
    let ended = false;
    const writes: Record<string, unknown>[] = [];
    const calls: string[] = [];
    const client: ScopedOperatorClient = {
      connect: async () => {},
      end: async () => {
        ended = true;
      },
      query: async (sql, values) => {
        calls.push(sql);
        if (sql.includes("prepare_scoped_sending_health_probe"))
          return {
            rows: [
              {
                result:
                  scenario === "preflight_refused"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : {
                        schemaVersion: 1,
                        outcome: "ready",
                        probeId: id(7),
                        expiresAt: new Date(
                          started +
                            (scenario === "preflight_expired" ? -1 : 60000),
                        ).toISOString(),
                      },
              },
            ],
          };
        if (sql.includes("finish_scoped_sending_health_probe")) {
          assert.deepEqual(JSON.parse(String(values?.[1])), request);
          const observation = JSON.parse(String(values?.[2])) as Record<
            string,
            unknown
          >;
          assert.deepEqual(Object.keys(observation).sort(), [
            "errorCode",
            "status",
          ]);
          writes.push(observation);
          if (scenario === "sql_failed")
            throw new Error("private row and synthetic-key must not escape");
          return {
            rows: [
              {
                result:
                  scenario === "revoked_after_http"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : {
                        schemaVersion: 1,
                        outcome: "recorded",
                        providerConnectionId: request.providerConnectionId,
                        status: observation.status,
                      },
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const fetchApi: typeof fetch = async (input, init) => {
      fetched++;
      const http = new Request(input, init);
      assert.equal(http.url, endpoint);
      assert.equal(http.method, "GET");
      assert.equal(http.redirect, "error");
      assert.equal(http.headers.get("authorization"), `Bearer ${apiKey}`);
      if (scenario === "expired_after_http") clock += 61000;
      if (scenario === "transport_failed")
        throw new Error("private provider detail");
      return new Response(
        JSON.stringify(
          scenario === "malformed"
            ? { secret: "private provider detail" }
            : plan,
        ),
        {
          status:
            scenario === "rate_limited"
              ? 429
              : scenario === "refused"
                ? 401
                : 200,
          headers: { "content-type": "application/json" },
        },
      );
    };
    const run = executeScopedSendingHealthProbe(config, request, {
      createClient: () => client,
      fetchApi,
      now: () => clock,
    });
    const fails = [
      "preflight_refused",
      "preflight_expired",
      "revoked_after_http",
      "expired_after_http",
      "sql_failed",
    ].includes(scenario);
    if (fails)
      await assert.rejects(run, {
        message: "Scoped staging health probe failed.",
      });
    else {
      const result = await run;
      assert.equal(
        result.status,
        scenario === "accepted"
          ? "connected"
          : scenario === "rate_limited"
            ? "degraded"
            : "disconnected",
      );
      assert.equal(JSON.stringify(result).includes(apiKey), false);
      assert.equal(writes.length, 1);
      assert.equal(writes[0]!.errorCode === null, scenario === "accepted");
    }
    assert.equal(
      fetched,
      ["preflight_refused", "preflight_expired"].includes(scenario) ? 0 : 1,
    );
    if (scenario === "expired_after_http") assert.equal(writes.length, 0);
    assert.equal(ended, true);
    assert.equal(
      calls.filter((sql) => sql === "set local role provena_release_operator")
        .length,
      writes.length + 1,
    );
  }

  for (const change of [
    { environment: "production" as const },
    { projectRef: "wrong" },
    { apiKey: "different" },
    {
      directUrl:
        "postgresql://postgres:synthetic@localhost:5432/postgres?sslmode=require",
    },
  ]) {
    await assert.rejects(
      executeScopedSendingHealthProbe({ ...config, ...change }, request, {
        createClient: () => {
          throw new Error("client must not exist");
        },
      }),
      { message: "Scoped staging health probe failed." },
    );
  }
  const wrongRef = "abcdefghijklmnopqrst";
  await assert.rejects(
    executeScopedSendingHealthProbe(
      {
        ...config,
        projectRef: wrongRef,
        directUrl: `postgresql://postgres:synthetic@db.${wrongRef}.supabase.co:5432/postgres?sslmode=require`,
      },
      { ...request, projectRef: wrongRef },
      {
        createClient: () => {
          throw new Error("client must not exist");
        },
        fetchApi: () => {
          throw new Error("HTTP must not occur");
        },
      },
    ),
    { message: "Scoped staging health probe failed." },
  );
  for (const [url, method] of [
    [endpoint, "POST"],
    [endpoint + "?x=1", "GET"],
    ["https://other.test/api/v2/workspace-billing/plan-details", "GET"],
    ["https://api.instantly.ai/api/v2/accounts", "GET"],
  ]) {
    let calls = 0;
    const guarded = scopedHealthProbeFetch(async () => {
      calls++;
      return new Response();
    });
    await assert.rejects(guarded(url!, { method: method! }));
    assert.equal(calls, 0);
  }
  let calls = 0;
  const guarded = scopedHealthProbeFetch(async () => {
    calls++;
    return new Response();
  });
  await guarded(endpoint);
  await assert.rejects(guarded(endpoint));
  assert.equal(calls, 1);
}
void main();
