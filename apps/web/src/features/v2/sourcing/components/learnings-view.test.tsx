import { fireEvent, screen } from "@testing-library/react";
import { useReducer } from "react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleSourcingByRole } from "../../sample-data/sourcing";
import { createInitialSourcingState, sourcingReducer } from "../sourcing-state";
import { LearningsView } from "./learnings-view";

const copy = englishMessages.V2.Sourcing.learnings;

function Harness({ roleId }: Readonly<{ roleId: "fe" | "ae" }>) {
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );
  const sample = sampleSourcingByRole[roleId];

  return (
    <LearningsView
      learnings={sample.learnings}
      suggestion={sample.suggestion}
      suggestionOutcome={state[roleId].suggestionOutcome}
      onResolveSuggestion={(outcome) =>
        dispatch({ roleId, type: "resolveSuggestion", outcome })
      }
    />
  );
}

describe("LearningsView", () => {
  it("shows the suggestion, then the lessons with who wrote them", () => {
    renderWithIntl(<Harness roleId="fe" />);

    expect(screen.getByText(copy.suggestion.eyebrow)).toBeVisible();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: /TypeScript or a similar typed language/u,
      }),
    ).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("7 decisions")).toBeVisible();
    expect(screen.getAllByText(copy.authorAgent)).toHaveLength(3);
    expect(screen.getByText("Your Name")).toBeVisible();
  });

  it("accepting only marks it done and says the Role Brain is edited by hand", () => {
    renderWithIntl(<Harness roleId="fe" />);

    fireEvent.click(
      screen.getByRole("button", { name: copy.suggestion.accept }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      copy.suggestion.accepted,
    );
    expect(
      screen.queryByRole("button", { name: copy.suggestion.accept }),
    ).toBeNull();
    expect(screen.queryByText(copy.suggestion.eyebrow)).toBeNull();
  });

  it("dismissing says the suggestion was dismissed", () => {
    renderWithIntl(<Harness roleId="fe" />);

    fireEvent.click(
      screen.getByRole("button", { name: copy.suggestion.dismiss }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      copy.suggestion.dismissed,
    );
  });

  it("says when there are no lessons yet", () => {
    renderWithIntl(<Harness roleId="ae" />);

    expect(screen.getByText(copy.empty)).toBeVisible();
    expect(screen.queryByText(copy.suggestion.eyebrow)).toBeNull();
  });
});
