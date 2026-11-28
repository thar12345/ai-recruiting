import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const copy = v2.Chat.parts.candidateComparison;
const card = v2.Chat.parts.confirmation;
const heading = v2.Chat.screen.empty.heading;
const tableTitle = copy.title.replace("{role}", "Founding Engineer · String");

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: heading }),
  ).toBeVisible();
}

function comparison(page: Page) {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="candidate-comparison"]',
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat candidate comparison on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat compares Tom and Rahul and approves Tom through a confirmation", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Compare Tom and Rahul");

    const part = comparison(page);

    await expect(part.getByRole("table")).toBeVisible();
    await expect(
      part.getByRole("columnheader", { name: /^Tom Okafor/u }),
    ).toContainText("Strong · Quillpay");
    await expect(
      part.getByRole("columnheader", { name: /^Rahul Mehta/u }),
    ).toContainText("Maybe · Tessellate");
    await expect(
      part.getByRole("rowheader", {
        name: "Worked at a seed or Series A startup",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      part.getByText(copy.status.unclear, { exact: true }),
    ).toHaveCount(1);
    await expect(
      part.getByText("Profile does not show the company stage when he joined", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).getByRole("link", {
        name: v2.Chat.message.openInScreen.replace(
          "{screen}",
          v2.Shell.nav.sourcing,
        ),
      }),
    ).toHaveAttribute("href", /\/v2\/sourcing\?.*view=queue/u);

    await latestAssistantMessage(page)
      .getByRole("button", { name: "Approve Tom", exact: true })
      .click();

    const answer = latestAssistantMessage(page);

    await expect(
      answer.getByRole("heading", { name: "Approve Tom Okafor", exact: true }),
    ).toBeVisible();
    await answer.getByRole("button", { name: card.confirm }).click();
    await expect(
      answer
        .getByRole("status")
        .filter({ hasText: "Tom Okafor is approved for Founding Engineer" }),
    ).toBeVisible();
  });

  test("v2 chat refuses to compare candidates on different roles", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Compare Tom and Chris");

    const part = comparison(page);

    await expect(
      part.getByRole("heading", {
        name: copy.differentRoles.title,
        exact: true,
      }),
    ).toBeVisible();
    await expect(part.getByRole("table")).toHaveCount(0);
    await expect(
      part.getByText("Chris Adeyemi: Senior Account Executive · Northwind", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("v2 chat compares three candidates with a Not met reading", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Compare Aiko, Rahul and Grace");

    const part = comparison(page);

    await expect(part.getByRole("columnheader")).toHaveCount(4);
    await expect(
      part.getByText(copy.status.notMet, { exact: true }),
    ).toHaveCount(1);
    await expect(
      part.getByText("Her roles are backend services and internal tools", {
        exact: true,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("v2 chat candidate comparison at phone width", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat scrolls the table inside its card without sideways page scroll", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Compare Aiko, Rahul and Grace");

    const region = comparison(page).getByRole("region", {
      name: tableTitle,
      exact: true,
    });

    await expect(region).toBeVisible();
    await region.focus();
    await expect(region).toBeFocused();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat candidate comparison at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat candidate comparison has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-candidate-comparison-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, "Compare Aiko, Rahul and Grace");
        await expect(comparison(page).getByRole("table")).toBeVisible();
        await scan("three-way");

        await askV2Chat(page, "Compare Tom and Chris");
        await expect(
          comparison(page).getByRole("heading", {
            name: copy.differentRoles.title,
            exact: true,
          }),
        ).toBeVisible();
        await scan("different-roles");
      });
    });
  }
}
