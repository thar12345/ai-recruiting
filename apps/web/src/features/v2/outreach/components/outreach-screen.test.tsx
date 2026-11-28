import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { sampleOutreachTemplates } from "../../sample-data/outreach";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { V2OutreachScreen } from "./outreach-screen";

vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn(
    (result: unknown, options?: { fail?: boolean }) =>
      options?.fail === true
        ? Promise.reject(new Error("Simulated"))
        : Promise.resolve(result),
  ),
}));

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<undefined>((done) => {
    resolve = () => done(undefined);
  });

  return { promise, resolve };
}

function renderScreen(initialTemplateId: "ae" | "fe" | "hod" | null = null) {
  return renderWithIntl(
    <V2OutreachScreen
      templates={sampleOutreachTemplates}
      initialTemplateId={initialTemplateId}
    />,
  );
}

function picker() {
  return screen.getByRole("group", { name: "Template" });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("V2OutreachScreen", () => {
  it("opens on the first template awaiting approval, with both actions", () => {
    renderScreen();

    expect(
      within(picker()).getByRole("button", {
        name: /Senior Account Executive · Northwind/u,
        pressed: true,
      }),
    ).toHaveTextContent("Awaiting your approval");
    expect(screen.getByText("Version 1")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Approve template" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Request changes" }),
    ).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Step 1" })).toBeVisible();
  });

  it("selects a step from the canvas and shows it in the editor", () => {
    renderScreen();
    const canvas = screen.getByRole("region", { name: "Sequence" });
    const second = within(canvas).getByRole("button", {
      name: /Step 2 of 3/u,
    });

    expect(second).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(second);

    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Step 2" })).toBeVisible();
    expect(
      screen.getByText(/Following up in case my last note got buried/u),
    ).toBeVisible();
    expect(within(canvas).getByText("Wait 4 days")).toBeVisible();
  });

  it("shows variables inline and in a list, never as inputs", () => {
    renderScreen();
    const editor = screen.getByRole("region", { name: "Step 1" });

    expect(
      within(editor).getByRole("list", { name: "Variables" }),
    ).toBeVisible();
    expect(within(editor).getAllByText("Variable: Role title").length).toBe(2);
    expect(
      within(editor).getByText("Variable: AI · personalised line"),
    ).toBeInTheDocument();
    expect(within(editor).queryByRole("textbox")).toBeNull();
  });

  it("returns to step 1 when another template is picked", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: /Step 3 of 3/u }));
    expect(screen.getByRole("heading", { name: "Step 3" })).toBeVisible();

    fireEvent.click(
      within(picker()).getByRole("button", { name: /Founding Engineer/u }),
    );

    expect(screen.getByRole("heading", { name: "Step 1" })).toBeVisible();
    expect(
      within(picker()).getByRole("button", { name: /Founding Engineer/u }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("walks through the request-changes errors, then sends the notes", async () => {
    renderScreen();
    const trigger = screen.getByRole("button", { name: "Request changes" });
    fireEvent.click(trigger);

    const field = screen.getByRole("textbox", { name: "What should change?" });
    expect(field).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Send to the AI" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Say what should change first.",
    );
    expect(field).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(field, { target: { value: "  FAIL " } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the AI" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your notes weren't sent. Nothing changed; try again.",
    );
    expect(field).toHaveValue("  FAIL ");
    expect(
      screen.getByRole("button", { name: "Approve template" }),
    ).toBeVisible();

    fireEvent.change(field, { target: { value: "Make step 1 shorter" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the AI" }));

    const note = await screen.findByText(
      "Sent back to the AI with your notes. The new version will appear here for approval.",
    );
    expect(note.closest('[role="status"]')).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: "Approve template" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      within(picker()).getByRole("button", {
        name: /Senior Account Executive/u,
      }),
    ).toHaveTextContent("Changes requested");
  });

  it("returns focus to Request changes when the panel is cancelled", () => {
    renderScreen();
    const trigger = screen.getByRole("button", { name: "Request changes" });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("approves after a pending state, with zeroed figures and focus on the note", async () => {
    const pending = deferred();
    vi.mocked(simulateSampleRequest).mockImplementationOnce(
      () => pending.promise as Promise<never>,
    );
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Approve template" }));

    expect(screen.getByRole("button", { name: "Approving…" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Request changes" }),
    ).toBeDisabled();

    pending.resolve();

    const note = await screen.findByText(
      "Template approved and frozen. Messages to approved candidates now send automatically from you@northwind.provena-mail.example.",
    );
    expect(note.closest('[role="status"]')).toHaveFocus();
    const stats = screen.getByRole("group", { name: "Sending so far" });
    expect(within(stats).getByText("contacted").nextSibling).toHaveTextContent(
      "0",
    );
    expect(within(stats).getByText("replied").nextSibling).toHaveTextContent(
      "0",
    );
    expect(within(stats).getByText("held").nextSibling).toHaveTextContent("0");
    expect(
      screen.queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
    expect(screen.getByText("No messages are being held.")).toBeVisible();
    expect(
      within(picker()).getByRole("button", {
        name: /Senior Account Executive/u,
      }),
    ).toHaveTextContent("Approved · sending");
    expect(
      screen.getByText(
        "This version is frozen. Any edit creates a new version that needs your approval before it sends.",
      ),
    ).toBeVisible();
  });

  it("keeps the template awaiting when approval fails", async () => {
    vi.mocked(simulateSampleRequest).mockRejectedValueOnce(
      new Error("Simulated"),
    );
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Approve template" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The template wasn't approved. Nothing changed; try again.",
    );
    expect(
      screen.getByRole("button", { name: "Approve template" }),
    ).toBeEnabled();
    expect(
      within(picker()).getByRole("button", {
        name: /Senior Account Executive/u,
      }),
    ).toHaveTextContent("Awaiting your approval");
  });

  it("opens on the template named by initialTemplateId, approved and frozen", () => {
    renderScreen("fe");

    expect(
      within(picker()).getByRole("button", {
        name: /Founding Engineer · String/u,
        pressed: true,
      }),
    ).toBeVisible();
    expect(screen.getByText("Version 2")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve template" }),
    ).toBeNull();
    expect(screen.getByText("33", { selector: "dd" })).toBeVisible();
    expect(screen.getByText("9", { selector: "dd" })).toBeVisible();
    expect(screen.getByText("1", { selector: "dd" })).toBeVisible();
    expect(
      screen
        .getByRole("region", { name: "Step 1" })
        .querySelector("textarea, input"),
    ).toBeNull();
  });

  it("falls back to the first template for an unknown role", () => {
    renderScreen(null);

    expect(
      within(picker()).getByRole("button", {
        name: /Senior Account Executive/u,
        pressed: true,
      }),
    ).toBeVisible();
  });

  it("shows an empty state without templates", () => {
    renderWithIntl(
      <V2OutreachScreen templates={[]} initialTemplateId={null} />,
    );

    expect(screen.getByText("No outreach templates yet")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Template" })).toBeNull();
  });

  it("sends nothing until a button is clicked", () => {
    renderScreen();

    expect(simulateSampleRequest).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Approve template" }),
    ).toBeEnabled();
  });
});
