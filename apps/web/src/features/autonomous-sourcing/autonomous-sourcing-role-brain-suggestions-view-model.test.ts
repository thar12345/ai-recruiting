import { describe, expect, it } from "vitest";

import {
  applicationSuggestionsView,
  emptyApplicationSuggestionsView,
  emptyScreenSuggestionsView,
  screenSuggestionsView,
  suggestionsRoleId,
} from "./autonomous-sourcing-role-brain-suggestions-test-fixtures";
import { toAutonomousSourcingRoleBrainSuggestionsScreenView } from "./autonomous-sourcing-role-brain-suggestions-view-model";

describe("toAutonomousSourcingRoleBrainSuggestionsScreenView", () => {
  it("turns dates into ISO text and lock versions into digits, and keeps the database's order", () => {
    expect(
      toAutonomousSourcingRoleBrainSuggestionsScreenView(
        suggestionsRoleId,
        applicationSuggestionsView,
      ),
    ).toEqual(screenSuggestionsView);
  });

  it("names the closed suggestions earlier, and carries their closing, never an approved version", () => {
    const view = toAutonomousSourcingRoleBrainSuggestionsScreenView(
      suggestionsRoleId,
      applicationSuggestionsView,
    );
    expect(view.earlier.map((suggestion) => suggestion.status)).toEqual([
      "dismissed",
      "out_of_date",
    ]);
    expect(view.earlier[0]).toMatchObject({
      resolvedAt: "2026-11-11T09:30:00.000Z",
      resolvedByName: "Synthetic Member",
    });
    expect(JSON.stringify(view)).not.toContain(
      "00000000-0000-4000-8000-000000000901",
    );
  });

  it("carries a pending edit and the threshold", () => {
    const view = toAutonomousSourcingRoleBrainSuggestionsScreenView(
      suggestionsRoleId,
      {
        ...applicationSuggestionsView,
        roleBrain: {
          ...applicationSuggestionsView.roleBrain,
          editPending: true,
        },
        threshold: 3,
      },
    );
    expect(view).toMatchObject({ editPending: true, threshold: 3 });
  });

  it("projects a Role with nothing raised as an empty ready view", () => {
    expect(
      toAutonomousSourcingRoleBrainSuggestionsScreenView(
        suggestionsRoleId,
        emptyApplicationSuggestionsView,
      ),
    ).toEqual(emptyScreenSuggestionsView);
  });

  it("keeps a lock version beyond the safe integer range exact", () => {
    const view = toAutonomousSourcingRoleBrainSuggestionsScreenView(
      suggestionsRoleId,
      {
        ...applicationSuggestionsView,
        open: [
          {
            ...applicationSuggestionsView.open[0]!,
            lockVersion: BigInt("9007199254740993"),
          },
        ],
      },
    );
    expect(view.open[0]!.lockVersion).toBe("9007199254740993");
  });

  it("returns a frozen view the client cannot change", () => {
    const view = toAutonomousSourcingRoleBrainSuggestionsScreenView(
      suggestionsRoleId,
      applicationSuggestionsView,
    );
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.open)).toBe(true);
    expect(Object.isFrozen(view.open[0])).toBe(true);
    expect(Object.isFrozen(view.open[0]!.decisions[0])).toBe(true);
  });
});
