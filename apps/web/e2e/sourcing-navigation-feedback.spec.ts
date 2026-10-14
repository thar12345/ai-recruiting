import {
  expect,
  type Locator,
  type Page,
  type Route,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  chatMenuItem,
  chatSelectorLabel,
  expectViewedChat,
  openChatMenu,
} from "./sourcing-chat-locators";
import {
  openReviewStep,
  reviewRunPicker,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingChatThread,
  createSourcingFixture,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const common = englishMessages.Product.Common;
const roleCopy = englishMessages.Product.Role;
const sourcing = roleCopy.sourcing;
const steps = sourcing.steps;
const results = sourcing.results;

/** The most a click may take to show a change on screen. */
const feedbackBudgetMs = 100;

const viewports = [
  { height: 800, name: "1280", width: 1280 },
  { height: 844, name: "390", width: 390 },
] as const;

const opening = (target: string) => common.opening.replace("{target}", target);

const legacySpec = Object.freeze({
  filters: Object.freeze([
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Engineer"]),
    },
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/** One twelve-to-twenty-four month tenure requirement: a Match and a Near
 * miss need nothing from a model. */
const tenureSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "tenure-in-role",
      label: "12-24 months in current role",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: 12,
        max: 24,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

function monthsAgo(months: number) {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day" as const, value: date.toISOString().slice(0, 10) };
}

function tenureRow(
  fullName: string,
  providerRank: number,
  tenureMonths: number,
): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          startDate: monthsAgo(tenureMonths),
          title: "Account Executive",
        }),
      ]),
    }),
    fullName,
    linkedinUrl: `https://www.linkedin.com/in/${fullName
      .toLowerCase()
      .replaceAll(" ", "-")}`,
    providerRank,
  });
}

function candidateRows(
  count: number,
  prefix: string,
): SourcingRunResultFixtureRow[] {
  return Array.from({ length: count }, (_, index) => ({
    currentCompanyName: "Acme",
    currentTitle: "Engineer",
    fullName: `Candidate ${index + 1}`,
    headline: "Saved provider headline",
    linkedinUrl: `https://www.linkedin.com/in/${prefix}-${index + 1}`,
    providerRank: index + 1,
  }));
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page
    .getByRole("button", { exact: true, name: sourcing.footer.runSearch })
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

/** A chat of its own with an approved strategy and one completed run. */
async function chatWithCompletedRun(
  page: Page,
  fixture: Readonly<{ memberId: string; roleId: string }>,
  title: string,
  rowCount: number,
  prefix: string,
) {
  const thread = await createSourcingChatThread(fixture.roleId, title);
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    legacySpec,
    "Engineer",
    "No ranking criteria yet.",
    thread.id,
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${thread.id}`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page);
  const run = await settleQueuedSourcingRun(
    fixture.roleId,
    candidateRows(rowCount, prefix),
  );
  return { runId: run.runId, threadId: thread.id };
}

/**
 * Times a click to the first frame that shows any change to the page. The
 * listener runs in the capture phase on `window`, so it marks the click
 * before the page's own handlers; a `MutationObserver` marks the first change
 * the click causes, and the next animation frame marks the paint. The browser
 * reports the span as a `performance.measure`.
 */
async function installFeedbackProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // The probe's state lives on `document`, so the script never needs the
    // global object.
    const probe = { armed: false };
    Object.defineProperty(document, "feedbackProbe", { value: probe });
    addEventListener(
      "click",
      () => {
        if (!probe.armed) return;
        probe.armed = false;
        performance.mark("feedback-click");
        const observer = new MutationObserver(() => {
          observer.disconnect();
          performance.mark("feedback-mutation");
          requestAnimationFrame(() => {
            performance.mark("feedback-paint");
            performance.measure(
              "feedback-click-to-paint",
              "feedback-click",
              "feedback-paint",
            );
          });
        });
        observer.observe(document, {
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
      },
      true,
    );
  });
}

async function armFeedbackProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    performance.clearMarks();
    performance.clearMeasures();
    (
      document as unknown as { feedbackProbe: { armed: boolean } }
    ).feedbackProbe.armed = true;
  });
}

async function readFeedbackMs(page: Page): Promise<number> {
  await expect
    .poll(() =>
      page.evaluate(
        () => performance.getEntriesByName("feedback-click-to-paint").length,
      ),
    )
    .toBeGreaterThan(0);
  return page.evaluate(
    () => performance.getEntriesByName("feedback-click-to-paint")[0]!.duration,
  );
}

/**
 * Makes every navigation inside the Role a cold one and lets the spec hold
 * its server answer. A prefetch is refused, so a click never finds the page
 * ready in the router's cache and has to wait for the request; while the hold
 * is on, the request for the page's data waits until `release`.
 */
async function controlNavigation(page: Page, roleId: string) {
  const held: Route[] = [];
  let holding = false;
  await page.route(
    (url) => url.pathname.startsWith(`/roles/${roleId}`),
    async (route) => {
      const request = route.request();
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        new URL(request.url()).pathname,
      );
      if (described === null || described.method !== "GET") {
        await route.continue();
        return;
      }
      if (described.kind === "prefetch") {
        await route.abort();
        return;
      }
      if (!holding) {
        await route.continue();
        return;
      }
      held.push(route);
    },
  );
  return Object.freeze({
    hold: () => {
      holding = true;
    },
    held: () => held.length,
    release: async () => {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
    },
  });
}

type Navigation = Awaited<ReturnType<typeof controlNavigation>>;

/**
 * One click, held at the server: the click is timed, the screen is read while
 * the answer has not arrived, then the answer is let through and the landed
 * page is read.
 */
async function clickWhileHeld(
  page: Page,
  navigation: Navigation,
  testInfo: TestInfo,
  label: string,
  moves: Readonly<{
    click: () => Promise<void>;
    landed: () => Promise<void>;
    shown: () => Promise<void>;
    whileHeld?: () => Promise<void>;
  }>,
): Promise<void> {
  navigation.hold();
  await armFeedbackProbe(page);
  await moves.click();
  await moves.shown();
  await expect.poll(() => navigation.held()).toBeGreaterThan(0);
  const elapsed = await readFeedbackMs(page);
  await testInfo.attach(`${label} click to first paint`, {
    body: `${elapsed.toFixed(1)} ms`,
    contentType: "text/plain",
  });
  expect(elapsed, `${label} took ${elapsed.toFixed(1)} ms`).toBeLessThan(
    feedbackBudgetMs,
  );
  await moves.whileHeld?.();
  await navigation.release();
  await moves.landed();
}

function stepLink(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: steps.navLabel })
    .getByRole("link", { name: new RegExp(label, "u") });
}

function roleTab(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: roleCopy.header.tabsLabel })
    .getByRole("link", { name: label, exact: true });
}

/** The hint inside a link, which reads `data-pending` while it is waiting. */
function hintOf(link: Locator): Locator {
  return link.locator('[data-slot="link-pending-hint"]');
}

function announced(page: Page, text: string | RegExp): Locator {
  return page.getByRole("status").filter({ hasText: text });
}

/** Two chats, each with a finished run: "NYC sellers" is the newest with three
 * people, "Fintech ICs" has thirty, so it has a second page. */
async function seedTwoChats(page: Page, memberId: string) {
  const fixture = await createSourcingFixture(memberId);
  const fintech = await chatWithCompletedRun(
    page,
    fixture,
    "Fintech ICs",
    30,
    "pro-435-a",
  );
  const sellers = await chatWithCompletedRun(
    page,
    fixture,
    "NYC sellers",
    3,
    "pro-435-b",
  );
  return { fintech, roleId: fixture.roleId, sellers };
}

test("answers a step pill click within 100 ms and announces the move", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  const chat = await chatWithCompletedRun(
    page,
    fixture,
    "Fintech ICs",
    3,
    "pro-435-step",
  );
  await installFeedbackProbe(page);
  await page.setViewportSize({ height: 800, width: 1280 });
  const navigation = await controlNavigation(page, fixture.roleId);
  await page.goto(
    `/roles/${fixture.roleId}/sourcing?thread=${chat.threadId}&run=${chat.runId}`,
  );
  await openReviewStep(page);

  await clickWhileHeld(page, navigation, testInfo, "step pill", {
    click: () => stepLink(page, steps.setup).click(),
    landed: async () => {
      await expect(page).toHaveURL(/[?&]step=setup/u);
      await expect(announced(page, opening(steps.setup))).toHaveCount(0);
    },
    shown: async () => {
      await expect(stepLink(page, steps.setup)).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(stepLink(page, steps.review)).not.toHaveAttribute(
        "aria-current",
      );
      await expect(announced(page, opening(steps.setup))).toHaveText(
        opening(steps.setup),
      );
    },
  });
});

for (const viewport of viewports) {
  test(`answers every Sourcing navigation click within 100 ms at ${viewport.name} width`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const { fintech, roleId, sellers } = await seedTwoChats(
      page,
      syntheticSession.ids.memberId,
    );
    await installFeedbackProbe(page);
    await page.setViewportSize({
      height: viewport.height,
      width: viewport.width,
    });
    const navigation = await controlNavigation(page, roleId);
    const sourcingPath = `/roles/${roleId}/sourcing`;
    await page.goto(`${sourcingPath}?thread=${sellers.threadId}`);
    await openReviewStep(page);
    await expectViewedChat(page, "NYC sellers");

    // The step pill: current at once, with the move announced.
    await clickWhileHeld(page, navigation, testInfo, "step pill", {
      click: () => stepLink(page, steps.setup).click(),
      landed: async () => {
        await expect(page).toHaveURL(/[?&]step=setup/u);
        await expect(announced(page, opening(steps.setup))).toHaveCount(0);
      },
      shown: async () => {
        await expect(stepLink(page, steps.setup)).toHaveAttribute(
          "aria-current",
          "page",
        );
        await expect(stepLink(page, steps.review)).not.toHaveAttribute(
          "aria-current",
        );
        await expect(announced(page, opening(steps.setup))).toHaveText(
          opening(steps.setup),
        );
      },
      whileHeld: () =>
        expectNoAccessibilityViolations({
          attachmentName: `pending-step-${viewport.name}`,
          page,
          testInfo,
        }),
    });
    await openReviewStep(page);

    // The role header's tab: current at once.
    await clickWhileHeld(page, navigation, testInfo, "role tab", {
      click: () => roleTab(page, roleCopy.header.tabs.candidates).click(),
      landed: async () => {
        await expect(page).toHaveURL(new RegExp(`/roles/${roleId}/candidates`));
        await expect(
          roleTab(page, roleCopy.header.tabs.candidates),
        ).toHaveAttribute("aria-current", "page");
      },
      shown: async () => {
        await expect(
          roleTab(page, roleCopy.header.tabs.candidates),
        ).toHaveAttribute("aria-current", "page");
        await expect(
          roleTab(page, roleCopy.header.tabs.sourcing),
        ).not.toHaveAttribute("aria-current");
        await expect(
          announced(page, opening(roleCopy.header.tabs.candidates)),
        ).toHaveText(opening(roleCopy.header.tabs.candidates));
      },
    });
    await page.goto(`${sourcingPath}?thread=${sellers.threadId}`);
    await openReviewStep(page);
    await expectViewedChat(page, "NYC sellers");

    // The run picker's item: the trigger names the chosen run and spins.
    await reviewRunPicker(page).click();
    const otherRun = page.getByRole("menuitem", {
      name: /Chat: Fintech ICs$/u,
    });
    await expect(otherRun).toBeVisible();
    await clickWhileHeld(page, navigation, testInfo, "run picker item", {
      click: () => otherRun.click(),
      landed: async () => {
        await expect(page).toHaveURL(new RegExp(`run=${fintech.runId}`));
        await expectViewedChat(page, "Fintech ICs");
        await expect(reviewRunPicker(page)).toHaveText(
          /^Run 1 · .+ · 30 undecided$/u,
        );
      },
      shown: async () => {
        await expect(reviewRunPicker(page)).toHaveText(
          /^Run 1 · .+ · 30 undecided · Chat: Fintech ICs$/u,
        );
        await expect(
          reviewRunPicker(page).locator(".animate-spin"),
        ).toHaveCount(1);
        await expect(announced(page, /^Opening Run 1 · /u)).toBeAttached();
      },
    });

    // Page 2: the Next link pulses and the load is announced.
    const next = page.getByRole("link", {
      exact: true,
      name: results.pagination.next,
    });
    await clickWhileHeld(page, navigation, testInfo, "page 2", {
      click: () => next.click(),
      landed: async () => {
        await expect(page).toHaveURL(/resultsPage=2/u);
        await expect(announced(page, "26–30 of 30 candidates")).toBeVisible();
      },
      shown: async () => {
        await expect(hintOf(next)).toHaveAttribute("data-pending", "true");
        await expect(announced(page, results.loading)).toHaveText(
          results.loading,
        );
        await expect(page.locator('[aria-busy="true"]')).not.toHaveCount(0);
      },
    });

    // A filter: the select holds the new value while the page loads, and
    // stays usable.
    await page.getByRole("combobox", { exact: true, name: "Decision" }).click();
    const undecided = page.getByRole("option", {
      exact: true,
      name: results.filters.decisionUndecided,
    });
    await clickWhileHeld(page, navigation, testInfo, "decision filter", {
      click: () => undecided.click(),
      landed: async () => {
        await expect(page).toHaveURL(/resultsReview=undecided/u);
        await expect(announced(page, results.loading)).toHaveCount(0);
      },
      shown: async () => {
        await expect(
          page.getByRole("combobox", { exact: true, name: "Decision" }),
        ).toHaveText(results.filters.decisionUndecided);
        await expect(
          page.getByRole("combobox", { exact: true, name: "Decision" }),
        ).toBeEnabled();
        await expect(announced(page, results.loading)).toHaveText(
          results.loading,
        );
      },
    });

    // A chat: the trigger names the chat being opened.
    await openChatMenu(page);
    const sellersItem = chatMenuItem(page, "NYC sellers");
    await clickWhileHeld(page, navigation, testInfo, "chat item", {
      click: () => sellersItem.click(),
      landed: () => expectViewedChat(page, "NYC sellers"),
      shown: async () => {
        await expect(
          page.getByRole("button", {
            exact: true,
            name: chatSelectorLabel(
              sourcing.threads.tabOpening.replace("{title}", "NYC sellers"),
            ),
          }),
        ).toBeVisible();
        await expect(announced(page, opening("NYC sellers"))).toHaveText(
          opening("NYC sellers"),
        );
      },
    });

    await sourcingWorkspace(page);
    await expectNoAccessibilityViolations({
      attachmentName: `settled-${viewport.name}`,
      page,
      testInfo,
    });
  });
}

test("answers a band tab click within 100 ms and keeps both tabs usable", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    tenureSpec,
    "Current title includes Account Executive",
    "Requirement: 12-24 months in current role",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page);
  await settleQueuedSourcingRun(fixture.roleId, [
    tenureRow("Morgan Match", 1, 18),
    tenureRow("Mia Match", 2, 20),
    tenureRow("Nia Nearmiss", 3, 27),
  ]);
  await installFeedbackProbe(page);
  const navigation = await controlNavigation(page, fixture.roleId);
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await openReviewStep(page);

  const nearMisses = page.getByRole("tab", { name: "Near misses (1)" });
  const matches = page.getByRole("tab", { name: "Matches (2)" });
  await expect(matches).toHaveAttribute("aria-selected", "true");
  await clickWhileHeld(page, navigation, testInfo, "band tab", {
    click: () => nearMisses.click(),
    landed: async () => {
      await expect(page).toHaveURL(/resultsBand=near_miss/u);
      await expect(nearMisses).toHaveAttribute("aria-selected", "true");
    },
    shown: async () => {
      await expect(nearMisses).toHaveAttribute("aria-selected", "true");
      await expect(matches).toHaveAttribute("aria-selected", "false");
      await expect(matches).toBeEnabled();
      await expect(announced(page, results.loading)).toHaveText(
        results.loading,
      );
    },
  });
});

test.describe("with reduced motion", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("shows the pending mark without animation, keeps focus visible and reaches a step by keyboard", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const { fintech, roleId } = await seedTwoChats(
      page,
      syntheticSession.ids.memberId,
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installFeedbackProbe(page);
    const navigation = await controlNavigation(page, roleId);
    await page.goto(
      `/roles/${roleId}/sourcing?thread=${fintech.threadId}&run=${fintech.runId}`,
    );
    await openReviewStep(page);

    // Page 2's link pulses for a Member who allows motion; here it only shows.
    const next = page.getByRole("link", {
      exact: true,
      name: results.pagination.next,
    });
    await clickWhileHeld(page, navigation, testInfo, "page 2 reduced", {
      click: () => next.click(),
      landed: async () => {
        await expect(page).toHaveURL(/resultsPage=2/u);
      },
      shown: async () => {
        const hint = hintOf(next);
        await expect(hint).toHaveAttribute("data-pending", "true");
        await expect(hint).toBeVisible();
        const animation = await hint.evaluate(
          (element) => getComputedStyle(element).animationName,
        );
        expect(animation).toBe("none");
      },
      whileHeld: () =>
        expectNoAccessibilityViolations({
          attachmentName: "pending-page-reduced-motion",
          page,
          testInfo,
        }),
    });

    // Focus ring: reached by keyboard, a step link matches :focus-visible.
    const setup = stepLink(page, steps.setup);
    await setup.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(setup).toBeFocused();
    expect(
      await setup.evaluate((element) => element.matches(":focus-visible")),
    ).toBe(true);

    // Enter on the focused step answers at once, too.
    navigation.hold();
    await page.keyboard.press("Enter");
    await expect(setup).toHaveAttribute("aria-current", "page");
    await expect(announced(page, opening(steps.setup))).toHaveText(
      opening(steps.setup),
    );
    await expect.poll(() => navigation.held()).toBeGreaterThan(0);
    await navigation.release();
    await expect(page).toHaveURL(/[?&]step=setup/u);
    await expectNoAccessibilityViolations({
      attachmentName: "settled-reduced-motion",
      page,
      testInfo,
    });
  });
});
