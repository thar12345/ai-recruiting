/** Real adapters with injected synthetic HTTP only; invoked by the adjacent test. */
import assert from "node:assert/strict";
import { serializeProviderCampaign } from "@provena/application";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import {
  executeScopedSendingAdoption,
  scopedAdoptionFetch,
  exhaustEmptyAdoptionInventory,
} from "./scoped-sending-adoption.js";
import type { ScopedOperatorClient } from "./scoped-sending-authority.js";

import {
  id,
  apiKey,
  source,
  request,
  config,
} from "./scoped-sending-empty-campaign-fixture.js";

async function main() {
  globalThis.fetch = async () => {
    throw new Error("Unexpected global network request");
  };
  const copy = await serializeProviderCampaign(
    source.copy,
    campaignBodySanitizer,
  );
  assert.equal(copy.ok, true);
  if (!copy.ok) throw new Error("synthetic copy invalid");
  for (const scenario of [
    "draft",
    "paused",
    "active",
    "unsafe",
    "wrong_mailbox",
    "changed_copy",
    "identity_wrong",
    "identity_missing",
    "identity_changed",
    "identity_wrong_account",
    "unknown_evergreen",
    "changed_snapshot",
    "leads",
    "subsequences",
    "sent",
    "inbound",
    "provider_refused",
    "preflight_refused",
    "expired",
    "quota_refused",
    "quota_expired",
    "finalize_refused",
    "pagination_loop",
    "replayed",
    "workspace_blank",
    "workspace_wrong",
    "workspace_malformed",
    "workspace_refused",
    "workspace_binding_refused",
    "rate_limited",
    "rate_limited_no_header",
    "finish_lost",
  ]) {
    const start = Date.now();
    let clock = start;
    let reads = 0;
    let finishes = 0;
    let admissions = 0;
    let preparations = 0;
    let bindings = 0;
    let cooldowns = 0;
    let closed = false;
    const paths: string[] = [];
    let accountReads = 0;
    const prepared = {
      schemaVersion: 1,
      outcome: "ready",
      adoptionId: id(40),
      expiresAt: new Date(start + 60000).toISOString(),
      providerCampaignId: id(41),
      externalCampaignId: id(42),
      mailboxEmail: source.mailboxEmail,
      sourceVersionId: id(20),
      acknowledgedSourceVersionId: source.copy.versionId,
      acknowledgedPayloadSha256: copy.value.payloadSha256,
      acknowledgedSource: source,
      createControlRequestId: id(43),
      expectedName: `provena:${id(1)}:${id(2)}`,
      acknowledgedDay: source.day,
      acknowledgedDailyMaxLeads: 30,
      historyThrough: new Date(start).toISOString(),
    };
    const client: ScopedOperatorClient = {
      connect: async () => {},
      end: async () => {
        closed = true;
      },
      query: async (sql, values) => {
        if (sql.includes("prepare_scoped_sending_adoption")) {
          preparations++;
          return {
            rows: [
              {
                result:
                  scenario === "preflight_refused"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : scenario === "replayed" ||
                        (scenario === "finish_lost" && finishes === 1)
                      ? {
                          schemaVersion: 1,
                          outcome: "replayed",
                          grantId: id(50),
                          providerCampaignId: id(41),
                        }
                      : scenario === "workspace_blank" && preparations === 1
                        ? { schemaVersion: 1, outcome: "workspace_required" }
                        : prepared,
              },
            ],
          };
        }
        if (sql.includes("bind_scoped_sending_adoption_workspace")) {
          bindings++;
          assert.equal(values?.[5], id(80));
          return {
            rows: [
              {
                result: {
                  schemaVersion: 1,
                  outcome:
                    scenario === "workspace_binding_refused"
                      ? "refused"
                      : scenario === "workspace_blank"
                        ? "bound"
                        : "replayed",
                },
              },
            ],
          };
        }
        if (sql.includes("record_scoped_sending_adoption_history_cooldown")) {
          cooldowns++;
          assert.equal(
            values?.[6],
            scenario === "rate_limited" ? 120000 : 60000,
          );
          return {
            rows: [{ result: { schemaVersion: 1, outcome: "recorded" } }],
          };
        }
        if (sql.includes("admit_scoped_sending_adoption_history")) {
          admissions++;
          if (scenario === "quota_expired") clock = start + 60001;
          return {
            rows: [
              {
                result: {
                  schemaVersion: 1,
                  outcome:
                    scenario === "quota_refused" ? "refused" : "admitted",
                },
              },
            ],
          };
        }
        if (sql.includes("finish_scoped_sending_adoption")) {
          finishes++;
          assert.deepEqual(JSON.parse(String(values?.[1])), request.scope);
          const observation = JSON.parse(String(values?.[6]));
          assert.equal(observation.historyThrough, prepared.historyThrough);
          assert.equal(observation.payloadSha256, copy.value.payloadSha256);
          assert.equal(observation.sentCount, 0);
          assert.equal(observation.inboundComplete, true);
          if (scenario === "finish_lost")
            throw new Error("Synthetic committed finish response lost");
          return {
            rows: [
              {
                result:
                  scenario === "finalize_refused"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : {
                        schemaVersion: 1,
                        outcome: "approved",
                        grantId: id(50),
                        providerCampaignId: id(41),
                      },
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const fetchApi: typeof fetch = async (input, init) => {
      const http = new Request(input, init),
        url = new URL(http.url);
      paths.push(url.pathname);
      assert.equal(http.redirect, "error");
      let body: unknown = { items: [], next_starting_after: null };
      if (url.pathname === "/api/v2/workspaces/current") {
        assert.equal(http.method, "GET");
        assert.equal(http.headers.get("authorization"), `Bearer ${apiKey}`);
        assert.equal(preparations, 1);
        return new Response(
          JSON.stringify({
            id:
              scenario === "workspace_wrong"
                ? id(81)
                : scenario === "workspace_malformed"
                  ? null
                  : id(80),
          }),
          { status: scenario === "workspace_refused" ? 403 : 200 },
        );
      } else if (
        decodeURIComponent(url.pathname) ===
        `/api/v2/accounts/${source.mailboxEmail}`
      ) {
        assert.equal(http.method, "GET");
        accountReads++;
        body = {
          email:
            scenario === "identity_wrong_account"
              ? "other@example.test"
              : source.mailboxEmail,
          first_name: source.copy.sender.firstName,
          last_name:
            scenario === "identity_missing"
              ? undefined
              : scenario === "identity_wrong" ||
                  (scenario === "identity_changed" && accountReads === 2)
                ? "Another"
                : source.copy.sender.lastName,
          status: 1,
          setup_pending: false,
          warmup_status: 1,
        };
      } else if (url.pathname === `/api/v2/campaigns/${id(42)}`) {
        reads++;
        body = {
          id: id(42),
          name: prepared.expectedName,
          status: scenario === "active" ? 1 : scenario === "paused" ? 2 : 0,
          email_list: [
            scenario === "wrong_mailbox"
              ? "other@example.test"
              : source.mailboxEmail,
          ],
          daily_limit: scenario === "changed_snapshot" && reads === 2 ? 9 : 10,
          daily_max_leads: 30,
          stop_on_reply: scenario !== "unsafe",
          open_tracking: false,
          link_tracking: false,
          insert_unsubscribe_header: false,
          is_evergreen: scenario === "unknown_evergreen" ? null : false,
          sequences: scenario === "changed_copy" ? [] : copy.value.sequences,
          campaign_schedule: {
            start_date: source.day.policyDay,
            end_date: source.day.policyDay,
            schedules: [
              {
                timezone: source.day.timezone,
                timing: { from: "08:00", to: "16:00" },
                days: { "1": true },
              },
            ],
          },
        };
      } else if (url.pathname === "/api/v2/leads/list") {
        assert.equal(http.method, "POST");
        assert.deepEqual(await http.json(), { campaign: id(42), limit: 100 });
        if (scenario === "leads")
          body = {
            items: [
              {
                id: id(60),
                campaign: id(42),
                email: "other@example.test",
                status: 1,
                email_reply_count: 0,
                status_summary: {},
              },
            ],
          };
        if (scenario === "pagination_loop")
          body = { items: [], next_starting_after: id(61) };
      } else if (
        url.pathname === "/api/v2/subsequences" &&
        scenario === "subsequences"
      )
        body = { items: [{ id: id(60), parent_campaign: id(42) }] };
      else if (url.pathname === "/api/v2/emails") {
        assert.ok(admissions >= 1);
        if (scenario.startsWith("rate_limited"))
          return new Response("{}", {
            status: 429,
            headers:
              scenario === "rate_limited" ? { "retry-after": "120" } : {},
          });
        const sent = url.searchParams.get("email_type") === "sent";
        if ((scenario === "sent" && sent) || (scenario === "inbound" && !sent))
          body = {
            items: [
              {
                id: id(60),
                message_id: "synthetic-message",
                campaign_id: id(42),
                eaccount: source.mailboxEmail,
                timestamp_created: new Date(start - 1).toISOString(),
                timestamp_email: new Date(start - 1).toISOString(),
                subject: "Synthetic",
                to_address_email_list: "candidate@example.test",
                body: { text: "Synthetic" },
                ue_type: sent ? 1 : 2,
              },
            ],
          };
        if (scenario === "expired") clock = start + 60001;
      } else assert.ok(url.pathname === "/api/v2/subsequences");
      return new Response(JSON.stringify(body), {
        status: scenario === "provider_refused" ? 503 : 200,
        headers: { "content-type": "application/json" },
      });
    };
    const run = executeScopedSendingAdoption(config, request, {
      createClient: () => client,
      fetchApi,
      now: () => clock,
    });
    if (["draft", "paused", "workspace_blank", "replayed"].includes(scenario)) {
      assert.deepEqual(await run, {
        outcome: scenario === "replayed" ? "replayed" : "approved",
        grantId: id(50),
        providerCampaignId: id(41),
      });
      assert.equal(admissions, scenario === "replayed" ? 0 : 2);
      assert.equal(reads, scenario === "replayed" ? 0 : 2);
      assert.equal(paths.length, scenario === "replayed" ? 0 : 9);
      assert.equal(finishes, scenario === "replayed" ? 0 : 1);
    } else {
      await assert.rejects(run, { message: "Scoped sending adoption failed." });
      assert.equal(
        finishes,
        ["finalize_refused", "finish_lost"].includes(scenario) ? 1 : 0,
      );
    }
    if (["quota_refused", "quota_expired"].includes(scenario))
      assert.equal(paths.includes("/api/v2/emails"), false);
    if (scenario === "preflight_refused") assert.equal(paths.length, 0);
    if (
      ["workspace_wrong", "workspace_malformed", "workspace_refused"].includes(
        scenario,
      )
    ) {
      assert.equal(bindings, 0);
      assert.equal(paths.length, 1);
    }
    if (scenario === "workspace_binding_refused") assert.equal(paths.length, 1);
    if (scenario === "workspace_blank") assert.equal(preparations, 2);
    assert.equal(cooldowns, scenario.startsWith("rate_limited") ? 1 : 0);
    assert.equal(closed, true);
    if (scenario === "finish_lost") {
      assert.deepEqual(
        await executeScopedSendingAdoption(config, request, {
          createClient: () => client,
          fetchApi,
          now: () => clock,
        }),
        { outcome: "replayed", grantId: id(50), providerCampaignId: id(41) },
      );
      assert.equal(paths.length, 9);
      assert.equal(finishes, 1);
    }
  }
  for (const patch of [
    { environment: "production" as const },
    { apiKey: "different" },
    { directUrl: "postgresql://postgres:synthetic@host.example/postgres" },
  ])
    await assert.rejects(
      executeScopedSendingAdoption({ ...config, ...patch }, request, {
        createClient: () => {
          throw new Error("Must not connect");
        },
      }),
      { message: "Scoped sending adoption failed." },
    );
  let page = 0;
  await exhaustEmptyAdoptionInventory(async () => ({
    outcome: "accepted",
    value: {
      items: [],
      nextCursor: ++page === 1 ? id(90) : null,
      pagination: page === 1 ? "more" : "exhausted",
    },
  }));
  assert.equal(page, 2);
  await assert.rejects(
    exhaustEmptyAdoptionInventory(async () => ({
      outcome: "accepted",
      value: { items: [], nextCursor: id(++page), pagination: "more" },
    })),
  );
  for (const [url, method] of [
    ["https://other.test/api/v2/emails", "GET"],
    ["https://api.instantly.ai/api/v2/campaigns/other", "GET"],
    ["https://api.instantly.ai/api/v2/leads/add", "POST"],
  ]) {
    let calls = 0;
    const guarded = scopedAdoptionFetch(
      async () => {
        calls++;
        return new Response();
      },
      {
        externalCampaignId: id(42),
        mailboxEmail: source.mailboxEmail,
        historyThrough: new Date().toISOString(),
        expiresAt: Date.now() + 1000,
      },
      async () => {},
    );
    await assert.rejects(guarded(url!, { method: method! }));
    assert.equal(calls, 0);
  }
}
void main();
