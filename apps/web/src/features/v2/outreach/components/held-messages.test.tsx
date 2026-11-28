import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { sampleOutreachTemplates } from "../../sample-data/outreach";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { V2OutreachScreen } from "./outreach-screen";

vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn((result: unknown) => Promise.resolve(result)),
}));

function renderScreen(id: "fe" | "hod" | "ae" = "fe") {
  return renderWithIntl(
    <V2OutreachScreen
      templates={sampleOutreachTemplates}
      initialTemplateId={id}
    />,
  );
}

function heldSection() {
  return screen.getByRole("region", { name: "Held for you" });
}

function heldFigure() {
  const stats = screen.getByRole("group", { name: "Sending so far" });

  return within(stats).getByText("held").nextSibling;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Held for you", () => {
  it("lists the held message with its reason, line and three actions", () => {
    renderScreen();
    const article = within(heldSection()).getByRole("article");

    expect(within(article).getByText("Ben Carter")).toBeVisible();
    expect(
      within(article).getByText("Software Engineer · Brightforge · Step 1"),
    ).toBeVisible();
    expect(within(article).getByText("Held")).toBeVisible();
    expect(within(article).getByText("Why it was held:")).toBeVisible();
    expect(
      within(article).getByText(
        /mentions a conference talk the profile doesn't confirm/u,
      ),
    ).toBeVisible();
    expect(
      within(article).getByText(/Loved your talk on streaming rendering/u),
    ).toBeVisible();
    for (const name of [
      "Approve and send",
      "Send without that line",
      "Don't send",
    ]) {
      expect(within(article).getByRole("button", { name })).toBeEnabled();
    }
    expect(heldFigure()).toHaveTextContent("1");
  });

  it.each([
    ["Approve and send", "Ben Carter: sent as written."],
    [
      "Send without that line",
      "Ben Carter: sent without the personalised line.",
    ],
    ["Don't send", "Ben Carter: not sent."],
  ])(
    "resolves with %s, records the outcome and updates the figure",
    async (action, note) => {
      renderScreen();

      fireEvent.click(
        within(heldSection()).getByRole("button", { name: action }),
      );

      expect(await screen.findByText(note)).toBeVisible();
      expect(within(heldSection()).queryByRole("article")).toBeNull();
      expect(
        within(heldSection()).getByText("No messages are being held."),
      ).toBeVisible();
      expect(heldFigure()).toHaveTextContent("0");
      expect(
        within(heldSection()).getByRole("heading", { name: "Held for you" }),
      ).toHaveFocus();
    },
  );

  it("shows a pending label and disables the actions while resolving", () => {
    vi.mocked(simulateSampleRequest).mockImplementationOnce(
      () => new Promise<never>(() => undefined),
    );
    renderScreen();

    fireEvent.click(
      within(heldSection()).getByRole("button", { name: "Don't send" }),
    );

    const article = within(heldSection()).getByRole("article");
    expect(
      within(article).getByRole("button", { name: "Working…" }),
    ).toBeDisabled();
    expect(
      within(article).getByRole("button", { name: "Send without that line" }),
    ).toBeDisabled();
    expect(
      within(article).getByRole("button", { name: "Don't send" }),
    ).toBeDisabled();
  });

  it("keeps the message and shows an error when the update fails", async () => {
    vi.mocked(simulateSampleRequest).mockRejectedValueOnce(
      new Error("Simulated"),
    );
    renderScreen();

    fireEvent.click(
      within(heldSection()).getByRole("button", { name: "Approve and send" }),
    );

    expect(await within(heldSection()).findByRole("alert")).toHaveTextContent(
      "That message wasn't updated. Nothing was sent; try again.",
    );
    expect(within(heldSection()).getByRole("article")).toBeVisible();
    expect(heldFigure()).toHaveTextContent("1");
  });

  it("shows the empty state when nothing is held", () => {
    renderScreen("hod");

    expect(
      within(heldSection()).getByText("No messages are being held."),
    ).toBeVisible();
    expect(within(heldSection()).queryByRole("article")).toBeNull();
  });

  it("is hidden while the template still awaits approval", () => {
    renderScreen("ae");

    expect(screen.queryByRole("region", { name: "Held for you" })).toBeNull();
  });
});
