import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  composer,
  hasHorizontalOverflow,
  sourcingWorkspace,
  transcript,
} from "./sourcing-chat-locators";
import { attachScreenshot } from "./sourcing-component-locators";
import {
  createSourcingFixture,
  readSourcingChatTurnKinds,
  seedSourcingChatTurn,
  settleSourcingChatTurnV6,
} from "./sourcing-fixture";

const questionOptions =
  englishMessages.Product.Role.sourcing.components.questionOptions;

const experience = {
  allowFreeText: false,
  defaultOptionId: "one-to-three",
  id: "experience",
  options: [
    { id: "under-two", label: "Under 2 years" },
    { id: "one-to-three", label: "1 to 3 years" },
    { id: "three-to-five", label: "3 to 5 years" },
  ],
  prompt: "How much experience should they have?",
};

const location = {
  allowFreeText: true,
  defaultOptionId: null,
  id: "location",
  options: [
    { id: "nyc", label: "New York" },
    { id: "remote", label: "Remote" },
  ],
  prompt: "Where should they be based?",
};

/** A chat whose newest turn asks the two questions above. */
async function seedQuestions(memberId: string) {
  const fixture = await createSourcingFixture(memberId);
  const turn = await seedSourcingChatTurn(
    fixture.roleId,
    fixture.companyId,
    fixture.memberId,
    "Source SDRs from these companies",
  );
  const questions = [experience, location];
  await settleSourcingChatTurnV6(turn.jobId, {
    agentReply: "Got it. I just need to fill in a few details.",
    components: [{ kind: "question_options", questions }],
    questions,
    turnIntent: "clarify",
  });
  return fixture;
}

/**
 * PRO-488. The agent's clarifying questions: radio groups with an optional
 * input for the Member's own words, answered with one Send answers or Enter.
 */
test.describe("the Sourcing tab's clarifying questions", () => {
  test("sends a chosen option and typed words together on Enter, and the questions collapse into the Member's bubbles", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await seedQuestions(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const log = transcript(page);
    const experienceGroup = log.getByRole("group", { name: experience.prompt });
    await expect(experienceGroup.getByRole("radio")).toHaveCount(3);
    // The agent's default is chosen, and an unanswered question blocks Send.
    await expect(
      experienceGroup.getByRole("radio", { name: "1 to 3 years" }),
    ).toBeChecked();
    await expect(
      log.getByRole("button", { name: questionOptions.submit }),
    ).toBeDisabled();
    await attachScreenshot(page, testInfo, "sourcing-questions-desktop");

    await experienceGroup.getByRole("radio", { name: "Under 2 years" }).click();
    const own = log.getByRole("textbox", {
      name: questionOptions.freeTextLabel.replace(
        "{question}",
        location.prompt,
      ),
    });
    await own.fill("New York or willing to move");
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        "next-action" in response.request().headers(),
    );
    await own.press("Enter");
    expect((await answered).ok()).toBe(true);

    // One answer turn, carrying both answers.
    await expect(log.getByText("Under 2 years", { exact: true })).toBeVisible();
    await expect(
      log.getByText("New York or willing to move", { exact: true }),
    ).toBeVisible();
    await expect(log.getByRole("radio")).toHaveCount(0);
    await expect(composer(page)).toBeDisabled();
    const turns = await readSourcingChatTurnKinds(fixture.roleId);
    expect(turns).toHaveLength(2);

    await page.reload();
    await sourcingWorkspace(page);
    await expect(
      transcript(page).getByText("Under 2 years", { exact: true }),
    ).toBeVisible();
    await expect(transcript(page).getByRole("radio")).toHaveCount(0);
  });

  test("clears a chosen option when words are typed, and the words when an option is chosen", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await seedQuestions(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const log = transcript(page);
    const own = log.getByRole("textbox", {
      name: questionOptions.freeTextLabel.replace(
        "{question}",
        location.prompt,
      ),
    });
    const locationGroup = log.getByRole("group", { name: location.prompt });
    await locationGroup.getByRole("radio", { name: "Remote" }).click();
    await own.fill("Boston");
    await expect(
      locationGroup.getByRole("radio", { name: "Remote" }),
    ).not.toBeChecked();
    await locationGroup.getByRole("radio", { name: "New York" }).click();
    await expect(own).toHaveValue("");
    await expect(
      log.getByRole("button", { name: questionOptions.submit }),
    ).toBeEnabled();
  });

  test("is answered by keyboard alone", async ({ page, syntheticSession }) => {
    const fixture = await seedQuestions(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const log = transcript(page);
    await log
      .getByRole("group", { name: experience.prompt })
      .getByRole("radio", { name: "1 to 3 years" })
      .focus();
    await page.keyboard.press("ArrowRight");
    await expect(
      log.getByRole("radio", { name: "3 to 5 years" }),
    ).toBeChecked();
    await log.getByRole("radio", { name: "Remote" }).focus();
    await page.keyboard.press("Space");
    await expect(log.getByRole("radio", { name: "Remote" })).toBeChecked();

    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        "next-action" in response.request().headers(),
    );
    await page.keyboard.press("Enter");
    expect((await answered).ok()).toBe(true);
    await expect(log.getByText("3 to 5 years", { exact: true })).toBeVisible();
  });
});

test.describe("the Sourcing tab's clarifying questions at phone width", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("keeps the radio groups within the screen with 44 pixel options, and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await seedQuestions(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    expect(await hasHorizontalOverflow(page)).toBe(false);
    const option = await transcript(page)
      .getByRole("radio", { name: "Under 2 years" })
      .locator("xpath=ancestor::label")
      .boundingBox();
    expect(option!.height).toBeGreaterThanOrEqual(44);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-questions-phone-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-questions-phone");
  });
});

test.describe("the Sourcing tab's clarifying questions in dark mode", () => {
  test.use({ colorScheme: "dark", viewport: { height: 844, width: 390 } });

  test("renders the options, a chosen one and the free-text input without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await seedQuestions(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await transcript(page)
      .getByRole("radio", { name: "Under 2 years" })
      .click();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-questions-dark-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-questions-dark");
  });
});
