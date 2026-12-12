import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  addSyntheticBookingRole,
  connectSyntheticCalendly,
  createBookingSyncFixture,
} from "./booking-sync-fixture";
import { workspaceMain } from "./landmarks";

const card = englishMessages.Product.Company.bookingSync;
const providerNames = englishMessages.Product.BookingSync.providers;
const toolNames = englishMessages.Product.BookingSync.linkTools;

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
    template,
  );

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const width of [1440, 375]) {
  test(`the Company card warns about a Calendly link that is not the hiring manager's own at ${width}px`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const suffix = randomUUID().slice(0, 8);
    const ownPage = `https://calendly.com/owner-${suffix}`;
    const fixture = await createBookingSyncFixture(
      syntheticSession.ids.memberId,
      { schedulingUrl: `${ownPage}/intro` },
    );
    const teamTitle = "Team Interview";
    const teamRoleId = await addSyntheticBookingRole(
      fixture,
      syntheticSession.ids.memberId,
      teamTitle,
      `https://calendly.com/team-${suffix}/round-robin`,
    );
    await connectSyntheticCalendly(fixture, syntheticSession.ids.memberId, {
      schedulingUrl: ownPage,
    });

    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/companies/${fixture.companySlug}`);
    // A streamed reload briefly holds a hidden copy of the card.
    const row = workspaceMain(page)
      .locator(`[data-booking-manager="${fixture.email}"]`)
      .filter({ visible: true });
    await expect(
      row.getByText(card.status.connected, { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(
        fill(card.connectionProvider, { provider: providerNames.calendly }),
      ),
    ).toBeVisible();

    const roles = row.getByRole("list", { name: card.rolesLabel });
    const teamRole = roles.locator(`[data-booking-role="${teamRoleId}"]`);
    const ownRole = roles.locator(`[data-booking-role="${fixture.roleId}"]`);
    await expect(
      teamRole.getByText(
        fill(card.roleLink, { title: teamTitle, tool: toolNames.calendly }),
      ),
    ).toBeVisible();
    // The warning is words beside the Role, not a colour.
    await expect(
      teamRole.getByText(fill(card.calendlyLinkNotOwned, { title: teamTitle })),
    ).toBeVisible();
    await expect(
      ownRole.getByText(
        fill(card.roleLink, {
          title: fixture.roleTitle,
          tool: toolNames.calendly,
        }),
      ),
    ).toBeVisible();
    await expect(
      ownRole.getByText(
        fill(card.calendlyLinkNotOwned, { title: fixture.roleTitle }),
      ),
    ).toHaveCount(0);
    // Both links are on Calendly, so no link-tool warning shows either.
    await expect(
      roles.getByText(
        fill(card.linkToolMismatch, {
          title: teamTitle,
          tool: toolNames.calendly,
          provider: providerNames.calendly,
        }),
      ),
    ).toHaveCount(0);

    await expectNoSidewaysScroll(page);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `booking-sync-calendly-link-not-owned-axe-${width}`,
    });
    await testInfo.attach(`booking-sync-calendly-link-not-owned-${width}`, {
      body: await workspaceMain(page)
        .locator("[data-booking-sync-card]")
        .filter({ visible: true })
        .screenshot(),
      contentType: "image/png",
    });
  });
}
