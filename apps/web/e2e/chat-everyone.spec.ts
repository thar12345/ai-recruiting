import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { setChatRolloutEveryone } from "./chat-rollout-switch";
import { waitForLandmark } from "./landmarks";
import { createSourcingFixture } from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const landingCopy = sourcing.landing;
const shell = englishMessages.Product.Chat.shell;

// The suite's setup turned the switch on and its teardown turns it off. These
// stories run one after another because they share that row.
test.describe.configure({ mode: "serial" });

function landing(page: Page): Promise<Locator> {
  return waitForLandmark(
    page.getByRole("region", { exact: true, name: landingCopy.title }),
  );
}

test.describe("the chat for every active Member", () => {
  test("lands a Member who is not enrolled on the chat after sign-in", async ({
    page,
  }) => {
    await page.goto("/login");

    await expect(page).toHaveURL("/chat");
    await expect(
      page.getByRole("heading", { level: 1, name: shell.home.heading }),
    ).toBeVisible();

    // The workspace's navigation offers Chat, as it does to a pilot Member.
    await page.goto("/roles");
    await expect(
      page.getByRole("link", { exact: true, name: "Chat" }),
    ).toHaveAttribute("href", "/chat");
  });

  test("shows the landing on the Sourcing tab, never the old composer", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const role = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(`/roles/${role.roleId}/sourcing`);
    const region = await landing(page);

    await expect(
      region.getByRole("link", { name: landingCopy.start }),
    ).toHaveAttribute("href", `/chat?role=${role.roleId}`);
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-landing-everyone-axe",
      page,
      testInfo,
    });
  });

  test("goes back to pilot only when the switch is turned off", async ({
    page,
    syntheticSession,
  }) => {
    const role = await createSourcingFixture(syntheticSession.ids.memberId);
    try {
      await setChatRolloutEveryone(false);

      await page.goto("/login");
      await expect(page).toHaveURL("/roles");
      await page.goto("/chat");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: englishMessages.AppState.notFound.title,
        }),
      ).toBeVisible();
      await page.goto(`/roles/${role.roleId}/sourcing`);
      await expect(
        page.getByText(englishMessages.Product.Role.sourcing.unavailableTitle, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", { exact: true, name: landingCopy.title }),
      ).toHaveCount(0);
    } finally {
      await setChatRolloutEveryone(true);
    }
  });
});
