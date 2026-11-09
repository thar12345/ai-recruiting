import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

import type {
  SubmitCardImageChecks,
  SubmitCardPreview as Card,
  SubmitTranscriptPreview,
} from "../triage-action-state";
import {
  SubmitCardPreview,
  type SubmitCardPreviewState,
} from "./submit-card-preview";

const copy = englishMessages.Product.Triage.submit.card;

const card: Card = Object.freeze({
  candidateName: "Dana Fox",
  cplFirstName: "Sam",
  headline: null,
  linkedinUrl: null,
  presentation: Object.freeze({
    employerLogoUrl: "https://plaid.example.test/favicon.png",
    employerName: "Plaid",
    photoUrl: "https://media.example.test/dana.jpg",
  }),
  roleTitle: "Sr SDR",
});

const accepted: SubmitCardImageChecks = { logo: "accepted", photo: "accepted" };

const transcript: SubmitTranscriptPreview = {
  formatterVersion: 2,
  lines: [
    {
      at: "2026-10-28T09:00:00+00:00",
      author: "Sarah Chen",
      body: "<p>Hi Dana</p>",
      direction: "outbound",
    },
    {
      at: "2026-11-02T09:00:00+00:00",
      author: "Dana Fox",
      body: "Sounds good.",
      direction: "inbound",
    },
  ],
};

function loaded(
  overrides: Partial<
    Extract<SubmitCardPreviewState, { status: "loaded" }>
  > = {},
): SubmitCardPreviewState {
  return {
    card,
    imageChecks: accepted,
    status: "loaded",
    transcript,
    ...overrides,
  };
}

function renderPreview(
  overrides: Partial<Parameters<typeof SubmitCardPreview>[0]> = {},
) {
  const props = {
    disabled: false,
    employerLogoRemoved: false,
    note: "Strong outbound record.",
    onEmployerLogoRemovedChange: vi.fn<(removed: boolean) => void>(),
    onRetry: vi.fn<() => void>(),
    state: loaded(),
    ...overrides,
  };
  return { ...renderWithIntl(<SubmitCardPreview {...props} />), props };
}

function cardMessage() {
  return screen.getByRole("article", { name: "Slack card for Dana Fox" });
}

describe("SubmitCardPreview", () => {
  it("renders pasted Markdown headings and bullet labels in bold", () => {
    renderPreview({
      note: "**Background**\n- **Growth:** Built the team.\n\n# Green flags\n• *Ownership:* Led launches.",
    });
    const message = within(cardMessage());
    for (const text of ["Background", "Growth:", "Green flags", "Ownership:"]) {
      expect(message.getByText(text).tagName).toBe("STRONG");
    }
    expect(cardMessage()).not.toHaveTextContent("**");
  });

  it("keeps the photo when the source has no headline or employer logo", () => {
    renderPreview({
      state: loaded({
        card: {
          ...card,
          presentation: {
            ...card.presentation,
            employerLogoUrl: null,
            employerName: null,
          },
        },
      }),
    });
    expect(
      screen.getByRole("img", { name: "Photo of Dana Fox" }),
    ).toBeVisible();
    expect(within(cardMessage()).getAllByRole("img")).toHaveLength(1);
    expect(screen.queryByText(copy.imagesDropped)).toBeNull();
    expect(screen.queryByRole("button", { name: copy.removeLogo })).toBeNull();
  });
  it("draws the card as a Provena app message with its facts", () => {
    renderPreview();
    const message = cardMessage();
    expect(within(message).getByText(copy.sender)).toBeVisible();
    expect(within(message).getByText(copy.appBadge)).toBeVisible();
    expect(message).toHaveTextContent("Dana Fox");
    expect(message).toHaveTextContent("No LinkedIn on file");
    expect(message).toHaveTextContent("Strong outbound record.");
    expect(
      within(message).getByRole("img", { name: "Photo of Dana Fox" }),
    ).toHaveClass("size-18");
    expect(
      within(message).getByRole("img", { name: "Plaid logo" }),
    ).toHaveClass("size-5");
  });

  it("draws every thread reply delivery would post, as inert text", () => {
    renderPreview();
    const thread = screen.getByRole("region", {
      name: "1 reply in the card's thread",
    });
    const reply = within(thread).getByRole("article", {
      name: "Thread reply 1 of 1",
    });
    expect(reply).toHaveTextContent(/Email thread with Dana Fox, as of/u);
    expect(within(reply).getByText("<p>Hi Dana</p>")).toBeVisible();
    expect(within(reply).getByText("Sarah Chen")).toBeVisible();
    expect(within(reply).getAllByRole("separator")).toHaveLength(2);
    expect(within(reply).queryByRole("img")).toBeNull();
  });

  it("offers the logo control as a native, focusable button", () => {
    const { props } = renderPreview();
    const control = screen.getByRole("button", { name: copy.removeLogo });
    expect(control.tagName).toBe("BUTTON");
    expect(control).toHaveAttribute("type", "button");
    control.focus();
    expect(control).toHaveFocus();
    fireEvent.click(control);
    expect(props.onEmployerLogoRemovedChange).toHaveBeenCalledWith(true);
  });

  it("states a removal in text, not by colour, and offers the undo", () => {
    const { props } = renderPreview({ employerLogoRemoved: true });
    expect(screen.queryByRole("img", { name: "Plaid logo" })).toBeNull();
    expect(
      screen.getByText(
        "Logo removed from this card only. It will show Plaid without a logo.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: copy.keepLogo }));
    expect(props.onEmployerLogoRemovedChange).toHaveBeenCalledWith(false);
  });

  it("holds the logo choice while Submit is pending", () => {
    renderPreview({ disabled: true });
    expect(
      screen.getByRole("button", { name: copy.removeLogo }),
    ).toBeDisabled();
  });

  it("draws the card without both images when the host refuses one", () => {
    renderPreview({
      state: loaded({ imageChecks: { ...accepted, logo: "refused" } }),
    });
    expect(within(cardMessage()).queryByRole("img")).toBeNull();
    expect(within(cardMessage()).getByText("Plaid")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(copy.imagesDropped);
  });

  it("draws the card without both images once one does not load here", () => {
    renderPreview();
    fireEvent.error(screen.getByRole("img", { name: "Photo of Dana Fox" }));
    expect(within(cardMessage()).queryByRole("img")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(copy.imagesDropped);
  });

  it("keeps an unverified image and says it could not be checked", () => {
    renderPreview({
      state: loaded({ imageChecks: { ...accepted, photo: "unverified" } }),
    });
    expect(
      screen.getByRole("img", { name: "Photo of Dana Fox" }),
    ).toBeVisible();
    expect(screen.getByText(copy.imagesUnverified)).toBeVisible();
  });

  it("shows the note placeholder while there is no note", () => {
    renderPreview({ note: "   " });
    expect(screen.getByText(copy.noteEmpty)).toBeVisible();
  });

  it("draws loading and a retryable failure", () => {
    const { rerender, props } = renderPreview({ state: { status: "loading" } });
    expect(screen.getByRole("region", { name: copy.title })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    rerender(<SubmitCardPreview {...props} state={{ status: "failed" }} />);
    expect(screen.getByText(copy.failed)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });
});
