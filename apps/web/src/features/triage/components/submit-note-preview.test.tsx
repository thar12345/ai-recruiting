import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SubmitNotePreview } from "./submit-note-preview";

describe("Submit note preview", () => {
  it("renders headings, bullet points and emphasis as readable content", () => {
    renderWithIntl(
      <SubmitNotePreview
        note={
          "## Relevant experience\n- Built **outbound** at Example Labs.\n- Interested in *technical sales*."
        }
      />,
    );
    expect(
      screen.getByRole("region", {
        name: englishMessages.Product.Triage.submit.notePreview,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Relevant experience" }),
    ).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("outbound").tagName).toBe("STRONG");
    expect(screen.getByText("technical sales").tagName).toBe("EM");
  });

  it("does not render untrusted HTML, images or executable links", () => {
    const view = renderWithIntl(
      <SubmitNotePreview
        note={
          '<script>alert("unsafe")</script>\n\n![tracking](https://untrusted.example.invalid/image)\n\n[Readable text](javascript:alert(1))'
        }
      />,
    );
    expect(view.container.querySelector("script")).toBeNull();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("a")).toBeNull();
    expect(screen.getByText("Readable text")).toBeVisible();
  });
});
