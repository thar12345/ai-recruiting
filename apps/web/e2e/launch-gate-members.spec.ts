import { expect } from "@playwright/test";
import { createTranslator } from "next-intl";
import type { CampaignMembershipStatus } from "@provena/domain";

import messages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  createOutreachFixture,
  markSequenceClientReviewed,
  readCampaignExecutionState,
} from "./outreach-fixture";

const launch = messages.Product.Outreach.sending.launch;
const sendingFeedback = messages.Product.Outreach.sending.feedback;
const gateMessage = createTranslator({ locale: "en", messages: launch.gates });
const cases: readonly Readonly<{
  title: string;
  statuses: readonly CampaignMembershipStatus[];
  detail: string;
  eligible: boolean;
}>[] = [
  {
    title: "nothing published",
    statuses: [],
    detail: "No candidates published yet",
    eligible: false,
  },
  {
    title: "pending only",
    statuses: ["pending_enrichment", "pending_enrichment"],
    detail: "2 still finding an email",
    eligible: false,
  },
  {
    title: "LinkedIn only",
    statuses: ["linkedin_only"],
    detail: gateMessage("noneEligibleWithLinkedIn", {
      count: 1,
      linkedinCount: 1,
    }),
    eligible: false,
  },
  {
    title: "blocked with a retained verified email",
    statuses: ["blocked"],
    detail: "1 published, none eligible for email",
    eligible: false,
  },
  {
    title: "enrolled only",
    statuses: ["enrolled"],
    detail: "1 published, none eligible for email",
    eligible: false,
  },
  {
    title: "completed only",
    statuses: ["completed"],
    detail: "1 published, none eligible for email",
    eligible: false,
  },
  {
    title: "blocked with a LinkedIn-only subset",
    statuses: ["blocked", "blocked", "linkedin_only"],
    detail: gateMessage("noneEligibleWithLinkedIn", {
      count: 3,
      linkedinCount: 1,
    }),
    eligible: false,
  },
  {
    title: "one eligible",
    statuses: ["email_eligible"],
    detail: "1 with a verified email",
    eligible: true,
  },
  {
    title: "mixed with one eligible",
    statuses: [
      "pending_enrichment",
      "linkedin_only",
      "blocked",
      "email_eligible",
      "enrolled",
      "completed",
    ],
    detail: "1 with a verified email",
    eligible: true,
  },
];

for (const scenario of cases) {
  test(`the verified-email Launch gate agrees with stored ${scenario.title}`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      {
        approveRoleBrain: true,
        memberStatuses: scenario.statuses,
      },
    );
    await markSequenceClientReviewed(
      fixture.roleId,
      syntheticSession.ids.memberId,
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const gates = page.getByRole("group", {
      name: launch.gatesLegend,
      exact: true,
    });
    await expect(
      gates.getByText(scenario.detail, { exact: true }),
    ).toBeVisible();
    await expect(gates).not.toContainText(/heyreach|export/iu);
    await expect(
      gates.getByRole("checkbox", {
        name: launch.gates.warmedInbox,
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      gates.getByRole("checkbox", {
        name: launch.gates.clientReview,
        exact: true,
      }),
    ).toBeChecked();
    const memberGate = gates.getByRole("checkbox", {
      name: launch.gates.candidatesPublished,
      exact: true,
    });
    const button = page.getByRole("button", {
      name: launch.action,
      exact: true,
    });
    await expectNoAccessibilityViolations({
      attachmentName: `launch-${scenario.title}-axe`,
      page,
      testInfo,
    });

    if (scenario.eligible) {
      await expect(memberGate).toBeChecked();
    } else {
      await expect(memberGate).not.toBeChecked();
    }

    await expect(button).toBeDisabled();
    await expect(
      page.getByText(launch.runtimeUnavailableDescription, { exact: true }),
    ).toBeVisible();
    const before = await readCampaignExecutionState(fixture.roleId);

    // Force the existing form to prove that the Server Action, rather than
    // disabled presentation alone, refuses every launch while the matching
    // release runtime is absent.
    await button.evaluate((element: HTMLButtonElement) => {
      element.disabled = false;
    });
    await button.click();
    await expect(
      page.getByRole("alert").filter({ hasText: sendingFeedback.unavailable }),
    ).toContainText(sendingFeedback.unavailable);
    expect(await readCampaignExecutionState(fixture.roleId)).toEqual(before);

    await page.reload();
    await expect(gates).not.toContainText(/heyreach|export/iu);
    await expect(
      gates.getByText(scenario.detail, { exact: true }),
    ).toBeVisible();
    await expect(button).toBeDisabled();
    expect(await readCampaignExecutionState(fixture.roleId)).toEqual(before);
    expect(before).toEqual({ status: "draft", transitionCount: 0 });
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`keeps the full no-eligible-email explanation readable in ${colorScheme}`, async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
      { approveRoleBrain: true, memberStatuses: ["linkedin_only"] },
    );
    await markSequenceClientReviewed(
      fixture.roleId,
      syntheticSession.ids.memberId,
    );
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const gates = page.getByRole("group", {
      name: launch.gatesLegend,
      exact: true,
    });
    const detail = gates.getByText(
      gateMessage("noneEligibleWithLinkedIn", { count: 1, linkedinCount: 1 }),
      { exact: true },
    );
    await expect(detail).toBeVisible();
    await expect(gates).not.toContainText(/heyreach|export/iu);
    await expect(
      gates.getByRole("checkbox", {
        name: launch.gates.sendingApproval,
        exact: true,
      }),
    ).not.toBeChecked();
    await expect(
      gates.getByText(launch.gates.approvalMissing, { exact: true }),
    ).toBeVisible();

    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const textScale of [1, 2]) {
        await page.evaluate((scale) => {
          document.documentElement.style.fontSize = `${String(scale * 100)}%`;
        }, textScale);
        await detail.scrollIntoViewIfNeeded();
        const evidenceName = `launch-gates-${colorScheme}-${String(width)}-text-${String(textScale * 100)}`;
        await expect
          .poll(
            async () =>
              gates.evaluate((element) => {
                const rectangle = element.getBoundingClientRect();
                const badges = [
                  ...element.querySelectorAll<HTMLElement>(
                    '[data-slot="badge"]',
                  ),
                ];
                return {
                  badgeCount: badges.length,
                  contained:
                    rectangle.left >= 0 &&
                    rectangle.right <= document.documentElement.clientWidth,
                  clipped: badges.filter((badge) => {
                    const bounds = badge.getBoundingClientRect();
                    return (
                      bounds.left < rectangle.left ||
                      bounds.right > rectangle.right ||
                      badge.scrollWidth > badge.clientWidth + 1 ||
                      badge.scrollHeight > badge.clientHeight + 1
                    );
                  }).length,
                };
              }),
            { message: evidenceName },
          )
          .toEqual({ badgeCount: 4, contained: true, clipped: 0 });
        await expect(detail).toBeInViewport();
        await testInfo.attach(evidenceName, {
          body: await gates.screenshot({
            path: testInfo.outputPath(`${evidenceName}.png`),
          }),
          contentType: "image/png",
        });
      }
    }
    await expect(
      page.getByRole("button", { name: launch.action, exact: true }),
    ).toBeDisabled();
  });
}
