import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";
import {
  createRoleCandidatesFixture,
  type RoleCandidatesFixture,
} from "./role-candidates-fixture";
import {
  exaCardRows,
  seedExaCardsChat,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  chatList,
  composer,
  hasHorizontalOverflow,
  sendButton,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  createSourcingFixture,
  drawSourcingLabelSamples,
  settleSourcingRunEvaluation,
  type SourcingFixture,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const landingCopy = sourcing.landing;
const shell = englishMessages.Product.Chat.shell;
const candidatesCopy = englishMessages.Product.Role.candidates;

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

// One chat prompt is active at a time, and a fixture activates its own when the
// database has none, so these stories run one after another.
test.describe.configure({ mode: "serial" });

/** A Role with an old chat holding a finished, judged search, and the samples
 * Calibration shows, so the Sourcing tab has something to hide or to keep. */
async function roleWithOldSearch(memberId: string): Promise<SourcingFixture> {
  const tag = randomUUID().slice(0, 8);
  const fixture = await createSourcingFixture(memberId);
  const rows: readonly ExaCardRow[] = [
    ...exaCardRows(`Rollout ${tag}`, "match", 3),
    ...exaCardRows(`Harbor ${tag}`, "near_miss", 1),
  ];
  await seedExaCardsChat(fixture.roleId, fixture.memberId, rows, {
    judged: true,
  });
  await settleSourcingRunEvaluation(fixture.roleId);
  expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
  return fixture;
}

function landing(page: Page): Promise<Locator> {
  return waitForLandmark(
    page.getByRole("region", { exact: true, name: landingCopy.title }),
  );
}

function calibrationRow(page: Page): Locator {
  return page.getByRole("button", {
    name: /^Calibration(?: \(\d+ to label\))?$/u,
  });
}

async function openSourcingTab(page: Page, roleId: string): Promise<void> {
  await page.goto(`/roles/${roleId}/sourcing`);
}

async function countOldChatRows(
  chat: ChatFixture,
  roleId: string,
): Promise<{ strategies: string; turns: string; runs: string }> {
  const rows = await chat.queryOwner<{
    runs: string;
    strategies: string;
    turns: string;
  }>(
    `select
       (select count(*)::text from app.strategies where role_id = $1::uuid) as strategies,
       (select count(*)::text from app.sourcing_chat_turns
         where strategy_id in (select id from app.strategies where role_id = $1::uuid)) as turns,
       (select count(*)::text from app.sourcing_runs where role_id = $1::uuid) as runs`,
    [roleId],
  );
  return rows[0] ?? { runs: "-", strategies: "-", turns: "-" };
}

test.describe("the Sourcing tab of a Member who gets the chat", () => {
  test("is a landing with no composer and no chat list, and keeps Calibration", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const role = await roleWithOldSearch(syntheticSession.ids.memberId);
    await chat.enroll();

    await page.setViewportSize({ width: 1440, height: 900 });
    await openSourcingTab(page, role.roleId);
    const region = await landing(page);

    await expect(
      region.getByRole("heading", { name: landingCopy.title }),
    ).toBeVisible();
    await expect(
      region.getByRole("link", { name: landingCopy.start }),
    ).toHaveAttribute("href", `/chat?role=${role.roleId}`);
    await expect(
      region.getByRole("link", { name: landingCopy.continue }),
    ).toHaveCount(0);
    await expect(composer(page)).toHaveCount(0);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(chatList(page)).toHaveCount(0);
    await expect(
      page.getByRole("region", { exact: true, name: sourcing.chat.title }),
    ).toHaveCount(0);
    await expect(calibrationRow(page)).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-landing-1440-axe",
      page,
      testInfo,
    });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    const desktop = testInfo.outputPath("pro591-landing-1440.png");
    await page.screenshot({ fullPage: true, path: desktop });
    await testInfo.attach("pro591-landing-1440", {
      contentType: "image/png",
      path: desktop,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await openSourcingTab(page, role.roleId);
    await landing(page);
    await expect(
      page.getByRole("link", { name: landingCopy.start }),
    ).toBeVisible();
    await expect(calibrationRow(page)).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-landing-390-axe",
      page,
      testInfo,
    });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    const phone = testInfo.outputPath("pro591-landing-390.png");
    await page.screenshot({ fullPage: true, path: phone });
    await testInfo.attach("pro591-landing-390", {
      contentType: "image/png",
      path: phone,
    });
  });

  test("offers no way into a chat while the Role Brain is not approved", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const role = await createStoredRoleFixture(syntheticSession.ids.memberId);
    await chat.enroll();

    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 844, width: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await openSourcingTab(page, role.roleId);
      const region = await landing(page);

      await expect(
        region.getByRole("status").filter({ hasText: landingCopy.locked }),
      ).toBeVisible();
      await expect(
        region.getByRole("link", { name: landingCopy.start }),
      ).toHaveCount(0);
      await expect(
        region.getByRole("link", { name: landingCopy.continue }),
      ).toHaveCount(0);
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expectNoAccessibilityViolations({
        attachmentName: `sourcing-landing-locked-${viewport.width}-axe`,
        page,
        testInfo,
      });
      expect(await hasHorizontalOverflow(page)).toBe(false);
    }
  });

  test("starts a chat with the Company and Role preselected, then continues the newest one", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    test.slow();
    const role = await roleWithOldSearch(syntheticSession.ids.memberId);
    await chat.enroll();
    await page.setViewportSize({ width: 1280, height: 900 });

    await openSourcingTab(page, role.roleId);
    const start = (await landing(page)).getByRole("link", {
      name: landingCopy.start,
    });
    await expectHydrated(start);
    await start.click();

    await expect(page).toHaveURL(`/chat?role=${role.roleId}`);
    const box = page.getByRole("textbox", { name: shell.composer.label });
    await expect(box).toBeVisible();
    // The focus pickers draw ids until React hydrates them.
    await expectHydrated(
      page.getByRole("combobox", { name: shell.focus.company }),
    );
    await expect(
      page.getByRole("combobox", { name: shell.focus.company }),
    ).toHaveValue(role.companyName);
    await expect(
      page.getByRole("combobox", { name: shell.focus.role }),
    ).toContainText(role.roleTitle);
    // Nothing is stored until the first message names the focus.
    const before = await chat.queryOwner<{ count: string }>(
      "select count(*)::text as count from app.agent_conversations where role_id = $1::uuid",
      [role.roleId],
    );
    expect(before[0]?.count).toBe("0");

    const focus = { companyId: role.companyId, roleId: role.roleId };
    await chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId: null,
      focus,
      message: "Find sellers for this Role",
      script: [{ text: ["Here is where we start."] }],
    });
    const newest = await chat.worker.scriptedTurn({
      actor: chat.actor,
      conversationId: null,
      focus,
      message: "Let's try a second angle",
      script: [{ text: ["Second angle noted."] }],
    });

    await openSourcingTab(page, role.roleId);
    const region = await landing(page);
    const resume = region.getByRole("link", { name: landingCopy.continue });
    await expect(resume).toHaveAttribute(
      "href",
      `/chat/${newest.conversationId}`,
    );
    await expect(
      region.getByRole("link", { name: landingCopy.start }),
    ).toHaveCount(0);
    await expectHydrated(resume);
    await resume.click();
    await expect(page).toHaveURL(`/chat/${newest.conversationId}`);
  });

  test("keeps the old chat's candidates, as text where the old tab was linked", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    test.slow();
    const found = await createRoleCandidatesFixture(
      syntheticSession.ids.memberId,
      [
        {
          ageMinutes: 5,
          company: "Northwind",
          foundBy: { title: "Sellers from the old chat" },
          name: "Ada Found",
          state: "cpl_approved",
          title: "Account Executive",
        },
      ],
    );
    await chat.enroll();
    await page.setViewportSize({ width: 1280, height: 900 });

    await candidatesTab(page, found);
    const row = page.getByRole("row", { name: /Ada Found/u });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Sellers from the old chat");
    await expect(
      row.getByRole("link", { name: "Sellers from the old chat" }),
    ).toHaveCount(0);
    await expect(page.locator('a[href*="/sourcing?thread="]')).toHaveCount(0);

    // Sending the Member back to the old tab links the chat again.
    await chat.withdraw();
    await candidatesTab(page, found);
    const linked = page
      .getByRole("row", { name: /Ada Found/u })
      .getByRole("link", { name: "Sellers from the old chat" });
    await expect(linked).toHaveAttribute(
      "href",
      new RegExp(`/roles/${found.roleId}/sourcing\\?thread=`, "u"),
    );
  });

  test("brings the old tab back, with every old chat row kept, when the Member is withdrawn", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    test.slow();
    const role = await roleWithOldSearch(syntheticSession.ids.memberId);
    const before = await countOldChatRows(chat, role.roleId);
    expect(Number(before.strategies)).toBeGreaterThan(0);
    expect(Number(before.runs)).toBeGreaterThan(0);

    await chat.enroll();
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSourcingTab(page, role.roleId);
    await landing(page);
    expect(await countOldChatRows(chat, role.roleId)).toEqual(before);

    await chat.withdraw();
    await openSourcingTab(page, role.roleId);
    await sourcingWorkspace(page);
    await expect(composer(page)).toBeVisible();
    await expect(chatList(page)).toBeVisible();
    await expect(
      page.getByRole("region", { exact: true, name: landingCopy.title }),
    ).toHaveCount(0);
    expect(await countOldChatRows(chat, role.roleId)).toEqual(before);
  });

  test("refuses a send from a stale old tab and writes nothing", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    test.slow();
    const role = await roleWithOldSearch(syntheticSession.ids.memberId);
    await page.setViewportSize({ width: 1280, height: 900 });

    // The old tab is open while the Member is not in the chat.
    await openSourcingTab(page, role.roleId);
    await sourcingWorkspace(page);
    const box = composer(page);
    await expect(box).toBeVisible();
    await expectHydrated(box);
    const before = await countOldChatRows(chat, role.roleId);

    // Then the Member gets the chat, and the stale tab tries to send.
    await chat.enroll();
    await box.fill("Find more sellers");
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${role.roleId}/sourcing`,
        ),
    );
    await sendButton(page).click();
    expect((await answered).ok()).toBe(true);

    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: sourcing.chat.sendError.unavailable }),
    ).toBeVisible();
    expect(await countOldChatRows(chat, role.roleId)).toEqual(before);
  });
});

async function candidatesTab(
  page: Page,
  found: RoleCandidatesFixture,
): Promise<void> {
  await page.goto(`/roles/${found.roleId}/candidates`);
  await waitForLandmark(
    page.getByRole("region", {
      exact: true,
      name: candidatesCopy.table.title,
    }),
  );
}
