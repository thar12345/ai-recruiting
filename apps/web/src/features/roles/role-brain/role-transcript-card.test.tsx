import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/roles/role-brain/transcript-actions", () => ({
  pasteRoleTranscriptAction: vi.fn(),
  uploadRoleTranscriptAction: vi.fn(),
}));

import { RoleTranscriptCard } from "./role-transcript-card";

const roleId = "44444444-4444-4444-8444-444444444444";

describe("RoleTranscriptCard", () => {
  it("offers accessible paste and upload controls with an empty history", () => {
    renderWithIntl(
      <RoleTranscriptCard
        pasteIdempotencyKey="55555555-5555-4555-8555-555555555555"
        roleId={roleId}
        transcripts={[]}
        uploadIdempotencyKey="66666666-6666-4666-8666-666666666666"
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "Paste transcript" }),
    ).toBeRequired();
    expect(
      screen.getByRole("button", { name: "Save transcript" }),
    ).toBeEnabled();
    expect(screen.getByText("No transcript has been added yet.")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Upload file" }));
    expect(screen.getByLabelText("Transcript file")).toHaveAttribute(
      "accept",
      ".txt,text/plain,.md,text/markdown,.vtt,text/vtt",
    );
    expect(
      screen.getByRole("button", { name: "Upload transcript" }),
    ).toBeEnabled();
  });

  it("offers no way to add a transcript to an archived Role and keeps history", () => {
    renderWithIntl(
      <RoleTranscriptCard
        pasteIdempotencyKey="55555555-5555-4555-8555-555555555555"
        readOnly
        roleId={roleId}
        transcripts={[]}
        uploadIdempotencyKey="66666666-6666-4666-8666-666666666666"
      />,
    );

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByText(
        "This role is archived, so transcripts can no longer be added. Saved versions stay readable.",
      ),
    ).toBeVisible();
    expect(screen.getByText("No transcript has been added yet.")).toBeVisible();
  });

  it("renders versioned transcript anchors without inventing missing speakers", () => {
    renderWithIntl(
      <RoleTranscriptCard
        pasteIdempotencyKey="55555555-5555-4555-8555-555555555555"
        roleId={roleId}
        uploadIdempotencyKey="66666666-6666-4666-8666-666666666666"
        transcripts={[
          {
            capturedAt: "2026-09-02T12:00:00.000Z",
            kind: "weekly_sync",
            lineCount: 2,
            lines: [
              {
                id: "77777777-7777-4777-8777-777777777777",
                lineNumber: 1,
                speakerLabel: "Manager",
                startedOffsetMs: 61_000,
                text: "Remote in Canada",
              },
              {
                id: "88888888-8888-4888-8888-888888888888",
                lineNumber: 2,
                speakerLabel: null,
                startedOffsetMs: null,
                text: "No inferred speaker",
              },
            ],
            mediaType: "text/vtt",
            sourceKind: "granola_upload",
            transcriptId: "99999999-9999-4999-8999-999999999999",
            versionNumber: 2,
          },
        ]}
      />,
    );

    const history = screen.getByRole("region", { name: "Transcript history" });
    fireEvent.click(within(history).getByText(/Version 2/));
    expect(within(history).getByText("Manager:")).toBeVisible();
    expect(within(history).getByText("Remote in Canada")).toBeVisible();
    expect(within(history).getByText("1:01")).toBeVisible();
    expect(within(history).getByText("No inferred speaker")).toBeVisible();
  });
});
