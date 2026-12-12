import { randomUUID } from "node:crypto";

import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  syntheticMemberDisplayName,
  test as authenticatedTest,
} from "./authenticated-test";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";
import {
  bumpMarketCompanyLockVersion,
  databaseUtcDay,
  deleteMarketCompanies,
  insertMarketChange,
  insertMarketCompany,
  insertMarketSignal,
  readMarketCompanyListing,
  type MarketFixtureCompany,
} from "./market-signals-fixture";

const copy = englishMessages.Product.MarketSignals;
const shell = englishMessages.Product.Shell;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const notFoundCopy = englishMessages.AppState.notFound;
const authCopy = englishMessages.Product.Auth;
const overviewRoute = "/beta/market-signals";

const test = authenticatedTest.extend<{
  market: {
    companies: MarketFixtureCompany[];
    name: (label: string) => string;
  };
}>({
  market: async ({}, provide) => {
    const suffix = randomUUID().slice(0, 8);
    const companies: MarketFixtureCompany[] = [];
    try {
      await provide({
        companies,
        name: (label) => `Synthetic Market ${suffix} ${label}`,
      });
    } finally {
      // The market tables are global, so each story removes what it made, child rows first.
      await deleteMarketCompanies(companies);
    }
  },
});

async function company(
  market: {
    companies: MarketFixtureCompany[];
    name: (label: string) => string;
  },
  label: string,
  options: Omit<Parameters<typeof insertMarketCompany>[0], "name">,
): Promise<MarketFixtureCompany> {
  const made = await insertMarketCompany({
    ...options,
    name: market.name(label),
  });
  market.companies.push(made);
  return made;
}

/** `Nov 13, 2026`, the way a stored day reads on the page. */
function dayText(day: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00.000Z`));
}

const content = (page: Page): Locator =>
  page.locator('[data-slot="sidebar-inset"]');

const cardOf = (page: Page, name: string): Locator =>
  page
    .getByRole("heading", { level: 3, name })
    .locator("xpath=ancestor::li[1]");

async function openOverview(page: Page) {
  await page.goto(overviewRoute);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: copy.title }),
  );
}

async function openCompany(page: Page, target: MarketFixtureCompany) {
  await page.goto(`${overviewRoute}/${target.marketCompanyId}`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.name }),
  );
}

/** Writes the screenshot to the story's output folder and attaches that file. */
async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
  fullPage: boolean,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

async function expectNoOverflow(page: Page) {
  const overflow = await content(page).evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** A company with a strong news signal, a medium data rule and one signal that is not live. */
async function seedSignals(target: MarketFixtureCompany) {
  const news = await insertMarketSignal(target.marketCompanyId, {
    daysAgo: 10,
    kind: "layoffs",
    strength: "high",
  });
  const rule = await insertMarketSignal(target.marketCompanyId, {
    daysAgo: 40,
    kind: "stalled_funding",
    news: false,
    strength: "medium",
  });
  const hidden = await insertMarketSignal(target.marketCompanyId, {
    daysAgo: 3,
    kind: "rto_mandate",
    live: false,
    strength: "low",
  });
  return { hidden, news, rule };
}

test.describe("the Market signals screen under Beta", () => {
  test("opens from the second Beta link and marks it as the current page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/chat");
    const beta = page.getByRole("navigation", {
      name: sidebar.betaNavigationLabel,
    });
    await expect(beta).toBeVisible();
    await expect(beta.getByRole("link")).toHaveCount(2);
    const link = beta.getByRole("link", {
      exact: true,
      name: shell.marketSignals,
    });
    await expectHydrated(link);

    await link.click();

    await expect(page).toHaveURL(overviewRoute);
    await expect(
      page.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(
      beta.getByRole("link", { name: shell.autonomousSourcing }),
    ).not.toHaveAttribute("aria-current");
  });

  test("shows a company's score beside its live signals, with the strength, the day and the publisher's link", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Alpha", { score: 9_990 });
    const { hidden, news, rule } = await seedSignals(target);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page);

    const card = cardOf(page, target.name);
    await expect(card).toBeVisible();
    await expect(card.getByText("Openness score 9,990")).toBeVisible();
    const signals = card.getByRole("list", { name: copy.summary.signalsLabel });
    await expect(signals.getByRole("listitem")).toHaveCount(2);
    const newsItem = signals.getByRole("listitem").filter({
      hasText: copy.kinds.layoffs,
    });
    await expect(newsItem).toContainText(copy.strengths.high);
    await expect(newsItem).toContainText(
      `Happened ${dayText(await databaseUtcDay(10))}`,
    );
    const link = newsItem.getByRole("link");
    await expect(link).toHaveAttribute(
      "href",
      `https://news.example.test/e2e-${news.signalId}`,
    );
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/u);
    await expect(link).toHaveAttribute("rel", /noreferrer/u);
    await expect(link).toHaveText("news.example.test");
    await expect(link).toHaveAccessibleName(
      "Read on news.example.test (opens in a new tab)",
    );
    const ruleItem = signals.getByRole("listitem").filter({
      hasText: copy.kinds.stalled_funding,
    });
    await expect(ruleItem).toContainText(copy.strengths.medium);
    await expect(ruleItem).toContainText(copy.origins.funding_history);
    await expect(ruleItem.getByRole("link")).toHaveCount(0);
    // A signal that is not live is absent, and no evidence detail leaves the database.
    await expect(card).not.toContainText(copy.kinds.rto_mandate);
    await expect(content(page)).not.toContainText("secret-e2e-detail");
    expect(hidden.live).toBe(false);
    expect(rule.publisher).toBeNull();
  });

  test("shows no number for a company whose score is out of date, only the last known signals", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Stale", {
      score: 9_000,
      scoredDaysAgo: 3,
    });
    await seedSignals(target);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page);

    const card = cardOf(page, target.name);
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("Openness score");
    await expect(card).not.toContainText("9,000");
    await expect(
      card.getByRole("list", {
        name: `Last known signals, ${dayText(await databaseUtcDay(3))}`,
      }),
    ).toBeVisible();
    await expect(card).toContainText("Out of date");
  });

  test("lists the signals that changed today with Gained and Lost in words", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Changing", { score: 9_980 });
    const { hidden, news } = await seedSignals(target);
    await insertMarketChange(target.marketCompanyId, news.signalId, {
      change: "gained",
      daysAgo: 0,
      reason: "recorded",
    });
    await insertMarketChange(target.marketCompanyId, hidden.signalId, {
      change: "lost",
      daysAgo: 0,
      reason: "faded",
    });
    await insertMarketChange(target.marketCompanyId, hidden.signalId, {
      change: "gained",
      daysAgo: 1,
      reason: "recorded",
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page);

    const changes = page
      .getByRole("list", { name: copy.overview.changesTitle })
      .getByRole("listitem")
      .filter({ hasText: target.name });
    await expect(changes).toHaveCount(2);
    await expect(changes.filter({ hasText: copy.changes.gained })).toHaveCount(
      1,
    );
    await expect(changes.filter({ hasText: copy.changes.lost })).toHaveCount(1);
    await expect(
      changes.filter({ hasText: copy.changes.reasons.faded }),
    ).toContainText(copy.kinds.rto_mandate);
    await expect(
      changes.getByRole("link", { name: target.name }).first(),
    ).toHaveAttribute("href", `${overviewRoute}/${target.marketCompanyId}`);
  });

  test("has no form and no button on the overview", async ({
    market,
    page,
  }) => {
    const target = await company(market, "ReadOnly", { score: 9_970 });
    await seedSignals(target);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page);
    await expect(cardOf(page, target.name)).toBeVisible();

    await expect(content(page).locator("form")).toHaveCount(0);
    await expect(content(page).getByRole("button")).toHaveCount(0);
    await expect(content(page).getByRole("textbox")).toHaveCount(0);
  });

  test("shows the company page with every live signal, its history and its listing, read only until the dialog opens", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Detail", { score: 9_960 });
    const { news } = await seedSignals(target);
    await insertMarketChange(target.marketCompanyId, news.signalId, {
      change: "gained",
      daysAgo: 5,
      reason: "recorded",
    });
    await insertMarketChange(target.marketCompanyId, news.signalId, {
      change: "lost",
      daysAgo: 100,
      reason: "faded",
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openOverview(page);
    await page
      .getByRole("heading", { level: 3, name: target.name })
      .getByRole("link")
      .click();
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.name }),
    );

    await expect(page).toHaveURL(`${overviewRoute}/${target.marketCompanyId}`);
    await expect(page.getByText(copy.detail.status.tracked)).toBeVisible();
    const signals = page
      .getByRole("heading", { name: copy.detail.signalsTitle })
      .locator("xpath=ancestor::section[1]");
    await expect(signals.getByText("Openness score 9,960")).toBeVisible();
    await expect(signals.getByRole("listitem")).toHaveCount(2);
    const history = page.getByRole("list", { name: copy.detail.changesTitle });
    await expect(history.getByRole("listitem")).toHaveCount(1);
    await expect(history).toContainText(copy.changes.gained);
    await expect(history).toContainText(dayText(await databaseUtcDay(5)));
    await expect(page.getByText(copy.listing.none)).toBeVisible();
    await expect(content(page).locator("form")).toHaveCount(0);
    await expect(content(page).getByRole("button")).toHaveCount(1);
    await expect(
      content(page).getByRole("button", { name: copy.listing.markListed }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: copy.detail.back }),
    ).toHaveAttribute("href", overviewRoute);
  });

  for (const width of [320, 1280] as const) {
    test(`names a tender offer and a leadership arrival and says a tender offer appears only when it is reported publicly at ${String(width)}px`, async ({
      market,
      page,
    }, testInfo) => {
      const target = await company(market, "Tender", { score: 9_970 });
      await insertMarketSignal(target.marketCompanyId, {
        daysAgo: 12,
        kind: "tender_offer",
        strength: "medium",
      });
      await insertMarketSignal(target.marketCompanyId, {
        daysAgo: 20,
        kind: "leadership_arrival",
        strength: "high",
      });
      await page.setViewportSize({ width, height: 900 });
      await openCompany(page, target);

      const signals = page
        .getByRole("heading", { name: copy.detail.signalsTitle })
        .locator("xpath=ancestor::section[1]");
      const tender = signals.getByRole("listitem").filter({
        hasText: copy.kinds.tender_offer,
      });
      await expect(tender).toContainText(copy.strengths.medium);
      await expect(tender).toContainText(copy.coverage.tender_offer);
      const arrival = signals.getByRole("listitem").filter({
        hasText: copy.kinds.leadership_arrival,
      });
      await expect(arrival).toContainText(copy.strengths.high);
      await expect(arrival).not.toContainText(copy.coverage.tender_offer);
      await expectNoOverflow(page);
      await attachScreenshot(
        page,
        testInfo,
        `market-signals-tender-${String(width)}`,
        true,
      );
    });
  }

  test("says in words that a team signal names its team and counts for that team only, on a desktop and on a phone", async ({
    market,
    page,
  }, testInfo) => {
    const target = await company(market, "Team", { score: 9_960 });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 4,
      kind: "layoffs",
      strength: "medium",
    });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 6,
      functionKey: "customer_success",
      kind: "function_shrinking",
      news: false,
      strength: "high",
    });
    for (const width of [1280, 390] as const) {
      await page.setViewportSize({ width, height: 900 });
      await openCompany(page, target);

      const signals = page
        .getByRole("heading", { name: copy.detail.signalsTitle })
        .locator("xpath=ancestor::section[1]");
      const team = signals.getByRole("listitem").filter({
        hasText: copy.kinds.function_shrinking,
      });
      await expect(team).toContainText("Team: Customer success");
      await expect(team).toContainText(copy.item.teamOnly);
      await expect(team).toContainText(copy.origins.team_headcount_history);
      const companyWide = signals.getByRole("listitem").filter({
        hasText: copy.kinds.layoffs,
      });
      await expect(companyWide).not.toContainText(copy.item.teamOnly);
      await attachScreenshot(
        page,
        testInfo,
        `market-team-signal-${width}`,
        true,
      );
    }
  });

  test("shows how open a company is for a team with the reasons, on a desktop and on a phone, and follows a choice made by keyboard", async ({
    market,
    page,
  }, testInfo) => {
    const target = await company(market, "Openness", { score: 50 });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 10,
      detail: "scale_major",
      kind: "layoffs",
      strength: "high",
    });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 20,
      evidence: {
        anchorHeadcount: 500,
        anchorMonths: 6,
        anchorProvider: "exa",
        declineBp: 1200,
        nowHeadcount: 440,
        nowProvider: "exa",
        pairCount: 3,
        scaleBp: null,
      },
      kind: "headcount_shrinking",
      news: false,
      strength: "medium",
    });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 3,
      evidence: {
        anchorMonth: "2026-05-01",
        companyBase: 400,
        companyDeclineBp: 100,
        companyNow: 396,
        declineBp: 1786,
        periodMonth: "2026-11-01",
        teamBase: 84,
        teamNow: 69,
      },
      functionKey: "sales",
      kind: "function_shrinking",
      news: false,
      strength: "high",
    });
    for (const width of [1280, 390] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${overviewRoute}/${target.marketCompanyId}?team=sales`);
      await waitForLandmark(
        page.getByRole("heading", { level: 1, name: target.name }),
      );

      const section = page
        .getByRole("heading", { name: copy.teamOpenness.title })
        .locator("xpath=ancestor::section[1]");
      await expect(section.getByText("80 for a role in Sales")).toBeVisible();
      await expect(section.getByText("Company score 50")).toBeVisible();
      const reasons = section.getByRole("list", {
        name: copy.teamOpenness.reasonsLabel,
      });
      await expect(reasons.getByRole("listitem")).toHaveCount(3);
      const teamReason = reasons.getByRole("listitem").filter({
        hasText: "Sales headcount fell from 84 to 69 in 6 months",
      });
      await expect(teamReason).toContainText(copy.teamOpenness.scopeTeam);
      await expect(teamReason).toContainText(copy.teamOpenness.whileTrue);
      const wholeCompany = reasons.getByRole("listitem").filter({
        hasText: "Reported major layoffs",
      });
      await expect(wholeCompany).toContainText(copy.teamOpenness.scopeCompany);
      await expect(wholeCompany).toContainText(/Counts until/u);
      await expect(
        section.getByRole("link", { name: copy.functions.sales }),
      ).toHaveAttribute("aria-current", "true");
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `market-signals-team-openness-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `market-signals-team-openness-${width}`,
        true,
      );
    }

    await page.setViewportSize({ width: 390, height: 900 });
    const legal = page
      .getByRole("group", { name: copy.teamOpenness.teamLabel })
      .getByRole("link", { name: copy.functions.legal });
    await legal.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\?team=legal$/u);
    await expect(page.getByText("50 for a role in Legal")).toBeVisible();
    await expect(
      page.getByText("Sales headcount fell from 84 to 69 in 6 months"),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("list", { name: copy.teamOpenness.reasonsLabel })
        .getByRole("listitem"),
    ).toHaveCount(2);

    await page.goto(
      `${overviewRoute}/${target.marketCompanyId}?team=astronaut`,
    );
    await expect(page.getByText(copy.teamOpenness.choose)).toBeVisible();
    await expect(page.getByText(/for a role in/u)).toHaveCount(0);
  });

  test("shows no number for a team when the company's score is out of date", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Stale openness", {
      score: 50,
      scoredDaysAgo: 3,
    });
    await insertMarketSignal(target.marketCompanyId, {
      daysAgo: 10,
      detail: "scale_major",
      kind: "layoffs",
      strength: "high",
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${overviewRoute}/${target.marketCompanyId}?team=sales`);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.name }),
    );

    await expect(
      page.getByText(
        `Not worked out since ${dayText(await databaseUtcDay(3))}, so there is no score.`,
      ),
    ).toBeVisible();
    await expect(page.getByText(/for a role in/u)).toHaveCount(0);
  });

  test("says a dormant company is dormant under a team, not that it was never scored", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Dormant openness", {
      dormant: true,
      score: 0,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${overviewRoute}/${target.marketCompanyId}?team=sales`);
    await waitForLandmark(
      page.getByRole("heading", { level: 1, name: target.name }),
    );

    await expect(page.getByText(copy.teamOpenness.dormant)).toBeVisible();
    await expect(page.getByText(copy.teamOpenness.unscored)).toHaveCount(0);
    await expect(page.getByText(/for a role in/u)).toHaveCount(0);
  });

  test("says an id that is not a company is not found", async ({ page }) => {
    for (const id of ["not-a-uuid", randomUUID()]) {
      await page.goto(`${overviewRoute}/${id}`);

      await expect(page).toHaveTitle(notFoundCopy.documentTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: notFoundCopy.title }),
      ).toBeVisible();
    }
  });
});

test.describe("who may read the market signals", () => {
  test("fails a revoked Member closed on both routes", async ({
    market,
    page,
    revokeMember,
  }) => {
    const target = await company(market, "Revoked", { score: 9_950 });
    await page.goto(overviewRoute);
    await revokeMember();

    await page.goto(overviewRoute);
    await expect(page).toHaveURL("/not-authorized");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: authCopy.notAuthorized.title,
        exact: true,
      }),
    ).toBeVisible();

    await page.goto(`${overviewRoute}/${target.marketCompanyId}`);
    await expect(page).toHaveURL("/not-authorized");
  });
});

test.describe("the listing day of a company", () => {
  async function openDialog(page: Page, label: string): Promise<Locator> {
    const trigger = page.getByRole("button", { exact: true, name: label });
    await expectHydrated(trigger);
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    return dialog;
  }
  const dayField = (dialog: Locator) =>
    dialog.getByLabel(copy.listing.dateLabel, { exact: true });

  test("is set with the keyboard alone, announced, named, audited and focused on the heading", async ({
    market,
    page,
    syntheticSession,
  }) => {
    const target = await company(market, "Listing", { score: 9_940 });
    await seedSignals(target);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompany(page, target);
    const day = await databaseUtcDay(30);

    const dialog = await openDialog(page, copy.listing.markListed);
    await dayField(dialog).fill(day);
    await dayField(dialog).press("Enter");

    await expect(dialog).toBeHidden();
    await expect(page.getByText(copy.listing.saved)).toBeVisible();
    await expect(
      page.getByText(
        `Marked listed on ${dayText(day)} by ${syntheticMemberDisplayName}`,
        { exact: false },
      ),
    ).toBeVisible();
    await expect(page.getByText(copy.listing.pendingRefresh)).toBeVisible();
    await expect(
      page.getByRole("heading", { exact: true, name: copy.listing.title }),
    ).toBeFocused();
    const stored = await readMarketCompanyListing(target.marketCompanyId);
    expect(stored).toEqual({
      auditAfterKeys: ["listedOn", "marketCompanyId"],
      auditBeforeKeys: ["listedOn"],
      auditCount: 1,
      listedOn: day,
      lockVersion: 1,
      origin: "member",
      setByMemberId: syntheticSession.ids.memberId,
    });
  });

  test("is changed, then marked not listed", async ({ market, page }) => {
    const target = await company(market, "Changing day", { score: 9_930 });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompany(page, target);
    const first = await databaseUtcDay(30);
    const second = await databaseUtcDay(20);

    let dialog = await openDialog(page, copy.listing.markListed);
    await dayField(dialog).fill(first);
    await dayField(dialog).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(`Marked listed on ${dayText(first)}`, { exact: false }),
    ).toBeVisible();

    dialog = await openDialog(page, copy.listing.changeDate);
    await expect(dayField(dialog)).toHaveValue(first);
    await dayField(dialog).fill(second);
    await dayField(dialog).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(`Marked listed on ${dayText(second)}`, { exact: false }),
    ).toBeVisible();
    expect(
      (await readMarketCompanyListing(target.marketCompanyId)).lockVersion,
    ).toBe(2);

    dialog = await openDialog(page, copy.listing.changeDate);
    await dialog
      .getByRole("button", { name: copy.listing.markNotListed })
      .click();
    await expect(dialog).toBeHidden();

    await expect(page.getByText(copy.listing.savedCleared)).toBeVisible();
    await expect(
      page.getByText(`Marked not listed by ${syntheticMemberDisplayName}`, {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.listing.markListed }),
    ).toBeVisible();
    const stored = await readMarketCompanyListing(target.marketCompanyId);
    expect(stored).toMatchObject({
      auditAfterKeys: ["listedOn", "marketCompanyId"],
      auditBeforeKeys: ["listedOn"],
      auditCount: 3,
      listedOn: null,
      lockVersion: 3,
      origin: "member",
    });
  });

  test("refuses a day in the future with an error on the field and stores nothing", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Future", { score: 9_920 });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompany(page, target);

    const dialog = await openDialog(page, copy.listing.markListed);
    await dayField(dialog).fill("2999-01-01");
    await dayField(dialog).press("Enter");

    await expect(dialog.getByRole("alert")).toHaveText(
      copy.listing.errors.date_out_of_range,
    );
    await expect(dayField(dialog)).toHaveAttribute("aria-invalid", "true");
    await expect(dayField(dialog)).toBeFocused();
    const stored = await readMarketCompanyListing(target.marketCompanyId);
    expect(stored).toMatchObject({
      auditCount: 0,
      listedOn: null,
      origin: null,
    });
  });

  test("answers a page that went stale with the current day, and saves on the second confirmation", async ({
    market,
    page,
  }) => {
    const target = await company(market, "Stale lock", { score: 9_910 });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompany(page, target);
    const day = await databaseUtcDay(15);

    const dialog = await openDialog(page, copy.listing.markListed);
    await bumpMarketCompanyLockVersion(target.marketCompanyId);
    await dayField(dialog).fill(day);
    await dayField(dialog).press("Enter");

    const alert = dialog.getByRole("alert");
    await expect(alert).toHaveText(copy.listing.errors.conflict);
    await expect(alert).toBeFocused();
    expect(
      await readMarketCompanyListing(target.marketCompanyId),
    ).toMatchObject({ auditCount: 0, listedOn: null, lockVersion: 1 });

    await dayField(dialog).fill(day);
    await dayField(dialog).press("Enter");

    await expect(dialog).toBeHidden();
    await expect(page.getByText(copy.listing.saved)).toBeVisible();
    expect(
      await readMarketCompanyListing(target.marketCompanyId),
    ).toMatchObject({
      auditCount: 1,
      listedOn: day,
      lockVersion: 2,
      origin: "member",
    });
  });

  test("sends a Member who was revoked while the dialog was open to the not-authorized page, storing nothing", async ({
    market,
    page,
    revokeMember,
  }) => {
    const target = await company(market, "Revoked save", { score: 9_900 });
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompany(page, target);

    const dialog = await openDialog(page, copy.listing.markListed);
    await dayField(dialog).fill(await databaseUtcDay(30));
    await revokeMember();
    await dayField(dialog).press("Enter");

    await expect(page).toHaveURL("/not-authorized");
    expect(
      await readMarketCompanyListing(target.marketCompanyId),
    ).toMatchObject({ auditCount: 0, listedOn: null, origin: null });
  });
});

test.describe("on a phone", () => {
  for (const width of [320, 390] as const) {
    test(`fits ${width}px with no accessibility violations on the overview, the company page and the open dialog`, async ({
      market,
      page,
    }, testInfo) => {
      const target = await company(market, "Phone", { score: 9_890 });
      const { news } = await seedSignals(target);
      await insertMarketChange(target.marketCompanyId, news.signalId, {
        change: "gained",
        daysAgo: 0,
        reason: "recorded",
      });
      await page.setViewportSize({ width, height: 700 });

      await openOverview(page);
      await expect(cardOf(page, target.name)).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `market-signals-overview-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `market-signals-overview-${width}`,
        true,
      );

      await openCompany(page, target);
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `market-signals-company-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `market-signals-company-${width}`,
        true,
      );

      const trigger = page.getByRole("button", {
        name: copy.listing.markListed,
      });
      await expectHydrated(trigger);
      await trigger.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `market-signals-dialog-${width}`,
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `market-signals-dialog-${width}`,
        false,
      );
    });
  }

  test("has no accessibility violations at desktop width", async ({
    market,
    page,
  }, testInfo) => {
    const target = await company(market, "Desktop", { score: 9_880 });
    await seedSignals(target);
    await page.setViewportSize({ width: 1280, height: 900 });

    await openOverview(page);
    await expect(cardOf(page, target.name)).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "market-signals-overview-desktop",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "market-signals-overview-desktop",
      true,
    );

    await openCompany(page, target);
    const trigger = page.getByRole("button", { name: copy.listing.markListed });
    await expectHydrated(trigger);
    await trigger.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "market-signals-dialog-desktop",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "market-signals-dialog-desktop",
      false,
    );
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    for (const width of [320, 1280] as const) {
      test(`has no accessibility violations at ${width}px`, async ({
        market,
        page,
      }, testInfo) => {
        const target = await company(market, "Dark", { score: 9_870 });
        await seedSignals(target);
        await page.setViewportSize({ width, height: 800 });

        await openOverview(page);
        await expect(cardOf(page, target.name)).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `market-signals-overview-dark-${width}`,
          page,
          testInfo,
        });
        await attachScreenshot(
          page,
          testInfo,
          `market-signals-overview-dark-${width}`,
          true,
        );

        await openCompany(page, target);
        await expectNoAccessibilityViolations({
          attachmentName: `market-signals-company-dark-${width}`,
          page,
          testInfo,
        });
        const trigger = page.getByRole("button", {
          name: copy.listing.markListed,
        });
        await expectHydrated(trigger);
        await trigger.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `market-signals-dialog-dark-${width}`,
          page,
          testInfo,
        });
        await attachScreenshot(
          page,
          testInfo,
          `market-signals-dialog-dark-${width}`,
          false,
        );
      });
    }
  });
});
