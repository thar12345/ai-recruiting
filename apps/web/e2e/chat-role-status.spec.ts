import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { readProposal, readProposalAuditRows } from "./chat-proposal-fixture";
import {
  draftRoleTimeZone,
  readRoleStatusRow,
  seedActivationProposal,
  seedArchiveProposal,
  type RoleStatusProposalFixture,
} from "./chat-role-status-fixture";
import { expectHydrated } from "./hydration";

const copy = englishMessages.Product.Chat.proposal;
const activation = copy.roleActivation.state;
const archive = copy.roleArchive.state;
const summaries = englishMessages.Product.Chat.toolResult;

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

// A fixture activates the one chat prompt itself when none is active, so these
// stories run one after another.
test.describe.configure({ mode: "serial" });

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

function card(page: Page) {
  return page.getByRole("group", { name: copy.heading });
}

async function openProposal(page: Page, proposal: RoleStatusProposalFixture) {
  await page.goto(`/chat/${proposal.chatId}`);
  const confirm = card(page).getByRole("button", {
    exact: true,
    name: copy.confirm,
  });
  await expect(confirm).toBeVisible();
  await expectHydrated(confirm);
  return confirm;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

test.describe("confirming the activation of a draft Role", () => {
  for (const viewport of viewports) {
    test(`activates the Role once, with the shown zone, at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedActivationProposal(
        chat,
        syntheticSession.ids.memberId,
      );
      const confirm = await openProposal(page, proposal);

      await expect(card(page).getByText(proposal.roleTitle)).toBeVisible();
      await expect(card(page).getByText(proposal.companyName)).toBeVisible();
      await expect(
        card(page).getByText(
          `Time zone: ${draftRoleTimeZone}, the one this Role already has`,
        ),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-activation-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `role-activation-pending-${viewport.name}.png`,
        ),
      });
      // The tool only proposed: the Role is still a draft.
      expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
        activatedAudits: 0,
        status: "draft",
      });

      await confirm.click();

      await expect(
        card(page).getByRole("status").filter({ hasText: activation.executed }),
      ).toBeVisible();
      await expect(
        card(page).getByRole("button", { exact: true, name: copy.confirm }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-activation-executed-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `role-activation-executed-${viewport.name}.png`,
        ),
      });

      expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
        activatedAudits: 1,
        runCount: 0,
        status: "active",
        timeZone: draftRoleTimeZone,
      });
      expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "role_activated",
        status: "executed",
      });
      const audit = await readProposalAuditRows(chat, proposal.proposalId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).not.toContain(proposal.roleTitle);

      // The card reads the database, so it still says what happened.
      await page.reload();
      await expect(
        card(page).getByRole("status").filter({ hasText: activation.executed }),
      ).toBeVisible();
    });
  }

  test("activates once for a double click", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedActivationProposal(
      chat,
      syntheticSession.ids.memberId,
    );
    const confirm = await openProposal(page, proposal);

    await confirm.dblclick();

    await expect(
      card(page).getByRole("status").filter({ hasText: activation.executed }),
    ).toBeVisible();
    expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
      activatedAudits: 1,
      lockVersion: expect.any(String),
      status: "active",
    });
  });

  test("dismisses the proposal and leaves the Role a draft", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedActivationProposal(
      chat,
      syntheticSession.ids.memberId,
    );
    await openProposal(page, proposal);

    await card(page)
      .getByRole("button", { exact: true, name: copy.dismiss })
      .click();

    await expect(
      card(page).getByRole("status").filter({ hasText: activation.dismissed }),
    ).toBeVisible();
    expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
      activatedAudits: 0,
      status: "draft",
    });
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "dismissed",
    );
  });
});

test.describe("confirming the archiving of a Role", () => {
  for (const viewport of viewports) {
    test(`says archiving is permanent and archives the Role once at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const proposal = await seedArchiveProposal(
        chat,
        syntheticSession.ids.memberId,
      );
      const confirm = await openProposal(page, proposal);

      await expect(card(page).getByText(proposal.roleTitle)).toBeVisible();
      await expect(
        card(page).getByText(summaries.roleArchive.permanent),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-role-archive-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(`role-archive-pending-${viewport.name}.png`),
      });
      expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
        archivedAudits: 0,
        status: "active",
      });

      await confirm.click();

      await expect(
        card(page).getByRole("status").filter({ hasText: archive.executed }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        path: testInfo.outputPath(`role-archive-executed-${viewport.name}.png`),
      });

      expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
        archivedAudits: 1,
        status: "archived",
      });
      expect(await readProposal(chat, proposal.proposalId)).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "role_archived",
        status: "executed",
      });
    });
  }

  test("dismisses the proposal and leaves the Role active", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    const proposal = await seedArchiveProposal(
      chat,
      syntheticSession.ids.memberId,
    );
    await openProposal(page, proposal);

    await card(page)
      .getByRole("button", { exact: true, name: copy.dismiss })
      .click();

    await expect(
      card(page).getByRole("status").filter({ hasText: archive.dismissed }),
    ).toBeVisible();
    expect(await readRoleStatusRow(chat, proposal.roleId)).toMatchObject({
      archivedAudits: 0,
      status: "active",
    });
    expect((await readProposal(chat, proposal.proposalId)).status).toBe(
      "dismissed",
    );
  });
});
