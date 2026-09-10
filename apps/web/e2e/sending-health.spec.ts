import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import { createOutreachFixture } from "./outreach-fixture";

const settings = englishMessages.Product.Settings;
const settingsHealth = settings.connections.instantly.health;

async function writeHealthEvidence(roleId: string, mailbox: string) {
  const owner = new Client({
    application_name: "provena_e2e_sending_health",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  await owner.connect();
  try {
    await owner.query("set role provena_migrator");
    await owner.query(
      `with target as (
         select inbox.id, inbox.company_id
         from app.sending_inboxes inbox
         join app.sending_domains domain on domain.id = inbox.sending_domain_id
         where domain.role_id = $1::uuid and inbox.email = $2::extensions.citext
       ), policy as (
         select sending_policy.*,
           (pg_catalog.transaction_timestamp() at time zone sending_policy.send_time_zone)::date as today,
           pg_catalog.jsonb_build_object(
             'schemaVersion', 1,
             'readiness', pg_catalog.jsonb_build_object(
               'minimumWarmupHours', sending_policy.minimum_warmup_hours,
               'minimumHealthScore', sending_policy.minimum_health_score,
               'inboxDailySendCap', sending_policy.inbox_daily_send_cap
             ),
             'dayPolicy', pg_catalog.jsonb_build_object(
               'dailyCap', sending_policy.inbox_daily_send_cap,
               'rampStart', sending_policy.ramp_start,
               'rampIncrement', sending_policy.ramp_increment,
               'rampRestartDays', sending_policy.ramp_restart_days,
               'timeZone', sending_policy.send_time_zone,
               'weekdays', sending_policy.send_weekdays,
               'windowStartMinute', sending_policy.window_start_minute,
               'windowEndMinute', sending_policy.window_end_minute
             ),
             'releaseIntervalMinutes', sending_policy.release_interval_minutes,
             'bounceRateHalt', sending_policy.bounce_rate_halt,
             'complaintRateHalt', sending_policy.complaint_rate_halt,
             'rateMinimumSends', sending_policy.rate_minimum_sends
           ) as snapshot
         from app.sending_policy sending_policy
         where sending_policy.id
       )
       insert into app.mailbox_send_ledger(
         company_id, sending_inbox_id, policy_day, policy_snapshot_json,
         send_time_zone, window_start_at, window_end_at, total_allowance,
         ramp_day, projected_followup_count, released_count, sent_count,
         carried_over_count, bounced_count, complained_count, last_run_at
       )
       select target.company_id, target.id, day::date, policy.snapshot,
         policy.send_time_zone, day::date::timestamptz,
         day::date::timestamptz + interval '8 hours', 10, 3, 2,
         case when day::date = policy.today then 12 else 10 end,
         case when day::date = policy.today then 11 else 10 end,
         case when day::date = policy.today then 2 else 0 end,
         case when day::date = policy.today then 1 else 0 end,
         null, pg_catalog.transaction_timestamp()
       from target cross join policy
       cross join lateral pg_catalog.generate_series(
         policy.today - 6, policy.today, interval '1 day'
       ) day`,
      [roleId, mailbox],
    );
    await owner.query(
      `update app.sending_inboxes inbox
       set halted_at = pg_catalog.transaction_timestamp() - interval '1 hour',
           halt_reason = 'bounce_rate',
           halt_rate = 0.03,
           halt_window_sent_count = 71,
           halt_evidence_hash = pg_catalog.repeat('a', 64)
       from app.sending_domains domain
       where domain.id = inbox.sending_domain_id
         and domain.role_id = $1::uuid
         and inbox.email = $2::extensions.citext`,
      [roleId, mailbox],
    );
    await owner.query(
      `insert into app.provider_connections(
         provider, scope_type, scope_key, display_name, status, config_json,
         capabilities_json, connected_at, last_health_check_at
       )
       values (
         'instantly', 'global', 'global', 'Synthetic Instantly global',
         'connected',
         '{"webhook":{"lifecycle":"active","health":{"lagging":true}}}'::jsonb,
         '{}'::jsonb, pg_catalog.transaction_timestamp(),
         pg_catalog.transaction_timestamp()
       )
       on conflict (provider, scope_type, scope_key) do update
       set status = 'connected',
           config_json = excluded.config_json,
           connected_at = coalesce(
             app.provider_connections.connected_at, excluded.connected_at
           ),
           last_health_check_at = excluded.last_health_check_at,
           last_error_code = null,
           revoked_at = null`,
    );
    await owner.query(
      `insert into app.operator_tasks(type, status, role_id, dedupe_key)
       values ('sending_attention', 'open', $1::uuid, $2::text)`,
      [roleId, `sending-health:${roleId}`],
    );
  } finally {
    await owner.end();
  }
}

test("shows persisted partial, halted and generated health on Settings and Role", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createOutreachFixture(
    "live",
    syntheticSession.ids.memberId,
  );
  if (fixture.warmedInboxEmail === null) {
    throw new Error("The live fixture must own a warmed mailbox.");
  }
  await writeHealthEvidence(fixture.roleId, fixture.warmedInboxEmail);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/settings");
  await waitForLandmark(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: settings.title,
    }),
  );
  const health = page.locator(
    'section[aria-labelledby="sending-health-title"]:visible',
  );
  await expect(health.getByText(/Webhooks: lagging/u)).toBeVisible();
  await expect(health.getByText(settingsHealth.todayUnavailable)).toBeVisible();
  const mailboxHealth = health
    .locator("article")
    .filter({ hasText: fixture.warmedInboxEmail });
  await expect(mailboxHealth.getByText(/12 released of 10/u)).toBeVisible();
  await expect(mailboxHealth.getByText(/2 carried over/u)).toBeVisible();
  await expect(mailboxHealth.getByText(settingsHealth.over)).toBeVisible();
  await expect(
    mailboxHealth.getByText(/Complaints unavailable/u),
  ).toBeVisible();
  await expect(
    mailboxHealth.getByText(/Sending from .* is paused/u),
  ).toBeVisible();
  await expect(health.getByText(/sending item.*operator/u)).toBeVisible();
  await expect(health.getByText(/Evidence generated/u)).toBeVisible();

  const allTime = health.getByRole("button", {
    exact: true,
    name: settingsHealth.allTime,
  });
  await allTime.focus();
  await page.keyboard.press("Enter");
  await expect(allTime).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expectNoAccessibilityViolations({
    attachmentName: "settings-sending-health-narrow-axe-results",
    page,
    testInfo,
  });

  await page.goto(`/roles/${fixture.roleId}/outreach`);
  const roleHealth = page.locator(
    'section[aria-labelledby="role-mailbox-health-title"]:visible',
  );
  const roleMailboxHealth = roleHealth
    .locator("article")
    .filter({ hasText: fixture.warmedInboxEmail });
  await expect(roleMailboxHealth.getByText(/12 released of 10/u)).toBeVisible();
  await expect(
    roleMailboxHealth.getByText(/Complaints unavailable/u),
  ).toBeVisible();
  await expect(roleHealth.getByText(/Evidence generated/u)).toBeVisible();
  await expect(
    roleHealth.getByRole("button", { name: "Resume sends" }),
  ).toHaveAttribute("aria-disabled", "true");
});
