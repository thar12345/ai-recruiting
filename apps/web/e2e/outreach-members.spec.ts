import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test, expect } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  describeOutreachRscRequest,
  type OutreachRscRequest,
} from "./outreach-request";
import {
  applySyntheticMemberSendingObservation,
  confirmSyntheticMemberReplyStop,
  confirmSyntheticMemberSendingControl,
  createMembersFixture,
  makeMemberResumeRuntimeReady,
  readMembersDismissals,
  readMemberSendingControlState,
  seedMailboxHealthHalt,
  seedMemberMailboxUnusable,
  seedMemberSendingEnrollments,
  seedMemberSendingObservationEvidence,
  settlePendingMembers,
} from "./outreach-members-fixture";

const members = englishMessages.Product.Outreach.members;
const sequence = englishMessages.Product.Outreach.sequence;

test.describe("stored Outreach Members", () => {
  test("keeps sending totals across 66 members on every page and viewport", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      Array.from({ length: 66 }, (_, index) => ({
        name: `Synthetic sending ${String(index).padStart(3, "0")}`,
        status:
          index < 47
            ? ("enrolled" as const)
            : index < 55
              ? ("email_eligible" as const)
              : index === 55
                ? ("completed" as const)
                : ("linkedin_only" as const),
      })),
      { launched: true },
    );
    await seedMemberSendingEnrollments(
      fixture.roleId,
      fixture.membershipIds
        .map((membershipId, index) => ({ membershipId, index }))
        .filter(({ index }) => index < 47 || index === 55)
        .map(({ membershipId, index }) => ({
          membershipId,
          state: index === 55 ? ("replied" as const) : ("active" as const),
        })),
    );
    const counts = [
      [members.counts.inSequence, 47],
      [members.counts.queued, 8],
      [members.counts.replied, 1],
      [members.counts.linkedinOnly, 10],
    ] as const;
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/roles/${fixture.roleId}/outreach`);
      const card = await waitForLandmark(
        page.getByRole("region", { name: members.title, exact: true }),
      );
      const totals = card.locator('[data-slot="card-header"]');
      for (const pageNumber of [1, 2, 3]) {
        if (pageNumber === 2) {
          const next = card.getByRole("link", { name: members.nextPage });
          await next.focus();
          await next.press("Enter");
        }
        if (pageNumber === 3)
          await page.goto(`/roles/${fixture.roleId}/outreach?membersPage=3`);
        for (const [message, count] of counts) {
          await expect(
            totals.getByText(
              message.replace("{count, number}", String(count)),
              {
                exact: true,
              },
            ),
          ).toBeVisible();
        }
        await expect(
          card.getByText(members.sendingUnavailable, { exact: true }),
        ).toHaveCount(0);
        if (pageNumber === 3)
          await expect(card.getByText(members.emptyPage)).toBeVisible();
      }
      await page.reload();
      await expect(
        totals.getByText(
          members.counts.inSequence.replace("{count, number}", "47"),
          { exact: true },
        ),
      ).toBeVisible();
      expect(
        await page.evaluate(
          (viewportWidth) =>
            document.documentElement.scrollWidth <= viewportWidth,
          width,
        ),
      ).toBe(true);
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `sending-totals-accessibility-${width}`,
        include: '[data-testid="members-card"]',
      });
      await card
        .getByRole("heading", { name: members.title, exact: true })
        .scrollIntoViewIfNeeded();
      await testInfo.attach(`sending-totals-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  });

  test("pages 101 members in protected batch/severity/name order and retains saved exclusions after dismissal", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      Array.from({ length: 101 }, (_, index) => ({
        name:
          index === 100
            ? "Zoe blocked newest"
            : `${index < 50 ? "Older" : "Newer"} ${String(index).padStart(3, "0")}`,
        status:
          index === 100
            ? ("blocked" as const)
            : ("pending_enrichment" as const),
        batch: index < 50 ? 0 : 1,
      })),
      { excludedName: "Saved excluded synthetic candidate" },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach?context=preserved`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const rows = card.getByRole("table").getByRole("row");
    await expect(rows).toHaveCount(51);
    await expect(rows.nth(1)).toContainText("Zoe blocked newest");
    await expect(card).toContainText("101 members");
    // Publish became reachable with PUB-10, so this asserts the entry exists
    // rather than that it does not.
    await expect(
      card.getByRole("button", { name: members.publish.openMore, exact: true }),
    ).toBeVisible();
    // Export became reachable with PUB-08, so its absence here is about this
    // campaign's population rather than about the controls not existing:
    // nobody published is LinkedIn-only or bounced, and no export is stored.
    for (const name of [
      members.export.open,
      members.export.openBatch,
      members.export.openMember,
      members.export.openBounced,
    ])
      await expect(card.getByRole("button", { name, exact: true })).toHaveCount(
        0,
      );
    // The history download is an anchor, so a button-scoped matcher never sees it.
    await expect(
      card.getByRole("link", { name: /^Download the export of/u }),
    ).toHaveCount(0);
    // Every term in this pattern asserts that a control does not exist yet, so a
    // term has to leave the moment its slice ships: left behind, it makes this
    // assertion pass while guarding nothing, which is how the export controls
    // above came to need naming individually. `publish` has now left, for the
    // positive assertion at the top of this block. `stop` and `resume` are
    // Sending's row actions, and they are anchored because the campaign's own
    // Pause and Resume live on the Launch card, outside this region but not by
    // much.
    await expect(
      card.getByRole("button", { name: /^stop$|^resume$/i }),
    ).toHaveCount(0);
    await card.getByRole("link", { name: members.nextPage }).click();
    await expect(page).toHaveURL(
      `/roles/${fixture.roleId}/outreach?context=preserved&membersPage=2`,
    );
    await expect(rows).toHaveCount(51);
    await expect(rows.nth(1)).toContainText("Newer 099");
    await card.getByRole("link", { name: members.nextPage }).click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Older 049");
    await expect(
      card.getByRole("link", { name: members.nextPage }),
    ).toHaveAttribute("aria-disabled", "true");

    await card.getByRole("button", { name: members.dismissBatch }).click();
    await expect(
      card.getByRole("complementary", { name: members.latestBatch }),
    ).toHaveCount(0);
    await expect(
      card.getByRole("heading", { name: members.title }),
    ).toBeFocused();
    const latestBatch = fixture.batches[1];
    if (latestBatch === undefined)
      throw new Error("Synthetic latest batch missing");
    await expect
      .poll(() => readMembersDismissals(latestBatch))
      .toEqual([syntheticSession.ids.memberId]);
    await page.reload();
    await expect(
      card.getByRole("button", { name: members.dismissBatch }),
    ).toHaveCount(0);
    await card
      .getByRole("button", { name: members.batches, exact: true })
      .click();
    await expect(
      card.getByText("Saved excluded synthetic candidate"),
    ).toBeVisible();
    await expect(card.getByText(members.exclusions.notReady)).toBeVisible();
    await card
      .getByRole("button", { name: members.exports, exact: true })
      .click();
    // M6 installs the export reader, so this Role's empty history now loads
    // instead of failing: the honest empty state, not an unavailable one.
    await expect(card.getByText(members.noExports)).toBeVisible();
    await expect(card.getByText(members.exportsUnavailable)).toHaveCount(0);

    await page.goto(`/roles/${fixture.roleId}/outreach?membersPage=4`);
    await expect(card).toContainText("101 members");
    await expect(card.getByText(members.emptyPage)).toBeVisible();
    await expect(
      card.getByRole("link", { name: members.previousPage }),
    ).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/outreach?membersPage=3`,
    );
  });

  test("the 51st member stays on its own page", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      Array.from({ length: 51 }, (_, index) => ({
        name: `Candidate ${String(index).padStart(3, "0")}`,
        status: "linkedin_only" as const,
      })),
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await expect(card.getByRole("table").getByRole("row")).toHaveCount(51);
    await card.getByRole("link", { name: members.nextPage }).click();
    await expect(card.getByRole("table").getByRole("row")).toHaveCount(2);
    await expect(card.getByText("Candidate 050")).toBeVisible();
  });

  for (const scenario of [
    "no_sequence",
    "empty_pool",
    "ready_pool",
    "review_needed",
    "brain_locked",
  ] as const) {
    test(`shows the persisted ${scenario} state and offers Publish only on an open gate`, async ({
      page,
      syntheticSession,
    }) => {
      const fixture = await createMembersFixture(
        syntheticSession.ids.memberId,
        [],
        {
          sequence: scenario !== "no_sequence",
          reviewed: scenario !== "review_needed",
          brainApproved: scenario !== "brain_locked",
          ...(scenario === "ready_pool"
            ? { readyNames: ["Synthetic ready candidate"] }
            : {}),
        },
      );
      await page.goto(`/roles/${fixture.roleId}/outreach`);
      const card = page.getByRole("region", {
        name: members.title,
        exact: true,
      });
      const expected =
        scenario === "no_sequence"
          ? members.noSequence
          : scenario === "empty_pool"
            ? members.poolEmpty
            : scenario === "ready_pool"
              ? "1 approved candidate is in the Ready pool. Open Publish to choose eligible candidates; suppressed candidates remain visible but cannot be selected."
              : scenario === "review_needed"
                ? members.reviewNeeded
                : sequence.brainLocked.title;
      await expect(card.getByText(expected, { exact: true })).toBeVisible();
      // PS0/PS1/PS3 keep the entry present and unavailable so the reader can
      // see what the card is for; PS4 locks the whole card instead.
      const entry = card.getByRole("button", {
        name: members.publish.open,
        exact: true,
      });
      if (scenario === "brain_locked") await expect(entry).toHaveCount(0);
      else {
        await expect(entry).toBeVisible();
        // Only a Role with somebody approved and every gate open can publish.
        if (scenario === "ready_pool")
          await expect(entry).not.toHaveAttribute("aria-disabled", "true");
        else await expect(entry).toHaveAttribute("aria-disabled", "true");
      }
      await expect(card.getByRole("table")).toHaveCount(0);
    });
  }

  test("reads pre-launch eligibility and archived history while refusing to invent live progress", async ({
    page,
    syntheticSession,
  }) => {
    const eligible = await createMembersFixture(syntheticSession.ids.memberId, [
      { name: "Synthetic eligible person", status: "email_eligible" },
    ]);
    await page.goto(`/roles/${eligible.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await expect(
      card.getByText(members.status.emailEligible, { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(members.totals, { exact: true })).toBeVisible();

    const live = await createMembersFixture(
      syntheticSession.ids.memberId,
      [
        { name: "Synthetic enrolled person", status: "enrolled" },
        { name: "Synthetic completed person", status: "completed" },
      ],
      { launched: true },
    );
    await page.goto(`/roles/${live.roleId}/outreach`);
    await expect(card.getByText(members.sendingUnavailable)).toBeVisible();
    await expect(card.getByRole("table")).toContainText(
      members.status.unavailable,
    );
    await expect(
      card.getByText(members.status.replied, { exact: true }),
    ).toHaveCount(0);
    await expect(card.getByText(members.totals, { exact: true })).toHaveCount(
      0,
    );

    const archived = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic archived person", status: "linkedin_only" }],
      { archived: true },
    );
    await page.goto(`/roles/${archived.roleId}/outreach`);
    await expect(card.getByText("Synthetic archived person")).toBeVisible();
    await expect(card.getByText(members.archived)).toBeVisible();
    await expect(
      card.getByRole("button", { name: members.dismissBatch }),
    ).toHaveCount(0);
    await card
      .getByRole("button", { name: members.batches, exact: true })
      .click();
    await expect(card.getByText(/Published 1 · Not published 0/)).toBeVisible();
  });

  test("binds persisted Sending facets and exact member actions without a provider", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [
        { name: "Synthetic active sending", status: "enrolled" },
        { name: "Synthetic unusable mailbox", status: "enrolled" },
        { name: "Synthetic health hold", status: "enrolled" },
        { name: "Synthetic completed sending", status: "completed" },
      ],
      { launched: true },
    );
    await seedMemberSendingEnrollments(fixture.roleId, [
      { membershipId: fixture.membershipIds[0]!, state: "active" },
      {
        membershipId: fixture.membershipIds[1]!,
        state: "paused",
        holds: ["mailbox_unusable"],
      },
      {
        membershipId: fixture.membershipIds[2]!,
        state: "paused",
        holds: ["mailbox_health"],
      },
      {
        membershipId: fixture.membershipIds[3]!,
        state: "completed_no_response",
      },
    ]);

    // A historical hold alone must not block Resume once readiness recovers.
    await seedMemberMailboxUnusable(fixture.roleId);

    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const active = card.getByRole("row", { name: /Synthetic active sending/u });
    await expect(active).toContainText("In sequence");
    await expect(active.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(active.getByRole("button", { name: "Resume" })).toHaveCount(0);

    const unusable = card.getByRole("row", {
      name: /Synthetic unusable mailbox/u,
    });
    await expect(unusable).toContainText("Waiting");
    await expect(
      unusable.getByRole("button", { name: "Resume" }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(unusable.getByRole("button", { name: "Stop" })).toBeVisible();
    await unusable.getByRole("button", { name: "Reassign" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Move Synthetic unusable mailbox to another mailbox",
    });
    await expect(dialog).toContainText(
      englishMessages.Product.Outreach.sending.reassign.capabilityUnavailable,
    );
    await expect(dialog).not.toContainText(/has received|\d+ of \d+ emails/u);
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Move and resume" }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    const health = card.getByRole("row", { name: /Synthetic health hold/u });
    await expect(health).toContainText("mailbox health");
    await expect(health.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(health.getByRole("button", { name: "Resume" })).toHaveCount(0);
    await expect(health.getByRole("button", { name: "Reassign" })).toHaveCount(
      0,
    );

    const completed = card.getByRole("row", {
      name: /Synthetic completed sending/u,
    });
    await expect(completed).toContainText("Completed · no response");
    await expect(completed.getByRole("button")).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await expect
      .poll(() =>
        card.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      )
      .toBe(true);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      include: '[data-testid="members-card"]',
      attachmentName: "pub11-sending-member-controls-320-axe",
    });
  });

  test("submits stored Stop and Resume and keeps health Resume sends truthfully unavailable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 900 });
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [
        { name: "Synthetic route stop", status: "enrolled" },
        { name: "Synthetic route resume", status: "enrolled" },
        { name: "Synthetic route reply", status: "completed" },
      ],
      { launched: true },
    );
    await seedMemberSendingEnrollments(fixture.roleId, [
      { membershipId: fixture.membershipIds[0]!, state: "active" },
      {
        membershipId: fixture.membershipIds[1]!,
        state: "paused",
        holds: ["mailbox_unusable"],
      },
      { membershipId: fixture.membershipIds[2]!, state: "replied" },
    ]);
    await makeMemberResumeRuntimeReady(fixture.roleId);

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await expect
      .poll(() =>
        page.evaluate(
          () => matchMedia("(prefers-reduced-motion: reduce)").matches,
        ),
      )
      .toBe(true);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const replied = card.getByRole("row", { name: /Synthetic route reply/u });
    await expect(replied).toContainText("Reply received");
    await expect(replied).toContainText("Reply recorded; Triage unavailable.");
    await expect(replied.getByRole("link")).toHaveCount(0);

    const stopping = card.getByRole("row", { name: /Synthetic route stop/u });
    const stop = stopping.getByRole("button", { name: "Stop", exact: true });
    await stop.focus();
    await page.keyboard.press("Enter");
    const stopDialog = page.getByRole("dialog", {
      name: "Stop Synthetic route stop's sequence?",
    });
    await expect(stopDialog).toBeVisible();
    await expect(stopDialog.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(stopDialog).toHaveCount(0);
    await expect(stop).toBeFocused();
    await page.keyboard.press("Enter");
    await stopDialog
      .getByRole("button", { name: "Stop sequence", exact: true })
      .click();
    await expect(stopDialog).toHaveCount(0);
    await expect(stopping).toContainText("Stopping…");
    await expect
      .poll(() => readMemberSendingControlState(fixture.membershipIds[0]!))
      .toEqual({ controlKind: "stop", status: "stopping" });

    const resuming = card.getByRole("row", { name: /Synthetic route resume/u });
    const resume = resuming.getByRole("button", {
      name: "Resume",
      exact: true,
    });
    await expect(resume).not.toHaveAttribute("aria-disabled", "true");
    await resume.focus();
    await page.keyboard.press("Enter");
    await expect(resuming).toContainText("Releasing to");
    await expect
      .poll(() => readMemberSendingControlState(fixture.membershipIds[1]!))
      .toEqual({ controlKind: "resume", status: "paused" });
    await expect
      .poll(() =>
        card.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      )
      .toBe(true);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "snd19-real-route-member-controls-320-reduced-motion-axe",
    });

    // The UI mutations above write intent. Only the exact worker-owned,
    // lead-scoped confirmations below allow the persisted final states.
    await confirmSyntheticMemberSendingControl(
      fixture.roleId,
      fixture.membershipIds[0]!,
      "stop",
      "manual",
    );
    await confirmSyntheticMemberSendingControl(
      fixture.roleId,
      fixture.membershipIds[1]!,
      "resume",
      "mailbox_unusable",
    );
    await expect
      .poll(() => readMemberSendingControlState(fixture.membershipIds[0]!))
      .toEqual({ controlKind: "stop", status: "stopped" });
    await expect
      .poll(() => readMemberSendingControlState(fixture.membershipIds[1]!))
      .toEqual({ controlKind: "resume", status: "active" });
    await page.clock.runFor(60_000);
    await expect(stopping.getByText("Stopped", { exact: true })).toBeVisible();
    await expect(stopping).toContainText(
      `Stopped by ${syntheticSession.member.displayName}`,
    );
    await expect(stopping.getByRole("button")).toHaveCount(0);
    await expect(
      resuming.getByText("In sequence", { exact: true }),
    ).toBeVisible();
    await expect(
      resuming.getByRole("button", { name: "Stop", exact: true }),
    ).toBeVisible();
    await expect(
      resuming.getByRole("button", { name: "Resume", exact: true }),
    ).toHaveCount(0);
    await expect(card.getByText("1 stopped", { exact: true })).toBeVisible();
    await expect(
      card.getByText("1 in sequence", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(stopping.getByText("Stopped", { exact: true })).toBeVisible();
    await expect(stopping).toContainText(
      `Stopped by ${syntheticSession.member.displayName}`,
    );
    await expect(stopping.getByRole("button")).toHaveCount(0);
    await expect(
      resuming.getByText("In sequence", { exact: true }),
    ).toBeVisible();
    await expect(
      resuming.getByRole("button", { name: "Stop", exact: true }),
    ).toBeVisible();
    await expect(
      resuming.getByRole("button", { name: "Resume", exact: true }),
    ).toHaveCount(0);
    await testInfo.attach("synthetic-worker-confirmed-member-stop-resume", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    const halted = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic health waiting", status: "enrolled" }],
      { launched: true },
    );
    await seedMemberSendingEnrollments(halted.roleId, [
      {
        membershipId: halted.membershipIds[0]!,
        state: "paused",
        holds: ["mailbox_health"],
      },
    ]);
    await seedMailboxHealthHalt(halted.roleId);
    await page.goto(`/roles/${halted.roleId}/outreach`);
    const healthStatus = page.getByRole("status").filter({
      hasText: "Mailbox paused for sending health",
    });
    await expect(healthStatus).toHaveAttribute("aria-live", "polite");
    await expect(
      page.getByRole("heading", { name: "Sending progress", exact: true }),
    ).toBeVisible();
    const resumeSends = healthStatus.getByRole("button", {
      name: "Resume sends",
      exact: true,
    });
    await expect(resumeSends).toHaveAttribute("aria-disabled", "true");
    const disabledReason = healthStatus.getByText(
      "Resume sends is unavailable until the sending runtime is deployed. Nothing has been changed.",
    );
    const disabledReasonId = await disabledReason.getAttribute("id");
    expect(disabledReasonId).not.toBeNull();
    await expect(resumeSends).toHaveAttribute(
      "aria-describedby",
      disabledReasonId!,
    );
    await resumeSends.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "snd19-health-progress-320-reduced-motion-axe",
    });
  });

  test("refreshes Members from real send, final-step and reply reducers and retains those states on reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const completedName = "Synthetic observation completion";
    const repliedName = "Synthetic observation reply";
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [
        { name: completedName, status: "enrolled" },
        { name: repliedName, status: "enrolled" },
      ],
      { launched: true },
    );
    const completedId = fixture.membershipIds[0]!;
    const repliedId = fixture.membershipIds[1]!;
    await seedMemberSendingEnrollments(fixture.roleId, [
      { membershipId: completedId, state: "active" },
      { membershipId: repliedId, state: "active" },
    ]);
    await seedMemberSendingObservationEvidence(fixture.roleId);
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/outreach?context=observations`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const completed = card.getByRole("row").filter({ hasText: completedName });
    const replied = card.getByRole("row").filter({ hasText: repliedName });
    await expect(
      card.getByText("2 in sequence", { exact: true }),
    ).toBeVisible();
    for (const row of [completed, replied]) {
      await expect(row.getByText("In sequence", { exact: true })).toBeVisible();
      await expect(row).toContainText("Step 1 of 2");
    }

    // No navigation or manual Refresh: advancing the stable Sending card's
    // polling must load the actual reducers' new rows. The clock advances polling,
    // not provider time or the database's sending schedule.
    await applySyntheticMemberSendingObservation(
      fixture.roleId,
      completedId,
      "first_send",
    );
    await applySyntheticMemberSendingObservation(
      fixture.roleId,
      repliedId,
      "first_send",
    );
    await page.clock.runFor(60_000);
    // SS31 describes the last proven logical slot, not the next unsent one:
    // “step 2 of 3” accompanies “next: step 3”. Only step 1 was confirmed here.
    // The pre-send display also clamps to 1; neither state proves final send.
    for (const row of [completed, replied]) {
      await expect(row.getByText("In sequence", { exact: true })).toBeVisible();
      await expect(row).toContainText("Step 1 of 2");
      await expect(row).not.toContainText("Step 2 of 2");
      await expect(row).not.toContainText("Completed · no response");
      await expect(
        row.getByRole("button", { name: "Stop", exact: true }),
      ).toBeVisible();
    }
    await expect(
      card.getByText("2 in sequence", { exact: true }),
    ).toBeVisible();
    await page.reload();
    for (const row of [completed, replied]) {
      await expect(row.getByText("In sequence", { exact: true })).toBeVisible();
      await expect(row).toContainText("Step 1 of 2");
      await expect(row).not.toContainText("Step 2 of 2");
      await expect(row).not.toContainText("Completed · no response");
      await expect(
        row.getByRole("button", { name: "Stop", exact: true }),
      ).toBeVisible();
    }
    await expect(
      card.getByText("2 in sequence", { exact: true }),
    ).toBeVisible();

    await applySyntheticMemberSendingObservation(
      fixture.roleId,
      completedId,
      "final_send",
    );
    await applySyntheticMemberSendingObservation(
      fixture.roleId,
      repliedId,
      "reply",
    );
    await page.clock.runFor(60_000);
    await expect(completed).toContainText("Completed · no response");
    await expect(
      completed.getByText("In sequence", { exact: true }),
    ).toHaveCount(0);
    await expect(completed).not.toContainText("Step 1 of 2");
    await expect(completed.getByRole("button")).toHaveCount(0);
    await expect(replied.getByText("Stopping…", { exact: true })).toBeVisible();
    await expect(replied.getByRole("button")).toHaveCount(0);
    // A recorded reply is not proof that Instantly has stopped its remaining
    // follow-up. Settle the queued Stop through its protected readback port.
    await confirmSyntheticMemberReplyStop(fixture.roleId, repliedId);
    // Provider Stop is settled, but this fixture has not classified the reply.
    // Keep that distinction visible through refresh and reload.
    await page.clock.runFor(60_000);
    await expect(
      replied.getByText("Processing reply", { exact: true }),
    ).toBeVisible();
    await expect(replied).toContainText(
      englishMessages.Product.Outreach.sending.memberRows.reply.triagePending,
    );
    await expect(completed.getByRole("button")).toHaveCount(0);
    await expect(replied.getByRole("button")).toHaveCount(0);
    await expect(
      card.getByText("1 no response", { exact: true }),
    ).toBeVisible();
    await expect(card.getByText("1 replied", { exact: true })).toBeVisible();
    await expect(card.getByText("2 in sequence", { exact: true })).toHaveCount(
      0,
    );
    await expect(page).toHaveURL(
      `/roles/${fixture.roleId}/outreach?context=observations`,
    );
    await page.reload();
    await expect(completed).toContainText("Completed · no response");
    await expect(
      completed.getByText("In sequence", { exact: true }),
    ).toHaveCount(0);
    await expect(completed).not.toContainText("Step 1 of 2");
    await expect(completed.getByRole("button")).toHaveCount(0);
    await expect(
      replied.getByText("Processing reply", { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("1 no response", { exact: true }),
    ).toBeVisible();
    await expect(card.getByText("1 replied", { exact: true })).toBeVisible();
    await testInfo.attach("synthetic-observation-driven-members", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // A reply received after all outbound steps still changes the visible
    // disposition; historical completion must not keep claiming no response.
    await applySyntheticMemberSendingObservation(
      fixture.roleId,
      completedId,
      "reply",
    );
    await page.clock.runFor(60_000);
    await expect(
      completed.getByText("Processing reply", { exact: true }),
    ).toBeVisible();
    await expect(completed).toContainText(
      englishMessages.Product.Outreach.sending.memberRows.reply.triagePending,
    );
    await expect(completed.getByRole("button")).toHaveCount(0);
    await expect(card.getByText("2 replied", { exact: true })).toBeVisible();
    await expect(card.getByText("1 no response", { exact: true })).toHaveCount(
      0,
    );
    await page.reload();
    await expect(
      completed.getByText("Processing reply", { exact: true }),
    ).toBeVisible();
    await expect(card.getByText("2 replied", { exact: true })).toBeVisible();
    await expect(card.getByText("1 no response", { exact: true })).toHaveCount(
      0,
    );
    await testInfo.attach("synthetic-late-reply-members", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  });

  test("refreshes pending members without changing page/focus/disclosures and pauses behind the History sheet", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic pending person", status: "pending_enrichment" }],
      { sending: "order_failed_cpl" },
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/outreach?context=polling`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await expect(
      card.getByText(members.status.stillFinding, { exact: true }),
    ).toBeVisible();
    const disclosure = card.getByRole("button", {
      name: members.batches,
      exact: true,
    });
    await disclosure.click();
    await page
      .getByRole("button", { name: sequence.toggle, exact: true })
      .click();
    await page
      .getByRole("button", { name: sequence.history.open, exact: true })
      .click();
    const history = page.getByRole("dialog", {
      name: sequence.history.title,
      exact: true,
    });
    await expect(history).toBeVisible();
    await settlePendingMembers(fixture.roleId);
    await page.clock.runFor(20_000);
    await expect(
      card.getByText(members.status.stillFinding, { exact: true }),
    ).toBeVisible();
    await history
      .getByRole("button", { name: sequence.history.close, exact: true })
      .click();
    await disclosure.focus();
    await page.clock.runFor(20_000);
    await expect(
      card
        .getByRole("table")
        .getByText(members.status.linkedinOnly, { exact: true }),
    ).toBeVisible();
    await expect(disclosure).toBeFocused();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(page).toHaveURL(
      `/roles/${fixture.roleId}/outreach?context=polling`,
    );
    let refreshes = 0;
    page.on("request", (request) => {
      if (
        request.headers().rsc === "1" &&
        new URL(request.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/outreach`,
        )
      )
        refreshes += 1;
    });
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(0);
  });

  test("keeps a launched sequence readable with its sender closing and threaded follow-up", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic launched preview candidate", status: "enrolled" }],
      { launched: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await page
      .getByRole("button", { name: sequence.toggle, exact: true })
      .click();
    const preview = page.getByRole("region", {
      name: sequence.preview.title,
      exact: true,
    });
    await expect(preview).toBeVisible();
    await expect(preview.getByRole("article")).toHaveCount(2);
    await expect(
      preview.getByRole("region", { name: "Step 1 message", exact: true }),
    ).toHaveText("Someone else wrote this.");
    await expect(
      preview.getByRole("region", { name: "Step 2 message", exact: true }),
    ).toHaveText("And this.");
    await expect(preview.getByText("theirs", { exact: true })).toBeVisible();
    await expect(
      preview.getByText("Re: theirs", { exact: true }),
    ).toBeVisible();
    await preview
      .getByRole("button", { name: "Priya Nair · Talent Partner", exact: true })
      .click();
    await expect(preview.getByText("Priya Nair", { exact: true })).toHaveCount(
      2,
    );
    await expect(
      preview.getByText(`Talent Partner @ ${fixture.companyName}`, {
        exact: true,
      }),
    ).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: sequence.history.open, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("form", { name: sequence.editor.formLabel, exact: true }),
    ).toHaveCount(0);
    await expect(preview.getByRole("textbox")).toHaveCount(0);
    await expect(preview.getByText(sequence.preview.unsavedMarker)).toHaveCount(
      0,
    );
    await testInfo.attach("synthetic-launched-sequence-preview", {
      body: await preview.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  });

  test("pauses background refresh while editing a paused campaign and preserves unsaved copy", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [{ name: "Synthetic paused candidate", status: "enrolled" }],
      { launched: true, paused: true },
    );
    await page.clock.install();
    await page.goto(
      `/roles/${fixture.roleId}/outreach?context=sending-polling`,
    );
    const toggle = page.getByRole("button", {
      name: sequence.toggle,
      exact: true,
    });
    if ((await toggle.getAttribute("aria-expanded")) === "false")
      await toggle.click();
    const subject = page.getByRole("textbox", {
      name: sequence.editor.subjectLabel,
      exact: true,
    });
    await subject.fill("Unsaved synthetic subject");
    await expect(
      page.getByText(sequence.editor.unsaved, { exact: true }),
    ).toBeVisible();
    await expect(page.locator('[data-outreach-dirty="true"]')).toHaveCount(1);
    let refreshes = 0;
    const requests: OutreachRscRequest[] = [];
    page.on("request", (request) => {
      const evidence = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/outreach`,
      );
      if (evidence === null) return;
      if (requests.length < 20) requests.push(evidence);
      if (evidence.kind === "refresh") refreshes += 1;
    });
    await page.clock.runFor(60_000);
    expect(refreshes, JSON.stringify(requests)).toBe(0);
    await expect(subject).toHaveValue("Unsaved synthetic subject");
    await expect(subject).toBeFocused();
    await toggle.click();
    await expect(subject).not.toBeVisible();
    await expect(page.locator('[data-outreach-dirty="true"]')).toHaveCount(1);
    await page.clock.runFor(60_000);
    expect(refreshes, JSON.stringify(requests)).toBe(0);
    await toggle.click();
    await expect(subject).toHaveValue("Unsaved synthetic subject");
    await expect(page).toHaveURL(
      `/roles/${fixture.roleId}/outreach?context=sending-polling`,
    );
    await testInfo.attach("synthetic-unsaved-sequence-after-reopening", {
      body: await page
        .getByRole("form", { name: sequence.editor.formLabel, exact: true })
        .screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  });

  test("keeps the Members table readable and contained at 320/768/1440px in both themes and enlarged text", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [
        {
          name: "Synthetic candidate with a deliberately long name to verify wrapping",
          status: "pending_enrichment",
        },
        { name: "Synthetic LinkedIn-only person", status: "linkedin_only" },
        { name: "Synthetic blocked person", status: "blocked" },
      ],
      { excludedName: "Synthetic excluded candidate with another long name" },
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await expect(card.getByRole("table")).toBeVisible();
    await card
      .getByRole("button", { name: members.batches, exact: true })
      .click();
    for (const width of [320, 768, 1440])
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate((value) => {
          document.documentElement.classList.toggle("dark", value === "dark");
          document.documentElement.classList.toggle("light", value === "light");
        }, theme);
        for (const scale of [1, 2]) {
          await page.evaluate((value) => {
            document.documentElement.style.fontSize = `${16 * value}px`;
          }, scale);
          await expect
            .poll(() =>
              card.evaluate(
                (element) => element.scrollWidth <= element.clientWidth + 1,
              ),
            )
            .toBe(true);
          const overflow = await card.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            return Array.from(
              element.querySelectorAll<HTMLElement>(
                'button, a, [data-slot="badge"], th, td, td span:not(.sr-only), p',
              ),
            )
              .filter((child) => {
                if (child.getClientRects().length === 0) return false;
                const header = child.closest("thead");
                if (
                  header !== null &&
                  getComputedStyle(header).position === "absolute"
                )
                  return false;
                const rect = child.getBoundingClientRect();
                return (
                  rect.left < bounds.left - 1 ||
                  rect.right > bounds.right + 1 ||
                  child.scrollWidth > child.clientWidth + 1
                );
              })
              .map((child) => ({
                tag: child.tagName,
                text: child.textContent,
                clientWidth: child.clientWidth,
                scrollWidth: child.scrollWidth,
                left: child.getBoundingClientRect().left,
                right: child.getBoundingClientRect().right,
                cardLeft: bounds.left,
                cardRight: bounds.right,
              }));
          });
          expect(overflow, `${width}px ${theme} text ${scale}`).toEqual([]);
          await testInfo.attach(`members-${width}-${theme}-text-${scale}`, {
            body: await card.screenshot({ animations: "disabled" }),
            contentType: "image/png",
          });
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "16px";
        });
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          include: '[data-testid="members-card"]',
          attachmentName: `members-${width}-${theme}-axe`,
        });
      }

    // A sidebar can leave a narrow card even in a wide window. Members must
    // use readable stacked rows instead of squeezing four desktop columns.
    await page.setViewportSize({ width: 768, height: 1000 });
    await page.evaluate(() => {
      document.documentElement.classList.remove("dark");
      document.documentElement.classList.add("light");
      document.documentElement.style.fontSize = "32px";
    });
    await card.evaluate((element) => {
      element.style.width = "100%";
      element.style.maxWidth = "405px";
    });
    const cardWidth = await card.evaluate(
      (element) => element.getBoundingClientRect().width,
    );
    expect(cardWidth).toBeGreaterThan(0);
    expect(cardWidth).toBeLessThanOrEqual(405);
    const caption = card.getByText(members.noVerifiedEmail, { exact: true });
    await expect(caption).toBeVisible();
    const metrics = await caption.evaluate((element) => {
      const cell = element.closest("td");
      if (cell === null) throw new Error("Status caption has no table cell");
      const bounds = cell.getBoundingClientRect();
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(element);
      return {
        readableCell: bounds.width >= 405 * 0.6,
        captionFits:
          element.scrollWidth <= element.clientWidth + 1 &&
          element.getBoundingClientRect().left >= bounds.left - 1 &&
          element.getBoundingClientRect().right <= bounds.right + 1,
        textLinesFit: Array.from(range.getClientRects()).every(
          (line) =>
            line.left >= bounds.left - 1 && line.right <= bounds.right + 1,
        ),
      };
    });
    expect(metrics).toEqual({
      readableCell: true,
      captionFits: true,
      textLinesFit: true,
    });
    await testInfo.attach("members-narrow-status-cell-200", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Keep action labels inside their controls when enlarged text meets the
    // card's nested padding, including the smaller latest-batch summary.
    await card.evaluate((element) => {
      element.style.maxWidth = "224px";
    });
    for (const name of [members.refresh, members.dismissBatch]) {
      const button = card.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      const actionFits = await button.evaluate((element) => {
        const parent = element.parentElement;
        if (parent === null) throw new Error("Member action has no container");
        const bounds = element.getBoundingClientRect();
        const parentBounds = parent.getBoundingClientRect();
        const label = element.querySelector("span");
        if (label === null)
          throw new Error("Member action has no visible label");
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(label);
        return {
          buttonFits:
            bounds.left >= parentBounds.left - 1 &&
            bounds.right <= parentBounds.right + 1 &&
            element.scrollWidth <= element.clientWidth + 1,
          textLinesFit: Array.from(range.getClientRects()).every(
            (line) =>
              line.left >= bounds.left - 1 &&
              line.right <= bounds.right + 1 &&
              line.top >= bounds.top - 1 &&
              line.bottom <= bounds.bottom + 1,
          ),
        };
      });
      expect(actionFits, name).toEqual({
        buttonFits: true,
        textLinesFit: true,
      });
    }
    await testInfo.attach("members-narrow-actions-200", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
  });
});
