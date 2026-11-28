vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import {
  act,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi, onTestFinished } from "vitest";

// The tab's cards reach Server Action modules, which are `server-only`.
// Mocking them keeps this file about what the screen composes.
const sendingActions = vi.hoisted(() => ({
  addRoleSendingMailboxAction: vi.fn(),
  checkSendingDomainAction: vi.fn(),
  launchCampaignAction: vi.fn(),
  retireRoleSendingAction: vi.fn(),
  setupRoleSendingAction: vi.fn(),
  updateSendingInboxIdentityAction: vi.fn(),
}));
vi.mock("@/features/outreach/client-mailbox-actions", () => ({
  createClientMailboxInvitationAction: vi.fn(),
  mutateClientMailboxAction: vi.fn(),
  loadClientMailboxRemediationAction: vi.fn(),
}));
vi.mock("@/features/outreach/sending-actions", () => sendingActions);
vi.mock("@/features/outreach/company-sending-actions", () => ({
  loadCompanySendingDomainsAction: vi.fn(),
  reuseCompanySendingDomainAction: vi.fn(),
}));

const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);

vi.mock("@/features/outreach/resume-mailbox-sends-actions", () => ({
  idleResumeMailboxSendsActionState: { status: "idle" },
  resumeMailboxSendsAction: vi.fn(),
}));

const sequenceActions = vi.hoisted(() => ({
  loadCampaignSequenceHistoryAction: vi.fn(),
  requestCampaignCopyDraftAction: vi.fn(),
  restoreCampaignSequenceVersionAction: vi.fn(),
  saveCampaignSequenceAction: vi.fn(),
}));
vi.mock("@/features/outreach/sequence-actions", () => sequenceActions);
vi.mock("@/features/outreach/linkedin-sequence-actions", () => ({
  saveLinkedInSequenceAction: vi.fn(),
  reviewLinkedInSequenceAction: vi.fn(),
}));

vi.mock("@/features/outreach/client-linkedin-actions", () => ({
  commandClientLinkedInAction: vi.fn(),
  attachClientLinkedInSenderAction: vi.fn(),
}));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/roles/synthetic-role/outreach",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/outreach/members-actions", () => ({
  dismissMembersBatchAction: vi.fn(),
  publishCampaignMembersAction: vi.fn(),
}));
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: vi.fn(),
}));
vi.mock("@/features/outreach/publish-selection-actions", () => ({
  loadReadyPoolAction: vi.fn(),
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));
import { MembersCard } from "@/features/outreach/components/members-card";
import { toMembersView } from "@/features/outreach/members-view-model";
import { linkedInSnapshot } from "@/test/linkedin-members-fixture";
import { membersNow } from "@/test/members-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import type { OutreachSendingData } from "@/features/outreach/sending-view-model";

import { OutreachScreen } from "./outreach-screen";
import englishMessages from "../../../../messages/en.json";
import { ClientLinkedInSetupCard } from "@/features/outreach/components/client-linkedin-setup-card";
import { commandClientLinkedInAction } from "@/features/outreach/client-linkedin-actions";

const now = new Date("2026-09-04T12:00:00.000Z");

const inbox = Object.freeze({
  origin: "provisioned",
  effectiveDailyCap: 15,
  elapsedHours: 500,
  email: "sarah@nimbuscareers.com",
  firstName: "Sarah",
  hasSent: false,
  identityStatus: "verified",
  healthScore: 96,
  healthSyncStale: false,
  id: "11111111-1111-4111-8111-111111111111",
  isCampaignInbox: true,
  lastHealthSyncAt: now.toISOString(),
  lastName: "Chen",
  localPart: "sarah",
  providerReportedDailyCap: null,
  safeToSendAt: now.toISOString(),
  sendable: true,
  sendsAs: "Sarah Chen",
  slowRampEnabled: true,
  timeProgress: 1,
  title: "Head of Talent",
  unmet: Object.freeze([]),
  unusableReason: null,
  warmupStatus: "ready",
} as const);

function sending(
  state: "live" | "published" = "live",
): Extract<OutreachSendingData, { status: "ready" }> {
  return Object.freeze({
    status: "ready",
    view: Object.freeze({
      campaignId: "33333333-3333-4333-8333-333333333333",
      campaignInboxId: inbox.id,
      campaignLockVersion: "0",
      companyName: "Nimbus",
      companyPrimaryDomain: "nimbus.example.test",
      domain: Object.freeze({
        failure: null,
        failureCode: null,
        forwardingDomain: "nimbus.example.test",
        name: "nimbuscareers.com",
        orderedAt: now.toISOString(),
        provisioningStartedAt: now.toISOString(),
        status: "ready",
      }),
      generatedAt: now.toISOString(),
      hiringManagerName: "Sarah Chen",
      inboxes: Object.freeze([inbox]),
      launchGates: Object.freeze([]),
      minimumHealthScore: 90,
      minimumWarmupHours: 96,
      proposedDomainName: "nimbuscareers.com",
      proposedInboxLocalParts: Object.freeze([]),
      proposedFirstName: "Sarah",
      proposedLastName: "Chen",
      unusableRecipientNameCount: 0,
      memberCounts: Object.freeze({
        pending: 0,
        eligible: 22,
        linkedinOnly: 0,
        blocked: 0,
        enrolled: 0,
        completed: 0,
      }),
      roleId: "66666666-6666-4666-8666-666666666666",
      sendingCapacity: 15,
      state,
      summaryLine: Object.freeze({
        capacity: 15,
        kind: "ready",
        mailboxCount: 1,
      }),
    }),
  });
}

function renderScreen(
  overrides: Partial<Parameters<typeof OutreachScreen>[0]> = {},
) {
  return renderWithIntl(
    <OutreachScreen
      companyName="Nimbus"
      companySlug="nimbus"
      members={null}
      roleStatus="active"
      roleTitle="Staff Engineer"
      sending={sending()}
      sequence={Object.freeze({ status: "unavailable" })}
      {...overrides}
    />,
  );
}

describe("OutreachScreen", () => {
  it("keeps launch closed when no server release decision is supplied", () => {
    renderScreen({ sending: sending("published") });

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
  });

  it("threads the server release decision to the launch control", () => {
    renderScreen({
      campaignControlsRuntimeAvailable: true,
      sending: sending("published"),
      campaignSending: {
        status: "ready",
        view: {
          roleId: sending().view.roleId,
          campaignId: sending().view.campaignId,
          campaignStatus: { kind: "known", value: "draft" },
          currentVersionId: null,
          launchedVersionId: null,
          observedAt: now.toISOString(),
          sendingApprovalRecorded: true,
          aggregateState: "not_launched",
          providerCampaigns: [],
          mailboxes: [],
        },
      },
    });

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeEnabled();
  });

  // The QA finding behind SND-17: the suppression panel named a sample
  // Company and offered a dialog that wrote nothing.
  it("names the role's own company on the suppression card", () => {
    renderScreen();

    expect(
      screen.getByText(
        "Every candidate is checked against Nimbus suppression before each send.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Warp/u)).not.toBeInTheDocument();
  });

  it("sends suppression work to the company that owns the record", () => {
    renderScreen();

    expect(screen.getByRole("link", { name: /Open Nimbus/u })).toHaveAttribute(
      "href",
      "/companies/nimbus",
    );
    expect(
      screen.queryByRole("button", { name: /suppression/iu }),
    ).not.toBeInTheDocument();
  });

  // Nothing checks a suppression list until a campaign can send, so the card
  // is not stood up beside a Role that has not launched.
  it("leaves the suppression card out before the campaign is launched", () => {
    renderScreen({ sending: sending("published") });

    expect(screen.queryByText("Suppression")).not.toBeInTheDocument();
    expect(screen.queryByText("Mailbox health")).not.toBeInTheDocument();
  });

  it("mounts persisted mailbox health only after launch", () => {
    renderScreen({
      mailboxHealth: {
        generatedAt: now.toISOString(),
        kind: "available",
        mailboxes: [],
        roleId: "66666666-6666-4666-8666-666666666666",
      },
    });

    expect(screen.getByText("Mailbox health")).toBeVisible();
    expect(screen.getByText("No active sending mailboxes yet.")).toBeVisible();
  });

  // The Role's own status stops the work, so it is stated even when the
  // sending projection could not be read.
  it("reports an archived role as stopped without the sending read", () => {
    renderScreen({
      roleStatus: "archived",
      sending: Object.freeze({ status: "unavailable" }),
    });

    expect(screen.getByText("Role archived")).toBeVisible();
    expect(
      screen.queryByText("Launch gates could not be checked"),
    ).not.toBeInTheDocument();
  });

  it("retains independently loaded provider progress on an archived Role with unreadable setup", () => {
    renderScreen({
      roleStatus: "archived",
      sending: { status: "unavailable" },
      campaignSending: {
        status: "ready",
        view: {
          roleId: "66666666-6666-4666-8666-666666666666",
          campaignId: "33333333-3333-4333-8333-333333333333",
          campaignStatus: { kind: "known", value: "archived" },
          currentVersionId: null,
          launchedVersionId: null,
          sendingApprovalRecorded: true,
          observedAt: now.toISOString(),
          aggregateState: "waiting_for_evidence",
          providerCampaigns: [],
          mailboxes: [],
        },
      },
    });
    expect(screen.getByText("Sending progress")).toBeVisible();
    expect(screen.getByText("Provider state needs confirmation")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Resume/u }),
    ).not.toBeInTheDocument();
  });
});

describe("Outreach channel draft preservation", () => {
  const copy = englishMessages.Product.Outreach;
  const linkedin = {
    status: "ready" as const,
    view: {
      currentVersionId: null,
      reviewedVersionId: null,
      lockVersion: null,
      reviewedVersion: null,
      versions: [],
      hasMore: false,
      sender: null,
    },
  };
  it("opens on the LinkedIn channel when asked to, such as from a reconnect link", () => {
    renderScreen({
      linkedin,
      roleId: sending().view.roleId,
      initialChannel: "linkedin",
    });
    expect(
      screen.getByRole("tab", { name: copy.linkedin.tab }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("textbox", { name: copy.linkedin.note }),
    ).toBeVisible();
  });
  it("preserves unsaved LinkedIn text while keyboard switching channels and hides inactive controls", async () => {
    renderScreen({ linkedin, roleId: sending().view.roleId });
    const email = screen.getByRole("tab", {
      name: copy.linkedin.emailTab,
    });
    const linkedInTab = screen.getByRole("tab", {
      name: copy.linkedin.tab,
    });
    expect(
      screen.queryByRole("textbox", { name: copy.linkedin.note }),
    ).not.toBeInTheDocument();
    fireEvent.click(linkedInTab);
    const note = screen.getByRole("textbox", { name: copy.linkedin.note });
    const message = screen.getByRole("textbox", {
      name: copy.linkedin.message,
    });
    fireEvent.change(note, {
      target: { value: "Hi {first_name}, let us connect." },
    });
    fireEvent.change(message, {
      target: { value: "About our {role_title} role." },
    });
    linkedInTab.focus();
    fireEvent.keyDown(linkedInTab, { key: "ArrowLeft" });
    await waitFor(() => expect(email).toHaveFocus());
    // Native button keyboard activation emits a click with detail zero.
    fireEvent.click(email, { detail: 0 });
    expect(email).toHaveAttribute("aria-selected", "true");
    expect(note).toBeInTheDocument();
    expect(note).not.toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: copy.linkedin.note }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(email, { key: "ArrowRight" });
    await waitFor(() => expect(linkedInTab).toHaveFocus());
    fireEvent.click(linkedInTab, { detail: 0 });
    expect(
      screen.getByRole("textbox", { name: copy.linkedin.note }),
    ).toHaveValue("Hi {first_name}, let us connect.");
    expect(
      screen.getByRole("textbox", { name: copy.linkedin.message }),
    ).toHaveValue("About our {role_title} role.");
  });
  it("keeps a newly generated client link after switching away and back without creating another invitation", async () => {
    const token = "a".repeat(43);
    vi.mocked(commandClientLinkedInAction).mockResolvedValueOnce({
      status: "success",
      invitationId: "synthetic-invitation",
      lockVersion: 0,
      token,
    });
    renderScreen({
      linkedin,
      roleId: sending().view.roleId,
      linkedinSetup: (
        <ClientLinkedInSetupCard
          companyId="synthetic-company"
          roleId={sending().view.roleId}
          available
          data={{
            status: "ready",
            view: {
              outcome: "loaded",
              roleSender: null,
              invitations: [],
              senders: [],
              hasMore: false,
            },
          }}
        />
      ),
    });
    fireEvent.click(screen.getByRole("tab", { name: copy.linkedin.tab }));
    const panel = screen.getByRole("tabpanel", { name: copy.linkedin.tab });
    fireEvent.change(
      within(panel).getByLabelText(copy.linkedinConnection.expectedProfile),
      { target: { value: "https://www.linkedin.com/in/synthetic-sender/" } },
    );
    fireEvent.change(
      within(panel).getByLabelText(copy.linkedinConnection.country),
      { target: { value: "CA" } },
    );
    const create = within(panel).getByRole("button", {
      name: copy.linkedinConnection.createLink,
    });
    const form = create.closest("form");
    if (!form) throw new Error("Missing invitation form");
    fireEvent.submit(form);
    const path = `/connect/linkedin/${token}`;
    const link = await screen.findByRole("link", { name: path });
    fireEvent.click(screen.getByRole("tab", { name: copy.linkedin.emailTab }));
    expect(link).toBeInTheDocument();
    expect(link).not.toBeVisible();
    expect(screen.queryByRole("link", { name: path })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: copy.linkedin.tab }));
    expect(screen.getByRole("link", { name: path })).toHaveAttribute(
      "href",
      path,
    );
    expect(commandClientLinkedInAction).toHaveBeenCalledTimes(1);
  });
});

it("keeps one visible Members card and refresh owner across both outreach channels", () => {
  vi.useFakeTimers();
  router.refresh.mockClear();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  onTestFinished(() => {
    rendered.unmount();
    vi.useRealTimers();
    visibility.mockRestore();
  });
  const view = toMembersView(
    linkedInSnapshot(),
    { outcome: "unavailable" },
    membersNow,
    null,
  );
  const rendered = renderScreen({
    sending: sending("published"),
    members: <MembersCard data={{ status: "ready", view }} gate="open" />,
  });
  const card = screen.getByTestId("members-card");
  expect(card).toBeVisible();
  expect(screen.getAllByTestId("members-card")).toHaveLength(1);
  act(() => vi.advanceTimersByTime(20_000));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  const copy = englishMessages.Product.Outreach;
  fireEvent.click(screen.getByRole("tab", { name: copy.linkedin.tab }));
  expect(screen.getByTestId("members-card")).toBe(card);
  expect(card).toBeVisible();
  expect(
    within(card).getByRole("button", { name: copy.members.refresh }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: copy.linkedin.emailTab }));
  expect(screen.getByTestId("members-card")).toBe(card);
  expect(card).toBeVisible();
  act(() => vi.advanceTimersByTime(20_000));
  expect(router.refresh).toHaveBeenCalledTimes(2);
});

it("keeps active LinkedIn progress visible and refreshing while Email authoring is brain-locked", () => {
  vi.useFakeTimers();
  router.refresh.mockClear();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  onTestFinished(() => {
    rendered.unmount();
    vi.useRealTimers();
    visibility.mockRestore();
  });
  const view = toMembersView(
    linkedInSnapshot(),
    { outcome: "unavailable" },
    membersNow,
    null,
  );
  const rendered = renderScreen({
    sending: sending("published"),
    members: (
      <MembersCard data={{ status: "ready", view }} gate="brain_locked" />
    ),
  });
  const card = screen.getByTestId("members-card");
  expect(within(card).getByRole("table")).toBeVisible();
  expect(within(card).getByText("Synthetic candidate 1")).toBeVisible();
  expect(
    within(card).queryByRole("button", { name: /publish/iu }),
  ).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(20_000));
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
