import { randomUUID } from "node:crypto";

import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  createOtherTriageMember,
  createTriageFixture,
  readTriageThread,
  recordFollowUpReply,
  recordTriageOutboundWithoutContent,
  removeOtherTriageMember,
  tagThreadAsOtherMember,
  type TriageFixture,
  type TriageFixtureThread,
} from "./triage-fixture";

/**
 * The Triage tab against the real database, with `TRIAGE_INBOX_ENABLED` and
 * `TRIAGE_CLASSIFIER_ENABLED` open on this suite's server only. The gate-off
 * boundary stays proven by `app.spec.ts` in the production suite, and the
 * Outreach and Settings copy it leaves unchanged by that suite's Outreach
 * specs, so neither is repeated here.
 *
 * Every locator is a role and an accessible name taken from `en.json`, scoped
 * through a landmark or a named region so React's streaming container can never
 * satisfy it (see `waitForLandmark`).
 */

const shell = englishMessages.Product.Shell;
const triage = englishMessages.Product.Triage;

/** Fills an ICU message's simple arguments, including `{count, number}`. */
function message(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)(?:, number)?\}/gu, (whole, key: string) => {
    const value = values[key];
    return value === undefined ? whole : String(value);
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function primaryNavigation(page: Page): Locator {
  return page.getByRole("navigation", { name: shell.navigationLabel });
}

function listRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: triage.list.region,
  });
}

function threadRegion(page: Page, name: string): Locator {
  return workspaceMain(page).getByRole("region", { exact: true, name });
}

function decisionsRegion(scope: Locator): Locator {
  return scope.getByRole("group", {
    exact: true,
    name: triage.actions.region,
  });
}

function tabList(page: Page): Locator {
  return workspaceMain(page).getByRole("tablist", {
    name: triage.tabs.ariaLabel,
  });
}

/** A zero count draws the tab's name alone, as TS55's unknown count does. */
function tab(
  page: Page,
  key: "interested" | "not_interested" | "other" | "unmatched",
  count: number,
): Locator {
  return tabList(page).getByRole("tab", {
    exact: true,
    name:
      count === 0
        ? triage.tabs[key].label
        : message(triage.tabs[key].withCount, { count }),
  });
}

function badgeLink(page: Page, count: number): Locator {
  return primaryNavigation(page).getByRole("link", {
    exact: true,
    name: message(shell.triageUnread, { count }),
  });
}

function rowLink(scope: Locator, name: string): Locator {
  return scope.getByRole("link", {
    name: new RegExp(escapeRegExp(name), "u"),
  });
}

async function openTriage(page: Page, path = "/triage"): Promise<Locator> {
  await page.goto(path);
  await expect(page).toHaveTitle(englishMessages.App.name);
  const main = await waitForLandmark(workspaceMain(page));
  await expect(
    main.getByRole("heading", { level: 1, name: triage.title }),
  ).toBeVisible();
  return main;
}

async function openThread(
  page: Page,
  conversationId: string,
  name: string,
  extra = "",
): Promise<Locator> {
  await openTriage(page, `/triage?thread=${conversationId}${extra}`);
  const thread = await waitForLandmark(threadRegion(page, name));
  await expect(thread.getByRole("heading", { level: 2, name })).toBeVisible();
  return thread;
}

async function chooseOption(
  page: Page,
  combobox: Locator,
  option: string,
): Promise<void> {
  await combobox.click();
  await page.getByRole("option", { exact: true, name: option }).click();
}

const allDecisions = [
  triage.actions.submit,
  triage.actions.decline,
  triage.actions.reply,
  triage.actions.not_interested,
] as const;

async function expectNoForbiddenCopy(page: Page): Promise<void> {
  const main = workspaceMain(page);
  await expect(main.getByText(/\bmember\b/u)).toHaveCount(0);
  await expect(main.getByText(/Paused/u)).toHaveCount(0);
}

async function expectContained(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('[data-slot="sidebar-inset"]')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
}

async function expectLandmarks(page: Page): Promise<void> {
  await expect(page.getByRole("main")).toHaveCount(1);
  const main = workspaceMain(page);
  await expect(main.getByRole("main")).toHaveCount(0);
  await expect(main.getByRole("complementary")).toHaveCount(0);
  await expect(main.getByRole("contentinfo")).toHaveCount(0);
}

async function auditState(
  page: Page,
  testInfo: TestInfo,
  attachmentName: string,
): Promise<void> {
  await expectLandmarks(page);
  await expectContained(page);
  await expectNoForbiddenCopy(page);
  await expectNoAccessibilityViolations({ attachmentName, page, testInfo });
}

test.describe("Triage tab", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
  });

  for (const width of [1440, 390]) {
    test(`renders flattened replies and pending sent content at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const { interested } = fixture.threads;
      const response = "No thanks Sent from my phone";
      const quotation =
        "> On Oct 25, 2026, at 11:17 AM, Alex <alex@example.test> wrote: > Following up. > Earlier message.";
      await recordTriageOutboundWithoutContent(interested.conversationId);
      await recordFollowUpReply(
        interested.conversationId,
        `${response} ${quotation}`,
      );
      const thread = await openThread(
        page,
        interested.conversationId,
        interested.candidateName,
      );
      const history = thread.getByRole("group", {
        name: triage.messages.region,
      });
      await expect(history.getByText(response, { exact: true })).toBeVisible();
      await expect(history.getByText(quotation, { exact: true })).toBeHidden();
      await expect(
        history.getByText(triage.messages.bodyUnavailable, { exact: true }),
      ).toBeVisible();
      await history
        .getByRole("button", { name: triage.messages.showQuoted, exact: true })
        .click();
      await expect(history.getByText(quotation, { exact: true })).toBeVisible();
      await history
        .getByRole("button", { name: triage.messages.hideQuoted, exact: true })
        .click();
      await page.reload();
      await waitForLandmark(threadRegion(page, interested.candidateName));
      await expect(history.getByText(response, { exact: true })).toBeVisible();
      await expect(history.getByText(quotation, { exact: true })).toBeHidden();
      await expect(
        history.getByText(triage.messages.bodyUnavailable, { exact: true }),
      ).toBeVisible();
      await auditState(page, testInfo, `triage-message-content-${width}`);
      await testInfo.attach(`triage-message-content-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }

  test("opens on My roles, selects the first unread thread without reading it, and an explicit open marks it read", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const main = await openTriage(page);
    const { interested } = fixture.threads;

    await expect(badgeLink(page, fixture.badgeCount)).toBeVisible();
    await expect(
      main.getByRole("combobox", { name: triage.controls.scope.label }),
    ).toContainText(triage.controls.scope.my_roles);
    await expect(tab(page, "interested", 1)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(tab(page, "not_interested", 0)).toBeVisible();
    await expect(tab(page, "other", 2)).toBeVisible();
    await expect(tab(page, "unmatched", 1)).toBeVisible();

    const list = await waitForLandmark(listRegion(page));
    await expect(
      list.getByRole("heading", {
        exact: true,
        level: 2,
        name: message(triage.list.group, {
          company: fixture.companyName,
          role: fixture.roleTitle,
        }),
      }),
    ).toBeVisible();

    // TS1: beside the list, the first group's first unread thread is selected
    // in the address. Selecting is not opening: it stays unread, keeps its
    // place in the badge and leaves focus where it was.
    await expect(page).toHaveURL(
      new RegExp(`[?&]thread=${interested.conversationId}`, "u"),
    );
    const heading = threadRegion(page, interested.candidateName).getByRole(
      "heading",
      { level: 2, name: interested.candidateName },
    );
    await expect(heading).toBeVisible();
    await expect(heading).not.toBeFocused();
    const row = rowLink(list, interested.candidateName);
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(row).toContainText(triage.list.row.unread);
    expect(
      (await readTriageThread(interested.conversationId)).triageState,
    ).toBe("unread");
    await expect(badgeLink(page, fixture.badgeCount)).toBeVisible();

    // Pressing the row is the explicit open.
    await row.click();
    await expect(heading).toBeFocused();
    await expect
      .poll(
        async () =>
          (await readTriageThread(interested.conversationId)).triageState,
      )
      .toBe("open");
    await expect(badgeLink(page, fixture.badgeCount - 1)).toBeVisible();
    await expect(row).not.toContainText(triage.list.row.unread);
  });

  for (const viewport of [
    { height: 900, width: 1440 },
    { height: 844, width: 390 },
  ]) {
    test(`moves focus to the heading of each row pressed at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const { awaitingContent, needsLabel } = fixture.threads;
      await openTriage(page, "/triage?tab=other");

      let previous: TriageFixtureThread | null = null;
      for (const pressed of [needsLabel, awaitingContent, needsLabel]) {
        const list = await waitForLandmark(listRegion(page));
        if (previous !== null) {
          // Pressing a row opens it, and the open redraws the route. Wait for
          // that redraw so the next press's navigation is not measured while a
          // second render of the whole page is still running on the server.
          await expect(rowLink(list, previous.candidateName)).not.toContainText(
            triage.list.row.unread,
          );
        }
        await rowLink(list, pressed.candidateName).click();
        await expect(page).toHaveURL(
          new RegExp(`[?&]thread=${pressed.conversationId}`, "u"),
        );
        const thread = await waitForLandmark(
          threadRegion(page, pressed.candidateName),
        );
        await expect(
          thread.getByRole("heading", {
            level: 2,
            name: pressed.candidateName,
          }),
        ).toBeFocused();
        if (viewport.width <= 768) {
          // Stacked, the thread stands alone; go back to the list for the next.
          await thread
            .getByRole("link", { exact: true, name: triage.thread.back })
            .click();
        }
        previous = pressed;
      }
    });
  }

  test("filters by scope, Company, search and closed threads (C1–C6)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const main = await openTriage(page);
    const list = await waitForLandmark(listRegion(page));

    // C1, C2: the scope choice is written to the address only when changed.
    const scope = main.getByRole("combobox", {
      name: triage.controls.scope.label,
    });
    await scope.click();
    await expect(
      page.getByRole("option", {
        exact: true,
        name: triage.controls.scope.my_roles,
      }),
    ).toBeVisible();
    await page
      .getByRole("option", {
        exact: true,
        name: triage.controls.scope.all_roles,
      })
      .click();
    await expect(page).toHaveURL(/[?&]scope=all_roles/u);
    await expect(scope).toContainText(triage.controls.scope.all_roles);

    // C3, C4: filtered to this fixture's Company, shown as a chip (TS2).
    const filter = main.getByRole("combobox", {
      exact: true,
      name: triage.controls.filter.label,
    });
    await filter.click();
    await filter.fill(fixture.companyName);
    await expect(
      page.getByRole("option", { exact: true, name: fixture.roleTitle }),
    ).toBeVisible();
    await page
      .getByRole("option", { exact: true, name: fixture.companyName })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`[?&]company=${fixture.companyId}`, "u"),
    );
    await expect(
      main.getByRole("button", {
        exact: true,
        name: message(triage.controls.filter.chipClear, {
          name: fixture.companyName,
        }),
      }),
    ).toBeVisible();
    await expect(tab(page, "interested", 1)).toBeVisible();
    await expect(tab(page, "other", 2)).toBeVisible();
    await expect(
      rowLink(list, fixture.threads.interested.candidateName),
    ).toBeVisible();

    // C5: a search with no match, then cleared.
    const search = main.getByRole("searchbox", {
      name: triage.controls.search.label,
    });
    await search.fill("zzz-no-such-thread");
    await search.press("Enter");
    await expect(page).toHaveURL(/[?&]q=zzz-no-such-thread/u);
    await expect(
      list.getByText(
        `No threads match “zzz-no-such-thread” in ${triage.tabs.interested.label}.`,
        { exact: true },
      ),
    ).toBeVisible();
    await list
      .getByRole("link", { exact: true, name: triage.list.empty.clearSearch })
      .click();
    await expect(page).not.toHaveURL(/[?&]q=/u);
    await expect(
      rowLink(list, fixture.threads.interested.candidateName),
    ).toBeVisible();

    await search.fill("Interesta");
    await search.press("Enter");
    await expect(
      rowLink(list, fixture.threads.interested.candidateName),
    ).toBeVisible();
    await search.fill("");
    await search.press("Enter");
    await expect(page).not.toHaveURL(/[?&]q=/u);

    // C6: Show closed lists the handled thread with its outcome and leaves the
    // counts, which count open work, unchanged.
    await tab(page, "other", 2).click();
    await expect(tab(page, "other", 2)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const closedRow = rowLink(list, fixture.threads.closed.candidateName);
    await expect(closedRow).toHaveCount(0);
    await main
      .getByRole("checkbox", { exact: true, name: triage.controls.showClosed })
      .check();
    await expect(page).toHaveURL(/[?&]closed=1/u);
    await expect(closedRow).toBeVisible();
    await expect(closedRow).toContainText(triage.pills.closed.declined);
    await expect(tab(page, "other", 2)).toBeVisible();
  });

  test("relabels with a note, tags an alternate address and classifies again (L1–L6)", async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1440, height: 900 });
    const { interested, needsLabel } = fixture.threads;
    // The tab is named so the list stays on Interested once the row leaves it.
    const thread = await openThread(
      page,
      interested.conversationId,
      interested.candidateName,
      "&tab=interested",
    );
    await expect(
      thread.getByText(
        message(triage.banners.aiLabel, {
          label: triage.labels.interested,
          rationale: "The candidate asks for times to talk.",
        }),
        { exact: true },
      ),
    ).toBeVisible();

    // L1, L2: the label select, then the inline confirmation and note.
    const label = thread.getByRole("combobox", {
      name: triage.thread.label.label,
    });
    await label.click();
    for (const option of Object.values(triage.labels)) {
      await expect(
        page.getByRole("option", { exact: true, name: option }),
      ).toBeVisible();
    }
    await page
      .getByRole("option", { exact: true, name: triage.labels.not_interested })
      .click();
    await expect(
      thread.getByText(
        message(triage.thread.label.moved, {
          label: triage.labels.not_interested,
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect
      .poll(() => readTriageThread(interested.conversationId))
      .toMatchObject({
        currentLabel: "not_interested",
        currentLabelSource: "member",
      });
    // The thread stays open while its row leaves the Interested list.
    await expect(tab(page, "interested", 0)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(tab(page, "not_interested", 1)).toBeVisible();
    await expect(
      rowLink(listRegion(page), interested.candidateName),
    ).toHaveCount(0);
    await expect(
      listRegion(page).getByText(triage.list.empty.interested.title, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(threadRegion(page, interested.candidateName)).toBeVisible();

    await thread
      .getByRole("textbox", { exact: true, name: triage.thread.note.label })
      .fill("Accepted an offer elsewhere after replying.");
    await thread
      .getByRole("button", { exact: true, name: triage.thread.note.save })
      .click();
    await expect(
      thread.getByText(triage.thread.note.saved, { exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (await readTriageThread(interested.conversationId)).noteCount,
      )
      .toBe(1);

    // L3, L4, L5: the overflow menu, Add a tag, the saved tag.
    await thread
      .getByRole("button", { exact: true, name: triage.thread.overflow.label })
      .click();
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", {
        exact: true,
        name: triage.thread.overflow.addTag,
      }),
    ).toBeVisible();
    await menu
      .getByRole("menuitem", {
        exact: true,
        name: triage.thread.overflow.addTag,
      })
      .click();
    const tagDialog = page.getByRole("dialog", {
      exact: true,
      name: triage.thread.tag.title,
    });
    await expect(tagDialog).toBeVisible();
    await expect(
      tagDialog.getByRole("group", {
        exact: true,
        name: triage.thread.tag.typeLabel,
      }),
    ).toBeVisible();
    await tagDialog
      .getByRole("radio", {
        exact: true,
        name: triage.tagNames.option.alternate_email,
      })
      .check();
    await tagDialog
      .getByRole("textbox", { exact: true, name: triage.thread.tag.address })
      .fill("jordan.personal@example.test");
    await tagDialog
      .getByRole("button", { exact: true, name: triage.thread.tag.save })
      .click();
    await expect(tagDialog).toHaveCount(0);
    await expect(
      thread.getByText(
        message(triage.banners.taggedAlternate, {
          address: "jordan.personal@example.test",
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect
      .poll(
        async () => (await readTriageThread(interested.conversationId)).edgeTag,
      )
      .toBe("alternate_email");

    // L6: Classify again on a thread waiting for a label. The prompt is active;
    // nothing runs the job.
    const waiting = await openThread(
      page,
      needsLabel.conversationId,
      needsLabel.candidateName,
    );
    await expect(
      waiting.getByText(triage.pills.needs_label, { exact: true }),
    ).toBeVisible();
    await expect(
      waiting.getByText(triage.banners.notEnabled, { exact: true }),
    ).toBeVisible();
    await waiting
      .getByRole("button", {
        exact: true,
        name: triage.thread.overflow.label,
      })
      .click();
    await page
      .getByRole("menu")
      .getByRole("menuitem", {
        exact: true,
        name: triage.thread.overflow.classifyAgain,
      })
      .click();
    await expect(
      waiting.getByText(triage.banners.classifying, { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => readTriageThread(needsLabel.conversationId))
      .toMatchObject({
        classificationState: "requested",
        liveClassificationJobs: 1,
      });
  });

  test("names the Member who changed the thread first and reloads to continue", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const other = await createOtherTriageMember("Avery Stone");
    try {
      const { interested } = fixture.threads;
      // The other Member's change lands after this page loaded and well inside
      // one twenty-second refresh, so the page still holds the old version.
      const thread = await openThread(
        page,
        interested.conversationId,
        interested.candidateName,
      );
      // The deep link opens the unread thread, which bumps its version. Wait
      // for that to be persisted and redrawn, or the other Member's change
      // could land first and this page would conflict with its own open.
      await expect
        .poll(
          async () =>
            (await readTriageThread(interested.conversationId)).triageState,
        )
        .toBe("open");
      await expect(badgeLink(page, fixture.badgeCount - 1)).toBeVisible();
      await tagThreadAsOtherMember(other, interested.conversationId);

      await chooseOption(
        page,
        thread.getByRole("combobox", { name: triage.thread.label.label }),
        triage.labels.other,
      );
      await expect(
        thread.getByText(
          message(triage.thread.label.disabled.conflict, {
            name: other.displayName,
          }),
          { exact: true },
        ),
      ).toBeVisible();
      const decisions = decisionsRegion(thread);
      await expect(
        decisions.getByText(
          message(triage.actions.reason.conflict, { name: other.displayName }),
          { exact: true },
        ),
      ).toBeVisible();
      for (const name of allDecisions) {
        await expect(
          decisions.getByRole("button", { exact: true, name }),
        ).toBeDisabled();
      }
      expect(await readTriageThread(interested.conversationId)).toMatchObject({
        currentLabel: "interested",
        currentLabelSource: "ai",
        lastActorMemberId: other.memberId,
      });

      await decisions
        .getByRole("button", { exact: true, name: triage.actions.reload })
        .click();
      await expect(
        thread.getByText(
          message(triage.thread.label.disabled.conflict, {
            name: other.displayName,
          }),
          { exact: true },
        ),
      ).toHaveCount(0);
      await expect(
        thread.getByText(
          message(triage.banners.tagged, {
            tag: triage.tagNames.inline.referral,
          }),
          { exact: true },
        ),
      ).toBeVisible();
    } finally {
      await removeOtherTriageMember(other);
    }
  });

  test("deep-links a thread across a reload and answers an unknown one with TS54", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { awaitingContent } = fixture.threads;
    let thread = await openThread(
      page,
      awaitingContent.conversationId,
      awaitingContent.candidateName,
    );
    await expect(tab(page, "other", 2)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      thread.getByText(triage.banners.awaitingContent, { exact: true }),
    ).toBeVisible();
    await expect(
      thread.getByText(triage.messages.bodyUnavailable, { exact: true }),
    ).toBeVisible();
    await expect(
      thread.getByRole("combobox", { name: triage.thread.label.label }),
    ).toBeDisabled();
    await expect(
      thread.getByText(triage.thread.label.disabled.awaiting_content, {
        exact: true,
      }),
    ).toBeVisible();

    await page.reload();
    thread = await waitForLandmark(
      threadRegion(page, awaitingContent.candidateName),
    );
    await expect(
      thread.getByRole("heading", {
        level: 2,
        name: awaitingContent.candidateName,
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`[?&]thread=${awaitingContent.conversationId}`, "u"),
    );

    const unknownThreadId = randomUUID();
    const main = await openTriage(page, `/triage?thread=${unknownThreadId}`);
    await expect(
      main.getByText(triage.states.threadNotFound, { exact: true }),
    ).toBeVisible();
    await expect(listRegion(page)).toBeVisible();
    await main
      .getByRole("link", { exact: true, name: triage.states.backToTriage })
      .click();
    // Back to Triage is plain `/triage`; beside the list, TS1 may then select
    // the first unread thread, so only the unknown one must be gone.
    await expect(page).not.toHaveURL(new RegExp(unknownThreadId, "u"));
    await expect(page).toHaveURL(/\/triage(?:\?|$)/u);
  });

  test("shows the live unmatched workspace, a closed thread and the four decisions", async ({
    page,
    member,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { closed, interested, unmatched } = fixture.threads;

    const main = await openTriage(
      page,
      `/triage?thread=${unmatched.conversationId}`,
    );
    await expect(tab(page, "unmatched", 1)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      main.getByText(triage.unmatched.banner, { exact: true }),
    ).toBeVisible();
    await expect(
      rowLink(listRegion(page), unmatched.senderAddress),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", {
        level: 2,
        name: new RegExp(escapeRegExp(unmatched.senderAddress), "u"),
      }),
    ).toBeVisible();
    // Migration 2's read offers linking: TS59's disabled card is gone, and
    // `triage-unmatched.spec.ts` drives the link and the dismissal.
    await expect(
      main.getByText(triage.unmatched.linkingNotAvailable, { exact: true }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("searchbox", {
        exact: true,
        name: triage.unmatched.link.searchLabel,
      }),
    ).toBeEnabled();
    await expect(
      main.getByRole("button", {
        exact: true,
        name: triage.unmatched.notACandidate,
      }),
    ).toBeEnabled();

    const closedThread = await openThread(
      page,
      closed.conversationId,
      closed.candidateName,
      "&closed=1",
    );
    const [closedPrefix = ""] = triage.actions.closed.declined.split("{date}");
    const closedDecisions = decisionsRegion(closedThread);
    await expect(
      closedDecisions.getByText(
        new RegExp(
          `^${escapeRegExp(message(closedPrefix, { name: member.displayName }))}\\S.*$`,
          "u",
        ),
      ),
    ).toBeVisible();
    await expect(closedDecisions.getByRole("button")).toHaveCount(0);

    const open = await openThread(
      page,
      interested.conversationId,
      interested.candidateName,
    );
    const decisions = decisionsRegion(open);
    for (const name of [
      triage.actions.submit,
      triage.actions.decline,
      triage.actions.not_interested,
    ]) {
      await expect(
        decisions.getByRole("button", { exact: true, name }),
      ).toBeEnabled();
    }
    // Whether Reply is on depends on the thread's mailbox and connection;
    // `triage-reply.spec.ts` draws each of its states.
    await expect(
      decisions.getByRole("button", {
        exact: true,
        name: triage.actions.reply,
      }),
    ).toBeVisible();
    await expect(
      decisions.getByText(triage.actions.caption, { exact: true }),
    ).toBeVisible();
  });

  test("passes axe with contained landmarks at every width and at 200 % text", async ({
    page,
  }, testInfo) => {
    test.slow();
    const { interested } = fixture.threads;
    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 1000, width: 768 },
      { height: 844, width: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await openTriage(page);
      await waitForLandmark(listRegion(page));
      if (viewport.width > 768) {
        // Automatic selection navigates after hydration; audit its completed
        // page, including streamed metadata, rather than the replaced route.
        await expect(page).toHaveURL(
          new RegExp(`[?&]thread=${interested.conversationId}`, "u"),
        );
        await waitForLandmark(threadRegion(page, interested.candidateName));
        await expect(page).toHaveTitle(englishMessages.App.name);
      }
      await auditState(page, testInfo, `triage-list-${viewport.width}-axe`);

      await openThread(
        page,
        interested.conversationId,
        interested.candidateName,
      );
      if (viewport.width <= 768) {
        await expect(
          workspaceMain(page).getByRole("link", {
            exact: true,
            name: triage.thread.back,
          }),
        ).toBeVisible();
      } else {
        await expect(listRegion(page)).toBeVisible();
      }
      await auditState(page, testInfo, `triage-thread-${viewport.width}-axe`);
    }

    await page.setViewportSize({ height: 900, width: 1440 });
    await openThread(page, interested.conversationId, interested.candidateName);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await auditState(page, testInfo, "triage-thread-1440-text-200-axe");
  });
});
