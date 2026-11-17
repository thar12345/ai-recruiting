import { expect, type Locator, type Page } from "@playwright/test";
import { createTranslator } from "next-intl";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  outreachTab,
  roleOverview,
  waitForLandmark,
  workspaceMain,
} from "./landmarks";
import { sequenceCard } from "./outreach-page";
import {
  countMailboxIntents,
  countSetupIntents,
  createOutreachFixture,
  readCampaignExecutionState,
  readCampaignControlFootprint,
  setSyntheticProviderPauseEvidence,
  type OutreachFixture,
  type OutreachFixtureState,
} from "./outreach-fixture";

const sending = englishMessages.Product.Outreach.sending;
const sendingMessage = createTranslator({ locale: "en", messages: sending });
const sendingFeedback = sending.feedback;
const clientMailbox = englishMessages.Product.Outreach.clientMailbox;
const register = englishMessages.Product.Company.infrastructure;

/**
 * PRD V1-SCR-10 and V1-OUT-4/26/27. One route, decided by rows. Every case
 * here changes only data and asserts what the same page then says.
 */

/**
 * A Launch gate row, scoped to the card's own fieldset. The rows are read by
 * their label, and "Client reviewed" is also the label of the Sequence card's
 * attestation checkbox, so a page-wide match is a strict-mode violation rather
 * than a flake — thrown on the first attempt, never retried.
 */
function launchGate(page: Page, name: string): Locator {
  return page
    .getByRole("group", { exact: true, name: sending.launch.gatesLegend })
    .getByRole("checkbox", { exact: true, name });
}

async function withFixture(
  state: OutreachFixtureState,
  memberId: string,
  body: (fixture: OutreachFixture) => Promise<void>,
  options: Parameters<typeof createOutreachFixture>[2] = {},
): Promise<void> {
  await body(await createOutreachFixture(state, memberId, options));
}

/**
 * The setup card collapses once an inbox is warmed, so open it when closed.
 *
 * The tab is waited for first, and everything is read through it: see
 * `landmarks.ts` for why a page-wide text match against a route that is still
 * streaming fails on its first attempt. The label is matched first because a
 * Role can have three mailboxes and each row carries one; this only needs to
 * know that some row is on screen.
 */
async function expandSendingSetup(page: Page): Promise<void> {
  const tab = await waitForLandmark(outreachTab(page));
  const toggle = tab.getByRole("button", { name: sending.toggle });
  await expect(toggle).toBeVisible();
  const detail = tab.getByText(sending.inbox.safeToSendLabel).first();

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
        const tab = await waitForLandmark(outreachTab(page));
        await expect(
          tab.getByText(
            sendingMessage("noDomainDescription", {
              company: fixture.companyName,
            }),
            { exact: true },
          ),
        ).toBeVisible();

        // PRD V1-OUT-4: the gate is shut, and the card says which gates are shut.
        await expect(
          launchGate(page, sending.launch.gates.warmedInbox),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();

        const order = page.getByRole("button", { name: sending.order.trigger });
        await expect(order).toBeEnabled();
        await order.click();

        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const domainField = dialog.getByLabel(sending.order.fields.domain, {
          exact: true,
        });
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
  // state without navigating anywhere. The browser suite runs the web app
  // alone, so the workflows app's internal route is unreachable: the domain
  // check and the order simulation both answer unverified, and that must let
  // the order through with a note rather than block it.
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

        const dialog = page.getByRole("dialog");
        const at = (key: string) =>
          dialog.getByLabel(key, { exact: true }).first();

        // Leaving the domain field asks the workflows app once; with nothing
        // listening the badge says the domain is not confirmed and the field
        // is not marked invalid.
        const domainField = at(sending.order.fields.domain);
        await domainField.focus();
        await domainField.press("Tab");
        const availability = dialog.getByRole("status").filter({
          hasText: sending.order.availability.unverified,
        });
        await expect(availability).toBeVisible();
        await expect(
          dialog.getByText(sending.order.availability.unverifiedDescription),
        ).toBeVisible();
        await expect(domainField).toHaveAttribute("aria-invalid", "false");

        // Every mailbox is a person, so setup cannot proceed on the domain
        // alone: an address, both names and a title are all required.
        await at(sending.order.fields.localPartLabel).fill("sarah");
        await at(sending.order.fields.firstName).fill("Sarah");
        await at(sending.order.fields.lastName).fill("Chen");
        await at(sending.order.fields.titleLabel).fill("Head of Talent");
        await at(sending.order.fields.forwardingDomain).fill(
          "client.example.test",
        );

        await page.getByRole("button", { name: sending.order.confirm }).click();

        // The card re-renders into the ordered state, which closes the dialog,
        // and carries the note that the unverified simulation left behind.
        await expect(page.getByText(/Sending domain/u)).toBeVisible();
        await expect(
          page.getByText(sending.order.availability.confirmedAtOrder),
        ).toBeVisible();
        expect(externalRequests).toEqual([]);
        expect(await countSetupIntents(fixture.companyId)).toBe(1);

        await expandSendingSetup(page);
        // The From name is the two names the CPL typed, composed here rather
        // than stored as one string, and the title reads beside it.
        await expect(
          page
            .getByText("Sarah Chen · Head of Talent", { exact: true })
            .first(),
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
            .getByText(sendingMessage("inbox.capValue", { count: 150 }))
            .first(),
        ).toBeVisible();
      },
    );
  });

  // PRO-38: the CPL who is certain about the name types it and goes straight
  // for the button, so that press is what leaves the domain field and starts
  // the availability check. The order has to be recorded on that press: the
  // sibling case above tabs out first, which is exactly the habit that hid
  // this. Nothing here waits for a verdict or clicks anywhere in between.
  test("records an order confirmed straight from the domain field", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "no_domain",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        expect(await countSetupIntents(fixture.companyId)).toBe(0);

        await page.getByRole("button", { name: sending.order.trigger }).click();

        const dialog = page.getByRole("dialog");
        const at = (key: string) =>
          dialog.getByLabel(key, { exact: true }).first();

        // The person is described first so the domain field is the last thing
        // touched and keeps focus until the confirm press takes it away.
        await at(sending.order.fields.localPartLabel).fill("sarah");
        await at(sending.order.fields.firstName).fill("Sarah");
        await at(sending.order.fields.lastName).fill("Chen");
        await at(sending.order.fields.titleLabel).fill("Head of Talent");
        await at(sending.order.fields.forwardingDomain).fill(
          "client.example.test",
        );

        const domainField = at(sending.order.fields.domain);
        // A different lookalike from the proposal, kept unique to this fixture
        // so the order cannot collide with another test's claimed name.
        const typedDomain = (await domainField.inputValue()).replace(
          "careers.",
          "recruiting.",
        );
        await domainField.fill(typedDomain);
        await expect(domainField).toBeFocused();

        await page.getByRole("button", { name: sending.order.confirm }).click();

        // The card re-renders into the ordered state on the name that was
        // typed, and exactly one order was recorded.
        await expect(
          page.getByText(`Sending domain · ${typedDomain}`),
        ).toBeVisible();
        expect(await countSetupIntents(fixture.companyId)).toBe(1);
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

        const tab = await waitForLandmark(outreachTab(page));
        await expect(
          tab.getByText(`Sending domain · ${fixture.domainName ?? ""}`),
        ).toBeVisible();
        await expandSendingSetup(page);
        await expect(
          tab.getByText("Mike Delgado · Recruiting Lead", { exact: true }),
        ).toBeVisible();
        const needed = fixture.minimumHealthScore;
        await expect(
          tab.getByText(`health 61, needs ${String(needed)}`, { exact: false }),
        ).toBeVisible();
        await expect(
          tab.getByText(`61 of ${String(needed)} needed`, { exact: false }),
        ).toBeVisible();
        await expect(
          tab.getByText(sending.inbox.safeToSendLabel),
        ).toBeVisible();
        await expect(
          launchGate(page, sending.launch.gates.warmedInbox),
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

  // The absent release runtime takes precedence over every preparation gate.
  // Stripping the disabled attribute still reaches the Server Action, which
  // must leave the campaign and provider-transition ledger untouched.
  test("refuses a launch on a warming inbox while execution is unavailable", async ({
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
        const before = await readCampaignExecutionState(fixture.roleId);
        await launch.evaluate((element: HTMLButtonElement) => {
          element.disabled = false;
        });
        await launch.click();

        const refusal = page
          .getByRole("alert")
          .filter({ hasText: sendingFeedback.unavailable });
        await expect(refusal).toContainText(sendingFeedback.unavailable);
        expect(await readCampaignExecutionState(fixture.roleId)).toEqual(
          before,
        );

        await page.reload();
        await expect(
          launchGate(page, sending.launch.gates.warmedInbox),
        ).not.toBeChecked();
        expect(await readCampaignExecutionState(fixture.roleId)).toEqual(
          before,
        );
        expect(before).toEqual({ status: "draft", transitionCount: 0 });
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
        const tab = await waitForLandmark(outreachTab(page));
        const summary = tab.getByText(
          sendingMessage("summary.ready", { count: 1, capacity: 150 }),
          { exact: true },
        );
        await expect(summary).toBeVisible();

        const campaignMailbox = page
          .getByRole("listitem")
          .filter({ hasText: sending.inbox.campaignInbox });
        await expect(
          campaignMailbox.getByText(fixture.warmedInboxEmail ?? "", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          campaignMailbox.getByText(
            sendingMessage("inbox.capRamping", { to: 150 }),
            {
              exact: true,
            },
          ),
        ).toBeVisible();
        await expect(
          launchGate(page, sending.launch.gates.warmedInbox),
        ).toBeChecked();
        // PRD V1-OUT-28 and V1-OUT-16 are separate blocks owned by other slices.
        await expect(
          launchGate(page, sending.launch.gates.clientReview),
        ).not.toBeChecked();
        await expect(
          launchGate(page, sending.launch.gates.candidatesPublished),
        ).not.toBeChecked();
        await expect(
          page.getByRole("button", { name: sending.launch.action }),
        ).toBeDisabled();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-ready-axe-results",
          page,
          testInfo,
        });
        await testInfo.attach("synthetic-warm-up-eligibility-desktop", {
          contentType: "image/png",
          body: await summary.locator("..").screenshot(),
        });
        await testInfo.attach("synthetic-ready-mailbox-ramp-desktop", {
          contentType: "image/png",
          body: await campaignMailbox.screenshot(),
        });
        await page.setViewportSize({ height: 900, width: 390 });
        await expect(summary).toBeVisible();
        expect(
          await page.evaluate(() => document.body.scrollWidth),
        ).toBeLessThanOrEqual(391);
        await testInfo.attach("synthetic-warm-up-eligibility-mobile", {
          contentType: "image/png",
          body: await summary.locator("..").screenshot(),
        });
        await testInfo.attach("synthetic-ready-mailbox-ramp-mobile", {
          contentType: "image/png",
          body: await campaignMailbox.screenshot(),
        });

        const checklistCopy = englishMessages.Product.Role.overview.checklist;
        await page.goto(`/roles/${fixture.roleId}`);
        const overview = await waitForLandmark(roleOverview(page));
        const checklist = overview.getByRole("region", {
          name: checklistCopy.title,
        });
        for (const width of [1280, 320]) {
          await page.setViewportSize({ width, height: 900 });
          await expect(
            checklist.getByRole("listitem", {
              name: `${checklistCopy.items.warmedInbox}: ${checklistCopy.complete}`,
            }),
          ).toBeVisible();
          expect(
            await page.evaluate(() => document.body.scrollWidth),
          ).toBeLessThanOrEqual(width);
          await expectNoAccessibilityViolations({
            attachmentName: `role-ready-mailbox-checklist-${width}-axe`,
            page,
            testInfo,
          });
          await testInfo.attach(`role-ready-mailbox-checklist-${width}`, {
            contentType: "image/png",
            body: await checklist.screenshot(),
          });
        }
        await page.reload();
        await waitForLandmark(roleOverview(page));
        await expect(
          checklist.getByRole("listitem", {
            name: `${checklistCopy.items.warmedInbox}: ${checklistCopy.complete}`,
          }),
        ).toBeVisible();
      },
      { approveRoleBrain: true },
    );
  });

  test("reports Provena's cap without offering a control", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "ready",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        const tab = await waitForLandmark(outreachTab(page));
        await expandSendingSetup(page);

        // A Role can have three mailboxes and each states the same cap, so the
        // first row is the one this reads.
        await expect(
          tab
            .getByText(sendingMessage("inbox.capValue", { count: 150 }))
            .first(),
        ).toBeVisible();
        await expect(tab.getByRole("spinbutton")).toHaveCount(0);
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
          launchGate(page, sending.launch.gates.candidatesPublished),
        ).toBeChecked();
        await expect(
          launchGate(page, sending.launch.gates.clientReview),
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

        const tab = await waitForLandmark(outreachTab(page));
        await expect(tab.getByText(sending.launch.liveTitle)).toBeVisible();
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

  test("records a pause with release disabled and keeps resume unavailable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const sequence = englishMessages.Product.Outreach.sequence;
    const fixture = await createOutreachFixture(
      "live",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true },
    );
    const before = await readCampaignControlFootprint(fixture.roleId);
    expect(before).toMatchObject({ status: "launched", transitions: [] });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    await page
      .getByRole("button", { exact: true, name: sequence.toggle })
      .click();
    const card = sequenceCard(page);
    await expect(
      card.getByText(sending.launch.pauseRuntimeUnavailable),
    ).toBeVisible();
    const pause = card.getByRole("button", {
      exact: true,
      name: sequence.live.pause,
    });
    await expect(pause).toBeEnabled();
    await testInfo.attach("pause-available-with-release-disabled", {
      contentType: "image/png",
      body: await card.screenshot({ animations: "disabled" }),
    });
    await pause.click();
    await expect(
      page.getByText(sending.launch.paused.pendingTitle, { exact: true }),
    ).toBeVisible();
    const paused = await readCampaignControlFootprint(fixture.roleId);
    expect(paused).toEqual({
      ...before,
      status: "paused",
      controlOutboxEvents: before.controlOutboxEvents + 1,
      providers: before.providers.map((provider) => ({
        ...provider,
        desiredGeneration: provider.desiredGeneration + 1,
        desiredState: "paused",
      })),
      transitions: [
        {
          kind: "pause",
          state: "pending",
          step: "pause",
          generation: before.providers[0]!.desiredGeneration + 1,
        },
      ],
    });
    await page.reload();
    await expect(
      page.getByText(sending.launch.paused.pendingTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sending.launch.paused.confirmedTitle, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        exact: true,
        name: sending.launch.resume.action,
      }),
    ).toBeDisabled();
    expect(await readCampaignControlFootprint(fixture.roleId)).toEqual(paused);
    await testInfo.attach("pause-recorded-provider-confirmation-pending", {
      contentType: "image/png",
      body: await page.screenshot({ animations: "disabled" }),
    });
  });

  for (const scenario of [
    {
      evidence: "pausing" as const,
      title: sending.launch.paused.pendingTitle,
      description: sending.launch.paused.pendingDescription,
    },
    {
      evidence: "waiting_for_evidence" as const,
      title: sending.launch.paused.pendingTitle,
      description: sending.launch.paused.pendingDescription,
    },
    {
      evidence: "paused" as const,
      title: sending.launch.paused.confirmedTitle,
      description: sending.launch.paused.confirmedDescription,
    },
  ]) {
    test(`keeps ${scenario.evidence} pause copy bound to provider readback across reload`, async ({
      page,
      syntheticSession,
    }) => {
      await withFixture(
        "live",
        syntheticSession.ids.memberId,
        async (fixture) => {
          await setSyntheticProviderPauseEvidence(
            fixture.roleId,
            scenario.evidence,
          );

          for (const load of ["initial", "reload"] as const) {
            if (load === "initial") {
              await page.goto(`/roles/${fixture.roleId}/outreach`);
            } else {
              await page.reload();
            }
            const tab = await waitForLandmark(outreachTab(page));
            await expect(
              tab.getByText(scenario.title, { exact: true }),
            ).toBeVisible();
            await expect(
              tab.getByText(scenario.description, { exact: true }),
            ).toBeVisible();
            await expect(tab.getByText(/nothing is sending/iu)).toHaveCount(0);
            await expect(tab.getByText(/nothing goes out/iu)).toHaveCount(0);
          }
        },
      );
    });
  }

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

/**
 * The states a provider order adds before warm-up, read from the stored
 * domain status. Each is asserted on the tab and on the Company register, at
 * desktop and at 390px, and never by colour alone: the badge carries an icon
 * and a word, and a failure raises an alert.
 */
type ProvisioningCase = Readonly<{
  badge: string;
  /**
   * What a failed order says once the loader carries its stored reason: the
   * title the split chooses, the reason the register names, and whether the
   * CPL is offered the retire-and-retry control.
   */
  failure?: Readonly<{
    cplFixable: boolean;
    registerReason: string;
    title: string;
  }>;
  registerBadge: string;
  state: OutreachFixtureState;
  summary: string;
}>;

const provisioningCases: readonly ProvisioningCase[] = [
  {
    badge: sending.domain.states.ordering,
    registerBadge: register.states.ordering,
    state: "ordering",
    summary: sending.summary.ordering,
  },
  {
    badge: sending.domain.states.provisioning,
    registerBadge: register.states.provisioning,
    state: "provisioning",
    summary: sending.summary.provisioning,
  },
  // The two failure states differ in the stored code, and the split by who can
  // act follows from it: a domain someone else owns is the CPL's to replace, a
  // payment the provider refused is Provena's to sort out.
  {
    badge: sending.domain.states.orderFailed,
    failure: {
      cplFixable: true,
      registerReason: register.failures.reasons.domainUnavailable,
      title: sending.domain.failures.cplFixableTitle,
    },
    registerBadge: register.states.orderFailed,
    state: "order_failed_cpl",
    summary: sending.summary.needsAttention.replace(
      "{reason}",
      sending.domain.failures.reasons.domainUnavailable,
    ),
  },
  {
    badge: sending.domain.states.orderFailed,
    failure: {
      cplFixable: false,
      registerReason: register.failures.reasons.paymentFailed,
      title: sending.domain.failures.provenaOpsTitle,
    },
    registerBadge: register.states.orderFailed,
    state: "order_failed_ops",
    summary: sending.summary.needsAttention.replace(
      "{reason}",
      sending.domain.failures.reasons.paymentFailed,
    ),
  },
];

async function expectBadgeWithIcon(page: Page, text: string): Promise<void> {
  const badge = page
    .locator("[data-slot='badge']")
    .filter({ hasText: text })
    .first();
  await expect(badge).toBeVisible();
  await expect(badge.locator("svg")).toHaveCount(1);
}

test.describe("outreach provisioning states", () => {
  for (const provisioningCase of provisioningCases) {
    test(`renders the ${provisioningCase.state} state on the tab and the register`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      await withFixture(
        provisioningCase.state,
        syntheticSession.ids.memberId,
        async (fixture) => {
          await page.goto(`/roles/${fixture.roleId}/outreach`);

          const tab = await waitForLandmark(outreachTab(page));
          await expect(
            tab.getByText(`Sending domain · ${fixture.domainName ?? ""}`),
          ).toBeVisible();
          await expectBadgeWithIcon(page, provisioningCase.badge);
          await expect(
            tab.getByText(provisioningCase.summary, { exact: true }),
          ).toBeVisible();
          // A domain the provider has not accepted, or has refused, keeps the
          // launch gate shut and says why on the gate row.
          await expect(
            launchGate(page, sending.launch.gates.warmedInbox),
          ).not.toBeChecked();
          await expect(
            page.getByRole("button", { name: sending.launch.action }),
          ).toBeDisabled();

          // The fixture-backed Sequence and Members cards carry their own
          // notices, so the failure alert is found by its title rather than
          // by being the only alert on the page.
          const failureAlerts = page.getByRole("alert").filter({
            hasText: new RegExp(
              `${sending.domain.failures.cplFixableTitle}|${sending.domain.failures.provenaOpsTitle}`,
              "u",
            ),
          });
          const failure = provisioningCase.failure;
          if (failure === undefined) {
            await expect(failureAlerts).toHaveCount(0);
          } else {
            await expect(failureAlerts).toHaveCount(1);
            await expect(failureAlerts).toContainText(failure.title);
            await expect(failureAlerts.locator("svg")).toHaveCount(1);
            // The control that retires the refused domain is offered only
            // where the CPL is the one who can act.
            await expect(
              page.getByRole("button", { name: sending.retire.trigger }),
            ).toHaveCount(failure.cplFixable ? 1 : 0);
          }

          // The mailbox named at order time is listed with no clock running.
          await expect(
            page
              .getByText("Mike Delgado · Recruiting Lead", { exact: true })
              .first(),
          ).toBeVisible();
          await expect(
            page
              .getByText(sending.inbox.gates.notStarted, { exact: false })
              .first(),
          ).toBeVisible();

          await expectNoAccessibilityViolations({
            attachmentName: `outreach-${provisioningCase.state}-axe-results`,
            page,
            testInfo,
          });

          await page.setViewportSize({ height: 900, width: 390 });
          await expectBadgeWithIcon(page, provisioningCase.badge);
          expect(
            await page.evaluate(() => document.body.scrollWidth),
          ).toBeLessThanOrEqual(391);
          await expectNoAccessibilityViolations({
            attachmentName: `outreach-${provisioningCase.state}-mobile-axe-results`,
            page,
            testInfo,
          });

          // The register reads the same rows in the same vocabulary.
          await page.setViewportSize({ height: 900, width: 1280 });
          await page.goto(`/companies/${fixture.companySlug}`);
          // The register has no landmark of its own, so `main` is the closest
          // scope and the Company's heading is what says the route is live.
          // See `landmarks.ts`.
          await waitForLandmark(
            page.getByRole("heading", { level: 1, name: fixture.companyName }),
          );
          const registerPage = workspaceMain(page);
          await expect(
            registerPage.getByText(fixture.domainName ?? "", { exact: true }),
          ).toBeVisible();
          await expectBadgeWithIcon(page, provisioningCase.registerBadge);
          if (failure !== undefined) {
            await expect(
              registerPage.getByRole("alert").filter({
                hasText: failure.registerReason,
              }),
            ).toBeVisible();
          }
          await expectBadgeWithIcon(page, register.mailboxStatuses.notStarted);

          await expectNoAccessibilityViolations({
            attachmentName: `register-${provisioningCase.state}-axe-results`,
            page,
            testInfo,
          });
          await page.setViewportSize({ height: 900, width: 390 });
          await expectBadgeWithIcon(page, provisioningCase.registerBadge);
          expect(
            await page.evaluate(() => document.body.scrollWidth),
          ).toBeLessThanOrEqual(391);
          await expectNoAccessibilityViolations({
            attachmentName: `register-${provisioningCase.state}-mobile-axe-results`,
            page,
            testInfo,
          });
        },
      );
    });
  }

  // A score is only as current as the report behind it: past the sync window
  // the health row dates the provider's last report instead of letting a
  // stale figure pass for the present.
  test("dates a stale provider report beside the health score", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "warming_stale_sync",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        await expectBadgeWithIcon(page, sending.domain.states.warming);
        await expect(
          page.getByText(/^Warming · first mailbox ready /u),
        ).toBeVisible();
        await expect(
          page.getByText(/last checked 3 hours ago/u).first(),
        ).toBeVisible();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-warming-stale-sync-axe-results",
          page,
          testInfo,
        });
        await page.setViewportSize({ height: 900, width: 390 });
        await expect(
          page.getByText(/last checked 3 hours ago/u).first(),
        ).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: "outreach-warming-stale-sync-mobile-axe-results",
          page,
          testInfo,
        });
      },
    );
  });
});

/**
 * S5.3. A Role that already has its domain can be given a second or third
 * mailbox. The control is on the sending card, the confirmation records one
 * mailbox and one intent, and the ceiling is the same three the database
 * enforces.
 */
test.describe("adding a mailbox to an ordered domain", () => {
  async function fillMailbox(
    page: Page,
    person: Readonly<{
      firstName: string;
      lastName: string;
      localPart: string;
      title: string;
    }>,
  ): Promise<void> {
    const dialog = await waitForLandmark(
      page.getByRole("dialog", { name: sending.addMailbox.title, exact: true }),
    );
    await dialog
      .getByRole("button", {
        name: clientMailbox.options.provisioned,
        exact: true,
      })
      .click();
    const at = (key: string) =>
      dialog.getByRole("textbox", { exact: true, name: key });
    // The chooser hands focus to a new dialog on the next animation frame.
    // Let that initial focus settle before typing can move to another field.
    await expect(at(sending.order.fields.localPartLabel)).toBeFocused();
    await at(sending.order.fields.localPartLabel).fill(person.localPart);
    await at(sending.order.fields.firstName).fill(person.firstName);
    await at(sending.order.fields.lastName).fill(person.lastName);
    await at(sending.order.fields.titleLabel).fill(person.title);
    await expect(at(sending.order.fields.localPartLabel)).toHaveValue(
      person.localPart,
    );
    await expect(at(sending.order.fields.firstName)).toHaveValue(
      person.firstName,
    );
    await expect(at(sending.order.fields.lastName)).toHaveValue(
      person.lastName,
    );
    await expect(at(sending.order.fields.titleLabel)).toHaveValue(person.title);
  }

  test("records a second mailbox as not started without contacting a provider", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        const externalRequests: string[] = [];
        await page.route("**/*", async (route) => {
          const url = route.request().url();
          if (!url.startsWith("http://127.0.0.1:")) externalRequests.push(url);
          await route.continue();
        });

        await page.goto(`/roles/${fixture.roleId}/outreach`);
        expect(await countMailboxIntents(fixture.companyId)).toBe(0);

        await page
          .getByRole("button", { name: sending.addMailbox.trigger })
          .click();
        await fillMailbox(page, {
          firstName: "Ana",
          lastName: "Diaz",
          localPart: "ana",
          title: "Recruiting Lead",
        });
        await page
          .getByRole("button", { name: sending.addMailbox.confirm })
          .click();

        const confirmation = page
          .getByRole("status")
          .filter({ hasText: /Mailbox recorded/u });
        await expect(confirmation).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(externalRequests).toEqual([]);
        expect(await countMailboxIntents(fixture.companyId)).toBe(1);
        // The domain's own intent is untouched: adding a mailbox is a
        // different order from setting the Role up.
        expect(await countSetupIntents(fixture.companyId)).toBe(0);

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-add-mailbox-axe-results",
          page,
          testInfo,
        });
        await page.setViewportSize({ height: 900, width: 390 });
        await expect(confirmation).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: "outreach-add-mailbox-mobile-axe-results",
          page,
          testInfo,
        });

        await page.setViewportSize({ height: 900, width: 1280 });
        await expandSendingSetup(page);
        await expect(
          page.getByText(`ana@${fixture.domainName ?? ""}`).first(),
        ).toBeVisible();
        await expect(
          page.getByText("Ana Diaz · Recruiting Lead", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page.getByText(sending.inbox.statuses.notStarted).first(),
        ).toBeVisible();
      },
    );
  });

  // A refusal the database names about the address is shown on the address and
  // nowhere else, and focus moves there so it is announced at all: the field
  // description is read when the input takes focus, not when the form returns.
  test("shows a taken address on the field alone and moves focus to it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await page
          .getByRole("button", { name: sending.addMailbox.trigger })
          .click();
        // `mike` is the mailbox the fixture already put on this domain.
        await fillMailbox(page, {
          firstName: "Ana",
          lastName: "Diaz",
          localPart: "mike",
          title: "Recruiting Lead",
        });
        await page
          .getByRole("button", { name: sending.addMailbox.confirm })
          .click();

        const dialog = page.getByRole("dialog");
        await expect(
          dialog.getByText(sending.addMailbox.fields.localPartTaken),
        ).toBeVisible();
        await expect(dialog.getByRole("alert")).toHaveCount(0);
        await expect(
          dialog.getByLabel(sending.order.fields.localPartLabel, {
            exact: true,
          }),
        ).toBeFocused();
        expect(await countMailboxIntents(fixture.companyId)).toBe(0);

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-add-mailbox-refused-axe-results",
          page,
          testInfo,
        });
        await page.setViewportSize({ height: 900, width: 390 });
        await expect(
          dialog.getByText(sending.addMailbox.fields.localPartTaken),
        ).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: "outreach-add-mailbox-refused-mobile-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  // The provisioned ceiling is three; existing company emails remain available
  // through the same chooser after the ready fixture's third mailbox is ordered.
  test("stops offering provisioned orders once the Role holds three mailboxes", async ({
    page,
    syntheticSession,
  }) => {
    await withFixture(
      "ready",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);

        const trigger = page.getByRole("button", {
          name: sending.addMailbox.trigger,
        });
        await expect(trigger).toBeVisible();
        await trigger.click();
        await fillMailbox(page, {
          firstName: "Ana",
          lastName: "Diaz",
          localPart: "ana",
          title: "Recruiting Lead",
        });
        await page
          .getByRole("button", { name: sending.addMailbox.confirm })
          .click();

        await expect(
          page.getByRole("status").filter({ hasText: /Mailbox recorded/u }),
        ).toBeVisible();

        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(trigger).toBeEnabled();
        await trigger.click();
        const options = await waitForLandmark(
          page.getByRole("dialog", {
            name: sending.addMailbox.title,
            exact: true,
          }),
        );
        await expect(
          options.getByRole("button", {
            name: clientMailbox.options.provisioned,
            exact: true,
          }),
        ).toBeDisabled();
        await expect(
          options.getByRole("button", {
            name: clientMailbox.options.connect,
            exact: true,
          }),
        ).toBeEnabled();
        await expect(
          options.getByRole("button", {
            name: clientMailbox.options.available,
            exact: true,
          }),
        ).toBeEnabled();
        expect(await countMailboxIntents(fixture.companyId)).toBe(1);
      },
    );
  });
});

test.describe("correcting a mailbox and replacing a refused domain", () => {
  // PRD V1-OUT-3. Until a mailbox has sent, the person behind it is a draft a
  // CPL may correct; the correction is a database write and the warm-up sync
  // carries it to the provider, so nothing here reaches one.
  test("corrects the person an unsent mailbox sends as", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "warming",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        const trigger = page.getByRole("button", {
          name: sending.editMailbox.trigger.replace(
            "{mailbox}",
            fixture.warmingInboxEmail ?? "",
          ),
        });
        await expect(trigger).toBeVisible();
        await trigger.click();

        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const lastName = dialog
          .getByLabel(sending.order.fields.lastName, { exact: true })
          .first();
        await expect(lastName).toHaveValue("Delgado");
        // The title opens with what the mailbox stores, and moves with the
        // names: it is part of the same identity and freezes with them.
        const title = dialog
          .getByLabel(sending.order.fields.titleLabel, { exact: true })
          .first();
        await expect(title).toHaveValue("Recruiting Lead");
        // The address the provider created is shown, never offered.
        await expect(
          dialog.getByLabel(sending.order.fields.localPartLabel, {
            exact: true,
          }),
        ).toHaveCount(0);

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-edit-mailbox-axe-results",
          page,
          testInfo,
        });

        await lastName.fill("Delgado-Reyes");
        await title.fill("Head of Recruiting");
        await dialog
          .getByRole("button", { name: sending.editMailbox.confirm })
          .click();

        await expect(dialog).toHaveCount(0);
        await expandSendingSetup(page);
        await expect(
          page
            .getByText("Mike Delgado-Reyes · Head of Recruiting", {
              exact: true,
            })
            .first(),
        ).toBeVisible();
        // The address is what the provider ordered, so it is untouched.
        await expect(
          page
            .getByText(fixture.warmingInboxEmail ?? "", { exact: true })
            .first(),
        ).toBeVisible();
      },
    );
  });

  // Sent mail is attributed to the mailbox rather than to the name it went out
  // under, so the correction disappears and the reason takes its place.
  test("offers no correction on a mailbox that has sent", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "live",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        await expandSendingSetup(page);

        await expect(
          page.getByRole("button", {
            name: sending.editMailbox.trigger.replace(
              "{mailbox}",
              fixture.warmedInboxEmail ?? "",
            ),
          }),
        ).toHaveCount(0);
        await expect(
          page.getByText(sending.editMailbox.frozenExplanation).first(),
        ).toBeVisible();

        // The second mailbox on the same domain has not sent, so it keeps its
        // correction: the freeze is per mailbox, not per domain.
        await expect(
          page.getByRole("button", {
            name: sending.editMailbox.trigger.replace(
              "{mailbox}",
              fixture.warmingInboxEmail ?? "",
            ),
          }),
        ).toBeVisible();

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-frozen-identity-axe-results",
          page,
          testInfo,
        });

        await page.setViewportSize({ height: 900, width: 390 });
        await expandSendingSetup(page);
        await expect(
          page.getByText(sending.editMailbox.frozenExplanation).first(),
        ).toBeVisible();
        expect(
          await page.evaluate(() => document.body.scrollWidth),
        ).toBeLessThanOrEqual(391);
        await expectNoAccessibilityViolations({
          attachmentName: "outreach-frozen-identity-mobile-axe-results",
          page,
          testInfo,
        });
      },
    );
  });

  // PRD V1-OUT-1. A refused order the CPL can fix is fixed by choosing a
  // different domain: the refused one is retired, its name stays claimed, and
  // the setup dialog reopens with the same people.
  test("retires a refused domain and orders a replacement with the same mailboxes", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    await withFixture(
      "order_failed_cpl",
      syntheticSession.ids.memberId,
      async (fixture) => {
        await page.goto(`/roles/${fixture.roleId}/outreach`);
        expect(await countSetupIntents(fixture.companyId)).toBe(0);

        await page
          .getByRole("button", { name: sending.retire.trigger })
          .click();

        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const at = (key: string) =>
          dialog.getByLabel(key, { exact: true }).first();
        await expect(at(sending.order.fields.localPartLabel)).toHaveValue(
          "mike",
        );
        await expect(at(sending.order.fields.firstName)).toHaveValue("Mike");
        await expect(at(sending.order.fields.lastName)).toHaveValue("Delgado");

        await expectNoAccessibilityViolations({
          attachmentName: "outreach-retire-and-retry-axe-results",
          page,
          testInfo,
        });

        await at(sending.order.fields.forwardingDomain).fill(
          "client.example.test",
        );

        const replacement = `replacement-${fixture.companySlug}.example`;
        const domainField = at(sending.order.fields.domain);
        await domainField.fill(replacement);
        // Leaving the field starts the availability check, which disables the
        // confirm button while it runs. Waiting for the verdict is what the
        // CPL does too; clicking into the blur would land on a disabled button.
        await domainField.press("Tab");
        await expect(
          dialog.getByRole("status").filter({
            hasText: sending.order.availability.unverified,
          }),
        ).toBeVisible();

        await dialog
          .getByRole("button", { name: sending.order.confirm })
          .click();

        await expect(
          page.getByText(`Sending domain · ${replacement}`),
        ).toBeVisible();
        await expectBadgeWithIcon(page, sending.domain.states.ordering);
        await expandSendingSetup(page);
        await expect(
          page
            .getByText("Mike Delgado · Recruiting Lead", { exact: true })
            .first(),
        ).toBeVisible();
        await expect(
          page.getByText(`mike@${replacement}`, { exact: true }).first(),
        ).toBeVisible();
        // The replacement is one order, and the retirement appended none.
        expect(await countSetupIntents(fixture.companyId)).toBe(1);

        await page.setViewportSize({ height: 900, width: 390 });
        await expectBadgeWithIcon(page, sending.domain.states.ordering);
        expect(
          await page.evaluate(() => document.body.scrollWidth),
        ).toBeLessThanOrEqual(391);
        await expectNoAccessibilityViolations({
          attachmentName: "outreach-replacement-domain-mobile-axe-results",
          page,
          testInfo,
        });
      },
    );
  });
});
