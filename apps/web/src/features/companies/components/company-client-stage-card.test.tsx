import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock("@/features/companies/client-stage-actions", () => ({
  setClientCompanyStageAction: mocks.save,
}));
// The slot's states are drawn here; its loader is covered by its own test.
vi.mock("@/features/companies/company-client-stage-data", () => ({
  loadCompanyClientStageData: vi.fn(),
}));

import type { CompanyClientStageCardView } from "@/features/companies/company-client-stage-data";
import englishMessages from "../../../../messages/en.json";

import { CompanyClientStageCard } from "./company-client-stage-card";
import {
  CompanyClientStageSkeleton,
  CompanyClientStageUnavailable,
} from "./company-client-stage-slot";

const copy = englishMessages.Product.Company.clientStage;
const rounds = englishMessages.Product.Common.fundingRounds;
const companyId = "00000000-0000-4000-8000-000000000301";

const known: NonNullable<CompanyClientStageCardView["stage"]> = {
  fundingTotalUsd: 12_000_000,
  growthBasisPoints: 18_000,
  headcount: 20,
  latestRound: "series_a",
  latestRoundOn: "2026-01-02",
  observedAt: "2026-11-26T10:00:00.000Z",
  source: "provider",
};

function view(
  overrides: Partial<CompanyClientStageCardView> = {},
): CompanyClientStageCardView {
  return Object.freeze({
    capture: null,
    companyId,
    companyName: "Warp",
    companySlug: "warp",
    lockVersion: "0",
    stage: null,
    ...overrides,
  });
}

function card() {
  return screen.getByRole("region", { name: copy.title });
}

async function chooseRound(dialog: HTMLElement, option: string) {
  const trigger = within(dialog).getByRole("combobox", {
    name: copy.edit.round.label,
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

describe("CompanyClientStageCard", () => {
  beforeEach(() => {
    mocks.save.mockReset();
  });

  it("says in words that the stage is not known and offers to enter it", () => {
    renderWithIntl(<CompanyClientStageCard view={view()} />);

    const region = card();
    expect(
      within(region).getByRole("heading", { level: 2, name: copy.title }),
    ).toBeVisible();
    expect(within(region).getByText(copy.status.unknown)).toBeVisible();
    expect(within(region).getByText(copy.none)).toBeVisible();
    expect(within(region).queryByText(copy.status.known)).toBeNull();
    expect(
      within(region).getByRole("button", { name: copy.edit.triggerEnter }),
    ).toBeVisible();
  });

  it("shows the figures a provider read with where they came from and how the read went", () => {
    renderWithIntl(
      <CompanyClientStageCard
        view={view({
          capture: { settledAt: "2026-11-26T10:00:00.000Z", status: "found" },
          lockVersion: "1",
          stage: known,
        })}
      />,
    );

    const region = card();
    expect(within(region).getByText(copy.status.known)).toBeVisible();
    expect(within(region).getByText(copy.source.provider)).toBeVisible();
    expect(within(region).getByText("20")).toBeVisible();
    expect(within(region).getByText("180%")).toBeVisible();
    expect(within(region).getByText(rounds.series_a)).toBeVisible();
    expect(within(region).getByText("$12,000,000")).toBeVisible();
    expect(within(region).getByText(copy.capture.found)).toBeVisible();
    expect(
      within(region).getByRole("button", { name: copy.edit.triggerEdit }),
    ).toBeVisible();
  });

  it("says a figure that is not known is not known, and a round without a place in the order as another kind", () => {
    renderWithIntl(
      <CompanyClientStageCard
        view={view({
          lockVersion: "1",
          stage: {
            ...known,
            fundingTotalUsd: null,
            growthBasisPoints: null,
            latestRound: "grant",
          },
        })}
      />,
    );
    const region = card();
    expect(within(region).getAllByText(copy.unknown)).toHaveLength(2);
    expect(within(region).getByText(rounds.other)).toBeVisible();
  });

  it("says a Member's figures are never replaced and shows no capture line for them", () => {
    renderWithIntl(
      <CompanyClientStageCard
        view={view({
          capture: { settledAt: "2026-11-26T10:00:00.000Z", status: "found" },
          lockVersion: "2",
          stage: { ...known, source: "member" },
        })}
      />,
    );
    const region = card();
    expect(within(region).getByText(copy.source.member)).toBeVisible();
    expect(within(region).getByText(copy.memberNote)).toBeVisible();
    expect(within(region).queryByText(copy.capture.found)).toBeNull();
  });

  it.each([
    "dispatching",
    "found",
    "not_returned",
    "failed",
    "ambiguous",
    "interrupted",
    "not_sent",
  ] as const)("words a %s capture", (status) => {
    renderWithIntl(
      <CompanyClientStageCard
        view={view({ capture: { settledAt: null, status } })}
      />,
    );
    expect(within(card()).getByText(copy.capture[status])).toBeVisible();
  });

  it("saves the figures through the dialog with the lock version, and confirms them", async () => {
    mocks.save.mockResolvedValue({ status: "success", wasReplayed: false });
    renderWithIntl(<CompanyClientStageCard view={view()} />);

    fireEvent.click(
      within(card()).getByRole("button", { name: copy.edit.triggerEnter }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: copy.edit.title.replace("{company}", "Warp"),
    });
    fireEvent.change(within(dialog).getByLabelText(copy.edit.headcount.label), {
      target: { value: "20" },
    });
    fireEvent.change(within(dialog).getByLabelText(copy.edit.growth.label), {
      target: { value: "180" },
    });
    await chooseRound(dialog, rounds.series_a);
    fireEvent.change(within(dialog).getByLabelText(copy.edit.funding.label), {
      target: { value: "12000000" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.edit.submit }),
    );

    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    const posted = mocks.save.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(posted.entries())).toEqual({
      companyId,
      companySlug: "warp",
      expectedLockVersion: "0",
      fundingTotalUsd: "12000000",
      growthPercent: "180",
      headcount: "20",
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      latestRound: "series_a",
    });
    expect(await screen.findByText(copy.edit.success)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("starts the edit from what is stored, with growth as a percent", async () => {
    renderWithIntl(
      <CompanyClientStageCard
        view={view({ lockVersion: "3", stage: known })}
        defaultOpen
      />,
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByLabelText(copy.edit.headcount.label),
    ).toHaveValue("20");
    expect(within(dialog).getByLabelText(copy.edit.growth.label)).toHaveValue(
      "180",
    );
    expect(within(dialog).getByLabelText(copy.edit.funding.label)).toHaveValue(
      "12000000",
    );
    expect(
      within(dialog).getByRole("combobox", { name: copy.edit.round.label }),
    ).toHaveTextContent(rounds.series_a);
  });

  it.each(["series_unknown", "private_equity", "grant"])(
    "starts a stored %s round as not known and saves it without the hidden value",
    async (round) => {
      mocks.save.mockResolvedValue({ status: "success", wasReplayed: false });
      renderWithIntl(
        <CompanyClientStageCard
          view={view({
            lockVersion: "3",
            stage: { ...known, latestRound: round },
          })}
          defaultOpen
        />,
      );
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).getByRole("combobox", { name: copy.edit.round.label }),
      ).toHaveTextContent(copy.edit.round.none);

      fireEvent.click(
        within(dialog).getByRole("button", { name: copy.edit.submit }),
      );

      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
      const posted = mocks.save.mock.calls[0]?.[1] as FormData;
      expect(posted.get("latestRound")).toBe("");
      expect(posted.get("headcount")).toBe("20");
      expect(
        screen.queryByText(copy.edit.errors.latestRound),
      ).not.toBeInTheDocument();
    },
  );

  it("asks for a headcount, a round or a total raised before anything is sent", async () => {
    renderWithIntl(<CompanyClientStageCard view={view()} defaultOpen />);
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText(copy.edit.growth.label), {
      target: { value: "40" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.edit.submit }),
    );

    expect(await within(dialog).findByText(copy.edit.needOne)).toBeVisible();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("names a figure that cannot be read and sends nothing", async () => {
    renderWithIntl(<CompanyClientStageCard view={view()} defaultOpen />);
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText(copy.edit.headcount.label), {
      target: { value: "twenty" },
    });
    fireEvent.change(within(dialog).getByLabelText(copy.edit.growth.label), {
      target: { value: "fast" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: copy.edit.submit }),
    );

    expect(
      await within(dialog).findByText(copy.edit.errors.headcount),
    ).toBeVisible();
    expect(
      within(dialog).getByText(copy.edit.errors.growthPercent),
    ).toBeVisible();
    expect(
      within(dialog).getByLabelText(copy.edit.headcount.label),
    ).toHaveFocus();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([
    ["conflict", copy.edit.summary.conflict],
    ["forbidden", copy.edit.summary.forbidden],
    ["not-found", copy.edit.summary.notFound],
    ["unavailable", copy.edit.summary.unavailable],
    ["invalid", copy.edit.summary.invalid],
  ] as const)(
    "keeps the dialog open and says why on a %s refusal",
    async (code, text) => {
      mocks.save.mockResolvedValue({ code, field: null, status: "error" });
      renderWithIntl(
        <CompanyClientStageCard
          view={view({ lockVersion: "1", stage: known })}
          defaultOpen
        />,
      );
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("button", { name: copy.edit.submit }),
      );
      expect(await within(dialog).findByText(text)).toBeVisible();
      expect(screen.getByRole("dialog")).toBeVisible();
    },
  );
});

describe("the card's other states", () => {
  it("draws the unavailable state as an alert, never as an unknown stage", () => {
    renderWithIntl(<CompanyClientStageUnavailable company="Warp" />);
    expect(screen.getByText(copy.unavailable.title)).toBeVisible();
    expect(screen.queryByText(copy.status.unknown)).toBeNull();
  });

  it("draws a labelled skeleton while the read is out", () => {
    renderWithIntl(<CompanyClientStageSkeleton company="Warp" />);
    expect(screen.getByLabelText(copy.loading)).toBeInTheDocument();
  });
});
