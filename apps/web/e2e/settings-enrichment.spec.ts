import { randomUUID } from "node:crypto";

import { projectEnrichmentDiscoveryObservation } from "@provena/application";
import { FakeContactEnrichmentDiscovery } from "@provena/testkit";
import { type Page } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";

const settings = englishMessages.Product.Settings;
const copy = settings.connections;
const fixtureFailure = "Synthetic Crust Settings fixture failed.";

type Health = "connected" | "degraded" | "disconnected" | "revoked";
type Fixture = Readonly<{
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
  try {
    await owner.connect();
    connected = true;
    await owner.query("set role provena_migrator");
    const existing = await owner.query(
      "select id from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'",
    );
    if (existing.rows.length !== 0) throw new Error(fixtureFailure);
    await operation({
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
        await owner.end();
      }
    }
  }
}

async function openCrustCard(page: Page) {
  await page.goto("/settings");
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: settings.title, exact: true }),
  );
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText(copy.crust.name, { exact: true }) });
}

test("reads absent, known, unknown and exhausted Crust balances from persisted Settings state", async ({
  page,
}) => {
  await withCrustFixture(async (fixture) => {
    const card = await openCrustCard(page);
    await expect(
      card.getByText(copy.statuses.pending, { exact: true }),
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
      card.getByText(copy.statuses.connected, { exact: true }),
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
      card.getByText(copy.statuses.degraded, { exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("alert")).toContainText(
      copy.reasons.creditsExhausted,
    );
    await expect(
      card.getByText("0 credits remaining.", { exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("textbox")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(0);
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
      card.getByText(copy.statuses.unavailable, { exact: true }),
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
      card.getByText(copy.statuses.disconnected, { exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("alert")).toContainText(
      copy.reasons.unauthorized,
    );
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
    await expect(card.getByRole("alert")).toContainText(
      copy.reasons.notEntitled,
    );
    await expect(card.getByRole("alert")).toContainText(copy.crust.retryBatch);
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
          const controls = await page
            .locator('[data-slot="card"] button')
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
