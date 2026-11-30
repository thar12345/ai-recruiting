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

function disconnectedData(
  boundTo: "self" | "other" | null,
): ClientLinkedInSetupData {
  return {
    status: "ready",
    view: {
      outcome: "loaded",
      roleSender:
        boundTo === null
          ? null
          : {
              senderAccountId:
                boundTo === "self"
                  ? "synthetic-disconnected"
                  : "synthetic-current",
              senderTitle: "Head of Engineering",
              lockVersion: 2,
            },
      invitations: [],
      hasMore: false,
      senders: [
        {
          id: "synthetic-disconnected",
          fullName: "Disconnected Sender",
          profileUrl: "https://www.linkedin.com/in/disconnected-sender/",
          status: "disconnected",
          verifiedAt: "2026-11-21T00:00:00Z",
          ownerName: "Synthetic CPL",
        },
        {
          id: "synthetic-current",
          fullName: "Current Sender",
          profileUrl: "https://www.linkedin.com/in/current-sender/",
          status: "connected",
          verifiedAt: "2026-11-22T00:00:00Z",
          ownerName: "Synthetic CPL",
        },
      ],
    },
  };
}

it("reconnects a disconnected sender through the existing invite with its fixed profile", async () => {
  vi.mocked(commandClientLinkedInAction).mockReset();
  vi.mocked(commandClientLinkedInAction).mockResolvedValue({
    status: "success",
    invitationId: "synthetic-invitation",
    lockVersion: 0,
    token: "synthetic-token",
  });
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={disconnectedData("self")}
      reconnectSenderAccountId="synthetic-disconnected"
    />,
  );
  expect(document.getElementById("linkedin-setup")).not.toBeNull();
  const form = document.querySelector<HTMLFormElement>(
    '[data-linkedin-reconnect="synthetic-disconnected"]',
  );
  if (!form) throw new Error("Reconnect form missing");
  expect(form).toHaveAttribute("data-linkedin-reconnect-requested", "true");
  expect(
    document.querySelector('[data-linkedin-reconnect="synthetic-current"]'),
  ).toBeNull();
  const reconnect = within(form);
  expect(reconnect.getByDisplayValue("Head of Engineering")).toBeVisible();
  expect(
    reconnect.queryByText(copy.reconnectSender.otherSenderNotice),
  ).toBeNull();
  const country = reconnect.getByLabelText(copy.country);
  expect(country).toHaveFocus();
  fireEvent.change(country, { target: { value: "CA" } });
  await act(async () => {
    fireEvent.click(
      reconnect.getByRole("button", { name: copy.reconnectSender.submit }),
    );
  });
  await waitFor(() =>
    expect(commandClientLinkedInAction).toHaveBeenCalledOnce(),
  );
  const posted = vi.mocked(commandClientLinkedInAction).mock.calls[0]?.[1];
  expect(Object.fromEntries(posted?.entries() ?? [])).toEqual({
    action: "invite",
    companyId: "synthetic-company",
    roleId: "synthetic-role",
    idempotencyKey: expect.any(String),
    expectedProfileUrl: "https://www.linkedin.com/in/disconnected-sender/",
    senderTitle: "Head of Engineering",
    proxyCountryCode: "CA",
  });
  expect(
    await reconnect.findByText(copy.reconnectSender.created),
  ).toBeVisible();
  expect(
    reconnect.getByRole("link", { name: "/connect/linkedin/synthetic-token" }),
  ).toBeVisible();
});

it("warns that reconnecting another sender leaves the role's current sender in place", () => {
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={disconnectedData("other")}
    />,
  );
  const form = document.querySelector<HTMLFormElement>(
    '[data-linkedin-reconnect="synthetic-disconnected"]',
  );
  if (!form) throw new Error("Reconnect form missing");
  expect(form).not.toHaveAttribute("data-linkedin-reconnect-requested");
  expect(
    within(form).getByText(
      "This role uses Current Sender. Reconnecting Disconnected Sender restores that account but does not change this role’s sender.",
    ),
  ).toBeVisible();
  expect(within(form).getByLabelText(copy.senderTitle)).toHaveValue("");
});

it("disables reconnection while the workspace is unavailable", () => {
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available={false}
      data={disconnectedData(null)}
    />,
  );
  const form = document.querySelector<HTMLFormElement>(
    '[data-linkedin-reconnect="synthetic-disconnected"]',
  );
  if (!form) throw new Error("Reconnect form missing");
  expect(
    within(form).getByRole("button", { name: copy.reconnectSender.submit }),
  ).toBeDisabled();
});

it.each([
  ["unknown", "This account’s connection could not be confirmed recently."],
  [
    "restricted",
    "HeyReach reports this account as restricted. Reconnecting may not lift a LinkedIn restriction.",
  ],
  ["disconnected", "HeyReach reports this account as disconnected."],
] as const)(
  "keeps a %s sender reconnectable and says what its status is",
  (status, notice) => {
    const fixture = disconnectedData("self");
    if (fixture.status !== "ready") throw new Error("Invalid fixture");
    renderWithIntl(
      <ClientLinkedInSetupCard
        companyId="synthetic-company"
        roleId="synthetic-role"
        available
        data={{
          ...fixture,
          view: {
            ...fixture.view,
            senders: fixture.view.senders.map((sender) =>
              sender.id === "synthetic-disconnected"
                ? { ...sender, status }
                : sender,
            ),
          },
        }}
      />,
    );
    const form = document.querySelector<HTMLFormElement>(
      '[data-linkedin-reconnect="synthetic-disconnected"]',
    );
    if (!form) throw new Error("Reconnect form missing");
    expect(within(form).getByText(notice)).toBeVisible();
  },
);

it("keeps the open incident's sender reconnectable even when it reads connected", () => {
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={disconnectedData("other")}
      incidentSenderAccountId="synthetic-current"
    />,
  );
  const form = document.querySelector<HTMLFormElement>(
    '[data-linkedin-reconnect="synthetic-current"]',
  );
  if (!form) throw new Error("Reconnect form missing");
  expect(
    within(form).getByText(
      "This account still has an open disconnection that only a verified reconnection closes.",
    ),
  ).toBeVisible();
});

it("discloses that reconnecting binds the sender when the role has none", () => {
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={disconnectedData(null)}
    />,
  );
  const form = document.querySelector<HTMLFormElement>(
    '[data-linkedin-reconnect="synthetic-disconnected"]',
  );
  if (!form) throw new Error("Reconnect form missing");
  expect(
    within(form).getByText(
      "This role has no LinkedIn sender yet. If the connection succeeds, Disconnected Sender becomes this role’s sender. Nothing is sent until outreach is reviewed and started.",
    ),
  ).toBeVisible();
});

it("does not claim a binding when the role already has a sender", () => {
  renderWithIntl(
    <ClientLinkedInSetupCard
      companyId="synthetic-company"
      roleId="synthetic-role"
      available
      data={disconnectedData("self")}
    />,
  );
  expect(
    document.querySelector("[data-linkedin-reconnect-binds-role]"),
  ).toBeNull();
});

it("explains that a contacted role keeps its sender when a change is refused", async () => {
  const props = {
    companyId: "synthetic-company",
    roleId: "synthetic-role",
    available: true,
  };
  vi.mocked(attachClientLinkedInSenderAction).mockResolvedValueOnce({
    status: "error",
    code: "conflict",
  });
  renderWithIntl(
    <ClientLinkedInSetupCard {...props} data={data("Hiring manager", 0)} />,
  );
  const update = screen.getByRole("button", { name: copy.updateTitle });
  const form = update.closest("form");
  if (!form) throw new Error("Missing title form");
  fireEvent.change(within(form).getByLabelText(copy.senderTitle), {
    target: { value: "Engineering lead" },
  });
  fireEvent.submit(form);
  expect(await within(form).findByRole("alert")).toHaveTextContent(
    copy.senderConflict,
  );
});
