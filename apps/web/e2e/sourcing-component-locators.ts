import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import englishMessages from "../messages/en.json";
import { transcript } from "./sourcing-chat-locators";

const components = englishMessages.Product.Role.sourcing.components;

/** Fills an ICU `{number, number}` argument the way the catalog states it. */
function withNumber(template: string, number: number): string {
  return template.replace("{number, number}", String(number));
}

/** Every proposal card of the transcript, oldest first. */
export function proposalCards(page: Page): Locator {
  return transcript(page).getByRole("region", {
    name: components.proposal.heading,
  });
}

export function approveButton(page: Page, number = 1): Locator {
  return page.getByRole("button", {
    exact: true,
    name: withNumber(components.proposal.approveLabel, number),
  });
}

/** Start search on an approved card whose search never started. */
export function startSearchButton(page: Page, number = 1): Locator {
  return page.getByRole("button", {
    exact: true,
    name: withNumber(components.proposal.startSearchLabel, number),
  });
}

export function requestChangesButton(page: Page, number = 1): Locator {
  return page.getByRole("button", {
    exact: true,
    name: withNumber(components.proposal.requestChangesLabel, number),
  });
}

export function requestChangesField(page: Page, number = 1): Locator {
  return page.getByRole("textbox", {
    name: withNumber(components.requestChanges.label, number),
  });
}

/** The run status component: its rows, cost line and buttons. */
export function runProgress(page: Page): Locator {
  return page.getByRole("group", { name: components.runStatus.label });
}

/** A server action's own response, for a click that posts one. */
export async function submitAction(page: Page, button: Locator) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      "next-action" in candidate.request().headers(),
  );
  await button.click();
  expect((await response).ok()).toBe(true);
}

/** Attached images are the PR's "Visual evidence". */
export async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

/** The ranges of `needle` in `text`, in UTF-16 code units, as the agent's
 * `additions` state them. */
export function rangesOf(
  text: string,
  needles: readonly string[],
): readonly { end: number; start: number }[] {
  return needles.map((needle) => {
    const start = text.indexOf(needle);
    if (start < 0) throw new Error(`"${needle}" is not in the prompt text.`);
    return { end: start + needle.length, start };
  });
}
