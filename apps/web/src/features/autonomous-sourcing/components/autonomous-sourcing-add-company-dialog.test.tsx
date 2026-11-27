import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-company-actions",
  () => ({
    addAutonomousSourcingCompanyAction: (state: unknown, formData: FormData) =>
      mocks.add(state, formData),
  }),
);

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingListedCompanyView } from "@/features/autonomous-sourcing/autonomous-sourcing-companies-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingAddCompanyDialog } from "./autonomous-sourcing-add-company-dialog";

const copy = englishMessages.Product.AutonomousSourcing.role.companies.add;
const roleId = "00000000-0000-4000-8000-000000000900";
const target = "00000000-0000-4000-8000-000000000301";
const noStatus = {
  aboveReason: null,
  cycleNumber: null,
  profilesFound: null,
  reason: null,
};
const keyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function row(
  overrides: Partial<AutonomousSourcingListedCompanyView> = {},
): AutonomousSourcingListedCompanyView {
  return {
    addedByMember: true,
    approval: { approvedCount: 0, decidedCount: 0, pinnedBelowBar: false },
    domain: "stripe.example.test",
    excludedBy: null,
    lockVersion: 0,
    market: { status: "untracked" },
    name: "Stripe",
    pinned: false,
    pinnedAboveClient: false,
    position: 1,
    removed: false,
    sources: [{ group: "member", reason: "Stripe (stripe.example.test)" }],
    stage: null,
    status: { ...noStatus, key: "awaitingLookup" },
    targetCompanyId: target,
    ...overrides,
  };
}

function show(companies: readonly AutonomousSourcingListedCompanyView[] = []) {
  const view = renderWithIntl(
    <AutonomousSourcingAddCompanyDialog
      companies={companies}
      roleId={roleId}
    />,
  );
  return {
    ...view,
    update: (next: readonly AutonomousSourcingListedCompanyView[]) =>
      view.rerender(
        <AutonomousSourcingAddCompanyDialog companies={next} roleId={roleId} />,
      ),
  };
}

const trigger = () => screen.getByRole("button", { name: copy.trigger });
const nameField = () => screen.getByLabelText(copy.name);
const websiteField = () => screen.getByLabelText(copy.website);

async function openDialog() {
  fireEvent.click(trigger());
  return screen.findByRole("dialog");
}

function posted(call = 0) {
  const formData = mocks.add.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

const added = (targetCompanyId = target) => ({
  status: "success",
  targetCompanyId,
  wasReplayed: false,
});
const refused = (code: string) => ({ code, status: "error" });

/** The status region says the sentence, once the action and the refresh have settled. */
async function expectStatus(sentence: string | RegExp) {
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(sentence),
  );
}

function type(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

/** Types a name and website and submits the form, as Enter does in a field. */
function addStripe() {
  type(nameField(), "Stripe");
  type(websiteField(), "stripe.example.test");
  fireEvent.submit(nameField().closest("form")!);
}

describe("AutonomousSourcingAddCompanyDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.add.mockResolvedValue(added());
  });

  it("opens with focus on the name and labelled fields", async () => {
    show();

    trigger().focus();
    expect(trigger()).toHaveFocus();
    fireEvent.click(trigger());

    const dialog = await screen.findByRole("dialog", { name: copy.title });
    expect(within(dialog).getByText(copy.description)).toBeVisible();
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(nameField()).toBeRequired();
    expect(websiteField()).not.toBeRequired();
    expect(within(dialog).getByText(copy.websiteHint)).toBeVisible();
  });

  it("closes on Escape and hands focus back to the trigger", async () => {
    show();
    trigger().focus();
    const dialog = await openDialog();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("sends the typed name and website with the Role and a fresh key when Enter is pressed", async () => {
    show();
    await openDialog();

    addStripe();

    await waitFor(() => expect(mocks.add).toHaveBeenCalledOnce());
    expect(posted()).toEqual({
      idempotencyKey: expect.stringMatching(keyPattern),
      name: "Stripe",
      roleId,
      website: "stripe.example.test",
    });
  });

  it("says it is checking with Exa while the company is pending, and stays open", async () => {
    const view = show();
    await openDialog();
    addStripe();

    view.update([row()]);

    await expectStatus(
      "Checking Stripe with Exa… It can't be searched until it's confirmed.",
    );
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: copy.another })).toBeVisible();
  });

  it("says it is checking before the refreshed list has the company", async () => {
    show();
    await openDialog();
    addStripe();

    await expectStatus("Checking Stripe with Exa…");
  });

  it("follows the company to confirmed, with the name and website Exa gave", async () => {
    const view = show();
    await openDialog();
    addStripe();
    view.update([row()]);
    await screen.findByText(/Checking Stripe with Exa/u);

    view.update([
      row({
        name: "Stripe, Inc.",
        status: { ...noStatus, key: "notSearched" },
      }),
    ]);

    await expectStatus(
      "Confirmed as Stripe, Inc. (stripe.example.test). It will be searched in the next cycle.",
    );
  });

  it("says a company confirmed with no website without empty brackets", async () => {
    const view = show();
    await openDialog();
    addStripe();

    view.update([
      row({ domain: null, status: { ...noStatus, key: "notSearched" } }),
    ]);

    await expectStatus(
      "Confirmed as Stripe. It will be searched in the next cycle.",
    );
  });

  it.each([
    ["no_match", "Exa doesn't recognise Stripe. It won't be searched."],
    [
      "lookup_interrupted",
      "The check was interrupted, so it won't be repeated. Stripe won't be searched.",
    ],
    [
      "lookup_ambiguous",
      "Exa's answer about Stripe couldn't be confirmed, so it won't be repeated. It won't be searched.",
    ],
    ["lookup_failed", "Stripe couldn't be checked. Add it again to retry."],
    [
      "query_refused",
      "Stripe wasn't checked, because the name mentions a protected characteristic.",
    ],
  ] as const)("follows the company to %s", async (reason, sentence) => {
    const view = show();
    await openDialog();
    addStripe();

    view.update([
      row({ status: { ...noStatus, key: "notIdentified", reason } }),
    ]);

    await expectStatus(sentence);
  });

  it("says a company dropped as a duplicate, removed or excluded is not going to be searched", async () => {
    const view = show();
    await openDialog();
    addStripe();

    view.update([
      row({
        status: {
          ...noStatus,
          key: "notIdentified",
          reason: "duplicate_company",
        },
      }),
    ]);
    await expectStatus(
      "Stripe is the same company as another one on this list, so it was dropped.",
    );
    view.update([
      row({ removed: true, status: { ...noStatus, key: "removed" } }),
    ]);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Stripe was removed from this Role.",
      ),
    );
    view.update([
      row({
        excludedBy: { kind: "member_added", note: null },
        status: { ...noStatus, key: "excludedByRule" },
      }),
    ]);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Stripe is excluded from this Role, so it won't be searched.",
      ),
    );
    view.update([
      row({
        status: {
          ...noStatus,
          aboveReason: "above_client",
          key: "droppedAboveClient",
        },
      }),
    ]);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Confirmed as Stripe, but it is stronger than the client, so it won't be searched. Pin it from the list to search it anyway.",
      ),
    );
  });

  it("keeps the typed values and says why when the add is refused", async () => {
    mocks.add.mockResolvedValue(refused("already_listed"));
    show();
    await openDialog();
    addStripe();

    await expectStatus(copy.errors.already_listed);
    expect(nameField()).toHaveValue("Stripe");
    expect(websiteField()).toHaveValue("stripe.example.test");
    expect(screen.queryByRole("button", { name: copy.another })).toBeNull();
  });

  it.each(Object.keys(copy.errors) as (keyof typeof copy.errors)[])(
    "says the refusal %s in a sentence",
    async (code) => {
      mocks.add.mockResolvedValue(refused(code));
      show();
      await openDialog();
      addStripe();

      await expectStatus(copy.errors[code]);
    },
  );

  it("marks the name invalid and points it at the sentence when the name is refused", async () => {
    mocks.add.mockResolvedValue(refused("name_invalid"));
    show();
    await openDialog();
    addStripe();

    await screen.findByText(copy.errors.name_invalid);
    expect(nameField()).toBeInvalid();
    expect(websiteField()).toBeValid();
    expect(nameField().getAttribute("aria-describedby")).toBe(
      screen.getByText(copy.errors.name_invalid).id,
    );
  });

  it("marks the website invalid when the website is refused", async () => {
    mocks.add.mockResolvedValue(refused("website_invalid"));
    show();
    await openDialog();
    addStripe();

    await screen.findByText(copy.errors.website_invalid);
    expect(websiteField()).toBeInvalid();
    expect(nameField()).toBeValid();
  });

  it("repeats the same key after an unavailable answer and makes a new one after a definite one", async () => {
    mocks.add
      .mockResolvedValueOnce(refused("unavailable"))
      .mockResolvedValueOnce(refused("already_listed"))
      .mockResolvedValueOnce(refused("already_listed"));
    show();
    await openDialog();
    addStripe();
    await screen.findByText(copy.errors.unavailable);

    const submit = () => screen.getByRole("button", { name: copy.submit });
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(2));
    await screen.findByText(copy.errors.already_listed);
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(3));

    expect(posted(1).idempotencyKey).toBe(posted(0).idempotencyKey);
    expect(posted(2).idempotencyKey).not.toBe(posted(0).idempotencyKey);
  });

  it("treats a thrown action as unavailable", async () => {
    mocks.add.mockRejectedValue(new Error("synthetic"));
    show();
    await openDialog();
    addStripe();

    await expectStatus(copy.errors.unavailable);
  });

  it("starts over with Add another company, with empty fields", async () => {
    show();
    await openDialog();
    addStripe();
    fireEvent.click(await screen.findByRole("button", { name: copy.another }));

    await waitFor(() => expect(nameField()).toHaveValue(""));
    expect(websiteField()).toHaveValue("");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("closes with Done, and opens empty the next time", async () => {
    show();
    await openDialog();
    addStripe();
    fireEvent.click(await screen.findByRole("button", { name: copy.done }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openDialog();
    expect(nameField()).toHaveValue("");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("limits the name's length", async () => {
    show();
    await openDialog();
    expect(nameField()).toHaveAttribute("maxlength", "300");
  });
});
