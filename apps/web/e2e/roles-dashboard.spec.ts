import { createHash, randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { readStoredCompanyDataUsePolicies } from "./company-data-use-policy-fixture";
import { expectHydrated } from "./hydration";
import { roleOverview, waitForLandmark, workspaceMain } from "./landmarks";
import {
  createRoleBrainReviewFixture,
  createRoleBrainWeeklyDiffFixture,
  createRolesDashboardFixture,
  readCreatedDraftRoleEvidence,
  readCompanySuppressionCount,
  readInlineCompanyDraftEvidence,
  readRoleIntakeArtifactCounts,
} from "./roles-dashboard-fixture";

const roles = englishMessages.Product.Roles;
const role = englishMessages.Product.Role;
const common = englishMessages.Product.Common;
const notFoundCopy = englishMessages.AppState.notFound;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

async function submitServerAction(page: Page, button: Locator): Promise<void> {
  const responsePromise = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === "POST" && "next-action" in request.headers();
  });
  await button.click();
  const response = await responsePromise;
  expect(response.ok()).toBe(true);
}

async function expectRoleDependencies(
  page: Page,
  input: Readonly<{
    companySlug: string;
    hasJobDescription: boolean;
    roleId: string;
  }>,
): Promise<void> {
  await expect(
    page.getByText(role.overview.companyBrain.ready, { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(role.overview.companyBrain.unavailableSummary),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: role.overview.companyBrain.view }),
  ).toHaveAttribute("href", `/companies/${input.companySlug}`);

  const checklist = page.getByRole("region", {
    name: role.overview.checklist.title,
  });
  await expect(checklist.getByRole("listitem")).toHaveCount(3);
  for (const [item, state] of [
    [
      role.overview.checklist.items.jobDescription,
      input.hasJobDescription
        ? role.overview.checklist.complete
        : role.overview.checklist.incomplete,
    ],
    [
      role.overview.checklist.items.slackChannel,
      role.overview.checklist.incomplete,
    ],
    [
      role.overview.checklist.items.warmedInbox,
      role.overview.checklist.incomplete,
    ],
  ]) {
    await expect(
      checklist.getByRole("listitem", {
        name: `${item}: ${state}`,
      }),
    ).toBeVisible();
  }
  await expect(checklist.getByRole("button")).toHaveCount(0);
  await expect(checklist.getByRole("link")).toHaveCount(0);

  await expect(
    page.getByRole("link", { name: role.header.tabs.overview }),
  ).toHaveAttribute("href", `/roles/${input.roleId}`);
  for (const tab of [
    role.header.tabs.sourcing,
    role.header.tabs.candidates,
    role.header.tabs.outreach,
  ]) {
    const lockedTab = page.getByRole("button", { name: tab });
    await expect(lockedTab).toBeDisabled();
    await expect(lockedTab).toHaveAccessibleDescription(
      role.header.gate.brainNotApproved,
    );
  }
}

test.describe("live Roles register", () => {
  test("loads Active by default and preserves route-backed lifecycle navigation", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });

    const response = await page.goto("/roles");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL("/roles");
    await expect(
      page.getByRole("tab", { name: `Active ${fixture.counts.active}` }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("link", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.pausedRoleTitle }),
    ).toBeVisible();
    await expect(page.getByText(fixture.draftRoleTitle)).toBeHidden();

    await page
      .getByRole("tab", { name: `Draft ${fixture.counts.draft}` })
      .click();
    await expect(page).toHaveURL("/roles?status=draft");
    await expect(
      page.getByRole("link", { name: fixture.draftRoleTitle }),
    ).toBeVisible();
    await expect(page.getByText(fixture.activeRoleTitle)).toBeHidden();

    await page
      .getByRole("tab", { name: `Archived ${fixture.counts.archived}` })
      .click();
    await expect(page).toHaveURL("/roles?status=archived");
    await expect(
      page.getByRole("link", { name: fixture.archivedRoleTitle }),
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL("/roles?status=draft");
    await page.reload();
    await expect(
      page.getByRole("link", { name: fixture.draftRoleTitle }),
    ).toBeVisible();
    await page.getByRole("link", { name: fixture.draftRoleTitle }).click();
    await expect(page).toHaveURL(`/roles/${fixture.draftRoleId}`);
    // `toHaveURL` resolves before the route's markup is in the page, and a
    // client-side navigation streams exactly as `page.goto` does, so the
    // landmark is waited for before anything is read. See `landmarks.ts`.
    const overview = await waitForLandmark(roleOverview(page));
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();
    await expect(
      overview.getByText(role.overview.properties.fields.clientReview, {
        exact: true,
      }),
    ).toHaveCount(0);
  });

  test("renders event-derived health and opens the persisted Role from its row", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.goto("/roles");
    const roleRow = page
      .getByRole("link", { name: fixture.activeRoleTitle })
      .locator("xpath=ancestor::tr");

    await expect(
      roleRow.getByText(
        `${fixture.health.approvedThisWeek} / ${fixture.health.weeklyTarget} approved this week`,
      ),
    ).toBeVisible();
    await expect(
      roleRow.getByText(`${fixture.health.totalSubmitted} submitted total`),
    ).toBeVisible();
    const pendingAgeUnit =
      fixture.health.oldestPendingBusinessDays === 1
        ? "business day"
        : "business days";
    await expect(
      roleRow.getByText(
        `${fixture.health.pendingCount} pending · oldest ${fixture.health.oldestPendingBusinessDays} ${pendingAgeUnit}`,
      ),
    ).toBeVisible();
    await expect(
      roleRow.getByText(roles.table.activity.unavailable, { exact: true }),
    ).toHaveCount(0);
    await expect(roleRow.getByText("0 / 0", { exact: true })).toBeVisible();

    await roleRow.getByText(roles.table.health.submittedInstruction).click();
    await expect(page).toHaveURL(`/roles/${fixture.activeRoleId}`);
    await expect(
      page.getByRole("heading", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.companyName }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);
    await expect(
      page
        .getByText(role.overview.properties.fields.company, { exact: true })
        .locator("xpath=ancestor::dl"),
    ).toContainText(fixture.companyName);
    await expect(page.getByText("warp.dev/careers/sr-sdr")).toHaveCount(0);
    const hiringManager = page
      .getByText(role.overview.properties.fields.hiringManager, { exact: true })
      .locator("xpath=ancestor::dl");
    await expect(hiringManager).toContainText(
      role.overview.properties.notProvided,
    );
    await expect(hiringManager.getByRole("button")).toHaveCount(1);
    await expect(
      hiringManager.getByRole("button", {
        name: role.overview.properties.editProperty.replace(
          "{label}",
          role.overview.properties.fields.hiringManager,
        ),
      }),
    ).toBeVisible();
    await expect(page.getByText("#warp-recruiting")).toHaveCount(0);
    await expectRoleDependencies(page, {
      companySlug: fixture.companySlug,
      hasJobDescription: false,
      roleId: fixture.activeRoleId,
    });

    await page.setViewportSize({ width: 320, height: 800 });
    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "role-readiness-fallback-mobile-axe-results",
      page,
      testInfo,
    });

    await page.goto(`/roles/${fixture.activeRoleId}/review`);
    // The Sourcing tab may pin its step into the address bar once it loads.
    await expect(page).toHaveURL(
      new RegExp(
        `/roles/${fixture.activeRoleId}/sourcing(?:\\?step=(?:setup|review))?$`,
        "u",
      ),
    );
    // D19: a bookmark into the old review screen lands on the Sourcing tab,
    // and the old run in its address is dropped.
    const bookmarkedRun = randomUUID();
    const legacyReviewRoute = `/roles/${fixture.activeRoleId}/review`;
    await page.goto(
      `${legacyReviewRoute}?${new URLSearchParams({ run: bookmarkedRun, pass: "pending" })}`,
    );
    await expect(page).toHaveURL(
      new RegExp(
        `/roles/${fixture.activeRoleId}/sourcing(?:\\?step=(?:setup|review))?$`,
        "u",
      ),
    );
    await expect(page.getByText("Warp · Sr SDR")).toHaveCount(0);
  });

  test("persists pasted and uploaded transcript versions through the private intake boundary", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);

    const overview = await waitForLandmark(roleOverview(page));
    const transcriptCard = overview
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.transcript.liveDescription });
    await expect(transcriptCard).toBeVisible();
    await transcriptCard
      .getByLabel(role.overview.transcript.pasteLabel)
      .fill(
        "Manager: This synthetic role is remote in Canada.\nCandidate: I can work Eastern hours.",
      );
    await submitServerAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.savePaste,
      }),
    );

    const firstVersion = transcriptCard.getByText(/Version 1/u);
    await expect(firstVersion).toBeVisible();
    await firstVersion.click();
    await expect(
      transcriptCard.getByText("This synthetic role is remote in Canada."),
    ).toBeVisible();
    await expect(
      transcriptCard.getByText("I can work Eastern hours."),
    ).toBeVisible();

    await transcriptCard
      .getByRole("tab", { name: role.overview.transcript.methods.upload })
      .click();
    await transcriptCard
      .getByLabel(role.overview.transcript.uploadLabel)
      .setInputFiles({
        buffer: Buffer.from(
          "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Manager>Canada is required\n\n00:00:04.000 --> 00:00:06.000\n<v Candidate>Understood",
          "utf8",
        ),
        mimeType: "text/vtt",
        name: "synthetic-intake.vtt",
      });
    await submitServerAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.saveUpload,
      }),
    );

    await expect(transcriptCard.getByText(/Version 2/u)).toBeVisible();
    await page.reload();
    await expect(transcriptCard.getByText(/Version 1/u)).toBeVisible();
    const secondVersion = transcriptCard.getByText(/Version 2/u);
    await expect(secondVersion).toBeVisible();
    await secondVersion.click();
    await expect(transcriptCard.getByText("Canada is required")).toBeVisible();
    await expect(transcriptCard.getByText("0:01")).toBeVisible();

    await transcriptCard
      .getByRole("tab", { name: role.overview.transcript.methods.upload })
      .click();
    await transcriptCard
      .getByLabel(role.overview.transcript.uploadLabel)
      .setInputFiles({
        buffer: Buffer.from("not a supported transcript", "utf8"),
        mimeType: "application/pdf",
        name: "synthetic-intake.pdf",
      });
    await submitServerAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.saveUpload,
      }),
    );
    await expect(
      transcriptCard.getByText(
        role.overview.transcript.errors.unsupported_file,
      ),
    ).toBeVisible();

    await page.setViewportSize({ width: 320, height: 800 });
    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "role-transcript-intake-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("round-trips text and Markdown transcript uploads after reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);
    const overview = await waitForLandmark(roleOverview(page));
    const transcriptCard = overview
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.transcript.liveDescription });
    const uploads = [
      {
        content: "Manager: Plain text round trip",
        mimeType: "text/plain",
        name: "synthetic-intake.txt",
        version: 1,
      },
      {
        content: "Manager: Markdown round trip",
        mimeType: "text/markdown",
        name: "synthetic-intake.md",
        version: 2,
      },
    ] as const;

    for (const upload of uploads) {
      await transcriptCard
        .getByRole("tab", { name: role.overview.transcript.methods.upload })
        .click();
      await transcriptCard
        .getByLabel(role.overview.transcript.uploadLabel)
        .setInputFiles({
          buffer: Buffer.from(upload.content, "utf8"),
          mimeType: upload.mimeType,
          name: upload.name,
        });
      await submitServerAction(
        page,
        transcriptCard.getByRole("button", {
          name: role.overview.transcript.saveUpload,
        }),
      );
      await expect(
        transcriptCard.getByText(new RegExp(`Version ${upload.version}`, "u")),
      ).toBeVisible();
    }

    await page.reload();
    for (const upload of uploads) {
      const version = transcriptCard.getByText(
        new RegExp(`Version ${upload.version}`, "u"),
      );
      await expect(version).toBeVisible();
      await version.click();
      await expect(
        transcriptCard.getByText(upload.content.replace("Manager: ", "")),
      ).toBeVisible();
    }
  });

  test("recovers superseded Role Brain extraction without a live OpenAI call", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);

    const overview = await waitForLandmark(roleOverview(page));
    const transcriptCard = overview
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.transcript.liveDescription });
    await transcriptCard
      .getByLabel(role.overview.transcript.pasteLabel)
      .fill(
        "Manager: Distributed systems experience is required.\nManager: Salary was not discussed.",
      );
    await submitServerAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.savePaste,
      }),
    );

    const brainCard = roleOverview(page)
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.brain.title });
    await submitServerAction(
      page,
      brainCard.getByRole("button", {
        name: role.overview.brain.generation.extract,
      }),
    );
    await expect(
      brainCard.getByText(role.overview.brain.generation.processingTitle),
    ).toBeVisible();
    await page.reload();
    await expect(
      brainCard.getByText(role.overview.brain.generation.processingTitle),
    ).toBeVisible();

    await transcriptCard
      .getByRole("tab", { name: role.overview.transcript.methods.upload })
      .click();
    await transcriptCard
      .getByLabel(role.overview.transcript.uploadLabel)
      .setInputFiles({
        buffer: Buffer.from(
          "Manager: Distributed systems and incident response are required.",
          "utf8",
        ),
        mimeType: "text/markdown",
        name: "recovery-transcript.md",
      });
    await submitServerAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.saveUpload,
      }),
    );
    await expect(
      brainCard.getByText(role.overview.brain.generation.errors.superseded),
    ).toBeVisible();
    await submitServerAction(
      page,
      brainCard.getByRole("button", {
        name: role.overview.brain.generation.retry,
      }),
    );
    await expect(
      brainCard.getByText(role.overview.brain.generation.processingTitle),
    ).toBeVisible();

    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoAccessibilityViolations({
      attachmentName: "role-brain-generation-pending-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("edits, approves, unlocks, and relocks the exact Role Brain version", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await createRoleBrainReviewFixture({
      memberId: syntheticSession.ids.memberId,
      roleId: fixture.draftRoleId,
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);
    await waitForLandmark(roleOverview(page));

    const brainCard = roleOverview(page)
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.brain.title });
    await expect(
      brainCard.getByText(
        role.overview.brain.draftVersionBadge.replace("{version, number}", "1"),
      ),
    ).toBeVisible();
    for (const tab of [
      role.header.tabs.sourcing,
      role.header.tabs.candidates,
      role.header.tabs.outreach,
    ]) {
      await expect(page.getByRole("button", { name: tab })).toBeDisabled();
    }

    await brainCard
      .getByRole("button", {
        name: role.overview.brain.editSection.replace(
          "{section}",
          role.overview.brain.sections.must_have,
        ),
      })
      .click();
    const editDialog = page.getByRole("dialog", {
      name: role.overview.brain.review.editDialog.title.replace(
        "{section}",
        role.overview.brain.sections.must_have,
      ),
    });
    await editDialog
      .getByLabel(
        role.overview.brain.review.editDialog.itemLabel.replace(
          "{number, number}",
          "1",
        ),
        { exact: true },
      )
      .fill("Distributed data systems experience");
    await submitServerAction(
      page,
      editDialog.getByRole("button", {
        name: role.overview.brain.saveSection,
      }),
    );
    await expect(
      brainCard.getByText("Distributed data systems experience"),
    ).toBeVisible();
    await expect(brainCard.getByText("Draft (v2)")).toBeVisible();

    await brainCard
      .getByRole("button", { name: role.overview.brain.approve })
      .click();
    const approvalDialog = page.getByRole("dialog", {
      name: role.overview.brain.approvalDialog.title,
    });
    await submitServerAction(
      page,
      approvalDialog.getByRole("button", {
        name: role.overview.brain.approvalDialog.confirm,
      }),
    );
    await expect(brainCard.getByText("Approved (v2)")).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: role.header.tabs.sourcing }),
    ).toHaveAttribute("href", `/roles/${fixture.draftRoleId}/sourcing`);

    await brainCard
      .getByRole("button", {
        name: role.overview.brain.editSection.replace(
          "{section}",
          role.overview.brain.sections.must_have,
        ),
      })
      .click();
    const secondEdit = page.getByRole("dialog", {
      name: role.overview.brain.review.editDialog.title.replace(
        "{section}",
        role.overview.brain.sections.must_have,
      ),
    });
    await secondEdit
      .getByLabel(
        role.overview.brain.review.editDialog.itemLabel.replace(
          "{number, number}",
          "1",
        ),
        { exact: true },
      )
      .fill("Distributed systems and data infrastructure experience");
    await submitServerAction(
      page,
      secondEdit.getByRole("button", {
        name: role.overview.brain.saveSection,
      }),
    );
    await expect(brainCard.getByText("Draft (v3)")).toBeVisible();
    await expect(
      page.getByRole("button", { name: role.header.tabs.sourcing }),
    ).toBeDisabled();

    await page.setViewportSize({ width: 320, height: 800 });
    await expect(page).toHaveTitle(englishMessages.App.name);
    await expectNoAccessibilityViolations({
      attachmentName: "role-brain-review-relocked-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("reviews synthetic weekly transcript changes and relocks the resulting draft", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await createRoleBrainWeeklyDiffFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
      roleId: fixture.draftRoleId,
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);

    const overview = await waitForLandmark(roleOverview(page));
    const transcriptCard = overview
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.transcript.liveDescription });
    await expect(
      transcriptCard.getByText(role.overview.transcript.kinds.weekly_sync),
    ).toBeVisible();

    const brainCard = roleOverview(page)
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.brain.title });
    await expect(brainCard.getByText("Approved (v1)")).toBeVisible();
    await expect(
      brainCard.getByRole("heading", {
        name: role.overview.brain.diff.title,
      }),
    ).toBeVisible();

    const changedProposal = brainCard.getByRole("listitem").filter({
      hasText: "Distributed systems and data infrastructure experience",
    });
    await submitServerAction(
      page,
      changedProposal.getByRole("button", {
        name: role.overview.brain.diff.accept,
      }),
    );
    await expect(
      changedProposal.getByText(role.overview.brain.diff.decisions.accepted),
    ).toBeVisible();

    const removedProposal = brainCard
      .getByRole("listitem")
      .filter({ hasText: "Go experience" });
    await submitServerAction(
      page,
      removedProposal.getByRole("button", {
        name: role.overview.brain.diff.accept,
      }),
    );
    await expect(
      removedProposal.getByText(role.overview.brain.diff.decisions.accepted),
    ).toBeVisible();

    const addedProposal = brainCard
      .getByRole("listitem")
      .filter({ hasText: "Flexible hours" });
    await submitServerAction(
      page,
      addedProposal.getByRole("button", {
        name: role.overview.brain.diff.reject,
      }),
    );
    await expect(
      addedProposal.getByText(role.overview.brain.diff.decisions.rejected),
    ).toBeVisible();

    await submitServerAction(
      page,
      brainCard.getByRole("button", { name: role.overview.brain.diff.apply }),
    );
    await expect(brainCard.getByText("Draft (v2)")).toBeVisible();
    await expect(
      brainCard.getByText(
        "Distributed systems and data infrastructure experience",
      ),
    ).toBeVisible();
    await expect(brainCard.getByText("Flexible hours")).toHaveCount(0);
    await expect(brainCard.getByText("Go experience")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: role.header.tabs.sourcing }),
    ).toBeDisabled();

    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoAccessibilityViolations({
      attachmentName: "role-brain-weekly-diff-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("applies a no-change weekly comparison without creating or relocking a Brain version", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await createRoleBrainWeeklyDiffFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
      roleId: fixture.draftRoleId,
      state: "no_changes",
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);
    await waitForLandmark(roleOverview(page));

    const brainCard = roleOverview(page)
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.brain.title });
    await expect(brainCard.getByText("Approved (v1)")).toBeVisible();
    await expect(
      brainCard.getByText(role.overview.brain.diff.noChanges),
    ).toBeVisible();
    await submitServerAction(
      page,
      brainCard.getByRole("button", { name: role.overview.brain.diff.apply }),
    );
    await expect(brainCard.getByText("Approved (v1)")).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: role.header.tabs.sourcing }),
    ).toHaveAttribute("href", `/roles/${fixture.draftRoleId}/sourcing`);
  });

  test("renders controlled failed and stale weekly comparison states", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await createRoleBrainWeeklyDiffFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
      roleId: fixture.draftRoleId,
      state: "failed",
    });
    await page.goto(`/roles/${fixture.draftRoleId}`);
    const failedOverview = await waitForLandmark(roleOverview(page));
    await expect(
      failedOverview.getByText(role.overview.brain.diff.failedTitle),
    ).toBeVisible();
    await expect(
      failedOverview.getByText(
        role.overview.brain.diff.providerErrors.rateLimited,
      ),
    ).toBeVisible();
    await submitServerAction(
      page,
      page.getByRole("button", {
        name: role.overview.brain.diff.recovery.retry,
      }),
    );
    await expect(
      page.getByText(role.overview.brain.diff.processingTitle),
    ).toBeVisible();

    const staleFixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await createRoleBrainWeeklyDiffFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
      roleId: staleFixture.draftRoleId,
      state: "stale",
    });
    await page.goto(`/roles/${staleFixture.draftRoleId}`);
    const staleOverview = await waitForLandmark(roleOverview(page));
    await expect(
      staleOverview.getByText(role.overview.brain.diff.staleTitle),
    ).toBeVisible();
    await expect(
      staleOverview.getByText(role.overview.brain.diff.staleDescription),
    ).toBeVisible();
    await expect(
      page.getByText(role.overview.brain.diff.recovery.obsoleteBase),
    ).toBeVisible();
    await submitServerAction(
      page,
      page.getByRole("button", {
        name: role.overview.brain.diff.compare,
      }),
    );
    await expect(
      page.getByText(role.overview.brain.diff.processingTitle),
    ).toBeVisible();

    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoAccessibilityViolations({
      attachmentName: "role-brain-diff-recovery-mobile-axe-results",
      page,
      testInfo,
    });
  });

  test("falls back from an unsafe JD URL, creates one atomic Draft, and reopens it safely", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 800 });
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    const suffix = randomUUID().slice(0, 8);
    const roleTitle = `Founding Account Executive ${suffix}`;
    const hiringManagerName = "Synthetic Hiring Manager";
    const hiringManagerEmail = `manager.${suffix}@example.test`;
    const pastedJobDescription =
      "Build a synthetic enterprise pipeline and document every handoff.";
    const schedulingUrl = `https://cal.com/provena-${suffix}/interview`;
    const weeklyApprovalTarget = 7;

    await page.goto("/roles");
    await page.getByRole("button", { name: roles.create.trigger }).click();
    const dialog = page.getByRole("dialog", { name: roles.create.title });
    await expect(dialog).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "create-role-mobile-axe-results",
      page,
      testInfo,
    });

    const companyInput = dialog.getByLabel(roles.create.company.label);
    const titleInput = dialog.getByLabel(roles.create.roleTitle.label);
    const managerNameInput = dialog.getByLabel(roles.create.managerName.label);
    const managerEmailInput = dialog.getByLabel(
      roles.create.managerEmail.label,
    );
    const pasteMode = dialog.getByRole("button", {
      name: roles.create.jd.pasteMode,
    });
    const urlMode = dialog.getByRole("button", {
      name: roles.create.jd.urlMode,
    });
    const jobDescriptionInput = dialog.getByPlaceholder(
      roles.create.jd.pastePlaceholder,
    );
    const schedulingInput = dialog.getByLabel(roles.create.scheduling.label);
    const targetInput = dialog.getByLabel(roles.create.target.label);
    const suppressionCsvInput = dialog.getByLabel(
      roles.create.suppressionCsv.label,
    );

    await expect(companyInput).toHaveValue("");
    await expect(titleInput).toHaveValue("");
    await expect(managerNameInput).toHaveValue("");
    await expect(managerEmailInput).toHaveValue("");
    await expect(jobDescriptionInput).toHaveValue("");
    await expect(pasteMode).toHaveAttribute("aria-pressed", "true");
    await expect(urlMode).toHaveAttribute("aria-pressed", "false");
    await expect(schedulingInput).toHaveValue("");
    await expect(targetInput).toHaveValue("3");
    await expect(dialog.getByLabel("Slack channel")).toHaveCount(0);
    await expect(suppressionCsvInput).toBeVisible();
    await expect(suppressionCsvInput).toBeEnabled();
    await expect(suppressionCsvInput).not.toHaveAttribute("name");
    await expect(
      dialog.getByText(roles.create.suppressionCsv.description, {
        exact: true,
      }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await expect(
      page.getByRole("option", { name: roles.create.company.add }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByPlaceholder("Paste the job description or a public URL"),
    ).toHaveCount(0);

    await dialog.getByRole("button", { name: roles.create.submit }).click();
    await expect(
      dialog.getByText(roles.create.company.required, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(roles.create.roleTitle.required, { exact: true }),
    ).toBeVisible();

    await managerEmailInput.fill("not-an-email");
    await managerEmailInput.blur();
    await schedulingInput.fill("https://example.com/interview");
    await schedulingInput.blur();
    await targetInput.fill("51");
    await targetInput.blur();
    await expect(
      dialog.getByText(roles.create.managerEmail.invalid, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(roles.create.scheduling.invalid, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(roles.create.target.invalid, { exact: true }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: common.cancel }).click();
    const discardDialog = page.getByRole("dialog", {
      name: roles.create.discard.title,
    });
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: roles.create.discard.keepEditing })
      .click();
    await expect(dialog).toBeVisible();
    await expect(managerEmailInput).toHaveValue("not-an-email");
    await expect(targetInput).toHaveValue("51");

    await dialog
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await companyInput.fill(fixture.companyName);
    const companyOption = page
      .getByRole("option")
      .filter({ hasText: fixture.companyName });
    await expect(companyOption).toHaveCount(1);
    await companyOption.click();
    await expect(companyInput).toHaveValue(fixture.companyName);

    await titleInput.fill(roleTitle);
    await managerNameInput.fill(hiringManagerName);
    await managerEmailInput.fill(hiringManagerEmail);
    await schedulingInput.fill(schedulingUrl);
    await targetInput.fill(String(weeklyApprovalTarget));

    const idempotencyKey = await dialog
      .locator('input[name="idempotencyKey"]')
      .inputValue();
    expect(idempotencyKey).toMatch(uuidPattern);
    await urlMode.click();
    const jobDescriptionUrlInput = dialog.getByPlaceholder(
      roles.create.jd.urlPlaceholder,
    );
    const blockedJobDescriptionUrl = `https://localhost/private-job-${suffix}`;
    await jobDescriptionUrlInput.fill(blockedJobDescriptionUrl);
    await dialog.getByRole("button", { name: roles.create.submit }).click();

    await expect(
      dialog.getByText(roles.create.jd.fallback.blocked, { exact: true }),
    ).toBeVisible();
    await expect(jobDescriptionInput).toBeFocused();
    await expect(jobDescriptionInput).toHaveValue("");
    await expect(urlMode).toHaveAttribute("aria-pressed", "false");
    await expect(pasteMode).toHaveAttribute("aria-pressed", "true");
    await expectNoAccessibilityViolations({
      attachmentName: "create-role-jd-fallback-mobile-axe-results",
      page,
      testInfo,
    });
    expect(
      await readRoleIntakeArtifactCounts({
        companyId: fixture.companyId,
        idempotencyKey,
        roleTitle,
      }),
    ).toEqual({
      auditEvents: 0,
      idempotencyRecords: 0,
      jobDescriptions: 0,
      roleBrains: 0,
      roles: 0,
      targetEvents: 0,
    });

    await jobDescriptionInput.fill(pastedJobDescription);

    await Promise.all([
      page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
      dialog.getByRole("button", { name: roles.create.submit }).click(),
    ]);
    const roleId = new URL(page.url()).pathname.split("/").at(-1);
    if (roleId === undefined || !uuidPattern.test(roleId)) {
      throw new Error("Create Role did not navigate to a canonical Role ID.");
    }
    await expect(page).toHaveURL(`/roles/${roleId}`);
    await expect(page.getByRole("heading", { name: roleTitle })).toBeVisible();
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();

    const evidence = await readCreatedDraftRoleEvidence(roleId);
    const jobDescription = evidence.jobDescription;
    if (jobDescription === null) {
      throw new Error("Create Role did not persist the pasted JD.");
    }
    expect(evidence.role).toEqual({
      assignedMemberId: syntheticSession.ids.memberId,
      companyId: fixture.companyId,
      createdByMemberId: syntheticSession.ids.memberId,
      currentJobDescriptionId: jobDescription.id,
      hiringManagerEmail,
      hiringManagerName,
      id: roleId,
      schedulingUrl,
      status: "draft",
      timeZone: fixture.companyTimeZone,
      title: roleTitle,
      weeklyApprovalTarget,
    });
    expect(evidence.company).toEqual({
      id: fixture.companyId,
      timeZone: fixture.companyTimeZone,
    });
    expect(evidence.target).toEqual({
      actorMemberId: syntheticSession.ids.memberId,
      newTarget: weeklyApprovalTarget,
      oldTarget: null,
      reason: "initial_role_target",
      roleId,
      sequenceNumber: 1,
    });
    expect(evidence.brain).toEqual({
      currentVersionId: null,
      id: evidence.brain.id,
      latestApprovedVersionId: null,
      roleId,
    });
    expect(evidence.brain.id).toMatch(uuidPattern);
    expect(jobDescription).toEqual({
      contentChecksum: createHash("sha256")
        .update(pastedJobDescription)
        .digest("hex"),
      createdByMemberId: syntheticSession.ids.memberId,
      effectiveText: pastedJobDescription,
      extractedText: null,
      fetchStatus: "succeeded",
      fetchedAt: jobDescription.fetchedAt,
      id: jobDescription.id,
      pastedText: pastedJobDescription,
      roleId,
      sourceKind: "pasted_text",
      sourceUrl: null,
      versionNumber: 1,
    });
    expect(jobDescription.id).toMatch(uuidPattern);
    expect(jobDescription.fetchedAt).toBeInstanceOf(Date);
    expect(evidence.audit).toEqual({
      action: "role.draft_created",
      actorKind: "member",
      afterJson: {
        companyId: fixture.companyId,
        hasPastedJobDescription: true,
        status: "draft",
        weeklyTarget: weeklyApprovalTarget,
      },
      beforeJson: null,
      correlationId: evidence.audit.correlationId,
      memberId: syntheticSession.ids.memberId,
      resourceId: roleId,
      resourceType: "role",
    });
    expect(evidence.audit.correlationId).toMatch(uuidPattern);
    expect(evidence.idempotency).toEqual({
      completedAt: evidence.idempotency.completedAt,
      idempotencyKey: evidence.idempotency.idempotencyKey,
      requestHash: evidence.idempotency.requestHash,
      resourceId: roleId,
      resourceType: "role",
      responseJson: {
        companyId: fixture.companyId,
        jobDescriptionVersionId: jobDescription.id,
        roleBrainId: evidence.brain.id,
        roleId,
      },
      scope: "role.create_draft",
      status: "completed",
    });
    expect(evidence.idempotency.completedAt).toBeInstanceOf(Date);
    expect(evidence.idempotency.idempotencyKey).toMatch(uuidPattern);
    expect(evidence.idempotency.requestHash).toMatch(/^[0-9a-f]{64}$/u);
    await page.goto("/roles?status=draft");
    await expect(page).toHaveURL("/roles?status=draft");
    const createdRoleLink = page.getByRole("link", { name: roleTitle });
    await expect(createdRoleLink).toBeVisible();
    await page.reload();
    await expect(createdRoleLink).toBeVisible();
    await createdRoleLink.click();

    await expect(page).toHaveURL(`/roles/${roleId}`);
    await expect(page.getByRole("heading", { name: roleTitle })).toBeVisible();
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.companyName }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);
    await expectRoleDependencies(page, {
      companySlug: fixture.companySlug,
      hasJobDescription: true,
      roleId,
    });
    const reloadedEvidence = await readCreatedDraftRoleEvidence(roleId);
    expect(reloadedEvidence.jobDescription).toEqual(jobDescription);
    expect(reloadedEvidence.role.currentJobDescriptionId).toBe(
      jobDescription.id,
    );

    expect(
      await readRoleIntakeArtifactCounts({
        companyId: fixture.companyId,
        idempotencyKey,
        roleTitle,
      }),
    ).toEqual({
      auditEvents: 1,
      idempotencyRecords: 1,
      jobDescriptions: 1,
      roleBrains: 1,
      roles: 1,
      targetEvents: 1,
    });
  });

  test("asks for the training opt-in with a new Company and leaves it unchecked", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/roles");
    await page.getByRole("button", { name: roles.create.trigger }).click();
    const dialog = page.getByRole("dialog", { name: roles.create.title });
    const trainingUse = dialog.getByRole("checkbox", {
      name: roles.create.company.trainingUse.label,
    });

    // An existing Company already has its policy, so the choice is not asked.
    await expect(trainingUse).toHaveCount(0);
    await dialog
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await page.getByRole("option", { name: roles.create.company.add }).click();

    await expect(trainingUse).toBeVisible();
    await expect(trainingUse).not.toBeChecked();
    await expect(
      dialog.getByText(roles.create.company.trainingUse.description, {
        exact: true,
      }),
    ).toBeVisible();
    await testInfo.attach("create-role-training-opt-in-desktop", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "create-role-training-opt-in-axe-results",
      page,
      testInfo,
    });

    await dialog
      .getByRole("button", { name: roles.create.company.chooseExisting })
      .click();
    await expect(trainingUse).toHaveCount(0);
  });
  for (const width of [320, 1280]) {
    test(`imports client DNC CSV into the Company list at ${width}px`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const fixture = await createRolesDashboardFixture({
        authUserId: syntheticSession.ids.authUserId,
        memberId: syntheticSession.ids.memberId,
      });
      const suffix = randomUUID().slice(0, 8);
      const roleTitle = `CSV Role ${suffix}`;
      const emailPerson = `Synthetic Email ${suffix}`;
      const linkedinPerson = `Synthetic LinkedIn ${suffix}`;
      await page.goto("/roles");
      await page.getByRole("button", { name: roles.create.trigger }).click();
      const dialog = page.getByRole("dialog", { name: roles.create.title });
      await dialog
        .getByRole("button", { name: roles.create.company.triggerLabel })
        .click();
      await dialog
        .getByLabel(roles.create.company.label)
        .fill(fixture.companyName);
      await page
        .getByRole("option")
        .filter({ hasText: fixture.companyName })
        .click();
      await dialog.getByLabel(roles.create.roleTitle.label).fill(roleTitle);
      const upload = dialog.getByLabel(roles.create.suppressionCsv.label);
      await upload.setInputFiles({
        name: "invalid.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("name,email,linkedin\nSynthetic Person,,"),
      });
      const key = await dialog
        .locator('input[name="idempotencyKey"]')
        .inputValue();
      await submitServerAction(
        page,
        dialog.getByRole("button", { name: roles.create.submit }),
      );
      await expect(dialog.getByRole("alert")).toContainText(
        roles.create.suppressionCsv.errors.identifierRequired.replace(
          "{row, number}",
          "2",
        ),
      );
      await expect(upload).toHaveAttribute("aria-invalid", "true");
      expect(
        await upload.evaluate(
          (element: HTMLInputElement) => element.files?.[0]?.name,
        ),
      ).toBe("invalid.csv");
      expect(
        (
          await readRoleIntakeArtifactCounts({
            companyId: fixture.companyId,
            idempotencyKey: key,
            roleTitle,
          })
        ).roles,
      ).toBe(0);
      expect(await readCompanySuppressionCount(fixture.companyId)).toBe(0);
      await dialog.getByRole("alert").scrollIntoViewIfNeeded();
      await testInfo.attach(`role-csv-error-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await upload.setInputFiles({
        name: "client-dnc.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          `Name,Email Address,LinkedIn URL\n${emailPerson},csv.${suffix}+client@example.test,\n${linkedinPerson},,https://www.linkedin.com/in/csv-${suffix}/\n${emailPerson},csv.${suffix}+client@example.test,`,
        ),
      });
      await expectNoAccessibilityViolations({
        attachmentName: `role-csv-ready-${width}`,
        page,
        testInfo,
      });
      await upload.scrollIntoViewIfNeeded();
      await testInfo.attach(`role-csv-ready-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await Promise.all([
        page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
        dialog.getByRole("button", { name: roles.create.submit }).click(),
      ]);
      expect(await readCompanySuppressionCount(fixture.companyId)).toBe(2);
      await page.goto(`/companies/${fixture.companySlug}`);
      const main = workspaceMain(page);
      await expect(main.getByText(emailPerson, { exact: true })).toBeVisible();
      await expect(
        main.getByText(linkedinPerson, { exact: true }),
      ).toBeVisible();
      await main
        .getByText(emailPerson, { exact: true })
        .scrollIntoViewIfNeeded();
      await testInfo.attach(`company-csv-import-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("creates a Draft with an inline Company and lists that Company afterward", async ({
    page,
  }, testInfo) => {
    const suffix = randomUUID().slice(0, 8);
    const companyName = `Synthetic Inline Company ${suffix}`;
    const roleTitle = `Synthetic Inline Role ${suffix}`;

    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/roles");
    await page.getByRole("button", { name: roles.create.trigger }).click();
    const dialog = page.getByRole("dialog", { name: roles.create.title });
    const companyInput = dialog.getByLabel(roles.create.company.label);
    await dialog
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await companyInput.fill(companyName);
    const addCompanyOption = page.getByRole("option", {
      name: roles.create.company.add,
    });
    await expect(addCompanyOption).toBeVisible();
    await testInfo.attach("create-role-inline-company-picker-mobile", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await addCompanyOption.click();

    const companyNameInput = dialog.getByLabel(
      roles.create.company.newName.label,
    );
    await expect(companyNameInput).toBeFocused();
    await expect(companyNameInput).toHaveValue(companyName);
    await expect(
      dialog.getByLabel(roles.create.company.newDomain.label),
    ).toHaveValue("");
    // Training use is an explicit choice: unchecked until the Member opts in.
    const trainingUse = dialog.getByRole("checkbox", {
      name: roles.create.company.trainingUse.label,
    });
    await expect(trainingUse).not.toBeChecked();
    await expect(
      dialog.getByText(roles.create.company.trainingUse.description, {
        exact: true,
      }),
    ).toBeVisible();
    await trainingUse.click();
    await expect(trainingUse).toBeChecked();
    await testInfo.attach("create-role-inline-company-fields-mobile", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    const dialogOverflow = await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(dialogOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "create-role-inline-company-mobile-axe-results",
      page,
      testInfo,
    });
    await dialog.getByLabel(roles.create.roleTitle.label).fill(roleTitle);

    await Promise.all([
      page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
      dialog.getByRole("button", { name: roles.create.submit }).click(),
    ]);
    const roleId = new URL(page.url()).pathname.split("/").at(-1);
    if (roleId === undefined || !uuidPattern.test(roleId)) {
      throw new Error("Inline Company intake did not create a canonical Role.");
    }
    const evidence = await readInlineCompanyDraftEvidence(roleId);
    expect(evidence.counts).toEqual({
      companies: 1,
      companyBrains: 1,
      companyBrainJobs: 1,
      outboxEvents: 1,
      roleBrains: 1,
      roles: 1,
      targetEvents: 1,
    });
    expect(evidence.company).toEqual({
      id: expect.stringMatching(uuidPattern),
      name: companyName,
      primaryDomain: null,
      slug: expect.stringMatching(/^[a-z0-9-]+$/u),
    });
    expect(evidence.companyBrain).toEqual({
      companyId: evidence.company.id,
      currentVersionId: null,
      id: expect.stringMatching(uuidPattern),
    });
    expect(evidence.companyBrainJob).toEqual({
      correlationId: expect.stringMatching(uuidPattern),
      id: expect.stringMatching(uuidPattern),
      inputJson: {
        companyBrainId: evidence.companyBrain.id,
        companyId: evidence.company.id,
      },
      jobType: "generate-company-brain-v1",
      status: "pending",
      subjectId: evidence.companyBrain.id,
      subjectType: "company_brain",
      workloadLane: "bulk",
    });
    expect(evidence.outbox).toEqual({
      aggregateId: evidence.companyBrain.id,
      aggregateType: "company_brain",
      correlationId: evidence.companyBrainJob.correlationId,
      eventType: "provena/company-brain.generate.requested.v1",
      id: expect.stringMatching(uuidPattern),
      payloadJson: {
        candidacyId: null,
        causationId: null,
        companyId: evidence.company.id,
        correlationId: evidence.companyBrainJob.correlationId,
        outboxEventId: evidence.outbox.id,
        recordId: evidence.companyBrainJob.id,
        roleId: null,
        schemaVersion: 1,
      },
      payloadSchemaVersion: 1,
      status: "pending",
    });
    expect(evidence.role).toEqual({
      companyId: evidence.company.id,
      id: roleId,
    });
    expect(evidence.roleBrain).toEqual({
      id: expect.stringMatching(uuidPattern),
      roleId,
    });
    await expect(page.getByRole("heading", { name: roleTitle })).toBeVisible();
    await expect(page.getByRole("link", { name: companyName })).toHaveAttribute(
      "href",
      /^\/companies\/[a-z0-9-]+$/u,
    );
    // The opt-in was recorded with the Company, not afterwards.
    expect(await readStoredCompanyDataUsePolicies(evidence.company.id)).toEqual(
      [
        {
          basisCode: "onboarding_clause",
          documentReference: null,
          note: null,
          recordedByMemberId: expect.stringMatching(uuidPattern),
          trainingUse: "allowed",
        },
      ],
    );
    await page.goto(`/companies/${evidence.company.slug}`);
    await expect(
      page
        .getByRole("region", {
          exact: true,
          name: englishMessages.Product.Company.dataUse.title,
        })
        .getByText(englishMessages.Product.Company.dataUse.statusNote.allowed, {
          exact: true,
        }),
    ).toBeVisible();
    await page.goto(`/roles/${roleId}`);

    await page.reload();
    await expect(page.getByRole("heading", { name: roleTitle })).toBeVisible();
    await page.goto("/roles");
    await page.getByRole("button", { name: roles.create.trigger }).click();
    const reopenedDialog = page.getByRole("dialog", {
      name: roles.create.title,
    });
    const reopenedCompanyInput = reopenedDialog.getByLabel(
      roles.create.company.label,
    );
    await reopenedDialog
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await reopenedCompanyInput.fill(companyName);
    await page.getByRole("option").filter({ hasText: companyName }).click();
    await expect(reopenedCompanyInput).toHaveValue(companyName);
  });

  for (const [surface, suffix] of [
    ["workspace", ""],
    ["review", "/review"],
  ] as const) {
    test(`renders localized not-found for an unknown Role ${surface}`, async ({
      page,
    }) => {
      await page.goto(`/roles/${randomUUID()}${suffix}`);

      await expect(page).toHaveTitle(notFoundCopy.documentTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: notFoundCopy.title }),
      ).toBeVisible();
      await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
        "content",
        "noindex",
      );
    });
  }

  test("keeps a long scheduling link and its edit control inside the property row", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    // About 140 characters, too long to fit beside the edit control at any width.
    const schedulingUrl = `https://cal.com/provena-${randomUUID()}/${"synthetic-interview-".repeat(4)}slot`;
    const label = role.overview.properties.fields.schedulingLink;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/roles/${fixture.activeRoleId}`);
    const overview = await waitForLandmark(roleOverview(page));
    const row = overview
      .getByText(label, { exact: true })
      .locator("xpath=ancestor::dl");
    const edit = row.getByRole("button", {
      name: role.overview.properties.editProperty.replace("{label}", label),
    });
    await expectHydrated(edit);
    await edit.click();
    await row
      .getByRole("textbox", {
        name: role.overview.properties.valueLabel.replace("{label}", label),
      })
      .fill(schedulingUrl);
    await submitServerAction(
      page,
      row.getByRole("button", {
        name: role.overview.properties.saveProperty,
        exact: true,
      }),
    );
    const link = row.getByRole("link", {
      name: role.overview.properties.openLink.replace("{label}", label),
    });
    await expect(link).toHaveAttribute("href", schedulingUrl);
    await page.reload();
    await waitForLandmark(roleOverview(page));
    await expect(link).toHaveAttribute("href", schedulingUrl);

    const value = link.getByText(schedulingUrl, { exact: true });
    const desktopSidebar = page.locator('aside[data-slot="sidebar"]');
    for (const [width, height, sidebarCount] of [
      [390, 844, 0],
      [1280, 800, 1],
    ] as const) {
      await page.setViewportSize({ width, height });
      // The desktop sidebar mounts a frame after a resize and narrows the
      // row, so measure only once it matches the width.
      await expect(desktopSidebar).toHaveCount(sidebarCount);
      await expect(value).toBeVisible();
      await expect(edit).toBeVisible();
      expect(
        await row.locator("dd").evaluate((column) => {
          const bounds = column.getBoundingClientRect();
          const controls = [...column.querySelectorAll("a, a > span, button")];
          return {
            checked: controls.length,
            escaping: controls
              .filter((control) => {
                const box = control.getBoundingClientRect();
                return (
                  box.left < bounds.left - 1 || box.right > bounds.right + 1
                );
              })
              .map((control) => control.tagName.toLowerCase()),
          };
        }),
      ).toEqual({ checked: 3, escaping: [] });
      // The value keeps its start and ends in an ellipsis.
      expect(
        await value.evaluate(
          (element) => element.scrollWidth > element.clientWidth,
        ),
      ).toBe(true);
      await link.focus();
      await page.keyboard.press("Tab");
      await expect(edit).toBeFocused();
      await testInfo.attach(`role-properties-long-link-${width}`, {
        body: await row.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        attachmentName: `role-properties-long-link-${width}-axe-results`,
        page,
        testInfo,
      });
    }
  });

  test("keeps the live table accessible and contained at 320 pixels", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/roles");

    await expect(
      page.getByRole("link", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "roles-dashboard-mobile-axe-results",
      page,
      testInfo,
    });
  });
});
