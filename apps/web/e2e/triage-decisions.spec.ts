import type { Locator, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  acceptReplies,
  archiveTriageRole,
  createOtherTriageMember,
  createTriageFixture,
  openStopUnconfirmedTasks,
  readActiveSuppressions,
  readClosingFeedback,
  readTriageThread,
  recordFollowUpReply,
  removeOtherTriageMember,
  seedApprovedRoleBrainAntiPatterns,
  seedSiblingRoleEnrollment,
  settleSuppressionStops,
  tagThreadAsOtherMember,
  type TriageFixture,
  type TriageFixtureThread,
} from "./triage-fixture";

/**
 * Decline and Not interested against the real database, on the Triage suite's
 * gate-open server (`playwright.triage.config.ts`). Nothing contacts a
 * provider: Not interested queues Sending's stop, and the fixture settles or
 * leaves it unconfirmed the way the reconcile worker's read-back would.
 *
 * Locators are roles and accessible names from `en.json`, scoped through the
 * workspace landmark or the thread's named region.
 */

const triage = englishMessages.Product.Triage;
const shell = englishMessages.Product.Shell;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const decisionsCopy = triage.decisions;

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

/** A template with a formatted `{date}` left to match any short date. */
function withAnyDate(
  template: string,
  values: Readonly<Record<string, string>>,
): RegExp {
  const [before = "", after = ""] = template.split("{date}");
  return new RegExp(
    `^${escapeRegExp(message(before, values))}\\S+ \\S+${escapeRegExp(
      message(after, values),
    )}$`,
    "u",
  );
}

function firstName(thread: TriageFixtureThread): string {
  return thread.candidateName.split(" ")[0] ?? thread.candidateName;
}

function threadRegion(page: Page, name: string): Locator {
  return workspaceMain(page).getByRole("region", { exact: true, name });
}

function decisionsRegion(scope: Locator): Locator {
  return scope.getByRole("group", { exact: true, name: triage.actions.region });
}

function listRegion(page: Page): Locator {
  return workspaceMain(page).getByRole("region", {
    exact: true,
    name: triage.list.region,
  });
}

async function openThread(
  page: Page,
  thread: TriageFixtureThread,
): Promise<Locator> {
  await page.goto(`/triage?thread=${thread.conversationId}`);
  await waitForLandmark(workspaceMain(page));
  const region = await waitForLandmark(
    threadRegion(page, thread.candidateName),
  );
  await expect(
    region.getByRole("heading", { level: 2, name: thread.candidateName }),
  ).toBeVisible();
  // The deep link opens the unread thread, which moves its version. Wait for
  // that write so a decision never conflicts with the page's own open.
  await expect
    .poll(
      async () => (await readTriageThread(thread.conversationId)).triageState,
    )
    .toBe("open");
  await page.reload();
  return waitForLandmark(threadRegion(page, thread.candidateName));
}

function declineDialog(page: Page, thread: TriageFixtureThread, role: string) {
  return page.getByRole("dialog", {
    exact: true,
    name: message(decisionsCopy.decline.title, {
      candidate: thread.candidateName,
      role,
    }),
  });
}

function notInterestedDialog(page: Page) {
  return page.getByRole("dialog", {
    exact: true,
    name: decisionsCopy.notInterested.title,
  });
}

async function pressDecision(region: Locator, name: string): Promise<void> {
  await decisionsRegion(region)
    .getByRole("button", { exact: true, name })
    .click();
}

async function auditDialog(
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

test.describe("Triage decisions", () => {
  let fixture: TriageFixture;

  test.beforeEach(async ({ syntheticSession }) => {
    fixture = await createTriageFixture(syntheticSession.ids.memberId);
    // The Not interested flows close the Person this publishes onto a second
    // Role: without live work left to stop, the suppression writes no hold and
    // the thread reads no pending provider stop. See the fixture's own note.
    await seedSiblingRoleEnrollment(
      fixture.companyId,
      fixture.threads.needsLabel.personId,
      syntheticSession.ids.memberId,
    );
  });

  test("refreshes the badge after handling an automatically selected reply", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    await openThread(page, interested);
    await page.goto("/roles");
    await waitForLandmark(workspaceMain(page));
    const navigation = page.getByRole("navigation", {
      name: sidebar.moreNavigationLabel,
    });
    const badge = (count: number) =>
      navigation.getByRole("link", {
        exact: true,
        name: message(shell.triageUnread, { count }),
      });
    await expect(badge(fixture.badgeCount - 1)).toBeVisible();

    const replyId = await recordFollowUpReply(
      interested.conversationId,
      "Thanks, I am happy in my current role.",
    );
    await acceptReplies([replyId]);
    await badge(fixture.badgeCount - 1).click();
    await waitForLandmark(workspaceMain(page));
    await expect(badge(fixture.badgeCount)).toBeVisible();
    await page
      .getByRole("tab", {
        exact: true,
        name: message(triage.tabs.other.withCount, { count: 3 }),
      })
      .click();
    const region = await waitForLandmark(
      threadRegion(page, interested.candidateName),
    );
    expect(
      (await readTriageThread(interested.conversationId)).triageState,
    ).toBe("unread");
    await testInfo.attach("triage-badge-before-handling-1440", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await pressDecision(region, triage.actions.not_interested);
    const dialog = notInterestedDialog(page);
    await dialog
      .getByRole("checkbox", {
        exact: true,
        name: decisionsCopy.chips.happy_where_they_are,
      })
      .check();
    await dialog
      .getByRole("button", {
        exact: true,
        name: decisionsCopy.notInterested.confirm,
      })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await readTriageThread(interested.conversationId)).triageState,
      )
      .toBe("handled");
    await expect(badge(fixture.badgeCount - 1)).toBeVisible();
    await testInfo.attach("triage-badge-after-handling-1440", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.setViewportSize({ height: 844, width: 390 });
    await page.getByRole("button", { name: shell.mobile.toggle }).click();
    await expect(badge(fixture.badgeCount - 1)).toBeVisible();
    await testInfo.attach("triage-badge-after-handling-390", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "triage-badge-mobile",
      page,
      testInfo,
    });
  });

  test("flows D1–D5: declines with standard and Role Brain reasons and suppresses nobody", async ({
    member,
    page,
    syntheticSession,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { interested } = fixture.threads;
    const [antiPattern] = await seedApprovedRoleBrainAntiPatterns(
      fixture.roleId,
      ["Agency background only"],
    );
    if (antiPattern === undefined) throw new Error("Anti-pattern missing");
    const region = await openThread(page, interested);

    // Not interested sits last, set apart from Decline (V1-TRI-6).
    const row = decisionsRegion(region);
    const declineBox = await row
      .getByRole("button", { exact: true, name: triage.actions.decline })
      .boundingBox();
    const replyBox = await row
      .getByRole("button", { exact: true, name: triage.actions.reply })
      .boundingBox();
    const notInterestedBox = await row
      .getByRole("button", { exact: true, name: triage.actions.not_interested })
      .boundingBox();
    if (!declineBox || !replyBox || !notInterestedBox) {
      throw new Error("Decision buttons are not laid out");
    }
    expect(notInterestedBox.x - (replyBox.x + replyBox.width)).toBeGreaterThan(
      replyBox.x - (declineBox.x + declineBox.width),
    );

    // D1: TS36.
    await pressDecision(region, triage.actions.decline);
    const dialog = declineDialog(page, interested, fixture.roleTitle);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        message(decisionsCopy.decline.description, {
          company: fixture.companyName,
          first: firstName(interested),
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      dialog
        .getByRole("group", {
          exact: true,
          name: decisionsCopy.decline.fromRoleBrain,
        })
        .getByRole("checkbox", { exact: true, name: antiPattern.text }),
    ).toBeVisible();
    const confirm = dialog.getByRole("button", {
      exact: true,
      name: decisionsCopy.decline.confirm,
    });
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveAccessibleDescription(
      decisionsCopy.reasonRequired,
    );

    // D2: TS37, two reasons and text.
    await dialog
      .getByRole("checkbox", {
        exact: true,
        name: decisionsCopy.chips.too_senior,
      })
      .click();
    await dialog
      .getByRole("checkbox", { exact: true, name: antiPattern.text })
      .click();
    const reasonText = "Strong AE profile; the Role needs an SDR.";
    await dialog
      .getByRole("textbox", {
        exact: true,
        name: decisionsCopy.decline.textLabel,
      })
      .fill(reasonText);
    await expect(confirm).toBeEnabled();

    // D3–D5: the dialog closes on the answer and the thread shows TS35.
    await confirm.click();
    await expect(dialog).toBeHidden();
    // It was the only Interested row, so focus moves on to the tab.
    await expect(
      workspaceMain(page)
        .getByRole("tablist", { name: triage.tabs.ariaLabel })
        .getByRole("tab", { selected: true }),
    ).toBeFocused();
    const closedRow = decisionsRegion(region);
    await expect(
      closedRow.getByText(
        withAnyDate(triage.actions.closedWithReason.declined, {
          name: member.displayName,
          reason: decisionsCopy.chipsInline.too_senior,
        }),
      ),
    ).toBeVisible();
    await closedRow
      .getByRole("button", { exact: true, name: triage.actions.viewReasons })
      .click();
    const reasons = page.getByRole("dialog", {
      exact: true,
      name: triage.actions.reasonsTitle,
    });
    await expect(
      reasons.getByText(decisionsCopy.chips.too_senior, { exact: true }),
    ).toBeVisible();
    await expect(
      reasons.getByText(antiPattern.text, { exact: true }),
    ).toBeVisible();
    await expect(reasons.getByText(reasonText, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(
      listRegion(page).getByRole("link", {
        name: new RegExp(escapeRegExp(interested.candidateName), "u"),
      }),
    ).toHaveCount(0);

    expect(await readTriageThread(interested.conversationId)).toMatchObject({
      lastActorMemberId: syntheticSession.ids.memberId,
      triageState: "handled",
    });
    expect(await readClosingFeedback(interested.conversationId)).toEqual([
      {
        actorKind: "member",
        actorMemberId: syntheticSession.ids.memberId,
        actorPersonId: null,
        chips: ["too_senior", antiPattern.itemId],
        kind: "triage_decline",
        reasonText,
      },
    ]);
    expect(
      await readActiveSuppressions(fixture.companyId, interested.personId),
    ).toEqual([]);
  });

  test("flow D4: a conflict keeps the reasons, names the Member and reloads to continue", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const other = await createOtherTriageMember("Avery Stone");
    try {
      const { interested } = fixture.threads;
      const region = await openThread(page, interested);
      await tagThreadAsOtherMember(other, interested.conversationId);

      await pressDecision(region, triage.actions.decline);
      const dialog = declineDialog(page, interested, fixture.roleTitle);
      await dialog
        .getByRole("checkbox", {
          exact: true,
          name: decisionsCopy.chips.too_junior,
        })
        .click();
      const words = dialog.getByRole("textbox", {
        exact: true,
        name: decisionsCopy.decline.textLabel,
      });
      await words.fill("Kept through the conflict");
      await dialog
        .getByRole("button", {
          exact: true,
          name: decisionsCopy.decline.confirm,
        })
        .click();

      await expect(
        dialog.getByText(
          message(decisionsCopy.conflict, { name: other.displayName }),
          { exact: true },
        ),
      ).toBeVisible();
      await expect(words).toHaveValue("Kept through the conflict");
      await expect(
        dialog.getByRole("checkbox", {
          exact: true,
          name: decisionsCopy.chips.too_junior,
        }),
      ).toBeChecked();
      expect(await readClosingFeedback(interested.conversationId)).toEqual([]);

      await dialog
        .getByRole("button", { exact: true, name: triage.actions.reload })
        .click();
      const confirm = dialog.getByRole("button", {
        exact: true,
        name: decisionsCopy.decline.confirm,
      });
      // Confirm stays off until the reloaded read carries a version newer than
      // the one the press was refused against, so this waits for the reload.
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(dialog).toBeHidden();
      // The modal takes the workspace out of the accessibility tree while it is
      // open, so the tag the reloaded read carries is read once it has gone.
      await expect(
        region.getByText(
          message(triage.banners.tagged, {
            tag: triage.tagNames.inline.referral,
          }),
          { exact: true },
        ),
      ).toBeVisible();
      expect(await readClosingFeedback(interested.conversationId)).toEqual([
        expect.objectContaining({
          chips: ["too_junior"],
          kind: "triage_decline",
          reasonText: "Kept through the conflict",
        }),
      ]);
    } finally {
      await removeOtherTriageMember(other);
    }
  });

  test("flows N1–N5: closes as not interested, suppresses the Person and waits for the provider", async ({
    member,
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { needsLabel } = fixture.threads;
    const region = await openThread(page, needsLabel);

    // N1: TS38.
    await pressDecision(region, triage.actions.not_interested);
    const dialog = notInterestedDialog(page);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        message(decisionsCopy.notInterested.description, {
          company: fixture.companyName,
          first: firstName(needsLabel),
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        message(decisionsCopy.notInterested.stopLine, {
          company: fixture.companyName,
          first: firstName(needsLabel),
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText(decisionsCopy.decline.fromRoleBrain),
    ).toHaveCount(0);
    const confirm = dialog.getByRole("button", {
      exact: true,
      name: decisionsCopy.notInterested.confirm,
    });
    await expect(confirm).toBeDisabled();

    // N2–N3.
    await dialog
      .getByRole("checkbox", {
        exact: true,
        name: decisionsCopy.chips.happy_where_they_are,
      })
      .click();
    const words = "Happy where I am, thanks.";
    await dialog
      .getByRole("textbox", {
        exact: true,
        name: decisionsCopy.notInterested.textLabel,
      })
      .fill(words);
    await confirm.click();
    await expect(dialog).toBeHidden();

    // N4: closed, TS27 until Instantly confirms the stop.
    await expect(
      region.getByText(triage.banners.stopping, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(triage.pills.stopping_at_provider, { exact: true }),
    ).toBeVisible();
    await expect(
      decisionsRegion(region).getByText(
        withAnyDate(triage.actions.closedWithReason.not_interested, {
          name: member.displayName,
          reason: decisionsCopy.chipsInline.happy_where_they_are,
        }),
      ),
    ).toBeVisible();

    expect(await readClosingFeedback(needsLabel.conversationId)).toEqual([
      {
        actorKind: "person",
        actorMemberId: null,
        actorPersonId: needsLabel.personId,
        chips: ["happy_where_they_are"],
        kind: "candidate_not_interested",
        reasonText: words,
      },
    ]);
    expect(
      await readActiveSuppressions(fixture.companyId, needsLabel.personId),
    ).toEqual([{ reason: "not_interested", sourceType: "triage" }]);

    // N5: the read-back confirms the stop.
    expect(
      await settleSuppressionStops(needsLabel.conversationId),
    ).toBeGreaterThan(0);
    await page.reload();
    const settled = await waitForLandmark(
      threadRegion(page, needsLabel.candidateName),
    );
    await expect(
      settled.getByText(triage.banners.stopping, { exact: true }),
    ).toHaveCount(0);
    await expect(
      settled.getByText(triage.pills.closed.not_interested, { exact: true }),
    ).not.toHaveCount(0);
  });

  test("flow N6: an unconfirmed stop replaces the pending line with TS28", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { needsLabel } = fixture.threads;
    const region = await openThread(page, needsLabel);
    await pressDecision(region, triage.actions.not_interested);
    const dialog = notInterestedDialog(page);
    await dialog
      .getByRole("checkbox", {
        exact: true,
        name: decisionsCopy.chips.not_looking,
      })
      .click();
    await dialog
      .getByRole("button", {
        exact: true,
        name: decisionsCopy.notInterested.confirm,
      })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      region.getByText(triage.banners.stopping, { exact: true }),
    ).toBeVisible();

    expect(
      await openStopUnconfirmedTasks(needsLabel.conversationId),
    ).toBeGreaterThan(0);
    await page.reload();
    const unconfirmed = await waitForLandmark(
      threadRegion(page, needsLabel.candidateName),
    );
    await expect(
      unconfirmed.getByText(triage.banners.stopUnconfirmed, { exact: true }),
    ).toBeVisible();
    await expect(
      unconfirmed.getByText(triage.banners.stopping, { exact: true }),
    ).toHaveCount(0);
  });

  test("a reply after Not interested reopens with TS25, Reply off and the Company page linked", async ({
    member,
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const { needsLabel } = fixture.threads;
    const region = await openThread(page, needsLabel);
    await pressDecision(region, triage.actions.not_interested);
    const dialog = notInterestedDialog(page);
    await dialog
      .getByRole("textbox", {
        exact: true,
        name: decisionsCopy.notInterested.textLabel,
      })
      .fill("Not now.");
    await dialog
      .getByRole("button", {
        exact: true,
        name: decisionsCopy.notInterested.confirm,
      })
      .click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(
        async () =>
          (await readTriageThread(needsLabel.conversationId)).triageState,
      )
      .toBe("handled");

    await recordFollowUpReply(
      needsLabel.conversationId,
      "Actually, can we talk next quarter?",
    );
    await page.goto(`/triage?thread=${needsLabel.conversationId}`);
    const reopened = await waitForLandmark(
      threadRegion(page, needsLabel.candidateName),
    );
    await expect(
      reopened.getByText(
        withAnyDate(triage.banners.reopenedNotInterestedSuppressed, {
          candidate: needsLabel.candidateName,
          company: fixture.companyName,
          name: member.displayName,
        }),
      ),
    ).toBeVisible();
    await expect(
      reopened.getByRole("link", {
        exact: true,
        name: triage.banners.openCompanyPage,
      }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);

    const row = decisionsRegion(reopened);
    const reply = row.getByRole("button", {
      exact: true,
      name: triage.actions.reply,
    });
    await expect(reply).toBeDisabled();
    const notInterested = row.getByRole("button", {
      exact: true,
      name: triage.actions.not_interested,
    });
    await expect(notInterested).toBeDisabled();
    await expect(notInterested).toHaveAccessibleDescription(
      message(triage.actions.reason.already_suppressed, {
        company: fixture.companyName,
      }),
    );
    await expect(
      row.getByRole("button", { exact: true, name: triage.actions.decline }),
    ).toBeEnabled();
  });

  test("a late reply to an archived Role opens, keeps only Submit off and declines", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { interested } = fixture.threads;
    await archiveTriageRole(syntheticSession.ids, fixture.roleId);
    // Opening the archived Role's unread reply marks it read.
    const region = await openThread(page, interested);
    const row = decisionsRegion(region);
    const submit = row.getByRole("button", {
      exact: true,
      name: triage.actions.submit,
    });
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    await expect(submit).toHaveAccessibleDescription(
      triage.actions.reason.owner_inactive,
    );
    // Reply on an archived Role's thread is proven in `triage-reply.spec.ts`,
    // whose thread has the outbound mail a reply is sent from.
    for (const name of [
      triage.actions.decline,
      triage.actions.not_interested,
    ]) {
      await expect(
        row.getByRole("button", { exact: true, name }),
      ).not.toHaveAttribute("aria-disabled", "true");
    }
    for (const [width, height] of [
      [390, 844],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ height, width });
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeVisible();
      await auditDialog(page, testInfo, `archived-role-thread-${width}`);
      await testInfo.attach(`archived-role-thread-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }

    await page.setViewportSize({ height: 900, width: 1440 });
    await pressDecision(region, triage.actions.decline);
    const dialog = declineDialog(page, interested, fixture.roleTitle);
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("checkbox", {
        exact: true,
        name: decisionsCopy.chips.too_senior,
      })
      .click();
    await dialog
      .getByRole("button", { exact: true, name: decisionsCopy.decline.confirm })
      .click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(
        async () =>
          (await readTriageThread(interested.conversationId)).triageState,
      )
      .toBe("handled");
    expect(
      (await readClosingFeedback(interested.conversationId)).map(
        (feedback) => feedback.kind,
      ),
    ).toEqual(["triage_decline"]);
  });

  test("passes axe with both dialogs open at every width", async ({
    page,
  }, testInfo) => {
    test.slow();
    const { interested } = fixture.threads;
    await seedApprovedRoleBrainAntiPatterns(fixture.roleId, [
      "Less than one year in seat",
    ]);
    for (const viewport of [
      { height: 900, width: 1440 },
      { height: 1000, width: 768 },
      { height: 844, width: 390 },
    ]) {
      await page.setViewportSize(viewport);
      const region = await openThread(page, interested);

      await pressDecision(region, triage.actions.decline);
      const decline = declineDialog(page, interested, fixture.roleTitle);
      await expect(decline).toBeVisible();
      await auditDialog(page, testInfo, `triage-decline-${viewport.width}-axe`);
      await decline
        .getByRole("button", { exact: true, name: decisionsCopy.cancel })
        .click();
      await expect(decline).toBeHidden();

      await pressDecision(region, triage.actions.not_interested);
      const notInterested = notInterestedDialog(page);
      await expect(notInterested).toBeVisible();
      await auditDialog(
        page,
        testInfo,
        `triage-not-interested-${viewport.width}-axe`,
      );
      await page.keyboard.press("Escape");
      await expect(notInterested).toBeHidden();
    }
  });
});
