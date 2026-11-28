import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { reviewBatchSample } from "@/features/v2/sample-data/chat/review-batch";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ReviewBatchPart } from "./review-batch-part";
import { reviewBatchSchema } from "./schema";

const copy = englishMessages.V2.Chat.parts.reviewBatch;

function renderBatch(options: Readonly<{ busy?: boolean }> = {}) {
  const recording = recordingV2ChatPartActions({}, options);

  renderWithIntl(
    <ReviewBatchPart data={reviewBatchSample} actions={recording.actions} />,
  );

  return recording;
}

function box(name: string) {
  return screen.getByRole("checkbox", { name });
}

function approve() {
  return screen.getByRole("button", { name: copy.approveSelected });
}

function reject() {
  return screen.getByRole("button", { name: copy.rejectSelected });
}

describe("ReviewBatchPart", () => {
  it("lists every candidate with a labelled checkbox, must-haves met and a verdict", () => {
    renderBatch();

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("4 waiting")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: copy.label });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    for (const { name } of reviewBatchSample.candidates) {
      expect(box(name)).not.toBeChecked();
    }
    expect(screen.getAllByText("3 of 3 must-haves met")).toHaveLength(2);
    expect(screen.getAllByText("2 of 3 must-haves met")).toHaveLength(2);
    expect(screen.getAllByText(copy.verdict.strong)).toHaveLength(2);
    expect(screen.getByText(copy.verdict.maybe)).toBeInTheDocument();
    expect(screen.getByText(copy.verdict.secondLook)).toBeInTheDocument();
  });

  it("starts with the hint and both buttons unavailable but focusable", () => {
    const { calls } = renderBatch();

    expect(screen.getByText(copy.hint)).toBeInTheDocument();
    for (const button of [approve(), reject()]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button);
    }
    expect(calls.openConfirmation).toEqual([]);
  });

  it("marks the selected rows and counts them, and brings the hint back", () => {
    renderBatch();

    fireEvent.click(box("Tom Okafor"));
    fireEvent.click(box("Aiko Tanaka"));

    expect(box("Tom Okafor")).toBeChecked();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(box("Tom Okafor").closest("li")).toHaveAttribute("data-selected");
    expect(box("Rahul Mehta").closest("li")).not.toHaveAttribute(
      "data-selected",
    );
    expect(approve()).not.toHaveAttribute("aria-disabled", "true");

    fireEvent.click(box("Tom Okafor"));
    fireEvent.click(box("Aiko Tanaka"));

    expect(screen.getByText(copy.hint)).toBeInTheDocument();
    expect(approve()).toHaveAttribute("aria-disabled", "true");
  });

  it("opens one confirmation for the selection, even on a double click", () => {
    const { calls } = renderBatch();

    fireEvent.click(box("Aiko Tanaka"));
    fireEvent.click(box("Tom Okafor"));
    fireEvent.click(approve());
    fireEvent.click(approve());

    expect(calls.openConfirmation).toEqual([
      { proposalId: "review-batch.approve-fe-tom-aiko", override: undefined },
    ]);
  });

  it("allows the request again once the selection changes", () => {
    const { calls } = renderBatch();

    fireEvent.click(box("Tom Okafor"));
    fireEvent.click(approve());
    fireEvent.click(box("Aiko Tanaka"));
    fireEvent.click(approve());
    fireEvent.click(reject());

    expect(calls.openConfirmation.map(({ proposalId }) => proposalId)).toEqual([
      "review-batch.approve-fe-tom",
      "review-batch.approve-fe-tom-aiko",
      "review-batch.reject-fe-tom-aiko",
    ]);
  });

  it("rejects Grace on her own", () => {
    const { calls } = renderBatch();

    fireEvent.click(box("Grace Liu"));
    fireEvent.click(reject());

    expect(calls.openConfirmation.map(({ proposalId }) => proposalId)).toEqual([
      "review-batch.reject-fe-grace",
    ]);
  });

  it("does nothing while a turn is in flight", () => {
    const { calls } = renderBatch({ busy: true });

    fireEvent.click(box("Tom Okafor"));
    fireEvent.click(approve());
    fireEvent.click(reject());

    expect(approve()).toHaveAttribute("aria-disabled", "true");
    expect(reject()).toHaveAttribute("aria-disabled", "true");
    expect(calls.openConfirmation).toEqual([]);
  });

  it("says so when nobody is waiting, with no checkboxes or buttons", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ReviewBatchPart
        data={{ roleId: "pe", candidates: [] }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    expect(screen.getByText("0 waiting")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("reviewBatchSchema", () => {
  const [first, second] = reviewBatchSample.candidates;

  it("accepts the sample and an empty list", () => {
    expect(reviewBatchSchema.safeParse(reviewBatchSample).success).toBe(true);
    expect(
      reviewBatchSchema.safeParse({ roleId: "pe", candidates: [] }).success,
    ).toBe(true);
  });

  it("rejects more must-haves met than there are", () => {
    expect(
      reviewBatchSchema.safeParse({
        roleId: "fe",
        candidates: [{ ...first, mustHavesMet: 4, mustHavesTotal: 3 }],
      }).success,
    ).toBe(false);
  });

  it("rejects a candidate with no must-haves", () => {
    expect(
      reviewBatchSchema.safeParse({
        roleId: "fe",
        candidates: [{ ...first, mustHavesMet: 0, mustHavesTotal: 0 }],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate candidate ids", () => {
    expect(
      reviewBatchSchema.safeParse({
        roleId: "fe",
        candidates: [first, { ...second, id: first?.id }],
      }).success,
    ).toBe(false);
  });

  it("rejects an id a proposal id could not carry", () => {
    expect(
      reviewBatchSchema.safeParse({
        roleId: "fe",
        candidates: [{ ...first, id: "c1" }],
      }).success,
    ).toBe(false);
  });
});
