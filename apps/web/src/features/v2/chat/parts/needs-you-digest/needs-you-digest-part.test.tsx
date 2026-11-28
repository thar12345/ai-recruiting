import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  needsYouDigestAccountExecutiveSample,
  needsYouDigestClearRunningSample,
  needsYouDigestClearSample,
  needsYouDigestSample,
} from "@/features/v2/sample-data/chat/needs-you-digest";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import { NeedsYouDigestPart } from "./needs-you-digest-part";
import type { NeedsYouDigestData } from "./schema";

const copy = englishMessages.V2.Chat.parts.needsYouDigest;

function rowsOf() {
  return within(screen.getByRole("list")).getAllByRole("listitem");
}

function renderDigest(data: NeedsYouDigestData) {
  const recording = recordingV2ChatPartActions();

  renderWithIntl(
    <NeedsYouDigestPart data={data} actions={recording.actions} />,
  );

  return recording;
}

describe("NeedsYouDigestPart", () => {
  it("shows the role, then each waiting item in order with its tag, reason and link", () => {
    const { calls } = renderDigest(needsYouDigestSample);

    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("list", {
        name: "Waiting on you for Founding Engineer · String",
      }),
    ).toBeInTheDocument();

    const rows = rowsOf();

    expect(rows.map((row) => row.getAttribute("data-kind"))).toEqual([
      "review",
      "reply",
      "brief",
      "client",
    ]);
    expect(within(rows[0]!).getByText("4 candidates to review")).toBeVisible();
    expect(
      within(rows[0]!).getByText("2 strong · 1 maybe · 1 second look"),
    ).toBeVisible();
    expect(within(rows[1]!).getByText("Reply held: Priya Raman")).toBeVisible();
    expect(
      within(rows[3]!).getByText("Submitted to String 4 business days ago"),
    ).toBeVisible();
    expect(calls.linkTo).toHaveLength(4);
    expect(calls.sendPrompt).toEqual([]);
  });

  it("links Review for the queue and Open for the rest, each to its screen", () => {
    renderDigest(needsYouDigestSample);

    const links = screen.getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      copy.action.review,
      copy.action.open,
      copy.action.open,
      copy.action.open,
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/v2/sourcing?company=string&role=fe&view=queue",
      "/v2/triage?company=string&role=fe&view=held",
      "/v2/sourcing?company=string&role=fe&view=learnings",
      "/v2/candidates?company=string&role=fe",
    ]);
  });

  it("tells the identical Open links apart by naming their row, starting with the visible word", () => {
    renderDigest(needsYouDigestSample);

    expect(
      screen.getByRole("link", { name: "Open Reply held: Priya Raman" }),
    ).toHaveTextContent(copy.action.open);
    expect(
      screen.getByRole("link", { name: "Open Brief change suggested" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Review 4 candidates to review" }),
    ).toHaveTextContent(copy.action.review);
  });

  it("marks the urgent kinds in words as well as colour", () => {
    renderDigest(needsYouDigestSample);

    const [review, reply, brief, client] = rowsOf();

    for (const [row, urgent] of [
      [review, false],
      [reply, true],
      [brief, false],
      [client, true],
    ] as const) {
      const tag = row!.querySelector('[data-slot="v2-tag"]');

      expect(tag?.textContent?.includes(copy.urgent)).toBe(urgent);
    }
  });

  it("shows a template row on the account executive role", () => {
    renderDigest(needsYouDigestAccountExecutiveSample);

    const rows = rowsOf();

    expect(rows.map((row) => row.getAttribute("data-kind"))).toEqual([
      "review",
      "reply",
      "template",
    ]);
    expect(
      within(rows[2]!).getByText("Outreach template awaiting approval"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Open Outreach template awaiting approval",
      }),
    ).toHaveAttribute("href", "/v2/outreach?company=northwind&role=ae");
  });

  it("says sourcing is paused when nothing needs the person on a paused role", () => {
    renderDigest(needsYouDigestClearSample);

    expect(screen.getByText(copy.empty.paused)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Product Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says only that nothing needs the person when sourcing is running", () => {
    renderDigest(needsYouDigestClearRunningSample);

    expect(screen.getByText(copy.empty.running)).toBeInTheDocument();
    expect(screen.queryByText(copy.empty.paused)).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("renders an empty item list as the unsupported card, with no payload text", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatPart
        part={{
          kind: "needs-you-digest",
          data: { state: "items", roleId: "fe", items: [] },
        }}
        actions={actions}
      />,
    );

    expect(
      screen.getByText(englishMessages.V2.Chat.message.unsupported.title),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("items");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});
