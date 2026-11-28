import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { availabilityOf, scopeRoles, summarise } from "../metrics-figures";
import { MetricsKeyRates } from "./metrics-key-rates";

const { keyRates } = englishMessages.V2.Metrics;

function renderRates(
  focus: Parameters<typeof scopeRoles>[0],
  window: "30" | "90" = "90",
) {
  return renderWithIntl(
    <MetricsKeyRates
      availability={availabilityOf("default")}
      summary={summarise(scopeRoles(focus), window)}
    />,
  );
}

function card(label: string): HTMLElement {
  const element = screen.getByText(label).parentElement;
  if (element === null) throw new Error(`No card for ${label}`);

  return element;
}

describe("MetricsKeyRates", () => {
  it("shows a median and the slowest tenth, from real decision times", () => {
    renderRates({ companyId: null, roleId: null });

    expect(card(keyRates.timeToDecide.label)).toHaveTextContent(
      "Slowest tenth:",
    );
  });

  it("keeps the cost amount under 10 approvals and adds the note", () => {
    renderRates({ companyId: "string", roleId: "pe" }, "30");

    const cost = card(keyRates.cost.label);
    expect(within(cost).getByText(/^\$[\d.,]+$/u)).toBeVisible();
    expect(cost).toHaveTextContent("Fewer than 10 approvals");
  });

  it("reads Nobody sent to the client yet when nothing was sent", () => {
    renderRates({ companyId: "string", roleId: "pe" }, "30");

    const client = card(keyRates.clientApproval.label);
    expect(client).toHaveTextContent(keyRates.none);
    expect(client).toHaveTextContent(keyRates.clientApproval.noneYet);
  });
});
