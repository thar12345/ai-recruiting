import { type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createCompanySlackChannelFixture,
  slackFixtureInviteEmail,
  type SlackChannelFixtureState,
} from "./company-slack-channel-fixture";
import { waitForLandmark, workspaceMain } from "./landmarks";

const slack = englishMessages.Product.Company.slack;
const settings = englishMessages.Product.Settings;

/**
 * The Slack channel card with the client-approval gate open. The card is a
 * `Card` -- a `div` with no landmark role -- so the page's `main` is the
 * closest landmark, waited for through the Company heading; see
 * `landmarks.ts`. No worker runs here: every state is seeded as the worker
 * would have left it, a request the card records is stored and never
 * executed, and nothing reaches Slack.
 */
async function companyPage(
  page: Page,
  memberId: string,
  state: SlackChannelFixtureState,
): Promise<{
  main: Locator;
  card: Locator;
  channelName: string;
  slug: string;
}> {
  const fixture = await createCompanySlackChannelFixture(memberId, state);
  await page.goto(`/companies/${fixture.slug}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: fixture.companyName }),
  );
  const main = workspaceMain(page);
  const card = main.locator("[data-slack-channel-card]");
  await expect(card).toHaveCount(1);
  return { card, channelName: fixture.channelName, main, slug: fixture.slug };
}

function withCompany(template: string, company: string): string {
  return template.replaceAll("{company}", company);
}

test.describe("company Slack channel card", () => {
  test("OS1 offers Connect and records the request as creating", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { card } = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "none",
    );
    await expect(card).toHaveAttribute("data-slack-channel-card", "none");
    await expect(
      card.getByText(slack.none.title, { exact: true }),
    ).toBeVisible();

    await card
      .getByRole("button", { exact: true, name: slack.none.connect })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("textbox", { name: slack.dialog.name }),
    ).toHaveValue(/^provena-slack-/u);
    await expectNoAccessibilityViolations({
      attachmentName: "company-slack-connect-dialog-axe-results",
      page,
      testInfo,
    });

    await dialog
      .getByRole("textbox", { name: slack.dialog.email })
      .fill("jane");
    await dialog
      .getByRole("button", { exact: true, name: slack.dialog.submit })
      .click();
    await expect(
      dialog.getByText(slack.errors["email-invalid"], { exact: true }),
    ).toBeVisible();

    await dialog
      .getByRole("textbox", { name: slack.dialog.email })
      .fill(slackFixtureInviteEmail);
    await dialog
      .getByRole("button", { exact: true, name: slack.dialog.submit })
      .click();

    await expect(dialog).toHaveCount(0);
    await expect(card).toHaveAttribute("data-slack-channel-card", "creating");
    await expect(card.getByRole("status")).toHaveText(slack.creating.line);
  });

  test("OS2b shows an open request and a failed one", async ({
    page,
    syntheticSession,
  }) => {
    const requested = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "requested",
    );
    await expect(requested.card).toHaveAttribute(
      "data-slack-channel-card",
      "creating",
    );
    await expect(
      requested.card.getByText(`#${requested.channelName}`, { exact: true }),
    ).toBeVisible();
    await expect(requested.card.getByRole("button")).toHaveCount(0);

    const failed = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "failed",
    );
    await expect(failed.card).toHaveAttribute(
      "data-slack-channel-card",
      "failed",
    );
    await expect(
      failed.card.getByText(slack.failed.nameTaken, { exact: true }),
    ).toBeVisible();
    await failed.card
      .getByRole("button", { exact: true, name: slack.failed.tryAgain })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("textbox", { name: slack.dialog.name }),
    ).toHaveValue(failed.channelName);
  });

  test("OS3 names the invitation and keeps Resend closed inside an hour", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { card, channelName } = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "pending",
    );
    await expect(card).toHaveAttribute("data-slack-channel-card", "pending");
    await expect(
      card.getByText(`#${channelName}`, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(withCompany(slack.pills.pending, "Slack"), {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      card.getByText(slackFixtureInviteEmail, { exact: false }),
    ).toBeVisible();
    const resend = card.getByRole("button", {
      exact: true,
      name: slack.pending.resend,
    });
    await expect(resend).toBeDisabled();
    await expect(
      card.getByText(slack.pending.resendTooSoon, { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "company-slack-pending-axe-results",
      page,
      testInfo,
    });
  });

  test("OS4 shows the decline and sends a new invitation to an edited address", async ({
    page,
    syntheticSession,
  }) => {
    const { card, channelName } = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "declined",
    );
    await expect(card).toHaveAttribute("data-slack-channel-card", "declined");
    await expect(
      card.getByText(slack.pills.declined, { exact: true }),
    ).toBeVisible();
    await card
      .getByRole("button", { exact: true, name: slack.declined.sendNew })
      .click();
    const dialog = page.getByRole("dialog");
    const name = dialog.getByRole("textbox", { name: slack.dialog.name });
    await expect(name).toHaveValue(channelName);
    await expect(name).toHaveAttribute("readonly", "");
    const email = dialog.getByRole("textbox", { name: slack.dialog.email });
    await expect(email).toHaveValue(slackFixtureInviteEmail);
    await expect(email).not.toHaveAttribute("readonly", "");

    await email.fill("other.person@example.test");
    await dialog
      .getByRole("button", { exact: true, name: slack.dialog.submitResend })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(card).toHaveAttribute("data-slack-channel-card", "pending");
    await expect(
      card.getByText("other.person@example.test", { exact: false }),
    ).toBeVisible();
  });

  test("OS5 composes the joined line and links to Slack", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { card } = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "connected",
    );
    await expect(card).toHaveAttribute("data-slack-channel-card", "connected");
    await expect(
      card.getByText(slack.pills.connected, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(/joined on .+ · 1 person from .+ · checked/u),
    ).toBeVisible();
    await expect(
      card.getByRole("link", {
        exact: true,
        name: slack.connected.openInSlack,
      }),
    ).toHaveAttribute(
      "href",
      /^https:\/\/app\.slack\.com\/client\/T0SYNTH01\/C/u,
    );
    await expect(
      card.getByRole("button", { exact: true, name: slack.connected.overflow }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "company-slack-connected-axe-results",
      page,
      testInfo,
    });
  });

  test("OS7 names the fault, queues a check and offers Replace", async ({
    page,
    syntheticSession,
  }) => {
    const { card } = await companyPage(
      page,
      syntheticSession.ids.memberId,
      "unhealthy",
    );
    await expect(card).toHaveAttribute("data-slack-channel-card", "unhealthy");
    await expect(
      card.getByText(slack.pills.unhealthy, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(slack.unhealthy.reasons.bot_removed, { exact: true }),
    ).toBeVisible();

    await card
      .getByRole("button", { exact: true, name: slack.unhealthy.checkAgain })
      .click();
    await expect(card.getByRole("status")).toContainText(
      slack.unhealthy.checkRequested,
    );

    await card
      .getByRole("button", { exact: true, name: slack.connected.replace })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText(slack.dialog.replaceNote, { exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { exact: true, name: slack.dialog.submit })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(card).toHaveAttribute("data-slack-channel-card", "creating");
  });
});

test.describe("settings Slack card", () => {
  test("OS36 lists every live channel with its Company link", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanySlackChannelFixture(
      syntheticSession.ids.memberId,
      "pending",
    );
    await page.goto("/settings");
    await waitForLandmark(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: settings.title,
      }),
    );
    const card = workspaceMain(page).locator("[data-slack-connection]");
    await expect(card).toHaveAttribute("data-slack-connection", "connected");
    await expect(
      card.getByText(/Provena bot in workspace Provena/u),
    ).toBeVisible();
    const row = card.getByRole("link", {
      exact: true,
      name: `#${fixture.channelName} · ${fixture.companyName}`,
    });
    await expect(row).toHaveAttribute("href", `/companies/${fixture.slug}`);
    await row.click();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: fixture.companyName }),
    );
  });
});
