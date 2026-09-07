import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { createOutreachFixture } from "./outreach-fixture";
import { chooseManualPath } from "./outreach-page";

const sequence = englishMessages.Product.Outreach.sequence;
const preview = sequence.preview;

/**
 * `screens.md` SC13-SC16, against a real Role with real mailboxes.
 *
 * The case this file exists for is the last one: switching sender changes the
 * From line and the composed closing and leaves every word of the body where
 * it was. That is V1-OUT-37's check, which a CPL otherwise performs by reading
 * the same three emails three times, and it is asserted in a browser because
 * the picker is a real control a real person clicks.
 *
 * A file of its own rather than a third describe in the editor spec: the two
 * slices forked before either landed, and one spec edited from two directions
 * conflicts at its imports every time.
 */
test.describe("previewing a Role's campaign sequence", () => {
  const editor = sequence.editor;

  /** The preview's own landmark, so nothing is read off the page at large. */
  function previewRegion(page: Page): Locator {
    return page.getByRole("region", { exact: true, name: preview.title });
  }

  function email(page: Page, position: number): Locator {
    return previewRegion(page).getByRole("article", {
      exact: true,
      name: `Step ${String(position)} as it will arrive`,
    });
  }

  function bodyOf(page: Page, position: number): Locator {
    return email(page, position).getByRole("region", {
      exact: true,
      name: `Step ${String(position)} message`,
    });
  }

  async function openEditor(page: Page, roleId: string): Promise<void> {
    const response = await page.goto(`/roles/${roleId}/outreach`);
    expect(response?.status()).toBe(200);
    // A campaign nobody has written opens on the drafting choice rather than
    // on the editor, so a specification that writes by hand takes the manual
    // path first. A campaign that already has copy renders the editor
    // directly, and the button is not there to press.
    await chooseManualPath(page);
    // Settle the route on a count before reading anything off it, and keep a
    // page that really did render two previews failing rather than picking one.
    await expect(previewRegion(page)).toHaveCount(1);
    await expect(previewRegion(page)).toBeVisible();
  }

  async function writeStep(
    page: Page,
    position: number,
    body: string,
    day: string,
  ): Promise<void> {
    const card = page
      .getByRole("form", { exact: true, name: editor.formLabel })
      .getByRole("region", { exact: true, name: `Step ${String(position)}` });
    await card.getByLabel(editor.dayLabel).fill(day);
    await card.getByRole("textbox", { name: editor.bodyLabel }).fill(body);
  }

  // The whole point of the slice. `ready` gives the Role two mailboxes — Mike
  // Delgado, still warming, and Priya Nair, who can send — which is the mixed
  // case a CPL reviews copy against. The preview opens on the first mailbox the
  // sending half lists, so that the picker and the sending card above it agree
  // about the order; that is Mike, and the switch under test is to Priya.
  test("switching sender changes the From line and the closing and leaves the body identical", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "ready",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    await page
      .getByRole("form", { exact: true, name: editor.formLabel })
      .getByRole("region", { exact: true, name: "Step 1" })
      .getByLabel(editor.subjectLabel)
      .fill("quick one, {first_name}");
    await writeStep(
      page,
      1,
      "Hi {first_name}, Warp is hiring one {role_title}.",
      "0",
    );
    await writeStep(page, 2, "Floating this back up, {first_name}.", "3");

    // SC13/F1: the variables resolve, and the sample name is obviously one.
    await expect(bodyOf(page, 1)).toHaveText(
      "Hi Sample, Warp is hiring one Senior SDR.",
    );

    // SC16: the copy on screen is not the copy on disk, and it says so.
    const marker = previewRegion(page).getByText(preview.unsavedMarker, {
      exact: true,
    });
    await expect(marker).toHaveCount(1);
    await expect(marker).toBeVisible();

    const bodyBefore = await bodyOf(page, 1).textContent();
    const followUpBefore = await bodyOf(page, 2).textContent();

    // Addresses come from the fixture rather than a substring, so every match
    // here is exact: the From line and the closing's first line are both the
    // sender's name, and a substring would resolve to the pair of them.
    const warming = fixture.warmingInboxEmail ?? "";
    const warmed = fixture.warmedInboxEmail ?? "";
    expect(warming).not.toBe("");
    expect(warmed).not.toBe("");

    await expect(
      email(page, 1).getByText(`Mike Delgado · ${warming}`, { exact: true }),
    ).toBeVisible();
    await expect(
      email(page, 1).getByText(`Recruiting Lead @ ${fixture.companyName}`, {
        exact: true,
      }),
    ).toBeVisible();
    // F4: the follow-up shows the subject it will inherit, display-only.
    await expect(
      email(page, 2).getByText("Re: quick one, Sample", { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-preview-axe-results",
      page,
      testInfo,
    });

    await previewRegion(page)
      .getByRole("button", { name: "Priya Nair · Talent Partner" })
      .click();

    // Three things moved: the From line, the closing's name, and its title.
    await expect(
      email(page, 1).getByText(`Priya Nair · ${warmed}`, { exact: true }),
    ).toBeVisible();
    await expect(
      email(page, 1).getByText("Priya Nair", { exact: true }),
    ).toBeVisible();
    await expect(
      email(page, 1).getByText(`Talent Partner @ ${fixture.companyName}`, {
        exact: true,
      }),
    ).toBeVisible();

    // And nothing else did. This is the assertion the slice exists for.
    await expect(bodyOf(page, 1)).toHaveText(bodyBefore ?? "");
    await expect(bodyOf(page, 2)).toHaveText(followUpBefore ?? "");
  });

  // SC15/F2. Copy has to be reviewable during warm-up, so a Role with no
  // mailbox previews against a labelled placeholder rather than nothing.
  test("stands a labelled placeholder sender in for a Role with no mailbox", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await openEditor(page, fixture.roleId);

    const badge = previewRegion(page).getByText(preview.placeholderBadge, {
      exact: true,
    });
    await expect(badge).toHaveCount(1);
    await expect(badge).toBeVisible();
    await expect(
      previewRegion(page).getByText(preview.placeholderNote, { exact: true }),
    ).toBeVisible();
    // Exact, because the placeholder's name is both the From line and the
    // closing's first line — which is the point, but a substring match would
    // resolve to the two of them and throw.
    await expect(
      email(page, 1).getByText(
        "Placeholder Sender · sender@not-set-up-yet.example",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    await expect(
      email(page, 1).getByText("Placeholder Sender", { exact: true }),
    ).toBeVisible();
    await expect(
      email(page, 1).getByText(`Title not set yet @ ${fixture.companyName}`, {
        exact: true,
      }),
    ).toBeVisible();
  });

  for (const state of ["ready", "no_domain"] as const) {
    test(`keeps ${state} copy, sender details and badges inside the narrow preview`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const fixture = await createOutreachFixture(
        state,
        syntheticSession.ids.memberId,
        { approveRoleBrain: true },
      );
      await page.setViewportSize({ width: 320, height: 900 });
      await openEditor(page, fixture.roleId);
      await writeStep(page, 1, "Hi {first_name}, consider {role_title}.", "0");
      await writeStep(page, 2, "Following up, {first_name}.", "3");

      for (const textScale of [1, 2]) {
        await page.evaluate((scale) => {
          document.documentElement.style.fontSize = `${String(scale * 100)}%`;
        }, textScale);
        const target =
          state === "ready"
            ? previewRegion(page).getByRole("button", {
                name: "Priya Nair · Talent Partner",
              })
            : previewRegion(page).getByText(preview.placeholderBadge, {
                exact: true,
              });
        await target.scrollIntoViewIfNeeded();
        const bounds = await previewRegion(page).evaluate((region) => {
          const rectangle = region.getBoundingClientRect();
          return {
            right: rectangle.right,
            viewportWidth: document.documentElement.clientWidth,
            clipped: [
              ...region.querySelectorAll<HTMLElement>(
                'article, dd, section, button, [data-slot="badge"]',
              ),
            ]
              .filter(
                (element) => element.scrollWidth > element.clientWidth + 1,
              )
              .map((element) => element.tagName),
          };
        });
        expect(bounds.right).toBeLessThanOrEqual(bounds.viewportWidth);
        expect(bounds.clipped).toEqual([]);
        await expect(target).toBeInViewport();
        await testInfo.attach(
          `sequence-preview-${state}-320-text-${String(textScale * 100)}`,
          {
            body: await previewRegion(page).screenshot(),
            contentType: "image/png",
          },
        );
      }
    });
  }
});
