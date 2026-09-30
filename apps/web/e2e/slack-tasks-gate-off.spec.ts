import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
test("Tasks stays unavailable and absent from navigation with the hosted-default gate off", async ({
  page,
}) => {
  await page.goto("/tasks");
  const tasks = await waitForLandmark(
    page.getByRole("region", { name: "My Tasks", exact: true }),
  );
  await expect(tasks.getByRole("alert")).toHaveText(
    "My tasks could not be loaded.",
  );
  await expect(
    page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: /^My Tasks/u }),
  ).toHaveCount(0);
  await expect(tasks.getByRole("list")).toHaveCount(0);
});
