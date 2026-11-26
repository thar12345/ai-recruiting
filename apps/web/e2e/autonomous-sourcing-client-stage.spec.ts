import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { switchOn } from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const stageCopy = englishMessages.Product.Company.clientStage;
const listRoute = "/beta/autonomous-sourcing";

type ClientStageFixture = Readonly<{
  companyId: string;
  companyName: string;
  companySlug: string;
  role: AutonomousSourcingRole;
}>;

/**
 * A client with a Company Brain and no recorded size or funding, and an active Role of it with
 * an approved Role Brain and the switch on. The fixture owns its Company: the shared one other
 * stories use has a stage, and a stage must not be removed from it.
 */
async function createClientStageFixture(
  memberId: string,
): Promise<ClientStageFixture> {
  return withMigrator(async (owner) => {
    const created = await insertCompany(owner, memberId, true);
    // The Companies list shows the first fifty by name and the other stories look for their
    // company there, so this one sorts last instead of first.
    const company = Object.freeze({
      companyId: created.companyId,
      companyName: `Zzz ${created.companyName}`,
    });
    await owner.query(
      `update app.companies set name = $2::text where id = $1::uuid`,
      [company.companyId, company.companyName],
    );
    await owner.query(
      `delete from app.client_company_stages where company_id = $1::uuid`,
      [company.companyId],
    );
    const slug = await owner.query<{ slug: string }>(
      `select slug from app.companies where id = $1::uuid`,
      [company.companyId],
    );
    const target = await insertRole(
      owner,
      memberId,
      company.companyId,
      `Stage Role ${randomUUID().slice(0, 4)}`,
      "active",
      "approved",
    );
    await switchOn(owner, memberId, target.roleId);
    return Object.freeze({
      companyId: company.companyId,
      companyName: company.companyName,
      companySlug: slug.rows[0]!.slug,
      role: target,
    });
  });
}

const test = authenticatedTest.extend<{ fixture: ClientStageFixture }>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createClientStageFixture(syntheticSession.ids.memberId),
    );
  },
});

const startButton = (page: Page): Locator =>
  page.getByRole("button", {
    name: new RegExp(`^(${role.start}|${role.runNow})$`, "u"),
  });

async function openRole(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${listRoute}/${target.roleId}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(startButton(page));
}

test.describe("the client's size and funding", () => {
  test("keep a Role from starting a cycle until they are known, and entering them lifts that", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openRole(page, fixture.role);
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.client_stage_unknown,
    );

    await page.goto(`/companies/${fixture.companySlug}`);
    const card = page.getByRole("region", {
      exact: true,
      name: stageCopy.title,
    });
    await waitForLandmark(card);
    await expect(
      card.getByText(stageCopy.status.unknown, { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(stageCopy.none, { exact: true })).toBeVisible();
    const enter = card.getByRole("button", {
      name: stageCopy.edit.triggerEnter,
    });
    await expectHydrated(enter);
    await enter.click();

    const dialog = page.getByRole("dialog", {
      name: stageCopy.edit.title.replace("{company}", fixture.companyName),
    });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(stageCopy.edit.headcount.label).fill("20");
    await dialog.getByLabel(stageCopy.edit.growth.label).fill("180");
    await dialog.getByRole("button", { name: stageCopy.edit.submit }).click();

    await expect(card.getByText(stageCopy.edit.success)).toBeVisible();
    await expect(
      card.getByText(stageCopy.status.known, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(stageCopy.source.member, { exact: true }),
    ).toBeVisible();
    await expect(card.getByText("180%")).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "client-stage-card",
      page,
      testInfo,
    });

    await openRole(page, fixture.role);
    // The Role has no company to search yet, which is the next thing in its way.
    await expect(startButton(page)).toBeDisabled();
    await expect(startButton(page)).toHaveAccessibleDescription(
      role.blockers.no_target_companies,
    );
  });

  test("refuse a headcount that is not a whole number without saving anything", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/companies/${fixture.companySlug}`);
    const card = page.getByRole("region", {
      exact: true,
      name: stageCopy.title,
    });
    await waitForLandmark(card);
    const enter = card.getByRole("button", {
      name: stageCopy.edit.triggerEnter,
    });
    await expectHydrated(enter);
    await enter.click();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(stageCopy.edit.headcount.label).fill("twenty");
    await dialog.getByRole("button", { name: stageCopy.edit.submit }).click();

    await expect(
      dialog.getByText(stageCopy.edit.errors.headcount),
    ).toBeVisible();
    // The card is hidden from the page's roles while the dialog is open.
    await dialog
      .getByRole("button", {
        name: englishMessages.Product.Common.cancel,
      })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      card.getByText(stageCopy.status.unknown, { exact: true }),
    ).toBeVisible();
  });
});
