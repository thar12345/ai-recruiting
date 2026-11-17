import { soleThreadView } from "@/test/sourcing-thread-view";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  lockedSourcingChatTurnReply,
  sourcingChatTurnProgressLabels,
} from "@provena/application";

import type { LinkedInImportActionState } from "@/features/roles/linkedin-import-action-state";
import type {
  SourcingChatActionState,
  SourcingChatStopActionState,
} from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import type { SourcingChatOptionQuestion } from "@provena/contracts";
import { renderWithIntl } from "@/test/render-with-intl";

const sendSourcingMessageAction = vi.fn<
  (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => Promise<SourcingChatActionState>
>(async () => ({ status: "sent" }));

const stopSourcingMessageAction = vi.fn<
  (
    previous: SourcingChatStopActionState,
    formData: FormData,
  ) => Promise<SourcingChatStopActionState>
>(async () => ({ memberMessage: "Find founding AEs", status: "stopped" }));

const importLinkedInProfilesAction = vi.fn<
  (
    previous: LinkedInImportActionState,
    formData: FormData,
  ) => Promise<LinkedInImportActionState>
>(async () => ({
  duplicateCount: 0,
  importId: "import-1",
  status: "queued",
  urlCount: 1,
}));

const pollHold = vi.fn<(pending: boolean) => void>();
const connection = vi.hoisted(() => ({ lost: false, stalled: false }));
const liveProgress = vi.hoisted(() => ({
  value: null as {
    id: string;
    progressDetail: string | null;
    progressLabel: string;
    updatedAt: string;
  } | null,
}));

vi.mock("@/features/roles/sourcing-actions", () => ({
  sendSourcingMessageAction: (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => sendSourcingMessageAction(previous, formData),
  stopSourcingMessageAction: (
    previous: SourcingChatStopActionState,
    formData: FormData,
  ) => stopSourcingMessageAction(previous, formData),
}));

vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: (
    previous: LinkedInImportActionState,
    formData: FormData,
  ) => importLinkedInProfilesAction(previous, formData),
}));

vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingConnectionLost: () => connection.lost,
  useSourcingLiveRunCost: () => null,
  useSourcingLiveTurnProgress: (turnId: string | null) =>
    liveProgress.value?.id === turnId ? liveProgress.value : null,
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
  useSourcingPollingStalled: () => connection.stalled,
  useSourcingStatusRun: () => undefined,
}));

import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";

import { SourcingChat } from "./sourcing-chat";
import { composerFocus } from "./sourcing-composer-focus";
import {
  loaded,
  reviewRow,
  reviewRun,
  row as cardRow,
  run as cardsRun,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

const roleId = "11111111-1111-4111-8111-111111111111";

/** The view's active turn as the view model derives it: the first turn the
 * test marks as pending or processing, or none. */
function activeTurnOf(
  turns: SourcingWorkspaceView["turns"],
): SourcingWorkspaceView["activeTurn"] {
  const active = turns.find((candidate) => candidate.isActive);
  return active === undefined
    ? null
    : {
        id: active.id,
        progressDetail: active.progressDetail,
        progressLabel: active.progressLabel,
        status: active.status,
      };
}

function baseView(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
  return Object.freeze({
    ...soleThreadView,
    activeTurn: activeTurnOf(overrides.turns ?? []),
    brainApproved: true,
    currentVersionId: null,
    hasActiveTurn: false,
    latestRun: null,
    lockVersion: null,
    roleId,
    runActive: false,
    turns: Object.freeze([]),
    versionMeta: null,
    ...overrides,
  });
}

type Turn = SourcingWorkspaceView["turns"][number];

function turn(overrides: Partial<Turn> = {}): Turn {
  return {
    agentReply: "I set up a search for founding AEs.",
    answers: null,
    assumptions: [],
    components: [],
    costMicroUsd: 0,
    createdAt: "2026-09-18T00:00:00.000Z",
    envelopeVersion: 6,
    estimate: null,
    errorCode: null,
    id: "turn-1",
    intent: "answer",
    isActive: false,
    isSystem: false,
    memberMessage: "Find founding AEs",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    proposalNumber: null,
    proposalState: null,
    questions: null,
    resultVersionId: null,
    runStatus: null,
    searchStartable: false,
    status: "succeeded",
    webSources: [],
    ...overrides,
  };
}

const runningTurn = (overrides: Partial<Turn> = {}) =>
  turn({
    agentReply: null,
    id: "turn-1",
    isActive: true,
    progressLabel: "queued",
    status: "processing",
    ...overrides,
  });

const composerLabel = "Message the sourcing agent";

beforeEach(() => {
  liveProgress.value = null;
  composerFocus.cancel();
  sendSourcingMessageAction.mockClear();
  sendSourcingMessageAction.mockResolvedValue({ status: "sent" });
  stopSourcingMessageAction.mockClear();
  stopSourcingMessageAction.mockResolvedValue({
    memberMessage: "Find founding AEs",
    status: "stopped",
  });
  importLinkedInProfilesAction.mockClear();
  importLinkedInProfilesAction.mockResolvedValue({
    duplicateCount: 0,
    importId: "import-1",
    status: "queued",
    urlCount: 1,
  });
  pollHold.mockClear();
  connection.lost = false;
  connection.stalled = false;
});

describe("SourcingChat empty state", () => {
  it("asks who we are looking for, above the composer and three prompts", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);

    const heading = screen.getByRole("heading", {
      name: "Who are we looking for?",
    });
    const composer = screen.getByLabelText(composerLabel);
    const prompts = screen.getByRole("list", { name: "Suggested prompts" });
    expect(
      heading.compareDocumentPosition(composer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      composer.compareDocumentPosition(prompts) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(prompts).getAllByRole("button")).toHaveLength(3);
    expect(composer).toBeEnabled();
  });

  it.each([
    "Find me competitors for this company",
    "Source some candidates",
    "Find me Ramp SDRs who have a CS degree and have been working for 1-2 years who have been promoted recently",
  ])("sends %s when its prompt is pressed", async (prompt) => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);

    fireEvent.click(screen.getByRole("button", { name: prompt }));

    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("message")).toBe(prompt);
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(soleThreadView.threadId);
  });

  it("shows the Member's message and the pending status row within one render of a prompt", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Source some candidates" }),
    );

    await waitFor(() => {
      expect(
        within(screen.getByRole("log")).getByText("Source some candidates"),
      ).toBeInTheDocument();
      expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("heading", { name: "Who are we looking for?" }),
    ).not.toBeInTheDocument();
    await act(async () => resolveAction({ status: "sent" }));
  });

  it("leaves a draft in the composer when a prompt is sent", async () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: "A half-written thought" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Source some candidates" }),
    );
    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
  });

  it("disables the prompts with the composer", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ brainApproved: false })}
      />,
    );
    for (const button of within(
      screen.getByRole("list", { name: "Suggested prompts" }),
    ).getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
  });

  it("shows the prompts and the heading on no transcript, never beside turns", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ turns: [turn({ id: "turn-1" })] })}
      />,
    );
    expect(
      screen.queryByRole("list", { name: "Suggested prompts" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Who are we looking for?" }),
    ).not.toBeInTheDocument();
  });
});

describe("SourcingChat transcript", () => {
  it("is a polite log, with the Member's message and the agent's reply", () => {
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );

    const log = screen.getByRole("log", { name: "Sourcing chat" });
    expect(log).toHaveAttribute("aria-live", "polite");
    expect(within(log).getByText("Find founding AEs")).toBeInTheDocument();
    expect(
      within(log).getByText("I set up a search for founding AEs."),
    ).toBeInTheDocument();
  });

  it("splits a reply into paragraphs and renders no markup", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [turn({ agentReply: "First **bold** idea.\n\nSecond idea." })],
        })}
      />,
    );
    const log = screen.getByRole("log");
    expect(within(log).getByText("First **bold** idea.")).toBeInTheDocument();
    expect(within(log).getByText("Second idea.")).toBeInTheDocument();
    expect(log.querySelector("strong")).toBeNull();
  });

  it("renders a turn's components through the component switch", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              components: [
                { kind: "text", paragraphs: ["Three firms fit."] },
                {
                  kind: "proposal",
                  promptText: "Find AEs at three firms.",
                  additions: [],
                  assumptions: [],
                },
                { kind: "unsupported" },
              ],
              proposalNumber: 1,
              proposalState: "pending",
              resultVersionId: "version-1",
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Three firms fit.")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Is this who you want?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Find AEs at three firms.")).toBeInTheDocument();
    expect(
      screen.getByText("This message has content this version can't show."),
    ).toBeInTheDocument();
  });

  it("renders a system turn as components only, without a Member bubble", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              // The line the database stores for every run's lifecycle entry.
              agentReply: "Run update.",
              components: [{ kind: "text", paragraphs: ["Searching now."] }],
              intent: "system",
              isSystem: true,
              memberMessage: null,
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Searching now.")).toBeInTheDocument();
    expect(screen.queryByText("Run update.")).not.toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();
    expect(screen.queryByText("Sourcing agent")).not.toBeInTheDocument();
  });

  it("shows a locked turn's notice and not the audit text stored beside it", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          locked: true,
          turns: [
            turn({
              agentReply: lockedSourcingChatTurnReply,
              components: [{ kind: "locked_notice", reason: "crust_era" }],
              intent: "acknowledge",
            }),
          ],
        })}
      />,
    );
    expect(
      screen.queryByText(lockedSourcingChatTurnReply),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByText(
        "This chat was made with the previous search. Start a new persona to search again.",
      ),
    ).toHaveLength(1);
  });

  it("draws a citation in the reply as a link, without its tracking parameter or wrapper", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply:
                "Likely category competitors. ([ramp.com](https://ramp.com/mid-market/?utm_source=openai))",
            }),
          ],
        })}
      />,
    );
    const log = screen.getByRole("log");
    expect(
      within(log).getByRole("link", { name: "Opens ramp.com in a new tab" }),
    ).toHaveAttribute("href", "https://ramp.com/mid-market/");
    expect(log).not.toHaveTextContent("utm_source");
    expect(log).not.toHaveTextContent("](");
    expect(log).toHaveTextContent("Likely category competitors. ramp.com");
  });

  it("still shows the reply of an acknowledgement that has no locked notice", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply: "Got it, I will keep that in mind.",
              intent: "acknowledge",
            }),
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Got it, I will keep that in mind."),
    ).toBeInTheDocument();
  });

  it("sends a suggested action's own words through the composer's path", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              components: [
                {
                  kind: "suggested_actions",
                  actions: [
                    {
                      id: "narrow",
                      label: "Narrow it",
                      message: "Only NYC please",
                    },
                  ],
                },
              ],
            }),
          ],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Narrow it" }));

    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("message")).toBe("Only NYC please");
  });

  describe("an older turn (envelope 5 or less)", () => {
    const older = (overrides: Partial<Turn> = {}) =>
      turn({ envelopeVersion: 5, intent: null, ...overrides });

    it("folds its assumptions behind a toggle", async () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [older({ assumptions: ["Ramp means the company"] })],
          })}
        />,
      );
      expect(
        screen.queryByText("Ramp means the company"),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /1 assumption/u }));
      expect(screen.getByText("Ramp means the company")).toBeVisible();
    });

    it("lists the sources, the preview and the estimate it kept", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [
              older({
                estimate: {
                  companyCreditsMilli: 0,
                  companyFacts: {
                    cached: 0,
                    fetched: 0,
                    needed: 0,
                    unfetched: 0,
                  },
                  matchCount: 24,
                  nearMissCount: 3,
                  peopleCreditsMilli: 1000,
                  projection: null,
                  requirementPassCounts: [],
                  sampleSize: 100,
                  scannedCount: 100,
                  totalCount: 18_500,
                  totalCountRelation: null,
                },
                preview: {
                  matchCount: 1_240,
                  matchCountRelation: null,
                  samples: [
                    {
                      currentCompanyName: "Fake Fintech Co",
                      currentTitle: "AE",
                      fullName: "Fake Person",
                      linkedinUrl: null,
                    },
                  ],
                },
                webSources: [
                  { title: "Ramp blog", url: "https://ramp.com/blog" },
                ],
              }),
            ],
          })}
        />,
      );
      expect(screen.getByText("About 1240 people match.")).toBeInTheDocument();
      expect(screen.getByText("Fake Person")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Ramp blog/u })).toHaveAttribute(
        "href",
        "https://ramp.com/blog",
      );
      expect(
        screen.getByText(/24% of a 100-person sample pass/u),
      ).toBeInTheDocument();
    });

    it("shows an unanswered question bundle read-only, with no radios or Submit", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [
              older({
                questions: [
                  {
                    defaultOptionId: "5-plus",
                    id: "team-size",
                    options: [
                      { id: "1-4", label: "1 to 4" },
                      { id: "5-plus", label: "5 or more" },
                    ],
                    prompt: "How big is the team?",
                  },
                ],
              }),
            ],
          })}
        />,
      );
      expect(screen.getByText("How big is the team?")).toBeInTheDocument();
      expect(screen.getByText("5 or more")).toBeInTheDocument();
      expect(screen.queryByRole("radio")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Answer" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText("This question can no longer be answered."),
      ).toBeInTheDocument();
    });

    it("shows the chosen label of an answered bundle", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [
              older({
                id: "turn-1",
                questions: [
                  {
                    defaultOptionId: "5-plus",
                    id: "team-size",
                    options: [
                      { id: "1-4", label: "1 to 4" },
                      { id: "5-plus", label: "5 or more" },
                    ],
                    prompt: "How big is the team?",
                  },
                ],
              }),
              older({
                answers: [
                  {
                    label: "5 or more",
                    optionId: "5-plus",
                    prompt: "How big is the team?",
                    questionId: "team-size",
                  },
                ],
                id: "turn-2",
                memberMessage: "5 or more",
              }),
            ],
          })}
        />,
      );
      expect(screen.getByText("You answered: 5 or more")).toBeInTheDocument();
    });
  });

  const locationQuestion: SourcingChatOptionQuestion = {
    allowFreeText: true,
    defaultOptionId: null,
    id: "location-scope",
    options: [
      { id: "metro", label: "The metro area" },
      { id: "city", label: "The city only" },
    ],
    prompt: "Which locations count?",
  };

  it("asks a v6 clarify turn's questions as radios on the newest turn, and keeps the composer", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply: "I need one detail first.",
              components: [
                { kind: "question_options", questions: [locationQuestion] },
              ],
              intent: "clarify",
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("I need one detail first.")).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Which locations count?" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByLabelText(composerLabel)).toBeEnabled();
  });

  it("collapses answered questions into the Member's own bubbles", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply: "I need one detail first.",
              components: [
                { kind: "question_options", questions: [locationQuestion] },
              ],
              id: "turn-1",
              intent: "clarify",
            }),
            turn({
              agentReply: "Thanks.",
              answers: [
                {
                  label: "The metro area",
                  optionId: "metro",
                  prompt: "Which locations count?",
                  questionId: "location-scope",
                },
                {
                  label: "Only people who sold to insurers",
                  optionId: null,
                  prompt: "Anything else?",
                  questionId: "anything-else",
                },
              ],
              id: "turn-2",
              // The line the database composes from the answers is audit text.
              memberMessage:
                "Which locations count?: The metro area\nAnything else?: Only people who sold to insurers",
            }),
          ],
        })}
      />,
    );
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Which locations count?" }),
    ).toBeNull();
    expect(screen.getByText("The metro area")).toBeInTheDocument();
    expect(
      screen.getByText("Only people who sold to insurers"),
    ).toBeInTheDocument();
    // The composed line is not a bubble of its own.
    expect(screen.queryByText(/Which locations count\?: /u)).toBeNull();
    expect(screen.getAllByText("You", { selector: "span" })).toHaveLength(3);
  });

  it("hides unanswered questions once the Member has typed something else", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              components: [
                { kind: "question_options", questions: [locationQuestion] },
              ],
              id: "turn-1",
            }),
            turn({ id: "turn-2", memberMessage: "Never mind, NYC only" }),
          ],
        })}
      />,
    );
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("offers suggested replies on the newest turn only", () => {
    const withActions = (id: string, label: string) =>
      turn({
        components: [
          {
            kind: "suggested_actions",
            actions: [{ id: "a", label, message: label }],
          },
        ],
        id,
      });
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            withActions("turn-1", "Old offer"),
            withActions("turn-2", "New offer"),
          ],
        })}
      />,
    );
    expect(screen.queryByRole("button", { name: "Old offer" })).toBeNull();
    expect(screen.getByRole("button", { name: "New offer" })).toBeEnabled();
  });

  it("draws a company list's suggested replies under the list, as one answer", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              components: [
                {
                  kind: "company_list",
                  title: "Competitors",
                  companies: [
                    {
                      providerCompanyId: "1",
                      name: "Ramp",
                      headcount: null,
                      note: null,
                    },
                  ],
                },
                {
                  kind: "suggested_actions",
                  actions: [
                    { id: "a", label: "Source from these", message: "Go" },
                  ],
                },
              ],
            }),
          ],
        })}
      />,
    );
    const list = screen.getByRole("list", { name: "Competitors" });
    const replies = screen.getByRole("list", { name: "Suggested replies" });
    expect(
      list.compareDocumentPosition(replies) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getAllByRole("list", { name: "Suggested replies" }),
    ).toHaveLength(1);
  });

  it("draws a search under way before its first entry, with Stop search", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          pendingRunStatus: {
            outcome: "in_progress",
            run: null,
            runId: "11111111-1111-4111-8111-111111111111",
            steps: [{ code: "searching", detailCount: null, inFlight: true }],
            stoppable: true,
          },
        })}
      />,
    );
    expect(screen.getByText("Searching with Exa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop search" })).toBeEnabled();
  });

  it("shows a typed answer as the Member's own message", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              answers: [
                {
                  label: "No finance companies",
                  optionId: null,
                  prompt: "Anything else?",
                  questionId: "anything-else",
                },
              ],
              envelopeVersion: null,
              intent: null,
              memberMessage: "No finance companies",
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("No finance companies")).toBeInTheDocument();
  });

  it("shows nothing of a v6 turn's extras outside its components", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [turn({ assumptions: ["Hidden assumption"] })],
        })}
      />,
    );
    expect(screen.queryByText(/assumption/u)).not.toBeInTheDocument();
  });

  it("shows the error by code with Resend, and resends the turn's own message", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply: null,
              errorCode: "provider_timeout",
              status: "failed",
            }),
          ],
        })}
      />,
    );
    expect(
      screen.getByText("The sourcing agent took too long to answer."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resend" }));

    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    expect(sendSourcingMessageAction.mock.calls[0]![1].get("message")).toBe(
      "Find founding AEs",
    );
  });

  it("keeps Resend disabled while another turn is active", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            turn({
              agentReply: null,
              errorCode: "provider_timeout",
              id: "turn-0",
              status: "failed",
            }),
            runningTurn({ id: "turn-1" }),
          ],
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Resend" })).toBeDisabled();
  });

  // Every label the worker can write, so a label with no words of its own
  // reads "Waiting to start…" here and fails.
  const thinkingWords: Record<
    (typeof sourcingChatTurnProgressLabels)[number],
    string
  > = {
    answering: "Writing a reply…",
    drafting_filters: "Drafting filters…",
    drafting_proposal: "Drafting a proposal…",
    estimating: "Estimating pool size and cost…",
    exploring_values: "Checking what the data calls this…",
    finding_companies: "Finding companies that fit…",
    looking_up: "Looking something up…",
    looking_up_companies: "Looking up companies…",
    previewing_people: "Checking who matches…",
    queued: "Waiting to start…",
    reading_context: "Reading the conversation…",
    searching_web: "Searching the web…",
  };

  it.each(sourcingChatTurnProgressLabels.map((label) => [label] as const))(
    "labels a turn in flight at %s with its own words, with a spinner that stills for reduced motion",
    (label) => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            hasActiveTurn: true,
            turns: [runningTurn({ progressLabel: label })],
          })}
        />,
      );
      const row = screen.getByText(thinkingWords[label]).closest("li")!;
      expect(row.querySelector("svg")).toHaveClass(
        "motion-reduce:animate-none",
      );
    },
  );

  it("reads a label it does not know as waiting to start", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [runningTurn({ progressLabel: "from_a_newer_build" })],
        })}
      />,
    );
    expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
  });

  it("names the thing being looked up", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            runningTurn({
              progressDetail: "Ramp",
              progressLabel: "looking_up",
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Looking up Ramp…")).toBeInTheDocument();
  });

  it("shows the progress the poller read for the turn in flight, over the render's", () => {
    liveProgress.value = {
      id: "turn-1",
      progressDetail: "Ramp",
      progressLabel: "looking_up",
      updatedAt: "2026-10-14T12:00:09.000Z",
    };
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [runningTurn({ id: "turn-1", progressLabel: "queued" })],
        })}
      />,
    );
    expect(screen.getByText("Looking up Ramp…")).toBeInTheDocument();
    expect(screen.queryByText("Waiting to start…")).toBeNull();
  });

  it("ignores progress the poller read for another turn", () => {
    liveProgress.value = {
      id: "turn-2",
      progressDetail: null,
      progressLabel: "searching_web",
      updatedAt: "2026-10-14T12:00:09.000Z",
    };
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [runningTurn({ id: "turn-1", progressLabel: "queued" })],
        })}
      />,
    );
    expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    expect(screen.queryByText("Searching the web…")).toBeNull();
  });
});

describe("SourcingChat locked thread (D9)", () => {
  it("ends with the locked notice and disables the composer with its reason", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ locked: true, turns: [turn()] })}
      />,
    );

    const log = screen.getByRole("log");
    const items = within(log).getAllByRole("listitem");
    expect(
      within(items.at(-1)!).getByText(
        "This chat was made with the previous search. Start a new persona to search again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(
      screen.getByText(
        "This chat is read-only. Start a new persona to search again or to import profiles.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("shows the notice once when the transcript already carries one", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          locked: true,
          turns: [
            turn({
              components: [{ kind: "locked_notice", reason: "crust_era" }],
            }),
          ],
        })}
      />,
    );
    expect(
      screen.getAllByText(/This chat was made with the previous search/u),
    ).toHaveLength(1);
  });

  it("keeps the notice and no empty state for a locked chat with no turns", () => {
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ locked: true })} />,
    );
    expect(
      screen.getByText(/This chat was made with the previous search/u),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Who are we looking for?" }),
    ).not.toBeInTheDocument();
  });

  it("sends nothing from a suggested action in a locked chat", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          locked: true,
          turns: [
            turn({
              components: [
                {
                  kind: "suggested_actions",
                  actions: [{ id: "go", label: "Go", message: "Go on" }],
                },
              ],
            }),
          ],
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Go" })).toBeDisabled();
  });
});

describe("SourcingChat composer", () => {
  it("holds the status poller while a message is being sent, and only then", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(pollHold).toHaveBeenLastCalledWith(false);

    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(true));

    await act(async () => resolveAction({ status: "sent" }));
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(false));
  });

  it("sends on Enter and inserts a newline on Shift+Enter", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const composer = screen.getByLabelText(composerLabel);
    fireEvent.change(composer, { target: { value: "Find AEs" } });

    fireEvent.keyDown(composer, { key: "Enter", shiftKey: true });
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();

    fireEvent.keyDown(composer, { key: "Enter" });
    expect(sendSourcingMessageAction).toHaveBeenCalledOnce();
  });

  it("mints a fresh idempotency key per submission and posts no chat for a Role that has none", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ threadId: null, threads: [] })}
      />,
    );
    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("threadId")).toBe("");
    expect(typeof formData.get("idempotencyKey")).toBe("string");
    expect(formData.get("idempotencyKey")).not.toBe("");
  });

  it("shows the Member's message immediately and a status row while sending", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );
    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: "Narrow to NYC" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(screen.getByText("Narrow to NYC")).toBeInTheDocument();
      expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    });
    await act(async () => resolveAction({ status: "sent" }));
  });

  it("shows a send-error alert without claiming the message was sent", async () => {
    sendSourcingMessageAction.mockResolvedValueOnce({
      code: "unavailable",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The message could not be sent. Try again.",
    );
  });

  it("keeps focus in the composer through a refresh of the same chat", () => {
    const { rerender } = renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );
    const composer = screen.getByLabelText(composerLabel);
    composer.focus();

    rerender(
      <SourcingChat
        archived={false}
        view={baseView({ turns: [turn(), turn({ id: "turn-2" })] })}
      />,
    );

    expect(screen.getByLabelText(composerLabel)).toBe(composer);
    expect(composer).toHaveFocus();
  });

  it("takes focus when a new persona asked for it", async () => {
    composerFocus.request();
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
    // The request is spent: a later chat does not take focus.
    expect(composerFocus.consume(composerFocus.enter())).toBe(false);
  });

  // A New persona clicked before the page has hydrated is replayed after the
  // chat has rendered and before its mount effect, so the chat that is about to
  // be replaced finds the request. The request is for the chat that does not
  // exist yet: the one on the page must leave it, and the next one must take it.
  it("leaves a new persona's request, made as it mounts, for the chat that replaces it", async () => {
    function ReplayedNewPersona() {
      useEffect(() => composerFocus.request(), []);
      return null;
    }
    const first = renderWithIntl(
      <>
        <ReplayedNewPersona />
        <SourcingChat archived={false} view={baseView()} />
      </>,
    );
    expect(screen.getByLabelText(composerLabel)).not.toHaveFocus();
    first.unmount();

    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
  });

  it("leaves a new persona's request alone when the chat on the page opens its composer", async () => {
    const view = baseView({
      hasActiveTurn: true,
      turns: [runningTurn()],
    });
    const first = renderWithIntl(<SourcingChat archived={false} view={view} />);

    composerFocus.request();
    first.rerender(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toBeEnabled(),
    );
    expect(screen.getByLabelText(composerLabel)).not.toHaveFocus();
    first.unmount();

    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
  });

  it("does not take focus unasked", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(screen.getByLabelText(composerLabel)).not.toHaveFocus();
  });

  it("disables the composer and names an archived chat's own reason", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ threadArchived: true })}
      />,
    );
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(
      screen.getByText("This chat is archived. Restore it to keep chatting."),
    ).toBeVisible();
  });

  it("disables the composer and names why on an archived Role", () => {
    renderWithIntl(<SourcingChat archived view={baseView()} />);
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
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
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(
      screen.getByText("The Role Brain must be approved before you can chat."),
    ).toBeInTheDocument();
  });

  it("disables the composer while another open chat's turn is in flight", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          threads: [
            ...soleThreadView.threads,
            {
              ...soleThreadView.threads[0]!,
              hasActiveTurn: true,
              id: "other-chat",
              running: true,
            },
          ],
        })}
      />,
    );
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(
      screen.getByText(
        "Another chat is being answered. Wait for it to finish.",
      ),
    ).toBeVisible();
  });

  it("is not held back by an archived chat's old turn", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          threads: [
            ...soleThreadView.threads,
            {
              ...soleThreadView.threads[0]!,
              archivedAt: "2026-10-01T00:00:00.000Z",
              hasActiveTurn: true,
              id: "archived-chat",
            },
          ],
        })}
      />,
    );
    expect(screen.getByLabelText(composerLabel)).toBeEnabled();
  });
});

describe("SourcingChat keyboard focus", () => {
  it("puts the composer back in focus after a suggested prompt is sent", async () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const prompt = screen.getByRole("button", {
      name: "Find me competitors for this company",
    });
    prompt.focus();

    fireEvent.click(prompt);

    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
  });

  it("puts the composer back in focus after a suggested action is sent", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              components: [
                {
                  kind: "suggested_actions",
                  actions: [
                    { id: "narrow", label: "Narrow it", message: "Only NYC" },
                  ],
                },
              ],
            }),
          ],
        })}
      />,
    );
    const action = screen.getByRole("button", { name: "Narrow it" });
    action.focus();

    fireEvent.click(action);

    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
  });

  it("puts the composer back in focus after Resend", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({
              agentReply: null,
              errorCode: "provider_timeout",
              status: "failed",
            }),
          ],
        })}
      />,
    );
    const resend = screen.getByRole("button", { name: "Resend" });
    resend.focus();

    fireEvent.click(resend);

    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
  });
});

describe("SourcingChat tab stops", () => {
  it("keeps no tab stop on the log while the empty state hides it", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);

    expect(screen.getByRole("log")).not.toHaveAttribute("tabindex");
  });

  it("makes a transcript's scrolling log a tab stop", () => {
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );

    expect(screen.getByRole("log")).toHaveAttribute("tabindex", "0");
  });
});

describe("SourcingChat an active turn that is not in the transcript", () => {
  // An analysis turn from before the Exa chat keeps the composer closed while
  // it runs, though the transcript leaves it out: the status row and Stop must
  // agree with the composer.
  it("shows the status row and Stop beside the closed composer", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          activeTurn: {
            id: "analysis-turn",
            progressDetail: null,
            progressLabel: "queued",
            status: "processing",
          },
          hasActiveTurn: true,
          turns: [],
        })}
      />,
    );

    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });
});

describe("SourcingChat connection lost", () => {
  it("shows a quiet status line once under the transcript", () => {
    connection.lost = true;
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );
    expect(
      screen.getAllByText("Connection lost. Reload to continue."),
    ).toHaveLength(1);
    expect(
      screen.getByText("Connection lost. Reload to continue."),
    ).toHaveAttribute("role", "status");
  });

  it("asks for a reload once the page has stopped updating", () => {
    connection.stalled = true;
    renderWithIntl(
      <SourcingChat archived={false} view={baseView({ turns: [turn()] })} />,
    );
    expect(
      screen.getByText("This page stopped updating. Reload to see the latest."),
    ).toHaveAttribute("role", "status");
  });

  it("keeps an empty status region mounted while the connection holds", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(
      screen.queryByText("Connection lost. Reload to continue."),
    ).not.toBeInTheDocument();
  });
});

describe("SourcingChat stopping a message (PRO-454)", () => {
  it("offers Stop instead of Send while a message is being answered", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();
  });

  it("offers Send, not Stop, when nothing is running", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop on an archived chat or Role", () => {
    renderWithIntl(
      <SourcingChat
        archived
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("posts only the Role, chat and turn, and holds the poller while stopping", async () => {
    let resolveAction: (state: SourcingChatStopActionState) => void = () => {};
    stopSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(true));
    const stopButton = screen.getByRole("button", { name: "Stopping…" });
    expect(stopButton).toBeDisabled();
    const formData = stopSourcingMessageAction.mock.calls[0]![1];
    expect(Object.fromEntries(formData.entries())).toEqual({
      roleId,
      threadId: soleThreadView.threadId,
      turnId: "turn-1",
    });

    await act(async () =>
      resolveAction({ memberMessage: "Find founding AEs", status: "stopped" }),
    );
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(false));
  });

  it("puts the stopped message back in the composer and focuses it once the turn has left", async () => {
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(stopSourcingMessageAction).toHaveBeenCalled());
    rerender(<SourcingChat archived={false} view={baseView()} />);

    const composer = screen.getByLabelText(composerLabel);
    await waitFor(() => expect(composer).toBeEnabled());
    expect(composer).toHaveValue("Find founding AEs");
    await waitFor(() => expect(composer).toHaveFocus());
  });

  it("says the agent had already answered when the answer won the race", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      code: "already-finished",
      status: "error",
    });
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(
      await screen.findByText(
        "The agent had already answered, so nothing was stopped.",
      ),
    ).toBeInTheDocument();
  });
});

describe("SourcingChat scroll anchor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("scrolls a transcript with a turn in flight to its end", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [turn({ id: "turn-0" }), runningTurn({ id: "turn-1" })],
        })}
      />,
    );

    expect(screen.getByRole("log").scrollTop).toBe(900);
  });

  it("anchors a settled transcript on the top of its newest completed entry", () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.turnId === "turn-1" ? 340 : 120;
      },
    );
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [turn({ id: "turn-0" }), turn({ id: "turn-1" })],
        })}
      />,
    );

    expect(screen.getByRole("log").scrollTop).toBe(324);
  });

  it("moves the anchor to a newer completed entry after a refresh", () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(
      function (this: HTMLElement) {
        return (
          { "turn-0": 0, "turn-1": 340, "turn-2": 700 }[
            this.dataset.turnId ?? ""
          ] ?? 0
        );
      },
    );
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [turn({ id: "turn-0" }), turn({ id: "turn-1" })],
        })}
      />,
    );
    expect(screen.getByRole("log").scrollTop).toBe(324);

    rerender(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            turn({ id: "turn-0" }),
            turn({ id: "turn-1" }),
            turn({ id: "turn-2" }),
          ],
        })}
      />,
    );

    expect(screen.getByRole("log").scrollTop).toBe(684);
  });

  it("leaves a transcript that did not change where the Member scrolled it", () => {
    const view = baseView({
      turns: [turn({ id: "turn-0" }), turn({ id: "turn-1" })],
    });
    const { rerender } = renderWithIntl(
      <SourcingChat archived={false} view={view} />,
    );
    const log = screen.getByRole("log");
    log.scrollTop = 55;

    rerender(<SourcingChat archived={false} view={{ ...view }} />);

    expect(log.scrollTop).toBe(55);
  });
});

describe("SourcingChat candidate cards (PRO-489)", () => {
  const actor = {
    displayName: "Synthetic Operator",
    memberId: "77777777-7777-4777-8777-777777777777",
  };
  const strategyVersionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const hostTurnId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const cardsData: SourcingChatCardsData = {
    asOfUtc: "2026-01-15",
    matches: {
      pagination: {
        hasNext: false,
        hasPrevious: false,
        page: 1,
        pageSize: 100,
        rangeEnd: 1,
        rangeStart: 1,
        totalCount: 1,
        totalPages: 1,
      },
      rows: [
        {
          ...cardRow,
          band: "match",
          fullName: "River Bista",
          review: reviewRow(cardRow.resultId, { profile: loaded() }),
        },
      ],
    },
    nearMisses: {
      pagination: {
        hasNext: false,
        hasPrevious: false,
        page: 1,
        pageSize: 100,
        rangeEnd: 0,
        rangeStart: 0,
        totalCount: 0,
        totalPages: 0,
      },
      rows: [],
    },
    requirementLabels: {},
    review: reviewRun,
    run: { ...cardsRun, kind: "checklist" },
    status: "ready",
  };
  const cards = { [cardsRun.id]: cardsData };
  const component = {
    kind: "candidate_cards",
    runId: cardsRun.id,
    strategyVersionId,
  } as const;
  const statusTurn = turn({
    agentReply: null,
    components: [
      {
        kind: "run_status",
        runId: cardsRun.id,
        steps: [{ code: "done", detailCount: 1 }],
      },
      component,
    ],
    id: hostTurnId,
    intent: "system",
    isSystem: true,
    memberMessage: null,
  });
  const heading =
    "1 person matches. Approve the ones you want to reach out to.";

  it("draws the cards in the status turn they hang on", () => {
    renderWithIntl(
      <SourcingChat
        actor={actor}
        archived={false}
        asOfUtc="2026-01-15"
        cards={cards}
        view={baseView({
          cardsRun: {
            banded: true,
            runId: cardsRun.id,
            strategyVersionId,
            turnId: hostTurnId,
          },
          turns: [statusTurn],
        })}
      />,
    );

    const entry = screen
      .getByRole("region", { name: heading })
      .closest("[data-turn-id]");
    expect(entry).toHaveAttribute("data-turn-id", hostTurnId);
    expect(screen.getByRole("article", { name: "River Bista" })).toBeVisible();
  });

  it("puts the cards of a run with no status turn after the last turn", () => {
    renderWithIntl(
      <SourcingChat
        actor={actor}
        archived={false}
        asOfUtc="2026-01-15"
        cards={cards}
        view={baseView({
          cardsRun: {
            banded: true,
            runId: cardsRun.id,
            strategyVersionId,
            turnId: null,
          },
          turns: [turn()],
        })}
      />,
    );

    const entries = screen
      .getAllByRole("listitem")
      .filter((item) => item.hasAttribute("data-turn-id"));
    expect(entries.map((item) => item.getAttribute("data-turn-id"))).toEqual([
      "turn-1",
      `cards-${cardsRun.id}`,
    ]);
    expect(
      within(entries[1]!).getByRole("region", { name: heading }),
    ).toBeVisible();
  });

  it("keeps the cards of a locked chat decidable, above its notice, with the composer closed", () => {
    renderWithIntl(
      <SourcingChat
        actor={actor}
        archived={false}
        asOfUtc="2026-01-15"
        cards={cards}
        view={baseView({
          cardsRun: {
            banded: true,
            runId: cardsRun.id,
            strategyVersionId,
            turnId: null,
          },
          locked: true,
          turns: [turn()],
        })}
      />,
    );

    const card = within(screen.getByRole("article", { name: "River Bista" }));
    expect(card.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(card.getByRole("button", { name: "Reject" })).toBeEnabled();
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    const notice = screen.getByText(/made with the previous search/u);
    expect(
      screen
        .getByRole("article", { name: "River Bista" })
        .compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows a chat of cards with no turns as a transcript, not the empty state", () => {
    renderWithIntl(
      <SourcingChat
        actor={actor}
        archived={false}
        asOfUtc="2026-01-15"
        cards={cards}
        view={baseView({
          cardsRun: {
            banded: true,
            runId: cardsRun.id,
            strategyVersionId,
            turnId: null,
          },
        })}
      />,
    );

    expect(
      screen.queryByRole("heading", {
        level: 2,
        name: "Who are we looking for?",
      }),
    ).toBeNull();
    expect(screen.getByRole("article", { name: "River Bista" })).toBeVisible();
  });

  describe("earlier searches", () => {
    const earlierHostId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const earlierRunId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const earlierStatusTurn = turn({
      agentReply: null,
      components: [
        {
          kind: "run_status",
          runId: earlierRunId,
          steps: [{ code: "done", detailCount: 2 }],
        },
      ],
      id: earlierHostId,
      intent: "system",
      isSystem: true,
      memberMessage: null,
    });
    const toggle = (count: number) =>
      screen.getByRole("button", {
        name: `${String(count)} undecided from an earlier search`,
      });

    it("draws a collapsed group in the entry of the search's own status turn, before the newest cards", () => {
      renderWithIntl(
        <SourcingChat
          actor={actor}
          archived={false}
          asOfUtc="2026-01-15"
          cards={cards}
          view={baseView({
            cardsRun: {
              banded: true,
              runId: cardsRun.id,
              strategyVersionId,
              turnId: hostTurnId,
            },
            earlierCards: [
              {
                runId: earlierRunId,
                runNumber: 1,
                turnId: earlierHostId,
                undecidedCount: 3,
              },
            ],
            turns: [earlierStatusTurn, statusTurn],
          })}
        />,
      );

      const entry = toggle(3).closest("[data-turn-id]");
      expect(entry).toHaveAttribute("data-turn-id", earlierHostId);
      expect(toggle(3)).toHaveAttribute("aria-expanded", "false");
      // The newest search's cards are drawn, and come after the earlier group.
      expect(
        screen.getByRole("article", { name: "River Bista" }),
      ).toBeVisible();
      expect(
        toggle(3).compareDocumentPosition(
          screen.getByRole("article", { name: "River Bista" }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("opens the transcript with a group whose status turn is outside its window", () => {
      renderWithIntl(
        <SourcingChat
          actor={actor}
          archived={false}
          asOfUtc="2026-01-15"
          cards={cards}
          view={baseView({
            earlierCards: [
              {
                runId: earlierRunId,
                runNumber: 1,
                turnId: null,
                undecidedCount: 1,
              },
            ],
            turns: [turn()],
          })}
        />,
      );

      const entries = screen
        .getAllByRole("listitem")
        .filter((item) => item.hasAttribute("data-turn-id"));
      expect(entries.map((item) => item.getAttribute("data-turn-id"))).toEqual([
        `earlier-${earlierRunId}`,
        "turn-1",
      ]);
    });

    it("keeps an earlier search reachable while the newest has no cards, and in a locked chat", () => {
      renderWithIntl(
        <SourcingChat
          actor={actor}
          archived={false}
          asOfUtc="2026-01-15"
          cards={cards}
          view={baseView({
            earlierCards: [
              {
                runId: earlierRunId,
                runNumber: 1,
                turnId: null,
                undecidedCount: 2,
              },
            ],
            locked: true,
            turns: [turn()],
          })}
        />,
      );

      expect(toggle(2)).toBeEnabled();
      expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    });

    it("is not an empty chat when only earlier searches have cards", () => {
      renderWithIntl(
        <SourcingChat
          actor={actor}
          archived={false}
          asOfUtc="2026-01-15"
          cards={cards}
          view={baseView({
            earlierCards: [
              {
                runId: earlierRunId,
                runNumber: 1,
                turnId: null,
                undecidedCount: 4,
              },
            ],
          })}
        />,
      );

      expect(toggle(4)).toBeVisible();
      expect(
        screen.queryByRole("heading", { name: "Who are we looking for?" }),
      ).toBeNull();
    });
  });

  it("says the cards are unavailable when the page read none", () => {
    renderWithIntl(
      <SourcingChat
        actor={actor}
        archived={false}
        asOfUtc="2026-01-15"
        view={baseView({
          cardsRun: {
            banded: true,
            runId: cardsRun.id,
            strategyVersionId,
            turnId: hostTurnId,
          },
          turns: [statusTurn],
        })}
      />,
    );

    expect(
      screen.getByText(/couldn't be loaded\. Reload the page/u),
    ).toBeVisible();
  });
});

describe("SourcingChat LinkedIn import (PRO-491)", () => {
  const approvedVersion = "22222222-2222-4222-8222-222222222222";
  const profile = (slug: string) => `https://www.linkedin.com/in/${slug}`;
  const threeUrls = [profile("a"), profile("b"), profile("c")].join("\n");

  function approvedView(overrides: Partial<SourcingWorkspaceView> = {}) {
    return baseView({
      currentVersionId: approvedVersion,
      latestApprovedVersionId: approvedVersion,
      ...overrides,
    });
  }

  function paste(text: string) {
    fireEvent.change(screen.getByLabelText(composerLabel), {
      target: { value: text },
    });
  }

  describe("imports in the transcript", () => {
    const entry = {
      createdAt: "2026-09-18T00:30:00.000Z",
      failedCount: 1,
      importId: "88888888-8888-4888-8888-888888888881",
      importedByName: null,
      inFlight: false,
      retryUrls: [profile("gone")],
      rowCount: 1,
      rows: [
        {
          detail: { key: "profileNotFound", kind: "failure" },
          inFlight: false,
          profileAddress: "linkedin.com/in/gone",
          retryable: true,
          rowNumber: 1,
          url: profile("gone"),
        },
      ],
      runId: "99999999-9999-4999-8999-999999999993",
      runNumber: 6,
      scoringIncomplete: false,
      settledCount: 1,
      showsCards: false,
      strategyId: soleThreadView.threadId,
      summary: {
        alreadyInRoleCount: 0,
        failedCount: 1,
        importedCount: 0,
        suppressedCount: 0,
      },
    } as const;

    it("sits between the turns by when it was asked, and is no empty chat", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={approvedView({
            imports: [entry],
            turns: [
              turn({ createdAt: "2026-09-18T00:00:00.000Z", id: "turn-1" }),
              turn({
                createdAt: "2026-09-18T01:00:00.000Z",
                id: "turn-2",
                memberMessage: "Find more",
              }),
            ],
          })}
        />,
      );

      const items = within(screen.getByRole("log")).getAllByRole("listitem");
      const order = items
        .map((item) => item.getAttribute("data-turn-id"))
        .filter((id) => id !== null);
      expect(order).toEqual(["turn-1", `import-${entry.importId}`, "turn-2"]);
      expect(
        screen.getByRole("region", { name: "Manual LinkedIn import, run 6" }),
      ).toBeVisible();
    });

    it("stands alone in a chat that has nothing else yet", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={approvedView({ imports: [entry] })}
        />,
      );
      expect(
        screen.queryByRole("heading", { name: "Who are we looking for?" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("region", { name: "Manual LinkedIn import, run 6" }),
      ).toBeVisible();
    });

    it("lets a failed URL be retried only while the chat can import", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={approvedView({ imports: [entry] })}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Retry 1 failed URL" }),
      ).toBeEnabled();
    });

    it("disables the retry once the approved proposal is no longer the current one", () => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={approvedView({
            imports: [entry],
            latestApprovedVersionId: "33333333-3333-4333-8333-333333333333",
          })}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Retry 1 failed URL" }),
      ).toBeDisabled();
    });
  });

  it("offers Import with the count as the primary action, and Send as a secondary", () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    expect(
      screen.queryByRole("button", { name: /^Import/u }),
    ).not.toBeInTheDocument();

    paste(threeUrls);

    expect(
      screen.getByRole("button", { name: "Import 3 profiles" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Send to the agent instead" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Enter fetches and imports 3 profiles from LinkedIn", {
        exact: false,
      }),
    ).toBeVisible();
  });

  it("tells a screen reader what Enter now does, through the composer's description and a polite status", () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    const composerField = screen.getByLabelText(composerLabel);
    expect(composerField).toHaveAccessibleDescription(
      "Enter to send · Shift+Enter for a new line",
    );

    paste(threeUrls);

    expect(composerField).toHaveAccessibleDescription(
      /^Enter fetches and imports 3 profiles from LinkedIn/u,
    );
    expect(
      screen.getByText(/^Enter fetches and imports 3 profiles/u),
    ).toHaveAttribute("role", "status");
  });

  it("says why Enter does nothing past fifty URLs, in the composer's description", () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(
      Array.from({ length: 51 }, (_, index) => profile(`p-${index}`)).join(
        "\n",
      ),
    );
    expect(screen.getByLabelText(composerLabel)).toHaveAccessibleDescription(
      /so Enter does nothing/u,
    );
  });

  it("drops a refused import's message when the URLs are sent to the agent instead", async () => {
    importLinkedInProfilesAction.mockResolvedValue({
      code: "import-active",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);
    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));
    expect(await screen.findByRole("alert")).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Send to the agent instead" }),
    );

    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says one profile in the singular", () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(profile("jane-doe"));
    expect(
      screen.getByRole("button", { name: "Import 1 profile" }),
    ).toBeVisible();
  });

  it("posts the draft for this chat, clears it and holds the poll while it runs", async () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);

    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));

    await waitFor(() =>
      expect(importLinkedInProfilesAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = importLinkedInProfilesAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(soleThreadView.threadId);
    expect(formData.get("urls")).toBe(threeUrls);
    expect(formData.get("idempotencyKey")).toEqual(expect.any(String));
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveValue(""),
    );
    expect(pollHold).toHaveBeenCalledWith(true);
  });

  it("puts the composer back in focus after an import, in this chat and not the next", async () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);
    const importButton = screen.getByRole("button", {
      name: "Import 3 profiles",
    });
    importButton.focus();

    fireEvent.click(importButton);

    await waitFor(() =>
      expect(screen.getByLabelText(composerLabel)).toHaveFocus(),
    );
    expect(composerFocus.consume(composerFocus.enter())).toBe(false);
  });

  it("imports on Enter and sends nothing", async () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);

    fireEvent.keyDown(screen.getByLabelText(composerLabel), { key: "Enter" });

    await waitFor(() =>
      expect(importLinkedInProfilesAction).toHaveBeenCalledOnce(),
    );
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
  });

  it("sends the URLs to the agent from the secondary action", async () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);

    fireEvent.click(
      screen.getByRole("button", { name: "Send to the agent instead" }),
    );

    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    expect(importLinkedInProfilesAction).not.toHaveBeenCalled();
  });

  it.each([
    ["a question about a URL", `Who is ${profile("jane-doe")}?`],
    ["a URL beside a word", `${profile("jane-doe")} please`],
    ["a plain message", "Find founding AEs"],
  ])("offers only Send for %s", (_name, text) => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(text);

    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /^Import/u }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends a URL beside words on Enter instead of importing it", async () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(`Who is ${profile("jane-doe")}?`);

    fireEvent.keyDown(screen.getByLabelText(composerLabel), { key: "Enter" });

    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    expect(importLinkedInProfilesAction).not.toHaveBeenCalled();
  });

  it("shows Import disabled with the limit, and does nothing on Enter, past fifty URLs", () => {
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(
      Array.from({ length: 51 }, (_, index) => profile(`p-${index}`)).join(
        "\n",
      ),
    );

    expect(
      screen.getByRole("button", { name: "Import profiles" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Line 51 is past the limit of 50 profiles, so Enter does nothing. Remove some to import them.",
      ),
    ).toBeVisible();
    fireEvent.keyDown(screen.getByLabelText(composerLabel), { key: "Enter" });
    expect(importLinkedInProfilesAction).not.toHaveBeenCalled();
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
  });

  it.each([
    ["no proposal is approved", { latestApprovedVersionId: null }],
    [
      "the approved proposal is not the current one",
      { latestApprovedVersionId: "33333333-3333-4333-8333-333333333333" },
    ],
  ])(
    "shows Import disabled when %s, says why, and leaves sending to the agent explicit",
    (_name, overrides) => {
      renderWithIntl(
        <SourcingChat archived={false} view={approvedView(overrides)} />,
      );
      paste(threeUrls);

      expect(
        screen.getByRole("button", { name: "Import 3 profiles" }),
      ).toBeDisabled();
      expect(
        screen.getByText(/Approve the proposal to import these profiles/u),
      ).toBeVisible();

      fireEvent.keyDown(screen.getByLabelText(composerLabel), {
        key: "Enter",
      });
      expect(importLinkedInProfilesAction).not.toHaveBeenCalled();
      expect(sendSourcingMessageAction).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", { name: "Send to the agent instead" }),
      );
      expect(sendSourcingMessageAction).toHaveBeenCalledTimes(1);
      expect(importLinkedInProfilesAction).not.toHaveBeenCalled();
    },
  );

  it("offers no Import in a locked chat, where nothing can be typed", () => {
    renderWithIntl(
      <SourcingChat archived={false} view={approvedView({ locked: true })} />,
    );
    expect(screen.getByLabelText(composerLabel)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /^Import/u }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "This chat is read-only. Start a new persona to search again or to import profiles.",
      ),
    ).toBeVisible();
  });

  it("shows a refusal, keeps the draft and replays the same key on a second press", async () => {
    importLinkedInProfilesAction.mockResolvedValue({
      code: "import-active",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);

    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Another import is still running for this Role. Try again when it finishes.",
    );
    expect(screen.getByLabelText(composerLabel)).toHaveValue(threeUrls);

    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));
    await waitFor(() =>
      expect(importLinkedInProfilesAction).toHaveBeenCalledTimes(2),
    );
    const keys = importLinkedInProfilesAction.mock.calls.map(([, form]) =>
      form.get("idempotencyKey"),
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it("starts a new request key once the draft is edited, and drops the old refusal", async () => {
    importLinkedInProfilesAction.mockResolvedValue({
      code: "unavailable",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);
    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));
    await screen.findByRole("alert");

    paste(`${threeUrls}\n${profile("d")}`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Import 4 profiles" }));
    await waitFor(() =>
      expect(importLinkedInProfilesAction).toHaveBeenCalledTimes(2),
    );
    const keys = importLinkedInProfilesAction.mock.calls.map(([, form]) =>
      form.get("idempotencyKey"),
    );
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("names each refused line when the paste is refused", async () => {
    importLinkedInProfilesAction.mockResolvedValue({
      empty: false,
      rejections: [{ line: 2, reason: "invalid_url" }],
      status: "rejected",
    });
    renderWithIntl(<SourcingChat archived={false} view={approvedView()} />);
    paste(threeUrls);
    fireEvent.click(screen.getByRole("button", { name: "Import 3 profiles" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Line 2 is not a LinkedIn profile URL.",
    );
  });
});
