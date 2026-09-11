import { randomUUID } from "node:crypto";

import { type Locator, type Page } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";

const settings = englishMessages.Product.Settings;
const copy = settings.companyEvents;
const cleanupFailure = "Synthetic company events cleanup failed.";

/** Removes only this test's synthetic events and the audit rows its imports wrote. */
async function removeSyntheticEvents(prefix: string, email: string) {
  const owner = new Client({
    application_name: "provena_e2e_company_events",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    // Audit history is immutable to runtime writers; fixture cleanup removes
    // only this test's rows with triggers suspended, as the Member fixture does.
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.company_events where company_name like $1",
      [`${prefix}%`],
    );
    await owner.query(
      `delete from app.audit_events
       where action = 'company_events.imported'
         and member_id in (
           select id from app.members where email = $1::extensions.citext
         )`,
      [email],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(cleanupFailure, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

async function companyEventsPage(page: Page): Promise<Locator> {
  await waitForLandmark(
    page.getByRole("heading", { exact: true, level: 1, name: copy.title }),
  );
  return workspaceMain(page);
}

async function importCsv(page: Page, source: string, csv: string) {
  await page
    .getByLabel(copy.import.sourceLabel, { exact: true })
    .selectOption(source);
  await page.getByLabel(copy.import.fileLabel, { exact: true }).setInputFiles({
    buffer: Buffer.from(csv, "utf8"),
    mimeType: "text/csv",
    name: "company-events.csv",
  });
  await page.getByRole("button", { name: copy.import.submit }).click();
}

test("imports attributed company events idempotently and names invalid rows", async ({
  member,
  page,
}, testInfo) => {
  const prefix = `Synthetic Events ${randomUUID().slice(0, 8)}`;
  const layoffs = [
    "Company,Location_HQ,Laid_Off_Count,Date,Source,Percentage",
    `${prefix} Layoff Co,New York City,40,2026-08-01,https://example.test/news,0.1`,
    `${prefix} Shutdown Co,Remote,,2026-07-15,,1`,
  ].join("\n");
  try {
    await page.goto("/settings");
    await page.getByRole("link", { name: copy.link.open }).click();
    await expect(page).toHaveURL(/\/settings\/company-events$/u);
    const main = await companyEventsPage(page);
    await expect(
      main.getByText(copy.attributionNotice, { exact: true }),
    ).toBeVisible();

    await importCsv(page, "layoffs_fyi", layoffs);
    await expect(
      main.getByText("2 imported and 0 already recorded.", { exact: true }),
    ).toBeVisible();
    await expect(
      main.getByText(`${prefix} Layoff Co`, { exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("link", { name: "Source: Layoffs.fyi" }).first(),
    ).toHaveAttribute("href", "https://layoffs.fyi/");

    await importCsv(page, "layoffs_fyi", layoffs);
    await expect(
      main.getByText("0 imported and 2 already recorded.", { exact: true }),
    ).toBeVisible();

    await importCsv(
      page,
      "member_csv",
      [
        "company,kind,date",
        `${prefix} Freeze Co,hiring_freeze,2026-06-01`,
        `${prefix} Strike Co,strike,2026-06-01`,
      ].join("\n"),
    );
    await expect(
      main.getByText(copy.feedback.rowsTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel(copy.import.sourceLabel, { exact: true }),
    ).toHaveValue("member_csv");
    await expect(
      main.getByText(`Row 2: ${copy.feedback.rowIssues.invalid_kind}`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      main.getByText(`${prefix} Freeze Co`, { exact: true }),
    ).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "company-events-desktop-axe-results",
      page,
      testInfo,
    });
    await page.screenshot({
      fullPage: true,
      path: testInfo.outputPath("company-events-desktop.png"),
    });

    await page.setViewportSize({ width: 320, height: 800 });
    await page.reload();
    await companyEventsPage(page);
    await expect(
      page.getByRole("button", { name: copy.import.submit }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await expectNoAccessibilityViolations({
      attachmentName: "company-events-mobile-axe-results",
      page,
      testInfo,
    });
    await page.screenshot({
      fullPage: true,
      path: testInfo.outputPath("company-events-mobile.png"),
    });
  } finally {
    await removeSyntheticEvents(prefix, member.email);
  }
});
