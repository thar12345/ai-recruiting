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
import { expectHydrated } from "./hydration";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  candidateCard,
  cardsCopy,
  cardsRegion,
  matchesHeading,
  nearMissToggle,
  openSourcingChat,
} from "./sourcing-cards-locators";
import { exaCardRows, seedExaCardsChat } from "./sourcing-cards-fixture";
import {
  chatLink,
  drawerStrip,
  expectViewedChat,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  createSourcingChatThread,
  createSourcingFixture,
} from "./sourcing-fixture";

const common = englishMessages.Product.Common;
const roleCopy = englishMessages.Product.Role;
const sourcing = roleCopy.sourcing;

/** The most a click may take to show a change on screen. */
const feedbackBudgetMs = 100;

const viewports = [
  { height: 800, name: "1280", width: 1280 },
  { height: 844, name: "390", width: 390 },
] as const;

const opening = (target: string) => common.opening.replace("{target}", target);

/** The element a click is meant to change, and what it must read once it has:
 * a CSS selector, and a pattern the element's text must match. */
type Change = Readonly<{ pattern?: string; selector: string }>;

/**
 * Times a click to the first frame that shows the change the click is meant
 * to make. The listener runs in the capture phase, so it marks the click
 * before the page's own handlers. A `MutationObserver` then watches until an
 * element matching the armed `Change` exists, marks that moment, and the next
 * animation frame marks the paint. The browser reports the span as a
 * `performance.measure`. A change that never appears never produces one.
 */
async function installFeedbackProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // The probe's state lives on `document`, so the script never needs the
    // global object.
    const probe: { change: Change | null } = { change: null };
    Object.defineProperty(document, "feedbackProbe", { value: probe });
    const appeared = (change: Change) => {
      const pattern = new RegExp(change.pattern ?? "", "u");
      return Array.from(document.querySelectorAll(change.selector)).some(
        (element) => pattern.test(element.textContent ?? ""),
      );
    };
    addEventListener(
      "click",
      () => {
        const change = probe.change;
        if (change === null) return;
        probe.change = null;
        performance.mark("feedback-click");
        const observer = new MutationObserver(() => {
          if (!appeared(change)) return;
          observer.disconnect();
          performance.mark("feedback-change");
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

async function armFeedbackProbe(page: Page, change: Change): Promise<void> {
  await page.evaluate((armed) => {
    performance.clearMarks();
    performance.clearMeasures();
    (
      document as unknown as { feedbackProbe: { change: Change | null } }
    ).feedbackProbe.change = armed;
  }, change);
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
    /** The change the click is timed to. */
    change: Change;
    click: () => Promise<void>;
    landed: () => Promise<void>;
    shown: () => Promise<void>;
    whileHeld?: () => Promise<void>;
  }>,
): Promise<void> {
  navigation.hold();
  await armFeedbackProbe(page, moves.change);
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

/** The chat link that is the current page reads `title`. */
const chatChange = (title: string): Change => ({
  pattern: `^${title}`,
  selector:
    'nav[aria-label="' +
    sourcing.threads.navLabel +
    '"] a[aria-current="page"]',
});

/** The chat in view: marked in the list on a desktop, named on the strip on a
 * phone, where the drawer closes once the chat has landed. */
async function expectChatInView(
  page: Page,
  width: number,
  title: string,
): Promise<void> {
  if (width >= 1024) {
    await expectViewedChat(page, title);
    return;
  }
  await expect(drawerStrip(page)).toHaveAccessibleName(
    sourcing.threads.openList.replace("{title}", title),
  );
}

/** On a phone the list is a drawer: open it before a chat can be chosen. */
async function openListIfDrawer(page: Page, width: number): Promise<void> {
  if (width >= 1024) return;
  await drawerStrip(page).click();
  await expect(chatLink(page, "Fintech ICs")).toBeVisible();
}

for (const viewport of viewports) {
  test(`answers every Sourcing navigation click within 100 ms at ${viewport.name} width`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await createSourcingChatThread(fixture.roleId, "Fintech ICs");
    const sellers = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await installFeedbackProbe(page);
    await page.setViewportSize({
      height: viewport.height,
      width: viewport.width,
    });
    const navigation = await controlNavigation(page, fixture.roleId);
    const sourcingPath = `/roles/${fixture.roleId}/sourcing`;
    await page.goto(`${sourcingPath}?thread=${sellers.id}`);
    await sourcingWorkspace(page);
    await openListIfDrawer(page, viewport.width);
    await expectViewedChat(page, "NYC sellers");

    // A chat: it is current at once, with the move announced, and there is no
    // step link anywhere to follow.
    await expect(page.getByRole("navigation", { name: /steps/iu })).toHaveCount(
      0,
    );
    await clickWhileHeld(page, navigation, testInfo, "chat link", {
      change: chatChange("Fintech ICs"),
      click: () => chatLink(page, "Fintech ICs").click(),
      landed: async () => {
        await expect(page).toHaveURL(/[?&]thread=/u);
        await expectChatInView(page, viewport.width, "Fintech ICs");
        await expect(announced(page, opening("Fintech ICs"))).toHaveCount(0);
      },
      shown: async () => {
        await expect(chatLink(page, "Fintech ICs")).toHaveAttribute(
          "aria-current",
          "page",
        );
        await expect(chatLink(page, "NYC sellers")).not.toHaveAttribute(
          "aria-current",
        );
        await expect(announced(page, opening("Fintech ICs"))).toHaveText(
          opening("Fintech ICs"),
        );
      },
      whileHeld: () =>
        expectNoAccessibilityViolations({
          attachmentName: `pending-chat-${viewport.name}`,
          page,
          testInfo,
        }),
    });
    await sourcingWorkspace(page);
    await expectChatInView(page, viewport.width, "Fintech ICs");

    // The role header's tab: current at once.
    await clickWhileHeld(page, navigation, testInfo, "role tab", {
      change: {
        pattern: `^${roleCopy.header.tabs.candidates}`,
        selector: `nav[aria-label="${roleCopy.header.tabsLabel}"] a[aria-current="page"]`,
      },
      click: () => roleTab(page, roleCopy.header.tabs.candidates).click(),
      landed: async () => {
        await expect(page).toHaveURL(
          new RegExp(`/roles/${fixture.roleId}/candidates`),
        );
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
  });
}

test.describe("with reduced motion", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("shows the pending mark without animation and keeps focus visible on the chat list", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const fintech = await createSourcingChatThread(
      fixture.roleId,
      "Fintech ICs",
    );
    const sellersThread = await createSourcingChatThread(
      fixture.roleId,
      "NYC sellers",
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installFeedbackProbe(page);
    const navigation = await controlNavigation(page, fixture.roleId);
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${fintech.id}`);
    await sourcingWorkspace(page);
    await expectViewedChat(page, "Fintech ICs");

    // The chat link's mark pulses for a Member who allows motion; here it only
    // shows.
    const sellers = chatLink(page, "NYC sellers");
    await clickWhileHeld(page, navigation, testInfo, "chat reduced", {
      change: chatChange("NYC sellers"),
      click: () => sellers.click(),
      landed: async () => {
        await expect(page).toHaveURL(
          new RegExp(`thread=${sellersThread.id}`, "u"),
        );
        await expectViewedChat(page, "NYC sellers");
        await expect(hintOf(sellers)).toHaveAttribute("data-pending", "false");
        await expect(announced(page, opening("NYC sellers"))).toHaveCount(0);
      },
      shown: async () => {
        const hint = hintOf(sellers);
        await expect(hint).toHaveAttribute("data-pending", "true");
        await expect(hint).toBeVisible();
        const animation = await hint.evaluate(
          (element) => getComputedStyle(element).animationName,
        );
        expect(animation).toBe("none");
      },
      whileHeld: () =>
        expectNoAccessibilityViolations({
          attachmentName: "pending-chat-reduced-motion",
          page,
          testInfo,
        }),
    });

    // Focus ring: reached by keyboard, a chat link matches :focus-visible, and
    // Enter on it answers at once, too.
    const fintechLink = chatLink(page, "Fintech ICs");
    await fintechLink.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(fintechLink).toBeFocused();
    expect(
      await fintechLink.evaluate((element) =>
        element.matches(":focus-visible"),
      ),
    ).toBe(true);
    navigation.hold();
    await page.keyboard.press("Enter");
    await expect(fintechLink).toHaveAttribute("aria-current", "page");
    await expect(announced(page, opening("Fintech ICs"))).toHaveText(
      opening("Fintech ICs"),
    );
    await expect.poll(() => navigation.held()).toBeGreaterThan(0);
    await navigation.release();
    await expect(page).toHaveURL(new RegExp(`thread=${fintech.id}`, "u"));
    await expectNoAccessibilityViolations({
      attachmentName: "settled-reduced-motion",
      page,
      testInfo,
    });
  });
});

test.describe("the chat's candidate cards", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("answers a near-miss toggle click within 100 ms and keeps both groups usable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...exaCardRows("Match Person", "match", 3),
      ...exaCardRows("Near Person", "near_miss", 2),
    ]);
    await installFeedbackProbe(page);
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();

    const toggle = nearMissToggle(page, 2);
    await expectHydrated(toggle);
    await armFeedbackProbe(page, {
      selector: `ul[aria-label="${cardsCopy.nearMissesLabel}"]`,
    });
    await toggle.click();
    const elapsed = await readFeedbackMs(page);
    await testInfo.attach("near-miss toggle click to first paint", {
      body: `${elapsed.toFixed(1)} ms`,
      contentType: "text/plain",
    });
    expect(elapsed, `the toggle took ${elapsed.toFixed(1)} ms`).toBeLessThan(
      feedbackBudgetMs,
    );

    // Both groups stay usable once the near misses are open.
    await expect(candidateCard(page, "Near Person 1")).toBeVisible();
    for (const name of ["Match Person 1", "Near Person 1"]) {
      await expect(
        candidateCard(page, name).getByRole("button", {
          exact: true,
          name: sourcing.results.decision.approve,
        }),
      ).toBeEnabled();
    }
  });
});
