import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), set: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../market-signals-actions", () => ({
  setMarketCompanyListedOnAction: (state: unknown, formData: FormData) =>
    mocks.set(state, formData),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { MarketListingView } from "../market-signals-state";
import { MarketCompanyListing } from "./market-company-listing";

const copy = englishMessages.Product.MarketSignals.listing;
const company = "00000000-0000-4000-8000-000000000001";
const keyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const none: MarketListingView = {
  listedOn: null,
  lockVersion: "4",
  origin: null,
  publisher: null,
  refreshPending: false,
  setAt: null,
  setByName: null,
  sourceUrl: null,
};
const news: MarketListingView = {
  ...none,
  listedOn: "2025-03-01",
  origin: "news",
  publisher: "news.example.test",
  sourceUrl: "https://news.example.test/listing",
};
const member: MarketListingView = {
  ...none,
  listedOn: "2025-04-01",
  lockVersion: "7",
  origin: "member",
  setAt: "2026-11-23T22:57:01.000Z",
  setByName: "Active Member",
};
const success = (overrides: Record<string, unknown> = {}) => ({
  listedOn: "2026-10-01",
  lockVersion: "5",
  outcome: "set",
  status: "success",
  ...overrides,
});
const failure = (
  code: string,
  current: Record<string, unknown> | null = null,
) => ({ code, current, status: "error" });

function show(listing: MarketListingView = none) {
  return renderWithIntl(
    <MarketCompanyListing
      listing={listing}
      marketCompanyId={company}
      todayUtc="2026-11-23"
    />,
  );
}
async function openDialog(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
  return screen.findByRole("dialog");
}
const field = (dialog: HTMLElement) =>
  within(dialog).getByLabelText(copy.dateLabel) as HTMLInputElement;
const posted = (call = 0) =>
  Object.fromEntries((mocks.set.mock.calls[call]![1] as FormData).entries());

beforeEach(() => {
  mocks.refresh.mockReset();
  mocks.set.mockReset();
  mocks.set.mockResolvedValue(success());
});

describe("what the listing says", () => {
  it("says a company nobody decided is not marked as listed, and offers to mark it", () => {
    show(none);

    expect(screen.getByText(copy.none)).toBeVisible();
    expect(screen.getByRole("button", { name: copy.markListed })).toBeVisible();
    expect(screen.queryByRole("button", { name: copy.changeDate })).toBeNull();
  });

  it("says a news source listed it, with the page, and offers to change the date", () => {
    show(news);

    expect(screen.getByText("Listed on Mar 1, 2025. Source:")).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Read on news.example.test (opens in a new tab)",
      }),
    ).toHaveAttribute("href", "https://news.example.test/listing");
    expect(screen.getByRole("button", { name: copy.changeDate })).toBeVisible();
  });

  it("says who marked it listed and when, in UTC", () => {
    show(member);

    expect(
      screen.getByText(
        "Marked listed on Apr 1, 2025 by Active Member, Nov 23, 2026, 22:57 (UTC)",
        { exact: false },
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("names no one, and never an email, for a Member who has no display name", () => {
    show({ ...member, setByName: null });

    expect(
      screen.getByText(
        `Marked listed on Apr 1, 2025 by ${englishMessages.Product.Shell.memberFallback}, Nov 23, 2026, 22:57 (UTC)`,
        { exact: false },
      ),
    ).toBeVisible();
  });

  it("falls back the same way for a Member who marked it not listed", () => {
    show({ ...member, listedOn: null, setByName: null });

    expect(
      screen.getByText(
        `Marked not listed by ${englishMessages.Product.Shell.memberFallback}, Nov 23, 2026, 22:57 (UTC)`,
        { exact: false },
      ),
    ).toBeVisible();
  });

  it("says who marked it not listed and when", () => {
    show({ ...member, listedOn: null });

    expect(
      screen.getByText(
        "Marked not listed by Active Member, Nov 23, 2026, 22:57 (UTC)",
        { exact: false },
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: copy.markListed })).toBeVisible();
  });

  it("says the signals update at the next refresh while a decision is newer than the last one", () => {
    const { rerender } = show({ ...member, refreshPending: true });

    expect(screen.getByText(copy.pendingRefresh)).toBeVisible();
    rerender(
      <MarketCompanyListing
        listing={{ ...member, refreshPending: false }}
        marketCompanyId={company}
        todayUtc="2026-11-23"
      />,
    );
    expect(screen.queryByText(copy.pendingRefresh)).toBeNull();
  });

  it("has no form until the dialog is opened", () => {
    show(none);

    expect(document.querySelector("form")).toBeNull();
  });
});

describe("the dialog", () => {
  it("has one labelled date field bounded to 1900 and today, with its hint linked to it", async () => {
    show(none);

    const dialog = await openDialog(copy.markListed);
    const input = field(dialog);
    expect(within(dialog).getByText(copy.dialogTitle)).toBeVisible();
    expect(input).toHaveAttribute("type", "date");
    expect(input).toHaveAttribute("min", "1900-01-01");
    expect(input).toHaveAttribute("max", "2026-11-23");
    expect(input).toBeRequired();
    const hint = within(dialog).getByText(copy.dateHint);
    expect(input.getAttribute("aria-describedby")).toContain(hint.id);
    expect(document.querySelectorAll("form")).toHaveLength(1);
  });

  it("offers Save and Cancel, and Mark as not listed only when a day is set", async () => {
    const { unmount } = show(none);
    let dialog = await openDialog(copy.markListed);
    expect(
      within(dialog).getByRole("button", { name: copy.save }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: copy.cancel }),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: copy.markNotListed }),
    ).toBeNull();
    unmount();

    show(member);
    dialog = await openDialog(copy.changeDate);
    expect(
      within(dialog).getByRole("button", { name: copy.markNotListed }),
    ).toBeVisible();
    expect(field(dialog).value).toBe("2025-04-01");
  });

  it("puts Save first among the submit buttons, so Enter in the field saves", async () => {
    show(member);

    const dialog = await openDialog(copy.changeDate);
    const submitButtons = [...dialog.querySelectorAll("button")].filter(
      (button) => button.getAttribute("type") === "submit",
    );
    expect(submitButtons.map((button) => button.textContent)).toEqual([
      copy.save,
    ]);
  });

  it("forgets what was typed when it is cancelled", async () => {
    show(member);

    let dialog = await openDialog(copy.changeDate);
    fireEvent.change(field(dialog), { target: { value: "2024-01-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: copy.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openDialog(copy.changeDate);

    expect(field(dialog).value).toBe("2025-04-01");
    expect(mocks.set).not.toHaveBeenCalled();
  });
});

describe("saving a day", () => {
  it("posts exactly the company, the intent, the day, the lock version and a key", async () => {
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() => expect(mocks.set).toHaveBeenCalledOnce());
    expect(posted()).toEqual({
      expectedLockVersion: "4",
      idempotencyKey: expect.stringMatching(keyPattern),
      intent: "set",
      listedOn: "2026-10-01",
      marketCompanyId: company,
    });
  });

  it("saves with the Save button", async () => {
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: copy.save }));

    await waitFor(() => expect(mocks.set).toHaveBeenCalledOnce());
  });

  it("closes the dialog, announces the save, refreshes the page and moves focus to the heading", async () => {
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(copy.saved);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: copy.title })).toHaveFocus(),
    );
  });

  it("says nothing was saved before any save", () => {
    show(none);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("clears the day with the intent clear and no day field", async () => {
    mocks.set.mockResolvedValue(
      success({ listedOn: null, lockVersion: "8", outcome: "cleared" }),
    );
    show(member);

    const dialog = await openDialog(copy.changeDate);
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.markNotListed }),
    );

    await waitFor(() => expect(mocks.set).toHaveBeenCalledOnce());
    expect(posted()).toEqual({
      expectedLockVersion: "7",
      idempotencyKey: expect.stringMatching(keyPattern),
      intent: "clear",
      marketCompanyId: company,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(copy.savedCleared);
    expect(screen.getByRole("status")).not.toHaveTextContent(copy.saved);
  });

  it("announces that the company is marked not listed, not that a date was saved, for a clear that changed nothing", async () => {
    mocks.set.mockResolvedValue(
      success({ listedOn: null, lockVersion: "7", outcome: "unchanged" }),
    );
    show({ ...member, listedOn: null });

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(copy.savedCleared);
  });

  it("names the lock version a save was answered with in the next save, before the page has refreshed", async () => {
    mocks.set
      .mockResolvedValueOnce(
        success({ listedOn: "2026-10-01", lockVersion: "5" }),
      )
      .mockResolvedValueOnce(
        success({ listedOn: "2026-10-02", lockVersion: "6" }),
      )
      .mockResolvedValueOnce(
        success({ listedOn: null, lockVersion: "7", outcome: "cleared" }),
      );
    show(none);

    let dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(copy.saved);

    dialog = await openDialog(copy.markListed);
    expect(field(dialog).value).toBe("2026-10-01");
    fireEvent.change(field(dialog), { target: { value: "2026-10-02" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await openDialog(copy.markListed);
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.markNotListed }),
    );
    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(3));

    expect(posted(0).expectedLockVersion).toBe("4");
    expect(posted(1).expectedLockVersion).toBe("5");
    expect(posted(2).expectedLockVersion).toBe("6");
    expect(screen.queryByText(copy.errors.conflict)).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(copy.savedCleared),
    );
  });

  it("goes back to the page's lock version once the page has refreshed with a newer one", async () => {
    const { rerender } = show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(
      <MarketCompanyListing
        listing={{ ...member, lockVersion: "9", listedOn: "2026-10-01" }}
        marketCompanyId={company}
        todayUtc="2026-11-23"
      />,
    );

    const again = await openDialog(copy.changeDate);
    fireEvent.change(field(again), { target: { value: "2026-10-03" } });
    fireEvent.submit(again.querySelector("form")!);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));

    expect(posted(1).expectedLockVersion).toBe("9");
  });

  it("will not save an empty day, and says so without calling the action", async () => {
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.submit(dialog.querySelector("form")!);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      copy.errors.invalid,
    );
    expect(field(dialog)).toHaveAttribute("aria-invalid", "true");
    expect(field(dialog)).toHaveFocus();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("disables the buttons and marks the dialog busy while the save is out", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.set.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    show(member);

    const dialog = await openDialog(copy.changeDate);
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: copy.save }),
      ).toBeDisabled(),
    );
    expect(
      within(dialog).getByRole("button", { name: copy.markNotListed }),
    ).toBeDisabled();
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.submit(dialog.querySelector("form")!);
    expect(mocks.set).toHaveBeenCalledOnce();
    await act(async () => finish(success()));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("what goes wrong", () => {
  it.each([
    ["invalid", copy.errors.invalid],
    ["date_out_of_range", copy.errors.date_out_of_range],
  ])(
    "marks the field, says %s in an alert and moves focus to the field",
    async (code, words) => {
      mocks.set.mockResolvedValue(failure(code));
      show(member);

      const dialog = await openDialog(copy.changeDate);
      fireEvent.submit(dialog.querySelector("form")!);

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(words);
      expect(field(dialog)).toHaveAttribute("aria-invalid", "true");
      const alert = within(dialog).getByRole("alert");
      expect(field(dialog).getAttribute("aria-describedby")).toContain(
        alert.id,
      );
      await waitFor(() => expect(field(dialog)).toHaveFocus());
      expect(screen.queryByRole("button", { name: copy.tryAgain })).toBeNull();
    },
  );

  it("takes the company's current day and lock version from a conflict, says so, and saves on a second confirmation", async () => {
    mocks.set.mockResolvedValueOnce(
      failure("conflict", {
        listedOn: "2025-06-15",
        lockVersion: "9",
        origin: "news",
      }),
    );
    show(member);

    const dialog = await openDialog(copy.changeDate);
    fireEvent.change(field(dialog), { target: { value: "2024-01-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(copy.errors.conflict);
    await waitFor(() => expect(alert).toHaveFocus());
    expect(field(dialog).value).toBe("2025-06-15");
    expect(field(dialog)).not.toHaveAttribute("aria-invalid", "true");

    mocks.set.mockResolvedValueOnce(
      success({ listedOn: "2025-06-15", lockVersion: "10" }),
    );
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));
    expect(posted(1)).toMatchObject({
      expectedLockVersion: "9",
      intent: "set",
      listedOn: "2025-06-15",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("hides Mark as not listed when the conflict says the company holds no day", async () => {
    mocks.set.mockResolvedValue(
      failure("conflict", {
        listedOn: null,
        lockVersion: "9",
        origin: "member",
      }),
    );
    show(member);

    const dialog = await openDialog(copy.changeDate);
    fireEvent.submit(dialog.querySelector("form")!);

    await within(dialog).findByRole("alert");
    expect(
      within(dialog).queryByRole("button", { name: copy.markNotListed }),
    ).toBeNull();
    expect(field(dialog).value).toBe("");
  });

  it("offers Try again for an unavailable save, repeats the request and keeps its key", async () => {
    mocks.set.mockResolvedValueOnce(failure("unavailable"));
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      copy.errors.unavailable,
    );
    mocks.set.mockResolvedValueOnce(success());
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.tryAgain }),
    );

    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));
    expect(posted(1)).toEqual(posted(0));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("repeats a clear as a clear after an unavailable answer", async () => {
    mocks.set.mockResolvedValueOnce(failure("unavailable"));
    show(member);

    const dialog = await openDialog(copy.changeDate);
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.markNotListed }),
    );
    await within(dialog).findByRole("alert");
    mocks.set.mockResolvedValueOnce(
      success({ listedOn: null, lockVersion: "8", outcome: "cleared" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.tryAgain }),
    );

    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));
    expect(posted(1)).toEqual(posted(0));
    expect(posted(1).intent).toBe("clear");
  });

  it("treats a thrown action as unavailable", async () => {
    mocks.set.mockRejectedValueOnce(new Error("network"));
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      copy.errors.unavailable,
    );
  });

  it("offers Try again for a company that was not found, which reads the page again", async () => {
    mocks.set.mockResolvedValue(failure("not_found"));
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      copy.errors.not_found,
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.tryAgain }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.set).toHaveBeenCalledOnce();
  });

  it("makes a new key after any answer but unavailable, and keeps it after unavailable", async () => {
    mocks.set
      .mockResolvedValueOnce(failure("unavailable"))
      .mockResolvedValueOnce(failure("unavailable"))
      .mockResolvedValueOnce(failure("date_out_of_range"))
      .mockResolvedValueOnce(failure("date_out_of_range"));
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      fireEvent.submit(dialog.querySelector("form")!);
      await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(attempt));
      await within(dialog).findByRole("alert");
      await waitFor(() =>
        expect(
          within(dialog).getByRole("button", { name: copy.save }),
        ).toBeEnabled(),
      );
    }

    const keys = [0, 1, 2, 3].map((call) => posted(call).idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[2]);
    expect(new Set(keys).size).toBe(2);
  });

  it("makes another key for another day", async () => {
    mocks.set.mockResolvedValue(failure("unavailable"));
    show(none);

    const dialog = await openDialog(copy.markListed);
    fireEvent.change(field(dialog), { target: { value: "2026-10-01" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: copy.save }),
      ).toBeEnabled(),
    );
    fireEvent.change(field(dialog), { target: { value: "2026-10-02" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(2));

    expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });
});
