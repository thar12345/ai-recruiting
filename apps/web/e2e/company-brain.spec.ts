import { randomUUID } from "node:crypto";

import type { Locator, Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createCompanyBrainFixture,
  type CompanyBrainFixtureState,
} from "./company-brain-fixture";
import { settleLatestCompanyBrainJob } from "./company-brain-harness-client";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  createStoredRoleFixture,
  readInlineCompanyDraftEvidence,
} from "./roles-dashboard-fixture";

const brain = englishMessages.Product.Company.brain;
const roles = englishMessages.Product.Roles;

/**
 * The Company page's `main`, waited for through the Company's own heading.
 *
 * The Company Brain panel is a `Card` -- a `div` carrying a `data-slot` and no
 * landmark role -- so the page has no named region to scope to and `main` is
 * the closest landmark. `landmarks.ts` explains why both halves are needed and
 * why giving the card a role and a name would be a product change.
 *
 * `page.reload` resolves on `load` exactly as `page.goto` does, so this is
 * called again after every reload rather than once per case.
 */
async function companyPage(page: Page, companyName: string): Promise<Locator> {
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: companyName }),
  );
  return workspaceMain(page);
}

async function createInlineCompany(page: Page) {
  const suffix = randomUUID().slice(0, 8);
  const companyName = `A3 Journey Company ${suffix}`;
  const roleTitle = `A3 Journey Role ${suffix}`;

  await page.goto("/roles");
  await page.getByRole("button", { name: roles.create.trigger }).click();
  const dialog = page.getByRole("dialog", { name: roles.create.title });
  const companyInput = dialog.getByLabel(roles.create.company.label);
  await dialog
    .getByRole("button", { name: roles.create.company.triggerLabel })
    .click();
  await companyInput.fill(companyName);
  await page.getByRole("option", { name: roles.create.company.add }).click();
  const companyNameInput = dialog.getByLabel(
    roles.create.company.newName.label,
  );
  await expect(companyNameInput).toBeFocused();
  await expect(companyNameInput).toHaveValue(companyName);
  await dialog.getByLabel(roles.create.roleTitle.label).fill(roleTitle);
  await Promise.all([
    page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
    dialog.getByRole("button", { name: roles.create.submit }).click(),
  ]);
  const roleId = new URL(page.url()).pathname.split("/").at(-1);
  if (roleId === undefined) throw new Error("Synthetic Role was not created.");
  return readInlineCompanyDraftEvidence(roleId);
}

async function openEditor(page: Page) {
  await page.getByRole("button", { name: brain.editor.edit }).click();
  return page.getByLabel(
    brain.editor.itemLabel
      .replace("{index}", "1")
      .replace("{section}", brain.sections.whatTheyDo),
  );
}

async function saveWhatTheyDo(
  page: Page,
  text: string,
  reason: string,
): Promise<void> {
  await (await openEditor(page)).fill(text);
  await page
    .getByLabel(
      brain.editor.reasonLabel.replace("{section}", brain.sections.whatTheyDo),
    )
    .fill(reason);
  await page.getByRole("button", { name: brain.editor.save }).click();
  await expect(
    page
      .getByRole("list", {
        name: brain.factsLabel.replace("{section}", brain.sections.whatTheyDo),
        exact: true,
      })
      .getByText(text, { exact: true }),
  ).toBeVisible();
}

test.describe("persisted Company page", () => {
  test("keeps A and B panels independently visible at desktop and mobile", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createStoredRoleFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`/companies/${fixture.companySlug}`);

    await expect(
      page.getByRole("heading", { level: 1, name: /Stored Role/u }),
    ).toBeVisible();
    await expect(
      page.getByText(brain.research.states.not_started.title),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.roleTitle, exact: true }).last(),
    ).toHaveAttribute("href", `/roles/${fixture.roleId}`);
    await expect(
      page.getByText(englishMessages.Product.Company.suppression.title).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: brain.research.actions.start }),
    ).toBeVisible();
    for (const name of [
      brain.research.actions.retry,
      brain.research.actions.refresh,
      brain.research.actions.retryRefresh,
      brain.editor.edit,
    ]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
        0,
      );
    }
    await expectNoAccessibilityViolations({
      attachmentName: "company-live-desktop-axe-results",
      page,
      testInfo,
    });
    await testInfo.attach("company-live-desktop", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await page.setViewportSize({ height: 844, width: 390 });
    await expect(
      page.getByText(fixture.roleTitle, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText(englishMessages.Product.Company.suppression.title).first(),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "company-live-mobile-axe-results",
      page,
      testInfo,
    });
    await testInfo.attach("company-live-mobile", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  test("shows eight research sections as readable bullets on desktop and mobile", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "nine",
    );
    await page.goto(`/companies/${fixture.slug}`);
    const main = await companyPage(page, fixture.companyName);
    const labels = [
      brain.sections.whatTheyDo,
      brain.sections.customersBusinessModel,
      brain.sections.competitors,
      brain.sections.technologyEngineering,
      brain.sections.stageFunding,
      brain.sections.growthMomentum,
      brain.sections.foundersTeam,
      brain.sections.sellPoints,
    ];
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        main.getByRole("region", {
          name: brain.sections.talentPool,
          exact: true,
        }),
      ).toHaveCount(0);
      for (const name of labels) {
        const section = main.getByRole("region", { name, exact: true });
        await expect(
          section.getByRole("heading", { name, exact: true }),
        ).toBeVisible();
        const list = section.getByRole("list", {
          name: brain.factsLabel.replace("{section}", name),
        });
        await expect(list).toHaveClass(/list-disc/u);
        await expect(list.getByRole("listitem")).toHaveCount(1);
        await expect(
          list.getByRole("listitem").getByRole("link"),
        ).toHaveAttribute("target", "_blank");
      }
      await expect(
        main.getByRole("button", { name: brain.editor.edit }),
      ).toBeVisible();
      await expectNoAccessibilityViolations({
        attachmentName: `eight-section-${width}-axe`,
        page,
        testInfo,
      });
      expect(
        await page.locator("html").evaluate((element) => element.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await testInfo.attach(`eight-section-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
    await saveWhatTheyDo(
      page,
      "Synthetic edited company positioning",
      "Corrected synthetic positioning",
    );
    await page.reload();
    const reloadedMain = await companyPage(page, fixture.companyName);
    await expect(
      reloadedMain.getByText("Synthetic edited company positioning", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      reloadedMain.getByText("Persisted nine founders_and_team", {
        exact: true,
      }),
    ).toBeVisible();
  });

  for (const width of [1440, 320]) {
    test(`shows initial research loading without empty-result warnings at ${width}px`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      const fixture = await createCompanyBrainFixture(
        syntheticSession.ids.memberId,
        "processing",
      );
      await page.goto(`/companies/${fixture.slug}`);
      const company = await companyPage(page, fixture.companyName);
      await expect(
        company
          .getByRole("status")
          .filter({ hasText: brain.research.preparing.title }),
      ).toContainText(brain.research.preparing.title);
      await expect(
        company.getByRole("region", {
          name: brain.research.preparing.sections,
        }),
      ).toHaveAttribute("aria-busy", "true");
      await expect(
        company.getByText(brain.unknown, { exact: true }),
      ).toHaveCount(0);
      await expect(
        company.getByText(brain.origins.unavailable, { exact: true }),
      ).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      expect(overflow).toBeLessThanOrEqual(width);
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `company-brain-loading-${width}`,
      });
      await testInfo.attach(`company-brain-loading-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }

  test("persists replay-safe initial start and terminal retry across reload", async ({
    page,
    syntheticSession,
  }) => {
    const startFixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "rootless",
    );
    await page.goto(`/companies/${startFixture.slug}`);
    await page
      .getByRole("button", { name: brain.research.actions.start })
      .click();
    await expect(
      page.getByText(brain.research.preparing.title, { exact: true }),
    ).toBeVisible();
    await page.reload();
    const startedCompany = await companyPage(page, startFixture.companyName);
    await expect(
      startedCompany.getByText(brain.research.preparing.title, {
        exact: true,
      }),
    ).toBeVisible();

    const retryFixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "failed",
    );
    await page.goto(`/companies/${retryFixture.slug}`);
    await page
      .getByRole("button", { name: brain.research.actions.retry })
      .click();
    await expect(
      page.getByText(brain.research.preparing.title, { exact: true }),
    ).toBeVisible();
    await page.reload();
    const retriedCompany = await companyPage(page, retryFixture.companyName);
    await expect(
      retriedCompany.getByText(brain.research.preparing.title, {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("runs the synthetic inline-Company journey through full, partial, and empty research", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const inline = await createInlineCompany(page);
    expect(inline.counts).toMatchObject({
      companies: 1,
      companyBrainJobs: 1,
      outboxEvents: 1,
      roles: 1,
    });
    expect(inline.companyBrain.currentVersionId).toBeNull();
    expect(inline.companyBrainJob.status).toBe("pending");
    expect(inline.outbox.status).toBe("pending");

    await page.goto(`/companies/${inline.company.slug}`);
    const inlineCompany = await companyPage(page, inline.company.name);
    await expect(
      inlineCompany.getByText(brain.research.preparing.title, {
        exact: true,
      }),
    ).toBeVisible();
    const completed = await settleLatestCompanyBrainJob(
      inline.company.slug,
      "full",
    );
    expect(completed).toMatchObject({
      outcome: "completed",
      providerRequestCount: 1,
    });
    await page.reload();
    await companyPage(page, inline.company.name);
    await expect(
      inlineCompany.getByText("Builds synthetic recruiting software.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      inlineCompany.getByText("Synthetic Rival", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Synthetic company research/u }).first(),
    ).toHaveAttribute("href", "https://research.example/company");
    await testInfo.attach("company-brain-full-synthetic-journey", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    for (const scenario of ["partial", "empty"] as const) {
      const fixture = await createCompanyBrainFixture(
        syntheticSession.ids.memberId,
        "rootless",
      );
      await page.goto(`/companies/${fixture.slug}`);
      const company = await companyPage(page, fixture.companyName);
      await page
        .getByRole("button", { name: brain.research.actions.start })
        .click();
      await expect(
        company.getByText(brain.research.preparing.title, { exact: true }),
      ).toBeVisible();
      const settled = await settleLatestCompanyBrainJob(fixture.slug, scenario);
      expect(settled).toMatchObject({
        outcome: "completed",
        providerRequestCount: 1,
      });
      await page.reload();
      await companyPage(page, fixture.companyName);
      await expect(
        scenario === "partial"
          ? company.getByText("Builds synthetic recruiting software.", {
              exact: true,
            })
          : company.getByText(brain.empty.title, { exact: true }),
      ).toBeVisible();
      await page.reload();
      await companyPage(page, fixture.companyName);
      await expect(
        scenario === "partial"
          ? company.getByText("Builds synthetic recruiting software.", {
              exact: true,
            })
          : company.getByText(brain.empty.title, { exact: true }),
      ).toBeVisible();
    }
  });

  test("survives missing-key failure, exact retry, dispatch, and reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "rootless",
    );
    await page.goto(`/companies/${fixture.slug}`);
    await page
      .getByRole("button", { name: brain.research.actions.start })
      .click();
    const failed = await settleLatestCompanyBrainJob(
      fixture.slug,
      "configuration_unavailable",
    );
    expect(failed).toMatchObject({
      outcome: "failed",
      providerRequestCount: 0,
    });
    await page.reload();
    const company = await companyPage(page, fixture.companyName);
    await expect(
      company.getByText(brain.research.states.failed.title, { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: brain.research.actions.retry })
      .click();
    await expect(
      company.getByText(brain.research.preparing.title, { exact: true }),
    ).toBeVisible();
    const retried = await settleLatestCompanyBrainJob(fixture.slug, "partial");
    expect(retried).toMatchObject({
      outcome: "completed",
      providerRequestCount: 1,
    });
    await page.reload();
    await companyPage(page, fixture.companyName);
    await expect(
      company.getByText("Builds synthetic recruiting software.", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("renders persisted research and content states after reload", async ({
    page,
    syntheticSession,
  }) => {
    const cases: readonly Readonly<{
      expected: string;
      state: CompanyBrainFixtureState;
    }>[] = [
      { expected: brain.research.states.not_started.title, state: "rootless" },
      { expected: brain.research.preparing.title, state: "pending" },
      { expected: brain.research.preparing.title, state: "processing" },
      { expected: brain.research.preparing.title, state: "retrying" },
      { expected: "Persisted full what_they_do", state: "full" },
      { expected: "Persisted partial what_they_do", state: "partial" },
      { expected: brain.empty.title, state: "empty" },
      { expected: brain.research.states.failed.title, state: "failed" },
      {
        expected: brain.research.states.dead_lettered.title,
        state: "dead_lettered",
      },
      { expected: brain.legacy.title, state: "legacy" },
    ];

    for (const entry of cases) {
      const fixture = await createCompanyBrainFixture(
        syntheticSession.ids.memberId,
        entry.state,
      );
      await page.goto(`/companies/${fixture.slug}`);
      const company = await companyPage(page, fixture.companyName);
      await expect(
        company.getByText(fixture.companyName, { exact: true }),
      ).toBeVisible();
      await expect(
        company.getByText(entry.expected, { exact: true }).first(),
      ).toBeVisible();
      await page.reload();
      await companyPage(page, fixture.companyName);
      await expect(
        company.getByText(entry.expected, { exact: true }).first(),
      ).toBeVisible();
      await expect(company.getByText(/Warp/u)).toHaveCount(0);
    }
  });

  test("persists an immutable edit while dropping only changed citations", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "machine",
    );
    await page.goto(`/companies/${fixture.slug}`);
    await expect(
      page.getByRole("link", { name: /Source what_they_do/u }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Source selling_point/u }),
    ).toBeVisible();

    await page.getByRole("button", { name: brain.editor.edit }).click();
    await page
      .getByLabel(
        brain.editor.itemLabel
          .replace("{index}", "1")
          .replace("{section}", brain.sections.whatTheyDo),
      )
      .fill("Persisted CPL correction");
    await page
      .getByLabel(
        brain.editor.reasonLabel.replace(
          "{section}",
          brain.sections.whatTheyDo,
        ),
      )
      .fill("Corrected product scope");
    await page.getByRole("button", { name: brain.editor.save }).click();

    await expect(
      page.getByText("Persisted CPL correction", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(brain.origins.cplEdited, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Source what_they_do/u }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Source selling_point/u }),
    ).toBeVisible();
    await page.reload();
    const company = await companyPage(page, fixture.companyName);
    await expect(
      company.getByText("Persisted CPL correction", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Source what_they_do/u }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Source selling_point/u }),
    ).toBeVisible();
  });

  test("preserves a stale editor draft when a concurrent immutable edit wins", async ({
    context,
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "machine",
    );
    const stalePage = await context.newPage();
    await Promise.all([
      page.goto(`/companies/${fixture.slug}`),
      stalePage.goto(`/companies/${fixture.slug}`),
    ]);
    const winningInput = await openEditor(page);
    const staleInput = await openEditor(stalePage);
    const firstText = "The first concurrent edit wins.";
    const secondText = "The second concurrent edit wins.";
    await winningInput.fill(firstText);
    await staleInput.fill(secondText);
    await Promise.all([
      page
        .getByLabel(
          brain.editor.reasonLabel.replace(
            "{section}",
            brain.sections.whatTheyDo,
          ),
        )
        .fill("Exercise the first optimistic write"),
      stalePage
        .getByLabel(
          brain.editor.reasonLabel.replace(
            "{section}",
            brain.sections.whatTheyDo,
          ),
        )
        .fill("Exercise the second optimistic write"),
    ]);
    await Promise.all([
      page.getByRole("button", { name: brain.editor.save }).click(),
      stalePage.getByRole("button", { name: brain.editor.save }).click(),
    ]);
    const firstConflict = page.getByText(brain.editor.errors.conflict, {
      exact: true,
    });
    const secondConflict = stalePage.getByText(brain.editor.errors.conflict, {
      exact: true,
    });
    await expect
      .poll(
        async () =>
          Number(await firstConflict.isVisible()) +
          Number(await secondConflict.isVisible()),
      )
      .toBe(1);
    const firstLost = await firstConflict.isVisible();
    const losingPage = firstLost ? page : stalePage;
    const losingInput = firstLost ? winningInput : staleInput;
    const losingText = firstLost ? firstText : secondText;
    const persistedText = firstLost ? secondText : firstText;
    await expect(losingInput).toHaveValue(losingText);
    await losingPage.reload();
    await expect(
      losingPage.getByText(persistedText, { exact: true }),
    ).toBeVisible();
    await stalePage.close();
  });

  test("queues explicit legacy re-research without hiding stored content", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "legacy",
    );
    await page.goto(`/companies/${fixture.slug}`);
    const company = await companyPage(page, fixture.companyName);
    await expect(
      company.getByText("Persisted legacy what_they_do", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: brain.research.actions.refresh })
      .click();
    await expect(
      company.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
    await expect(
      company.getByText("Persisted legacy what_they_do", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await companyPage(page, fixture.companyName);
    await expect(
      company.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
  });

  for (const viewport of [
    { height: 900, label: "desktop", width: 1280 },
    { height: 844, label: "mobile", width: 390 },
  ] as const) {
    test(`keeps a ${viewport.label} CPL edit when a queued refresh becomes stale`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize({
        height: viewport.height,
        width: viewport.width,
      });
      const fixture = await createCompanyBrainFixture(
        syntheticSession.ids.memberId,
        "legacy",
      );
      await page.goto(`/companies/${fixture.slug}`);
      await page
        .getByRole("button", { name: brain.research.actions.refresh })
        .click();
      await expect(
        page.getByText(brain.research.states.pending.title, { exact: true }),
      ).toBeVisible();

      const humanText = `Human edit wins the ${viewport.label} refresh race.`;
      await saveWhatTheyDo(
        page,
        humanText,
        "Preserve the operator correction during refresh",
      );
      const settled = await settleLatestCompanyBrainJob(fixture.slug, "full");
      expect(settled).toMatchObject({
        outcome: "stale",
        providerRequestCount: 0,
      });
      await page.reload();
      const company = await companyPage(page, fixture.companyName);
      await expect(company.getByText(humanText, { exact: true })).toBeVisible();
      await expect(
        company.getByText(brain.research.states.stale.title, { exact: true }),
      ).toBeVisible();
      await expectNoAccessibilityViolations({
        attachmentName: `company-brain-refresh-race-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
      await testInfo.attach(`company-brain-refresh-race-${viewport.label}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }

  test("returns not-found and lists a newly persisted Company", async ({
    page,
    syntheticSession,
  }) => {
    await page.goto("/companies/company-that-does-not-exist");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.AppState.notFound.title,
      }),
    ).toBeVisible();

    // The register reads the first 50 active Companies by name. Other browser
    // fixtures retain history, so this listing fixture needs a first-window name.
    const fixture = await createCompanyBrainFixture(
      syntheticSession.ids.memberId,
      "pending",
      { namePrefix: "! Brain register" },
    );
    await page.goto("/companies");
    await waitForLandmark(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Companies.title,
      }),
    );
    const companyLink = workspaceMain(page).getByRole("link", {
      name: fixture.companyName,
      exact: true,
    });
    await expect(companyLink).toHaveAttribute(
      "href",
      `/companies/${fixture.slug}`,
    );
    await companyLink.click();
    await companyPage(page, fixture.companyName);
  });
});
