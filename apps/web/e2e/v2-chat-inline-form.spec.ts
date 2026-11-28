import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.inlineForm;

const roleSubmitted = "Founding Designer at String was created as a Draft.";

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

function form(page: Page) {
  return latestAssistantMessage(page).locator('[data-part-kind="inline-form"]');
}

function field(page: Page, name: string) {
  return form(page).getByRole("textbox", { name, exact: true });
}

function submit(page: Page, name: string) {
  return form(page).getByRole("button", { name, exact: true });
}

function toast(page: Page) {
  return page.getByRole("button", { name: v2.Shell.toast.dismiss });
}

test.describe("v2 chat inline form on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat inline form asks for a role title, then creates the Draft with a toast", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Create a role");

    await expect(
      form(page).getByText(copy.label, { exact: true }),
    ).toBeVisible();
    await expect(field(page, "Company")).toHaveValue("String");
    await expect(field(page, "Role title")).toHaveAttribute(
      "aria-required",
      "true",
    );

    await submit(page, "Create role").click();

    await expect(
      form(page).getByRole("alert").filter({ hasText: "Enter role title." }),
    ).toBeVisible();
    await expect(field(page, "Role title")).toBeFocused();
    await expect(field(page, "Role title")).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    await field(page, "Role title").fill("Founding Designer");
    await expect(
      form(page).getByRole("alert").filter({ hasText: "Enter role title." }),
    ).toHaveCount(0);
    await submit(page, "Create role").dblclick();

    const note = form(page).getByRole("status").filter({
      hasText: roleSubmitted,
    });

    await expect(note).toHaveCount(1);
    await expect(note).toBeFocused();
    await expect(toast(page)).toBeVisible();
    await expect(form(page).getByRole("textbox")).toHaveCount(0);
  });

  test("v2 chat inline form prefills Harbor from its own question", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Create a role at Harbor");

    await expect(field(page, "Company")).toHaveValue("Harbor");
  });

  test("v2 chat inline form still sends the named Draft role to its confirmation", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Create a role called Founding Designer at Harbor");

    await expect(
      latestAssistantMessage(page).locator('[data-part-kind="confirmation"]'),
    ).toBeVisible();
    await expect(form(page)).toHaveCount(0);
  });

  test("v2 chat inline form checks the website before adding a company", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Add a company");

    await field(page, "Company name").fill("Juniper Labs");
    await field(page, "Website").fill("juniper");
    await submit(page, "Add company").click();

    await expect(
      form(page)
        .getByRole("alert")
        .filter({ hasText: "Enter a valid website." }),
    ).toBeVisible();
    await expect(field(page, "Website")).toBeFocused();

    await field(page, "Website").fill("juniper.example");
    await submit(page, "Add company").click();

    await expect(
      form(page)
        .getByRole("status")
        .filter({ hasText: "Juniper Labs was added." }),
    ).toBeFocused();
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat inline form at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat inline form has no axe violations in three states at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = async (state: string) => {
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-inline-form-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
        };

        await openChat(page);
        await askV2Chat(page, "Create a role");
        await expect(field(page, "Role title")).toBeVisible();
        await scan("empty");
        await testInfo.attach(
          `v2-chat-inline-form-empty-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await submit(page, "Create role").click();
        await expect(
          form(page)
            .getByRole("alert")
            .filter({ hasText: "Enter role title." }),
        ).toBeVisible();
        await scan("error");

        await field(page, "Role title").fill("Founding Designer");
        await submit(page, "Create role").click();
        await expect(
          form(page).getByRole("status").filter({ hasText: roleSubmitted }),
        ).toBeVisible();
        await scan("submitted");
      });
    });
  }
}
