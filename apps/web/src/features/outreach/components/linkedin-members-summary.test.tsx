import { screen } from "@testing-library/react";
import { linkedInMemberHolds, linkedInMemberStages } from "@provena/domain";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";
import type { LinkedInMembersSummaryView } from "../linkedin-member-view";
import {
  LinkedInMembersSummary,
  LinkedInSenderIncidentProvider,
  type LinkedInSenderIncidentLink,
} from "./linkedin-members-summary";

const copy = englishMessages.Product.Outreach.members.linkedin;
const roleId = "00000000-0000-4000-8000-000000000401";
const senderAccountId = "00000000-0000-4000-8000-000000000601";
const incident: LinkedInSenderIncidentLink = {
  roleId,
  senderAccountId,
  senderFullName: "Jane Hiring",
};

function summary(senderUnavailable: number): LinkedInMembersSummaryView {
  return {
    status: "available",
    summary: {
      totalMembers: 3,
      pendingCount: 0,
      stageCounts: Object.fromEntries(
        linkedInMemberStages.map((stage) => [
          stage,
          stage === "queued" ? 3 : 0,
        ]),
      ) as Record<(typeof linkedInMemberStages)[number], number>,
      holdCounts: Object.fromEntries(
        linkedInMemberHolds.map((hold) => [
          hold,
          hold === "sender_unavailable"
            ? senderUnavailable
            : hold === "paused"
              ? 1
              : 0,
        ]),
      ) as Record<(typeof linkedInMemberHolds)[number], number>,
    },
  };
}

const linkName = "Reconnect Jane Hiring’s LinkedIn account";

describe("LinkedInMembersSummary sender incident link", () => {
  it("points a sender-unavailable hold at the reconnection setup", () => {
    renderWithIntl(
      <LinkedInSenderIncidentProvider incident={incident}>
        <LinkedInMembersSummary data={summary(2)} />
      </LinkedInSenderIncidentProvider>,
    );
    expect(screen.getByText(copy.holdTitle)).toBeVisible();
    expect(screen.getByRole("link", { name: linkName })).toHaveAttribute(
      "href",
      `/roles/${roleId}/outreach?linkedinReconnect=${senderAccountId}#linkedin-setup`,
    );
  });

  it("offers no link without a sender-unavailable hold", () => {
    renderWithIntl(
      <LinkedInSenderIncidentProvider incident={incident}>
        <LinkedInMembersSummary data={summary(0)} />
      </LinkedInSenderIncidentProvider>,
    );
    expect(screen.queryByRole("link", { name: linkName })).toBeNull();
  });

  it("offers no link when no incident is known", () => {
    renderWithIntl(
      <LinkedInSenderIncidentProvider incident={null}>
        <LinkedInMembersSummary data={summary(2)} />
      </LinkedInSenderIncidentProvider>,
    );
    expect(
      screen.getByText(copy.holds.sender_unavailable, { exact: false }),
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
