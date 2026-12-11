import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  createAmbiguousBookingFixture,
  runUnbookedSweepAfter,
} from "./booking-sync-fixture";
import { waitForLandmark } from "./landmarks";

const sentences = englishMessages.Product.Tasks.sentences;
const providerNames = englishMessages.Product.BookingSync.providers;
const ambiguous = englishMessages.Product.Company.bookingSync.ambiguous;

test("booking-sync tasks link to their screens and close once the booking is resolved", async ({
  page,
  syntheticSession,
}, testInfo) => {
  const fixture = await createAmbiguousBookingFixture(
    syntheticSession.ids.memberId,
  );
  const companyName = `Booking Co ${fixture.companySlug.slice(-8)}`;
  const swept = await runUnbookedSweepAfter(10);
  expect(swept.raisedCount).toBeGreaterThanOrEqual(2);

  await page.goto("/tasks");
  const tasks = await waitForLandmark(
    page.getByRole("region", { name: "My Tasks", exact: true }),
  );
  const open = tasks.getByRole("list", { name: "Open tasks" });
  const ambiguousTask = open.getByRole("link").filter({
    hasText: sentences.bookingAmbiguous
      .replace("{provider}", providerNames.calcom)
      .replace("{company}", companyName),
  });
  await expect(ambiguousTask).toHaveAttribute(
    "href",
    `/companies/${fixture.companySlug}#booking-sync`,
  );
  const notBooked = sentences.notBooked
    .replace("{candidate}", fixture.candidateName)
    .replace("{company}", companyName);
  const notBookedLinks = open.getByRole("link").filter({ hasText: notBooked });
  await expect(notBookedLinks).toHaveCount(2);
  for (const roleId of [fixture.roleId, fixture.designerRoleId])
    await expect(
      open.locator(`a[href="/roles/${roleId}/candidates"]`),
    ).toHaveCount(1);
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "booking-sync-tasks-axe",
  });

  await ambiguousTask.click();
  const list = page.getByRole("region", { name: ambiguous.title });
  await list
    .getByLabel(ambiguous.candidate, { exact: true })
    .selectOption(fixture.designerCandidacyId);
  await list.getByRole("button", { name: ambiguous.link }).click();
  await expect(list).toBeHidden();

  await page.goto("/tasks");
  await waitForLandmark(tasks);
  await expect(ambiguousTask).toHaveCount(0);
  await expect(notBookedLinks).toHaveCount(1);
  await expect(
    open.locator(`a[href="/roles/${fixture.designerRoleId}/candidates"]`),
  ).toHaveCount(0);
  await testInfo.attach("booking-sync-tasks", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});
