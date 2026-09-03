import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createCompanyBrainFixture,
  type CompanyBrainFixtureState,
} from "./company-brain-fixture";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

const brain = englishMessages.Product.Company.brain;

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
    await expect(
      page.getByRole("button", { name: /^(Retry|Edit|Refresh)/u }),
    ).toHaveCount(0);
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
      page.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(brain.research.states.pending.title, { exact: true }),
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
      page.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(brain.research.states.pending.title, { exact: true }),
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
      { expected: brain.research.states.pending.title, state: "pending" },
      { expected: brain.research.states.processing.title, state: "processing" },
      { expected: brain.research.states.retrying.title, state: "retrying" },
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
      await expect(
        page.getByText(fixture.companyName, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(entry.expected, { exact: true }).first(),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByText(entry.expected, { exact: true }).first(),
      ).toBeVisible();
      await expect(page.getByText(/Warp/u)).toHaveCount(0);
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
      page.getByRole("link", { name: /Source talent_source/u }),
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
      page.getByRole("link", { name: /Source talent_source/u }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Persisted CPL correction", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Source what_they_do/u }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Source talent_source/u }),
    ).toBeVisible();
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
    await expect(
      page.getByText("Persisted legacy what_they_do", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: brain.research.actions.refresh })
      .click();
    await expect(
      page.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Persisted legacy what_they_do", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(brain.research.states.pending.title, { exact: true }),
    ).toBeVisible();
  });

  test("returns not-found and keeps preview identifiers non-navigable", async ({
    page,
  }) => {
    await page.goto("/companies/company-that-does-not-exist");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.AppState.notFound.title,
      }),
    ).toBeVisible();

    await page.goto("/companies");
    await expect(
      page.getByRole("link", { name: "Warp", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Nimbus", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(englishMessages.Product.Companies.preview.label),
    ).toHaveCount(2);
  });
});
