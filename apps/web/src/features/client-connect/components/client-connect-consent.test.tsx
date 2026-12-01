import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ accept: vi.fn(), decline: vi.fn() }));
vi.mock("../client-connect-consent-actions", () => ({
  acceptClientConnectConsentAction: mocks.accept,
  declineClientConnectConsentAction: mocks.decline,
}));

import type {
  ClientConnectConsentData,
  ClientConnectConsentView,
} from "../client-connect-consent-view";
import { ClientConnectConsent } from "./client-connect-consent";

const copy = englishMessages.Product.ClientConnect.consent;
const handle = "h".repeat(43);
const view: ClientConnectConsentView = {
  handle,
  requester: {
    identifiedByHost: null,
    returnsTo: { kind: "host", host: "claude.ai" },
  },
  contactEmail: "pat@nova.example",
  contactName: "Pat Contact",
  companyMode: "new",
  companyName: "Nova Labs",
  suggestedDomain: "nova.example",
  inviterName: "Ivy Inviter",
};
const ready = (override: Partial<ClientConnectConsentView> = {}) =>
  ({
    status: "ready",
    view: { ...view, ...override },
  }) satisfies ClientConnectConsentData;

function render(data: ClientConnectConsentData) {
  return renderWithIntl(<ClientConnectConsent data={data} />);
}

/** The job title is required, so the browser itself holds back an empty one. */
function fillTitle(value = "Head of People") {
  fireEvent.change(screen.getByLabelText(copy.titleLabel), {
    target: { value },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.accept.mockResolvedValue({ status: "idle" });
  mocks.decline.mockResolvedValue({ status: "idle" });
});

describe("client connect consent page", () => {
  it("names who is asking by the host the browser goes back to", () => {
    render(ready());
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "claude.ai is asking to connect to Provena",
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "After you choose, your browser goes back to claude.ai.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Ivy Inviter at Provena invited you to connect for Nova Labs.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Identified by/u)).toBeNull();
  });

  it("adds the host that identifies a metadata document client", () => {
    render(
      ready({
        requester: {
          identifiedByHost: "assistant.example",
          returnsTo: { kind: "host", host: "claude.ai" },
        },
      }),
    );
    expect(screen.getByText("Identified by assistant.example")).toBeVisible();
  });

  it("calls a loopback redirect an app on this device", () => {
    render(
      ready({
        requester: {
          identifiedByHost: null,
          returnsTo: { kind: "this_device" },
        },
      }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: copy.titleDevice }),
    ).toBeVisible();
    expect(screen.getByText(copy.returnsToDevice)).toBeVisible();
  });

  it("says what Provena receives, what it does with it and how to disconnect", () => {
    render(ready());
    expect(
      screen.getByRole("heading", { name: copy.receiveTitle }),
    ).toBeVisible();
    expect(screen.getByText(copy.receive)).toBeVisible();
    const uses = screen.getByRole("list", { name: copy.useTitle });
    for (const text of Object.values(copy.use))
      expect(within(uses).getByText(text)).toBeVisible();
    expect(
      screen.getByRole("heading", { name: copy.disconnectTitle }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Remove Provena from your assistant's connectors at any time, or ask Ivy Inviter at Provena. Disconnecting stops new requests but keeps what your assistant already sent until it is redacted; ask Ivy Inviter to delete it sooner.",
      ),
    ).toBeVisible();
    expect(screen.getByText(copy.phishingWarning)).toBeVisible();
  });

  it("shows the email read-only and prefills the name, company and domain of a new company", () => {
    render(ready());
    const email = screen.getByLabelText(copy.emailLabel);
    expect(email).toHaveValue("pat@nova.example");
    expect(email).toHaveAttribute("readonly");
    expect(email).not.toHaveAttribute("name");
    expect(email).toHaveAccessibleDescription(copy.emailHelp);
    expect(screen.getByLabelText(copy.nameLabel)).toHaveValue("Pat Contact");
    expect(screen.getByLabelText(copy.titleLabel)).toHaveValue("");
    expect(screen.getByLabelText(copy.companyNameLabel)).toHaveValue(
      "Nova Labs",
    );
    expect(screen.getByLabelText(copy.companyDomainLabel)).toHaveValue(
      "nova.example",
    );
  });

  it("shows an existing Company's name as text with nothing to submit", () => {
    render(ready({ companyMode: "existing", companyName: "Acme Client" }));
    const company = screen.getByLabelText(copy.companyExistingLabel);
    expect(company).toHaveValue("Acme Client");
    expect(company).toHaveAttribute("readonly");
    expect(company).not.toHaveAttribute("name");
    expect(screen.queryByLabelText(copy.companyNameLabel)).toBeNull();
    expect(screen.queryByLabelText(copy.companyDomainLabel)).toBeNull();
  });

  it("offers six unchecked sources in a labelled group, each with its note", () => {
    render(ready());
    const group = screen.getByRole("group", { name: copy.sourcesLegend });
    expect(group).toHaveAccessibleDescription(copy.sourcesHelp);
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes).toHaveLength(6);
    for (const source of Object.values(copy.sources)) {
      const box = within(group).getByRole("checkbox", { name: source.label });
      expect(box).not.toBeChecked();
      expect(box).toHaveAccessibleDescription(source.note);
    }
  });

  it("asks for a source and does not submit when none is chosen", () => {
    render(ready());
    fillTitle();
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    expect(mocks.accept).not.toHaveBeenCalled();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(copy.errors.no_source);
    expect(
      screen.getByRole("group", { name: copy.sourcesLegend }),
    ).toHaveAccessibleDescription(
      `${copy.sourcesHelp} ${copy.errors.no_source}`,
    );
  });

  it("clears the source error once one is chosen", () => {
    render(ready());
    fillTitle();
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("submits the identity, the company and one source value per ticked group", async () => {
    render(ready());
    fireEvent.change(screen.getByLabelText(copy.titleLabel), {
      target: { value: "Head of People" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Gmail" }));
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    await waitFor(() => expect(mocks.accept).toHaveBeenCalledOnce());
    const posted: FormData = mocks.accept.mock.calls[0]?.[1];
    expect(posted.get("handle")).toBe(handle);
    expect(posted.get("contactName")).toBe("Pat Contact");
    expect(posted.get("contactTitle")).toBe("Head of People");
    expect(posted.get("companyName")).toBe("Nova Labs");
    expect(posted.get("companyDomain")).toBe("nova.example");
    expect(posted.getAll("source").sort()).toEqual(["gmail", "slack"]);
    expect(posted.get("contactEmail")).toBeNull();
    expect(mocks.decline).not.toHaveBeenCalled();
  });

  it("posts no company fields for an existing Company", async () => {
    render(ready({ companyMode: "existing", companyName: "Acme Client" }));
    fireEvent.change(screen.getByLabelText(copy.titleLabel), {
      target: { value: "CEO" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Notion" }));
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    await waitFor(() => expect(mocks.accept).toHaveBeenCalledOnce());
    const posted: FormData = mocks.accept.mock.calls[0]?.[1];
    expect(posted.has("companyName")).toBe(false);
    expect(posted.has("companyDomain")).toBe(false);
    expect(posted.getAll("source")).toEqual(["notion"]);
  });

  it("denies in a separate form that posts only the handle", async () => {
    render(ready());
    const allow = screen.getByRole("button", { name: copy.allow });
    const denyButton = screen.getByRole("button", { name: copy.deny });
    if (!(denyButton instanceof HTMLButtonElement))
      throw new Error("Deny is not a button");
    expect(denyButton.form).not.toBeNull();
    expect(allow.closest("form")).not.toBe(denyButton.form);
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    fireEvent.click(denyButton);
    await waitFor(() => expect(mocks.decline).toHaveBeenCalledOnce());
    const posted: FormData = mocks.decline.mock.calls[0]?.[1];
    expect(Array.from(posted.keys())).toEqual(["handle"]);
    expect(posted.get("handle")).toBe(handle);
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it("shows the review message in place of the form when the connection stops for review", async () => {
    mocks.accept.mockResolvedValue({ status: "needs_review" });
    render(ready());
    fillTitle();
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    expect(await screen.findByText(copy.needsReviewDescription)).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 1, name: copy.needsReviewTitle }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: copy.allow })).toBeNull();
    expect(screen.queryByRole("button", { name: copy.deny })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it.each(["invalid", "unavailable", "invite_required"] as const)(
    "shows the %s refusal from the action and keeps what was typed",
    async (code) => {
      mocks.accept.mockResolvedValue({ status: "error", code });
      render(ready());
      fireEvent.change(screen.getByLabelText(copy.titleLabel), {
        target: { value: "Head of People" },
      });
      fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
      fireEvent.click(screen.getByRole("button", { name: copy.allow }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        copy.errors[code],
      );
      expect(screen.getByLabelText(copy.titleLabel)).toHaveValue(
        "Head of People",
      );
      expect(screen.getByRole("checkbox", { name: "Slack" })).toBeChecked();
    },
  );

  it("shows the error of the action pressed last, not an older one", async () => {
    mocks.accept.mockResolvedValue({ status: "error", code: "invalid" });
    mocks.decline.mockResolvedValue({ status: "error", code: "unavailable" });
    render(ready());
    fillTitle();
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      copy.errors.invalid,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.deny }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        copy.errors.unavailable,
      ),
    );
    expect(screen.queryByText(copy.errors.invalid)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(copy.errors.invalid),
    );
    expect(screen.queryByText(copy.errors.unavailable)).toBeNull();
  });

  it("shows the no-source refusal from the action beside the sources", async () => {
    mocks.accept.mockResolvedValue({ status: "error", code: "no_source" });
    render(ready());
    fillTitle();
    fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
    fireEvent.click(screen.getByRole("button", { name: copy.allow }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      copy.errors.no_source,
    );
    expect(
      screen.getByRole("group", { name: copy.sourcesLegend }),
    ).toHaveAccessibleDescription(
      `${copy.sourcesHelp} ${copy.errors.no_source}`,
    );
  });

  it("shows only the open-the-invite message, with no form, when the browser has no invite", () => {
    render({ status: "invite_required" });
    expect(
      screen.getByRole("heading", { level: 1, name: copy.inviteRequiredTitle }),
    ).toBeVisible();
    expect(screen.getByText(copy.inviteRequiredDescription)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows an unavailable message, with no form, for a handle that is gone", () => {
    render({ status: "unavailable" });
    expect(
      screen.getByRole("heading", { level: 1, name: copy.unavailableTitle }),
    ).toBeVisible();
    expect(screen.getByText(copy.unavailableDescription)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("holds no redirect URI, state or client name in the markup", () => {
    const { container } = render(ready());
    expect(container.innerHTML).not.toContain("auth_callback");
    expect(container.innerHTML).not.toContain("state");
  });
});
