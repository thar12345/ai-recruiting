import englishMessages from "../messages/en.json";

import { expect, test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { waitForLandmark } from "./landmarks";
import { createTasksFixture, taskCandidate } from "./slack-tasks-fixture";

test("OS10–14: five stored task kinds, scoped navigation, chase copy and reversible dismissal", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(120_000);
  const fixture = await createTasksFixture(syntheticSession.ids);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/tasks");
  const tasks = await waitForLandmark(
    page.getByRole("region", { name: "My Tasks", exact: true }),
  );
  const open = tasks.getByRole("list", { name: "Open tasks" });
  const intro = `${fixture.approved.companyName} approved ${taskCandidate(fixture.approved)} — send the intro`;
  const pass = `${fixture.passed.companyName} passed on ${taskCandidate(fixture.passed)} — synthetic note-only Pass.`;
  const approvalLink = open.getByRole("link").filter({ hasText: intro });
  await expect(approvalLink).toHaveAttribute(
    "href",
    `/triage?thread=${fixture.approved.threads.interested.conversationId}`,
  );
  await expect(open.getByText(pass, { exact: true })).toBeVisible();
  await expect(
    open.getByRole("link").filter({ hasText: pass }),
  ).toHaveAttribute(
    "href",
    `/triage?thread=${fixture.passed.threads.interested.conversationId}`,
  );
  await expect(
    open.getByText(
      `Could not deliver ${taskCandidate(fixture.failed)}'s card — try delivery again`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    open.getByRole("link").filter({
      hasText: `Could not deliver ${taskCandidate(fixture.failed)}'s card`,
    }),
  ).toHaveAttribute(
    "href",
    `/companies/${fixture.failed.companySlug}#slack-channel`,
  );
  const channel = open.getByRole("link").filter({
    hasText: `${fixture.failed.companyName}'s Slack channel needs attention — bot removed`,
  });
  await expect(channel).toHaveAttribute(
    "href",
    `/companies/${fixture.failed.companySlug}#slack-channel`,
  );
  const chaseRow = open
    .getByRole("listitem")
    .filter({ hasText: `chase ${fixture.chase.companyName}` });
  await expect(chaseRow.getByRole("link")).toHaveAttribute(
    "href",
    /^https:\/\/synthetic\.slack\.com\/archives\//u,
  );
  await chaseRow.getByRole("button", { name: "Chase template" }).click();
  await expect(
    chaseRow.getByText(/^Hi, .* has been waiting for a decision since/u),
  ).toBeVisible();
  await chaseRow.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(
    chaseRow.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^Hi, .* Could you take a look when you get a moment\?$/u,
  );
  const tasksLink = page
    .getByRole("navigation", {
      name: englishMessages.Product.Chat.shell.sidebar.moreNavigationLabel,
    })
    .getByRole("link", { name: /^My Tasks, \d+ open$/u });
  await expect(tasksLink).toBeVisible();
  const before = await tasksLink.getAttribute("aria-label");
  await open
    .getByRole("button", { name: `Dismiss: ${intro}`, exact: true })
    .click();
  await expect(open.getByText(intro, { exact: true })).toHaveCount(0);
  await expect(
    tasks.getByRole("status").filter({ hasText: "Task dismissed." }),
  ).toBeAttached();
  await expect(tasksLink).not.toHaveAttribute("aria-label", before ?? "");
  await tasks.getByRole("button", { name: /^Dismissed this week/u }).click();
  await expect(
    tasks
      .getByRole("list", { name: /^Dismissed this week/u })
      .getByRole("link")
      .filter({ hasText: intro }),
  ).toBeVisible();
  await tasks
    .getByRole("button", { name: `Restore: ${intro}`, exact: true })
    .click();
  await expect(open.getByText(intro, { exact: true })).toBeVisible();
  await page.reload();
  await waitForLandmark(tasks);
  await expect(open.getByText(intro, { exact: true })).toBeVisible();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const scale of [1, 2]) {
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = `${String(value * 100)}%`;
      }, scale);
      await expect(
        tasks.getByRole("heading", { level: 1, name: "My Tasks", exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
        `${width}px / ${scale} text reflow`,
      ).toBe(true);
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `tasks-${width}-${scale}-axe`,
      });
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await channel.click();
  await expect(page.locator("#slack-channel")).toBeVisible();
});
