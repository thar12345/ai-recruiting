import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/render-with-intl";
import messages from "../../../../messages/en.json";
import type { SuppressionMutationState } from "../suppression-action-state";
const mocks = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock("../suppression-actions", () => ({
  addCompanySuppressionAction: mocks.action,
}));
vi.mock("./company-operations-panel", async () => {
  const { CompanySuppressionCard } = await import("./company-suppression-card");
  return {
    CompanyOperationsPanel: (props: {
      companyId: string;
      companyName: string;
      suppressions: [];
      persist: () => Promise<SuppressionMutationState>;
      mutationState: SuppressionMutationState;
      pending: boolean;
    }) => (
      <CompanySuppressionCard
        companyId={props.companyId}
        companyName={props.companyName}
        entries={props.suppressions}
        persist={props.persist}
        mutationState={props.mutationState}
        pending={props.pending}
      />
    ),
  };
});
import { CompanyOperationsIsland } from "./company-operations-island";
const copy = messages.Product.Company.suppression;
it("waits for actual persisted completion, keeps failed input, and never claims an incomplete stop succeeded", async () => {
  let complete: ((result: SuppressionMutationState) => void) | undefined;
  mocks.action.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  renderWithIntl(
    <CompanyOperationsIsland
      companyId="00000000-0000-4000-8000-000000000101"
      companyName="Synthetic company"
      companySlug="synthetic"
      domains={[]}
      suppressions={[]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: copy.add }));
  fireEvent.change(screen.getByRole("textbox", { name: copy.form.name }), {
    target: { value: "Synthetic candidate" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: copy.form.email }), {
    target: { value: "synthetic@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: copy.dialog.confirm }));
  await waitFor(() => expect(mocks.action).toHaveBeenCalledOnce());
  expect(
    screen.queryByText(
      copy.feedback.added.replace("{name}", "Synthetic candidate"),
    ),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: copy.dialog.saving }),
  ).toBeDisabled();
  await act(async () =>
    complete?.({ status: "error", code: "linkedin-control-incomplete" }),
  );
  expect(
    screen.getByText(copy.errors.linkedinControlIncomplete),
  ).toHaveAttribute("role", "alert");
  expect(screen.getByRole("textbox", { name: copy.form.name })).toHaveValue(
    "Synthetic candidate",
  );
  expect(screen.getByRole("textbox", { name: copy.form.email })).toHaveValue(
    "synthetic@example.test",
  );
  expect(screen.getByRole("dialog")).toBeVisible();
  mocks.action.mockResolvedValue({
    status: "success",
    outcome: "created",
    identifierKinds: ["email"],
    stoppedSequenceMemberCount: 0,
  });
  fireEvent.click(screen.getByRole("button", { name: copy.dialog.confirm }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    screen.getByText(
      copy.feedback.added.replace("{name}", "Synthetic candidate"),
    ),
  ).toBeVisible();
});
