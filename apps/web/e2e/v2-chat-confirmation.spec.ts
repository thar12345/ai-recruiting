import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.confirmation;

const flows = [
  ["Approve the strong candidates", "Approve 2 strong candidates"],
  ["Approve Tom and Aiko", "Approve Tom Okafor and Aiko Tanaka"],
  ["Reject Grace, wrong background", "Reject Grace Liu"],
  ["Approve Rahul Mehta", "Approve Rahul Mehta"],
  ["Pause sourcing for this role", "Pause sourcing for Founding Engineer"],
  ["Resume sourcing for this role", "Resume sourcing for Product Engineer"],
  [
    "Is the Northwind outreach template ready to go?",
    "Approve the Northwind outreach template",
  ],
  ["Create a role called Founding Designer at Harbor", "Create a Draft role"],
] as const;

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

function card(page: Page) {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="confirmation"]',
  );
}

function resultNote(page: Page) {
  return card(page).locator('[data-slot="chat-result"]');
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat confirmation on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat confirmation shows a card with Confirm and Cancel for each of its eight prompts", async ({
    page,
  }) => {
    await openChat(page);

    for (const [prompt, title] of flows) {
      await askV2Chat(page, prompt);

      await expect(
        card(page).getByRole("heading", { level: 3, name: title, exact: true }),
      ).toBeVisible();
      await expect(
        card(page).getByRole("button", { name: copy.confirm, exact: true }),
      ).toBeVisible();
      await expect(
        card(page).getByRole("button", { name: copy.cancel, exact: true }),
      ).toBeVisible();
    }
  });

  test("v2 chat confirmation runs once on a double click, then says what changed and focuses the result", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Approve Tom and Aiko");

    await card(page)
      .getByRole("button", { name: copy.confirm, exact: true })
      .dblclick();

    await expect(resultNote(page)).toHaveCount(1);
    await expect(resultNote(page)).toContainText(
      "Approved Tom Okafor and Aiko Tanaka.",
    );
    await expect(resultNote(page)).toContainText(copy.done);
    await expect(resultNote(page)).toBeFocused();
    await expect(
      card(page).getByRole("button", { name: copy.confirm, exact: true }),
    ).toHaveCount(0);
    await expect(
      card(page).getByRole("link", { name: "Open in Candidates", exact: true }),
    ).toHaveAttribute("href", "/v2/candidates?company=string&role=fe");
    await expect(
      latestAssistantMessage(page)
        .getByRole("link", { name: v2.Shell.nav.sourcing, exact: true })
        .last(),
    ).toHaveAttribute("href", "/v2/sourcing?company=string&role=fe&view=queue");
  });

  test("v2 chat confirmation cancels with nothing changed and focuses the note", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Pause sourcing for this role");

    await card(page)
      .getByRole("button", { name: copy.cancel, exact: true })
      .click();

    await expect(resultNote(page)).toHaveText(copy.cancelled);
    await expect(resultNote(page)).toBeFocused();
    await expect(card(page).getByRole("button")).toHaveCount(0);
  });

  test("v2 chat confirmation fails with a reason and Try again succeeds", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Approve Rahul Mehta");

    await card(page)
      .getByRole("button", { name: copy.confirm, exact: true })
      .click();

    await expect(resultNote(page)).toContainText(copy.failed);
    await expect(resultNote(page)).toContainText("review state changed");
    await expect(resultNote(page)).toBeFocused();
    await expect(
      card(page).getByRole("button", { name: copy.cancel, exact: true }),
    ).toHaveCount(0);

    await card(page)
      .getByRole("button", { name: copy.tryAgain, exact: true })
      .click();

    await expect(resultNote(page)).toContainText("Approved Rahul Mehta.");
    await expect(resultNote(page)).toBeFocused();
    await expect(
      card(page).getByRole("button", { name: copy.tryAgain, exact: true }),
    ).toHaveCount(0);
  });

  test("v2 chat confirmation creates the Draft role with one toast and a link to the Draft roles", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Create a role called Founding Designer at Harbor");

    await card(page)
      .getByRole("button", { name: copy.confirm, exact: true })
      .click();

    await expect(resultNote(page)).toContainText(
      "Created Founding Designer at Harbor as a Draft role.",
    );
    await expect(
      page.getByRole("status").filter({ hasText: "Draft role created" }),
    ).toHaveCount(1);
    await expect(
      card(page).getByRole("link", { name: "Open in Roles", exact: true }),
    ).toHaveAttribute("href", /view=draft$/u);
  });

  test("v2 chat confirmation quotes the template pitch under its caption", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Is the Northwind outreach template ready to go?");

    const figure = card(page).getByRole("figure");

    await expect(figure.getByText(copy.quote, { exact: true })).toBeVisible();
    await expect(figure.locator("blockquote")).toContainText("Northwind");
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat confirmation at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat confirmation has no axe violations or horizontal scroll pending, failed and done at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = async (state: string) => {
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-confirmation-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
        };

        await openChat(page);
        await askV2Chat(page, "Approve Rahul Mehta");
        await scan("pending");

        await card(page)
          .getByRole("button", { name: copy.confirm, exact: true })
          .click();
        await expect(resultNote(page)).toContainText("review state changed");
        await scan("failed");

        await card(page)
          .getByRole("button", { name: copy.tryAgain, exact: true })
          .click();
        await expect(resultNote(page)).toContainText("Approved Rahul Mehta.");
        await scan("done");

        await askV2Chat(page, "Pause sourcing for this role");
        await card(page)
          .getByRole("button", { name: copy.cancel, exact: true })
          .click();
        await expect(resultNote(page)).toHaveText(copy.cancelled);
        await scan("cancelled");

        await askV2Chat(
          page,
          "Is the Northwind outreach template ready to go?",
        );
        await scan("quote");
      });
    });
  }
}
