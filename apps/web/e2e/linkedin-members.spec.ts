import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test, expect } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  createLinkedInMembersFixture,
  readLinkedInMembersFixture,
} from "./linkedin-members-fixture";

const outreach = englishMessages.Product.Outreach;
const members = outreach.members;
const linkedin = members.linkedin;

test.describe("managed LinkedIn Members", () => {
  test("shows confirmed LinkedIn progress and original sender in one Members card across channels", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createLinkedInMembersFixture(
      syntheticSession.ids.memberId,
    );
    const persisted = await readLinkedInMembersFixture(fixture.roleId);
    expect(
      persisted.find((row) => row.membership_id === fixture.membershipIds[0]),
    ).toMatchObject({
      enrollment_status: "pending",
      request_state: "ready",
      actual_sent_at: null,
    });
    for (const membershipId of fixture.membershipIds.slice(1)) {
      const sent = persisted.find((row) => row.membership_id === membershipId);
      expect(sent?.request_state).toBe("confirmed");
      expect(sent?.actual_sent_at).not.toBeNull();
    }
    expect(
      persisted.find((row) => row.membership_id === fixture.membershipIds[2])
        ?.enrollment_status,
    ).toBe("stopping");
    expect(
      persisted.find((row) => row.membership_id === fixture.membershipIds[3])
        ?.enrollment_status,
    ).toBe("stopped");
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 960 });
      await page.emulateMedia({
        colorScheme: width === 320 ? "dark" : "light",
      });
      await page.goto(`/roles/${fixture.roleId}/outreach`);
      const card = await waitForLandmark(
        page.getByRole("region", { name: members.title, exact: true }),
      );
      const verifyMembers = async () => {
        await expect(card).toHaveCount(1);
        await expect(card).toBeVisible();
        await expect(
          card.getByRole("region", { name: linkedin.summaryTitle }),
        ).toBeVisible();
        for (const [index, name] of fixture.names.entries()) {
          const row = card.getByRole("row").filter({ hasText: name });
          await expect(row).toBeVisible();
          await expect(
            row.getByText(
              index === 0
                ? linkedin.stages.queued
                : linkedin.stages.waiting_acceptance,
              { exact: true },
            ),
          ).toBeVisible();
          await expect(row).toContainText(
            linkedin.senderWithTitle
              .replace("{name}", "Taylor")
              .replace("{title}", "Engineering lead"),
          );
          await expect(row).toContainText(
            linkedin.version.replace("{number, number}", "1"),
          );
          await expect(row).not.toContainText("Replacement Display Name");
          if (index < 2)
            await expect(
              row.getByRole("button", {
                name: outreach.linkedinControls.stopTrigger,
                exact: true,
              }),
            ).toBeVisible();
          else await expect(row.getByRole("button")).toHaveCount(0);
          await expect(
            row.getByRole("button", { name: "Stop", exact: true }),
          ).toHaveCount(0);
          await expect(
            row.getByText(linkedin.holds.stopping, { exact: true }),
          ).toHaveCount(index === 2 ? 1 : 0);
          await expect(
            row.getByText(linkedin.holds.stopped, { exact: true }),
          ).toHaveCount(index === 3 ? 1 : 0);
        }
      };
      await verifyMembers();
      const email = page.getByRole("tab", {
        name: outreach.linkedin.emailTab,
        exact: true,
      });
      await email.focus();
      await email.press("ArrowRight");
      const linkedInTab = page.getByRole("tab", {
        name: outreach.linkedin.tab,
        exact: true,
      });
      await expect(linkedInTab).toBeFocused();
      await linkedInTab.press("Enter");
      await expect(linkedInTab).toHaveAttribute("aria-selected", "true");
      await verifyMembers();
      await email.click();
      await verifyMembers();
      await page.reload();
      await verifyMembers();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await expectNoAccessibilityViolations({
        page,
        testInfo,
        attachmentName: `linkedin-members-accessibility-${width}`,
        include: '[data-testid="members-card"]',
      });
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`linkedin-members-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  });
});
