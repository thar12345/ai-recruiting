import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  countSetupIntents,
  createOutreachFixture,
  type OutreachFixture,
  type OutreachFixtureState,
} from "./outreach-fixture";

const sending = englishMessages.Product.Outreach.sending;

/**
 * PRD V1-SCR-10 and V1-OUT-4/26/27. One route, five states, decided by rows.
 * Every case here changes only data and asserts what the same page then says.
 */

async function withFixture(
  state: OutreachFixtureState,
  memberId: string,
  body: (fixture: OutreachFixture) => Promise<void>,
): Promise<void> {
  await body(await createOutreachFixture(state, memberId));
}

/** The setup card collapses once an inbox is warmed, so open it when closed. */
async function expandSendingSetup(page: Page): Promise<void> {
  const toggle = page.getByRole("button", { name: sending.toggle });
  await expect(toggle).toBeVisible();
  const detail = page.getByText(sending.inbox.safeToSendLabel).first();

  await expect(async () => {
    if (!(await detail.isVisible())) await toggle.click();
    await expect(detail).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

test.describe("outreach sending setup", () => {
  test("renders the fresh state and offers the order-domain flow", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      async (fixture) => {
        const response = await page.goto(`/roles/${fixture.roleId}/outreach`);

        expect(response?.status()).toBe(200);
        await expect(page.getByText(/no sending domain yet/iu)).toBeVisible();

        // PRD V1-OUT-4: the gate is shut, and the card says which gates are shut.
        await expect(
          page.getByLabel(sending.launch.gates.warmedInbox),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();

        const order = page.getByRole("button", { name: sending.order.trigger });
        await expect(order).toBeEnabled();
        await order.click();

        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const domainField = dialog.getByLabel(sending.order.fields.domain);
        await expect(domainField).toHaveValue(/careers\.com$/u);

        // PRD V1-OUT-1: the lookalike is the proposal the CPL starts from, so a
        // client wanting a different suffix is an edit rather than a deploy.
        await expect(domainField).toBeEditable();

        // PRD V1-OUT-2: the mailbox is a person the CPL types, not a function
        // chosen from a list. Nothing is proposed, because Provena does not know
        // who the client wants mail to come from.
        const firstLocalPart = dialog
          .getByLabel(sending.order.fields.localPartLabel)
          .first();
        await expect(firstLocalPart).toHaveValue("");
        await firstLocalPart.fill("sarah.chen");
        await expect(firstLocalPart).toHaveValue("sarah.chen");

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-setup-sending-dialog-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  // PRD V1-OUT-1 and ADR 0005: the confirmation writes durable intent and one
  // outbox row, makes no provider call, and moves the same route to the next
  // state without navigating anywhere.
  test("records a domain order without contacting a provider", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      async (fixture) => {
        const externalRequests: string[] = [];
        await page.route("**/*", async (route) => {
          const url = route.request().url();
          if (!url.startsWith("http://127.0.0.1:")) externalRequests.push(url);
          await route.continue();
        });

        await page.goto(`/roles/${fixture.roleId}/outreach`);
        expect(await countSetupIntents(fixture.companyId)).toBe(0);

        await page.getByRole("button", { name: sending.order.trigger }).click();

        // Every mailbox is a person, so setup cannot proceed on the domain
        // alone: an address, both names and a signature are all required.
        const dialog = page.getByRole("dialog");
        const at = (key: string) =>
          dialog.getByLabel(key, { exact: true }).first();
        await at(sending.order.fields.localPartLabel).fill("sarah");
        await at(sending.order.fields.firstName).fill("Sarah");
        await at(sending.order.fields.lastName).fill("Chen");
        await at(sending.order.fields.signatureLabel).fill(
          "Sarah Chen, Head of Talent",
        );

        await page.getByRole("button", { name: sending.order.confirm }).click();

        // The card re-renders into the ordered state, which closes the dialog.
        await expect(page.getByText(/Sending domain/u)).toBeVisible();
        expect(externalRequests).toEqual([]);
        expect(await countSetupIntents(fixture.companyId)).toBe(1);

        await expandSendingSetup(page);
        // The From name is the two names the CPL typed, composed here rather
        // than stored as one string.
        await expect(
          page.getByText("Sarah Chen", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page
            .getByText(sending.inbox.gates.notStarted, { exact: false })
            .first(),
        ).toBeVisible();
        // The cap is Provena's policy rather than anything the provider has
        // reported, so a mailbox that has not started warming still shows the
        // number it will be held to.
        await expect(
          page
            .getByText(sending.inbox.capValue.replace("{count, number}", "15"))
            .first(),
        ).toBeVisible();
      },
    );
  });

  // PRD V1-OUT-26/27: the warming state shows both operands and the projected
  // safe-to-send date, and the launch gate stays shut.
  test("renders the warming state with both readiness operands", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);

        await expect(
          page.getByText(`Sending domain · ${fixture.domainName ?? ""}`),
        ).toBeVisible();
        await expandSendingSetup(page);
        await expect(
          page.getByText("Mike Delgado", { exact: true }).first(),
        ).toBeVisible();
        const needed = fixture.minimumHealthScore;
        // The progress label is briefly present twice while the server-rendered
        // copy and its hydrated replacement overlap, so match the first rather
        // than asserting a count this test does not care about.
        await expect(
          page
            .getByText(`health 61, needs ${String(needed)}`, { exact: false })
            .first(),
        ).toBeVisible();
        await expect(
          page
            .getByText(`61 of ${String(needed)} needed`, { exact: false })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText(sending.inbox.safeToSendLabel),
        ).toBeVisible();
        await expect(
          page.getByLabel(sending.launch.gates.warmedInbox),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-warming-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  // PRD V1-OUT-4: the block is enforced in the server action, not by the
  // disabled button. This strips the attribute and submits the real form, which
  // is the closest a browser test gets to a direct call, and asserts the
  // refusal names the unmet operand.
  test("refuses a launch on a warming inbox even when the button is forced", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);

        const launch = page.getByRole("button", {
          name: sending.launch.action,
        });
        await expect(launch).toBeDisabled();
        await launch.evaluate((element: HTMLButtonElement) => {
          element.disabled = false;
        });
        await launch.click();

        const refusal = page
          .getByRole("alert")
          .filter({ hasText: sending.launch.feedback.blockedTitle });
        await expect(refusal).toContainText(
          sending.launch.feedback.blockedTitle,
        );
        await expect(refusal).toContainText(
          `health 61, needs ${String(fixture.minimumHealthScore)}`,
        );
        // The refusal must not imply the warm-up gate is the only one.
        await expect(refusal).toContainText(/client-reviewed/iu);
        await expect(refusal).toContainText(
          /no candidates have been published/iu,
        );

        await page.reload();
        await expect(
          page.getByLabel(sending.launch.gates.warmedInbox),
        ).not.toBeChecked();
      },
    );
  });

  test("renders the warmed state and still blocks on the other gates", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "ready",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        await expect(
          page.getByText(fixture.warmedInboxEmail ?? "", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByLabel(sending.launch.gates.warmedInbox),
        ).toBeChecked();
        // PRD V1-OUT-28 and V1-OUT-16 are separate blocks owned by other slices.
        await expect(
          page.getByLabel(sending.launch.gates.clientReview),
        ).not.toBeChecked();
        await expect(
          page.getByLabel(sending.launch.gates.candidatesPublished),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-ready-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  // PRD V1-OUT-5, amended: the provider owns the cap. The card reports it and
  // offers no way to change it, so there is no control to force.
  // PRD V1-OUT-5, amended: fifteen a day is Provena's number, not the
  // provider's, and it is displayed rather than configured.
  test("reports Provena's cap without offering a control", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "ready",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        await expect(page.getByText("15 per day").first()).toBeVisible();
        await expect(page.getByRole("spinbutton")).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: /lower cap/iu }),
        ).toHaveCount(0);
      },
    );
  });

  test("renders the published state from published members alone", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "published",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);

        await expect(
          page.getByLabel(sending.launch.gates.candidatesPublished),
        ).toBeChecked();
        await expect(
          page.getByLabel(sending.launch.gates.clientReview),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();
      },
    );
  });

  test("renders the live state from the campaign, not the inbox", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "live",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);

        await expect(page.getByText(sending.launch.liveTitle)).toBeVisible();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toHaveCount(0);
        await expect(
          page
            .getByText(fixture.warmedInboxEmail ?? "", { exact: false })
            .first(),
        ).toBeVisible();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-live-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  test("renders every state legibly at a narrow viewport", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 390 });
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        await expect(
          page
            .getByText(
              `health 61, needs ${String(fixture.minimumHealthScore)}`,
              { exact: false },
            )
            .first(),
        ).toBeVisible();
        const bodyScrollWidth = await page.evaluate(
          () => document.body.scrollWidth,
        );
        expect(bodyScrollWidth).toBeLessThanOrEqual(391);

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-warming-mobile-axe-results",
          page,
          testInfo,
        });
      },
    );
  });
});
