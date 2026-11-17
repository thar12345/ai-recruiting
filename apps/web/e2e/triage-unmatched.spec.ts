import { randomUUID } from "node:crypto";

import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  createHistoricalReplyReviewFixture,
  readHistoricalReplyReviewState,
} from "./historical-reply-review-fixture";
import {
  blockLinkableMembership,
  createOtherTriageMember,
  createTriageFixture,
  linkUnmatchedReplyAsOtherMember,
  readTriageThread,
  readUnmatchedDismissal,
  readUnmatchedLink,
  removeOtherTriageMember,
  seedLinkableMembership,
  type TriageFixture,
} from "./triage-fixture";

/**
 * The Unmatched workspace against the real database, on the Triage suite's
 * gate-open server (`playwright.triage.config.ts`): search the receiving
 * mailbox's Role, link the reply to a published candidate, or dismiss it.
 * Nothing contacts a provider: the link queues Sending's stop and the reply's
 * classification, and no worker runs to act on either.
 *
 * Locators are roles and accessible names from `en.json`, scoped through the
 * workspace landmark, the thread's named region or the dialog.
 */

test.use({ video: { mode: "on", size: { width: 1440, height: 900 } } });

const triage = englishMessages.Product.Triage;
const unmatchedCopy = triage.unmatched;

/** Fills an ICU message's simple arguments. */
function message(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{(\w+)\}/gu, (whole, key: string) => {
    const value = values[key];
    return value === undefined ? whole : value;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function listRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: triage.list.region,
  });
}

function decisionsRegion(scope: Locator): Locator {
  return scope.getByRole("group", { exact: true, name: triage.actions.region });
}

function results(scope: Locator): Locator {
  return scope.getByRole("list", {
    exact: true,
    name: unmatchedCopy.link.resultsLabel,
  });
}

function resultRow(scope: Locator, name: string): Locator {
  return results(scope)
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${escapeRegExp(name)}`, "u") });
}

function linkDialog(page: Page, name: string): Locator {
  return page.getByRole("dialog", {
    exact: true,
    name: message(unmatchedCopy.link.confirmTitle, { name }),
  });
}

/**
 * Opens the unmatched thread and waits for the page's own open to move its
 * version, so a command never conflicts with it.
 */
async function openUnmatched(
  page: Page,
  fixture: TriageFixture,
): Promise<Locator> {
  const { unmatched } = fixture.threads;
  const heading = new RegExp(escapeRegExp(unmatched.senderAddress), "u");
  await page.goto(`/triage?thread=${unmatched.conversationId}`);
  await waitForLandmark(workspaceMain(page));
  await expect
    .poll(
      async () =>
        (await readTriageThread(unmatched.conversationId)).triageState,
    )
    .toBe("open");
  await page.reload();
  const region = await waitForLandmark(
    workspaceMain(page).getByRole("region", { name: heading }),
  );
  await expect(
    region.getByRole("heading", { level: 2, name: heading }),
  ).toBeVisible();
  return region;
}

async function audit(
  page: Page,
  testInfo: TestInfo,
  attachmentName: string,
): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('[data-slot="sidebar-inset"]')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await expectNoAccessibilityViolations({ attachmentName, page, testInfo });
}

test.describe("Triage unmatched replies", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
  });

  test("flows U1–U4: finds the same address first, confirms and follows the reply to its candidate", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { unmatched } = fixture.threads;
    const jay = await seedLinkableMembership(
      fixture.roleId,
      syntheticSession.ids.memberId,
      {
        address: unmatched.senderAddress,
        name: "Jay Patelson",
        status: "enrolled",
      },
    );
    await seedLinkableMembership(
      fixture.roleId,
      syntheticSession.ids.memberId,
      {
        address: `jay-${randomUUID().slice(0, 8)}@example.test`,
        name: "Jay Aardvark",
        status: "email_eligible",
      },
    );
    const region = await openUnmatched(page, fixture);

    // U1, TS45: the live card, same address first despite the name order.
    await expect(
      region.getByText(unmatchedCopy.linkingNotAvailable, { exact: true }),
    ).toHaveCount(0);
    await expect(
      region.getByText(
        message(unmatchedCopy.link.description, {
          company: fixture.companyName,
          role: fixture.roleTitle,
        }),
        { exact: true },
      ),
    ).toBeVisible();
    const firstRow = results(region).getByRole("listitem").first();
    await expect(firstRow).toContainText(jay.name);
    await expect(
      firstRow.getByText(unmatchedCopy.link.sameAddress, { exact: true }),
    ).toBeVisible();
    await expect(
      resultRow(region, "Jay Aardvark").getByText(
        unmatchedCopy.link.sameAddress,
      ),
    ).toHaveCount(0);

    const search = region.getByRole("searchbox", {
      exact: true,
      name: unmatchedCopy.link.searchLabel,
    });
    await search.fill("nobody-matches-this");
    await expect(
      region.getByText(
        message(unmatchedCopy.link.noResults, { query: "nobody-matches-this" }),
        { exact: true },
      ),
    ).toBeVisible();
    await search.fill("Patelson");
    await expect(results(region).getByRole("listitem")).toHaveCount(1);
    await audit(page, testInfo, "triage-unmatched-ts45");

    // U2, TS46.
    await resultRow(region, jay.name)
      .getByRole("button", {
        exact: true,
        name: message(unmatchedCopy.link.linkCandidate, { name: jay.name }),
      })
      .click();
    const dialog = linkDialog(page, jay.name);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        message(unmatchedCopy.link.confirmDescription, { first: "Jay" }),
        { exact: true },
      ),
    ).toBeVisible();
    await audit(page, testInfo, "triage-unmatched-ts46");

    // U3–U4: the reply moves to Jay's enrollment thread.
    await dialog
      .getByRole("button", { exact: true, name: unmatchedCopy.link.confirm })
      .click();
    await expect(dialog).toBeHidden();
    const pane = workspaceMain(page);
    await expect(
      pane.getByText(message(unmatchedCopy.link.linked, { name: jay.name }), {
        exact: true,
      }),
    ).toBeVisible();

    const record = await readUnmatchedLink(
      unmatched.messageId,
      jay,
      unmatched.conversationId,
    );
    expect(record).toMatchObject({
      candidacyState: "replied",
      linkedFromAddress: unmatched.senderAddress,
      matchStatus: "manually_matched",
      membershipStatus: "completed",
      sourceConversationExists: false,
      unattributedTaskStatus: "completed",
    });
    expect(record.conversationId).not.toBe(unmatched.conversationId);
    expect(record.stopTransitions).toBeGreaterThan(0);

    await pane
      .getByRole("link", { exact: true, name: unmatchedCopy.link.openThread })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`thread=${record.conversationId}`, "u"),
    );
    const followed = await waitForLandmark(
      workspaceMain(page).getByRole("region", { exact: true, name: jay.name }),
    );
    await expect(
      followed.getByRole("heading", { level: 2, name: jay.name }),
    ).toBeVisible();
    await expect(
      listRegion(page).getByRole("link", {
        name: new RegExp(escapeRegExp(unmatched.senderAddress), "u"),
      }),
    ).toHaveCount(0);
  });

  test("a second Member's link and a repeated link converge on one thread", async ({
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { unmatched } = fixture.threads;
    const casey = await seedLinkableMembership(
      fixture.roleId,
      syntheticSession.ids.memberId,
      {
        address: unmatched.senderAddress,
        name: "Casey Linkwell",
        status: "email_eligible",
      },
    );
    const other = await createOtherTriageMember("Avery Stone");
    try {
      const region = await openUnmatched(page, fixture);
      await resultRow(region, casey.name)
        .getByRole("button", {
          exact: true,
          name: message(unmatchedCopy.link.linkCandidate, { name: casey.name }),
        })
        .click();
      const dialog = linkDialog(page, casey.name);
      await expect(dialog).toBeVisible();

      // The other Member links first, and retries with the same request.
      const key = randomUUID();
      const { triageLockVersion } = await readTriageThread(
        unmatched.conversationId,
      );
      const first = await linkUnmatchedReplyAsOtherMember(
        other,
        unmatched.messageId,
        casey.candidacyId,
        triageLockVersion,
        key,
      );
      expect(first.outcome).toBe("linked");
      // No enrollment: the unmatched thread is converted where it stands.
      expect(first.conversationId).toBe(unmatched.conversationId);
      const replay = await linkUnmatchedReplyAsOtherMember(
        other,
        unmatched.messageId,
        casey.candidacyId,
        triageLockVersion,
        key,
      );
      expect(replay).toEqual(first);

      // This page's stale confirm still lands on the same thread.
      await dialog
        .getByRole("button", { exact: true, name: unmatchedCopy.link.confirm })
        .click();
      await expect(dialog).toBeHidden();
      const pane = workspaceMain(page);
      await expect(
        pane.getByText(
          message(unmatchedCopy.link.linked, { name: casey.name }),
          { exact: true },
        ),
      ).toBeVisible();
      await pane
        .getByRole("link", {
          exact: true,
          name: unmatchedCopy.link.openThread,
        })
        .click();
      const followed = await waitForLandmark(
        workspaceMain(page).getByRole("region", {
          exact: true,
          name: casey.name,
        }),
      );
      await expect(
        followed.getByRole("heading", { level: 2, name: casey.name }),
      ).toBeVisible();

      const record = await readUnmatchedLink(
        unmatched.messageId,
        casey,
        unmatched.conversationId,
      );
      expect(record).toMatchObject({
        candidacyState: "replied",
        conversationId: unmatched.conversationId,
        matchStatus: "manually_matched",
        sourceConversationExists: true,
      });
    } finally {
      await removeOtherTriageMember(other);
    }
  });

  test("refuses by name a candidate no longer published on the Role", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { unmatched } = fixture.threads;
    const morgan = await seedLinkableMembership(
      fixture.roleId,
      syntheticSession.ids.memberId,
      {
        address: `morgan-${randomUUID().slice(0, 8)}@example.test`,
        name: "Morgan Gonewell",
        status: "email_eligible",
      },
    );
    await page.setViewportSize({ height: 844, width: 390 });
    const region = await openUnmatched(page, fixture);
    await resultRow(region, morgan.name)
      .getByRole("button", {
        exact: true,
        name: message(unmatchedCopy.link.linkCandidate, { name: morgan.name }),
      })
      .click();
    const dialog = linkDialog(page, morgan.name);
    await expect(dialog).toBeVisible();
    await audit(page, testInfo, "triage-unmatched-ts46-390");

    await blockLinkableMembership(morgan.membershipId);
    await dialog
      .getByRole("button", { exact: true, name: unmatchedCopy.link.confirm })
      .click();
    await expect(dialog.getByRole("alert")).toHaveText(
      message(unmatchedCopy.link.notPublished, {
        name: morgan.name,
        role: fixture.roleTitle,
      }),
    );
    expect((await readTriageThread(unmatched.conversationId)).triageState).toBe(
      "open",
    );

    // Cancel reads the list again, and the candidate is gone from it.
    await dialog
      .getByRole("button", { exact: true, name: triage.decisions.cancel })
      .click();
    await expect(dialog).toBeHidden();
    await expect(resultRow(region, morgan.name)).toHaveCount(0);
  });

  test("flows U5–U6: dismisses as not a candidate and keeps it under Show closed", async ({
    member,
    page,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { unmatched } = fixture.threads;
    const region = await openUnmatched(page, fixture);

    // U5, TS47: a small dialog with no description.
    await decisionsRegion(region)
      .getByRole("button", { exact: true, name: unmatchedCopy.notACandidate })
      .click();
    const dialog = page.getByRole("dialog", {
      exact: true,
      name: unmatchedCopy.dismiss.title,
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveAttribute("aria-describedby", /.+/u);
    await dialog
      .getByRole("textbox", {
        exact: true,
        name: unmatchedCopy.dismiss.noteLabel,
      })
      .fill("A recruiter from another agency");
    await audit(page, testInfo, "triage-unmatched-ts47");

    // U6.
    await dialog
      .getByRole("button", {
        exact: true,
        name: unmatchedCopy.dismiss.confirm,
      })
      .click();
    await expect(dialog).toBeHidden();
    // It was the only Unmatched row, so focus moves on to the tab.
    await expect(
      workspaceMain(page)
        .getByRole("tablist", { name: triage.tabs.ariaLabel })
        .getByRole("tab", { selected: true }),
    ).toBeFocused();
    const [closedPrefix = ""] = triage.actions.closed.dismissed.split("{date}");
    await expect(
      decisionsRegion(region).getByText(
        new RegExp(
          `^${escapeRegExp(message(closedPrefix, { name: member.displayName }))}\\S`,
          "u",
        ),
      ),
    ).toBeVisible();
    expect(
      await readUnmatchedDismissal(
        unmatched.conversationId,
        unmatched.messageId,
      ),
    ).toEqual({
      closeOutcome: "dismissed",
      note: "A recruiter from another agency",
      triageState: "handled",
      unattributedTaskStatus: "dismissed",
    });

    // Closed replies leave the list, and Show closed brings it back Dismissed.
    await page.goto(`/triage?tab=unmatched&closed=1`);
    const row = await waitForLandmark(
      listRegion(page).getByRole("link", {
        name: new RegExp(escapeRegExp(unmatched.senderAddress), "u"),
      }),
    );
    await expect(row).toContainText(triage.pills.closed.dismissed);
  });
});

test.describe("historical reply ownership review", () => {
  for (const width of [1440, 320]) {
    test(`reviews an older reply on a handled thread without clearing another reply at ${width}px`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const fixture = await createHistoricalReplyReviewFixture(
        syntheticSession.ids.memberId,
      );
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/triage?tab=unmatched");
      await waitForLandmark(workspaceMain(page));
      const pendingRow = listRegion(page)
        .getByRole("link")
        .filter({ hasText: fixture.senderAddress });
      await expect(pendingRow).toContainText(
        triage.list.row.pendingHistoricalReview,
      );
      await testInfo.attach(`historical-review-pending-row-${width}.png`, {
        body: await pendingRow.screenshot(),
        contentType: "image/png",
      });
      await testInfo.attach(`historical-review-holds-before-${width}.json`, {
        body: JSON.stringify(
          await readHistoricalReplyReviewState(fixture),
          null,
          2,
        ),
        contentType: "application/json",
      });
      await pendingRow.click();
      const olderMessage = workspaceMain(page)
        .getByRole("listitem")
        .filter({ hasText: fixture.olderBody });
      const newerMessage = workspaceMain(page)
        .getByRole("listitem")
        .filter({ hasText: fixture.newerBody });
      await expect(
        olderMessage.getByText(fixture.olderBody, { exact: true }),
      ).toBeVisible();
      await expect(
        newerMessage.getByRole("button", {
          name: triage.historicalReview.open,
          exact: true,
        }),
      ).toBeVisible();
      await olderMessage
        .getByRole("button", {
          name: triage.historicalReview.open,
          exact: true,
        })
        .click();
      const choices = olderMessage.getByRole("list", {
        name: triage.historicalReview.candidates,
        exact: true,
      });
      await expect(choices.getByRole("listitem")).toHaveCount(2);
      await expect(choices).toContainText(fixture.roleTitle);
      await audit(page, testInfo, `historical-review-${width}`);
      await testInfo.attach(`historical-review-${width}.png`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await olderMessage
        .getByRole("button", { name: unmatchedCopy.notACandidate, exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: unmatchedCopy.dismiss.title,
        exact: true,
      });
      await dialog
        .getByRole("textbox", {
          name: unmatchedCopy.dismiss.noteLabel,
          exact: true,
        })
        .fill("Reviewed the earlier synthetic reply only.");
      await dialog
        .getByRole("button", {
          name: unmatchedCopy.dismiss.confirm,
          exact: true,
        })
        .click();
      await expect
        .poll(() => readHistoricalReplyReviewState(fixture))
        .toMatchObject({
          olderPending: 0,
          newerPending: 1,
          triageState: "handled",
        });
      await page.reload();
      await waitForLandmark(workspaceMain(page));
      await expect(
        olderMessage.getByRole("button", {
          name: triage.historicalReview.open,
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(
        newerMessage.getByRole("button", {
          name: triage.historicalReview.open,
          exact: true,
        }),
      ).toBeVisible();
      await testInfo.attach(
        `historical-review-exact-reply-dismissed-${width}.png`,
        {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        },
      );
      await testInfo.attach(`historical-review-holds-after-${width}.json`, {
        body: JSON.stringify(
          await readHistoricalReplyReviewState(fixture),
          null,
          2,
        ),
        contentType: "application/json",
      });
    });
  }

  test("links an older reply to the selected historical enrollment on a handled thread", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createHistoricalReplyReviewFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/triage?thread=${fixture.conversationId}&closed=1`);
    await waitForLandmark(workspaceMain(page));
    const olderMessage = workspaceMain(page)
      .getByRole("listitem")
      .filter({ hasText: fixture.olderBody });
    await olderMessage
      .getByRole("button", { name: triage.historicalReview.open, exact: true })
      .click();
    const choices = olderMessage.getByRole("list", {
      name: triage.historicalReview.candidates,
      exact: true,
    });
    await expect(choices.getByRole("listitem")).toHaveCount(2);
    await choices
      .getByRole("listitem")
      .first()
      .getByRole("button", {
        name: message(triage.historicalReview.link, {
          name: fixture.candidateName,
          role: fixture.roleTitle,
        }),
        exact: true,
      })
      .click();
    const dialog = linkDialog(page, fixture.candidateName);
    await expect(dialog).toContainText(fixture.roleTitle);
    await audit(page, testInfo, "historical-review-link-confirm");
    await testInfo.attach("historical-review-link-confirm.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { name: unmatchedCopy.link.confirm, exact: true })
      .click();
    await expect
      .poll(() => readHistoricalReplyReviewState(fixture))
      .toMatchObject({
        olderPending: 0,
        newerPending: 1,
        olderEnrollmentId: fixture.enrollmentIds[0],
      });
    await expect(
      page.getByRole("link", {
        name: unmatchedCopy.link.openThread,
        exact: true,
      }),
    ).toBeVisible();
    const newerMessage = workspaceMain(page)
      .getByRole("listitem")
      .filter({ hasText: fixture.newerBody });
    await expect(
      olderMessage.getByRole("button", {
        name: triage.historicalReview.open,
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(choices).toHaveCount(0);
    await expect(
      newerMessage.getByRole("button", {
        name: triage.historicalReview.open,
        exact: true,
      }),
    ).toBeVisible();
    await testInfo.attach("historical-review-linked-result.png", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await testInfo.attach("historical-review-linked-holds.json", {
      body: JSON.stringify(
        await readHistoricalReplyReviewState(fixture),
        null,
        2,
      ),
      contentType: "application/json",
    });
  });
});
