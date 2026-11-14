import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { SuppressionGate } from "./suppression-gate";

const suppressed = "00000000-0000-4000-8000-0000000000a1";
const allowed = "00000000-0000-4000-8000-0000000000a2";
const unchecked = "00000000-0000-4000-8000-0000000000a3";

function gate(
  personId: string,
  checkedPersonIds: readonly string[] | undefined,
  suppressedPersonIds: readonly string[] | undefined,
) {
  return (
    <SuppressionGate
      checkedPersonIds={checkedPersonIds}
      personId={personId}
      suppressedPersonIds={suppressedPersonIds}
    >
      <button type="button">Contact</button>
    </SuppressionGate>
  );
}

describe("SuppressionGate", () => {
  it("labels a suppressed person in words and offers no contact action", () => {
    renderWithIntl(gate(suppressed, [suppressed, allowed], [suppressed]));

    expect(screen.getByText("Suppressed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Contact" })).toBeNull();
  });

  it("offers the contact action to a checked person who is not suppressed", () => {
    renderWithIntl(gate(allowed, [suppressed, allowed], [suppressed]));

    expect(screen.getByRole("button", { name: "Contact" })).toBeVisible();
    expect(screen.queryByText("Suppressed")).toBeNull();
  });

  it("offers the action when the person was checked and nobody is suppressed", () => {
    renderWithIntl(gate(allowed, [allowed], []));

    expect(screen.getByRole("button", { name: "Contact" })).toBeVisible();
  });

  it("shows neither label nor action for a person the lists do not name as checked", () => {
    const { container } = renderWithIntl(
      gate(unchecked, [suppressed, allowed], [suppressed]),
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows neither label nor action when nobody was checked, as for a call streamed live", () => {
    const { container } = renderWithIntl(gate(allowed, undefined, undefined));

    expect(container).toBeEmptyDOMElement();
  });

  it("shows neither when the checked list is present but the suppressed list is not", () => {
    const { container } = renderWithIntl(gate(allowed, [allowed], undefined));

    expect(container).toBeEmptyDOMElement();
  });

  it("shows neither when the checked list is empty", () => {
    const { container } = renderWithIntl(gate(allowed, [], []));

    expect(container).toBeEmptyDOMElement();
  });

  it("labels a suppressed person even when the checked list omits them", () => {
    renderWithIntl(gate(suppressed, [], [suppressed]));

    expect(screen.getByText("Suppressed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Contact" })).toBeNull();
  });

  it("matches ids regardless of letter case", () => {
    renderWithIntl(
      gate(suppressed.toUpperCase(), [suppressed, allowed], [suppressed]),
    );

    expect(screen.getByText("Suppressed")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Contact" })).toBeNull();

    renderWithIntl(gate(allowed.toUpperCase(), [allowed], []));
    expect(screen.getByRole("button", { name: "Contact" })).toBeVisible();
  });

  it("does not render its children into the tree for a suppressed person", () => {
    const { container } = renderWithIntl(
      gate(suppressed, [suppressed], [suppressed]),
    );

    expect(container.querySelector("button")).toBeNull();
  });
});
