import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  sampleSettings,
  sampleSettingsUnavailable,
  type SampleSettings,
} from "../../sample-data/settings";
import {
  settingsSectionIds,
  type SettingsSectionId,
} from "../settings-sections";
import { SettingsScreen } from "./settings-screen";

const product = englishMessages.Product.Settings;
const v2 = englishMessages.V2.Settings;

function renderScreen(
  options: { data?: SampleSettings; initialSection?: SettingsSectionId } = {},
) {
  return renderWithIntl(
    <SettingsScreen
      data={options.data ?? sampleSettings}
      initialSection={options.initialSection ?? "members"}
    />,
  );
}

function tab(name: RegExp) {
  return screen.getByRole("tab", { name });
}

function panel() {
  return screen.getByRole("tabpanel");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SettingsScreen", () => {
  it("opens on Members with one heading and the section list", () => {
    renderScreen();

    expect(
      screen.getAllByRole("heading", { level: 1, name: v2.title }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("tablist", { name: v2.sections.label }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(tab(/^Member allowlist/u)).toHaveAttribute("aria-selected", "true");
    expect(
      within(panel()).getByRole("heading", {
        level: 2,
        name: product.members.title,
      }),
    ).toBeInTheDocument();
  });

  it("honours the section it is opened on", () => {
    renderScreen({ initialSection: "policy" });

    expect(tab(/^Spend and policy/u)).toHaveAttribute("aria-selected", "true");
    expect(
      within(panel()).getByRole("heading", { name: v2.sections.policy }),
    ).toBeInTheDocument();
  });

  it("notes four active members, one connection to look at and three mailboxes", () => {
    renderScreen();

    expect(tab(/^Member allowlist/u)).toHaveTextContent("4 active");
    expect(tab(/^Connections/u)).toHaveTextContent("1 needs attention");
    expect(tab(/^Sending health/u)).toHaveTextContent("3 mailboxes");
    expect(tab(/^Contact enrichment/u)).toHaveTextContent(
      /^Contact enrichment$/u,
    );
  });

  it("switches section on a click and puts it in the address", () => {
    const replaceState = vi.spyOn(history, "replaceState");
    renderScreen();

    fireEvent.click(tab(/^Connections/u));

    expect(tab(/^Connections/u)).toHaveAttribute("aria-selected", "true");
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/v2/settings?view=connections",
    );
    expect(
      within(panel()).getByRole("heading", { name: v2.sections.connections }),
    ).toBeInTheDocument();
  });

  it("lists the four connections with a tag and a detail each", () => {
    renderScreen({ initialSection: "connections" });
    const items = within(panel()).getAllByRole("listitem");

    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent("Instantly");
    expect(items[0]).toHaveTextContent("Connected");
    expect(items[0]).toHaveTextContent("Last checked Nov 27, 2026, 09:40 AM.");
    expect(items[1]).toHaveTextContent("3 client channels");
    expect(items[2]).toHaveTextContent("Crust Data");
    expect(items[2]).toHaveTextContent("Degraded");
    expect(items[2]).toHaveTextContent(
      `${product.connections.reasons.rateLimited} ${product.connections.notified}`,
    );
    expect(items[3]).toHaveTextContent("Not configured");
    expect(items[3]).toHaveTextContent(product.connections.notConfigured);
  });

  it("shows today's sending, the webhook line and one row per mailbox", () => {
    renderScreen({ initialSection: "sending" });

    expect(
      within(panel()).getByText(
        "Sending today: 64 released · 61 sent · across 3 mailboxes · allowance 90.",
      ),
    ).toBeInTheDocument();
    expect(
      within(panel()).getByText(/^Webhooks: connected\./u),
    ).toHaveTextContent(v2.sending.haltNote);

    const table = within(
      within(panel()).getByRole("region", { name: v2.sending.tableLabel }),
    ).getByRole("table");
    const rows = within(table).getAllByRole("row");

    expect(rows).toHaveLength(5);
    expect(rows[1]).toHaveTextContent("you@string.provena-mail.example");
    expect(rows[1]).toHaveTextContent("Ready");
    expect(rows[1]).toHaveTextContent(
      "28 released of 30 · 27 sent · ramp day 34",
    );
    expect(rows[1]).toHaveTextContent("0.8%");
    expect(rows[3]).toHaveTextContent("Warming");
    expect(rows[4]).toHaveTextContent("Not started");
    expect(rows[4]).toHaveTextContent(v2.sending.notStartedDetail);
    expect(rows[4]).toHaveTextContent(v2.sending.noBounces);
    expect(rows[4]).toHaveTextContent("Harbor");
  });

  it("shows the empty state when no mailbox is sending", () => {
    if (sampleSettings.sending.status !== "available") throw new Error();
    renderScreen({
      initialSection: "sending",
      data: {
        ...sampleSettings,
        sending: { ...sampleSettings.sending, mailboxes: [] },
      },
    });

    expect(
      within(panel()).getByText(product.connections.instantly.health.empty),
    ).toBeInTheDocument();
    expect(within(panel()).queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the enrichment figures and each credits state", () => {
    if (sampleSettings.enrichment.status !== "available") throw new Error();
    const { unmount } = renderScreen({ initialSection: "enrichment" });
    const figures = within(panel());

    expect(
      figures.getByText("Lookups this month").nextSibling,
    ).toHaveTextContent("68");
    expect(
      figures.getByText("Verified emails found").nextSibling,
    ).toHaveTextContent("57 of 68 · 84%");
    expect(
      figures.getByText("Crust Data credits left").nextSibling,
    ).toHaveTextContent("4,210");
    unmount();

    for (const [credits, text] of [
      [{ kind: "notReported" }, product.connections.crust.creditsNotReported],
      [{ kind: "unavailable" }, product.connections.crust.creditsUnavailable],
    ] as const) {
      const view = renderScreen({
        initialSection: "enrichment",
        data: {
          ...sampleSettings,
          enrichment: { ...sampleSettings.enrichment, credits },
        },
      });

      expect(
        within(panel()).getByText("Crust Data credits left").nextSibling,
      ).toHaveTextContent(text);
      view.unmount();
    }
  });

  it("lists the nine policy rows and the version line", () => {
    renderScreen({ initialSection: "policy" });
    const list = within(panel());

    expect(list.getAllByRole("term")).toHaveLength(9);
    expect(
      list.getByText("Spend cap per sourcing cycle").nextSibling,
    ).toHaveTextContent("$75");
    expect(
      list.getByText("Judge rejections sampled for review").nextSibling,
    ).toHaveTextContent("10%");
    expect(
      list.getByText("Talent intelligence refresh spend").nextSibling,
    ).toHaveTextContent("$50 a day");
    expect(
      list.getByText("Contact details reused for").nextSibling,
    ).toHaveTextContent("90 days");
    expect(
      list.getByText("Policy version 4 · changed Nov 12, 2026 by Your Name"),
    ).toBeInTheDocument();
  });
});

describe("a section that could not load", () => {
  const unavailableCopy: Record<SettingsSectionId, readonly string[]> = {
    members: [product.members.feedback.unavailable],
    connections: [product.connections.unavailable],
    sending: [v2.sending.unavailable],
    enrichment: [product.connections.crust.figuresUnavailable],
    policy: [
      englishMessages.Product.AutonomousSourcing.settings.unavailable.title,
      englishMessages.Product.AutonomousSourcing.settings.unavailable
        .description,
    ],
  };

  it.each(settingsSectionIds)(
    "shows the unavailable copy for %s while another section still renders",
    (id) => {
      const other: SettingsSectionId =
        id === "policy" ? "connections" : "policy";
      const data = {
        ...sampleSettings,
        [id]: sampleSettingsUnavailable[id],
      } as SampleSettings;
      renderScreen({ data, initialSection: id });

      for (const copy of unavailableCopy[id]) {
        expect(within(panel()).getByText(copy)).toBeInTheDocument();
      }

      fireEvent.click(
        screen.getByRole("tab", {
          name: new RegExp(
            `^${
              {
                members: product.members.title,
                connections: v2.sections.connections,
                sending: product.connections.instantly.health.title,
                enrichment: v2.sections.enrichment,
                policy: v2.sections.policy,
              }[other]
            }`,
            "u",
          ),
        }),
      );

      for (const copy of unavailableCopy[other]) {
        expect(within(panel()).queryByText(copy)).not.toBeInTheDocument();
      }
    },
  );

  it("drops the notes of the unreadable sections", () => {
    renderScreen({ data: sampleSettingsUnavailable });

    expect(tab(/^Member allowlist/u)).not.toHaveTextContent("active");
    expect(tab(/^Connections/u)).not.toHaveTextContent("attention");
    expect(tab(/^Sending health/u)).not.toHaveTextContent("mailbox");
  });
});
