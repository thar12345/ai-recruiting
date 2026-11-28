import englishMessages from "../messages/en.json";

import { expect, test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import { waitForLandmark } from "./landmarks";
import {
  createLinkedInSenderTaskFixture,
  observeLinkedInSenderHealth,
  readLinkedInSenderTaskFixture,
} from "./linkedin-sender-tasks-fixture";

const copy = englishMessages.Product.Tasks;
const shell = englishMessages.Product.Chat.shell;

for (const width of [1440, 320]) {
  test(`a definite LinkedIn disconnect raises one owned Task that dismissal hides and verified reconnection closes at ${width}px`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(120_000);
    const memberId = syntheticSession.ids.memberId;
    const fixture = await createLinkedInSenderTaskFixture(memberId);
    await observeLinkedInSenderHealth(fixture, "disconnected");
    expect(await readLinkedInSenderTaskFixture(fixture, memberId)).toEqual({
      sender_status: "disconnected",
      role_sender_count: 1,
      incidents: [
        {
          episode: 1,
          resolved: false,
          owner_is_member: true,
          task_status: "open",
        },
      ],
    });

    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/tasks");
    const tasks = await waitForLandmark(
      page.getByRole("region", { name: copy.title, exact: true }),
    );
    const open = tasks.getByRole("list", { name: copy.openTasks });
    const sentence = `${fixture.senderName}'s LinkedIn account is disconnected`;
    const row = open.getByRole("listitem").filter({ hasText: sentence });
    await expect(row).toHaveCount(1);
    await expect(
      row.getByText(`${fixture.companyName} · ${fixture.roleTitle}`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      row.getByText(copy.linkedin.ownerYou, { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(copy.linkedin.truth, { exact: true }),
    ).toBeVisible();
    const reconnect = row.getByRole("link", {
      name: `Reconnect on ${fixture.roleTitle}`,
      exact: true,
    });
    await expect(reconnect).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/outreach?linkedinReconnect=${fixture.senderAccountId}#linkedin-setup`,
    );
    await expect(row).not.toContainText(/resumed|cleared|released/iu);

    if (width === 1440)
      await expect(
        page
          .getByRole("navigation", { name: shell.sidebar.moreNavigationLabel })
          .getByRole("link", { name: /^My Tasks, 1 open$/u }),
      ).toBeVisible();

    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth + 1,
      ),
      `${width}px has no sideways scroll`,
    ).toBe(true);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `linkedin-sender-task-${width}-axe`,
    });
    await testInfo.attach(`linkedin-sender-task-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await reconnect.focus();
    await page.keyboard.press("Tab");
    const dismiss = row.getByRole("button", {
      name: `Dismiss: ${sentence}`,
      exact: true,
    });
    await expect(dismiss).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(open.getByText(sentence, { exact: true })).toHaveCount(0);
    await expect(
      tasks.getByRole("status").filter({ hasText: copy.taskDismissed }),
    ).toBeAttached();
    expect(await readLinkedInSenderTaskFixture(fixture, memberId)).toEqual({
      sender_status: "disconnected",
      role_sender_count: 1,
      incidents: [
        {
          episode: 1,
          resolved: false,
          owner_is_member: true,
          task_status: "dismissed",
        },
      ],
    });

    await observeLinkedInSenderHealth(fixture, "disconnected");
    expect(
      (await readLinkedInSenderTaskFixture(fixture, memberId)).incidents,
    ).toEqual([
      {
        episode: 1,
        resolved: false,
        owner_is_member: true,
        task_status: "dismissed",
      },
    ]);

    await page.reload();
    await waitForLandmark(tasks);
    await expect(open.getByText(sentence, { exact: true })).toHaveCount(0);
    await tasks
      .getByRole("button", { name: "Dismissed this week (1)", exact: true })
      .click();
    await expect(
      tasks
        .getByRole("list", { name: "Dismissed this week (1)", exact: true })
        .getByText(sentence, { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `linkedin-sender-task-dismissed-${width}-axe`,
    });

    await observeLinkedInSenderHealth(fixture, "connected");
    expect(await readLinkedInSenderTaskFixture(fixture, memberId)).toEqual({
      sender_status: "connected",
      role_sender_count: 1,
      incidents: [
        {
          episode: 1,
          resolved: true,
          owner_is_member: true,
          task_status: "completed",
        },
      ],
    });
    await page.reload();
    await waitForLandmark(tasks);
    await expect(tasks.getByText(sentence, { exact: true })).toHaveCount(0);
    await expect(
      tasks.getByRole("heading", { name: copy.emptyTitle, exact: true }),
    ).toBeVisible();
    await expect(
      tasks.getByText(copy.emptyDescriptionLinkedIn, { exact: true }),
    ).toBeVisible();
  });
}

test("a later disconnect after verified reconnection opens a new episode and Task", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(120_000);
  const memberId = syntheticSession.ids.memberId;
  const fixture = await createLinkedInSenderTaskFixture(memberId);
  await observeLinkedInSenderHealth(fixture, "disconnected");
  await observeLinkedInSenderHealth(fixture, "connected");
  await observeLinkedInSenderHealth(fixture, "disconnected");
  expect(
    (await readLinkedInSenderTaskFixture(fixture, memberId)).incidents,
  ).toEqual([
    {
      episode: 1,
      resolved: true,
      owner_is_member: true,
      task_status: "completed",
    },
    {
      episode: 2,
      resolved: false,
      owner_is_member: true,
      task_status: "open",
    },
  ]);
  await page.goto("/tasks");
  const tasks = await waitForLandmark(
    page.getByRole("region", { name: copy.title, exact: true }),
  );
  await expect(
    tasks
      .getByRole("list", { name: copy.openTasks })
      .getByText(`${fixture.senderName}'s LinkedIn account is disconnected`, {
        exact: true,
      }),
  ).toHaveCount(1);
});
