import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

import type { SubmitCardPreview as Card } from "../triage-action-state";
import { SubmitCardPreview } from "./submit-card-preview";

const copy = englishMessages.Product.Triage.submit.card;

const card: Card = Object.freeze({
  candidateName: "Dana Fox",
  cplFirstName: "Sam",
  headline: null,
  linkedinUrl: null,
  presentation: Object.freeze({
    employerLogoUrl: "https://plaid.example.test/favicon.ico",
    employerName: "Plaid",
    photoUrl: "https://media.example.test/dana.jpg",
  }),
  roleTitle: "Sr SDR",
});

function renderPreview(
  overrides: Partial<Parameters<typeof SubmitCardPreview>[0]> = {},
) {
  const props = {
    disabled: false,
    employerLogoRemoved: false,
    note: "Strong outbound record.",
    onEmployerLogoRemovedChange: vi.fn(),
    onRetry: vi.fn(),
    state: { card, status: "loaded" } as const,
    ...overrides,
  };
  return { ...renderWithIntl(<SubmitCardPreview {...props} />), props };
}

describe("SubmitCardPreview", () => {
  it("is a labelled region drawing the card's facts without a headline or LinkedIn", () => {
    renderPreview();
    const region = screen.getByRole("region", { name: copy.title });
    expect(region).toHaveTextContent("Dana Fox");
    expect(region).toHaveTextContent("No LinkedIn on file");
    expect(region).toHaveTextContent("Strong outbound record.");
    expect(screen.getByText(copy.buttonsNote)).toBeVisible();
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

  it("marks a photo that did not load and keeps its place", () => {
    renderPreview();
    fireEvent.error(screen.getByRole("img", { name: "Photo of Dana Fox" }));
    expect(
      screen.getByRole("img", { name: "Photo of Dana Fox did not load" }),
    ).toHaveClass("size-16");
    expect(screen.getByText(copy.photoFailed)).toBeVisible();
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
