import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test, expect } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  bounceSyntheticMembers,
  createMembersFixture,
  readBounceAcknowledgements,
} from "./outreach-members-fixture";

const members = englishMessages.Product.Outreach.members;
const acknowledgeName = members.acknowledgeBounces.action;

test.describe("Outreach Members bounce acknowledgement", () => {
  test("acknowledges bounces, survives a reload and returns for a new bounce", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createMembersFixture(
      syntheticSession.ids.memberId,
      Array.from({ length: 3 }, (_, index) => ({
        name: `Synthetic bounce ${index}`,
        status: "linkedin_only" as const,
      })),
      { launched: true },
    );
    const [first, second, third] = fixture.membershipIds;
    if (first === undefined || second === undefined || third === undefined)
      throw new Error("Synthetic memberships missing");
    await bounceSyntheticMembers(fixture.roleId, [first, second]);

    const card = async () =>
      waitForLandmark(
        page.getByRole("region", { name: members.title, exact: true }),
      );
    const header = () =>
      page
        .getByRole("region", { name: members.title, exact: true })
        .locator('[data-slot="card-header"]');

    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/roles/${fixture.roleId}/outreach`);
      const region = await card();
      await expect(
        header().getByText(members.phase.attention, { exact: true }),
      ).toBeVisible();
      await expect(
        region.getByRole("button", { name: acknowledgeName }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          (viewportWidth) =>
            document.documentElement.scrollWidth <= viewportWidth,
          width,
        ),
      ).toBe(true);
      await testInfo.attach(`bounce-attention-${width}`, {
        body: await region.screenshot(),
        contentType: "image/png",
      });
    }
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "bounce-attention-accessibility",
      include: '[data-testid="members-card"]',
    });

    const region = await card();
    const control = region.getByRole("button", { name: acknowledgeName });
    await control.focus();
    await expect(control).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      region.getByRole("button", { name: acknowledgeName }),
    ).toHaveCount(0);
    await expect(
      header().getByText(members.phase.live, { exact: true }),
    ).toBeVisible();
    await expect(
      header().getByText(members.phase.attention, { exact: true }),
    ).toHaveCount(0);
    await expect(
      region.getByRole("heading", { name: members.title, exact: true }),
    ).toBeFocused();
    // The bounced count is unchanged; only the tag clears.
    await expect(
      header().getByText(
        members.counts.bounced.replace("{count, number}", "2"),
        { exact: true },
      ),
    ).toBeVisible();
    expect(
      (await readBounceAcknowledgements(fixture.roleId)).map(
        (row) => row.membershipId,
      ),
    ).toEqual([first, second].sort());
    await testInfo.attach("bounce-acknowledged-1280", {
      body: await region.screenshot(),
      contentType: "image/png",
    });

    await page.reload();
    await card();
    await expect(
      header().getByText(members.phase.live, { exact: true }),
    ).toBeVisible();
    await expect(
      header().getByText(members.phase.attention, { exact: true }),
    ).toHaveCount(0);

    await bounceSyntheticMembers(fixture.roleId, [third]);
    await page.reload();
    const returned = await card();
    await expect(
      header().getByText(members.phase.attention, { exact: true }),
    ).toBeVisible();
    await expect(
      returned.getByRole("button", { name: acknowledgeName }),
    ).toBeVisible();
    await expect(
      header().getByText(
        members.counts.bounced.replace("{count, number}", "3"),
        { exact: true },
      ),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 900 });
    await testInfo.attach("bounce-returned-320", {
      body: await returned.screenshot(),
      contentType: "image/png",
    });
  });
});
