import englishMessages from "../messages/en.json";

import { expect, test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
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
  const sidebar = englishMessages.Product.Chat.shell.sidebar;
  const more = page.getByRole("button", { name: sidebar.moreLabel });
  await expectHydrated(more);
  await more.click();
  const navigation = page.getByRole("navigation", {
    name: sidebar.moreNavigationLabel,
  });
  await expect(navigation).toBeVisible();
  await expect(
    navigation.getByRole("link", { name: /^My Tasks/u }),
  ).toHaveCount(0);
  await expect(tasks.getByRole("list")).toHaveCount(0);
});
