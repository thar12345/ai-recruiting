import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { candidateProfileSamples } from "@/features/v2/sample-data/chat/candidate-profile";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { CandidateProfilePart } from "./candidate-profile-part";
import type { CandidateProfileData } from "./schema";

const copy = englishMessages.V2.Chat.parts.candidateProfile;
const { approved, awaiting, partlyMet, secondLook } = candidateProfileSamples;

function render(
  data: CandidateProfileData,
  options: Parameters<typeof recordingV2ChatPartActions>[1] = {},
) {
  const recorded = recordingV2ChatPartActions({}, options);

  renderWithIntl(
    <CandidateProfilePart data={data} actions={recorded.actions} />,
  );

  return recorded;
}

function approveButton() {
  return screen.getByRole("button", { name: "Approve Tom Okafor" });
}

function rejectButton() {
  return screen.getByRole("button", { name: "Reject Tom Okafor" });
}

describe("CandidateProfilePart awaiting review", () => {
  it("shows the name, headline, verdict, meta line and verbatim evidence", () => {
    render(awaiting);

    expect(
      screen.getByRole("heading", { name: "Tom Okafor" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Product Engineer at Quillpay")).toBeVisible();
    expect(
      screen.getByText("London, UK · found by the Quillpay persona"),
    ).toBeVisible();
    expect(screen.getByText(copy.verdict.strong)).toBeInTheDocument();

    const list = screen.getByRole("list", { name: copy.mustHaves });

    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getAllByText(copy.status.met)).toHaveLength(3);
    for (const { quote } of awaiting.mustHaves) {
      expect(quote).toBeDefined();
      expect(within(list).getByText(quote ?? "").tagName).toBe("Q");
    }
  });

  it("writes every contact status out beside its channel", () => {
    render(awaiting);

    const chips = within(
      screen.getByRole("list", { name: copy.contact.label }),
    ).getAllByRole("listitem");

    expect(chips.map((chip) => chip.textContent)).toEqual([
      "Email · Pending",
      "Phone · Pending",
      "LinkedIn · Verified",
      "X · Pending",
    ]);
  });

  it("opens the approve proposal once, then replaces the buttons with a focused note", () => {
    const { calls } = render(awaiting);
    const approve = approveButton();

    fireEvent.click(approve);
    fireEvent.click(approve);

    expect(calls.openConfirmation).toEqual([
      { proposalId: "candidate-profile.approve-tom", override: undefined },
    ]);
    expect(
      screen.queryByRole("button", { name: "Approve Tom Okafor" }),
    ).toBeNull();
    const note = screen.getByRole("status");

    expect(note).toHaveTextContent(
      "Approval for Tom Okafor is waiting for your confirmation below.",
    );
    expect(note).toHaveFocus();
  });

  it("opens the reasons with focus on the first, and Escape returns focus to Reject", () => {
    render(awaiting);
    const reject = rejectButton();

    expect(reject).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(reject);

    const group = screen.getByRole("group", { name: "Why reject Tom Okafor?" });
    const reasons = within(group).getAllByRole("button");

    expect(reject).toHaveAttribute("aria-expanded", "true");
    expect(reject).toHaveAttribute("aria-controls", group.id);
    expect(reasons.map((reason) => reason.textContent)).toEqual([
      copy.reasons.wrong_level,
      copy.reasons.wrong_background,
      copy.reasons.wrong_company_type,
      copy.reasons.company_too_strong,
      copy.reasons.job_hopper,
      copy.reasons.location,
      copy.reasons.cancel,
    ]);
    expect(reasons[0]).toHaveFocus();

    fireEvent.keyDown(reasons[0] ?? group, { key: "Escape" });

    expect(screen.queryByRole("group", { name: /Why reject/u })).toBeNull();
    expect(rejectButton()).toHaveAttribute("aria-expanded", "false");
    expect(rejectButton()).toHaveFocus();
  });

  it("closes the reasons with Cancel and sends nothing", () => {
    const { calls } = render(awaiting);

    fireEvent.click(rejectButton());
    fireEvent.click(screen.getByRole("button", { name: copy.reasons.cancel }));

    expect(screen.queryByRole("group", { name: /Why reject/u })).toBeNull();
    expect(rejectButton()).toHaveFocus();
    expect(calls.openConfirmation).toEqual([]);
  });

  it("opens the reject proposal with the reason in its changes", () => {
    const { calls } = render(awaiting);

    fireEvent.click(rejectButton());
    fireEvent.click(
      screen.getByRole("button", { name: copy.reasons.wrong_background }),
    );

    expect(calls.openConfirmation).toEqual([
      {
        proposalId: "candidate-profile.reject-tom",
        override: {
          changes: [
            "Tom Okafor leaves the review queue",
            "Reason: Wrong background",
          ],
        },
      },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Rejection of Tom Okafor is waiting for your confirmation below.",
    );
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("keeps the buttons focusable but inert while a turn is in flight", () => {
    const { calls } = render(awaiting, { busy: true });

    for (const button of [approveButton(), rejectButton()]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
    }

    expect(screen.queryByRole("group", { name: /Why reject/u })).toBeNull();
    expect(calls.openConfirmation).toEqual([]);
  });

  it("links to LinkedIn in a new tab, and has no link without an address", () => {
    const { unmount } = renderWithIntl(
      <CandidateProfilePart
        data={awaiting}
        actions={recordingV2ChatPartActions().actions}
      />,
    );
    const link = screen.getByRole("link", {
      name: "Open Tom Okafor on LinkedIn (opens in a new tab)",
    });

    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("href", awaiting.linkedinUrl);
    unmount();

    render({ ...awaiting, linkedinUrl: undefined });

    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("CandidateProfilePart already approved", () => {
  it("shows the stage and no decision buttons", () => {
    render(approved);

    expect(screen.getByRole("heading", { name: "Aiko Tanaka" })).toBeVisible();
    expect(
      screen.getByText("With client · submitted to String on 24 Nov"),
    ).toBeVisible();
    expect(screen.getByText(copy.stage.label)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      within(screen.getByRole("list", { name: copy.contact.label }))
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual([
      "Email · Verified",
      "Phone · Not found",
      "LinkedIn · Verified",
      "X · Not found",
    ]);
  });

  it("names the stage alone when there is no detail", () => {
    render({ ...approved, decision: { state: "decided", stage: "replied" } });

    expect(screen.getByText(copy.stage.replied)).toBeVisible();
  });
});

describe("CandidateProfilePart partly met", () => {
  it("shows the unclear reading with its note outside any quotation", () => {
    render(partlyMet);

    expect(screen.getByText(copy.verdict.maybe)).toBeVisible();
    expect(screen.getByText(copy.status.unclear)).toBeVisible();
    const note = screen.getByText(
      "Joined Tessellate in 2023; its stage then isn't on the profile",
    );

    expect(note.closest("q")).toBeNull();
    expect(note.tagName).toBe("P");
  });
});

describe("CandidateProfilePart second look", () => {
  it("shows the second look verdict and the not met reading with its note", () => {
    render(secondLook);

    expect(screen.getByText(copy.verdict.secondLook)).toBeVisible();
    expect(screen.getByText(copy.status.notMet)).toBeVisible();
    expect(
      screen
        .getByText(/Four years on backend and internal tools/u)
        .closest("q"),
    ).toBeNull();
  });
});
