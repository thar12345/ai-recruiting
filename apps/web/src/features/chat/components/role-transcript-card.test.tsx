import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  submit: vi.fn(),
  watch: vi.fn(),
}));

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/role-transcript-actions", () => ({
  submitChatRoleTranscriptAction: mocks.submit,
}));
vi.mock("@/features/chat/use-role-brain-extraction-watch", () => ({
  useRoleBrainExtractionWatch: mocks.watch,
}));

import {
  chatFixtureIds as ids,
  roleTranscriptRequestFixture,
} from "@/features/chat/chat-fixtures";
import {
  RoleTranscriptProvider,
  type RoleTranscriptContextValue,
} from "@/features/chat/role-transcript-context";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleTranscriptCard } from "./role-transcript-card";

const conversationId = "00000000-0000-4000-8000-0000000000c1";
const transcriptId = "00000000-0000-4000-8000-0000000000d1";

const model = toolResultViews.role_transcript_request.toModel(
  roleTranscriptRequestFixture,
);

function draw(context: Partial<RoleTranscriptContextValue> | null = {}) {
  const card = <RoleTranscriptCard model={model} />;
  return renderWithIntl(
    context === null ? (
      card
    ) : (
      <RoleTranscriptProvider
        value={{
          access: "owner",
          conversationId,
          latestMemberText: null,
          ...context,
        }}
      >
        {card}
      </RoleTranscriptProvider>
    ),
  );
}

const submitted = {
  extraction: { kind: "generation" },
  status: "success",
  transcript: { id: transcriptId, versionNumber: 1, wasReplayed: false },
} as const;

const textbox = () => screen.getByRole("textbox", { name: "Transcript text" });
const addButton = () =>
  screen.getByRole("button", { name: "Add transcript and extract" });

function typeText(text: string) {
  fireEvent.change(textbox(), { target: { value: text } });
}

function sent(call = 0): FormData {
  const formData = mocks.submit.mock.calls[call]?.[1];
  if (!(formData instanceof FormData)) throw new Error("no form sent");
  return formData;
}

describe("RoleTranscriptCard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.watch.mockReturnValue({ phase: "extracting" });
    mocks.submit.mockResolvedValue(submitted);
  });

  it("sends the pasted text to the action with the conversation, the Role and two client keys, and nothing else", async () => {
    draw();
    typeText("Manager: The hire is remote in Canada.");
    fireEvent.click(addButton());

    await screen.findByText(/Transcript added \(version 1\)/u);
    expect(mocks.submit).toHaveBeenCalledOnce();
    const form = sent();
    expect([...form.keys()].toSorted()).toEqual([
      "conversationId",
      "extractionKey",
      "roleId",
      "transcriptKey",
      "transcriptText",
    ]);
    expect(form.get("conversationId")).toBe(conversationId);
    expect(form.get("roleId")).toBe(ids.roleA1);
    expect(form.get("transcriptText")).toBe(
      "Manager: The hire is remote in Canada.",
    );
    expect(form.get("transcriptKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(form.get("extractionKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(form.get("transcriptKey")).not.toBe(form.get("extractionKey"));
  });

  it("says the transcript is added and extraction is under way, and starts the watch for this transcript", async () => {
    draw();
    typeText("Manager: hi");
    fireEvent.click(addButton());

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Transcript added (version 1); extracting the Role Brain…",
    );
    expect(mocks.watch).toHaveBeenLastCalledWith({
      attempt: 1,
      kind: "generation",
      roleId: ids.roleA1,
      transcriptId,
    });
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the Role Brain extracted once the watch says so", async () => {
    mocks.watch.mockReturnValue({ itemCount: 6, phase: "done" });
    draw();
    typeText("Manager: hi");
    fireEvent.click(addButton());

    expect(
      await screen.findByText(/Role Brain extracted \(6 items\)/u),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
  });

  it("disables submit while the action is pending, so a second click sends nothing", async () => {
    let resolve: (value: typeof submitted) => void = () => undefined;
    mocks.submit.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    draw();
    typeText("Manager: hi");

    fireEvent.click(addButton());
    const pending = await screen.findByRole("button", { name: "Adding…" });
    expect(pending).toBeDisabled();
    fireEvent.click(pending);
    fireEvent.submit(pending.closest("form")!);
    expect(mocks.submit).toHaveBeenCalledOnce();

    resolve(submitted);
    await screen.findByRole("status");
  });

  it("copies the Member's last message into the box without sending it", () => {
    draw({ latestMemberText: "here's the transcript:\nManager: hello" });

    fireEvent.click(
      screen.getByRole("button", { name: "Use the text from your message" }),
    );

    expect(textbox()).toHaveValue("here's the transcript:\nManager: hello");
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("offers no copy of a message when there is none", () => {
    draw({ latestMemberText: null });

    expect(
      screen.queryByRole("button", { name: "Use the text from your message" }),
    ).toBeNull();
  });

  it("sends a chosen file instead of text", async () => {
    draw();
    fireEvent.click(screen.getByRole("tab", { name: "Upload file" }));
    const file = new File(["Manager: hi"], "intake.txt", {
      type: "text/plain",
    });
    fireEvent.change(screen.getByLabelText("Transcript file"), {
      target: { files: [file] },
    });
    fireEvent.click(addButton());

    await screen.findByRole("status");
    const form = sent();
    expect([...form.keys()].toSorted()).toEqual([
      "conversationId",
      "extractionKey",
      "roleId",
      "transcriptFile",
      "transcriptKey",
    ]);
    expect((form.get("transcriptFile") as File).name).toBe("intake.txt");
  });

  describe("keys", () => {
    const keysOf = (call: number) => ({
      extraction: sent(call).get("extractionKey"),
      transcript: sent(call).get("transcriptKey"),
    });

    it("keeps both keys when the same content is sent again after an unavailable answer", async () => {
      mocks.submit
        .mockResolvedValueOnce({ code: "unavailable", status: "error" })
        .mockResolvedValueOnce(submitted);
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());
      expect(
        await screen.findByText(
          "Transcript storage is temporarily unavailable. Nothing was saved.",
        ),
      ).toBeVisible();

      fireEvent.click(addButton());
      await screen.findByRole("status");

      expect(keysOf(1)).toEqual(keysOf(0));
    });

    it("renews both keys when the content changes after a refusal", async () => {
      mocks.submit
        .mockResolvedValueOnce({ code: "too_large", status: "error" })
        .mockResolvedValueOnce(submitted);
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());
      await screen.findByText("The transcript exceeds the 900 KB limit.");

      typeText("Manager: hi there");
      fireEvent.click(addButton());
      await screen.findByRole("status");

      expect(keysOf(1).transcript).not.toBe(keysOf(0).transcript);
      expect(keysOf(1).extraction).not.toBe(keysOf(0).extraction);
    });

    it("renews both keys when the file changes", async () => {
      mocks.submit
        .mockResolvedValueOnce({ code: "unsupported_file", status: "error" })
        .mockResolvedValueOnce(submitted);
      draw();
      fireEvent.click(screen.getByRole("tab", { name: "Upload file" }));
      const choose = (name: string) =>
        fireEvent.change(screen.getByLabelText("Transcript file"), {
          target: {
            files: [new File(["Manager: hi"], name, { type: "text/plain" })],
          },
        });
      choose("a.txt");
      fireEvent.click(addButton());
      await screen.findByText(/Choose a matching/u);

      choose("b.txt");
      fireEvent.click(addButton());
      await screen.findByRole("status");

      expect(keysOf(1).transcript).not.toBe(keysOf(0).transcript);
    });

    it("renews only the extraction key to try extraction again", async () => {
      mocks.watch.mockReturnValue({
        errorCode: "provider_timeout",
        phase: "failed",
      });
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());
      const retry = await screen.findByRole("button", {
        name: "Try extraction again",
      });

      fireEvent.click(retry);
      await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(2));

      expect(keysOf(1).transcript).toBe(keysOf(0).transcript);
      expect(keysOf(1).extraction).not.toBe(keysOf(0).extraction);
      expect(sent(1).get("transcriptText")).toBe("Manager: hi");
    });

    it("restarts the watch for the new attempt", async () => {
      mocks.watch.mockReturnValue({ errorCode: null, phase: "failed" });
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());
      fireEvent.click(
        await screen.findByRole("button", { name: "Try extraction again" }),
      );

      await waitFor(() =>
        expect(mocks.watch).toHaveBeenLastCalledWith(
          expect.objectContaining({ attempt: 2 }),
        ),
      );
    });
  });

  describe("outcomes", () => {
    it("says the transcript was added but extraction did not start, and never that it is extracting", async () => {
      mocks.submit.mockResolvedValue({
        ...submitted,
        extraction: { code: "unavailable", kind: "not_requested" },
      });
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());

      expect(
        await screen.findByText(
          "Transcript added, but extraction did not start",
        ),
      ).toBeVisible();
      expect(screen.queryByText(/extracting the Role Brain…/u)).toBeNull();
      expect(
        screen.getByRole("button", { name: "Try extraction again" }),
      ).toBeVisible();
    });

    it("keeps the Member's text and shows the error when the submit is refused", async () => {
      mocks.submit.mockResolvedValue({
        code: "conversation_unavailable",
        status: "error",
      });
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());

      const alert = await screen.findByRole("alert");
      expect(within(alert).getByText(/no longer open for you/u)).toBeVisible();
      expect(textbox()).toHaveValue("Manager: hi");
    });

    it("reports unavailable when the action throws, and keeps the text", async () => {
      mocks.submit.mockRejectedValue(new Error("network"));
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());

      expect(
        await screen.findByText(
          /Transcript storage is temporarily unavailable/u,
        ),
      ).toBeVisible();
      expect(textbox()).toHaveValue("Manager: hi");
    });

    it("goes back to the form when trying again is refused", async () => {
      mocks.watch.mockReturnValue({ errorCode: null, phase: "failed" });
      draw();
      typeText("Manager: hi");
      fireEvent.click(addButton());
      mocks.submit.mockResolvedValue({ code: "unavailable", status: "error" });
      fireEvent.click(
        await screen.findByRole("button", { name: "Try extraction again" }),
      );

      expect(
        await screen.findByText(
          /Transcript storage is temporarily unavailable/u,
        ),
      ).toBeVisible();
    });
  });

  describe("who can submit", () => {
    it.each(["not_owner", "archived"] as const)(
      "offers no form and sends nothing for a chat that is %s",
      (access) => {
        draw({ access });

        expect(screen.queryByRole("textbox")).toBeNull();
        expect(screen.queryByRole("button")).toBeNull();
        expect(mocks.submit).not.toHaveBeenCalled();
      },
    );

    it("offers no form outside a chat", () => {
      draw(null);

      expect(screen.queryByRole("textbox")).toBeNull();
      expect(
        screen.getByRole("link", {
          name: "Staff Engineer at Northwind Synthetic",
        }),
      ).toBeVisible();
    });
  });
});
