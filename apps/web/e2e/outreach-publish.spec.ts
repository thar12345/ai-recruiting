import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  clearSequenceClientReview,
  createMembersFixture,
  markSyntheticEnrichmentConnectionHealthy,
  agePendingEnrichmentMember,
  publishWhileDialogOpen,
  readCampaignLaunchState,
  readEnrichmentIntentFootprint,
  readPublishedMemberships,
  readPublishedMembershipStatuses,
  readSendingIntentFootprint,
  readInstantlyProviderEffectCount,
  restoreSyntheticEnrichmentGlobals,
  runSyntheticEnrichmentWorker,
  setSyntheticEnrichmentPublicationOrder,
  sanitizeSyntheticWorkerDiagnostic,
  seedSyntheticPreviousEnrichmentGlobals,
  snapshotSyntheticEnrichmentGlobals,
  suppressCandidateWhileDialogOpen,
} from "./outreach-members-fixture";

const members = englishMessages.Product.Outreach.members;
const publish = members.publish;
const readyName = "Synthetic ready candidate";

function registeredSettlement(
  generation: number,
  options: Readonly<{
    currentProviderRequests?: number;
    memberStatusAfterRun?: string;
    parentAcknowledged?: number;
    retainedAttempts?: number;
  }> = {},
) {
  const {
    currentProviderRequests = 1,
    memberStatusAfterRun = "email_eligible",
    parentAcknowledged = 1,
    retainedAttempts = currentProviderRequests,
  } = options;
  return {
    childEnvelopeMatched: true,
    childFunctionId: "enrich-campaign-member-v1",
    contactProviderRequestsAfterRun: currentProviderRequests,
    contactProviderRequestsBeforeRun: 0,
    discoveryProviderRequests: 0,
    dispatcherFunctionId: "dispatch-outbox-v1",
    generation,
    memberAttemptsAfterRun: retainedAttempts,
    memberStatusAfterRun,
    parentAcknowledged,
    parentEnvelopeMatched: true,
    parentFunctionId: "enrich-publication-v1",
    recoveryWiringMatched: true,
  } as const;
}

const emptySendingFootprint = Object.freeze({
  controlRequests: 0,
  providerCampaigns: 0,
  providerEffects: 0,
  providerTransitions: 0,
  releaseBatches: 0,
  sendingOutboxEvents: 0,
  sequenceEnrollments: 0,
});
const providerOnlySendingFootprint = Object.freeze({
  ...emptySendingFootprint,
  providerCampaigns: 1,
});

/**
 * The card's own polite region. It is not the batch summary: it says only that
 * the confirmed batch arrived, and counts what committed. Named by shape rather
 * than by a test hook — it is the one unlabelled `aria-live` region in the card,
 * which the Enrichment row's labelled one is not, and which the `Alert`
 * primitive never is because it sets no `aria-live` at all.
 */
function publishedAnnouncement(card: Locator): Locator {
  return card.locator(
    'div[role="status"][aria-live="polite"][aria-atomic="true"]:not([aria-label])',
  );
}

/**
 * Two painted frames. A negative assertion about a dialog is otherwise true the
 * instant it is made, and would pass against code that opens one — a click
 * handler's state update is flushed before the next frame, and the portal is in
 * the document by the one after. This is a deterministic bound, not a chosen
 * duration: it waits for the two events after which the dialog would exist if it
 * were going to, rather than for a length of time somebody guessed was enough.
 * That distinction is the whole difference between this and a sleep, so do not
 * replace it with a timeout.
 */
async function settleFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/**
 * The real route, the real Server Actions and the real protected command. The
 * synthetic Publish harness proves the dialog in isolation; this proves that
 * pressing the header entry on a stored Role reaches `publish_campaign_members`
 * and that what the screen then claims matches what committed.
 */
test.describe("public Publish on the Outreach route", () => {
  test("publishes the chosen candidate, shows the stored batch and survives a reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("checkbox", { name: readyName }).check();
    await expectNoAccessibilityViolations({
      attachmentName: "publish-dialog",
      page,
      testInfo,
    });
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(dialog).toHaveCount(0);
    // The command committed exactly one membership, in one batch.
    await expect
      .poll(async () =>
        (await readPublishedMemberships(fixture.roleId)).map(
          (row) => row.fullName,
        ),
      )
      .toEqual([readyName]);
    await expect(card.getByText(readyName)).toBeVisible({ timeout: 30_000 });
    // Exact, not containment: "Published 1" is a substring of "Published 12",
    // so a containment match cannot see the number it is here to check.
    await expect(
      card
        .getByRole("complementary", { name: members.latestBatch })
        .getByText("Published 1 · Not published 0", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(card.getByText(readyName)).toBeVisible();
    // Count the rows rather than match the summary sentence: "1 member" is a
    // substring of "21 members". Header row plus the one member.
    await expect(card.getByRole("table").getByRole("row")).toHaveCount(2);
  });

  test("tags an autonomously sourced candidate in the Ready pool and still publishes it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const autonomousName = "Synthetic autonomous candidate";
    const tag =
      englishMessages.Product.Role.candidates.origin.autonomousSourcing;
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { autonomousReadyNames: [autonomousName], readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(dialog).toBeVisible();
    const autonomousBox = dialog.getByRole("checkbox", {
      name: autonomousName,
    });
    const plainBox = dialog.getByRole("checkbox", { name: readyName });
    await expect(autonomousBox).toBeVisible();
    await expect(dialog.getByText(tag, { exact: true })).toHaveCount(1);
    await expect(autonomousBox).toHaveAccessibleDescription(
      new RegExp(tag, "u"),
    );
    await expect(plainBox).not.toHaveAccessibleDescription(
      new RegExp(tag, "u"),
    );
    await expectNoAccessibilityViolations({
      attachmentName: "publish-dialog-autonomous-tag",
      page,
      testInfo,
    });

    await autonomousBox.check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(async () =>
        (await readPublishedMemberships(fixture.roleId)).map(
          (row) => row.fullName,
        ),
      )
      .toEqual([autonomousName]);
  });

  test("fits the tagged Ready pool on a 320px phone without accessibility violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      {
        autonomousReadyNames: ["Synthetic autonomous candidate"],
        readyNames: [readyName],
      },
    );
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(
      dialog.getByText(
        englishMessages.Product.Role.candidates.origin.autonomousSourcing,
        { exact: true },
      ),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "publish-dialog-autonomous-tag-320",
      page,
      testInfo,
    });
  });

  test("replays the original request under its own key when the response is lost", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // Let the action reach the server and commit, then destroy the response on
    // its way back. The browser cannot tell this from a dropped connection.
    let droppedResponses = 0;
    await page.route("**/roles/**/outreach**", async (route) => {
      if (droppedResponses > 0 || route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      await route.fetch();
      droppedResponses += 1;
      await route.abort("connectionfailed");
    });
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.outcome_unknown),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    // The interception is what this case is about, so the case asserts it fired
    // rather than inferring it from the outcome: a commit whose response was
    // never dropped also leaves the dialog reporting an unknown outcome, and
    // nothing above here can tell the two apart.
    expect(droppedResponses).toBe(1);
    // Exactly one membership committed, despite the browser never learning so.
    await expect
      .poll(async () => (await readPublishedMemberships(fixture.roleId)).length)
      .toBe(1);
    const committedBatchId = (await readPublishedMemberships(fixture.roleId))[0]
      ?.batchId;
    // Pin the operand itself: an identity comparison between two undefined
    // values passes, and its guard would then be somewhere else in the test.
    expect(committedBatchId).toEqual(expect.any(String));

    await dialog.getByRole("button", { name: publish.retryCheck }).click();
    await expect(dialog).toHaveCount(0);
    // The replay returns the original batch rather than publishing a second one.
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([
      { fullName: readyName, batchId: committedBatchId },
    ]);
  });

  test("excludes a candidate published while the dialog was open, and publishes nothing twice", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // The pool this dialog read is now stale: the same candidacy is published
    // through the protected command before this dialog's own confirm runs.
    await publishWhileDialogOpen(
      fixture.roleId,
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
      readyName,
    );
    const before = await readPublishedMemberships(fixture.roleId);
    expect(before).toEqual([
      { fullName: readyName, batchId: expect.any(String) },
    ]);

    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.nothing_published),
    ).toBeVisible();
    await expect(
      dialog.getByText(`${readyName} — ${members.exclusions.alreadyPublished}`),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    // The overlap is excluded by name, not published a second time. Compared
    // against a value already pinned to one named row, so two empty reads
    // cannot satisfy it.
    expect(await readPublishedMemberships(fixture.roleId)).toEqual(before);
  });

  test("announces the command's own refusal and publishes nothing", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // The sign-off is withdrawn while the dialog is open, so the screen's gate
    // is stale and only the locked command can refuse.
    await clearSequenceClientReview(fixture.roleId);
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.client_review_required),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });

  test("is operable from the keyboard and returns focus to its entry", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const entry = card.getByRole("button", { name: publish.open, exact: true });
    await entry.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(
      dialog.getByRole("checkbox", { name: readyName }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeFocused();
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });

  test("announces the count that committed, not the count that was pressed", async ({
    page,
    syntheticSession,
  }) => {
    const colleagueName = "Synthetic ready colleague";
    // With no published people there is no batch to exclude anyone from, so
    // `excludedName` is simply a candidacy that never reached `cpl_approved`:
    // in this Role, and not in the Ready pool.
    const unapprovedName = "Synthetic unapproved candidate";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { excludedName: unapprovedName, readyNames: [readyName, colleagueName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    const pool = dialog.getByRole("list", { name: publish.candidates });

    // The pool is the protected Ready read, not everyone in the Role: the
    // unapproved candidacy is absent, so "select everything with a candidacy"
    // cannot satisfy this.
    await expect(pool.getByRole("checkbox")).toHaveCount(2);
    await expect(
      dialog.getByRole("checkbox", { name: unapprovedName }),
    ).toHaveCount(0);

    await dialog.getByRole("checkbox", { name: publish.selectAll }).check();
    const confirm = dialog.getByRole("button", {
      name: /^Publish 2 candidates$/u,
    });
    await expect(confirm).toBeEnabled();

    // One of the two is published out from under this dialog. Its own confirm
    // then commits one and excludes one, and that divergence is the point of the
    // whole case: an assertion is only load-bearing when the values it has to
    // tell apart actually differ. With one candidate the selection, the Role's
    // total and the committed count all read "1", so announcing any of the three
    // passes. Here they read 2, 2 and 1, and only the committed count satisfies
    // the assertion below. Do not simplify this back to a single candidate.
    await publishWhileDialogOpen(
      fixture.roleId,
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
      colleagueName,
    );
    await confirm.click();
    await expect(dialog).toHaveCount(0);

    const committed = await readPublishedMemberships(fixture.roleId);
    expect(committed.map((row) => row.fullName)).toEqual([
      readyName,
      colleagueName,
    ]);
    // Two separate batches: the overlapping publish, then this dialog's own.
    expect(new Set(committed.map((row) => row.batchId)).size).toBe(2);
    await expect(publishedAnnouncement(card)).toHaveText(
      "Published 1 candidate. The batch summary is below.",
    );
  });

  // One case per operand of the entry's own disable condition — a closed gate,
  // and an open gate over a Ready pool that is readable and empty — plus the
  // positive control that makes the other two mean something. All three press
  // the entry exactly the same way; only the expected outcome differs, so the
  // control proves the presses and the request listener are capable of
  // producing the effect the negatives claim is absent.
  // `outreach-members.spec.ts` already asserts the attribute across all five
  // gates; what it does not do, and what these do, is press the control.
  for (const scenario of [
    {
      disabled: true,
      name: "review needed",
      options: { readyNames: [readyName], reviewed: false } as const,
      reason: members.reviewNeeded,
    },
    {
      disabled: true,
      name: "an empty Ready pool",
      options: {} as const,
      reason: members.poolEmpty,
    },
    {
      disabled: false,
      name: "an open gate and a ready candidate",
      options: { readyNames: [readyName] } as const,
      reason:
        "1 approved candidate is in the Ready pool. Open Publish to choose eligible candidates; suppressed candidates remain visible but cannot be selected.",
    },
  ])
    test(`presses the entry with ${scenario.name}`, async ({
      page,
      syntheticSession,
    }) => {
      const fixture = await createMembersFixture(
        syntheticSession.ids.memberId,
        [],
        scenario.options,
      );
      await page.goto(`/roles/${fixture.roleId}/outreach`);
      // Every Server Action on this route posts to the route's own URL, so an
      // empty list is the evidence that no pool was read and nothing was
      // confirmed — separately from what the screen shows.
      const posts: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          request.url().includes(`/roles/${fixture.roleId}/outreach`)
        )
          posts.push(request.url());
      });
      const card = page.getByRole("region", {
        name: members.title,
        exact: true,
      });
      const entry = card.getByRole("button", {
        name: publish.open,
        exact: true,
      });
      const dialog = page.getByRole("dialog", { name: publish.title });

      await expect(entry).toHaveAttribute(
        "aria-disabled",
        String(scenario.disabled),
      );
      // `aria-disabled`, not `disabled`, so the entry keeps its place in the tab
      // order and a keyboard reader meets it and the sentence beside it. The
      // reachability is the point of the treatment, so it is asserted rather
      // than assumed.
      await entry.focus();
      await expect(entry).toBeFocused();
      await expect(card.getByText(scenario.reason)).toBeVisible();

      // Each press is checked on its own. On the control the first one opens the
      // dialog, and an open dialog takes the header out of the accessibility
      // tree — so a second press aimed at the entry would find nothing there and
      // time out, which is what happens if these are run back to back.

      // Enter on a focused <button> is a click the browser itself generates, so
      // the keyboard path — the one `aria-disabled` exists to preserve — is
      // exercised for real.
      await page.keyboard.press("Enter");
      await settleFrames(page);
      if (scenario.disabled) await expect(dialog).toHaveCount(0);
      else {
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(entry).toBeFocused();
      }

      // The pointer path has to be dispatched rather than clicked. Playwright
      // refuses to click an `aria-disabled` element at all ("element is not
      // enabled"), which is its own actionability policy and not this button's
      // behaviour: nothing here sets `pointer-events`, so a person's mouse click
      // does reach it. `dispatchEvent` skips the actionability check and
      // delivers that same event.
      //
      // Which code then refuses it differs by scenario, and mutation testing is
      // how that was established rather than read off the source. Deleting
      // `if (!unavailable)` from `publish-entry.tsx` fails the empty-pool case
      // and leaves the review-needed one green, because `publish-dialog.tsx`
      // will not open on a closed gate either way. So the empty-pool case is the
      // only one of the two that tests the entry's own guard; the review-needed
      // case asserts the behaviour without attributing it.
      await entry.dispatchEvent("click");
      await settleFrames(page);

      if (scenario.disabled) {
        await expect(dialog).toHaveCount(0);
        expect(posts).toEqual([]);
      } else {
        // The control. Both presses on an enabled entry open the dialog, and
        // opening it reaches the server — so neither negative above can be
        // satisfied by a press that never landed or by a request listener whose
        // predicate matches nothing.
        await expect(dialog).toBeVisible();
        await expect.poll(() => posts.length).toBeGreaterThan(0);
      }
      // Opening a dialog publishes nothing either way.
      expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
    });

  test("publishes into a launched campaign without relaunching it", async ({
    page,
    syntheticSession,
  }) => {
    // Earlier worker cases retain real synthetic effect history. Neither this
    // fixture nor Publish may add to it; capture before creating either intent.
    const expectedSendingFootprint = {
      ...providerOnlySendingFootprint,
      providerEffects: await readInstantlyProviderEffectCount(),
    };
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic launched member", status: "email_eligible" }],
      { launched: true, readyNames: [readyName] },
    );
    const launch = await readCampaignLaunchState(fixture.roleId);
    expect(launch).toEqual({
      launchedAt: expect.any(String),
      launchedVersionId: expect.any(String),
      status: "launched",
    });
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      expectedSendingFootprint,
    );

    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card
      .getByRole("button", { name: publish.openMore, exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);

    // The new member is queued for enrichment. Nothing re-launches the campaign
    // and nothing pushes a lead: the launch row is compared field by field
    // against the exact one read before, so a rewritten version pointer or a
    // moved timestamp fails here even though the status would still read
    // "launched".
    expect(await readCampaignLaunchState(fixture.roleId)).toEqual(launch);
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      expectedSendingFootprint,
    );
    expect(await readPublishedMembershipStatuses(fixture.roleId)).toEqual([
      { fullName: "Synthetic launched member", status: "email_eligible" },
      { fullName: readyName, status: "pending_enrichment" },
    ]);
    await expect(publishedAnnouncement(card)).toHaveText(
      "Published 1 candidate. The batch summary is below.",
    );
  });

  test("publishes into a reviewed paused campaign without resuming it", async ({
    page,
    syntheticSession,
  }) => {
    const expectedSendingFootprint = {
      ...providerOnlySendingFootprint,
      providerEffects: await readInstantlyProviderEffectCount(),
    };
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic paused member", status: "email_eligible" }],
      { paused: true, readyNames: [readyName] },
    );
    const paused = await readCampaignLaunchState(fixture.roleId);
    expect(paused).toEqual({
      launchedAt: expect.any(String),
      launchedVersionId: expect.any(String),
      status: "paused",
    });
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      expectedSendingFootprint,
    );

    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card
      .getByRole("button", { name: publish.openMore, exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);

    expect(await readCampaignLaunchState(fixture.roleId)).toEqual(paused);
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      expectedSendingFootprint,
    );
    expect(await readPublishedMembershipStatuses(fixture.roleId)).toEqual([
      { fullName: "Synthetic paused member", status: "email_eligible" },
      { fullName: readyName, status: "pending_enrichment" },
    ]);
    await expect(publishedAnnouncement(card)).toHaveText(
      "Published 1 candidate. The batch summary is below.",
    );
  });

  test("excludes a candidate suppressed after the dialog opens", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    await suppressCandidateWhileDialogOpen(
      fixture.roleId,
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
      readyName,
    );
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(publish.refusals.nothing_published),
    ).toBeVisible();
    await expect(
      dialog.getByText(`${readyName} — ${members.exclusions.suppressed}`),
    ).toBeVisible();
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });

  test("restores absent and pre-existing global enrichment state exactly", async () => {
    const original = await snapshotSyntheticEnrichmentGlobals();
    try {
      const absent = { ...original, connection: null };
      await restoreSyntheticEnrichmentGlobals(absent, null);
      expect(
        (await snapshotSyntheticEnrichmentGlobals()).connection,
      ).toBeNull();
      await seedSyntheticPreviousEnrichmentGlobals("previous");
      const previous = await snapshotSyntheticEnrichmentGlobals();
      expect(previous.connection).toMatchObject({
        display_name: "Synthetic previous state",
      });
      try {
        await seedSyntheticPreviousEnrichmentGlobals("mutated");
        expect(await snapshotSyntheticEnrichmentGlobals()).not.toEqual(
          previous,
        );
      } finally {
        await restoreSyntheticEnrichmentGlobals(previous, null);
      }
      expect(await snapshotSyntheticEnrichmentGlobals()).toEqual(previous);
      await restoreSyntheticEnrichmentGlobals(absent, null);
      expect(await snapshotSyntheticEnrichmentGlobals()).toEqual(absent);
    } finally {
      await restoreSyntheticEnrichmentGlobals(original, null);
    }
    expect(await snapshotSyntheticEnrichmentGlobals()).toEqual(original);
  });

  test("bounds and redacts synthetic worker process diagnostics", async () => {
    const diagnostic = sanitizeSyntheticWorkerDiagnostic(
      `token=secret-value https://provider.example/path ` +
        `person@example.test 123e4567-e89b-42d3-a456-426614174000\n` +
        "x".repeat(3_000),
    );
    expect(diagnostic).toContain("token=[redacted]");
    expect(diagnostic).toContain("[redacted-url]");
    expect(diagnostic).toContain("[redacted-email]");
    expect(diagnostic).toContain("[redacted-id]");
    expect(diagnostic).not.toContain("secret-value");
    expect(diagnostic.length).toBeLessThanOrEqual(2_000);
  });

  test("reloads an email-eligible result from the recording fake worker and opens the Launch operand", async ({
    page,
    syntheticSession,
  }) => {
    const eligibleName = "Synthetic worker eligible";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [eligibleName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: eligibleName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);

    // Publish wrote only durable intent. The injected contact provider does not
    // even enter composition until the worker helper below starts.
    expect(await readEnrichmentIntentFootprint(fixture.roleId)).toEqual({
      attempts: 0,
      outboxEvents: 1,
      workItems: 0,
    });
    const globals = await snapshotSyntheticEnrichmentGlobals();
    try {
      const settlement = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "eligible",
      );
      expect(settlement).toEqual(registeredSettlement(0));
      await page.reload();

      const row = card.getByRole("row").filter({ hasText: eligibleName });
      await expect(
        row.getByText(members.status.emailEligible, { exact: true }),
      ).toBeVisible();
      const launch = englishMessages.Product.Outreach.sending.launch;
      const gates = page.getByRole("group", {
        name: launch.gatesLegend,
        exact: true,
      });
      await expect(
        gates.getByText("1 with a verified email", { exact: true }),
      ).toBeVisible();
      await expect(
        gates.getByRole("checkbox", {
          name: launch.gates.candidatesPublished,
          exact: true,
        }),
      ).toBeChecked();
    } finally {
      await restoreSyntheticEnrichmentGlobals(globals, fixture.roleId);
    }
  });

  test("reloads a true fake-worker miss as LinkedIn-only", async ({
    page,
    syntheticSession,
  }) => {
    const missedName = "Synthetic worker miss";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [missedName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: missedName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);

    const globals = await snapshotSyntheticEnrichmentGlobals();
    try {
      const settlement = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "miss",
      );
      expect(settlement).toEqual(
        registeredSettlement(0, { memberStatusAfterRun: "linkedin_only" }),
      );
      await page.reload();
      const row = card.getByRole("row").filter({ hasText: missedName });
      await expect(
        row.getByText(members.linkedin.stages.not_enrolled, { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByText(members.linkedin.channel, { exact: true }),
      ).toBeVisible();
      await expect(
        row
          .getByText(members.linkedin.observed.replace("{date}", "").trim(), {
            exact: false,
          })
          .filter({ visible: true }),
      ).toBeVisible();
      await expect(row.getByRole("button")).toHaveCount(0);
    } finally {
      await restoreSyntheticEnrichmentGlobals(globals, fixture.roleId);
    }
  });

  test("settles a provider halt, queues Retry through the route, and reloads the retried eligible result", async ({
    page,
    syntheticSession,
  }) => {
    test.setTimeout(60_000);
    const retriedName = "Synthetic worker retry";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [retriedName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: retriedName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(dialog).toHaveCount(0);

    const globals = await snapshotSyntheticEnrichmentGlobals();
    try {
      const halted = await runSyntheticEnrichmentWorker(fixture.roleId, "halt");
      expect(halted).toEqual(
        registeredSettlement(0, {
          memberStatusAfterRun: "pending_enrichment",
        }),
      );
      await page.reload();
      await expect(
        card
          .getByText("Contact enrichment isn't enabled on the account", {
            exact: true,
          })
          .filter({ visible: true }),
      ).toBeVisible();
      const retry = card.getByRole("button", {
        name: /^Retry enrichment for the .* UTC batch$/u,
      });
      await expect(retry).toBeEnabled();

      await markSyntheticEnrichmentConnectionHealthy();
      await page.reload();
      await expect(
        card
          .getByText("Contact enrichment isn't enabled on the account", {
            exact: true,
          })
          .filter({ visible: true }),
      ).toBeVisible();
      await expect(retry).toBeEnabled();

      await retry.click();
      await expect(
        card.getByText("Retry queued for 1 candidate.", { exact: true }),
      ).toBeVisible();

      const retried = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "eligible",
      );
      expect(retried).toEqual(registeredSettlement(1, { retainedAttempts: 2 }));
      expect(retried.generation).toBe(halted.generation + 1);
      expect(retried.memberAttemptsAfterRun).toBe(
        halted.memberAttemptsAfterRun + 1,
      );
      expect(await readEnrichmentIntentFootprint(fixture.roleId)).toEqual({
        attempts: 2,
        outboxEvents: 2,
        workItems: 2,
      });
      await page.reload();
      const row = card.getByRole("row").filter({ hasText: retriedName });
      await expect(
        row.getByText(members.status.emailEligible, { exact: true }),
      ).toBeVisible();
      await expect(
        card.getByText(/Contact enrichment isn't enabled on the account/u),
      ).toHaveCount(0);
    } finally {
      await restoreSyntheticEnrichmentGlobals(globals, fixture.roleId);
    }
  });

  test("shows one persisted batch in partial hit, reuse, miss, slow and failed states", async ({
    page,
    syntheticSession,
  }) => {
    test.setTimeout(90_000);
    const names = {
      failed: "Synthetic partial failed",
      hit: "Synthetic partial hit",
      miss: "Synthetic partial miss",
      pending: "Synthetic partial pending",
      reuse: "Synthetic partial reuse",
    } as const;
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      {
        readyNames: [
          names.hit,
          names.reuse,
          names.miss,
          names.failed,
          names.pending,
        ],
      },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    for (const name of Object.values(names))
      await dialog.getByRole("checkbox", { name }).check();
    await dialog
      .getByRole("button", { name: /^Publish 5 candidates$/u })
      .click();
    await expect(dialog).toHaveCount(0);
    await setSyntheticEnrichmentPublicationOrder(fixture.roleId, [
      names.hit,
      names.reuse,
      names.miss,
      names.failed,
      names.pending,
    ]);

    const globals = await snapshotSyntheticEnrichmentGlobals();
    try {
      const hit = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "eligible",
        names.hit,
      );
      expect(hit).toMatchObject({
        contactProviderRequestsAfterRun: 1,
        memberAttemptsAfterRun: 1,
        memberStatusAfterRun: "email_eligible",
      });
      const reuse = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "reuse",
        names.reuse,
      );
      expect(reuse).toMatchObject({
        contactProviderRequestsAfterRun: 0,
        memberAttemptsAfterRun: 0,
        memberStatusAfterRun: "email_eligible",
      });
      const miss = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "miss",
        names.miss,
      );
      expect(miss).toMatchObject({
        contactProviderRequestsAfterRun: 1,
        memberAttemptsAfterRun: 1,
        memberStatusAfterRun: "linkedin_only",
      });
      const failed = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "malformed",
        names.failed,
      );
      expect(failed).toMatchObject({
        contactProviderRequestsAfterRun: 1,
        memberAttemptsAfterRun: 1,
        memberStatusAfterRun: "pending_enrichment",
      });
      expect(await readEnrichmentIntentFootprint(fixture.roleId)).toEqual({
        attempts: 3,
        outboxEvents: 1,
        workItems: 5,
      });
      await agePendingEnrichmentMember(fixture.roleId, names.pending, 40);
      await page.reload();

      const memberSummary = card.getByRole("list").first();
      await expect(
        memberSummary.getByText("2 email-eligible", { exact: true }),
      ).toBeVisible();
      await expect(
        memberSummary.getByText("1 LinkedIn-only", { exact: true }),
      ).toBeVisible();
      await expect(
        memberSummary.getByText("1 failed", { exact: true }),
      ).toBeVisible();
      await expect(
        memberSummary.getByText("1 still finding", { exact: true }),
      ).toBeVisible();
      for (const name of [names.hit, names.reuse]) {
        const row = card.getByRole("row").filter({ hasText: name });
        await expect(row.getByRole("cell").nth(1)).toContainText(
          members.status.emailEligible,
        );
      }
      const missRow = card.getByRole("row").filter({ hasText: names.miss });
      await expect(
        missRow.getByText(members.linkedin.stages.not_enrolled, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        missRow.getByText(members.linkedin.channel, { exact: true }),
      ).toBeVisible();
      await expect(
        missRow
          .getByText(members.linkedin.observed.replace("{date}", "").trim(), {
            exact: false,
          })
          .filter({ visible: true }),
      ).toBeVisible();
      await expect(missRow.getByRole("button")).toHaveCount(0);
      const failedRow = card.getByRole("row").filter({ hasText: names.failed });
      const failedCells = failedRow.getByRole("cell");
      await expect(failedCells.nth(1)).toContainText("Failed");
      await expect(failedCells.nth(2)).toContainText(
        "Crust Data answered in a shape Provena doesn't trust",
      );
      const pendingRow = card
        .getByRole("row")
        .filter({ hasText: names.pending });
      const pendingCells = pendingRow.getByRole("cell");
      const pendingStatusCell = pendingCells.nth(1);
      await expect(
        pendingStatusCell.getByText("Finding email", { exact: true }),
      ).toBeVisible();
      const pendingAge = pendingStatusCell.getByText(
        /^(\d+) min · taking longer than usual$/u,
      );
      await expect(pendingAge).toBeVisible();
      const pendingStatus = /^(\d+) min · taking longer than usual$/u.exec(
        (await pendingAge.textContent()) ?? "",
      );
      expect(pendingStatus).not.toBeNull();
      expect(Number(pendingStatus?.[1])).toBeGreaterThanOrEqual(39);
      await expect(pendingCells.nth(2)).toBeEmpty();
      await expect(
        pendingRow.getByRole("button", { name: /retry/iu }),
      ).toHaveCount(0);
      await expect(
        card.getByRole("button", { name: /^Retry enrichment/u }),
      ).toHaveCount(0);
    } finally {
      await restoreSyntheticEnrichmentGlobals(globals, fixture.roleId);
    }
  });

  test("resumes a committed worker result after its acknowledgement is lost", async ({
    page,
    syntheticSession,
  }) => {
    const interruptedName = "Synthetic interrupted worker";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [interruptedName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: interruptedName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    const globals = await snapshotSyntheticEnrichmentGlobals();
    try {
      const resumed = await runSyntheticEnrichmentWorker(
        fixture.roleId,
        "interrupted",
        interruptedName,
      );
      expect(resumed).toMatchObject({
        contactProviderRequestsAfterRun: 1,
        memberAttemptsAfterRun: 1,
        memberStatusAfterRun: "email_eligible",
      });
      expect(await readEnrichmentIntentFootprint(fixture.roleId)).toEqual({
        attempts: 1,
        outboxEvents: 1,
        workItems: 1,
      });
      await page.reload();
      const row = card.getByRole("row").filter({ hasText: interruptedName });
      await expect(
        row.getByText(members.status.emailEligible, { exact: true }),
      ).toBeVisible();
    } finally {
      await restoreSyntheticEnrichmentGlobals(globals, fixture.roleId);
    }
  });

  test("publishes before any mailbox can send", async ({
    page,
    syntheticSession,
  }) => {
    // The domain is still warming and no mailbox is ready, which is the state
    // publishing has to work in: it runs enrichment, and sending starts at
    // Launch.
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName], sending: "warming" },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(dialog).toHaveCount(0);
    expect(await readPublishedMembershipStatuses(fixture.roleId)).toEqual([
      { fullName: readyName, status: "pending_enrichment" },
    ]);
  });

  test("refuses a publish by a Member revoked while the dialog was open", async ({
    page,
    revokeMember,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyNames: [readyName] },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // The screen was rendered for an active Member and is not reloaded; only
    // the action's own guard can be what stops this.
    await revokeMember();
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    // The redirect is the evidence the action ran. Without it, "nothing was
    // published" would also be satisfied by a press that never reached the
    // server at all.
    await page.waitForURL("**/not-authorized");
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });
});
