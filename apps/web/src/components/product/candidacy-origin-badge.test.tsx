import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { CandidacyOriginBadge } from "./candidacy-origin-badge";

const words = englishMessages.Product.Role.candidates.origin.autonomousSourcing;

describe("CandidacyOriginBadge", () => {
  it("says Autonomously sourced in words for an autonomous candidacy", () => {
    renderWithIntl(<CandidacyOriginBadge origin="autonomous_sourcing" />);

    expect(words).toBe("Autonomously sourced");
    expect(screen.getByText(words)).toBeVisible();
  });

  it("wraps so it fits a phone width and stays neutral in colour", () => {
    renderWithIntl(<CandidacyOriginBadge origin="autonomous_sourcing" />);

    const badge = screen.getByText(words);
    expect(badge.className).toContain("whitespace-normal");
    expect(badge.className).toContain("max-w-full");
    expect(badge.className).toContain("text-foreground");
  });

  it("draws nothing for the default origin", () => {
    const { container } = renderWithIntl(
      <CandidacyOriginBadge origin="sourcing" />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText(words)).toBeNull();
  });
});
