import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { expectHydrated } from "./hydration";
import { createTriageFixture } from "./triage-fixture";

/**
 * The chat home's "Waiting on you" with the Triage inbox gate open on this
 * suite's server: the unread replies the sidebar counts are listed and open
 * Triage. The gate-off half is proven by `chat-job-status.spec.ts` in the
 * production suite, whose server pins the gate shut.
 */
const home = englishMessages.Product.Chat.shell.home;

const test = authenticatedTest.extend<{ chat: ChatFixture }>({
  chat: async ({ syntheticSession }, provide) => {
    const chat = await createChatFixture(syntheticSession);
    try {
      await provide(chat);
    } finally {
      await chat.dispose();
    }
  },
});

test.describe.configure({ mode: "serial" });

test("lists the unread triage replies on the chat home and opens Triage", async ({
  chat,
  page,
  syntheticSession,
}, testInfo) => {
  const triage = await createTriageFixture(syntheticSession.ids.memberId);
  await chat.enroll();
  expect(triage.badgeCount).toBeGreaterThan(1);

  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto("/chat");
  const box = page.getByRole("textbox", {
    name: englishMessages.Product.Chat.shell.composer.label,
  });
  await expect(box).toBeVisible();
  await expectHydrated(box);

  const waiting = page.getByRole("region", { name: home.waiting.heading });
  const link = waiting.getByRole("link", {
    name: `${String(triage.badgeCount)} new replies to review`,
  });
  await expect(link).toHaveAttribute("href", "/triage");
  await expect(waiting.getByText(home.waiting.triage.summary)).toBeVisible();
  await expect(waiting.getByText(home.waiting.empty)).toHaveCount(0);
  await expectNoAccessibilityViolations({
    attachmentName: "chat-home-triage-waiting-axe",
    page,
    testInfo,
  });

  await link.click();
  await expect(page).toHaveURL(/\/triage$/u);
});
