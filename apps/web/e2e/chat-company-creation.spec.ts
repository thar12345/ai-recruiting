import { randomUUID } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { readProposal } from "./chat-proposal-fixture";
import { readCompanyPreparation } from "./company-creation-fixture";
import { expectHydrated } from "./hydration";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const summary = chatCopy.toolResult.companyCreateProposal;
const companyCopy = copy.company;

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

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1280 },
] as const;

const domain = "warp-synthetic.test";

/** Sorts before every real name, like the Companies screen's own story. */
function companyName(): string {
  return `000 Chat Company ${randomUUID().slice(0, 8)}`;
}

function card(page: Page) {
  return page.getByRole("group", { name: copy.heading });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** The agent's side of "create a company": one proposal, then plain words. */
async function proposeCompany(
  chat: ChatFixture,
  name: string,
  primaryDomain: string | null = domain,
): Promise<string> {
  const { conversationId } = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    message: `Create a company called ${name}.`,
    script: [
      {
        toolCalls: [
          {
            input: { name, primaryDomain, trainingUse: "denied" },
            toolName: "companies_create",
          },
        ],
      },
      {
        text: ["I proposed it. Confirm the card to create the Company."],
      },
    ],
  });
  return conversationId;
}

async function openProposal(page: Page, chatId: string) {
  await page.goto(`/chat/${chatId}`);
  const confirm = card(page).getByRole("button", {
    exact: true,
    name: copy.confirm,
  });
  await expect(confirm).toBeVisible();
  await expectHydrated(confirm);
  return confirm;
}

async function proposalIdOf(
  chat: ChatFixture,
  chatId: string,
): Promise<string> {
  const rows = await chat.queryOwner<{ id: string }>(
    `select id from app.agent_proposed_actions
     where conversation_id = $1::uuid and tool_name = 'companies_create'
     order by created_at desc limit 1`,
    [chatId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("No Company proposal.");
  return id;
}

async function countCompaniesNamed(
  chat: ChatFixture,
  name: string,
): Promise<number> {
  const rows = await chat.queryOwner<{ count: number }>(
    "select count(*)::int as count from app.companies where name = $1",
    [name],
  );
  return rows[0]?.count ?? 0;
}

async function createdAuditRows(
  chat: ChatFixture,
  proposalId: string,
): Promise<number> {
  const rows = await chat.queryOwner<{ count: number }>(
    `select count(*)::int as count from app.audit_events
     where action = 'company.created' and agent_proposed_action_id = $1::uuid`,
    [proposalId],
  );
  return rows[0]?.count ?? 0;
}

test.describe("creating a Company from the chat", () => {
  for (const viewport of viewports) {
    test(`proposes, creates nothing until Confirm, then creates one Company and links to it at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const name = companyName();
      const chatId = await proposeCompany(chat, name);
      const proposalId = await proposalIdOf(chat, chatId);
      const confirm = await openProposal(page, chatId);
      const region = card(page);

      // The card says what will be created and when research starts.
      await expect(region.getByText(summary.title)).toBeVisible();
      await expect(region.getByText(name)).toBeVisible();
      const facts = region.getByRole("list", { name: summary.factsLabel });
      await expect(facts).toContainText(`Website: ${domain}`);
      await expect(facts).toContainText("Training use: Denied.");
      await expect(facts).toContainText("research starts when you confirm");
      await expect(region.getByText(/^Expires in \d+:\d\d$/u)).toBeVisible();
      expect(await countCompaniesNamed(chat, name)).toBe(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-company-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `company-proposal-pending-${viewport.name}.png`,
        ),
      });

      // Keyboard alone: the card's own button takes focus and Enter confirms.
      await confirm.focus();
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(
        region
          .getByRole("status")
          .filter({ hasText: companyCopy.state.executed }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { exact: true, name: copy.confirm }),
      ).toHaveCount(0);
      const open = region.getByRole("link", { name: companyCopy.state.open });
      await expect(open).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-company-executed-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `company-proposal-executed-${viewport.name}.png`,
        ),
      });

      // One Company, with the policy the card showed and one research job.
      expect(await countCompaniesNamed(chat, name)).toBe(1);
      const row = await readProposal(chat, proposalId);
      expect(row).toMatchObject({
        confirmedBy: syntheticSession.ids.memberId,
        outcomeCode: "company_created",
        status: "executed",
      });
      expect(Object.keys(row.result ?? {}).sort()).toEqual([
        "companyId",
        "companySlug",
        "replayed",
      ]);
      const slug = row.result?.companySlug;
      if (typeof slug !== "string") throw new Error("No Company slug.");
      expect(await readCompanyPreparation(slug)).toMatchObject({
        brainCount: 1,
        jobCount: 1,
        primaryDomain: domain,
        roleCount: 0,
        trainingUse: "denied",
      });
      expect(await createdAuditRows(chat, proposalId)).toBe(1);

      // The card links to the Company, and the Companies screen lists it.
      await expect(open).toHaveAttribute("href", `/companies/${slug}`);
      await page.goto("/companies");
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();

      // The card reads the database, so it still says what happened, and
      // nothing was created a second time.
      await page.goto(`/chat/${chatId}`);
      await expect(
        card(page)
          .getByRole("status")
          .filter({ hasText: companyCopy.state.executed }),
      ).toBeVisible();
      expect(await countCompaniesNamed(chat, name)).toBe(1);
    });
  }

  test("creates one Company for a double click", async ({ chat, page }) => {
    const name = companyName();
    const chatId = await proposeCompany(chat, name, null);
    const proposalId = await proposalIdOf(chat, chatId);
    const confirm = await openProposal(page, chatId);
    await expect(card(page).getByText(summary.noDomain)).toBeVisible();

    await confirm.dblclick();

    await expect(
      card(page)
        .getByRole("status")
        .filter({ hasText: companyCopy.state.executed }),
    ).toBeVisible();
    expect(await countCompaniesNamed(chat, name)).toBe(1);
    expect(await createdAuditRows(chat, proposalId)).toBe(1);
    expect((await readProposal(chat, proposalId)).status).toBe("executed");
  });

  test("dismisses a proposal and creates no Company", async ({
    chat,
    page,
  }) => {
    const name = companyName();
    const chatId = await proposeCompany(chat, name);
    const proposalId = await proposalIdOf(chat, chatId);
    await openProposal(page, chatId);

    await card(page)
      .getByRole("button", { exact: true, name: copy.dismiss })
      .click();

    await expect(
      card(page)
        .getByRole("status")
        .filter({ hasText: companyCopy.state.dismissed }),
    ).toBeVisible();
    expect(await countCompaniesNamed(chat, name)).toBe(0);
    expect((await readProposal(chat, proposalId)).status).toBe("dismissed");
  });

  test("shows an expired proposal as expired and creates no Company", async ({
    chat,
    page,
  }) => {
    const name = companyName();
    const chatId = await proposeCompany(chat, name);
    const proposalId = await proposalIdOf(chat, chatId);
    await chat.queryOwner(
      `update app.agent_proposed_actions
       set created_at = created_at - interval '2 hours',
         expires_at = expires_at - interval '2 hours'
       where id = $1::uuid`,
      [proposalId],
    );

    await page.goto(`/chat/${chatId}`);

    await expect(
      card(page)
        .getByRole("status")
        .filter({ hasText: companyCopy.state.expired }),
    ).toBeVisible();
    await expect(
      card(page).getByRole("button", { exact: true, name: copy.confirm }),
    ).toHaveCount(0);
    expect(await countCompaniesNamed(chat, name)).toBe(0);
  });

  test("refuses a name an active Company already has, with no card", async ({
    chat,
    page,
  }) => {
    const chatId = await proposeCompany(chat, chat.acme.name);

    await page.goto(`/chat/${chatId}`);

    const refusal = page.getByText(
      chatCopy.notices.refused.companyAlreadyExists,
    );
    await expect(refusal).toBeHidden();
    const checked = page.getByRole("button", {
      exact: true,
      name: chatCopy.shell.conversation.checked.summary.replace(
        "{count, number}",
        "1",
      ),
    });
    await expect(checked).toHaveAttribute("aria-expanded", "false");
    await expectHydrated(checked);
    await checked.click();
    await expect(checked).toHaveAttribute("aria-expanded", "true");
    await expect(refusal).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect(await countCompaniesNamed(chat, chat.acme.name)).toBe(1);
    const proposals = await chat.queryOwner<{ count: number }>(
      `select count(*)::int as count from app.agent_proposed_actions
       where conversation_id = $1::uuid`,
      [chatId],
    );
    expect(proposals[0]?.count).toBe(0);
  });
});
