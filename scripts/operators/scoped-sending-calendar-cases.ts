import assert from "node:assert/strict";
import { serializeProviderCampaign } from "@provena/application";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import {
  executeScopedSendingCalendar,
  parseScopedSendingCalendarRequest,
} from "./scoped-sending-calendar.js";
import {
  id,
  source,
  request as adoption,
  config,
} from "./scoped-sending-empty-campaign-fixture.js";
import type { ScopedOperatorClient } from "./scoped-sending-authority.js";

const request = {
  operation: "amend_calendar",
  actorMemberId: id(4),
  actorAuthUserId: id(5),
  idempotencyKey: id(6),
  correlationId: id(7),
  request: {
    grantId: id(50),
    timeZone: "Asia/Tokyo",
    providerCredentialSha256: adoption.scope.providerCredentialSha256,
  },
};

async function main() {
  globalThis.fetch = async () => {
    throw new Error("Unexpected global network request");
  };
  const copy = await serializeProviderCampaign(
    source.copy,
    campaignBodySanitizer,
  );
  if (!copy.ok) throw new Error("Invalid synthetic copy");
  for (const scenario of [
    "amended",
    "replayed",
    "refused",
    "wrong_workspace",
    "active",
    "changed_copy",
    "identity_wrong",
    "identity_missing",
    "identity_changed",
    "identity_wrong_account",
    "leads",
    "quota_refused",
    "rate_limited",
    "expired",
    "finish_refused",
    "finish_lost",
  ]) {
    const start = Date.now();
    let clock = start,
      reads = 0,
      finishes = 0,
      admissions = 0,
      cooldowns = 0,
      closed = false;
    const paths: string[] = [];
    let accountReads = 0;
    const prepared = {
      schemaVersion: 1,
      outcome: "ready",
      calendarId: id(40),
      grantId: id(50),
      providerCampaignId: id(41),
      campaignId: id(1),
      sendingInboxId: id(2),
      providerConnectionId: id(3),
      providerWorkspaceKey: id(80),
      providerCredentialSha256: adoption.scope.providerCredentialSha256,
      expiresAt: new Date(start + 60000).toISOString(),
      historyThrough: new Date(start).toISOString(),
      externalCampaignId: id(42),
      mailboxEmail: source.mailboxEmail,
      sourceVersionId: id(20),
      acknowledgedSourceVersionId: source.copy.versionId,
      acknowledgedPayloadSha256: copy.value.payloadSha256,
      acknowledgedSource: source,
      acknowledgedDay: source.day,
      acknowledgedDailyMaxLeads: 30,
      createControlRequestId: id(43),
      expectedName: `provena:${id(1)}:${id(2)}`,
    };
    const receipt = {
      schemaVersion: 1,
      outcome: "amended",
      calendarId: id(40),
      grantId: id(50),
      providerCampaignId: id(41),
    };
    const client: ScopedOperatorClient = {
      connect: async () => {},
      end: async () => {
        closed = true;
      },
      query: async (sql, values) => {
        if (sql.includes("prepare_scoped_sending_calendar")) {
          assert.deepEqual(JSON.parse(String(values?.[0])), request.request);
          return {
            rows: [
              {
                result:
                  scenario === "refused"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : scenario === "replayed" ||
                        (scenario === "finish_lost" && finishes === 1)
                      ? { ...receipt, outcome: "replayed" }
                      : prepared,
              },
            ],
          };
        }
        if (sql.includes("admit_scoped_sending_calendar_history")) {
          admissions++;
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
        if (sql.includes("record_scoped_sending_calendar_history_cooldown")) {
          cooldowns++;
          assert.equal(values?.[6], 90000);
          return {
            rows: [{ result: { schemaVersion: 1, outcome: "recorded" } }],
          };
        }
        if (sql.includes("finish_scoped_sending_calendar")) {
          finishes++;
          const observed = JSON.parse(String(values?.[6]));
          assert.equal(observed.payloadSha256, copy.value.payloadSha256);
          assert.equal(observed.historyThrough, prepared.historyThrough);
          assert.equal(observed.leadCount, 0);
          assert.equal(observed.status, "paused");
          if (scenario === "finish_lost")
            throw new Error("Synthetic committed response lost");
          return {
            rows: [
              {
                result:
                  scenario === "finish_refused"
                    ? { schemaVersion: 1, outcome: "refused" }
                    : receipt,
              },
            ],
          };
        }
        assert.ok(!sql.includes("bind_scoped_sending_adoption_workspace"));
        return { rows: [] };
      },
    };
    const fetchApi: typeof fetch = async (input, init) => {
      const http = new Request(input, init),
        url = new URL(http.url);
      paths.push(url.pathname);
      assert.equal(http.redirect, "error");
      let body: unknown = { items: [], next_starting_after: null };
      if (url.pathname === "/api/v2/workspaces/current")
        body = { id: scenario === "wrong_workspace" ? id(81) : id(80) };
      else if (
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
          status: scenario === "active" ? 1 : 2,
          email_list: [source.mailboxEmail],
          daily_limit: 10,
          daily_max_leads: 30,
          stop_on_reply: true,
          open_tracking: false,
          link_tracking: false,
          insert_unsubscribe_header: false,
          is_evergreen: false,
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
      } else if (url.pathname === "/api/v2/emails") {
        assert.ok(admissions > 0);
        if (scenario === "rate_limited")
          return new Response("{}", {
            status: 429,
            headers: { "retry-after": "90" },
          });
        if (scenario === "expired") clock = start + 60001;
      } else assert.equal(url.pathname, "/api/v2/subsequences");
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    };
    const run = () =>
      executeScopedSendingCalendar(config, request, {
        createClient: () => client,
        fetchApi,
        now: () => clock,
      });
    if (["amended", "replayed"].includes(scenario)) {
      assert.deepEqual(await run(), {
        outcome: scenario,
        calendarId: id(40),
        grantId: id(50),
        providerCampaignId: id(41),
      });
      assert.equal(paths.length, scenario === "replayed" ? 0 : 9);
      assert.equal(reads, scenario === "replayed" ? 0 : 2);
      assert.equal(finishes, scenario === "replayed" ? 0 : 1);
    } else {
      await assert.rejects(run(), {
        message: "Scoped sending calendar operation failed.",
      });
      assert.equal(
        finishes,
        ["finish_refused", "finish_lost"].includes(scenario) ? 1 : 0,
      );
    }
    if (scenario === "finish_lost") {
      assert.equal((await run()).outcome, "replayed");
      assert.equal(paths.length, 9);
      assert.equal(finishes, 1);
    }
    if (scenario === "refused") assert.equal(paths.length, 0);
    if (scenario === "wrong_workspace") assert.equal(paths.length, 1);
    if (scenario === "quota_refused")
      assert.equal(paths.includes("/api/v2/emails"), false);
    assert.equal(cooldowns, scenario === "rate_limited" ? 1 : 0);
    assert.equal(closed, true);
  }
  for (const patch of [
    { environment: "production" as const },
    { environment: "staging" as const },
    { directUrl: "postgresql://postgres:synthetic@host.example/postgres" },
    { apiKey: "wrong" },
  ])
    await assert.rejects(
      executeScopedSendingCalendar({ ...config, ...patch }, request, {
        createClient: () => {
          throw new Error("Must not connect");
        },
      }),
      { message: "Scoped sending calendar operation failed." },
    );
  for (const patch of [
    { timeZone: "UTC" },
    { grantId: "invalid" },
    { providerCredentialSha256: "invalid" },
    { days: [] },
    { memberIds: [] },
  ])
    assert.equal(
      parseScopedSendingCalendarRequest({
        ...request,
        request: { ...request.request, ...patch },
      }),
      null,
    );
  for (const outcome of ["restored", "replayed", "not_due", "conflict"]) {
    let queries = 0,
      closed = false;
    const result = await executeScopedSendingCalendar(
      { environment: "local", directUrl: config.directUrl },
      { operation: "restore_calendar", grantId: id(50) },
      {
        createClient: () => ({
          connect: async () => {},
          end: async () => {
            closed = true;
          },
          query: async (sql, values) => {
            if (sql.startsWith("select")) {
              queries++;
              assert.equal(
                sql,
                "select private.restore_expired_scoped_sending_calendar($1::uuid) as result",
              );
              assert.deepEqual(values, [id(50)]);
              return { rows: [{ result: { schemaVersion: 1, outcome } }] };
            }
            return { rows: [] };
          },
        }),
        fetchApi: async () => {
          throw new Error("Restoration must not call a provider");
        },
      },
    );
    assert.deepEqual(result, { outcome, grantId: id(50) });
    assert.equal(queries, 1);
    assert.equal(closed, true);
  }
  assert.equal(
    parseScopedSendingCalendarRequest({
      operation: "restore_calendar",
      grantId: id(50),
      timeZone: "UTC",
    }),
    null,
  );
}
void main();
