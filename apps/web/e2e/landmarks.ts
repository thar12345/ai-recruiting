import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const role = englishMessages.Product.Role;
const outreach = englishMessages.Product.Outreach;

/**
 * Wait for a landmark to be in the live document, then scope everything a case
 * asserts through it.
 *
 * `page.goto` resolves on `load`, and at that moment a route's markup can still
 * be sitting in React's hidden streaming container rather than in the page.
 * Throttled locally -- 4x to 24x CPU with a throttled network, sampled once per
 * task by a `MutationObserver` installed before the first byte -- an Outreach
 * status pill's ancestry at the load event read
 * `body > div#S:1[hidden] > section > ... > span[data-slot=badge]`, and only
 * later `body > div[data-slot=sidebar-wrapper] > main > section > ...`.
 *
 * Two Playwright internals turn that into a red build. Its text engine skips
 * only `script`, `style` and `head`, so it reads text through hidden subtrees;
 * its role engine excludes hidden subtrees, so it does not. A page-wide
 * `getByText` can therefore match both the staged copy and the live one, while
 * a role-scoped locator matches only the live one. And a strict-mode violation
 * is thrown from the injected script rather than polled, so it is never
 * retried: the first resolution decides the case, and with `failOnFlakyTests`
 * set for CI a passing retry is still a red job.
 *
 * So both halves are needed. Scoping to a landmark narrows the window, because
 * the streaming container is appended to `body` and no landmark contains it.
 * Waiting on the landmark closes it: `toHaveCount` is retried and is not
 * strict, and because the role engine excludes hidden subtrees a staged copy
 * can never satisfy the wait.
 *
 * Never reach for `.first()` or `.nth(0)` to settle a strict-mode violation
 * here. It turns a genuine duplication into a silent pass, which is the fault
 * this exists to catch.
 */
export async function waitForLandmark(landmark: Locator): Promise<Locator> {
  await expect(landmark).toHaveCount(1);
  return landmark;
}

/** The Role Outreach tab's own region. */
export function outreachTab(page: Page): Locator {
  return page.getByRole("region", { exact: true, name: outreach.title });
}

/** The Role overview's own region. */
export function roleOverview(page: Page): Locator {
  return page.getByRole("region", { exact: true, name: role.overview.label });
}

/**
 * The workspace's `main` element, for a screen whose cards are `div`s with no
 * landmark role of their own -- the Company Brain panel, the Company
 * suppression card, the Strategy panel and the Settings cards are all `Card`,
 * which carries a `data-slot` and no role, so there is no named region to scope
 * to. Giving those cards a landmark role and an accessible name is a product
 * change rather than a test one.
 *
 * `main` still excludes the streaming container, which is appended to `body`,
 * so scoping through it cannot match staged copy. It is part of the shell
 * rather than of the streamed route, though, so its presence proves nothing
 * about the route: wait on a role-based locator the route itself renders --
 * its heading -- and that is what closes the window.
 */
export function workspaceMain(page: Page): Locator {
  return page.getByRole("main");
}
