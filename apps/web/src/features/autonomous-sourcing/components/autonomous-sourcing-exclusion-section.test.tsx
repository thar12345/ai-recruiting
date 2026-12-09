import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  excludeListed: vi.fn(),
  excludeNamed: vi.fn(),
  lift: vi.fn(),
}));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-company-actions",
  () => ({
    pinAutonomousSourcingCompanyAction: vi.fn(),
    removeAutonomousSourcingCompanyAction: vi.fn(),
    restoreAutonomousSourcingCompanyAction: vi.fn(),
  }),
);
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-exclusion-actions",
  () => ({
    excludeListedCompanyAction: (state: unknown, formData: FormData) =>
      mocks.excludeListed(state, formData),
    excludeNamedCompanyAction: (state: unknown, formData: FormData) =>
      mocks.excludeNamed(state, formData),
    liftExclusionAction: (state: unknown, formData: FormData) =>
      mocks.lift(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingExclusionSectionView,
  AutonomousSourcingExclusionView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-exclusions-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";
import { AutonomousSourcingExclusionSection } from "./autonomous-sourcing-exclusion-section";

const copy = englishMessages.Product.AutonomousSourcing.role.companies;
const section = copy.exclusions.section;
const form = copy.exclusions.form;
const roleId = "00000000-0000-4000-8000-000000000900";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const client: AutonomousSourcingExclusionView = {
  createdAt: "2026-11-20T10:00:00.000Z",
  createdByName: null,
  displayName: "Synthetic Client",
  domain: "client.example.test",
  exclusionId: id(51),
  kind: "client_self",
  liftable: false,
  lockVersion: 0,
  note: null,
};
const partner: AutonomousSourcingExclusionView = {
  createdAt: "2026-11-20T11:30:00.000Z",
  createdByName: "Active Member",
  displayName: "Partner Co",
  domain: "partner.example.test",
  exclusionId: id(52),
  kind: "member_added",
  liftable: true,
  lockVersion: 3,
  note: "No poaching agreement",
};

function show(view: AutonomousSourcingExclusionSectionView) {
  return renderWithIntl(
    <AutonomousSourcingCompanyEdits roleId={roleId}>
      <AutonomousSourcingExclusionSection view={view} />
    </AutonomousSourcingCompanyEdits>,
  );
}
const full = { exclusions: [client, partner], truncated: false };

function posted(mock: ReturnType<typeof vi.fn>, call = 0) {
  const formData = mock.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}
const stored = (matchedCount = 0, cancelledSearchCount = 0) => ({
  cancelledSearchCount,
  edit: "excluded",
  matchedCount,
  status: "success",
});
const name = () => screen.getByRole("textbox", { name: form.name });
const website = () => screen.getByRole("textbox", { name: form.website });
const reason = () => screen.getByRole("textbox", { name: form.reason });
const submit = () => screen.getByRole("button", { name: form.submit });
const rows = () => within(screen.getByRole("list")).getAllByRole("listitem");

describe("AutonomousSourcingExclusionSection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.excludeNamed.mockResolvedValue(stored());
    mocks.lift.mockResolvedValue({
      cancelledSearchCount: 0,
      edit: "lifted",
      matchedCount: 0,
      status: "success",
    });
  });

  it("has a heading, an intro and a labelled list", () => {
    show(full);

    expect(
      screen.getByRole("heading", { level: 2, name: section.title }),
    ).toBeVisible();
    expect(screen.getByText(section.description)).toBeVisible();
    expect(screen.getByRole("list", { name: section.listLabel })).toBeVisible();
    expect(screen.getByRole("region", { name: section.title })).toBeVisible();
  });

  it("lists the client company first, with no way to stop excluding it", () => {
    show(full);

    const [first] = rows();
    expect(within(first!).getByText("Synthetic Client")).toBeVisible();
    expect(within(first!).getByText("client.example.test")).toBeVisible();
    expect(
      within(first!).getByText(section.source.client_self, { exact: true }),
    ).toBeVisible();
    expect(within(first!).getByText(section.always)).toBeVisible();
    expect(within(first!).queryByRole("button")).toBeNull();
  });

  it("lists a Member's exclusion with who added it, when, its website and its reason", () => {
    show(full);

    const second = rows()[1]!;
    expect(within(second).getByText("Partner Co")).toBeVisible();
    expect(within(second).getByText("partner.example.test")).toBeVisible();
    expect(
      within(second).getByText("Added by Active Member, Nov 20, 2026"),
    ).toBeVisible();
    expect(
      within(second).getByText("Reason: No poaching agreement"),
    ).toBeVisible();
    expect(
      within(second).getByRole("button", {
        name: "Stop excluding Partner Co",
      }),
    ).toBeEnabled();
    expect(within(second).queryByText(section.always)).toBeNull();
  });

  it("words the source of an exclusion no Member made", () => {
    show({
      exclusions: [
        { ...client, exclusionId: id(1), kind: "client_affiliate" },
        { ...client, exclusionId: id(2), kind: "role_brain_anti_pattern" },
      ],
      truncated: false,
    });

    const [first, second] = rows();
    expect(
      within(first!).getByText(section.source.client_affiliate),
    ).toBeVisible();
    expect(
      within(second!).getByText(section.source.role_brain_anti_pattern),
    ).toBeVisible();
  });

  it("says nothing is excluded yet, and still offers the form", () => {
    show({ exclusions: [], truncated: false });

    expect(screen.getByText(section.none)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    expect(name()).toBeVisible();
  });

  it("says when the list was cut", () => {
    show({ exclusions: [client], truncated: true });

    expect(
      screen.getByText(
        "Showing the first 1 exclusions. More exist than this list shows.",
      ),
    ).toBeVisible();
  });

  describe("stopping to exclude", () => {
    it("sends the exclusion's lock version and a key, and says so", async () => {
      show(full);

      fireEvent.click(
        screen.getByRole("button", { name: "Stop excluding Partner Co" }),
      );

      await waitFor(() => expect(mocks.lift).toHaveBeenCalledOnce());
      expect(posted(mocks.lift)).toEqual({
        exclusionId: id(52),
        expectedLockVersion: "3",
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        roleId,
      });
      expect(
        await within(screen.getByRole("status")).findByText(
          "Partner Co is no longer excluded.",
        ),
      ).toBeVisible();
    });

    it.each(["conflict", "locked", "not_found", "unavailable"] as const)(
      "says %s in the status region",
      async (code) => {
        mocks.lift.mockResolvedValue({ code, status: "error" });
        show(full);

        fireEvent.click(
          screen.getByRole("button", { name: "Stop excluding Partner Co" }),
        );

        expect(
          await within(screen.getByRole("status")).findByText(
            copy.edits.errors[code],
          ),
        ).toBeVisible();
      },
    );

    it("repeats the key after an unavailable answer and takes a new one after a definite one", async () => {
      mocks.lift
        .mockResolvedValueOnce({ code: "unavailable", status: "error" })
        .mockResolvedValueOnce({ code: "unavailable", status: "error" })
        .mockResolvedValueOnce({
          cancelledSearchCount: 0,
          edit: "lifted",
          matchedCount: 0,
          status: "success",
        });
      show(full);
      const press = async (calls: number) => {
        fireEvent.click(
          screen.getByRole("button", { name: "Stop excluding Partner Co" }),
        );
        await waitFor(() => expect(mocks.lift).toHaveBeenCalledTimes(calls));
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Stop excluding Partner Co" }),
          ).toBeEnabled(),
        );
      };

      await press(1);
      await press(2);
      await press(3);
      await press(4);

      expect(posted(mocks.lift, 1).idempotencyKey).toBe(
        posted(mocks.lift, 0).idempotencyKey,
      );
      expect(posted(mocks.lift, 2).idempotencyKey).toBe(
        posted(mocks.lift, 0).idempotencyKey,
      );
      expect(posted(mocks.lift, 3).idempotencyKey).not.toBe(
        posted(mocks.lift, 0).idempotencyKey,
      );
    });

    it("waits for a change on its way before offering another", async () => {
      let finish: (value: unknown) => void = () => undefined;
      mocks.lift.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      show(full);

      fireEvent.click(
        screen.getByRole("button", { name: "Stop excluding Partner Co" }),
      );

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Stop excluding Partner Co" }),
        ).toBeDisabled(),
      );
      expect(submit()).toBeDisabled();
      finish({
        cancelledSearchCount: 0,
        edit: "lifted",
        matchedCount: 0,
        status: "success",
      });
      await waitFor(() => expect(submit()).toBeEnabled());
    });
  });

  describe("the typed form", () => {
    it("has three labelled fields and a button, and none is required by the browser", () => {
      show(full);

      expect(screen.getByRole("form", { name: form.title })).toBeVisible();
      expect(name()).toBeVisible();
      expect(website()).toHaveAttribute("placeholder", form.websitePlaceholder);
      expect(reason()).toBeVisible();
      expect(screen.getByText(form.websiteHint)).toBeVisible();
      expect(name()).not.toBeRequired();
    });

    it("sends the name, website and reason as typed, says what it matched, and clears itself", async () => {
      mocks.excludeNamed.mockResolvedValue(stored(2, 1));
      show(full);

      fireEvent.change(name(), { target: { value: "  Quill Partners  " } });
      fireEvent.change(website(), {
        target: { value: "https://Quill.example.test/x" },
      });
      fireEvent.change(reason(), { target: { value: "Shared clients" } });
      fireEvent.click(submit());

      await waitFor(() => expect(mocks.excludeNamed).toHaveBeenCalledOnce());
      expect(posted(mocks.excludeNamed)).toEqual({
        displayName: "  Quill Partners  ",
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        note: "Shared clients",
        roleId,
        website: "https://Quill.example.test/x",
      });
      expect(
        await within(screen.getByRole("status")).findByText(
          "Quill Partners is excluded. 2 listed companies match. Its planned search was cancelled.",
        ),
      ).toBeVisible();
      await waitFor(() => expect(name()).toHaveValue(""));
      expect(website()).toHaveValue("");
      expect(reason()).toHaveValue("");
    });

    it("sends an empty website and reason when none was typed", async () => {
      show(full);

      fireEvent.change(name(), { target: { value: "Quill Partners" } });
      fireEvent.click(submit());

      await waitFor(() => expect(mocks.excludeNamed).toHaveBeenCalledOnce());
      expect(posted(mocks.excludeNamed)).toMatchObject({
        note: "",
        website: "",
      });
    });

    it("submits from the keyboard with Enter in a field", async () => {
      show(full);

      fireEvent.change(name(), { target: { value: "Quill Partners" } });
      fireEvent.submit(name().closest("form")!);

      await waitFor(() => expect(mocks.excludeNamed).toHaveBeenCalledOnce());
    });

    it("keeps what was typed when the exclusion was not stored", async () => {
      mocks.excludeNamed.mockResolvedValue({
        code: "already_excluded",
        status: "error",
      });
      show(full);

      fireEvent.change(name(), { target: { value: "Partner Co" } });
      fireEvent.click(submit());

      expect(
        await within(screen.getByRole("status")).findByText(
          copy.edits.errors.already_excluded,
        ),
      ).toBeVisible();
      expect(name()).toHaveValue("Partner Co");
    });

    it("marks the name invalid and points it at the sentence that explains why", async () => {
      mocks.excludeNamed.mockResolvedValue({
        code: "name_invalid",
        status: "error",
      });
      show(full);

      fireEvent.change(name(), { target: { value: "!!" } });
      fireEvent.click(submit());

      const sentence = await within(screen.getByRole("status")).findByText(
        copy.edits.errors.name_invalid,
      );
      expect(name()).toBeInvalid();
      expect(website()).toBeValid();
      expect(name()).toHaveAccessibleDescription(
        copy.edits.errors.name_invalid,
      );
      expect(sentence).toHaveAttribute("id");
    });

    it("marks the website invalid, and clears the mark after a corrected resubmission", async () => {
      mocks.excludeNamed
        .mockResolvedValueOnce({ code: "website_invalid", status: "error" })
        .mockResolvedValueOnce(stored());
      show(full);

      fireEvent.change(name(), { target: { value: "Quill Partners" } });
      fireEvent.change(website(), { target: { value: "not a host" } });
      fireEvent.click(submit());

      await within(screen.getByRole("status")).findByText(
        copy.edits.errors.website_invalid,
      );
      expect(website()).toBeInvalid();
      expect(name()).toBeValid();

      // The error can render before the action transition re-enables submission.
      await waitFor(() => expect(submit()).toBeEnabled());
      fireEvent.change(website(), { target: { value: "quill.example.test" } });
      await waitFor(() => expect(submit()).toBeEnabled());
      fireEvent.click(submit());
      await waitFor(() => expect(mocks.excludeNamed).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(website()).toBeValid());
    });

    it("repeats the key for the same entry after an unavailable answer", async () => {
      mocks.excludeNamed.mockResolvedValue({
        code: "unavailable",
        status: "error",
      });
      show(full);

      fireEvent.change(name(), { target: { value: "Quill Partners" } });
      for (const calls of [1, 2]) {
        fireEvent.click(submit());
        await waitFor(() =>
          expect(mocks.excludeNamed).toHaveBeenCalledTimes(calls),
        );
        await waitFor(() => expect(submit()).toBeEnabled());
      }

      expect(posted(mocks.excludeNamed, 1).idempotencyKey).toBe(
        posted(mocks.excludeNamed, 0).idempotencyKey,
      );
    });

    it("treats a thrown action as unavailable", async () => {
      mocks.excludeNamed.mockRejectedValue(new Error("boom"));
      show(full);

      fireEvent.change(name(), { target: { value: "Quill Partners" } });
      fireEvent.click(submit());

      expect(
        await within(screen.getByRole("status")).findByText(
          copy.edits.errors.unavailable,
        ),
      ).toBeVisible();
    });
  });
});
