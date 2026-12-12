import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createAmbiguousBookingFixture,
  readCandidacyState,
} from "./booking-sync-fixture";

const ambiguous = englishMessages.Product.Company.bookingSync.ambiguous;
const progress = englishMessages.Product.Role.candidates.progress;

test.use({ video: { mode: "on", size: { width: 1440, height: 1000 } } });

for (const width of [1440, 320]) {
  test(`a Member links an ambiguous cal.com booking at ${width}px`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createAmbiguousBookingFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/companies/${fixture.companySlug}#booking-sync`);
    const list = page.getByRole("region", { name: ambiguous.title });
    await expect(list).toBeVisible();
    await expect(list.getByText(fixture.candidateEmail)).toBeVisible();
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: `booking-sync-ambiguous-axe-${width}`,
    });
    await testInfo.attach(`booking-sync-ambiguous-${width}`, {
      body: await page.locator("[data-booking-sync-card]").screenshot(),
      contentType: "image/png",
    });

    await list
      .getByLabel(ambiguous.candidate, { exact: true })
      .selectOption(fixture.designerCandidacyId);
    await list.getByRole("button", { name: ambiguous.link }).click();
    await expect(list).toBeHidden();
    await expect(readCandidacyState(fixture.designerCandidacyId)).resolves.toBe(
      "scheduled",
    );

    await page.goto(`/roles/${fixture.designerRoleId}/candidates`);
    // The stages list renders once per layout and hides the other one.
    await expect(
      page.locator("[data-calcom-meeting='booked']").filter({ visible: true }),
    ).toHaveText(new RegExp(`^${progress.meetingAt.split("{date}")[0]}`, "u"));
    await testInfo.attach(`booking-sync-meeting-${width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
}
