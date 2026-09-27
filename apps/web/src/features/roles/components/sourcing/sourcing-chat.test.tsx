import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingChatActionState } from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const sendSourcingMessageAction = vi.fn<
  (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => Promise<SourcingChatActionState>
>(async () => ({ status: "sent" }));

const refresh = vi.fn();

vi.mock("@/features/roles/sourcing-actions", () => ({
  sendSourcingMessageAction: (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => sendSourcingMessageAction(previous, formData),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import { SourcingChat } from "./sourcing-chat";

const roleId = "11111111-1111-4111-8111-111111111111";

function baseView(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
  return Object.freeze({
    approval: Object.freeze({ kind: "unavailable" as const }),
    approveBlockedReason: "empty_strategy" as const,
    brainApproved: true,
    checklistDefinitions: Object.freeze([]),
    checklistRequirements: Object.freeze([]),
    currentVersionId: null,
    filterGroups: Object.freeze([]),
    hasActiveTurn: false,
    hasStrategy: false,
    isChecklist: false,
    latestRun: null,
    lockVersion: null,
    ranking: Object.freeze([]),
    roleId,
    runActive: false,
    runBlockedReason: "not_approved" as const,
    sort: "stable" as const,
    turns: Object.freeze([]),
    undoBlockedReason: null,
    versionMeta: null,
    ...overrides,
  });
}

describe("SourcingChat", () => {
  beforeEach(() => {
    sendSourcingMessageAction.mockClear();
    refresh.mockClear();
  });

  it("shows the empty state and an enabled composer for an approved Brain", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(
      screen.getByText(
        "Describe who you want, and the agent will set up a search strategy.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Message the sourcing agent")).toBeEnabled();
  });

  it("disables the composer and names why on an archived Role", () => {
    renderWithIntl(<SourcingChat archived view={baseView()} />);
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(
      screen.getByText("This Role is archived, so chat is unavailable."),
    ).toBeInTheDocument();
  });

  it("disables the composer while the Role Brain is not approved", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ brainApproved: false })}
      />,
    );
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(
      screen.getByText("The Role Brain must be approved before you can chat."),
    ).toBeInTheDocument();
  });

  it("shows the Member's message immediately and a thinking bubble while sending", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText("Message the sourcing agent");
    fireEvent.change(textarea, {
      target: { value: "Find founding AEs who worked at Ramp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(
        screen.getByText("Find founding AEs who worked at Ramp"),
      ).toBeInTheDocument();
      expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    });

    resolveAction({ status: "sent" });
    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
  });

  it("mints a fresh idempotency key per submission", async () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText("Message the sourcing agent");
    fireEvent.change(textarea, { target: { value: "Find founding AEs" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("message")).toBe("Find founding AEs");
    expect(typeof formData.get("idempotencyKey")).toBe("string");
    expect(formData.get("idempotencyKey")).not.toBe("");
  });

  it("shows a thinking bubble for a persisted active turn", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Find founding AEs")).toBeInTheDocument();
    expect(screen.getByText("Drafting filters…")).toBeInTheDocument();
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
  });

  it("shows the looking_up label with its detail while the tool loop resolves a name", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: "Ramp",
              progressLabel: "looking_up",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Looking up Ramp…")).toBeInTheDocument();
  });

  it("shows the generic looking_up label when no detail is stored", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "looking_up",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Looking something up…")).toBeInTheDocument();
  });

  it("shows the agent's reply for a succeeded turn", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I added a title filter.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("I added a title filter.")).toBeInTheDocument();
  });

  it("lists the agent's stated assumptions beside a succeeded reply", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I added a title filter.",
              assumptions: [
                'Read "senior" as the Senior seniority level.',
                "Treated Ramp as a judgement criterion, not a filter.",
              ],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    const list = screen.getByRole("list", { name: "Assumptions" });
    expect(list).toBeInTheDocument();
    expect(
      screen.getByText('Read "senior" as the Senior seniority level.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Treated Ramp as a judgement criterion, not a filter."),
    ).toBeInTheDocument();
  });

  it("shows no assumptions section when the agent stated none", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I added a title filter.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(
      screen.queryByRole("list", { name: "Assumptions" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [
      "configuration_unavailable",
      "The sourcing agent isn't configured right now.",
    ],
    ["provider_credits_exhausted", "The sourcing agent is out of credit."],
    ["provider_refused", "The sourcing agent declined to answer that message."],
    ["provider_timeout", "The sourcing agent took too long to answer."],
    [
      "sourcing_chat_output_invalid",
      "The sourcing agent's answer couldn't be used.",
    ],
    ["workflow_retries_exhausted", "The sourcing agent couldn't be reached."],
    ["sourcing_chat_base_stale", "The sourcing agent couldn't finish."],
  ] as const)(
    "names the failure %s with a Resend control",
    (errorCode, text) => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [
              {
                agentReply: null,
                assumptions: [],
                createdAt: "2026-09-18T00:00:00.000Z",
                errorCode,
                id: "turn-1",
                isActive: false,
                memberMessage: "Find founding AEs",
                preview: null,
                webSources: [],
                progressDetail: null,
                progressLabel: "drafting_filters",
                status: "failed",
              },
            ],
          })}
        />,
      );
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Resend" }),
      ).toBeInTheDocument();
    },
  );

  it("resends the failed turn's own message when Resend is pressed", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: "provider_timeout",
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "failed",
            },
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));
    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("message")).toBe(
      "Find founding AEs who worked at Ramp",
    );
    expect(formData.get("roleId")).toBe(roleId);
  });

  it("keeps Resend disabled while another turn is still active", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: "provider_timeout",
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "failed",
            },
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:01:00.000Z",
              errorCode: null,
              id: "turn-2",
              isActive: true,
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "queued",
              status: "pending",
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Resend" })).toBeDisabled();
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
  });

  it("sends on Enter and inserts a newline on Shift+Enter", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText(
      "Message the sourcing agent",
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Find founding AEs" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(sendSourcingMessageAction).toHaveBeenCalledOnce();
  });

  it("shows a send-error alert without claiming the message was sent", async () => {
    sendSourcingMessageAction.mockResolvedValueOnce({
      code: "turn-in-flight",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A message is already being answered.");
  });

  it("shows the previewing_people thinking label (F9, PRO-259)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "previewing_people",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Checking who matches…")).toBeInTheDocument();
  });

  it("shows the exploring_values thinking label (F10, PRO-260)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "exploring_values",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Checking what the data calls this…"),
    ).toBeInTheDocument();
  });

  it("shows the finding_companies thinking label (F11, PRO-261)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: true,
              memberMessage: "Find engineers from high-growth startups",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "finding_companies",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Finding companies that fit…")).toBeInTheDocument();
  });

  it("shows the match count and sample list for a kept preview (F9, PRO-259)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: {
                matchCount: 1_240,
                matchCountRelation: null,
                samples: [
                  {
                    currentCompanyName: "Fake Fintech Co",
                    currentTitle: "Founding Account Executive",
                    fullName: "Fake Preview Person",
                    linkedinUrl:
                      "https://www.linkedin.com/in/fake-preview-person",
                  },
                ],
              },
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [],
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("About 1240 people match.")).toBeInTheDocument();
    expect(screen.getByText("Fake Preview Person")).toBeInTheDocument();
    expect(
      screen.getByText("Founding Account Executive · Fake Fintech Co", {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "LinkedIn profile for Fake Preview Person",
      }),
    ).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/fake-preview-person",
    );
  });

  it("shows the consulted web sources for a turn that searched (F12, PRO-262)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply:
                "I searched the web for the YC W21 batch and resolved two companies.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find engineers at YC W21 companies",
              preview: null,
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [
                {
                  title: "YC W21 batch",
                  url: "https://www.ycombinator.com/companies?batch=W21",
                },
                { title: null, url: "https://example.com/w21-list" },
              ],
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Sources")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Opens YC W21 batch in a new tab" }),
    ).toHaveAttribute(
      "href",
      "https://www.ycombinator.com/companies?batch=W21",
    );
    // No title recorded -- the visible label falls back to the hostname.
    const hostnameFallback = screen.getByRole("link", {
      name: "Opens example.com in a new tab",
    });
    expect(hostnameFallback).toHaveAttribute(
      "href",
      "https://example.com/w21-list",
    );
    expect(hostnameFallback).toHaveAttribute("target", "_blank");
    expect(hostnameFallback).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows no sources list when the turn ran no search", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [],
            },
          ],
        })}
      />,
    );
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });

  it("shows no sample list when the turn kept no preview", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              errorCode: null,
              id: "turn-1",
              isActive: false,
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(screen.queryByText("Sample matches")).not.toBeInTheDocument();
  });
});
