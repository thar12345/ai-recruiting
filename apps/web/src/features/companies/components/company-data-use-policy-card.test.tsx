import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("@/features/companies/data-use-policy-actions", () => ({
  recordCompanyDataUsePolicyAction: mocks.record,
}));
// The slot's states are drawn here; its loader is covered by its own test.
vi.mock("@/features/companies/company-data-use-policy-data", () => ({
  loadCompanyDataUsePolicyData: vi.fn(),
}));

import type {
  CompanyDataUsePolicyCardView,
  CompanyDataUsePolicyEntryView,
} from "@/features/companies/company-data-use-policy-data";
import englishMessages from "../../../../messages/en.json";

import { CompanyDataUsePolicyCard } from "./company-data-use-policy-card";
import {
  CompanyDataUsePolicySkeleton,
  CompanyDataUsePolicyUnavailable,
} from "./company-data-use-policy-slot";

const copy = englishMessages.Product.Company.dataUse;
const companyId = "00000000-0000-4000-8000-000000000301";

function entry(
  overrides: Partial<CompanyDataUsePolicyEntryView> = {},
): CompanyDataUsePolicyEntryView {
  return Object.freeze({
    basisCode: "contract_amendment",
    documentReference: "MSA section 9",
    effectiveFrom: "2025-12-01T00:00:00.000Z",
    note: null,
    policyId: "00000000-0000-4000-8000-000000000401",
    recordedAt: "2025-12-02T09:30:00.000Z",
    recordedByDisplayName: "Synthetic Recorder",
    trainingUse: "allowed",
    ...overrides,
  });
}

function view(
  entries: readonly CompanyDataUsePolicyEntryView[] = [],
): CompanyDataUsePolicyCardView {
  return Object.freeze({
    companyId,
    companyLockVersion: "4",
    companyName: "Warp",
    companySlug: "warp",
    entries,
    todayIsoDate: "2026-01-01",
  });
}

async function chooseBasis(dialog: HTMLElement, option: string) {
  const trigger = within(dialog).getByRole("combobox", {
    name: copy.record.basis.label,
  });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
  });
}

function card() {
  return screen.getByRole("region", { name: copy.title });
}

describe("CompanyDataUsePolicyCard", () => {
  beforeEach(() => {
    mocks.record.mockReset();
  });

  it("names a Company with no policy unknown and excluded, never as allowed", () => {
    renderWithIntl(<CompanyDataUsePolicyCard view={view()} />);

    const region = card();
    expect(
      within(region).getByRole("heading", { level: 2, name: copy.title }),
    ).toBeVisible();
    expect(
      within(region).getByRole("heading", {
        level: 3,
        name: copy.history.title,
      }),
    ).toBeVisible();
    expect(within(region).getByText(copy.status.unknown)).toBeVisible();
    expect(within(region).getByText(copy.excludedBadge)).toBeVisible();
    expect(within(region).getByText(copy.statusNote.unknown)).toBeVisible();
    expect(within(region).queryByText(copy.status.allowed)).toBeNull();
    expect(within(region).getByText(copy.history.empty.title)).toBeVisible();
    expect(
      within(region).getByRole("button", { name: copy.record.trigger }),
    ).toBeVisible();
  });

  it("shows an allowed policy as the one in force without the exclusion badge", () => {
    renderWithIntl(<CompanyDataUsePolicyCard view={view([entry()])} />);

    const region = card();
    expect(within(region).getAllByText(copy.status.allowed)).toHaveLength(2);
    expect(within(region).getByText(copy.statusNote.allowed)).toBeVisible();
    expect(within(region).queryByText(copy.excludedBadge)).toBeNull();
    expect(within(region).getByText(copy.history.inForce)).toBeVisible();
    expect(
      within(region).getByText(copy.basis.contract_amendment),
    ).toBeVisible();
    expect(within(region).getByText(/^Effective .*Dec.*2025$/u)).toBeVisible();
    expect(
      within(region).getByText(/^Recorded .*Dec.*2025 by Synthetic Recorder$/u),
    ).toBeVisible();
    expect(within(region).getByText("Document: MSA section 9")).toBeVisible();
  });

  it("shows a denied policy as excluded and keeps older entries as history", () => {
    renderWithIntl(
      <CompanyDataUsePolicyCard
        view={view([
          entry({
            basisCode: "client_instruction",
            documentReference: null,
            effectiveFrom: "2025-12-20T00:00:00.000Z",
            note: "Client asked by email",
            policyId: "00000000-0000-4000-8000-000000000402",
            trainingUse: "denied",
          }),
          entry(),
        ])}
      />,
    );

    const region = card();
    expect(within(region).getByText(copy.statusNote.denied)).toBeVisible();
    expect(within(region).queryByText(copy.excludedBadge)).toBeNull();
    const items = within(region).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText(copy.history.inForce)).toBeVisible();
    expect(
      within(items[0]!).getByText("Note: Client asked by email"),
    ).toBeVisible();
    expect(within(items[1]!).queryByText(copy.history.inForce)).toBeNull();
    expect(within(items[1]!).getByText(copy.status.allowed)).toBeVisible();
  });

  it("treats an explicit unknown policy like no policy", () => {
    renderWithIntl(
      <CompanyDataUsePolicyCard
        view={view([entry({ trainingUse: "unknown" })])}
      />,
    );
    expect(within(card()).getByText(copy.excludedBadge)).toBeVisible();
  });

  it("records a policy through the dialog and confirms it", async () => {
    mocks.record.mockResolvedValue({ status: "success", wasReplayed: false });
    renderWithIntl(<CompanyDataUsePolicyCard view={view()} />);

    fireEvent.click(
      within(card()).getByRole("button", { name: copy.record.trigger }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: copy.record.title,
    });
    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: new RegExp(
          `^${copy.record.trainingUse.options.allowed.label}`,
          "u",
        ),
      }),
    );
    await chooseBasis(dialog, copy.basis.contract_amendment);
    fireEvent.change(
      within(dialog).getByLabelText(copy.record.document.label),
      { target: { value: "MSA section 9" } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.record.submit }),
    );

    await waitFor(() => expect(mocks.record).toHaveBeenCalledOnce());
    const posted = mocks.record.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(posted.entries())).toEqual({
      basisCode: "contract_amendment",
      companyId,
      companySlug: "warp",
      documentReference: "MSA section 9",
      effectiveFrom: "2026-01-01",
      expectedLockVersion: "4",
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      note: "",
      trainingUse: "allowed",
    });
    expect(await screen.findByText(copy.record.success)).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: copy.record.title }),
      ).toBeNull(),
    );
  });

  it("requires an explicit choice and a basis before anything is sent", async () => {
    renderWithIntl(<CompanyDataUsePolicyCard view={view()} defaultOpen />);

    const dialog = await screen.findByRole("dialog", {
      name: copy.record.title,
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.record.submit }),
    );

    expect(
      within(dialog).getByText(copy.record.trainingUse.error),
    ).toBeVisible();
    expect(within(dialog).getByText(copy.record.basis.error)).toBeVisible();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(
      within(dialog).getByRole("radio", {
        name: new RegExp(
          `^${copy.record.trainingUse.options.unknown.label}`,
          "u",
        ),
      }),
    ).not.toBeChecked();
  });

  it("refuses a future effective day before anything is sent", async () => {
    renderWithIntl(<CompanyDataUsePolicyCard view={view()} defaultOpen />);

    const dialog = await screen.findByRole("dialog", {
      name: copy.record.title,
    });
    const effective = within(dialog).getByLabelText(
      copy.record.effectiveFrom.label,
    );
    expect(effective).toHaveAttribute("max", "2026-01-01");
    fireEvent.change(effective, { target: { value: "2026-01-02" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.record.submit }),
    );
    expect(
      within(dialog).getByText(copy.record.effectiveFrom.invalid),
    ).toBeVisible();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", copy.record.errors.forbidden],
    ["not-found", copy.record.errors.notFound],
    ["company-inactive", copy.record.errors.companyInactive],
    ["conflict", copy.record.errors.conflict],
    ["unavailable", copy.record.errors.unavailable],
    ["invalid", copy.record.errors.invalid],
  ] as const)(
    "keeps the dialog open and says why on %s",
    async (code, message) => {
      mocks.record.mockResolvedValue({ code, field: null, status: "error" });
      renderWithIntl(<CompanyDataUsePolicyCard view={view()} defaultOpen />);

      const dialog = await screen.findByRole("dialog", {
        name: copy.record.title,
      });
      fireEvent.click(
        within(dialog).getByRole("radio", {
          name: new RegExp(
            `^${copy.record.trainingUse.options.denied.label}`,
            "u",
          ),
        }),
      );
      await chooseBasis(dialog, copy.basis.correction);
      fireEvent.click(
        within(dialog).getByRole("button", { name: copy.record.submit }),
      );

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        message,
      );
      expect(
        screen.getByRole("dialog", { name: copy.record.title }),
      ).toBeVisible();
      expect(screen.queryByText(copy.record.success)).toBeNull();
    },
  );

  it("names the field the server refused", async () => {
    mocks.record.mockResolvedValue({
      code: "invalid",
      field: "note",
      status: "error",
    });
    renderWithIntl(<CompanyDataUsePolicyCard view={view()} defaultOpen />);

    const dialog = await screen.findByRole("dialog", {
      name: copy.record.title,
    });
    fireEvent.click(
      within(dialog).getByRole("radio", {
        name: new RegExp(
          `^${copy.record.trainingUse.options.denied.label}`,
          "u",
        ),
      }),
    );
    await chooseBasis(dialog, copy.basis.correction);
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.record.submit }),
    );

    expect(
      await within(dialog).findByText(copy.record.note.invalid),
    ).toBeVisible();
    expect(within(dialog).queryByText(copy.record.errors.invalid)).toBeNull();
  });
});

describe("Company data-use policy slot states", () => {
  it("draws a labelled loading skeleton", () => {
    renderWithIntl(<CompanyDataUsePolicySkeleton company="Warp" />);
    expect(screen.getByLabelText(copy.loading)).toBeInTheDocument();
    expect(screen.getByText(copy.title)).toBeVisible();
  });

  it("draws unavailable as an error, never as an unknown policy", () => {
    renderWithIntl(<CompanyDataUsePolicyUnavailable company="Warp" />);
    expect(screen.getByText(copy.unavailable.title)).toBeVisible();
    expect(screen.getByText(copy.unavailable.description)).toBeVisible();
    expect(screen.queryByText(copy.excludedBadge)).toBeNull();
    expect(screen.queryByText(copy.status.unknown)).toBeNull();
  });
});
