import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  roleTranscriptRefineRequestFixture,
  roleTranscriptRequestFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  RoleTranscriptCardView,
  type RoleTranscriptCardPhase,
  type RoleTranscriptCardViewProps,
} from "./role-transcript-card-view";

const modelOf = toolResultViews.role_transcript_request.toModel;

const editing: RoleTranscriptCardPhase = { error: null, kind: "editing" };

function draw(overrides: Partial<RoleTranscriptCardViewProps> = {}) {
  const handlers = {
    onFileChange: vi.fn(),
    onMethodChange: vi.fn(),
    onRetry: vi.fn(),
    onSubmit: vi.fn(),
    onTextChange: vi.fn(),
    onUsePrompt: vi.fn(),
  };
  renderWithIntl(
    <RoleTranscriptCardView
      access="owner"
      canUsePrompt={false}
      fileName={null}
      method="paste"
      model={modelOf(roleTranscriptRequestFixture)}
      phase={editing}
      text=""
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

const added = (
  watch: Extract<RoleTranscriptCardPhase, { kind: "added" }>["watch"],
  extraction: "generation" | "refinement" = "generation",
  retrying = false,
): RoleTranscriptCardPhase => ({
  extraction,
  kind: "added",
  retrying,
  versionNumber: 2,
  watch,
});

describe("RoleTranscriptCardView", () => {
  it("names the Company and the Role, links to the Role and says what submitting does", () => {
    draw();

    const card = screen.getByRole("group", { name: "Add a transcript" });
    expect(
      within(card).getByRole("link", {
        name: "Staff Engineer at Northwind Synthetic",
      }),
    ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
    expect(
      within(card).getByText(/starts extracting the Role Brain/u),
    ).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "Add transcript and extract" }),
    ).toBeDisabled();
  });

  it("says a Role with a Role Brain gets proposed changes", () => {
    draw({
      model: modelOf(roleTranscriptRefineRequestFixture),
      text: "Manager: hi",
    });

    expect(
      screen.getByText(/proposes changes to its Role Brain/u),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Add transcript and propose changes",
      }),
    ).toBeEnabled();
  });

  it("submits the typed text with the button and with the form, and edits through the box", () => {
    const handlers = draw({ text: "Manager: hi" });

    fireEvent.change(screen.getByRole("textbox", { name: "Transcript text" }), {
      target: { value: "Manager: hello" },
    });
    expect(handlers.onTextChange).toHaveBeenCalledWith("Manager: hello");
    fireEvent.click(
      screen.getByRole("button", { name: "Add transcript and extract" }),
    );
    expect(handlers.onSubmit).toHaveBeenCalledOnce();
  });

  it("does not submit a blank text, and says it is private to the Role", () => {
    const handlers = draw({ text: "   " });

    fireEvent.submit(
      screen
        .getByRole("button", { name: "Add transcript and extract" })
        .closest("form")!,
    );
    expect(handlers.onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/never sent as a chat message/u)).toBeVisible();
  });

  it("offers the Member's own message only when there is one, and copies it on request", () => {
    const without = draw();
    expect(
      screen.queryByRole("button", { name: "Use the text from your message" }),
    ).toBeNull();
    expect(without.onUsePrompt).not.toHaveBeenCalled();
  });

  it("copies the message into the box when asked", () => {
    const handlers = draw({ canUsePrompt: true });

    fireEvent.click(
      screen.getByRole("button", { name: "Use the text from your message" }),
    );
    expect(handlers.onUsePrompt).toHaveBeenCalledOnce();
    expect(handlers.onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Nothing is added until you submit/u),
    ).toBeVisible();
  });

  it("switches to a file upload and submits once a file is chosen", () => {
    const handlers = draw({ fileName: "intake.vtt", method: "upload" });

    expect(screen.getByLabelText("Transcript file")).toHaveAttribute(
      "accept",
      ".txt,text/plain,.md,text/markdown,.vtt,text/vtt",
    );
    expect(screen.getByText(".txt, .md or .vtt, up to 900 KB")).toBeVisible();
    const file = new File(["Manager: hi"], "intake.txt", {
      type: "text/plain",
    });
    fireEvent.change(screen.getByLabelText("Transcript file"), {
      target: { files: [file] },
    });
    expect(handlers.onFileChange).toHaveBeenCalledWith(file);
    expect(
      screen.getByRole("button", { name: "Add transcript and extract" }),
    ).toBeEnabled();
  });

  it("keeps submit off for an upload with no file", () => {
    draw({ method: "upload" });

    expect(
      screen.getByRole("button", { name: "Add transcript and extract" }),
    ).toBeDisabled();
  });

  it("asks the card for the other method when the Member switches tabs", () => {
    const handlers = draw();

    fireEvent.click(screen.getByRole("tab", { name: "Upload file" }));
    expect(handlers.onMethodChange).toHaveBeenCalledWith("upload");
  });

  it("disables the form and the button while a submit is pending", () => {
    draw({ phase: { kind: "submitting" }, text: "Manager: hi" });

    const button = screen.getByRole("button", { name: "Adding…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("textbox", { name: "Transcript text" }),
    ).toBeDisabled();
  });

  it.each([
    ["too_large", "The transcript exceeds the 900 KB limit."],
    ["empty", "Add transcript text before saving."],
    [
      "role_archived",
      "This role is archived, so transcripts can no longer be added.",
    ],
    [
      "unavailable",
      "Transcript storage is temporarily unavailable. Nothing was saved.",
    ],
    [
      "conversation_unavailable",
      "This chat is no longer open for you to add a transcript. Nothing was saved.",
    ],
  ] as const)("says why a submit was refused with %s", (code, words) => {
    draw({ phase: { error: code, kind: "editing" }, text: "Manager: hi" });

    const alert = screen.getByRole("alert");
    expect(
      within(alert).getByText("The transcript was not added"),
    ).toBeVisible();
    expect(within(alert).getByText(words)).toBeVisible();
  });

  it.each([
    [
      "not_owner",
      "Only the person who started this chat can add a transcript here.",
    ],
    ["archived", "This chat is archived, so a transcript can't be added here."],
  ] as const)("is read-only for a chat that is %s", (access, words) => {
    draw({ access });

    expect(screen.getByText(new RegExp(words.slice(0, 40), "u"))).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByRole("link", {
        name: "Staff Engineer at Northwind Synthetic",
      }),
    ).toBeVisible();
  });

  describe("after the transcript is added", () => {
    it("says the transcript is added and the Role Brain is being extracted, and offers no form", () => {
      draw({ phase: added({ phase: "extracting" }) });

      expect(screen.getByRole("status")).toHaveTextContent(
        "Transcript added (version 2); extracting the Role Brain…",
      );
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("says it is working out proposed changes for a refinement", () => {
      draw({
        model: modelOf(roleTranscriptRefineRequestFixture),
        phase: added({ phase: "extracting" }, "refinement"),
      });

      expect(screen.getByRole("status")).toHaveTextContent(
        "Transcript added (version 2); working out proposed changes to the Role Brain…",
      );
    });

    it("says the Role Brain is extracted, with its size, and points to the Role page to approve it", () => {
      draw({ phase: added({ itemCount: 7, phase: "done" }) });

      expect(
        screen.getByText(
          "Role Brain extracted (7 items). Review and approve it on the Role's page.",
        ),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open Staff Engineer" }),
      ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
    });

    it.each([
      [1, "1 proposed change is ready to review on the Role's page."],
      [4, "4 proposed changes are ready to review on the Role's page."],
      [0, "No supported changes were found, so the Role Brain is unchanged."],
    ])("says %i proposed changes are ready to review", (changeCount, words) => {
      draw({
        phase: added({ changeCount, phase: "done_refinement" }, "refinement"),
      });

      expect(screen.getByText(words)).toBeVisible();
    });

    it("words a worker failure from the Role page and offers another try and the Role", () => {
      const handlers = draw({
        phase: added({ errorCode: "provider_unavailable", phase: "failed" }),
      });

      const alert = screen.getByRole("alert");
      expect(
        within(alert).getByText("Extraction did not complete"),
      ).toBeVisible();
      expect(
        within(alert).getByText(/OpenAI is temporarily unavailable/u),
      ).toBeVisible();
      expect(
        within(alert).getByText(/saved on the Role \(version 2\)/u),
      ).toBeVisible();
      expect(document.body).not.toHaveTextContent("provider_unavailable");
      fireEvent.click(
        within(alert).getByRole("button", { name: "Try extraction again" }),
      );
      expect(handlers.onRetry).toHaveBeenCalledOnce();
      expect(
        within(alert).getByRole("link", { name: "Open Staff Engineer" }),
      ).toBeVisible();
    });

    it("words a failed comparison with the Role page's comparison wording", () => {
      draw({
        phase: added(
          { errorCode: "provider_rate_limited", phase: "failed" },
          "refinement",
        ),
      });

      expect(screen.getByText(/rate limiting comparisons/u)).toBeVisible();
    });

    it("disables the retry while another attempt starts", () => {
      draw({
        phase: added({ errorCode: null, phase: "failed" }, "generation", true),
      });

      expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    });

    it.each([
      ["superseded", /replaced this extraction/u],
      ["stalled", /taking longer than usual/u],
      ["connection_lost", /can't check on the extraction any more/u],
    ] as const)("says what %s means and points to the Role", (phase, words) => {
      draw({ phase: added({ phase }) });

      expect(screen.getByText(words)).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open Staff Engineer" }),
      ).toBeVisible();
    });
  });

  describe("when the transcript was added but extraction did not start", () => {
    it("says so, never that it is on its way, and offers another try", () => {
      const handlers = draw({
        phase: { code: "unavailable", kind: "not_started", versionNumber: 3 },
      });

      const alert = screen.getByRole("alert");
      expect(
        within(alert).getByText(
          "Transcript added, but extraction did not start",
        ),
      ).toBeVisible();
      expect(
        within(alert).getByText(
          /version 3\), but extraction can't start right now/u,
        ),
      ).toBeVisible();
      expect(screen.queryByText(/extracting the Role Brain…/u)).toBeNull();
      fireEvent.click(
        within(alert).getByRole("button", { name: "Try extraction again" }),
      );
      expect(handlers.onRetry).toHaveBeenCalledOnce();
    });

    it("says an extraction is already running and offers no retry", () => {
      draw({
        phase: { code: "conflict", kind: "not_started", versionNumber: 3 },
      });

      expect(
        screen.getByText(/already running or the Role Brain changed/u),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Try extraction again" }),
      ).toBeNull();
      expect(
        screen.getByRole("link", { name: "Open Staff Engineer" }),
      ).toBeVisible();
    });
  });
});
