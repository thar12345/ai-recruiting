import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  excludeListed: vi.fn(),
  excludeNamed: vi.fn(),
  lift: vi.fn(),
  pin: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
}));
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
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-company-actions",
  () => ({
    pinAutonomousSourcingCompanyAction: (state: unknown, formData: FormData) =>
      mocks.pin(state, formData),
    removeAutonomousSourcingCompanyAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.remove(state, formData),
    restoreAutonomousSourcingCompanyAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.restore(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";
import { AutonomousSourcingCompanyRowMenu } from "./autonomous-sourcing-company-row-menu";

const copy = englishMessages.Product.AutonomousSourcing.role.companies;
const roleId = "00000000-0000-4000-8000-000000000900";
const noStatus = {
  aboveReason: null,
  cycleNumber: null,
  profilesFound: null,
  reason: null,
};

function company(
  overrides: Partial<AutonomousSourcingListedCompanyView> = {},
): AutonomousSourcingListedCompanyView {
  return {
    addedByMember: false,
    approval: { approvedCount: 0, decidedCount: 0, pinnedBelowBar: false },
    domain: "aurora.example.test",
    excludedBy: null,
    lockVersion: 4,
    market: { status: "untracked" },
    name: "Aurora Pay",
    pinned: false,
    pinnedAboveClient: false,
    position: 1,
    removed: false,
    sources: [{ group: "mentioned", reason: "Aurora Pay" }],
    stage: null,
    status: { ...noStatus, key: "notSearched" },
    targetCompanyId: "00000000-0000-4000-8000-000000000301",
    ...overrides,
  };
}

function show(row: AutonomousSourcingListedCompanyView) {
  return renderWithIntl(
    <AutonomousSourcingCompanyEdits roleId={roleId}>
      <AutonomousSourcingCompanyRowMenu company={row} />
    </AutonomousSourcingCompanyEdits>,
  );
}

const trigger = (name = "Aurora Pay") =>
  screen.getByRole("button", { name: `Actions for ${name}` });
const open = (name?: string) => fireEvent.click(trigger(name));
const choose = async (label: string) =>
  fireEvent.click(await screen.findByRole("menuitem", { name: label }));

function posted(mock: ReturnType<typeof vi.fn>, call = 0) {
  const formData = mock.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

const success = (edit: string, cancelledSearchCount = 0) => ({
  cancelledSearchCount,
  edit,
  status: "success",
});

describe("AutonomousSourcingCompanyRowMenu", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.pin.mockResolvedValue(success("pinned"));
    mocks.remove.mockResolvedValue(success("removed"));
    mocks.restore.mockResolvedValue(success("restored"));
  });

  it("names its trigger for the company and opens a menu with three items", async () => {
    show(company());

    expect(trigger()).toBeEnabled();
    open();

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([copy.menu.pin, copy.menu.exclude, copy.menu.remove]);
  });

  it("offers Unpin instead of Pin to top for a pinned company", async () => {
    show(company({ pinned: true }));
    open();

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([copy.menu.unpin, copy.menu.exclude, copy.menu.remove]);
  });

  it("does not offer Exclude for a company an exclusion already covers", async () => {
    show(company({ excludedBy: { kind: "member_added", note: null } }));
    open();

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([copy.menu.pin, copy.menu.remove]);
  });

  it("offers only Restore for a removed company", async () => {
    show(company({ removed: true }));
    open();

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([copy.menu.restore]);
  });

  it("opens from the keyboard", async () => {
    show(company());

    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });

    expect(await screen.findByRole("menu")).toBeVisible();
    expect(await screen.findAllByRole("menuitem")).toHaveLength(3);
  });

  it("pins with the company's lock version and a fresh idempotency key", async () => {
    show(company());
    open();
    await choose(copy.menu.pin);

    await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce());
    expect(posted(mocks.pin)).toEqual({
      expectedLockVersion: "4",
      idempotencyKey: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      pinned: "true",
      roleId,
      targetCompanyId: "00000000-0000-4000-8000-000000000301",
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Pinned Aurora Pay.",
    );
  });

  it("unpins with pinned false", async () => {
    mocks.pin.mockResolvedValue(success("unpinned"));
    show(company({ pinned: true }));
    open();
    await choose(copy.menu.unpin);

    await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce());
    expect(posted(mocks.pin)).toMatchObject({ pinned: "false" });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Unpinned Aurora Pay.",
    );
  });

  it("removes, with no pin flag, and says so", async () => {
    show(company());
    open();
    await choose(copy.menu.remove);

    await waitFor(() => expect(mocks.remove).toHaveBeenCalledOnce());
    expect(Object.keys(posted(mocks.remove)).sort()).toEqual([
      "expectedLockVersion",
      "idempotencyKey",
      "roleId",
      "targetCompanyId",
    ]);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Removed Aurora Pay.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(/cancelled/u);
  });

  it("says the planned search was cancelled when the removal settled one", async () => {
    mocks.remove.mockResolvedValue(success("removed", 1));
    show(company());
    open();
    await choose(copy.menu.remove);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Removed Aurora Pay. Its planned search was cancelled.",
    );
  });

  it("restores a removed company and says so", async () => {
    mocks.restore.mockResolvedValue(success("restored"));
    show(company({ removed: true }));
    open();
    await choose(copy.menu.restore);

    await waitFor(() => expect(mocks.restore).toHaveBeenCalledOnce());
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Restored Aurora Pay.",
    );
  });

  it.each([
    ["conflict", copy.edits.errors.conflict],
    ["not_found", copy.edits.errors.not_found],
    ["invalid", copy.edits.errors.invalid],
    ["unavailable", copy.edits.errors.unavailable],
  ])("says %s in the status region", async (code, sentence) => {
    mocks.pin.mockResolvedValue({ code, status: "error" });
    show(company());
    open();
    await choose(copy.menu.pin);

    const status = await screen.findByRole("status");
    await waitFor(() => expect(status).toHaveTextContent(sentence));
    expect(status).not.toHaveTextContent(/^Pinned/u);
  });

  it("treats a thrown action as unavailable", async () => {
    mocks.pin.mockRejectedValue(new Error("synthetic"));
    show(company());
    open();
    await choose(copy.menu.pin);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        copy.edits.errors.unavailable,
      ),
    );
  });

  it("repeats the same key when an unavailable edit is tried again, and takes a new one after a definite answer", async () => {
    mocks.pin
      .mockResolvedValueOnce({ code: "unavailable", status: "error" })
      .mockResolvedValueOnce({ code: "unavailable", status: "error" })
      .mockResolvedValueOnce(success("pinned"))
      .mockResolvedValue(success("pinned"));
    show(company());

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await waitFor(() => expect(trigger()).toBeEnabled());
      open();
      await choose(copy.menu.pin);
      await waitFor(() => expect(mocks.pin).toHaveBeenCalledTimes(attempt + 1));
    }

    const keys = [0, 1, 2, 3].map(
      (call) => posted(mocks.pin, call).idempotencyKey,
    );
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("takes a new key for the same intent once the list shows a new lock version", async () => {
    mocks.pin.mockResolvedValue({ code: "unavailable", status: "error" });
    const view = show(company({ lockVersion: 4 }));
    await waitFor(() => expect(trigger()).toBeEnabled());
    open();
    await choose(copy.menu.pin);
    await waitFor(() => expect(mocks.pin).toHaveBeenCalledTimes(1));

    view.rerender(
      <AutonomousSourcingCompanyEdits roleId={roleId}>
        <AutonomousSourcingCompanyRowMenu
          company={company({ lockVersion: 5 })}
        />
      </AutonomousSourcingCompanyEdits>,
    );
    await waitFor(() => expect(trigger()).toBeEnabled());
    open();
    await choose(copy.menu.pin);
    await waitFor(() => expect(mocks.pin).toHaveBeenCalledTimes(2));

    expect(posted(mocks.pin, 1).idempotencyKey).not.toBe(
      posted(mocks.pin, 0).idempotencyKey,
    );
    expect(posted(mocks.pin, 1).expectedLockVersion).toBe("5");
  });

  it("waits for an edit on its way before offering another", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.pin.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    show(company());
    open();
    await choose(copy.menu.pin);

    await waitFor(() => expect(trigger()).toBeDisabled());
    finish(success("pinned"));
    await waitFor(() => expect(trigger()).toBeEnabled());
  });

  it("keeps the status region present, and empty, before anything is said", () => {
    show(company());

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  describe("Exclude from this Role", () => {
    const exclusionSuccess = (matchedCount = 1, cancelledSearchCount = 0) => ({
      cancelledSearchCount,
      edit: "excluded",
      matchedCount,
      status: "success",
    });
    const dialogCopy = copy.exclusions.dialog;

    beforeEach(() => {
      mocks.excludeListed.mockResolvedValue(exclusionSuccess());
    });

    async function openDialog() {
      open();
      await choose(copy.menu.exclude);
      return screen.findByRole("dialog");
    }

    it("opens a dialog that names the company and asks for an optional reason", async () => {
      show(company());

      const dialog = await openDialog();

      expect(
        within(dialog).getByRole("heading", {
          name: `Exclude Aurora Pay from this Role?`,
        }),
      ).toBeVisible();
      expect(within(dialog).getByText(dialogCopy.description)).toBeVisible();
      expect(
        within(dialog).getByRole("textbox", { name: dialogCopy.reason }),
      ).toHaveValue("");
      expect(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      ).toBeEnabled();
      expect(mocks.excludeListed).not.toHaveBeenCalled();
    });

    it("excludes with the reason, the company and a fresh idempotency key, then says so once", async () => {
      show(company());
      const dialog = await openDialog();

      fireEvent.change(
        within(dialog).getByRole("textbox", { name: dialogCopy.reason }),
        { target: { value: "No poaching agreement" } },
      );
      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      );

      await waitFor(() => expect(mocks.excludeListed).toHaveBeenCalledOnce());
      expect(posted(mocks.excludeListed)).toEqual({
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        note: "No poaching agreement",
        roleId,
        targetCompanyId: "00000000-0000-4000-8000-000000000301",
      });
      expect(
        await within(screen.getByRole("status")).findByText(
          "Aurora Pay is excluded. 1 listed company matches.",
        ),
      ).toBeVisible();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("says how many listed companies match and that planned searches were cancelled", async () => {
      mocks.excludeListed.mockResolvedValue(exclusionSuccess(2, 1));
      show(company());
      const dialog = await openDialog();

      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      );

      expect(
        await within(screen.getByRole("status")).findByText(
          "Aurora Pay is excluded. 2 listed companies match. Its planned search was cancelled.",
        ),
      ).toBeVisible();
    });

    it("sends no reason when none was typed", async () => {
      show(company());
      const dialog = await openDialog();

      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      );

      await waitFor(() => expect(mocks.excludeListed).toHaveBeenCalledOnce());
      expect(posted(mocks.excludeListed).note).toBe("");
    });

    it("cancels without a request and hands focus back to the row's menu button", async () => {
      show(company());
      const dialog = await openDialog();

      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(mocks.excludeListed).not.toHaveBeenCalled();
      await waitFor(() => expect(trigger()).toHaveFocus());
    });

    it("closes with Escape and sends nothing", async () => {
      show(company());
      await openDialog();

      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(mocks.excludeListed).not.toHaveBeenCalled();
    });

    it.each([
      "already_excluded",
      "conflict",
      "not_found",
      "unavailable",
    ] as const)("says %s in the status region", async (code) => {
      mocks.excludeListed.mockResolvedValue({ code, status: "error" });
      show(company());
      const dialog = await openDialog();

      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      );

      expect(
        await within(screen.getByRole("status")).findByText(
          copy.edits.errors[code],
        ),
      ).toBeVisible();
    });

    it("repeats the same key when the same exclusion is tried again after an unavailable answer", async () => {
      mocks.excludeListed.mockResolvedValue({
        code: "unavailable",
        status: "error",
      });
      show(company());
      for (const attempt of [0, 1]) {
        const dialog = await openDialog();
        fireEvent.click(
          within(dialog).getByRole("button", { name: dialogCopy.confirm }),
        );
        await waitFor(() =>
          expect(mocks.excludeListed).toHaveBeenCalledTimes(attempt + 1),
        );
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(trigger()).toBeEnabled());
      }

      expect(posted(mocks.excludeListed, 1).idempotencyKey).toBe(
        posted(mocks.excludeListed, 0).idempotencyKey,
      );
    });

    it("treats a thrown action as unavailable", async () => {
      mocks.excludeListed.mockRejectedValue(new Error("boom"));
      show(company());
      const dialog = await openDialog();

      fireEvent.click(
        within(dialog).getByRole("button", { name: dialogCopy.confirm }),
      );

      expect(
        await within(screen.getByRole("status")).findByText(
          copy.edits.errors.unavailable,
        ),
      ).toBeVisible();
    });
  });
});
