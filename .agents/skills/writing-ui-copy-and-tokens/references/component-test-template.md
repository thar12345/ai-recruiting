# Component test template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```tsx
// Source: apps/web/src/features/triage/components/triage-unavailable-screen.test.tsx
// Copy this beside the component as <name>.test.tsx. Keep the catalog import
// path relative to the new file and assert copy through englishMessages.

import { within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { TriageUnavailableScreen } from "./triage-unavailable-screen";

describe("TriageUnavailableScreen", () => {
  it("states the separate-project boundary without fixture data or actions", () => {
    const view = renderWithIntl(<TriageUnavailableScreen />);
    const boundary = view.container.querySelector(
      '[data-slot="triage-unavailable"]',
    );

    expect(boundary).not.toBeNull();
    expect(
      within(boundary as HTMLElement).getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Triage.title,
      }),
    ).toBeVisible();
    expect(
      within(boundary as HTMLElement).getByRole("status"),
    ).toHaveTextContent(englishMessages.Product.Triage.unavailable.title);
    expect(within(boundary as HTMLElement).queryByRole("button")).toBeNull();
    expect(within(boundary as HTMLElement).queryByRole("tab")).toBeNull();
    expect(within(boundary as HTMLElement).queryByRole("textbox")).toBeNull();
    expect(within(boundary as HTMLElement).queryByRole("combobox")).toBeNull();
  });
});
```
