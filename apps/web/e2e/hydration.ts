import { expect, type Locator } from "@playwright/test";

/**
 * Waits until React has hydrated `control`.
 *
 * A control in server-rendered HTML is only markup until React hydrates it: a
 * click before then finds no handler and is dropped, with nothing on screen to
 * say so. Playwright's actionability checks cannot see this, because the
 * control is visible, enabled and stable. React sets `__reactProps$<id>` on a
 * host element when it hydrates that element, so the key is a signal about this
 * control, whichever Suspense boundary it sits in. A spec that acts on a
 * control straight after a page load, on a loaded runner, waits for it first.
 */
export async function expectHydrated(control: Locator): Promise<void> {
  await expect
    .poll(
      () =>
        control.evaluate((element) =>
          Object.keys(element).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the control was not hydrated by React" },
    )
    .toBe(true);
}
