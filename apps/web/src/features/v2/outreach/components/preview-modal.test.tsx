import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { sampleOutreachTemplates } from "../../sample-data/outreach";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { V2OutreachScreen } from "./outreach-screen";

vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn((result: unknown) => Promise.resolve(result)),
}));

function renderScreen() {
  return renderWithIntl(
    <V2OutreachScreen
      templates={sampleOutreachTemplates}
      initialTemplateId="ae"
    />,
  );
}

function openPreview() {
  const trigger = screen.getByRole("button", { name: "Preview and test" });
  trigger.focus();
  fireEvent.click(trigger);

  return {
    dialog: screen.getByRole("dialog", { name: "Preview and test" }),
    trigger,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("the preview and test dialog", () => {
  it("opens as a dialog with the first candidate's filled email", () => {
    renderScreen();
    const { dialog } = openPreview();

    expect(
      within(dialog).getByText("Senior Account Executive · Northwind"),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Daniel Reyes · d•••@quillpay.example"),
    ).toBeVisible();
    expect(within(dialog).getByText("Hi Daniel,")).toBeVisible();
    expect(
      within(dialog).getByText("Senior Account Executive at Northwind"),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        /closing mid-market fintech accounts at Quillpay/u,
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Shows step 1 exactly as this candidate would receive it.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        "Your Name · you@northwind.provena-mail.example",
      ),
    ).toBeVisible();
  });

  it("previews the step that is selected", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: /Step 2 of 3/u }));
    const { dialog } = openPreview();

    expect(
      within(dialog).getByText("Re: Senior Account Executive at Northwind"),
    ).toBeVisible();
    expect(within(dialog).getByText(/Shows step 2 exactly/u)).toBeVisible();
  });

  it("switches candidate with the arrow keys and refills the email", async () => {
    renderScreen();
    const { dialog } = openPreview();
    const group = within(dialog).getByRole("radiogroup", { name: "Candidate" });
    const daniel = within(group).getByRole("radio", { name: /Daniel Reyes/u });

    expect(daniel).toBeChecked();
    daniel.focus();
    fireEvent.keyDown(daniel, { key: "ArrowRight" });

    await expect
      .poll(() =>
        within(group)
          .getByRole("radio", { name: /Maya Brooks/u })
          .getAttribute("aria-checked"),
      )
      .toBe("true");
    expect(within(dialog).getByText("Hi Maya,")).toBeVisible();
    expect(
      within(dialog).getByText("Maya Brooks · m•••@ledgerline.example"),
    ).toBeVisible();
  });

  it("sends a simulated test to the signed-in sample account only", async () => {
    renderScreen();
    const { dialog } = openPreview();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send test to me" }),
    );

    expect(
      await within(dialog).findByText(
        "Test sent to you@example.com. Nothing was sent to the candidate.",
      ),
    ).toBeVisible();
    expect(simulateSampleRequest).toHaveBeenCalledTimes(1);
  });

  it("shows a pending label while the test is sending", () => {
    vi.mocked(simulateSampleRequest).mockImplementationOnce(
      () => new Promise<never>(() => undefined),
    );
    renderScreen();
    const { dialog } = openPreview();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send test to me" }),
    );

    expect(
      within(dialog).getByRole("button", { name: "Sending test…" }),
    ).toBeDisabled();
  });

  it("says the test was not sent when the simulated send fails", async () => {
    vi.mocked(simulateSampleRequest).mockRejectedValueOnce(
      new Error("Simulated"),
    );
    renderScreen();
    const { dialog } = openPreview();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send test to me" }),
    );

    expect(
      await within(dialog).findByText(
        "The test wasn't sent. Nothing went to anyone; try again.",
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Send test to me" }),
    ).toBeEnabled();
  });

  it("clears the test result when the candidate changes", async () => {
    renderScreen();
    const { dialog } = openPreview();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send test to me" }),
    );
    await within(dialog).findByText(/Test sent to you@example.com/u);

    fireEvent.click(
      within(dialog).getByRole("radio", { name: /Maya Brooks/u }),
    );

    expect(within(dialog).queryByText(/Test sent to/u)).toBeNull();
    expect(within(dialog).getByText(/Shows step 1 exactly/u)).toBeVisible();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    renderScreen();
    const { dialog, trigger } = openPreview();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("closes from the close button", async () => {
    renderScreen();
    const { dialog } = openPreview();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
  });
});
