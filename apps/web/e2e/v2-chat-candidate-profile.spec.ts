import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const copy = v2.Chat.parts.candidateProfile;
const confirmation = v2.Chat.parts.confirmation;

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: v2ChatGreeting,
    }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

/** The newest profile card, which stays put when a confirmation lands below. */
function profileCard(page: Page) {
  return page.locator('[data-part-kind="candidate-profile"]').last();
}

function verdict(page: Page, text: string) {
  return profileCard(page)
    .locator('[data-slot="v2-tag"]')
    .filter({ hasText: text });
}

test.describe("v2 chat candidate profile on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat candidate profile shows Tom awaiting review with his evidence and contact status", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Tom's profile");

    const card = profileCard(page);

    await expect(
      card.getByRole("heading", { level: 3, name: "Tom Okafor", exact: true }),
    ).toBeVisible();
    await expect(verdict(page, copy.verdict.strong)).toBeVisible();
    await expect(
      card.getByText("London, UK · found by the Quillpay persona"),
    ).toBeVisible();
    await expect(
      card
        .getByRole("list", { name: copy.mustHaves, exact: true })
        .getByRole("listitem"),
    ).toHaveCount(3);
    await expect(
      card.locator("q", {
        hasText:
          "Built and shipped the TypeScript checkout SDK used by 2,000 merchants",
      }),
    ).toBeVisible();
    await expect(
      card
        .getByRole("list", { name: copy.contact.label, exact: true })
        .getByRole("listitem")
        .filter({ hasText: "Email · Pending" }),
    ).toBeVisible();
    await expect(
      card.getByRole("link", {
        name: "Open Tom Okafor on LinkedIn (opens in a new tab)",
        exact: true,
      }),
    ).toHaveAttribute("target", "_blank");
    await expect(
      card.getByRole("button", { name: "Approve Tom Okafor", exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Reject Tom Okafor", exact: true }),
    ).toBeVisible();
  });

  test("v2 chat candidate profile shows Aiko already approved with her stage and no buttons", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Aiko's profile");

    const card = profileCard(page);

    await expect(
      card.getByRole("heading", { name: "Aiko Tanaka", exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("With client · submitted to String on 24 Nov"),
    ).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
  });

  test("v2 chat candidate profile shows Rahul's unclear must-have with a note instead of a quote", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Rahul's profile");

    const card = profileCard(page);

    await expect(verdict(page, copy.verdict.maybe)).toBeVisible();
    await expect(
      card.getByText(copy.status.unclear, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(
        "Joined Tessellate in 2023; its stage then isn't on the profile",
      ),
    ).toBeVisible();
    await expect(
      card.locator("q", { hasText: "Joined Tessellate in 2023" }),
    ).toHaveCount(0);
  });

  test("v2 chat candidate profile explains Grace as a second look with a not met must-have", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Why is Grace a second look?");

    await expect(
      latestAssistantMessage(page).getByText(/sample of turned-away profiles/u),
    ).toBeVisible();
    await expect(verdict(page, copy.verdict.secondLook)).toBeVisible();
    await expect(
      profileCard(page).getByText(copy.status.notMet, { exact: true }),
    ).toBeVisible();
  });

  test("v2 chat candidate profile approves Tom through the confirmation card", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Tom's profile");

    await profileCard(page)
      .getByRole("button", { name: "Approve Tom Okafor", exact: true })
      .dblclick();

    await expect(
      page.getByRole("article", {
        name: v2.Chat.screen.log.assistant,
        exact: true,
      }),
    ).toHaveCount(2);
    await expect(
      profileCard(page).getByText(
        "Approval for Tom Okafor is waiting for your confirmation below.",
      ),
    ).toBeFocused();
    await expect(
      profileCard(page).getByRole("button", { name: /^Approve/u }),
    ).toHaveCount(0);

    const answer = latestAssistantMessage(page);

    await expect(
      answer.getByRole("heading", {
        name: "Approve Tom Okafor",
        exact: true,
      }),
    ).toBeVisible();
    await answer
      .getByRole("button", { name: confirmation.confirm, exact: true })
      .click();
    await expect(
      answer.getByRole("status").filter({ hasText: "Tom Okafor is approved." }),
    ).toBeFocused();
    await expect(
      answer.getByRole("link", { name: "Open in Candidates", exact: true }),
    ).toHaveAttribute("href", "/v2/candidates?company=string&role=fe");
  });

  test("v2 chat candidate profile rejects Grace with a reason and cancels the confirmation", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Grace's profile");

    const card = profileCard(page);
    const reject = card.getByRole("button", {
      name: "Reject Grace Liu",
      exact: true,
    });

    await reject.click();
    await expect(reject).toHaveAttribute("aria-expanded", "true");

    const reasons = card.getByRole("group", {
      name: "Why reject Grace Liu?",
      exact: true,
    });

    await expect(
      reasons.getByRole("button", {
        name: copy.reasons.wrong_level,
        exact: true,
      }),
    ).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(reasons).toHaveCount(0);
    await expect(reject).toBeFocused();
    await expect(reject).toHaveAttribute("aria-expanded", "false");

    await reject.click();
    await reasons
      .getByRole("button", {
        name: copy.reasons.wrong_background,
        exact: true,
      })
      .click();

    const answer = latestAssistantMessage(page);

    await expect(
      answer.getByRole("heading", { name: "Reject Grace Liu", exact: true }),
    ).toBeVisible();
    await expect(answer.getByText("Reason: Wrong background")).toBeVisible();
    await expect(
      answer.getByText("Grace Liu leaves the review queue"),
    ).toBeVisible();

    await answer
      .getByRole("button", { name: confirmation.cancel, exact: true })
      .click();
    await expect(
      answer.getByRole("status").filter({ hasText: confirmation.cancelled }),
    ).toBeFocused();
  });

  test("v2 chat candidate profile offers a follow-up that compares Tom and Aiko", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Tom's profile");

    await latestAssistantMessage(page)
      .getByRole("button", { name: "Compare Tom and Aiko", exact: true })
      .click();

    await expect(
      page.getByRole("article", {
        name: v2.Chat.screen.log.assistant,
        exact: true,
      }),
    ).toHaveCount(2);
    await expect(
      latestAssistantMessage(page).locator(
        '[data-part-kind="candidate-comparison"]',
      ),
    ).toBeVisible();
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat candidate profile at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat candidate profile has no axe violations or horizontal overflow at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-candidate-profile-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, "Show Tom's profile");
        await expect(verdict(page, copy.verdict.strong)).toBeVisible();
        await scan("awaiting");
        await expectNoHorizontalOverflow(page);

        await askV2Chat(page, "Show Rahul's profile");
        await scan("partly-met");
        await expectNoHorizontalOverflow(page);

        await askV2Chat(page, "Show Aiko's profile");
        await scan("approved");
        await expectNoHorizontalOverflow(page);

        await askV2Chat(page, "Show Grace's profile");
        await profileCard(page)
          .getByRole("button", { name: "Reject Grace Liu", exact: true })
          .click();
        await expect(
          profileCard(page).getByRole("group", {
            name: "Why reject Grace Liu?",
            exact: true,
          }),
        ).toBeVisible();
        await scan("reasons-open");
        await expectNoHorizontalOverflow(page);
        await testInfo.attach(
          `v2-chat-candidate-profile-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
