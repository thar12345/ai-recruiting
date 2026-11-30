import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat;
const persona = chat.parts.persona;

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

function personaCard(page: Page) {
  return latestAssistantMessage(page).locator('[data-part-kind="persona"]');
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat persona on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the persona ranked first with what version 2 changed", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the personas");

    const answer = latestAssistantMessage(page);
    const card = personaCard(page);

    await expect(
      answer.getByText(
        "3 personas for Founding Engineer · String. Here's the one ranked first:",
      ),
    ).toBeVisible();
    await expect(
      card.getByRole("heading", { level: 3, name: "Corvid Labs", exact: true }),
    ).toBeVisible();
    await expect(card.getByText("Version 2", { exact: true })).toBeVisible();
    await expect(
      card.getByRole("heading", {
        level: 4,
        name: persona.changes,
        exact: true,
      }),
    ).toBeVisible();
    await expect(card.getByRole("listitem")).toHaveCount(2);
    await expect(card.locator("del")).toHaveText([
      "2–6 years",
      "Software Engineer",
    ]);
    await expect(
      card.getByText("Rewritten by the agent in cycle 3 after Role Brain v3"),
    ).toBeVisible();
    await expect(
      answer.getByRole("link", { name: "Sourcing", exact: true }).last(),
    ).toHaveAttribute(
      "href",
      "/v2/sourcing?company=string&role=fe&view=personas",
    );
  });

  test("v2 chat shows a persona still on its first version without a changes section", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the Quillpay persona");

    const card = personaCard(page);

    await expect(
      card.getByRole("heading", { level: 3, name: "Quillpay", exact: true }),
    ).toBeVisible();
    await expect(card.getByText("Version 1", { exact: true })).toBeVisible();
    await expect(card.getByRole("term")).toHaveCount(5);
    await expect(
      card.getByText(persona.fields.tenure, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("heading", { name: persona.changes, exact: true }),
    ).toHaveCount(0);
    await expect(
      card.getByText("Written by the agent in cycle 2", { exact: true }),
    ).toBeVisible();
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat persona at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat persona has no axe violations or overflow at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        for (const [state, prompt, name] of [
          ["with-changes", "Show the personas", "Corvid Labs"],
          ["first-version", "Show the Quillpay persona", "Quillpay"],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(
            personaCard(page).getByRole("heading", { level: 3, name }),
          ).toBeVisible();
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-persona-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await expectNoHorizontalOverflow(page);
          await testInfo.attach(
            `v2-chat-persona-${state}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        }
      });
    });
  }
}
