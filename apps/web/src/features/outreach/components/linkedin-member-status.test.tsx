vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { LinkedInMemberFacts } from "@provena/domain";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  linkedInFacts,
  linkedInAction,
  linkedInSnapshot,
} from "@/test/linkedin-members-fixture";
import { membersNow } from "@/test/members-fixture";
import englishMessages from "../../../../messages/en.json";
import { toMembersView } from "../members-view-model";
import { MemberStatus, MemberDetail } from "./members-status";
import { MembersTable } from "./members-table";
import { LinkedInMembersSummary } from "./linkedin-members-summary";
vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/synthetic-role/outreach",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));
const copy = englishMessages.Product.Outreach.members.linkedin;
function originalEnrollment(): NonNullable<LinkedInMemberFacts["enrollment"]> {
  const value = linkedInFacts().enrollment;
  if (!value) throw new Error("Missing enrollment fixture");
  return value;
}
const original = originalEnrollment();
const sentAt = new Date(membersNow.getTime() + 3600000);
function managed(
  overrides: Partial<NonNullable<LinkedInMemberFacts["enrollment"]>>,
): LinkedInMemberFacts {
  return linkedInFacts({ enrollment: { ...original, ...overrides } });
}
function renderMember(facts: LinkedInMemberFacts) {
  const view = toMembersView(
    linkedInSnapshot(facts),
    { outcome: "unavailable" },
    membersNow,
    null,
  );
  const member = view.rows[0];
  if (!member) throw new Error("Missing member fixture");
  renderWithIntl(
    <>
      <MemberStatus member={member} />
      <MemberDetail member={member} />
    </>,
  );
  return view;
}
describe("canonical LinkedIn member states", () => {
  it.each([
    [linkedInFacts(), copy.stages.queued],
    [
      managed({ request: linkedInAction({ state: "confirmed", sentAt }) }),
      copy.stages.waiting_acceptance,
    ],
    [
      managed({
        acceptance: linkedInAction({ state: "confirmed", observedAt: sentAt }),
        message: linkedInAction({
          eligibleAt: new Date(sentAt.getTime() + 86400000),
        }),
      }),
      copy.stages.followup_queued,
    ],
    [
      managed({
        acceptance: linkedInAction({ state: "confirmed", observedAt: sentAt }),
        message: linkedInAction({ state: "confirmed", sentAt }),
      }),
      copy.stages.message_sent,
    ],
    [
      managed({
        conversationId: "00000000-0000-4000-8000-000000000201",
        repliedAt: sentAt,
      }),
      copy.stages.replied,
    ],
  ])("renders only a positively supported stage %#", (facts, label) => {
    renderMember(facts);
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText(/Original Manager/u)).toBeVisible();
    expect(screen.getByText(/Sequence v1/u)).toBeVisible();
  });
  it("retains waiting for acceptance alongside independent pause and sender holds", () => {
    renderMember({
      ...managed({
        request: linkedInAction({ state: "confirmed", sentAt }),
        senderAvailable: false,
      }),
      campaignPaused: true,
    });
    expect(screen.getByText(copy.stages.waiting_acceptance)).toBeVisible();
    expect(screen.getByText(copy.holds.paused)).toBeVisible();
    expect(screen.getByText(copy.holds.sender_unavailable)).toBeVisible();
    expect(
      screen.queryByText(copy.stages.message_sent),
    ).not.toBeInTheDocument();
  });
  it("keeps a requested stop distinct from confirmed stopped or failed outreach", () => {
    const view = renderMember(
      managed({
        status: "stopping",
        request: linkedInAction({ state: "confirmed", sentAt }),
      }),
    );
    expect(screen.getByText(copy.stages.waiting_acceptance)).toBeVisible();
    expect(screen.getByText(copy.holds.stopping)).toBeVisible();
    expect(
      screen.queryByText(copy.holds.stopped, { exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(copy.holds.attention)).not.toBeInTheDocument();
    expect(view.pending).toBe(true);
  });
  it("explains prior-role exclusion without inventing the other role or a reply status", () => {
    renderMember(
      linkedInFacts({
        enrollment: null,
        admission: { reason: "prior_role_contact", observedAt: membersNow },
      }),
    );
    expect(screen.getByText(copy.stages.excluded)).toBeVisible();
    expect(screen.getByText(copy.reasons.prior_role_contact)).toBeVisible();
    expect(screen.queryByText(copy.stages.replied)).not.toBeInTheDocument();
  });
  it("explains existing email outreach without offering a fresh LinkedIn sequence", () => {
    renderMember(
      linkedInFacts({
        enrollment: null,
        admission: { reason: "email_outreach_exists", observedAt: membersNow },
      }),
    );
    expect(screen.getByText(copy.stages.excluded)).toBeVisible();
    expect(screen.getByText(copy.reasons.email_outreach_exists)).toBeVisible();
    expect(screen.queryByText(copy.reasons.unknown)).not.toBeInTheDocument();
  });
  it("does not label an unattributed reply as a proven LinkedIn reply", () => {
    renderMember({
      ...managed({ request: linkedInAction({ state: "confirmed", sentAt }) }),
      replyDetected: true,
    });
    expect(screen.getByText(copy.holds.reply_detected)).toBeVisible();
    expect(
      screen.queryByText(copy.stages.replied, { exact: true }),
    ).not.toBeInTheDocument();
  });
  it("does not promote contradictory delivery facts", () => {
    renderMember(
      managed({ message: linkedInAction({ state: "confirmed", sentAt }) }),
    );
    expect(screen.getByText(copy.stages.unavailable)).toBeVisible();
    expect(
      screen.queryByText(copy.stages.message_sent),
    ).not.toBeInTheDocument();
  });
  it("offers only a LinkedIn-specific stop for proven managed work", () => {
    const view = toMembersView(
      linkedInSnapshot(),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(<MembersTable view={view} />);
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Outreach.linkedinControls.stopTrigger,
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /resume|activate|reply/iu }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /reply|stop|resume|activate/iu }),
    ).not.toBeInTheDocument();
  });
  it("renders a full-role progress section with holds separate from stages", () => {
    const view = toMembersView(
      linkedInSnapshot({ ...linkedInFacts(), campaignPaused: true }),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(<LinkedInMembersSummary data={view.linkedinSummary} />);
    expect(
      screen.getByRole("region", { name: copy.summaryTitle }),
    ).toBeVisible();
    expect(screen.getByText(copy.summaryDescription)).toBeVisible();
    expect(screen.getByText(/1 Queued/u)).toBeVisible();
    expect(screen.getByText(/1 Paused/u)).toBeVisible();
  });
});

describe("a replied LinkedIn member (PRO-618)", () => {
  const conversationId = "00000000-0000-4000-8000-000000000201";
  const lastRepliedAt = new Date(sentAt.getTime() + 7_200_000);
  const replied = () =>
    managed({
      status: "replied",
      request: linkedInAction({ state: "confirmed", sentAt }),
      acceptance: linkedInAction({ state: "confirmed", observedAt: sentAt }),
      message: linkedInAction({ state: "confirmed", sentAt }),
      conversationId,
      repliedAt: sentAt,
      replyActivity: { lastRepliedAt, count: 3 },
    });
  function renderDetail(triageEnabled: boolean) {
    const view = toMembersView(
      linkedInSnapshot(replied()),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    const member = view.rows[0];
    if (!member) throw new Error("Missing member fixture");
    renderWithIntl(
      <>
        <MemberStatus member={member} />
        <MemberDetail member={member} triageEnabled={triageEnabled} />
      </>,
    );
  }

  it("names the reply count and links its Role conversation while Triage is on", () => {
    renderDetail(true);
    expect(screen.getByText(copy.stages.replied)).toBeVisible();
    expect(screen.getByText(/3 LinkedIn replies · latest/u)).toBeVisible();
    expect(
      screen.getByRole("link", { name: copy.openInTriage }),
    ).toHaveAttribute("href", `/triage?thread=${conversationId}`);
  });

  it("names the reply but links nothing while the Triage inbox gate is closed", () => {
    renderDetail(false);
    expect(screen.getByText(/3 LinkedIn replies · latest/u)).toBeVisible();
    expect(screen.queryByRole("link", { name: copy.openInTriage })).toBeNull();
  });

  it("fails closed when the table is given no gate", () => {
    const view = toMembersView(
      linkedInSnapshot(replied()),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(<MembersTable view={view} />);
    expect(screen.queryByRole("link", { name: copy.openInTriage })).toBeNull();
  });

  it("links from the table when the card passes the open gate", () => {
    const view = toMembersView(
      linkedInSnapshot(replied()),
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    renderWithIntl(<MembersTable view={view} triageEnabled />);
    expect(
      screen.getAllByRole("link", { name: copy.openInTriage })[0],
    ).toHaveAttribute("href", `/triage?thread=${conversationId}`);
  });
});
