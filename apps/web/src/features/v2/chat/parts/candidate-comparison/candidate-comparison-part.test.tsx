import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  candidateComparisonSample,
  candidateComparisonTurns,
} from "@/features/v2/sample-data/chat/candidate-comparison";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import { CandidateComparisonPart } from "./candidate-comparison-part";
import type { CandidateComparisonData } from "./schema";

const copy = englishMessages.V2.Chat.parts.candidateComparison;
const unsupported = englishMessages.V2.Chat.message.unsupported;

function partOf(id: string): CandidateComparisonData {
  const part = candidateComparisonTurns
    .find((turn) => turn.id === id)
    ?.reply.parts.find((item) => item.kind === "candidate-comparison");

  if (part === undefined) throw new Error(`No comparison in turn ${id}`);

  return part.data as CandidateComparisonData;
}

function renderPart(data: CandidateComparisonData) {
  const { actions } = recordingV2ChatPartActions();

  return renderWithIntl(
    <CandidateComparisonPart data={data} actions={actions} />,
  );
}

describe("CandidateComparisonPart", () => {
  it("compares two candidates against each must-have", () => {
    renderPart(candidateComparisonSample);

    expect(
      screen.getByRole("heading", {
        name: "Candidates compared for Founding Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: copy.mustHave }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: /^Tom Okafor/u }),
    ).toHaveTextContent("Strong · Quillpay");
    expect(
      screen.getByRole("columnheader", { name: /^Rahul Mehta/u }),
    ).toHaveTextContent("Maybe · Tessellate");
    expect(
      screen.getByRole("rowheader", {
        name: "Shipped production TypeScript in a product team",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(copy.status.met)).toHaveLength(5);
    expect(
      screen.getByText(
        "“Built and shipped the TypeScript checkout SDK used by 2,000 merchants”",
      ),
    ).toBeInTheDocument();
  });

  it("scrolls the table inside a focusable region named by the title", () => {
    renderPart(candidateComparisonSample);

    const region = screen.getByRole("region", {
      name: "Candidates compared for Founding Engineer · String",
    });

    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getByRole("table")).toBeInTheDocument();
  });

  it("shows three candidates, a Not met reading and a note without quotation marks", () => {
    renderPart(partOf("candidate-comparison.three-way"));

    expect(screen.getAllByRole("columnheader")).toHaveLength(4);
    expect(screen.getByText(copy.status.notMet)).toBeInTheDocument();
    expect(screen.getByText(copy.status.unclear)).toBeInTheDocument();
    expect(
      screen.getByText("Her roles are backend services and internal tools"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Profile does not show the company stage when he joined",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/“Her roles/u)).not.toBeInTheDocument();
  });

  it("refuses to compare candidates on different roles", () => {
    renderPart(partOf("candidate-comparison.different-roles"));

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: copy.differentRoles.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.differentRoles.text)).toBeInTheDocument();
    expect(
      screen.getByText("Tom Okafor: Founding Engineer · String"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Chris Adeyemi: Senior Account Executive · Northwind"),
    ).toBeInTheDocument();
  });

  it("shows the unsupported card for an invalid payload", () => {
    const { actions } = recordingV2ChatPartActions();

    renderWithIntl(
      <V2ChatPart
        part={{
          kind: "candidate-comparison",
          data: { ...candidateComparisonSample, state: "unknown" },
        }}
        actions={actions}
      />,
    );

    expect(screen.getByText(unsupported.title)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
