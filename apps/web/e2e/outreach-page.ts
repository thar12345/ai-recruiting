import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const sequence = englishMessages.Product.Outreach.sequence;

/**
 * The Sequence card, anchored on the disclosure only it carries.
 *
 * "Pause to edit" is one action on two surfaces -- the Launch card owns it once
 * the campaign is launched, and the Sequence card keeps it as a shortcut -- so
 * a specification about the Sequence card has to say which button it means.
 */
export function sequenceCard(page: Page): Locator {
  return page.locator("[data-slot='card']").filter({
    has: page.getByRole("button", { exact: true, name: sequence.toggle }),
  });
}

/**
 * Take the manual path into the Sequence editor, if the card is offering the
 * choice.
 *
 * A campaign nobody has written opens on the drafting choice -- ask the agent,
 * or write it yourself -- rather than on the editor, so a specification that
 * writes copy by hand has to say which it is doing. A campaign that already has
 * copy renders the editor directly and offers no such button, which is why this
 * returns rather than failing when there is nothing to press.
 *
 * Two things here are deliberate rather than defensive. The card is waited for
 * in either of its two shapes before it is asked which one it took, because the
 * route streams and a one-shot count taken too early sees neither. And the
 * press is retried until the editor is on screen, because the choice is
 * server-rendered while the switch is client state: a press that lands before
 * React has attached its handler is swallowed silently, and retrying is how to
 * say "keep asking until it took" without guessing at a delay.
 */
export async function chooseManualPath(page: Page): Promise<void> {
  const manual = page.getByRole("button", {
    name: sequence.drafting.writeItMyself,
  });
  const editor = page.getByRole("form", {
    exact: true,
    name: sequence.editor.formLabel,
  });

  await expect(manual.or(editor).first()).toBeVisible();
  if ((await manual.count()) === 0) return;

  await expect(async () => {
    await manual.click();
    await expect(editor).toHaveCount(1);
  }).toPass({ timeout: 15_000 });
}
