import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  clearSequenceClientReview,
  createMembersFixture,
  publishWhileDialogOpen,
  readPublishedMemberships,
} from "./outreach-members-fixture";

const members = englishMessages.Product.Outreach.members;
const publish = members.publish;
const readyName = "Synthetic ready candidate";

/**
 * The real route, the real Server Actions and the real protected command. The
 * synthetic Publish harness proves the dialog in isolation; this proves that
 * pressing the header entry on a stored Role reaches `publish_campaign_members`
 * and that what the screen then claims matches what committed.
 */
test.describe("public Publish on the Outreach route", () => {
  test("publishes the chosen candidate, shows the stored batch and survives a reload", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyName },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("checkbox", { name: readyName }).check();
    await expectNoAccessibilityViolations({
      attachmentName: "publish-dialog",
      page,
      testInfo,
    });
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(dialog).toHaveCount(0);
    // The command committed exactly one membership, in one batch.
    await expect
      .poll(async () =>
        (await readPublishedMemberships(fixture.roleId)).map(
          (row) => row.fullName,
        ),
      )
      .toEqual([readyName]);
    await expect(card.getByText(readyName)).toBeVisible();
    // Exact, not containment: "Published 1" is a substring of "Published 12",
    // so a containment match cannot see the number it is here to check.
    await expect(
      card
        .getByRole("complementary", { name: members.latestBatch })
        .getByText("Published 1 · Not published 0", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(card.getByText(readyName)).toBeVisible();
    // Count the rows rather than match the summary sentence: "1 member" is a
    // substring of "21 members". Header row plus the one member.
    await expect(card.getByRole("table").getByRole("row")).toHaveCount(2);
  });

  test("replays the original request under its own key when the response is lost", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyName },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // Let the action reach the server and commit, then destroy the response on
    // its way back. The browser cannot tell this from a dropped connection.
    let droppedResponses = 0;
    await page.route("**/roles/**/outreach**", async (route) => {
      if (droppedResponses > 0 || route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      await route.fetch();
      droppedResponses += 1;
      await route.abort("connectionfailed");
    });
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.outcome_unknown),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    // The interception is what this case is about, so the case asserts it fired
    // rather than inferring it from the outcome: a commit whose response was
    // never dropped also leaves the dialog reporting an unknown outcome, and
    // nothing above here can tell the two apart.
    expect(droppedResponses).toBe(1);
    // Exactly one membership committed, despite the browser never learning so.
    await expect
      .poll(async () => (await readPublishedMemberships(fixture.roleId)).length)
      .toBe(1);
    const committedBatchId = (await readPublishedMemberships(fixture.roleId))[0]
      ?.batchId;
    // Pin the operand itself: an identity comparison between two undefined
    // values passes, and its guard would then be somewhere else in the test.
    expect(committedBatchId).toEqual(expect.any(String));

    await dialog.getByRole("button", { name: publish.retryCheck }).click();
    await expect(dialog).toHaveCount(0);
    // The replay returns the original batch rather than publishing a second one.
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([
      { fullName: readyName, batchId: committedBatchId },
    ]);
  });

  test("excludes a candidate published while the dialog was open, and publishes nothing twice", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyName },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // The pool this dialog read is now stale: the same candidacy is published
    // through the protected command before this dialog's own confirm runs.
    await publishWhileDialogOpen(
      fixture.roleId,
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
      readyName,
    );
    const before = await readPublishedMemberships(fixture.roleId);
    expect(before).toEqual([
      { fullName: readyName, batchId: expect.any(String) },
    ]);

    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.nothing_published),
    ).toBeVisible();
    await expect(
      dialog.getByText(`${readyName} — ${members.exclusions.alreadyPublished}`),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    // The overlap is excluded by name, not published a second time. Compared
    // against a value already pinned to one named row, so two empty reads
    // cannot satisfy it.
    expect(await readPublishedMemberships(fixture.roleId)).toEqual(before);
  });

  test("announces the command's own refusal and publishes nothing", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyName },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    await card.getByRole("button", { name: publish.open, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: publish.title });
    await dialog.getByRole("checkbox", { name: readyName }).check();

    // The sign-off is withdrawn while the dialog is open, so the screen's gate
    // is stale and only the locked command can refuse.
    await clearSequenceClientReview(fixture.roleId);
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();

    await expect(
      dialog.getByText(publish.refusals.client_review_required),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });

  test("is operable from the keyboard and returns focus to its entry", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      [],
      { readyName },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const entry = card.getByRole("button", { name: publish.open, exact: true });
    await entry.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog", { name: publish.title });
    await expect(
      dialog.getByRole("checkbox", { name: readyName }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeFocused();
    expect(await readPublishedMemberships(fixture.roleId)).toEqual([]);
  });
});
