import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClientsScreen } from "@/features/v2/clients/components/clients-screen";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";
import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";

vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));
vi.mock("next/link", () => import("@/test/next-link-stub"));
// The real helper waits 600 ms on a wall-clock timer, which made these tests
// race their timeouts on a loaded machine. The mock settles at once and keeps
// the same resolve-or-reject contract.
vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn(
    (result: unknown, options: { fail?: boolean } = {}) =>
      options.fail === true
        ? Promise.reject(new Error("Simulated sample request failure"))
        : Promise.resolve(result),
  ),
}));

const create = englishMessages.Product.Companies.create;
const created = englishMessages.V2.Clients.toast.companyCreated;

let stopFollowing: () => void;

beforeEach(() => {
  stopFollowing = followHistory();
});

afterEach(() => {
  vi.clearAllMocks();
  stopFollowing();
});

/** Holds the next simulated request open until the returned function is called. */
function holdNextRequest(): () => void {
  let release = (): void => undefined;
  vi.mocked(simulateSampleRequest).mockImplementationOnce(
    <T,>(result: T) =>
      new Promise<T>((resolve) => {
        release = () => resolve(result);
      }),
  );

  return () => release();
}

function renderScreen(state: "default" | "empty" = "default") {
  history.replaceState(
    null,
    "",
    state === "default" ? "/v2/clients" : `/v2/clients?state=${state}`,
  );

  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <ClientsScreen />
    </V2ShellProvider>,
  );
}

function trigger() {
  return screen.getByRole("button", { name: create.trigger });
}

function openModal() {
  trigger().focus();
  fireEvent.click(trigger());

  return screen.getByRole("dialog", { name: create.title });
}

function fill(name: string, domain: string) {
  fireEvent.change(screen.getByRole("textbox", { name: create.name }), {
    target: { value: name },
  });
  fireEvent.change(screen.getByRole("textbox", { name: create.domain }), {
    target: { value: domain },
  });
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: create.submit }));
}

describe("NewCompanyModal", () => {
  it("opens as a named dialog with both fields, the domain help and no error", () => {
    renderScreen();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger()).toHaveAttribute("aria-haspopup", "dialog");

    const dialog = openModal();

    expect(dialog).toHaveAccessibleDescription(create.description);
    expect(
      screen.getByRole("textbox", { name: create.name }),
    ).not.toHaveAttribute("aria-invalid");
    expect(
      screen.getByRole("textbox", { name: create.domain }),
    ).toHaveAccessibleDescription(create.domainHelp);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the invalid message and puts focus on the blank name", () => {
    renderScreen();
    openModal();

    submit();

    const name = screen.getByRole("textbox", { name: create.name });
    expect(screen.getByRole("alert")).toHaveTextContent(create.errors.invalid);
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription(create.errors.invalid);
    expect(name).toHaveFocus();
    expect(
      screen.getByRole("textbox", { name: create.domain }),
    ).not.toBeInvalid();
  });

  it("marks only the domain invalid for a URL and focuses it", () => {
    renderScreen();
    openModal();

    fill("Ridgeway", "https://x");
    submit();

    const domain = screen.getByRole("textbox", { name: create.domain });
    expect(domain).toBeInvalid();
    expect(domain).toHaveFocus();
    expect(domain).toHaveAccessibleDescription(
      `${create.domainHelp} ${create.errors.invalid}`,
    );
    expect(
      screen.getByRole("textbox", { name: create.name }),
    ).not.toBeInvalid();
  });

  it("clears the error on the next edit", () => {
    renderScreen();
    openModal();
    submit();
    expect(screen.getByRole("alert")).toBeVisible();

    fill("Ridgeway", "");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the pending label and holds the form while it creates", async () => {
    const release = holdNextRequest();
    renderScreen();
    openModal();
    fill("Ridgeway", "ridgeway.example");

    submit();

    const pending = await screen.findByRole("button", { name: create.pending });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("textbox", { name: create.name })).toHaveAttribute(
      "readonly",
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await act(async () => {
      release();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("ignores Escape and Close while it is creating", async () => {
    const release = holdNextRequest();
    renderScreen();
    const dialog = openModal();
    fill("Ridgeway", "ridgeway.example");
    submit();
    await screen.findByRole("button", { name: create.pending });

    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getByRole("dialog")).toBeVisible();
    await act(async () => {
      release();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes, announces the company and puts its card first, then returns focus", async () => {
    renderScreen();
    openModal();
    fill("Ridgeway", "Ridgeway.Example");

    submit();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent(
      created.replace("{name}", "Ridgeway"),
    );
    const articles = screen.getAllByRole("article");
    expect(articles).toHaveLength(5);
    const first = within(articles[0] as HTMLElement);
    expect(
      first.getByRole("heading", { level: 2, name: "Ridgeway" }),
    ).toBeVisible();
    expect(first.queryByRole("link")).toBeNull();
    expect(first.getByText("ridgeway.example")).toBeVisible();
    expect(first.getByText("Setting up")).toBeVisible();
    expect(first.getByText("Not connected")).toBeVisible();
    expect(articles[0]).not.toHaveTextContent("invite sent");
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("shows the empty-state card as the first company in the empty preview", async () => {
    renderScreen("empty");
    openModal();
    fill("Ridgeway", "");

    submit();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(
      screen.getByText(englishMessages.Product.Companies.table.noDomain),
    ).toBeVisible();
    expect(
      screen.queryByText(englishMessages.Product.Companies.empty.title),
    ).toBeNull();
  });

  it.each([
    ["String", "", "duplicate"],
    ["Ridgeway", "lumen.example", "duplicate"],
    ["Ridgeway", "forbidden.example", "forbidden"],
    ["Ridgeway", "inactive.example", "inactive"],
    ["Ridgeway", "conflict.example", "conflict"],
    ["Ridgeway", "unavailable.example", "unavailable"],
  ] as const)(
    "keeps the form open and shows the %s / %s failure as %s",
    async (name, domain, code) => {
      renderScreen();
      openModal();
      fill(name, domain);

      submit();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        create.errors[code],
      );
      expect(screen.getByRole("dialog")).toBeVisible();
      expect(
        screen.getByRole("button", { name: create.submit }),
      ).not.toHaveAttribute("aria-disabled", "true");
      expect(screen.getAllByRole("article", { hidden: true })).toHaveLength(4);
      expect(
        screen.getByRole("status", { hidden: true }),
      ).toBeEmptyDOMElement();
    },
  );

  it("closes on Escape and returns focus to the trigger", async () => {
    renderScreen();
    const dialog = openModal();

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
  });

  it("closes from Cancel, forgets what was typed and returns focus", async () => {
    renderScreen();
    openModal();
    fill("Ridgeway", "ridgeway.example");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
    openModal();
    expect(screen.getByRole("textbox", { name: create.name })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: create.domain })).toHaveValue(
      "",
    );
  });

  it("closes from the close button", async () => {
    renderScreen();
    openModal();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
