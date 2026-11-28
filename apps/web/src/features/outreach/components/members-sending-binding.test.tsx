vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/role/outreach",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));

import {
  memberFixture,
  membersNow,
  membersSnapshot,
  sendingEnrollmentFixture,
  sendingFacetRowFixture,
  sendingFacetsFixture,
} from "@/test/members-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import { linkedInSnapshot } from "@/test/linkedin-members-fixture";
import { toMembersView } from "../members-view-model";
import { MembersTable } from "./members-table";
import englishMessages from "../../../../messages/en.json";

const unavailablePool = { outcome: "unavailable" } as const;
const membership = memberFixture(1, { status: "enrolled" });
const hold = (
  index: number,
  cause:
    | "mailbox_unusable"
    | "mailbox_health"
    | "manual"
    | "reply_ownership_ambiguous",
) => ({
  holdId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  cause: { kind: "known" as const, value: cause },
  appliedAt: "2026-09-10T10:00:00.000Z",
});

function view(
  enrollment = sendingEnrollmentFixture(),
  campaignStatus: "launched" | "paused" = "launched",
) {
  const row = sendingFacetRowFixture(membership.membershipId, {
    campaignPaused: campaignStatus === "paused",
    enrollment,
  });
  const sending = sendingFacetsFixture([row]);
  const snapshot = membersSnapshot([membership], {
    sending: { kind: "available", value: sending },
  });
  return toMembersView(
    { ...snapshot, base: { ...snapshot.base, campaignStatus } },
    unavailablePool,
    membersNow,
    null,
    sending,
  );
}

describe("PUB-11 Sending row binding", () => {
  it.each([
    ["requested", "Processing reply"],
    ["awaiting_content", "Processing reply"],
    ["failed", "Reply needs review"],
    ["not_enabled", "Reply needs review"],
    ["labelled", "Replied"],
  ] as const)(
    "distinguishes %s from a classified reply without offering Resume",
    (classificationState, label) => {
      renderWithIntl(
        <MembersTable
          view={view(
            sendingEnrollmentFixture({
              state: { kind: "known", value: "replied" },
              reply: {
                messageId: "00000000-0000-4000-8000-000000000900",
                matchStatus: { kind: "known", value: "matched" },
                triageStatus: { kind: "known", value: "unread" },
                handoffState: { kind: "known", value: "accepted" },
                classificationState: {
                  kind: "known",
                  value: classificationState,
                },
                receivedAt: "2026-09-10T11:30:00.000Z",
              },
            }),
          )}
        />,
      );
      const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
      expect(within(row).getByText(label)).toBeVisible();
      if (classificationState !== "labelled")
        expect(within(row).queryByText("Replied")).toBeNull();
      expect(within(row).queryByRole("button", { name: "Resume" })).toBeNull();
    },
  );

  it.each([true, false])(
    "renders the reply review hold and gates Resume (%s)",
    (reviewPending) => {
      renderWithIntl(
        <MembersTable
          view={view(
            sendingEnrollmentFixture({
              state: { kind: "known", value: "paused" },
              activeHolds: [
                { ...hold(1, "reply_ownership_ambiguous"), reviewPending },
              ],
            }),
          )}
        />,
      );
      const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
      expect(row).toHaveTextContent(
        reviewPending
          ? "Review it in Triage before resuming follow-ups."
          : "Follow-ups remain paused until you resume them.",
      );
      if (reviewPending)
        expect(
          within(row).queryByRole("button", { name: "Resume" }),
        ).toBeNull();
      else
        expect(
          within(row).getByRole("button", { name: "Resume" }),
        ).toBeEnabled();
    },
  );

  it("renders exact active progress with Stop and no invented next date", () => {
    renderWithIntl(<MembersTable view={view()} />);
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(within(row).getByText("In sequence")).toBeVisible();
    expect(
      within(row).getAllByText("Step 2 of 3 · from sender@synthetic.example")
        .length,
    ).toBeGreaterThan(0);
    expect(within(row).getByRole("button", { name: "Stop" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: "Resume" })).toBeNull();
    expect(row).not.toHaveTextContent(/next:/iu);
  });

  it("mounts no per-member actions while the Role campaign is paused", () => {
    renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({ campaignPaused: true }),
          "paused",
        )}
      />,
    );
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(row).toHaveTextContent("Paused with the campaign");
    expect(within(row).queryByRole("button", { name: "Stop" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Resume" })).toBeNull();
  });

  it("offers exact unavailable-mailbox recovery and keeps Reassign explicitly non-mutating", () => {
    renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [hold(1, "mailbox_unusable")],
          }),
        )}
      />,
    );
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(within(row).getByText("Waiting")).toBeVisible();
    expect(within(row).getByRole("button", { name: "Resume" })).toBeVisible();
    expect(within(row).getByRole("button", { name: "Stop" })).toBeVisible();
    fireEvent.click(within(row).getByRole("button", { name: "Reassign" }));
    const dialog = screen.getByRole("dialog", {
      name: "Move Synthetic candidate 1 to another mailbox",
    });
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Reassign is not available yet. Nothing has been changed.",
    );
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Move and resume" }),
    ).toBeNull();
    expect(dialog).not.toHaveTextContent(/has received \d+ of \d+ emails/u);
  });

  it.each([1, 2])(
    "does not infer a received count from last-proven position %s in unavailable Reassign",
    (stepPosition) => {
      // Position 1 deliberately cannot distinguish no sends from the first
      // confirmed send. Later positions are not a delivered-email count either.
      renderWithIntl(
        <MembersTable
          view={view(
            sendingEnrollmentFixture({
              state: { kind: "known", value: "paused" },
              activeHolds: [hold(1, "mailbox_unusable")],
              stepPosition,
            }),
          )}
        />,
      );
      const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
      fireEvent.click(within(row).getByRole("button", { name: "Reassign" }));
      const dialog = screen.getByRole("dialog", {
        name: "Move Synthetic candidate 1 to another mailbox",
      });
      expect(dialog).toHaveTextContent("sender@synthetic.example");
      expect(dialog).not.toHaveTextContent(/has received|\d+ of \d+ emails/u);
      expect(within(dialog).getByRole("status")).toHaveTextContent(
        "Reassign is not available yet. Nothing has been changed.",
      );
      expect(within(dialog).queryByRole("radio")).toBeNull();
      expect(
        within(dialog).queryByRole("button", { name: "Move and resume" }),
      ).toBeNull();
    },
  );

  it("keeps health recovery at mailbox level and exposes multiple holds", () => {
    const rendered = renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [hold(1, "mailbox_health")],
          }),
        )}
      />,
    );
    let row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(within(row).getByRole("button", { name: "Stop" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: "Resume" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Reassign" })).toBeNull();

    rendered.rerender(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [hold(1, "mailbox_unusable"), hold(2, "manual")],
          }),
        )}
      />,
    );
    row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(row).toHaveTextContent("2 active holds apply");
    expect(
      within(row).getByRole("button", { name: "Resume" }),
    ).toHaveAccessibleDescription(
      "Another hold still prevents this candidate from sending.",
    );
    expect(within(row).queryByRole("button", { name: "Reassign" })).toBeNull();
  });

  it("shows persisted reply time and accepted handoff without fabricating a Triage destination", () => {
    renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            state: { kind: "known", value: "replied" },
            reply: {
              messageId: "00000000-0000-4000-8000-000000000900",
              matchStatus: { kind: "known", value: "matched" },
              triageStatus: { kind: "known", value: "unread" },
              handoffState: { kind: "known", value: "accepted" },
              classificationState: { kind: "known", value: "labelled" },
              receivedAt: "2026-09-10T11:30:00.000Z",
            },
          }),
        )}
      />,
    );
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(row).toHaveTextContent("Reply recorded");
    expect(row).toHaveTextContent("Reply received in Triage.");
    expect(within(row).queryByRole("link")).toBeNull();
  });

  it("renders unknown stored state codes and no actions", () => {
    renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            state: { kind: "unknown", raw: "provider_delayed" },
          }),
        )}
      />,
    );
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(row).toHaveTextContent(
      "Stored Sending state is not supported here: provider_delayed",
    );
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("fails closed for an unsupported latest control without leaking its raw code", () => {
    renderWithIntl(
      <MembersTable
        view={view(
          sendingEnrollmentFixture({
            latestControl: {
              transitionId: "00000000-0000-4000-8000-000000000099",
              kind: { kind: "unknown", raw: "halt" },
              cause: { kind: "known", value: "mailbox_health" },
              state: { kind: "known", value: "pending" },
              failureCode: null,
              createdAt: "2026-09-10T10:00:00.000Z",
              settledAt: null,
              actorDisplayName: null,
            },
          }),
        )}
      />,
    );
    const row = screen.getByRole("row", { name: /Synthetic candidate 1/u });
    expect(row).toHaveTextContent("Sending details unavailable");
    expect(row).not.toHaveTextContent("halt");
    expect(within(row).queryByRole("button")).toBeNull();
  });
});

it("keeps Email actions unavailable when mixed-channel history is read-only", () => {
  renderWithIntl(<MembersTable view={view()} emailActionsAvailable={false} />);
  expect(screen.getByText("Synthetic candidate 1")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Stop" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /resume/iu }),
  ).not.toBeInTheDocument();
});
it("never borrows Email status or actions for a proven managed LinkedIn row without its facts", () => {
  const original = view();
  const rows = original.rows.map((member) => ({
    ...member,
    managedLinkedIn: true,
  }));
  renderWithIntl(<MembersTable view={{ ...original, rows }} />);
  expect(
    screen.getByText(
      englishMessages.Product.Outreach.members.linkedin.stages.unavailable,
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Stop" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("In sequence")).not.toBeInTheDocument();
});
it("routes proven LinkedIn work to its own negative control independently of Email authoring", () => {
  const linkedin = toMembersView(
    linkedInSnapshot(),
    unavailablePool,
    membersNow,
    null,
  );
  renderWithIntl(
    <MembersTable view={linkedin} emailActionsAvailable={false} />,
  );
  expect(
    screen.getByRole("button", {
      name: englishMessages.Product.Outreach.linkedinControls.stopTrigger,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Stop" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /resume/iu }),
  ).not.toBeInTheDocument();
});
