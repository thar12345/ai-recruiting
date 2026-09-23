import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { createCompanySlackChannelFixture } from "./company-slack-channel-fixture";
import { waitForLandmark, workspaceMain } from "./landmarks";

const slack = englishMessages.Product.Company.slack;
const settings = englishMessages.Product.Settings;

/**
 * OS9 and OS35: the client-approval gate is blank on this suite's server, so
 * the Company card and the Settings card say Slack is not configured, read
 * nothing and offer no control. A stored channel changes none of that.
 */
test("gate off: the Company card and Settings say Slack is not configured", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createCompanySlackChannelFixture(
    syntheticSession.ids.memberId,
    "connected",
  );
  await page.goto(`/companies/${fixture.slug}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: fixture.companyName }),
  );
  const card = workspaceMain(page).locator("[data-slack-channel-card]");
  await expect(card).toHaveAttribute(
    "data-slack-channel-card",
    "not_configured",
  );
  await expect(card).toHaveText(slack.notConfigured);
  await expect(
    workspaceMain(page).getByText(`#${fixture.channelName}`, { exact: true }),
  ).toHaveCount(0);

  await page.goto("/settings");
  await waitForLandmark(
    page.getByRole("heading", { exact: true, level: 1, name: settings.title }),
  );
  const connection = workspaceMain(page).locator("[data-slack-connection]");
  await expect(connection).toHaveAttribute(
    "data-slack-connection",
    "not_configured",
  );
  await expect(
    connection.getByText(settings.connections.slack.notConfigured, {
      exact: true,
    }),
  ).toBeVisible();
});
