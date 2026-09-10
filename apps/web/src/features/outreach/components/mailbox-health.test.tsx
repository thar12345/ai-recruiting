import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/outreach/resume-mailbox-sends-actions", () => ({
  idleResumeMailboxSendsActionState: { status: "idle" },
  resumeMailboxSendsAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import { MailboxHealth } from "./mailbox-health";

const inboxId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const block = {
  kind: "available" as const,
  generatedAt: "2026-09-10T12:00:00Z",
  roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  mailboxes: [
    {
      sendingInboxId: inboxId,
      email: "sender@example.test",
      today: {
        kind: "measured" as const,
        allowance: 10,
        carriedOver: 2,
        policyDay: "2026-09-10",
        rampDay: 1,
        released: 12,
        sent: 11,
        over: true,
      },
      sevenDay: { kind: "unknown" as const },
      allTime: {
        kind: "measured" as const,
        bounceRate: 0.01,
        bounced: 1,
        sent: 100,
      },
      complaints: {
        kind: "unavailable" as const,
        reason: "capability_unavailable" as const,
      },
      halt: {
        kind: "halted" as const,
        haltedAt: "2026-09-10T11:00:00Z",
        rate: 0.03,
        reason: "bounce_rate" as const,
        windowSent: 60,
      },
      waitingCandidateCount: 2,
      bounceRateThreshold: 0.02,
      complaintRateThreshold: 0.001,
      minimumWindowSends: 50,
    },
  ],
};

describe("MailboxHealth", () => {
  it("keeps incomplete coverage visible and hands Resume to its owner", () => {
    renderWithIntl(<MailboxHealth block={block} runtimeAvailable />);
    expect(screen.getByText(/Bounce rate unavailable/u)).toBeInTheDocument();
    expect(screen.getByText(/Complaints unavailable/u)).toBeInTheDocument();
    expect(screen.getByText(/2 carried over/u)).toBeInTheDocument();
    expect(screen.getByText(/Over today's allowance/u)).toBeInTheDocument();
    expect(
      screen.getByText(/Limits: bounce 2% · complaints 0.1% · after 50 sent/u),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume sends" }));
    const dialog = screen.getByRole("dialog", {
      name: "Resume sending from sender@example.test?",
    });
    expect(within(dialog).getByDisplayValue(inboxId)).toHaveAttribute(
      "name",
      "sendingInboxId",
    );
    expect(
      within(dialog).getByDisplayValue("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    ).toHaveAttribute("name", "roleId");
    expect(dialog).toHaveTextContent("2 waiting candidates continue");
  });

  it("switches to complete all-time evidence without a client clock", () => {
    renderWithIntl(<MailboxHealth block={block} />);
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    expect(screen.getByText(/1% bounced/u)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Resume sends" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText(/unavailable until the sending runtime is deployed/u),
    ).toBeVisible();
  });

  it("does not present the bounce threshold as a complaint threshold", () => {
    const complaintBlock = {
      ...block,
      mailboxes: [
        {
          ...block.mailboxes[0]!,
          halt: {
            ...block.mailboxes[0]!.halt,
            reason: "complaint_rate" as const,
          },
        },
      ],
    };
    renderWithIntl(<MailboxHealth block={complaintBlock} />);
    expect(screen.getByText(/its complaint rate, 3%/u)).toBeInTheDocument();
    expect(screen.getByText(/went over its stored limit/u)).toBeInTheDocument();
  });
});
