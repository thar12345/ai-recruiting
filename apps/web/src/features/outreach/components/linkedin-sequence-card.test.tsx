import { describe, expect, it, vi, onTestFinished } from "vitest";
import { fireEvent, screen, waitFor, act } from "@testing-library/react";
import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";
import { LinkedInSequenceCard } from "./linkedin-sequence-card";
import { outreachRefreshIsBlocked } from "./members-refresher";
import type { LinkedInSequenceData } from "../linkedin-sequence-view";
const actions = vi.hoisted(() => ({
  saveLinkedInSequenceAction: vi.fn(),
  reviewLinkedInSequenceAction: vi.fn(),
}));
vi.mock("../linkedin-sequence-actions", () => actions);
const copy = englishMessages.Product.Outreach.linkedin;
const roleId = "00000000-0000-4000-8000-000000000301";
const data: LinkedInSequenceData = {
  status: "ready",
  view: {
    currentVersionId: null,
    reviewedVersionId: null,
    lockVersion: null,
    reviewedVersion: null,
    versions: [],
    hasMore: false,
    sender: null,
  },
};
describe("LinkedIn sequence authoring", () => {
  it("allows authoring without a sender and labels sample preview", async () => {
    renderWithIntl(
      <LinkedInSequenceCard
        data={data}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
      />,
    );
    expect(screen.getByText(copy.senderRequired)).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: copy.preview }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.save })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: copy.note }), {
      target: { value: "Hello" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: copy.message }), {
      target: { value: "We are hiring." },
    });
    expect(screen.getByRole("button", { name: copy.save })).toBeEnabled();
    expect(screen.getByText(copy.noteAllowance)).toBeInTheDocument();
  });
  it("estimates the rendered connection note length against the limit", () => {
    renderWithIntl(
      <LinkedInSequenceCard
        data={data}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
      />,
    );
    const note = screen.getByRole("textbox", { name: copy.note });
    fireEvent.change(note, { target: { value: "Hi, about {role_title}" } });
    fireEvent.change(screen.getByRole("textbox", { name: copy.message }), {
      target: { value: "We are hiring." },
    });
    const count = copy.noteCount
      .replace("{count}", String("Hi, about Engineer".length))
      .replace("{maximum}", "300");
    expect(screen.getByText(count)).toBeInTheDocument();
    expect(note).toHaveAccessibleDescription(expect.stringContaining(count));
  });
  it("requires explicit client attestation after showing saved-copy changes", () => {
    const oldVersion = {
      id: "old",
      versionNumber: 1,
      connectionNote: "Old invitation",
      recruitingMessage: "Old recruiting message",
      authorName: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      origin: "cpl_edited" as const,
    };
    const currentVersion = {
      ...oldVersion,
      id: "current",
      versionNumber: 2,
      connectionNote: "New invitation",
      recruitingMessage: "New recruiting message",
    };
    const reviewedData: LinkedInSequenceData = {
      status: "ready",
      view: {
        currentVersionId: "current",
        reviewedVersionId: "old",
        lockVersion: "2",
        reviewedVersion: oldVersion,
        versions: [currentVersion, oldVersion],
        hasMore: false,
        sender: { id: "sender", firstName: "Jordan", title: "Hiring manager" },
      },
    };
    renderWithIntl(
      <LinkedInSequenceCard
        data={reviewedData}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
      />,
    );
    expect(screen.getByText(copy.reviewDiff)).toBeInTheDocument();
    expect(screen.getByText("Old invitation")).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: copy.confirmReview });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: copy.attest }));
    expect(confirm).toBeEnabled();
  });
  it("keeps the saved revision through another failed save and requires a new edit after success", async () => {
    actions.saveLinkedInSequenceAction.mockImplementationOnce(
      async (_previous, form: FormData) => ({
        status: "success",
        versionId: "saved-version",
        lockVersion: "8",
        idempotencyKey: form.get("idempotencyKey"),
      }),
    );
    actions.saveLinkedInSequenceAction.mockResolvedValueOnce({
      status: "error",
      code: "unavailable",
    });
    renderWithIntl(
      <LinkedInSequenceCard
        data={data}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
      />,
    );
    const note = screen.getByRole("textbox", { name: copy.note });
    fireEvent.change(note, { target: { value: "Hello" } });
    fireEvent.change(screen.getByRole("textbox", { name: copy.message }), {
      target: { value: "We are hiring." },
    });
    fireEvent.submit(note.closest("form")!);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: copy.save })).toBeDisabled(),
    );
    fireEvent.change(note, { target: { value: "Hello again" } });
    expect(screen.getByRole("button", { name: copy.save })).toBeEnabled();
    expect(
      note.closest("form")!.querySelector('input[name="lockVersion"]'),
    ).toHaveValue("8");
    fireEvent.submit(note.closest("form")!);
    await screen.findByText(copy.errors.unavailable);
    expect(
      note.closest("form")!.querySelector('input[name="lockVersion"]'),
    ).toHaveValue("8");
    expect(
      note.closest("form")!.querySelector('input[name="currentVersionId"]'),
    ).toHaveValue("saved-version");
  });
  it("exposes an independent unavailable state", () => {
    renderWithIntl(
      <LinkedInSequenceCard
        data={{ status: "unavailable" }}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
      />,
    );
    expect(screen.getByText(copy.unavailable)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
  it("prevents editing archived roles", () => {
    renderWithIntl(
      <LinkedInSequenceCard
        data={data}
        roleId={roleId}
        roleTitle="Engineer"
        companyName="Example"
        archived
      />,
    );
    expect(screen.getByRole("textbox", { name: copy.note })).toBeDisabled();
    expect(screen.getByRole("button", { name: copy.save })).toBeDisabled();
  });
});

it("blocks the existing refresh owner while LinkedIn copy is dirty or saving", async () => {
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  onTestFinished(() => visibility.mockRestore());
  let finish: (() => void) | undefined;
  actions.saveLinkedInSequenceAction.mockImplementationOnce(
    async (_previous, form: FormData) => {
      const key = form.get("idempotencyKey");
      if (typeof key !== "string") throw new Error("Missing key");
      return new Promise((resolve) => {
        finish = () =>
          resolve({
            status: "success",
            versionId: "saved",
            lockVersion: "1",
            idempotencyKey: key,
          });
      });
    },
  );
  renderWithIntl(
    <LinkedInSequenceCard
      data={data}
      roleId={roleId}
      roleTitle="Engineer"
      companyName="Example"
    />,
  );
  const note = screen.getByRole("textbox", { name: copy.note });
  const message = screen.getByRole("textbox", { name: copy.message });
  const form = note.closest("form");
  if (!form) throw new Error("Missing sequence form");
  expect(form).toHaveAttribute("data-outreach-dirty", "false");
  fireEvent.change(note, { target: { value: "Hello" } });
  fireEvent.change(message, { target: { value: "A recruiting message" } });
  expect(form).toHaveAttribute("data-outreach-dirty", "true");
  expect(outreachRefreshIsBlocked()).toBe(true);
  fireEvent.submit(form);
  await waitFor(() => expect(form).toHaveAttribute("aria-busy", "true"));
  expect(form).toHaveAttribute("data-outreach-mutation");
  if (!finish) throw new Error("Missing action completion");
  const complete = finish;
  await act(async () => complete());
  await waitFor(() => expect(form).toHaveAttribute("aria-busy", "false"));
  expect(form).toHaveAttribute("data-outreach-dirty", "false");
  expect(outreachRefreshIsBlocked()).toBe(false);
  fireEvent.change(note, { target: { value: "" } });
  fireEvent.change(message, { target: { value: "" } });
  expect(form).toHaveAttribute("data-outreach-dirty", "true");
});
