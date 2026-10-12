import { type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  advanceCompanyLockVersion,
  createCompanyDataUsePolicyFixture,
  readStoredCompanyDataUsePolicies,
} from "./company-data-use-policy-fixture";
import { waitForLandmark } from "./landmarks";

const dataUse = englishMessages.Product.Company.dataUse;
const record = dataUse.record;

function policyCard(page: Page): Locator {
  return page.getByRole("region", { exact: true, name: dataUse.title });
}

async function openDialog(page: Page): Promise<Locator> {
  await policyCard(page)
    .getByRole("button", { exact: true, name: record.trigger })
    .click();
  const dialog = page.getByRole("dialog", { name: record.title });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function chooseBasis(
  page: Page,
  dialog: Locator,
  option: string,
): Promise<void> {
  await dialog.getByRole("combobox", { name: record.basis.label }).click();
  await page.getByRole("option", { exact: true, name: option }).click();
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("company data-use policy", () => {
  test("shows a Company with no recorded policy as unknown and excluded", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyDataUsePolicyFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/companies/${fixture.slug}`);

    const region = await waitForLandmark(policyCard(page));
    await expect(
      region.getByText(dataUse.status.unknown, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(dataUse.excludedBadge, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(dataUse.statusNote.unknown, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(dataUse.history.empty.title, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(dataUse.status.allowed, { exact: true }),
    ).toHaveCount(0);
    expect(await readStoredCompanyDataUsePolicies(fixture.companyId)).toEqual(
      [],
    );
    await testInfo.attach("company-data-use-policy-unknown-desktop", {
      body: await region.screenshot(),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "company-data-use-policy-unknown-axe-results",
      page,
      testInfo,
    });
  });

  test("records policies from the dialog, keeps the history and survives a reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyDataUsePolicyFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/companies/${fixture.slug}`);
    const region = await waitForLandmark(policyCard(page));

    const dialog = await openDialog(page);
    await dialog
      .getByRole("button", { exact: true, name: record.submit })
      .click();
    await expect(
      dialog.getByText(record.trainingUse.error, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText(record.basis.error, { exact: true }),
    ).toBeVisible();
    expect(await readStoredCompanyDataUsePolicies(fixture.companyId)).toEqual(
      [],
    );

    await dialog
      .getByRole("radio", {
        exact: true,
        name: record.trainingUse.options.allowed.label,
      })
      .click();
    await chooseBasis(page, dialog, dataUse.basis.contract_amendment);
    await dialog.getByLabel(record.document.label).fill("MSA section 9");
    await dialog
      .getByLabel(record.note.label)
      .fill("Signed by the client lead");
    await testInfo.attach("company-data-use-policy-dialog-desktop", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { exact: true, name: record.submit })
      .click();

    await expect(dialog).toHaveCount(0);
    await expect(region.getByRole("status")).toHaveText(record.success);
    await expect(
      region.getByText(dataUse.statusNote.allowed, { exact: true }),
    ).toBeVisible();
    await expect(
      region.getByText(dataUse.excludedBadge, { exact: true }),
    ).toHaveCount(0);
    await expect(region.getByRole("listitem")).toHaveCount(1);
    await expect(
      region.getByText("Document: MSA section 9", { exact: true }),
    ).toBeVisible();
    expect(await readStoredCompanyDataUsePolicies(fixture.companyId)).toEqual([
      {
        basisCode: "contract_amendment",
        documentReference: "MSA section 9",
        note: "Signed by the client lead",
        recordedByMemberId: syntheticSession.ids.memberId,
        trainingUse: "allowed",
      },
    ]);

    // A second recording appends; the first stays in the history.
    const second = await openDialog(page);
    await second
      .getByRole("radio", {
        exact: true,
        name: record.trainingUse.options.denied.label,
      })
      .click();
    await chooseBasis(page, second, dataUse.basis.client_instruction);
    await second
      .getByRole("button", { exact: true, name: record.submit })
      .click();
    await expect(second).toHaveCount(0);
    await expect(
      region.getByText(dataUse.statusNote.denied, { exact: true }),
    ).toBeVisible();
    await expect(region.getByRole("listitem")).toHaveCount(2);
    expect(
      (await readStoredCompanyDataUsePolicies(fixture.companyId)).map(
        (row) => row.trainingUse,
      ),
    ).toEqual(["allowed", "denied"]);

    await page.reload();
    const reloaded = await waitForLandmark(policyCard(page));
    await expect(
      reloaded.getByText(dataUse.statusNote.denied, { exact: true }),
    ).toBeVisible();
    await expect(reloaded.getByRole("listitem")).toHaveCount(2);
    await expect(
      reloaded.getByText(dataUse.history.inForce, { exact: true }),
    ).toHaveCount(1);
    await testInfo.attach("company-data-use-policy-history-desktop", {
      body: await reloaded.screenshot(),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "company-data-use-policy-history-axe-results",
      page,
      testInfo,
    });
  });

  test("refuses a recording made against a stale Company version", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyDataUsePolicyFixture(
      syntheticSession.ids.memberId,
    );
    await page.goto(`/companies/${fixture.slug}`);
    await waitForLandmark(policyCard(page));

    const dialog = await openDialog(page);
    await dialog
      .getByRole("radio", {
        exact: true,
        name: record.trainingUse.options.allowed.label,
      })
      .click();
    await chooseBasis(page, dialog, dataUse.basis.onboarding_clause);
    await advanceCompanyLockVersion(fixture.companyId);
    await dialog
      .getByRole("button", { exact: true, name: record.submit })
      .click();

    await expect(dialog.getByRole("alert")).toHaveText(record.errors.conflict);
    await expect(dialog).toBeVisible();
    expect(await readStoredCompanyDataUsePolicies(fixture.companyId)).toEqual(
      [],
    );
  });

  test("stays readable and contained at 320 pixels", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyDataUsePolicyFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/companies/${fixture.slug}`);
    const region = await waitForLandmark(policyCard(page));
    await expect(
      region.getByText(dataUse.excludedBadge, { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("company-data-use-policy-card-mobile", {
      body: await region.screenshot(),
      contentType: "image/png",
    });

    const dialog = await openDialog(page);
    const dialogOverflow = await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(dialogOverflow).toBeLessThanOrEqual(1);
    await testInfo.attach("company-data-use-policy-dialog-mobile", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "company-data-use-policy-dialog-mobile-axe-results",
      page,
      testInfo,
    });
  });
});
