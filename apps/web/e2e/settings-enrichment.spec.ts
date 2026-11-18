import { randomUUID } from "node:crypto";

import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  projectCrustCapabilityDiscoveryObservation,
  projectEnrichmentDiscoveryObservation,
} from "@provena/application";
import { FakeContactEnrichmentDiscovery } from "@provena/testkit";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { type Page } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import { withSettingsEnrichmentLedger } from "./settings-enrichment-fixture";

const settings = englishMessages.Product.Settings;
const copy = settings.connections;
const fixtureFailure = "Synthetic Crust Settings fixture failed.";

type Health = "connected" | "degraded" | "disconnected" | "revoked";
type Fixture = Readonly<{
  connectionId: string;
  writeCapabilities(contactEnabled: boolean): Promise<void>;
  write(
    health: Health,
    error: string | null,
    credits: number | null,
  ): Promise<void>;
}>;

/** The browser reads real protected SQL; only this owned local connection is synthetic. */
async function withCrustFixture(
  operation: (fixture: Fixture) => Promise<void>,
) {
  const id = randomUUID();
  const owner = new Client({
    application_name: "provena_e2e_crust_settings",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  let connected = false;
  let parkedConnectionId: string | null = null;
  const parkedScopeKey = `settings-fixture:${id}`;
  try {
    await owner.connect();
    connected = true;
    await owner.query("set role provena_migrator");
    const existing = await owner.query<{ id: string }>(
      "select id from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'",
    );
    if (existing.rows.length > 1) throw new Error(fixtureFailure);
    const sourcingConnectionId = existing.rows[0]?.id;
    if (sourcingConnectionId !== undefined) {
      // Persisted sourcing profiles reference this empty connection. Keep those
      // references intact while the Settings fixture owns the global read slot.
      const parked = await owner.query(
        `update app.provider_connections
         set scope_type='workspace', scope_key=$2::text,
             created_by_member_id=(
               select id from app.members
               where status='active'::app.member_status
               order by id
               limit 1
             )
         where id=$1::uuid and provider='crust'
           and scope_type='global' and scope_key='global'
           and status='pending'::app.connection_status
           and credential_secret_ref is null
           and config_json='{}'::jsonb and capabilities_json='{}'::jsonb
         returning id`,
        [sourcingConnectionId, parkedScopeKey],
      );
      if (parked.rowCount !== 1) throw new Error(fixtureFailure);
      parkedConnectionId = sourcingConnectionId;
    }
    await operation({
      connectionId: id,
      async writeCapabilities(contactEnabled) {
        const fake = new FakeCrustCapabilityDiscovery();
        fake.respondWith("permissions", {
          kind: "response",
          status: 200,
          body: {
            api_version: "2025-11-01",
            token_limit_rpm: 120,
            endpoints: [
              {
                path: "/person/search",
                status: "enabled",
                effective_rate_limit_rpm: 30,
                fields: {
                  enabled: crustSearchCapabilityFields.map((field) =>
                    field === "professional_network.profile_picture_permalink"
                      ? "basic_profile.profile_picture_permalink"
                      : field,
                  ),
                  disabled: [],
                },
              },
              {
                path: "/person/enrich",
                status: "enabled",
                effective_rate_limit_rpm: 15,
                fields: {
                  enabled: [...crustKnownResponseFields],
                  disabled: [],
                },
              },
              {
                path: "/person/contact/enrich",
                status: contactEnabled ? "enabled" : "disabled",
                effective_rate_limit_rpm: 10,
                fields: {
                  enabled: contactEnabled
                    ? [...crustContactCapabilityFields]
                    : [],
                  disabled: contactEnabled
                    ? []
                    : [...crustContactCapabilityFields],
                },
              },
            ],
          },
        });
        fake.respondWith("credits", {
          kind: "response",
          status: 200,
          body: { account: { credits: 100 } },
        });
        const now = new Date();
        const observation = projectCrustCapabilityDiscoveryObservation(
          await fake.discover({
            correlationId: randomUUID(),
            deadline: new Date(now.valueOf() + 10_000),
            tokenLimitRpm: null,
          }),
          now.toISOString(),
        );
        if (observation === null) throw new Error(fixtureFailure);
        const config = {
          contactEnrichmentObservationV1: observation.contactObservation,
          crustAccountObservationV1: observation.accountObservation,
          ...(observation.contactObservation.admissionProof === null
            ? {}
            : {
                contactEnrichmentAdmissionV1:
                  observation.contactObservation.admissionProof,
              }),
          ...(observation.searchAdmissionProof === null
            ? {}
            : { sourcingSearchAdmissionV1: observation.searchAdmissionProof }),
          ...(observation.profileAdmissionProof === null
            ? {}
            : {
                sourcingProfileAdmissionV1: observation.profileAdmissionProof,
              }),
        };
        await owner.query(
          `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
            connected_at,last_health_check_at,last_error_code,config_json,capabilities_json)
           values($1::uuid,'crust','global','global','Synthetic Crust Settings',$2::app.connection_status,
            $3::timestamptz,$3::timestamptz,$4::text,$5::jsonb,'{}')
           on conflict(id) do update set status=excluded.status,
            last_health_check_at=excluded.last_health_check_at,last_error_code=excluded.last_error_code,
            config_json=excluded.config_json,revoked_at=null`,
          [
            id,
            observation.accountObservation.globalStatus,
            now.toISOString(),
            observation.accountObservation.globalErrorCode,
            JSON.stringify(config),
          ],
        );
      },
      async write(health, error, credits) {
        // A later health failure must preserve a previously observed balance.
        // Use the strict fake/observation parser, never paid discovery or a raw key.
        const fake = new FakeContactEnrichmentDiscovery();
        fake.respondWith("permissions", {
          kind: "response",
          status: 200,
          body: {
            api_version: "2025-11-01",
            token_limit_rpm: null,
            endpoints: [
              {
                path: "/person/contact/enrich",
                category: "Person",
                status: "enabled",
                effective_rate_limit_rpm: null,
                fields: {
                  enabled: [
                    "contact.personal_emails.email",
                    "contact.personal_emails.status",
                  ],
                  disabled: [],
                },
              },
            ],
          },
        });
        fake.respondWith("credits", {
          kind: "response",
          status: 200,
          body: { account: { credits } },
        });
        const now = new Date();
        const observation = projectEnrichmentDiscoveryObservation(
          await fake.discover({
            correlationId: randomUUID(),
            deadline: new Date(now.valueOf() + 10_000),
            tokenLimitRpm: null,
          }),
          now.toISOString(),
        );
        if (observation === null) throw new Error(fixtureFailure);
        // No admission key is seeded: this fixture only supplies the read projection.
        await owner.query(
          `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
            connected_at,last_health_check_at,last_error_code,config_json,capabilities_json,revoked_at)
           values($1::uuid,'crust','global','global','Synthetic Crust Settings',$2::app.connection_status,
            $3::timestamptz,$3::timestamptz,$4::text,$5::jsonb,'{}',
            case when $2::text='revoked' then $3::timestamptz else null end)
           on conflict(id) do update set status=excluded.status,
            last_health_check_at=excluded.last_health_check_at,last_error_code=excluded.last_error_code,
            config_json=excluded.config_json,revoked_at=excluded.revoked_at`,
          [
            id,
            health,
            now.toISOString(),
            error,
            JSON.stringify({ contactEnrichmentObservationV1: observation }),
          ],
        );
      },
    });
  } finally {
    if (connected) {
      try {
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [id],
        );
        const residue = await owner.query(
          "select id from app.provider_connections where id=$1::uuid",
          [id],
        );
        if (residue.rows.length !== 0) throw new Error(fixtureFailure);
      } finally {
        try {
          if (parkedConnectionId !== null) {
            const restored = await owner.query(
              `update app.provider_connections
               set scope_type='global', scope_key='global',
                   created_by_member_id=null
               where id=$1::uuid and provider='crust'
                 and scope_type='workspace' and scope_key=$2::text
               returning id`,
              [parkedConnectionId, parkedScopeKey],
            );
            if (restored.rowCount !== 1) throw new Error(fixtureFailure);
          }
        } finally {
          await owner.end();
        }
      }
    }
  }
}

async function openCrustCard(page: Page) {
  await page.goto("/settings");
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: settings.title, exact: true }),
  );
  return workspaceMain(page)
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText(copy.crust.name, { exact: true }) });
}

function figureRow(
  card: Awaited<ReturnType<typeof openCrustCard>>,
  name: string,
) {
  return card.locator("dl > div").filter({ hasText: name });
}

test("renders the sequential 99, 100, 101 and bounce ledger truth", async ({
  page,
  syntheticSession,
}) => {
  await withCrustFixture(async (connection) => {
    await connection.write("connected", null, null);
    await withSettingsEnrichmentLedger(
      syntheticSession.ids.memberId,
      connection.connectionId,
      async (ledger) => {
        await ledger.addNonQualifyingAttempts();
        let card = await openCrustCard(page);
        await expect(
          card.getByText(copy.crust.creditsNotReported, { exact: true }),
        ).toBeVisible();
        await expect(
          figureRow(card, copy.crust.figures.notCounted),
        ).toContainText(
          "Errors 1 · couldn't check 1 · couldn't confirm the person 1",
        );
        await expect(
          figureRow(card, copy.crust.figures.creditsPerVerified),
        ).toContainText("Not yet");
        await expect(
          figureRow(card, copy.crust.figures.creditsPerVerified),
        ).toContainText("2 known credits over 0 verified");
        await expect(
          figureRow(card, copy.crust.figures.creditsPerVerified),
        ).toContainText("2 attempts with credits not reported");

        await ledger.addQualifyingAttempts(99);
        await page.reload();
        card = await openCrustCard(page);
        await expect(
          figureRow(card, copy.crust.figures.first100),
        ).toContainText("Not yet · 99 of 100");
        await expect(
          figureRow(card, copy.crust.figures.latest100),
        ).toContainText("Not yet · 99 of 100");

        await ledger.addQualifyingAttempts(1);
        await page.reload();
        const firstAt100 = figureRow(card, copy.crust.figures.first100);
        const latestAt100 = figureRow(card, copy.crust.figures.latest100);
        await expect(firstAt100).toContainText("1% · 1 of 100");
        await expect(latestAt100).toContainText("1% · 1 of 100");
        const lockedFirst100 = await firstAt100.textContent();
        expect(lockedFirst100).toContain("Locked");

        await ledger.addQualifyingAttempts(1);
        await page.reload();
        await expect(figureRow(card, copy.crust.figures.first100)).toHaveText(
          lockedFirst100 ?? "",
        );
        await expect(
          figureRow(card, copy.crust.figures.latest100),
        ).toContainText("0% · 0 of 100");
        const costAt101 = await figureRow(
          card,
          copy.crust.figures.creditsPerVerified,
        ).textContent();
        expect(costAt101).toContain("known credits over 1 verified");

        await ledger.bounceVerifiedContact();
        await page.reload();
        await expect(
          figureRow(card, copy.crust.figures.first100),
        ).toContainText("0% · 0 of 100");
        await expect(
          figureRow(card, copy.crust.figures.latest100),
        ).toContainText("0% · 0 of 100");
        await expect(
          figureRow(card, copy.crust.figures.creditsPerVerified),
        ).toHaveText(costAt101 ?? "");
      },
    );
  });
});

test("isolates Settings health and figure read failures in both directions", async ({
  page,
  syntheticSession,
}) => {
  await withCrustFixture(async (connection) => {
    await connection.write("degraded", "synthetic_unknown_code", 42);
    await withSettingsEnrichmentLedger(
      syntheticSession.ids.memberId,
      connection.connectionId,
      async (ledger) => {
        await ledger.addQualifyingAttempts(100);
        let card = await openCrustCard(page);
        await expect(
          card.getByText(copy.statuses.unavailable, { exact: true }),
        ).toBeVisible();
        await expect(
          figureRow(card, copy.crust.figures.first100),
        ).toContainText("1% · 1 of 100");
        await expect(
          card.getByText("42 credits remaining.", { exact: true }),
        ).toBeVisible();

        await connection.write("connected", null, 42);
        await ledger.makeFiguresUnsafe();
        await page.reload();
        card = await openCrustCard(page);
        await expect(
          card.getByText(copy.statuses.connected, { exact: true }),
        ).toBeVisible();
        await expect(
          card.getByText(copy.crust.figuresUnavailable, { exact: true }),
        ).toBeVisible();
        await expect(
          card.getByText("42 credits remaining.", { exact: true }),
        ).toBeVisible();
      },
    );
  });
});

test("reads absent, known, unknown and exhausted Crust balances from persisted Settings state", async ({
  page,
}) => {
  await withCrustFixture(async (fixture) => {
    const card = await openCrustCard(page);
    await expect(
      card.locator('[data-connection-status="pending"]'),
    ).toBeVisible();
    await expect(
      card.getByText(copy.notConfigured, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(copy.crust.figuresTitle, { exact: true }),
    ).toHaveCount(0);
    await fixture.write("connected", null, null);
    await page.reload();
    await expect(
      card.locator('[data-connection-status="connected"]'),
    ).toBeVisible();
    await expect(
      card.getByText(copy.crust.creditsNotReported, { exact: true }),
    ).toBeVisible();
    // M7 supplies the figure reader this once asserted was absent. An empty
    // ledger renders as no attempts yet, not as an unavailable figure.
    await expect(
      card.getByText(copy.crust.figuresUnavailable, { exact: true }),
    ).toHaveCount(0);
    await expect(
      card.getByText(copy.crust.figures.empty, { exact: true }),
    ).toBeVisible();
    await fixture.write("connected", null, 12.5);
    await page.reload();
    await expect(
      card.getByText("12.5 credits remaining.", { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(copy.crust.creditsNotReported, { exact: true }),
    ).toHaveCount(0);
    await fixture.write("degraded", "provider_credits_exhausted", 0);
    await page.reload();
    await expect(
      card.locator('[data-connection-status="degraded"]'),
    ).toBeVisible();
    await expect(
      card
        .getByRole("alert")
        .filter({ hasText: copy.reasons.creditsExhausted }),
    ).toContainText(copy.reasons.creditsExhausted);
    await expect(
      card.getByText("0 credits remaining.", { exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("textbox")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(0);
  });
});

test("shows Search, Profile and Contact capability evidence independently", async ({
  page,
}) => {
  await withCrustFixture(async (fixture) => {
    await fixture.writeCapabilities(true);
    const card = await openCrustCard(page);
    const capabilities = copy.crust.capabilities;
    await expect(
      card.getByText(capabilities.statuses.available, { exact: true }),
    ).toHaveCount(3);
    await fixture.writeCapabilities(false);
    await page.reload();
    await expect(
      card.getByText(capabilities.statuses.available, { exact: true }),
    ).toHaveCount(2);
    await expect(
      card.getByText(capabilities.statuses.denied, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(capabilities.rows.contactEnrichment.name, { exact: true }),
    ).toBeVisible();
  });
});

test("isolates unavailable Crust health and guards a revoked Member's next Settings read", async ({
  page,
  member,
  revokeMember,
}) => {
  await withCrustFixture(async (fixture) => {
    await fixture.write("degraded", "synthetic_unknown_code", 12.5);
    const card = await openCrustCard(page);
    await expect(
      card.locator('[data-connection-status="unavailable"]'),
    ).toBeVisible();
    await expect(
      card.getByText(copy.unavailable, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("12.5 credits remaining.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(member.email, { exact: true })).toBeVisible();
    await expect(
      page.getByText("synthetic_unknown_code", { exact: true }),
    ).toHaveCount(0);
    await fixture.write("revoked", "provider_authentication_failed", null);
    await page.reload();
    await expect(
      card.locator('[data-connection-status="disconnected"]'),
    ).toBeVisible();
    await expect(
      card.getByRole("alert").filter({ hasText: copy.reasons.unauthorized }),
    ).toContainText(copy.reasons.unauthorized);
    await revokeMember();
    await page.reload();
    await expect(page).toHaveURL("/not-authorized");
    await expect(page.getByText(copy.crust.name, { exact: true })).toHaveCount(
      0,
    );
  });
});

test("keeps Crust account failure readable across widths, themes and enlarged text", async ({
  page,
}, testInfo) => {
  await withCrustFixture(async (fixture) => {
    await fixture.write("degraded", "provider_not_entitled", null);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const card = await openCrustCard(page);
    const healthAlert = card
      .getByRole("alert")
      .filter({ hasText: copy.reasons.notEntitled });
    await expect(healthAlert).toContainText(copy.reasons.notEntitled);
    await expect(healthAlert).toContainText(copy.crust.retryBatch);
    await card.evaluate((element) =>
      element.setAttribute("data-crust-qa", "true"),
    );
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => {
          document.documentElement.classList.toggle("dark", value === "dark");
          document.documentElement.classList.toggle("light", value === "light");
        }, theme);
        for (const scale of [1, 2]) {
          await page.evaluate((value) => {
            document.documentElement.style.fontSize = `${16 * value}px`;
          }, scale);
          await expect
            .poll(() =>
              card.evaluate(
                (element) => element.scrollWidth <= element.clientWidth + 1,
              ),
            )
            .toBe(true);
          expect(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <=
                document.documentElement.clientWidth + 1,
            ),
            `${width}px ${theme} text ${scale}: document`,
          ).toBe(true);
          const controls = await card
            .locator("button")
            .evaluateAll((elements) =>
              elements
                .filter((element) => element.getClientRects().length > 0)
                .filter((element) => {
                  const bounds = element.getBoundingClientRect();
                  return (
                    bounds.left < -1 ||
                    bounds.right > document.documentElement.clientWidth + 1 ||
                    element.scrollWidth > element.clientWidth + 1 ||
                    element.scrollHeight > element.clientHeight + 1
                  );
                })
                .map((element) => element.textContent),
            );
          expect(
            controls,
            `${width}px ${theme} text ${scale}: Settings controls`,
          ).toEqual([]);
          const overflow = await card.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            if (
              bounds.left < -1 ||
              bounds.right > document.documentElement.clientWidth + 1
            )
              return [{ tag: "CARD", text: "Card exceeds viewport" }];
            return Array.from(
              element.querySelectorAll<HTMLElement>(
                'p, h2, [data-slot="badge"], [data-slot="card-title"], [data-slot="card-description"], [data-slot="alert-description"]',
              ),
            )
              .filter((child) => {
                if (child.getClientRects().length === 0) return false;
                const rect = child.getBoundingClientRect();
                return (
                  rect.left < bounds.left - 1 ||
                  rect.right > bounds.right + 1 ||
                  child.scrollWidth > child.clientWidth + 1 ||
                  child.scrollHeight > child.clientHeight + 1
                );
              })
              .map((child) => ({
                tag: child.tagName,
                text: child.textContent,
              }));
          });
          expect(overflow, `${width}px ${theme} text ${scale}`).toEqual([]);
          await testInfo.attach(`crust-${width}-${theme}-text-${scale}`, {
            body: await card.screenshot({
              animations: "disabled",
              path: testInfo.outputPath(
                `crust-${width}-${theme}-text-${scale}.png`,
              ),
            }),
            contentType: "image/png",
          });
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "16px";
        });
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          include: '[data-crust-qa="true"]',
          attachmentName: `crust-${width}-${theme}-axe`,
        });
      }
    }
  });
});
