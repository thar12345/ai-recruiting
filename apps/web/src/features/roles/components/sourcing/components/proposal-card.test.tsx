import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingChatTurnComponent } from "@provena/application";

import type { SourcingProposalApproveActionState } from "@/features/roles/sourcing-action-state";
import type {
  SourcingActivationView,
  SourcingProposalState,
} from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { roleId, versionId } from "./component-test-fixtures";
import { ProposalCard, type ProposalBlockedBy } from "./proposal-card";

const approveAction = vi.fn<
  (
    previous: SourcingProposalApproveActionState,
    formData: FormData,
  ) => Promise<SourcingProposalApproveActionState>
>(async () => ({ status: "success" }));
const pollHold = vi.fn<(pending: boolean) => void>();
const browserZone = vi.hoisted(() => ({
  value: "America/Toronto" as string | null,
}));

vi.mock("@/features/roles/sourcing-actions", () => ({
  approveSourcingProposalAction: (
    previous: SourcingProposalApproveActionState,
    formData: FormData,
  ) => approveAction(previous, formData),
}));

vi.mock("../sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

// The real field is a combobox over every zone the browser knows; the card only
// needs its value and the change callback.
vi.mock("../role-time-zone-field", () => ({
  RoleTimeZoneField: ({
    id,
    onValueChange,
    value,
  }: {
    id: string;
    onValueChange: (timeZone: string | null) => void;
    value: string | null;
  }) => (
    <input
      aria-label="Role time zone"
      id={id}
      onChange={(event) =>
        onValueChange(event.target.value === "" ? null : event.target.value)
      }
      value={value ?? ""}
    />
  ),
  useSuggestedTimeZone: (stored: string | null) => stored ?? browserZone.value,
}));

const threadId = "99999999-9999-4999-8999-999999999999";
const promptText = "Find SDRs in New York or willing to move.";

const component: Extract<SourcingChatTurnComponent, { kind: "proposal" }> = {
  additions: [
    { end: 26, start: 12 },
    { end: 41, start: 28 },
  ],
  assumptions: [],
  kind: "proposal",
  promptText,
};

const activeRole: SourcingActivationView = {
  roleLockVersion: "4",
  roleStatus: "active",
  status: "ready",
  timeZone: "America/Toronto",
};

const draftRole: SourcingActivationView = {
  roleLockVersion: "4",
  roleStatus: "draft",
  status: "ready",
  timeZone: null,
};

function renderCard(
  props: {
    activation?: SourcingActivationView;
    blockedBy?: ProposalBlockedBy | null;
    searchStartable?: boolean;
    onSend?: (message: string) => void;
    readOnly?: boolean;
    sendDisabled?: boolean;
    state?: SourcingProposalState;
  } = {},
) {
  const onSend = props.onSend ?? vi.fn();
  renderWithIntl(
    <ProposalCard
      activation={props.activation ?? activeRole}
      component={component}
      lockVersion="2"
      number={2}
      onSend={onSend}
      blockedBy={props.blockedBy ?? null}
      readOnly={props.readOnly ?? false}
      roleId={roleId}
      searchStartable={props.searchStartable ?? false}
      sendDisabled={props.sendDisabled ?? false}
      state={props.state ?? "pending"}
      threadId={threadId}
      versionId={versionId}
    />,
  );
  return { onSend };
}

const approveButton = () =>
  screen.getByRole("button", { name: "Approve proposal 2" });
const requestButton = () =>
  screen.getByRole("button", { name: "Request changes to proposal 2" });

beforeEach(() => {
  approveAction.mockClear();
  approveAction.mockResolvedValue({ status: "success" });
  pollHold.mockClear();
  browserZone.value = "America/Toronto";
});

describe("ProposalCard", () => {
  it("is a section headed by its question, with Approve and Request changes", () => {
    renderCard();
    const section = screen.getByRole("region", {
      name: "Is this who you want?",
    });
    expect(
      within(section).getByRole("heading", { name: "Is this who you want?" }),
    ).toBeInTheDocument();
    expect(approveButton()).toBeEnabled();
    expect(requestButton()).toBeEnabled();
    // Reading order is also the tab order.
    expect(
      approveButton().compareDocumentPosition(requestButton()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("underlines what the agent added, and describes it, without a background mark", () => {
    renderCard();
    const container = document.body;
    const added = container.querySelectorAll("[aria-description]");
    expect(
      Array.from(added).map((node) => {
        const clone = node.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(".sr-only").forEach((hidden) => hidden.remove());
        return clone.textContent;
      }),
    ).toEqual([promptText.slice(12, 26), promptText.slice(28, 41)]);
    // Screen readers hear it too: the description attribute is not announced on
    // a plain span, so each addition carries visually hidden words.
    for (const node of Array.from(added)) {
      expect(node.querySelector(".sr-only")).toHaveTextContent(
        "(added by the agent)",
      );
    }
    for (const node of Array.from(added)) {
      expect(node).toHaveAttribute("aria-description", "added by the agent");
      expect(node).toHaveClass("underline");
    }
    expect(container.querySelector("mark")).toBeNull();
    // The words read as one sentence however they are cut.
    const sentence = screen
      .getByRole("region", { name: "Is this who you want?" })
      .querySelector("p")!
      .cloneNode(true) as HTMLElement;
    sentence.querySelectorAll(".sr-only").forEach((node) => node.remove());
    expect(sentence.textContent).toBe(promptText);
  });

  it("explains the underlines and says a search will run and what it can cost", () => {
    renderCard();
    expect(
      screen.getByText("Underlined details are what I added to your request."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Approving starts a search with Exa that costs up to $2.50.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/still a draft/u)).not.toBeInTheDocument();
  });

  it("posts the version it shows, the lock it was drawn with and the thread, then holds the poll", async () => {
    renderCard();
    fireEvent.click(approveButton());

    await waitFor(() => expect(approveAction).toHaveBeenCalledOnce());
    const formData = approveAction.mock.calls[0]![1];
    expect(Object.fromEntries(formData.entries())).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      lockVersion: "2",
      roleId,
      roleLockVersion: "",
      threadId,
      timeZone: "",
      versionId,
    });
    await waitFor(() => expect(pollHold).toHaveBeenCalledWith(true));
  });

  it("mints a new key for each press", async () => {
    renderCard();
    fireEvent.click(approveButton());
    await waitFor(() => expect(approveAction).toHaveBeenCalledTimes(1));
    // The button is disabled until the first press has settled.
    await waitFor(() => expect(approveButton()).toBeEnabled());
    fireEvent.click(approveButton());
    await waitFor(() => expect(approveAction).toHaveBeenCalledTimes(2));
    expect(approveAction.mock.calls[0]![1].get("idempotencyKey")).not.toBe(
      approveAction.mock.calls[1]![1].get("idempotencyKey"),
    );
  });

  it("does not approve on Enter in the time zone field", () => {
    renderCard({ activation: draftRole });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Role time zone" }), {
      key: "Enter",
    });
    expect(approveAction).not.toHaveBeenCalled();
  });

  describe("a draft Role", () => {
    it("asks for the time zone above the buttons and says approving activates it", () => {
      renderCard({ activation: draftRole });
      const field = screen.getByRole("textbox", { name: "Role time zone" });
      expect(field).toHaveValue("America/Toronto");
      expect(
        field.compareDocumentPosition(approveButton()) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getByText(/still a draft/u)).toBeInTheDocument();
    });

    it("disables Approve until a time zone is chosen", () => {
      browserZone.value = null;
      renderCard({ activation: draftRole });
      expect(approveButton()).toBeDisabled();
      expect(
        screen.getByText("Choose this Role's time zone to approve."),
      ).toBeInTheDocument();

      fireEvent.change(
        screen.getByRole("textbox", { name: "Role time zone" }),
        {
          target: { value: "Europe/London" },
        },
      );
      expect(approveButton()).toBeEnabled();
    });

    it("posts the chosen zone and the Role's lock", async () => {
      renderCard({ activation: draftRole });
      fireEvent.change(
        screen.getByRole("textbox", { name: "Role time zone" }),
        {
          target: { value: "Europe/London" },
        },
      );
      fireEvent.click(approveButton());

      await waitFor(() => expect(approveAction).toHaveBeenCalledOnce());
      const formData = approveAction.mock.calls[0]![1];
      expect(formData.get("timeZone")).toBe("Europe/London");
      expect(formData.get("roleLockVersion")).toBe("4");
    });

    it("keeps a cleared zone cleared instead of falling back to the suggestion", () => {
      renderCard({ activation: draftRole });
      fireEvent.change(
        screen.getByRole("textbox", { name: "Role time zone" }),
        {
          target: { value: "" },
        },
      );
      expect(approveButton()).toBeDisabled();
    });

    it("shows no time zone field on an active Role", () => {
      renderCard();
      expect(
        screen.queryByRole("textbox", { name: "Role time zone" }),
      ).not.toBeInTheDocument();
    });
  });

  it("cannot approve when the Role's status could not be read", () => {
    renderCard({ activation: { status: "unavailable" } });
    expect(approveButton()).toBeDisabled();
    expect(
      screen.getByText(
        "Approving is unavailable because the Role's status could not be read. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
  });

  it("offers nothing to approve in a read-only chat", () => {
    renderCard({ readOnly: true });
    expect(approveButton()).toBeDisabled();
    expect(requestButton()).toBeDisabled();
    expect(
      screen.getByText(
        "This chat is read-only, so this proposal can't be approved.",
      ),
    ).toBeInTheDocument();
  });

  describe("while something else is going on", () => {
    it.each([
      ["answering", "The agent is answering. Approve once it has finished."],
      [
        "searching",
        "A search is running on this Role. Approve once it has finished or been stopped.",
      ],
      [
        "otherChat",
        "Another chat on this Role is searching. Approve once it has finished or been stopped.",
      ],
    ] as const)(
      "cannot approve while %s, and says why",
      (blockedBy, reason) => {
        renderCard({ blockedBy });
        expect(approveButton()).toBeDisabled();
        expect(screen.getByText(reason)).toBeInTheDocument();
        fireEvent.click(approveButton());
        expect(approveAction).not.toHaveBeenCalled();
      },
    );
  });

  describe("an approved version whose search never started", () => {
    const startButton = () =>
      screen.getByRole("button", { name: "Start search for proposal 2" });

    it("offers Start search, stays approved and says the search has not started", () => {
      renderCard({ searchStartable: true, state: "approved" });
      expect(screen.getByText("Approved")).toBeInTheDocument();
      expect(
        screen.getByText("Approved, but the search has not started."),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Approving starts a search with Exa that costs up to $2.50.",
        ),
      ).toBeInTheDocument();
      expect(startButton()).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: /Request changes/u }),
      ).not.toBeInTheDocument();
    });

    it("posts the same fields as Approve, so the action starts the search", async () => {
      renderCard({ searchStartable: true, state: "approved" });
      fireEvent.click(startButton());
      await waitFor(() => expect(approveAction).toHaveBeenCalledOnce());
      expect(
        Object.fromEntries(approveAction.mock.calls[0]![1].entries()),
      ).toMatchObject({ lockVersion: "2", roleId, threadId, versionId });
    });

    it("asks for the time zone of a draft Role", async () => {
      renderCard({
        activation: draftRole,
        searchStartable: true,
        state: "approved",
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: "Role time zone" }),
        {
          target: { value: "Europe/London" },
        },
      );
      fireEvent.click(startButton());
      await waitFor(() => expect(approveAction).toHaveBeenCalledOnce());
      expect(approveAction.mock.calls[0]![1].get("timeZone")).toBe(
        "Europe/London",
      );
    });

    it("is blocked by a search or an answer, and offers nothing in a read-only chat", () => {
      const first = renderCard({
        blockedBy: "searching",
        searchStartable: true,
        state: "approved",
      });
      expect(startButton()).toBeDisabled();
      document.body.innerHTML = "";
      void first;
      renderCard({ readOnly: true, searchStartable: true, state: "approved" });
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("keeps the refusal on the card and still offers the button", async () => {
      approveAction.mockResolvedValue({
        code: "search-not-started",
        status: "error",
      });
      renderCard({ searchStartable: true, state: "approved" });
      fireEvent.click(startButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The proposal is approved, but the search could not start because something changed. Reload the page and use Start search.",
      );
      expect(startButton()).toBeInTheDocument();
    });
  });

  describe("approved", () => {
    it("reads Approved, drops the note and the buttons, and keeps the underlines", () => {
      renderCard({ state: "approved" });
      const container = document.body;
      expect(screen.getByText("Approved")).toBeInTheDocument();
      expect(
        screen.queryByText(
          "Underlined details are what I added to your request.",
        ),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/costs up to/u)).not.toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(container.querySelectorAll("[aria-description]")).toHaveLength(2);
    });
  });

  describe("superseded", () => {
    it("says it was replaced, shows no buttons and no note", () => {
      renderCard({ state: "superseded" });
      expect(
        screen.getByText("Replaced by a newer proposal"),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(
        screen.queryByText(
          "Underlined details are what I added to your request.",
        ),
      ).not.toBeInTheDocument();
    });
  });

  describe("stale", () => {
    it("disables both buttons and gives the reason", () => {
      renderCard({ state: "stale" });
      expect(approveButton()).toBeDisabled();
      expect(requestButton()).toBeDisabled();
      expect(
        screen.getByText(
          /This proposal is out of date: the search has changed since\./u,
        ),
      ).toBeInTheDocument();
      fireEvent.click(approveButton());
      expect(approveAction).not.toHaveBeenCalled();
    });
  });

  describe("refusals", () => {
    it.each<[SourcingProposalApproveActionState, string]>([
      [
        { code: "not-current-version", status: "error" },
        "The search changed before this was approved. Review the latest proposal.",
      ],
      [
        { code: "role-brain-not-approved", status: "error" },
        "The Role Brain needs approval before this can be approved.",
      ],
      [
        { code: "run-active", status: "error" },
        "A search is already running on this Role, so a new one could not start. Try again once it has finished or been stopped.",
      ],
      [
        { code: "other-thread-run-active", status: "error" },
        "Another chat on this Role is searching, so a new search could not start. Try again once it has finished or been stopped.",
      ],
      [
        { code: "plan-missing", status: "error" },
        "This proposal has no search plan, so no search was started. Ask the agent to propose it again.",
      ],
      [
        { code: "unavailable", status: "error" },
        "That approval couldn't be completed right now. Reload the page to see what was saved.",
      ],
      [
        {
          code: "activation-failed",
          reason: "role-brain-not-approved",
          status: "error",
        },
        "The proposal was approved, but the Role could not be activated because its Role Brain is not approved. No search was started.",
      ],
      [
        {
          code: "activation-failed",
          reason: "time-zone-missing",
          status: "error",
        },
        "Choose this Role's time zone before approving. Nothing was approved.",
      ],
    ])(
      "shows %j as a destructive alert under the buttons",
      async (state, text) => {
        approveAction.mockResolvedValue(state);
        renderCard();
        fireEvent.click(approveButton());

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(text);
        expect(alert).toHaveAttribute("data-slot", "alert");
        expect(
          approveButton().compareDocumentPosition(alert) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      },
    );
  });

  describe("Request changes", () => {
    it("replaces the buttons with an input that has focus", () => {
      renderCard();
      fireEvent.click(requestButton());
      expect(
        screen.getByRole("textbox", {
          name: "What should change in proposal 2?",
        }),
      ).toHaveFocus();
      expect(
        screen.queryByRole("button", { name: "Approve proposal 2" }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
    });

    it("sends the words as a message, then shows the buttons again", () => {
      const { onSend } = renderCard();
      fireEvent.click(requestButton());
      fireEvent.change(
        screen.getByRole("textbox", {
          name: "What should change in proposal 2?",
        }),
        {
          target: { value: "Only people who have sold to insurance companies" },
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Update" }));

      expect(onSend).toHaveBeenCalledExactlyOnceWith(
        "Only people who have sold to insurance companies",
      );
      expect(approveAction).not.toHaveBeenCalled();
      expect(approveButton()).toBeInTheDocument();
    });

    it("does not approve when Enter is pressed in the input", () => {
      const { onSend } = renderCard();
      fireEvent.click(requestButton());
      const input = screen.getByRole("textbox", {
        name: "What should change in proposal 2?",
      });
      fireEvent.change(input, { target: { value: "Narrower" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onSend).toHaveBeenCalledOnce();
      expect(approveAction).not.toHaveBeenCalled();
    });

    it("restores the buttons and puts focus back on Request changes on Escape", () => {
      const { onSend } = renderCard();
      fireEvent.click(requestButton());
      fireEvent.keyDown(
        screen.getByRole("textbox", {
          name: "What should change in proposal 2?",
        }),
        { key: "Escape" },
      );
      expect(onSend).not.toHaveBeenCalled();
      expect(approveButton()).toBeInTheDocument();
      expect(requestButton()).toHaveFocus();
    });

    it("is closed while a message cannot be sent", () => {
      renderCard({ sendDisabled: true });
      expect(requestButton()).toBeDisabled();
      expect(approveButton()).toBeEnabled();
    });
  });
});
