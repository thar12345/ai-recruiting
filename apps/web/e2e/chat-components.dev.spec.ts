import { randomUUID } from "node:crypto";

import type { BrowserContext, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import {
  accessibilityRuleGroups,
  expectNoAccessibilityViolations,
} from "./accessibility";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  createSyntheticSession,
  removeSyntheticMember,
} from "./synthetic-member-session";

const kit = englishMessages.DesignSystem.chatKit;
const chat = englishMessages.Product.Chat;
const decisionSwitch =
  englishMessages.Product.Role.sourcing.results.decision.switch;

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 800, name: "desktop", width: 1280 },
] as const;
const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];

async function openKit(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  const response = await page.goto("/dev/design-system/chat");

  expect(response?.status()).toBe(200);
  await waitForLandmark(page.getByRole("main"));
  await expect(
    page.getByRole("heading", { level: 1, name: kit.title }),
  ).toBeVisible();
}

async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function focusIsInside(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (document.activeElement?.closest('[role="dialog"]') ?? null) !== null,
  );
}

// Past the first or last control the dialog's focus guard holds focus for a
// moment before it hands focus back to the dialog, so a trapped Tab settles
// inside the dialog rather than lands there at once.
async function expectFocusInsideDialog(page: Page): Promise<void> {
  await expect.poll(() => focusIsInside(page)).toBe(true);
}

test.describe("chat component kit", () => {
  // The proxy redirects anonymous readiness checks before Next compiles this
  // protected page, so compile it with an owned synthetic session first.
  test.beforeAll(async ({ browser, localAuthRuntime }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    if (baseURL !== "http://127.0.0.1:3101") {
      throw new Error(
        "Chat kit preparation requires the local development suite.",
      );
    }
    const ids = Object.freeze({
      authUserId: randomUUID(),
      identityId: randomUUID(),
      memberId: randomUUID(),
    });
    let context: BrowserContext | undefined;
    try {
      const session = await createSyntheticSession(localAuthRuntime, ids);
      context = await browser.newContext({
        baseURL,
        storageState: session.storageState,
      });
      await context.route("https://www.google.com/s2/favicons**", (route) =>
        route.fulfill({ status: 404 }),
      );
      const page = await context.newPage();
      await page.setViewportSize(viewports[0]);
      await openKit(page, "light");
    } finally {
      try {
        await context?.close();
      } finally {
        await removeSyntheticMember(
          ids,
          `e2e-allowlist-${ids.memberId}@example.invalid`,
        );
      }
    }
  });

  for (const viewport of viewports) {
    for (const theme of themes) {
      test(`shows every component and state at ${String(viewport.width)} px in ${theme} mode`, async ({
        page,
      }) => {
        await page.setViewportSize(viewport);
        await openKit(page, theme);

        for (const name of Object.values(kit.groups)) {
          await expect(
            page.getByRole("heading", { exact: true, level: 3, name }),
          ).toBeVisible();
        }
        await expect(
          page.getByText(chat.labels.suppressed, { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: chat.notices.conflict.title }),
        ).toBeVisible();
        await expect(
          page
            .getByRole("heading", {
              exact: true,
              level: 3,
              name: kit.groups.detailsExpired,
            })
            .locator("xpath=following-sibling::div[1]")
            .getByRole("status")
            .filter({ hasText: chat.notices.expired.title }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", {
            exact: true,
            name: chat.notices.interrupted.retrying,
          }),
        ).toBeDisabled();
        await expect(
          page.getByRole("status").filter({ hasText: chat.toolResult.loading }),
        ).not.toHaveCount(0);

        // The search brief in each state, and its question as a preview that
        // can be answered but never saves.
        await expect(page.getByText(/^\d+ gaps$/u).first()).toBeVisible();
        await expect(
          page.getByText(chat.sourcingBrief.ready, { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page
            .getByRole("button", {
              exact: true,
              name: chat.sourcingBrief.question.submit,
            })
            .first(),
        ).toBeVisible();
        await expect(
          page
            .getByRole("list", {
              name: chat.toolResult.companyLookup.listLabel,
            })
            .first(),
        ).toBeVisible();

        // The hidden verdict counts: a list of requirements, the sample note
        // and the protected-requirement note, and no person or link.
        await expect(
          page
            .getByRole("list", {
              name: chat.toolResult.sourcingRunVerdicts.listLabel,
            })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText(chat.toolResult.sourcingRunVerdicts.label).first(),
        ).toBeVisible();

        // The search prompt to approve: the prompt with its marks and legend,
        // the cap, the badge in each state, and the card that replaced an
        // earlier one, which says so and offers nothing.
        const searchProposals = chat.proposal.sourcingSearch;
        await expect(
          page
            .getByRole("list", { name: searchProposals.legend.label })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText("Spend cap $2.50", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page.getByText(searchProposals.badge.replaced).first(),
        ).toBeVisible();
        await expect(
          page.getByText(searchProposals.badge.approved).first(),
        ).toBeVisible();
        await expect(
          page
            .getByRole("list", { name: searchProposals.legend.label })
            .filter({ hasText: "Highlighted" })
            .first(),
        ).toBeVisible();

        // Find more: the run it continues and what the new run keeps, a refusal
        // that says why in words, and a pending, stale and failed card.
        const findMore = chat.toolResult.findMore;
        await expect(
          page
            .getByRole("list", { name: findMore.factsLabel })
            .filter({ hasText: "Spends at most $2.50" })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText(chat.notices.refused.findMore.planExhausted).first(),
        ).toBeVisible();
        await expect(
          page.getByText(chat.proposal.failure.plan_exhausted).first(),
        ).toBeVisible();

        // The brief card's changed answer, before and after, and the feedback
        // card's reasons with bulk decisions named apart.
        await expect(
          page
            .getByRole("region", { name: chat.toolResult.briefChange.heading })
            .first(),
        ).toBeVisible();
        await expect(
          page
            .getByRole("list", {
              name: chat.toolResult.feedback.reasonsLabel,
            })
            .first(),
        ).toBeVisible();
        await expect(
          page
            .getByText("5 one at a time, 3 in a bulk confirmation", {
              exact: true,
            })
            .first(),
        ).toBeVisible();

        // The candidate decision batch: the action and reason, each person on the
        // list named, and how a settled batch ended in people and in words.
        const decisions = chat.proposal.candidateDecisions;
        await expect(
          page
            .getByRole("list", { name: decisions.factsLabel })
            .filter({ hasText: "Reason: Wrong industry" })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText("Done. 12 candidates were rejected.").first(),
        ).toBeVisible();
        await expect(
          page
            .getByText(
              "Partly done. 10 decided and 2 not. Each person below says which.",
            )
            .first(),
        ).toBeVisible();
        await expect(
          page
            .getByText(
              "Everyone on this list changed after I proposed it, so no one was decided.",
            )
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText(chat.proposal.items.outcome.changed).first(),
        ).toBeVisible();

        // The search status card in every state: steps in flight, and how an
        // ended search ended, each in words.
        const jobCards = page.getByRole("group", {
          exact: true,
          name: chat.job.headingNumbered.replace("{number, number}", "3"),
        });
        await expect(jobCards).toHaveCount(9);
        await expect(
          jobCards.getByRole("list", { name: chat.job.stepsLabel }),
        ).toHaveCount(5);
        await expect(
          jobCards.filter({
            hasText: chat.job.end.done.replace(
              "{count, plural, one {# match} other {# matches}}",
              "7 matches",
            ),
          }),
        ).toHaveCount(1);
        // The halted note says "stopped updating", so the ended line is matched
        // whole rather than by a word it shares.
        await expect(
          jobCards.filter({
            has: page.locator('[data-slot="alert-description"]', {
              hasText: new RegExp(`^${chat.job.end.stopped}$`, "u"),
            }),
          }),
        ).toHaveCount(1);
        await expect(jobCards.filter({ hasText: /^.*Failed: /u })).toHaveCount(
          2,
        );
        // The halted note is drawn and said once through the card's live region.
        await expect(jobCards.getByText(chat.job.halted)).toHaveCount(2);

        // The pack panel in each state: twelve drawn bodies, the outreach
        // suggestion as an offer, once naming who is left out, and once as a
        // note when everyone approved is suppressed, a suppressed candidate
        // who is labelled and offered no decision, and a decided candidate
        // offered a change of decision.
        const packSamples = page
          .getByRole("heading", {
            exact: true,
            level: 3,
            name: kit.groups.packPanel,
          })
          .locator("xpath=following-sibling::div[1]");
        await expect(
          packSamples.getByRole("tablist", { name: chat.packPanel.tabsLabel }),
        ).toHaveCount(12);
        await expect(
          packSamples
            .getByRole("button", {
              name: new RegExp(
                `^(${decisionSwitch.toApproved}|${decisionSwitch.toRejected})$`,
                "u",
              ),
            })
            .first(),
        ).toBeVisible();
        await expect(
          packSamples
            .getByRole("link", { name: chat.packPanel.outreach.link })
            .first(),
        ).toBeVisible();
        await expect(
          packSamples.getByText(chat.packPanel.outreach.suppressedLeftOut),
        ).toHaveCount(1);
        await expect(
          packSamples.getByText(chat.packPanel.outreach.blocked),
        ).toHaveCount(1);
        await expect(
          packSamples.getByText(chat.packPanel.suppressed.undecided),
        ).toHaveCount(1);
        await expect(
          packSamples.getByText(chat.packPanel.banner.readOnly),
        ).toHaveCount(1);

        await expectNoHorizontalOverflow(page);
      });

      // Each group scans the complete page; their union retains every rule
      // while giving each scan its own unchanged test budget.
      for (const ruleGroup of Object.keys(accessibilityRuleGroups) as Array<
        keyof typeof accessibilityRuleGroups
      >) {
        test(`keeps every component accessible under ${ruleGroup} rules at ${String(viewport.width)} px in ${theme} mode`, async ({
          page,
        }, testInfo) => {
          await page.setViewportSize(viewport);
          await openKit(page, theme);

          await expectNoAccessibilityViolations({
            attachmentName: `chat-components-${viewport.name}-${theme}-${ruleGroup}-axe-results`,
            include: "main",
            page,
            ruleGroup,
            testInfo,
          });
        });
      }

      // The complete kit is a long page. Capture its evidence separately from
      // the functional assertions and accessibility scans.
      test(`captures every component at ${String(viewport.width)} px in ${theme} mode`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize(viewport);
        await openKit(page, theme);
        await attachScreenshot(
          page,
          testInfo,
          `chat-components-${viewport.name}-${theme}`,
        );
        if (theme === "light") {
          await page
            .getByRole("heading", {
              name: kit.groups.candidateDecisionProposal,
            })
            .locator("xpath=..")
            .screenshot({
              path: testInfo.outputPath(
                `pro589-decision-batch-specimens-${viewport.name}.png`,
              ),
            });
        }
      });
    }

    test(`side panel traps focus, closes on Escape and docks correctly at ${String(viewport.width)} px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openKit(page, "light");

      const trigger = page.getByRole("button", {
        exact: true,
        name: kit.panel.openReady,
      });
      await trigger.click();
      const dialog = page.getByRole("dialog", {
        name: kit.panel.title,
      });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(
        chat.toolResult.role.weeklyTarget.replace("{count, number}", "3"),
      );

      // The panel slides in, so wait for its right edge to reach the viewport's.
      await expect
        .poll(async () => {
          const box = await dialog.boundingBox();
          return box === null ? null : Math.round(box.x + box.width);
        })
        .toBe(viewport.width);
      const box = await dialog.boundingBox();
      if (box === null) throw new Error("The side panel has no box.");
      expect(Math.round(box.y)).toBe(0);
      expect(Math.round(box.height)).toBe(viewport.height);
      if (viewport.name === "phone") {
        expect(Math.round(box.x)).toBe(0);
        expect(Math.round(box.width)).toBe(viewport.width);
      } else {
        expect(box.x).toBeGreaterThan(0);
        expect(box.width).toBeLessThan(viewport.width);
      }

      await expectNoAccessibilityViolations({
        attachmentName: `chat-side-panel-${viewport.name}-axe-results`,
        include: '[role="dialog"]',
        page,
        testInfo,
      });
      await attachScreenshot(
        page,
        testInfo,
        `chat-side-panel-${viewport.name}`,
      );

      for (let press = 0; press < 8; press += 1) {
        await page.keyboard.press("Tab");
        await expectFocusInsideDialog(page);
      }
      for (let press = 0; press < 8; press += 1) {
        await page.keyboard.press("Shift+Tab");
        await expectFocusInsideDialog(page);
      }

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });
  }

  for (const viewport of viewports) {
    test(`suppression gate labels a suppressed person and withholds the contact action at ${String(viewport.width)} px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openKit(page, "light");

      const sample = (state: string) =>
        page
          .getByRole("figure")
          .filter({ has: page.getByText(state, { exact: true }) });
      const suppressed = sample(kit.states.suppressedPerson);
      const allowed = sample(kit.states.allowedPerson);
      const unchecked = sample(kit.states.uncheckedPerson);
      await suppressed.scrollIntoViewIfNeeded();

      await expect(suppressed).toContainText(
        kit.suppressionGate.personSuppressed,
      );
      await expect(
        suppressed.getByText(chat.labels.suppressed, { exact: true }),
      ).toBeVisible();
      await expect(
        suppressed.getByRole("button", { name: kit.suppressionGate.contact }),
      ).toHaveCount(0);

      await expect(allowed).toContainText(kit.suppressionGate.personAllowed);
      await expect(
        allowed.getByRole("button", {
          exact: true,
          name: kit.suppressionGate.contact,
        }),
      ).toBeVisible();
      await expect(
        allowed.getByText(chat.labels.suppressed, { exact: true }),
      ).toHaveCount(0);

      await expect(unchecked).toContainText(
        kit.suppressionGate.personUnchecked,
      );
      await expect(
        unchecked.getByText(chat.labels.suppressed, { exact: true }),
      ).toHaveCount(0);
      await expect(
        unchecked.getByRole("button", { name: kit.suppressionGate.contact }),
      ).toHaveCount(0);

      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-suppression-gate-${viewport.name}-axe-results`,
        include: "main",
        page,
        testInfo,
      });
    });
  }

  for (const viewport of viewports) {
    test(`pack card shows initials, counts and an Open link, and labels a suppressed candidate at ${String(viewport.width)} px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openKit(page, "light");

      const sample = (state: string) =>
        page
          .getByRole("figure")
          .filter({ has: page.getByText(state, { exact: true }) });
      const full = sample(kit.states.matchesAndNearMisses);
      await full.scrollIntoViewIfNeeded();

      await expect(full).toContainText("12 matches · 2 near misses");
      await expect(
        full.getByRole("list", { name: chat.toolResult.pack.matches }),
      ).toContainText("AL");
      await expect(
        full.getByRole("list", { name: chat.toolResult.pack.nearMisses }),
      ).toContainText("DR");
      const open = full.getByRole("link", {
        name: /^Open Candidate Pack for run 2 in Candidates$/u,
      });
      await expect(open).toBeVisible();
      await expect(open).toHaveAttribute("href", /\/candidates$/u);
      await expect(
        full.getByText(chat.labels.suppressed, { exact: true }),
      ).toHaveCount(0);
      await expect(full.getByRole("button")).toHaveCount(0);

      const suppressed = sample(kit.states.suppressedCandidate);
      await expect(
        suppressed.getByText(chat.labels.suppressed, { exact: true }),
      ).toHaveCount(1);
      await expect(suppressed.getByRole("button")).toHaveCount(0);

      const matchesOnly = sample(kit.states.matchesOnly);
      await expect(
        matchesOnly.getByRole("list", {
          name: chat.toolResult.pack.nearMisses,
        }),
      ).toHaveCount(0);

      const redacted = sample(kit.states.redacted);
      await expect(
        redacted
          .getByRole("status")
          .filter({ hasText: chat.notices.expired.title }),
      ).toBeVisible();
      await expect(redacted.getByRole("link")).toHaveCount(0);

      const profileSuppressed = sample(kit.states.suppressedProfile);
      await expect(
        profileSuppressed.getByText(chat.labels.suppressed, { exact: true }),
      ).toHaveCount(1);

      await expect(
        page.getByText(chat.toolResult.empty.sourcingPack.title, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(chat.toolResult.empty.sourcingPackList.title, {
          exact: true,
        }),
      ).toBeVisible();

      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-pack-card-${viewport.name}-axe-results`,
        include: "main",
        page,
        testInfo,
      });
    });
  }

  test("side panel closes from its close button and shows each body state", async ({
    page,
  }) => {
    await openKit(page, "light");

    for (const [open, text] of [
      [kit.panel.openLoading, chat.panel.loading],
      [kit.panel.openEmpty, chat.panel.empty.title],
      [kit.panel.openError, chat.panel.error.title],
    ] as const) {
      const trigger = page.getByRole("button", { exact: true, name: open });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: kit.panel.title });
      await expect(dialog).toContainText(text);
      await dialog
        .getByRole("button", {
          exact: true,
          name: englishMessages.Product.Common.close,
        })
        .click();
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  });

  test("side panel does not animate when reduced motion is requested", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openKit(page, "light");

    await page
      .getByRole("button", { exact: true, name: kit.panel.openReady })
      .click();

    await expect(page.getByRole("dialog", { name: kit.panel.title })).toHaveCSS(
      "transition-property",
      "none",
    );
  });

  test("the colour book links to the chat components", async ({ page }) => {
    await page.goto("/dev/design-system");
    await waitForLandmark(page.getByRole("main"));

    await page.getByRole("link", { exact: true, name: kit.link }).click();

    await expect(page).toHaveURL(/\/dev\/design-system\/chat$/u);
    await expect(
      page.getByRole("heading", { level: 1, name: kit.title }),
    ).toBeVisible();
  });
});
