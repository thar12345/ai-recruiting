import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { readProposal } from "./chat-proposal-fixture";
import { expectHydrated } from "./hydration";
import {
  exaCardRows,
  seedExaCardsChat,
  suppressRunResultPerson,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  createSourcingFixture,
  readCandidateDecisionContexts,
} from "./sourcing-fixture";
import type { SyntheticSession } from "./synthetic-member-session";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const decisions = copy.candidateDecisions;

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

// One chat prompt is active at a time, and a batch decides the candidates of a
// Role of its own, so these stories run one after another.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1440 },
] as const;

const bank = "Northbridge Bank";
const nearMissRow = (
  name: string,
  slug: string,
  company: string,
): ExaCardRow => ({
  band: "near_miss",
  company,
  name,
  slug,
  title: "Vice President",
});
const people = {
  firstAtBank: "Priya Bankwell",
  secondAtBank: "Marcus Ledger",
  thirdAtBank: "Elena Vault",
  fourthAtBank: "Tomas Coin",
} as const;
const rows: readonly ExaCardRow[] = [
  nearMissRow(people.firstAtBank, "priya-bankwell", bank),
  nearMissRow(people.secondAtBank, "marcus-ledger", bank),
  nearMissRow(people.thirdAtBank, "elena-vault", bank),
  nearMissRow(people.fourthAtBank, "tomas-coin", bank),
  nearMissRow("Aisha Startup", "aisha-startup", "Stripe Synthetic"),
  ...exaCardRows("Match Person", "match", 2),
];

type Batch = Readonly<{
  chatId: string;
  memberId: string;
  proposalId: string;
  roleId: string;
}>;

/**
 * A finished Exa search of a Role and a chat in which the agent read the pack
 * and proposed rejecting the near misses at one bank, as the real tools write
 * it: the proposal's people come from code, not from the script.
 */
async function seedBatch(
  chat: ChatFixture,
  session: SyntheticSession,
  options: Readonly<{ suppress?: string }> = {},
): Promise<Batch> {
  const fixture = await createSourcingFixture(session.ids.memberId);
  const cards = await seedExaCardsChat(fixture.roleId, fixture.memberId, rows);
  if (options.suppress !== undefined) {
    await suppressRunResultPerson(
      fixture.roleId,
      fixture.memberId,
      options.suppress,
    );
  }
  const seeded = await chat.worker.scriptedTurn({
    actor: chat.actor,
    conversationId: null,
    focus: { companyId: fixture.companyId, roleId: fixture.roleId },
    message: "Reject all near misses from big banks.",
    script: [
      {
        toolCalls: [
          { input: { packId: cards.runId }, toolName: "sourcing_get_pack" },
        ],
      },
      {
        toolCalls: [
          {
            input: {
              band: "near_miss",
              candidateIds: null,
              decision: "reject",
              employers: [bank],
              packId: cards.runId,
              reasonCodes: ["wrong_industry"],
              shortOn: null,
            },
            toolName: "sourcing_propose_decisions",
          },
        ],
      },
      { text: ["I proposed rejecting the near misses from the bank."] },
    ],
  });
  const proposals = await chat.queryOwner<{ id: string }>(
    "select id from app.agent_proposed_actions where conversation_id = $1::uuid",
    [seeded.conversationId],
  );
  const proposal = proposals[0];
  if (proposals.length !== 1 || proposal === undefined) {
    throw new Error("The scripted turn did not write exactly one proposal.");
  }
  return {
    chatId: seeded.conversationId,
    memberId: fixture.memberId,
    proposalId: proposal.id,
    roleId: fixture.roleId,
  };
}

function card(page: Page): Locator {
  return page.getByRole("group", { name: copy.heading });
}

async function openCard(page: Page, batch: Batch): Promise<Locator> {
  await page.goto(`/chat/${batch.chatId}`);
  const confirm = card(page)
    .first()
    .getByRole("button", { exact: true, name: copy.confirm });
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

/** The decisions the Role has, by review disposition, from the database. */
async function decidedCount(chat: ChatFixture, roleId: string) {
  const found = await chat.queryOwner<{ count: number }>(
    `select count(*)::int as count from app.review_actions as action
     join app.sourcing_run_results as result on result.id = action.sourcing_run_result_id
     where result.role_id = $1::uuid and action.action in ('approve', 'reject')`,
    [roleId],
  );
  return found[0]?.count ?? 0;
}

async function dispositionOf(
  chat: ChatFixture,
  roleId: string,
  name: string,
): Promise<string | null> {
  const found = await chat.queryOwner<{ disposition: string }>(
    `select result.review_disposition::text as disposition
     from app.sourcing_run_results as result
     join app.people as person on person.id = result.person_id
     where result.role_id = $1::uuid and person.full_name = $2::text`,
    [roleId, name],
  );
  return found[0]?.disposition ?? null;
}

/** Moves a candidate on after the proposal, so the door refuses the decision. */
async function changeCandidate(
  chat: ChatFixture,
  roleId: string,
  name: string,
): Promise<void> {
  await chat.queryOwner(
    `update app.candidacies set lock_version = lock_version + 1
     where id = (
       select result.candidacy_id
       from app.sourcing_run_results as result
       join app.people as person on person.id = result.person_id
       where result.role_id = $1::uuid and person.full_name = $2::text)`,
    [roleId, name],
  );
}

const personButton = (region: Locator, name: string, action: string) =>
  region.getByRole("button", {
    name: new RegExp(`^${action} ${name},`, "u"),
  });

test.describe("a batch of candidate decisions the agent proposes", () => {
  for (const viewport of viewports) {
    test(`decides nobody before Confirm, lets the Member remove one, then decides the rest once, from the keyboard at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const batch = await seedBatch(chat, syntheticSession);
      const confirm = await openCard(page, batch);
      const region = card(page).first();

      await expect(region.getByText(decisions.title.reject)).toBeVisible();
      const facts = region.getByRole("list", { name: decisions.factsLabel });
      await expect(facts).toContainText("Reason: Wrong industry");
      await expect(facts).toContainText("4 candidates listed");
      await expect(facts).not.toContainText("Left out");
      const list = region.getByRole("list", { name: copy.items.label });
      for (const name of [
        people.firstAtBank,
        people.secondAtBank,
        people.thirdAtBank,
        people.fourthAtBank,
      ]) {
        await expect(list).toContainText(name);
        await expect(list).toContainText(bank);
      }
      await expect(list).not.toContainText("Aisha Startup");
      await expect(list).not.toContainText("Match Person");
      await expect(list).toContainText(/Near miss, short on/u);
      expect(await decidedCount(chat, batch.roleId)).toBe(0);
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-decision-batch-pending-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro589-decision-batch-pending-${viewport.name}.png`,
        ),
      });

      // Remove one person with the keyboard; the rest are still listed.
      const remove = personButton(region, people.secondAtBank, "Remove");
      await remove.focus();
      await page.keyboard.press("Enter");
      await expect(region.getByText(copy.items.removed)).toBeVisible();
      await expect(
        region.getByText(
          copy.items.included
            .replace("{included, number}", "3")
            .replace("{total, number}", "4"),
        ),
      ).toBeVisible();
      expect(await decidedCount(chat, batch.roleId)).toBe(0);

      await confirm.focus();
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(
        region.getByRole("status").filter({
          hasText: "Done. 3 candidates were rejected.",
        }),
      ).toBeVisible();
      await expect(region.getByText("Rejected", { exact: true })).toHaveCount(
        3,
      );
      await expect(
        region.getByText(copy.items.removed, { exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { exact: true, name: copy.confirm }),
      ).toHaveCount(0);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-decision-batch-done-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `pro589-decision-batch-done-${viewport.name}.png`,
        ),
      });

      expect(await decidedCount(chat, batch.roleId)).toBe(3);
      expect(await dispositionOf(chat, batch.roleId, people.secondAtBank)).toBe(
        "pending",
      );
      expect(await dispositionOf(chat, batch.roleId, people.firstAtBank)).toBe(
        "rejected",
      );
      const contexts = await readCandidateDecisionContexts(batch.roleId);
      expect(contexts).toHaveLength(3);
      for (const context of contexts) {
        expect(context).toMatchObject({
          conversationId: batch.chatId,
          proposedActionId: batch.proposalId,
          schemaVersion: 5,
          source: "agent_proposal",
          view: "agent_batch",
        });
      }
      const audit = await chat.queryOwner<{
        actor: string;
        member: string | null;
        proposal: string | null;
      }>(
        `select actor_kind::text as actor, member_id as member,
           agent_proposed_action_id as proposal
         from app.audit_events
         where action = 'candidate_review.rejected'
           and agent_proposed_action_id = $1::uuid`,
        [batch.proposalId],
      );
      expect(audit).toHaveLength(3);
      for (const row of audit) {
        expect(row).toEqual({
          actor: "member",
          member: batch.memberId,
          proposal: batch.proposalId,
        });
      }
      const settled = await readProposal(chat, batch.proposalId);
      expect(settled.status).toBe("executed");
      expect(settled.outcomeCode).toBe("candidate_decisions_executed");
      expect(settled.result).toMatchObject({
        counts: { decided: 3 },
        decision: "reject",
      });
      expect(JSON.stringify(settled.result)).not.toContain("runId");
    });
  }

  test("shows what changed after the proposal, decides only the rest and gives every person an outcome", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(viewports[1]);
    const batch = await seedBatch(chat, syntheticSession);
    const confirm = await openCard(page, batch);
    const region = card(page).first();
    await changeCandidate(chat, batch.roleId, people.thirdAtBank);

    await confirm.click();

    await expect(
      region.getByRole("status").filter({
        hasText:
          "Partly done. 3 decided and 1 not. Each person below says which.",
      }),
    ).toBeVisible();
    await expect(region.getByText("Rejected", { exact: true })).toHaveCount(3);
    await expect(
      region.getByText(copy.items.outcome.changed, { exact: true }),
    ).toBeVisible();
    expect(await decidedCount(chat, batch.roleId)).toBe(3);
    expect(await dispositionOf(chat, batch.roleId, people.thirdAtBank)).toBe(
      "pending",
    );
    const settled = await readProposal(chat, batch.proposalId);
    expect(settled.status).toBe("partially_executed");
    expect(settled.result).toMatchObject({
      counts: { changed: 1, decided: 3 },
    });
    await expectNoAccessibilityViolations({
      attachmentName: "chat-decision-batch-partial-axe",
      page,
      testInfo,
    });
    await page.screenshot({
      path: testInfo.outputPath("pro589-decision-batch-partial-desktop.png"),
    });
  });

  test("ends stale and offers Propose again when everyone changed", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize(viewports[0]);
    const batch = await seedBatch(chat, syntheticSession);
    const confirm = await openCard(page, batch);
    const region = card(page).first();
    for (const name of Object.values(people)) {
      await changeCandidate(chat, batch.roleId, name);
    }

    await confirm.click();

    await expect(
      region.getByRole("status").filter({
        hasText:
          "Everyone on this list changed after I proposed it, so no one was decided.",
      }),
    ).toBeVisible();
    await expect(
      region.getByRole("button", { exact: true, name: copy.proposeAgain }),
    ).toBeVisible();
    expect(await decidedCount(chat, batch.roleId)).toBe(0);
    expect((await readProposal(chat, batch.proposalId)).status).toBe("stale");
  });

  test("leaves out a person who is suppressed, says so, and never lists them", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize(viewports[1]);
    const batch = await seedBatch(chat, syntheticSession, {
      suppress: people.fourthAtBank,
    });
    const confirm = await openCard(page, batch);
    const region = card(page).first();

    await expect(
      region.getByRole("list", { name: decisions.factsLabel }),
    ).toContainText("Left out: 1 suppressed");
    await expect(
      region.getByRole("list", { name: copy.items.label }),
    ).not.toContainText(people.fourthAtBank);
    await expect(
      region.getByRole("list", { name: decisions.factsLabel }),
    ).toContainText("3 candidates listed");
    await page.screenshot({
      path: testInfo.outputPath("pro589-decision-batch-left-out-desktop.png"),
    });

    await confirm.click();

    await expect(
      region.getByRole("status").filter({
        hasText: "Done. 3 candidates were rejected.",
      }),
    ).toBeVisible();
    expect(await decidedCount(chat, batch.roleId)).toBe(3);
    expect(await dispositionOf(chat, batch.roleId, people.fourthAtBank)).toBe(
      "pending",
    );
  });
});
