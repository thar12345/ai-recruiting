import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { V2Card } from "./v2-card";
import { V2CountCard } from "./v2-count-card";
import { V2EmptyState } from "./v2-empty-state";
import { V2PageHeader } from "./v2-page-header";
import { V2SectionCard } from "./v2-section-card";
import { V2Tag } from "./v2-tag";

describe("V2 cards and text", () => {
  it("shows one h1 with its actions", () => {
    render(
      <V2PageHeader
        title="Roles"
        actions={<button type="button">Go</button>}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Roles" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Go" })).toBeVisible();
  });

  it("draws a dashed card for a record still being set up", () => {
    const { container } = render(<V2Card dashed />);

    expect(container.firstElementChild).toHaveClass("border-dashed");
  });

  it("names a section card by its heading, at the level asked for", () => {
    render(
      <V2SectionCard
        title="Due today"
        headingLevel={3}
        action={<button type="button">All</button>}
      >
        <p>Content</p>
      </V2SectionCard>,
    );

    expect(
      screen.getByRole("heading", { level: 3, name: "Due today" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Due today" })).toHaveTextContent(
      "Content",
    );
  });

  it("shows a count card's figure, detail and action", () => {
    render(
      <V2CountCard
        label="Replies held for you"
        value={2}
        detail="Questions the Brains can't answer"
        action={<button type="button">Open triage</button>}
      />,
    );

    expect(screen.getByText("Replies held for you")).toBeVisible();
    expect(screen.getByText("2")).toBeVisible();
    expect(screen.getByText("Questions the Brains can't answer")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open triage" })).toBeVisible();
  });

  it("keeps a tag's meaning in its text", () => {
    render(<V2Tag tone="warning">Overdue</V2Tag>);

    expect(screen.getByText("Overdue")).toHaveClass("bg-v2-warning-tint");
  });

  it("says what is missing in an empty state", () => {
    render(<V2EmptyState title="Nothing yet" description="Add one" />);

    expect(screen.getByText("Nothing yet")).toBeVisible();
    expect(screen.getByText("Add one")).toBeVisible();
  });
});
