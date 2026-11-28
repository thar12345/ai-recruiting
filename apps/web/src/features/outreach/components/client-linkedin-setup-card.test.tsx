import {
  screen,
  fireEvent,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type {
  ClientLinkedInSetupData,
  ClientLinkedInMutationState,
} from "../client-linkedin-view";

vi.mock("../client-linkedin-actions", () => ({
  commandClientLinkedInAction: vi.fn(),
  attachClientLinkedInSenderAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import {
  attachClientLinkedInSenderAction,
  commandClientLinkedInAction,
} from "../client-linkedin-actions";
import { ClientLinkedInSetupCard } from "./client-linkedin-setup-card";
const copy = englishMessages.Product.Outreach.linkedinConnection;
function data(title: string, lockVersion: number): ClientLinkedInSetupData {
  return {
    status: "ready",
    view: {
      outcome: "loaded",
      roleSender: {
        senderAccountId: "synthetic-account",
        senderTitle: title,
        lockVersion,
      },
      invitations: [],
      hasMore: false,
      senders: [
        {
          id: "synthetic-account",
          fullName: "Synthetic Sender",
          profileUrl: "https://www.linkedin.com/in/synthetic-sender/",
          status: "connected",
          verifiedAt: "2026-11-22T00:00:00Z",
          ownerName: "Synthetic CPL",
        },
      ],
    },
  };
}
it("preserves the selected account title and reloads it with a newer revision", async () => {
  const props = {
    companyId: "synthetic-company",
    roleId: "synthetic-role",
    available: true,
  };
  const view = renderWithIntl(
    <ClientLinkedInSetupCard {...props} data={data("Engineering lead", 0)} />,
  );
  expect(screen.getByText(copy.assignedToRole)).toBeVisible();
  expect(screen.getByRole("button", { name: copy.updateTitle })).toBeVisible();
  const title = screen.getByDisplayValue("Engineering lead");
  fireEvent.change(title, { target: { value: "Unsaved title" } });
  view.rerender(
    <ClientLinkedInSetupCard {...props} data={data("Director", 1)} />,
  );
  expect(screen.getByDisplayValue("Director")).toBeVisible();
  expect(screen.queryByDisplayValue("Unsaved title")).not.toBeInTheDocument();
});

it("resets successful first attachment when an unbound role becomes bound at revision zero", async () => {
  const props = {
    companyId: "synthetic-company",
    roleId: "synthetic-role",
    available: true,
  };
  const initial = data("Hiring manager", 0);
  if (initial.status !== "ready") throw new Error("Invalid fixture");
  vi.mocked(attachClientLinkedInSenderAction).mockResolvedValue({
    status: "success",
    invitationId: "synthetic-account",
    lockVersion: 0,
  });
  const rendered = renderWithIntl(
    <ClientLinkedInSetupCard
      {...props}
      data={{ ...initial, view: { ...initial.view, roleSender: null } }}
    />,
  );
  const attach = screen.getByRole("button", { name: copy.attach });
  const form = attach.closest("form");
  if (!form) throw new Error("Missing attachment form");
  fireEvent.change(within(form).getByLabelText(copy.senderTitle), {
    target: { value: "Hiring manager" },
  });
  fireEvent.submit(form);
  await waitFor(() => expect(attach).toBeDisabled());
  rendered.rerender(
    <ClientLinkedInSetupCard {...props} data={data("Hiring manager", 0)} />,
  );
  const update = screen.getByRole("button", { name: copy.updateTitle });
  expect(update).toBeEnabled();
  const updateForm = update.closest("form");
  if (!updateForm) throw new Error("Missing title form");
  fireEvent.change(within(updateForm).getByLabelText(copy.senderTitle), {
    target: { value: "Engineering lead" },
  });
  expect(update).toBeEnabled();
  fireEvent.submit(updateForm);
  await waitFor(() =>
    expect(attachClientLinkedInSenderAction).toHaveBeenCalledTimes(2),
  );
  const posted = vi.mocked(attachClientLinkedInSenderAction).mock.calls[1]?.[1];
  expect(posted?.get("senderTitle")).toBe("Engineering lead");
  expect(posted?.get("lockVersion")).toBe("0");
});

it("marks client-link creation busy for the shared refresh guard", async () => {
  let finish: (() => void) | undefined;
  vi.mocked(commandClientLinkedInAction).mockImplementationOnce(
    async () =>
      new Promise<ClientLinkedInMutationState>((resolve) => {
        finish = () => resolve({ status: "error", code: "unavailable" });
      }),
  );
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={data("Hiring manager", 0)}
    />,
  );
  const form = screen
    .getByRole("button", { name: copy.createLink })
    .closest("form");
  if (!form) throw new Error("Missing invitation form");
  fireEvent.change(within(form).getByLabelText(copy.expectedProfile), {
    target: { value: "https://www.linkedin.com/in/synthetic-sender/" },
  });
  fireEvent.change(within(form).getByLabelText(copy.country), {
    target: { value: "CA" },
  });
  fireEvent.submit(form);
  await waitFor(() => expect(form).toHaveAttribute("aria-busy", "true"));
  expect(form).toHaveAttribute("data-outreach-mutation");
  if (!finish) throw new Error("Missing action completion");
  const complete = finish;
  await act(async () => complete());
  await waitFor(() => expect(form).toHaveAttribute("aria-busy", "false"));
});
