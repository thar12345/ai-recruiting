import { expect, type Locator, type Page } from "@playwright/test";

import {
  campaignBodyMaximumMarkupTokens,
  campaignCopyConformanceCases,
  type CampaignCopyConformanceCase,
} from "@provena/domain";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { createOutreachFixture } from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

/**
 * The conformance table's second executor: a real browser, driving the real
 * editor.
 *
 * CS2 left the table with one executor, the parse5 adapter, because the web
 * deployable may not parse markup at runtime — `colour-policy.ts` forbids
 * `innerHTML`, `insertAdjacentHTML` and `DOMParser.parseFromString` in every
 * file under `apps/web/src`. That ban is on the product, not on a browser test:
 * the policy walks `apps/web/src` and `apps/web/public` only, which
 * `colour-policy.test.ts` states outright. So the document each case describes
 * is built here, by the browser's own parser, and moved into the editor the way
 * a paste would leave it — and the editor then walks it with the code the
 * product ships.
 *
 * What each half asserts:
 *
 * - A kept case is answered by the editor's own posted body, which is exactly
 *   what `normalizeCampaignBody` produced. That is the browser walk against the
 *   table, with nothing between them. The `links` and `variables` an expectation
 *   also records are derived from the same document model by the same domain
 *   code, with no second implementation to disagree, so the canonical HTML
 *   settles the walk.
 * - A refused case is answered by saving it, because a body the browser cannot
 *   canonicalise is posted as the document's own markup and refused by the
 *   server. That covers the round trip the product actually performs: browser
 *   walk, serialise, parse5, policy.
 *
 * One case is skipped, and it is named rather than left to pass quietly: the
 * markup budget is spent on a source string before any parse, and the editor
 * never holds a source string. The browser's answer to that row is `ok`, which
 * is not a disagreement about the policy but about what the two halves are
 * given. `packages/integrations/test/campaign-copy` is where that row is
 * executed.
 */

const editor = englishMessages.Product.Outreach.sequence.editor;
const refusals = englishMessages.Product.Outreach.sequence.refusals;

const markupBudgetCaseName =
  "a paste with more markup than is worth parsing is refused before the parse";

type PostedStep = Readonly<{
  body: string;
  dayOffset: number;
  subject: string;
}>;

/**
 * The editor's own landmark. Every read is scoped to it rather than page-wide:
 * Playwright's text engine reads through `display: none`, and a strict-mode
 * violation is thrown rather than retried, so a page-wide match against a route
 * that is still settling fails on the first attempt.
 */
function sequenceEditor(page: Page): Locator {
  return page.getByRole("form", { name: editor.formLabel, exact: true });
}

function stepCard(page: Page, position: number): Locator {
  return sequenceEditor(page).getByRole("region", {
    exact: true,
    name: `Step ${String(position)}`,
  });
}

function bodyOf(page: Page, position: number): Locator {
  return stepCard(page, position).getByRole("textbox", {
    name: editor.bodyLabel,
  });
}

/**
 * Put one case's markup into a step's document the way a paste leaves it: the
 * browser parses it, and the nodes are moved in. The parse happens in the spec
 * because the product may not do it, and a document parse is the mode the
 * parse5 adapter runs in, so the two halves are given the same tree.
 */
async function placeSource(
  page: Page,
  position: number,
  source: string,
): Promise<void> {
  await bodyOf(page, position).evaluate((element, markup: string) => {
    const parsed = new DOMParser().parseFromString(markup, "text/html");
    element.replaceChildren(
      ...Array.from(parsed.body.childNodes, (node) =>
        document.importNode(node, true),
      ),
    );
    element.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }, source);
}

async function postedSteps(page: Page): Promise<readonly PostedStep[]> {
  const raw = await sequenceEditor(page)
    .locator('input[name="steps"]')
    .inputValue();
  return JSON.parse(raw) as readonly PostedStep[];
}

/**
 * The value a refusal has to name. `screens.md` SC10 exists because a general
 * error costs a hunt through three emails, so the assertion is the offending
 * token or link and not merely that something was refused.
 */
function refusalNeedles(
  conformanceCase: CampaignCopyConformanceCase,
): readonly string[] {
  if (conformanceCase.expected.ok) return [];
  return conformanceCase.expected.refusals.map((refusal) => {
    switch (refusal.code) {
      case "link_contains_variable":
      case "link_malformed":
      case "link_scheme_refused":
        return refusal.href;
      case "variable_unregistered":
        return refusal.token;
      case "body_empty":
        return refusals.bodyEmpty.replace("{step, number}", "1");
      case "body_too_long":
        return new Intl.NumberFormat("en").format(refusal.characterCount);
      case "body_too_complex":
        return refusals.bodyTooComplex.replace("{step, number}", "1");
    }
  });
}

async function openEditor(page: Page, roleId: string): Promise<void> {
  await page.goto(`/roles/${roleId}/outreach`);
  // A campaign nobody has written opens on the drafting choice rather than
  // on the editor, so a specification that writes by hand takes the manual
  // path first. A campaign that already has copy renders the editor
  // directly, and the button is not there to press.
  await chooseManualPath(page);
  // The count settles the route before any case is placed, and keeps a page
  // that really did render two editors failing rather than picking one.
  await expect(sequenceEditor(page)).toHaveCount(1);
  await expect(
    sequenceEditor(page).getByRole("button", { name: editor.save }),
  ).toBeVisible();
}

/**
 * A sequence that is otherwise beyond reproach, so each case's own body is the
 * only thing a refusal can be about.
 */
async function writeSurroundingSteps(page: Page): Promise<void> {
  await stepCard(page, 1).getByLabel(editor.subjectLabel).fill("quick one");
  await stepCard(page, 1).getByLabel(editor.dayLabel).fill("0");
  await stepCard(page, 2).getByLabel(editor.dayLabel).fill("3");
  await bodyOf(page, 2).fill("A follow-up nobody refuses.");
}

const keptCases = campaignCopyConformanceCases.filter(
  (conformanceCase) => conformanceCase.expected.ok,
);
const refusedCases = campaignCopyConformanceCases.filter(
  (conformanceCase) =>
    !conformanceCase.expected.ok &&
    conformanceCase.name !== markupBudgetCaseName,
);

test.describe("the campaign copy conformance table in a real browser", () => {
  test.beforeEach(async ({ page }) => {
    // A case deliberately carries a script and an iframe, so neither the page
    // nor the network is allowed to act on them.
    //
    // The beforeunload branch is not optional. Registering any dialog handler
    // turns Playwright's own auto-dismissal off, and this spec navigates away
    // from an editor holding unsaved copy on every case — dismissing that
    // prompt means staying put, which aborts the next `page.goto` with
    // ERR_ABORTED rather than failing an assertion. Leaving is accepted;
    // everything else is refused.
    page.on("dialog", (dialog) => {
      void (dialog.type() === "beforeunload"
        ? dialog.accept()
        : dialog.dismiss());
    });
    await page.addInitScript(() => {
      window.alert = () => undefined;
    });
    await page.route(
      (url) => url.hostname !== "127.0.0.1",
      (route) => route.abort(),
    );
  });

  test("stores what the table says for every case it keeps", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);
    await writeSurroundingSteps(page);

    // Every case is checked before the test fails, because one row disagreeing
    // says far less than knowing which rows do.
    for (const conformanceCase of keptCases) {
      const expected = conformanceCase.expected.ok
        ? conformanceCase.expected.html
        : "";
      await placeSource(page, 1, conformanceCase.source);
      // The editor recomputes the posted body in a React render, so the value
      // is waited for rather than read on the next round trip and hoped for. A
      // row that never arrives falls through to the assertion, which reports
      // what the editor actually produced.
      await page
        .waitForFunction(
          (target: string) => {
            const input = document.querySelector('form input[name="steps"]');
            if (!(input instanceof HTMLInputElement)) return false;
            const steps = JSON.parse(input.value) as readonly {
              body: string;
            }[];
            return steps[0]?.body === target;
          },
          expected,
          { timeout: 5_000 },
        )
        .catch(() => undefined);
      const steps = await postedSteps(page);
      expect.soft(steps[0]?.body, conformanceCase.name).toBe(expected);
    }
  });

  test("is refused, naming the token, for every case the table refuses", async ({
    page,
    syntheticSession,
  }) => {
    test.setTimeout(120_000);

    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );

    for (const conformanceCase of refusedCases) {
      // Reloading between cases clears the previous refusal, so a case cannot
      // pass on the message the case before it left behind.
      await openEditor(page, fixture.roleId);
      await writeSurroundingSteps(page);
      await placeSource(page, 1, conformanceCase.source);
      await sequenceEditor(page)
        .getByRole("button", { name: editor.save })
        .click();
      for (const needle of refusalNeedles(conformanceCase)) {
        await expect(stepCard(page, 1), conformanceCase.name).toContainText(
          needle,
        );
      }
      await expect(stepCard(page, 1), conformanceCase.name).toContainText(
        "Step 1",
      );
    }
  });

  // The row the browser half cannot answer, stated rather than skipped in
  // silence: the budget bounds a parser's work over a source string, and the
  // editor holds a document. The same paste is still refused on the way in,
  // because the markup the document serialises to is what the server parses.
  test("refuses a paste past the markup budget on the way to the server", async ({
    page,
    syntheticSession,
  }) => {
    const budgetCase = campaignCopyConformanceCases.find(
      (conformanceCase) => conformanceCase.name === markupBudgetCaseName,
    );
    if (budgetCase === undefined) {
      throw new Error("The markup-budget conformance case has been renamed.");
    }
    expect(budgetCase.source.split("<").length).toBeGreaterThan(
      campaignBodyMaximumMarkupTokens,
    );

    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);
    await writeSurroundingSteps(page);
    await placeSource(page, 1, budgetCase.source);
    await sequenceEditor(page)
      .getByRole("button", { name: editor.save })
      .click();

    await expect(stepCard(page, 1)).toContainText(
      refusals.bodyTooComplex.replace("{step, number}", "1"),
    );
  });
});
