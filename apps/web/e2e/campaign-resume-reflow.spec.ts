import { expect } from "@playwright/test";

import messages from "../messages/en.json";
import { test } from "./authenticated-test";
import { createOutreachFixture } from "./outreach-fixture";
import { sequenceCard } from "./outreach-page";

const sequence = messages.Product.Outreach.sequence;
const launch = messages.Product.Outreach.sending.launch;

for (const colorScheme of ["light", "dark"] as const) {
  test(`keeps reviewed copy and both confirmation choices readable in ${colorScheme}`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "live",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await page
      .getByRole("button", { name: sequence.toggle, exact: true })
      .click();
    await sequenceCard(page)
      .getByRole("button", { name: sequence.live.pause, exact: true })
      .click();
    await expect(
      page.getByText(launch.paused.pendingTitle, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(launch.paused.pendingDescription, { exact: true }),
    ).toBeVisible();
    const editor = page.getByRole("form", {
      name: sequence.editor.formLabel,
      exact: true,
    });
    await editor
      .getByRole("region", { name: "Step 1", exact: true })
      .getByRole("textbox", { name: sequence.editor.bodyLabel, exact: true })
      .fill("Hi {first_name}, Warp is hiring two senior SDRs.");
    await editor
      .getByRole("button", { name: sequence.resume.saveAndResume, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: sequence.retick.title,
      exact: true,
    });
    await expect(dialog).toBeVisible();

    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const textScale of [1, 2]) {
        await page.evaluate((scale) => {
          document.documentElement.style.fontSize = `${String(scale * 100)}%`;
        }, textScale);
        const evidenceName = `resume-review-${colorScheme}-${String(width)}-text-${String(textScale * 100)}`;
        await expect.soft
          .poll(
            async () =>
              dialog.evaluate((element) => {
                const rectangle = element.getBoundingClientRect();
                return {
                  contained:
                    rectangle.left >= 0 &&
                    rectangle.right <= document.documentElement.clientWidth,
                  clipped: [
                    element,
                    ...element.querySelectorAll<HTMLElement>("button, section"),
                  ]
                    .filter(
                      (child) => child.scrollWidth > child.clientWidth + 1,
                    )
                    .map((child) => child.tagName),
                };
              }),
            { message: evidenceName },
          )
          .toEqual({ contained: true, clipped: [] });
        await testInfo.attach(evidenceName, {
          body: await dialog.screenshot({
            path: testInfo.outputPath(`${evidenceName}.png`),
          }),
          contentType: "image/png",
        });
        const confirm = dialog.getByRole("button", {
          name: sequence.retick.resumeConfirm,
          exact: true,
        });
        await confirm.scrollIntoViewIfNeeded();
        await expect(confirm).toBeInViewport();
        await expect(
          dialog.getByRole("button", {
            name: sequence.retick.cancel,
            exact: true,
          }),
        ).toBeInViewport();
      }
    }
    await dialog
      .getByRole("button", { name: sequence.retick.cancel, exact: true })
      .click();
    await expect(
      editor.getByRole("button", {
        name: sequence.resume.saveAndResume,
        exact: true,
      }),
    ).toBeFocused();
  });
}
