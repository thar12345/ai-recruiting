import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { toolResultKinds } from "@provena/contracts";

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/conversation-actions", () => ({
  markConversationViewedAction: vi.fn(),
}));
vi.mock("@/features/chat/sourcing-brief-actions", () => ({
  saveSourcingBriefAnswerAction: vi.fn(),
  saveSourcingBriefCardAnswersAction: vi.fn(),
}));
vi.mock("@/features/chat/role-transcript-actions", () => ({
  submitChatRoleTranscriptAction: vi.fn(),
}));
vi.mock("@/features/chat/proposal-actions", () => ({
  confirmProposedActionAction: vi.fn(),
  dismissProposedActionAction: vi.fn(),
  loadProposedActionAction: vi.fn(),
}));

import type { ChatPart } from "@/features/chat/chat-part-contract";
import {
  chatFixtureIds as ids,
  companyDetailFixture,
  companyListEmptyFixture,
  companyListFixture,
  conflictFixture,
  conversationFocusFixture,
  conversationTitleFixture,
  memberIdentityFixture,
  okCall,
  proposedCall,
  candidateProfileFixture,
  roleBriefFixture,
  companyBrainFixture,
  roleChoiceEmptyFixture,
  roleChoiceFixture,
  roleDetailIncompleteFixture,
  roleDraftFixture,
  roleListDashboardFixture,
  roleListEmptyFixture,
  sourcingPackEmptyFixture,
  sourcingBriefFixture,
  companyLookupFixture,
  sourcingQuestionCardFixture,
  sourcingQuestionLocationFixture,
  sourcingRunVerdictsFixture,
  sourcingPackFixture,
  sourcingPackListEmptyFixture,
  sourcingPackListFixture,
  sourcingRunProposalFixture,
  sourcingFeedbackEmptyFixture,
  sourcingFeedbackFixture,
  roleActivationProposalFixture,
  roleArchiveProposalFixture,
  sourcingFindMoreProposalFixture,
  sourcingSearchProposalFixture,
  candidateDecisionProposalFixture,
  companyCreateProposalFixture,
  roleTranscriptRequestFixture,
  stateCall,
} from "@/features/chat/chat-fixtures";
import { loadProposedActionAction } from "@/features/chat/proposal-actions";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  ChatDisplayView,
  ChatPartView,
  ToolResultView as ChatToolResultView,
  toolResultComponents,
} from "./tool-result";

const readyCalls = [
  okCall("conversation_focus", conversationFocusFixture),
  okCall("member_identity", memberIdentityFixture),
  okCall("company_list", companyListFixture),
  okCall("company_detail", companyDetailFixture),
  okCall("role_list", roleListDashboardFixture),
  okCall("role_detail", roleDetailIncompleteFixture),
  okCall("role_choice", roleChoiceFixture),
  okCall("role_draft", roleDraftFixture),
  okCall("company_brain", companyBrainFixture),
  okCall("role_brief", roleBriefFixture),
  okCall("sourcing_pack_list", sourcingPackListFixture),
  okCall("sourcing_pack", sourcingPackFixture),
  okCall("sourcing_brief", sourcingBriefFixture),
  okCall("company_lookup_results", companyLookupFixture),
  okCall("sourcing_question", sourcingQuestionLocationFixture),
  okCall("sourcing_run_verdicts", sourcingRunVerdictsFixture),
  okCall("candidate_profile", candidateProfileFixture),
  okCall("sourcing_run_proposal", sourcingRunProposalFixture),
  okCall("sourcing_search_proposal", sourcingSearchProposalFixture),
  okCall("sourcing_find_more_proposal", sourcingFindMoreProposalFixture),
  okCall("sourcing_feedback", sourcingFeedbackFixture),
  okCall("candidate_decision_proposal", candidateDecisionProposalFixture),
  okCall("role_activation_proposal", roleActivationProposalFixture),
  okCall("role_archive_proposal", roleArchiveProposalFixture),
  okCall("company_create_proposal", companyCreateProposalFixture),
  okCall("role_transcript_request", roleTranscriptRequestFixture),
] as const;

/** A rename draws nothing: the header shows the title. */
const readyText: Record<
  Exclude<(typeof toolResultKinds)[number], "conversation_title">,
  string
> = {
  candidate_profile: "Ada Synthetic",
  conversation_focus: "Focus set to Northwind Synthetic, Staff Engineer",
  company_detail: "northwind.example.test",
  company_list: "Contoso Synthetic",
  member_identity: "Signed in as Synthetic Owner",
  company_brain: "Company Brain",
  role_brief: "Role context",
  role_choice: "Create a new Role",
  role_detail: "Weekly approval target: 3",
  role_draft: "Draft Role created",
  role_list: "Data Scientist",
  sourcing_pack: "12 matches · 2 near misses",
  sourcing_brief: "What I have so far",
  company_lookup_results: "Companies found on the web",
  // Drawn with no brief to answer into, so only its title and a plain status.
  sourcing_question: "Not answered in this chat",
  sourcing_run_verdicts: "Who the judge left out",
  sourcing_pack_list: "Candidate packs",
  sourcing_run_proposal: "Costs up to $2.50",
  sourcing_search_proposal: "Staff Engineer",
  sourcing_find_more_proposal: "Find more people",
  sourcing_feedback: "What you decided",
  candidate_decision_proposal: "Reject these candidates",
  role_activation_proposal: "Activate this Role",
  role_archive_proposal: "Archive this Role",
  company_create_proposal: "Create this Company",
  role_transcript_request: "Add a transcript",
};

const noop = () => undefined;

function ToolResultView({
  call,
}: Readonly<{ call: Parameters<typeof ChatToolResultView>[0]["call"] }>) {
  return <ChatToolResultView call={call} onSend={noop} sendDisabled={false} />;
}

describe("tool result components", () => {
  it("has one component for every result kind", () => {
    expect(Object.keys(toolResultComponents).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
    expect(Object.keys(toolResultViews).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
  });

  it.each(readyCalls)("draws a finished $kind result", (call) => {
    renderWithIntl(<ToolResultView call={call} />);

    expect(screen.getByText(readyText[call.kind])).toBeVisible();
  });

  it.each(toolResultKinds)("draws %s loading as a busy status", (kind) => {
    renderWithIntl(
      <ToolResultView call={stateCall(kind, { status: "running" })} />,
    );

    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it.each(toolResultKinds)(
    "draws %s cancelled and redacted without data",
    (kind) => {
      const cancelled = renderWithIntl(
        <ToolResultView call={stateCall(kind, { status: "cancelled" })} />,
      );
      expect(screen.getByText("Stopped before it finished.")).toBeVisible();
      cancelled.unmount();

      renderWithIntl(
        <ToolResultView call={stateCall(kind, { status: "redacted" })} />,
      );
      expect(screen.getByRole("status")).toHaveTextContent("Details expired");
    },
  );

  it("draws a question card result as the card, and the single question as the older card", () => {
    const card = renderWithIntl(
      <ToolResultView
        call={okCall("sourcing_question", sourcingQuestionCardFixture)}
      />,
    );
    expect(
      screen.getByText("1. Which companies should I look at?"),
    ).toBeVisible();
    expect(screen.getByText("Not answered in this chat")).toBeVisible();
    card.unmount();

    renderWithIntl(
      <ToolResultView
        call={okCall("sourcing_question", sourcingQuestionLocationFixture)}
      />,
    );
    expect(screen.getByText("Location")).toBeVisible();
    expect(screen.getByText("Not answered in this chat")).toBeVisible();
  });

  it("draws a finished rename as nothing at all", () => {
    const { container } = renderWithIntl(
      <ToolResultView
        call={okCall("conversation_title", conversationTitleFixture)}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("draws an empty pack list and an empty pack", () => {
    const list = renderWithIntl(
      <ToolResultView
        call={okCall("sourcing_pack_list", sourcingPackListEmptyFixture)}
      />,
    );
    expect(screen.getByText("No candidate packs yet")).toBeVisible();
    list.unmount();

    renderWithIntl(
      <ToolResultView
        call={okCall("sourcing_pack", sourcingPackEmptyFixture)}
      />,
    );
    expect(screen.getByText("No candidates in this pack")).toBeVisible();
  });

  it("draws an empty Company list and an empty Role list", () => {
    const companies = renderWithIntl(
      <ToolResultView call={okCall("company_list", companyListEmptyFixture)} />,
    );
    expect(screen.getByText("No companies found")).toBeVisible();
    companies.unmount();

    renderWithIntl(
      <ToolResultView call={okCall("role_list", roleListEmptyFixture)} />,
    );
    expect(screen.getByText("No roles to show")).toBeVisible();
  });

  it("draws an empty Role picker as an empty result, and an unreadable link as a refusal that never draws its reason", () => {
    const empty = renderWithIntl(
      <ToolResultView call={okCall("role_choice", roleChoiceEmptyFixture)} />,
    );
    expect(screen.getByText("No open roles")).toBeVisible();
    empty.unmount();

    renderWithIntl(
      <ToolResultView
        call={stateCall("role_draft", {
          code: "invalid_input",
          reason: "login_required",
          status: "refused",
        })}
      />,
    );
    expect(screen.getByText(/I couldn't read that link/u)).toBeVisible();
    expect(document.body).not.toHaveTextContent("login_required");
  });

  it("sends a pick from a drawn Role picker through the chat's send", () => {
    const onSend = vi.fn();
    renderWithIntl(
      <ChatToolResultView
        call={okCall("role_choice", roleChoiceFixture)}
        onSend={onSend}
        sendDisabled={false}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Use Product Designer, Draft" }),
    );

    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      "Use the Product Designer Role at Northwind Synthetic.",
    );
  });

  it("draws a proposed result as a proposal card that reads its own live state", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: [],
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall("sourcing_run_proposal", sourcingRunProposalFixture)}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(within(region).getByRole("status")).toHaveTextContent("Loading");
    expect(
      await within(region).findByRole("button", { name: "Confirm" }),
    ).toBeVisible();
    expect(within(region).getByText("Staff Engineer")).toBeVisible();
    expect(within(region).getByText("Waiting for confirmation")).toBeVisible();
    expect(loadProposedActionAction).toHaveBeenCalledOnce();
  });

  it("frames a proposed search as the question the Member answers, with Approve and Request changes", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: [],
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall(
          "sourcing_search_proposal",
          sourcingSearchProposalFixture,
        )}
      />,
    );

    const region = screen.getByRole("group", { name: "Is this who you want?" });
    expect(
      await within(region).findByRole("button", { name: "Approve" }),
    ).toBeVisible();
    expect(within(region).getByText("Spend cap $2.50")).toBeVisible();
    expect(within(region).getByText("Waiting for approval")).toBeVisible();
    expect(
      within(region).getByText(/Senior platform engineers/u),
    ).toBeVisible();
    expect(within(region).queryByText(/web search/u)).toBeNull();
    // Outside a chat there is no composer to send a change request through.
    expect(
      within(region).queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
  });

  it("draws an empty feedback read as an empty result", () => {
    renderWithIntl(
      <ToolResultView
        call={okCall("sourcing_feedback", sourcingFeedbackEmptyFixture)}
      />,
    );
    expect(screen.getByText("No decisions to read yet")).toBeVisible();
  });

  it("frames a proposed Find more in the card that confirms it", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: [],
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall(
          "sourcing_find_more_proposal",
          sourcingFindMoreProposalFixture,
        )}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(
      await within(region).findByRole("button", { name: "Confirm" }),
    ).toBeVisible();
    expect(within(region).getByText("Spends at most $2.50")).toBeVisible();
  });

  it("says why Find more was refused from a closed reason, and keeps any other reason to itself", () => {
    const refused = renderWithIntl(
      <ToolResultView
        call={stateCall("sourcing_find_more_proposal", {
          code: "state_conflict",
          reason: "plan_exhausted",
          status: "refused",
        })}
      />,
    );
    expect(screen.getByText(/no searches left in its plan/u)).toBeVisible();
    expect(document.body).not.toHaveTextContent("plan_exhausted");
    refused.unmount();

    renderWithIntl(
      <ToolResultView
        call={stateCall("sourcing_find_more_proposal", {
          code: "state_conflict",
          reason: "something_internal",
          status: "refused",
        })}
      />,
    );
    expect(
      screen.getByText("That can't be done in its current state."),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("something_internal");
  });

  it("frames a proposed activation in the card that confirms it, with the time zone it will store", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: [],
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall(
          "role_activation_proposal",
          roleActivationProposalFixture,
        )}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(
      await within(region).findByRole("button", { name: "Confirm" }),
    ).toBeVisible();
    expect(
      within(region).getByText(
        "Time zone: America/Toronto, the one this Role already has",
      ),
    ).toBeVisible();
  });

  it("frames a proposed archive in the card that confirms it and says it is permanent", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: false,
        excludedItemKeys: [],
        items: [],
        lockVersion: "1",
        outcomeCode: "role_archived",
        payloadSha256: "a".repeat(64),
        remainingMs: 0,
        result: {
          releasedInboxCount: 2,
          roleId: roleArchiveProposalFixture.roleId,
        },
        status: "executed",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall("role_archive_proposal", roleArchiveProposalFixture)}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(
      await within(region).findByText(
        "Done. This Role is archived. Its outreach stopped and its mailboxes were released.",
      ),
    ).toBeVisible();
    expect(within(region).getByText("Archiving is permanent.")).toBeVisible();
  });

  it.each([
    ["role_activation_proposal", "role_not_draft", /isn't a draft/u],
    ["role_activation_proposal", "role_brain_not_approved", /Role Brain/u],
    ["role_activation_proposal", "time_zone_missing", /no time zone/u],
    ["role_activation_proposal", "company_inactive", /company isn't active/u],
    ["role_archive_proposal", "role_already_archived", /already archived/u],
  ] as const)(
    "says why %s was refused for %s from a closed reason, and keeps the reason itself to itself",
    (kind, reason, words) => {
      renderWithIntl(
        <ToolResultView
          call={stateCall(kind, {
            code: "state_conflict",
            reason,
            status: "refused",
          })}
        />,
      );

      expect(screen.getByText(words)).toBeVisible();
      expect(document.body).not.toHaveTextContent(reason);
    },
  );

  it("draws a proposed Company on a card whose outcome speaks of the Company", async () => {
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: false,
        excludedItemKeys: [],
        items: [],
        lockVersion: "1",
        outcomeCode: "company_created",
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: {
          companyId: "00000000-0000-4000-8000-000000000e52",
          companySlug: "warp-synthetic",
          replayed: false,
        },
        status: "executed",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall(
          "company_create_proposal",
          companyCreateProposalFixture,
        )}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(
      await within(region).findByText(/Company was created/u),
    ).toBeVisible();
    expect(within(region).getByText("Warp Synthetic")).toBeVisible();
    expect(
      within(region).getByRole("link", { name: "Open the Company" }),
    ).toHaveAttribute("href", "/companies/warp-synthetic");
    expect(within(region).queryByText(/Search/u)).toBeNull();
  });

  it("says a Company of that name exists from the closed reason, and keeps any other reason to itself", () => {
    const refused = renderWithIntl(
      <ToolResultView
        call={stateCall("company_create_proposal", {
          code: "state_conflict",
          reason: "company_already_exists",
          status: "refused",
        })}
      />,
    );
    expect(
      screen.getByText(/A Company with that name already exists/u),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("company_already_exists");
    refused.unmount();

    renderWithIntl(
      <ToolResultView
        call={stateCall("company_create_proposal", {
          code: "state_conflict",
          reason: "something_internal",
          status: "refused",
        })}
      />,
    );
    expect(
      screen.getByText("That can't be done in its current state."),
    ).toBeVisible();
  });

  it("names each proposed candidate on the card, with the band and what they are short on, and lets the Member remove one by name", async () => {
    const data = candidateDecisionProposalFixture;
    vi.mocked(loadProposedActionAction).mockResolvedValue({
      proposal: {
        canConfirm: true,
        excludedItemKeys: [],
        items: data.items.map((item) => ({ key: item.key })),
        lockVersion: "0",
        outcomeCode: null,
        payloadSha256: "a".repeat(64),
        remainingMs: 600_000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    renderWithIntl(
      <ToolResultView
        call={proposedCall("candidate_decision_proposal", data)}
      />,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(
      await within(region).findByText(
        "Priya Synthetic, Vice President, Payments at Northbridge Bank. Near miss, short on Payments depth.",
      ),
    ).toBeVisible();
    expect(
      within(region).getByText(
        "Marcus Example, Director of Engineering at Northbridge Bank. Near miss.",
      ),
    ).toBeVisible();
    expect(
      within(region).getByRole("button", {
        name: "Remove Marcus Example, Director of Engineering at Northbridge Bank. Near miss.",
      }),
    ).toBeVisible();
    expect(within(region).getByText("12 of 12 included")).toBeVisible();
  });

  it("explains a refusal from its code and never draws the reason", () => {
    renderWithIntl(
      <ToolResultView
        call={stateCall("role_detail", {
          code: "scope_mismatch",
          reason: "role_outside_company_focus",
          status: "refused",
        })}
      />,
    );

    expect(
      screen.getByText("That is outside what this chat is focused on."),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent("role_outside_company_focus");
  });

  it("names a conflicting resource by type and never draws its id or an unknown type", () => {
    const known = renderWithIntl(
      <ToolResultView
        call={stateCall("role_detail", {
          reason: "lock_conflict",
          resource: conflictFixture,
          status: "conflict",
        })}
      />,
    );
    expect(screen.getByText("Changed since I read it")).toBeVisible();
    expect(screen.getByText(/This role was updated/u)).toBeVisible();
    expect(document.body).not.toHaveTextContent(ids.roleA1);
    known.unmount();

    renderWithIntl(
      <ToolResultView
        call={stateCall("role_detail", {
          reason: "stale_version",
          resource: {
            ...conflictFixture,
            resourceType: "internal_secret_type",
          },
          status: "conflict",
        })}
      />,
    );
    expect(screen.getByText(/This was updated after I read it/u)).toBeVisible();
    expect(document.body).not.toHaveTextContent("internal_secret_type");
  });

  it("says a tool is unavailable", () => {
    renderWithIntl(
      <ToolResultView
        call={stateCall("company_list", {
          reason: "provider_down_raw",
          retryable: true,
          status: "unavailable",
        })}
      />,
    );

    expect(screen.getByText("Temporarily unavailable")).toBeVisible();
    expect(document.body).not.toHaveTextContent("provider_down_raw");
  });
});

describe("ChatPartView", () => {
  const send = vi.fn();

  function renderPart(part: ChatPart, sendDisabled = false) {
    return renderWithIntl(
      <ChatPartView onSend={send} part={part} sendDisabled={sendDisabled} />,
    );
  }

  it("says an unsupported part is unsupported and draws nothing from it", () => {
    const { container } = renderPart({ type: "unsupported" });

    expect(
      screen.getByText("This result can't be shown in this version."),
    ).toBeVisible();
    expect(container).not.toHaveTextContent("{");
  });

  it("draws a tool part through the result view", () => {
    renderPart({
      call: okCall("member_identity", memberIdentityFixture),
      type: "tool",
    });

    expect(screen.getByText("Signed in as Synthetic Owner")).toBeVisible();
  });

  it("draws a display text part as paragraphs", () => {
    renderPart({
      component: { kind: "text", paragraphs: ["First.", "Second."] },
      type: "display",
    });

    expect(screen.getByText("First.")).toBeVisible();
    expect(screen.getByText("Second.")).toBeVisible();
  });

  it("draws a fact list under its default label", () => {
    renderPart({
      component: {
        facts: [{ label: "Stage", value: "Series B" }],
        kind: "fact_list",
        title: null,
      },
      type: "display",
    });

    expect(screen.getByText("Details")).toBeVisible();
    expect(screen.getByText("Series B")).toBeVisible();
  });

  it("draws the display company list, which is not the Company tool result", () => {
    renderPart({
      component: {
        companies: [
          {
            headcount: 120,
            name: "Provider Company",
            note: "Spend management.",
            providerCompanyId: "p-1",
          },
        ],
        kind: "company_list",
        title: null,
      },
      type: "display",
    });

    expect(screen.getByRole("list", { name: "Companies" })).toBeVisible();
    expect(screen.getByText("120 people")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("sends a suggested reply, and not while sending is disabled", () => {
    const part: ChatPart = {
      component: {
        actions: [{ id: "a1", label: "Show more", message: "Show me more" }],
        kind: "suggested_actions",
      },
      type: "display",
    };
    send.mockReset();
    const enabled = renderPart(part);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(send).toHaveBeenCalledWith("Show me more");
    enabled.unmount();

    renderPart(part, true);
    expect(screen.getByRole("button", { name: "Show more" })).toBeDisabled();
  });

  it("draws suggested replies attached to a display company list", () => {
    renderWithIntl(
      <ChatDisplayView
        attachedActions={{
          actions: [
            { id: "a1", label: "Narrow it", message: "Narrow it down" },
          ],
          kind: "suggested_actions",
        }}
        component={{
          companies: [
            {
              headcount: null,
              name: "Provider Company",
              note: null,
              providerCompanyId: "p-1",
            },
          ],
          kind: "company_list",
          title: "Matches",
        }}
        onSend={send}
        sendDisabled={false}
      />,
    );

    expect(screen.getByText("Matches")).toBeVisible();
    expect(screen.getByRole("button", { name: "Narrow it" })).toBeVisible();
  });
});
