import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mcpSyncPromptText } from "@provena/contracts";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { PublicClientConnectData } from "../client-connect-view";
import { PublicClientConnect } from "./public-client-connect";

const copy = englishMessages.Product.ClientConnect;
const ready: PublicClientConnectData = {
  status: "ready",
  view: {
    invitedByName: "Ivy Inviter",
    companyName: "Acme Client",
    contactName: "Cam Client",
    expiresAt: "2026-12-06T00:00:00Z",
    connectorUrl: "https://mcp.example.test/mcp",
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The status line of the connector address section, never the sync prompt's. */
function addressStatus() {
  return within(
    screen.getByRole("region", { name: copy.connectorTitle }),
  ).getByRole("status");
}
function syncSection() {
  return screen.getByRole("region", { name: copy.syncTitle });
}

describe("public client connect page", () => {
  it("shows who invited the client, for which company, and what Provena asks for", () => {
    renderWithIntl(<PublicClientConnect data={ready} />);
    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    expect(screen.getByText("Hello Cam Client,")).toBeVisible();
    expect(
      screen.getByText(
        "Ivy Inviter at Provena invited you to connect Provena to Claude for Acme Client.",
      ),
    ).toBeVisible();
    for (const text of Object.values(copy.asks))
      expect(screen.getByText(text)).toBeVisible();
  });

  it("omits the greeting when the contact has no name", () => {
    renderWithIntl(
      <PublicClientConnect
        data={{
          status: "ready",
          view: { ...ready.view, contactName: null },
        }}
      />,
    );
    expect(screen.queryByText(/^Hello /u)).toBeNull();
  });

  it("shows the connector address in a labelled read-only field", () => {
    renderWithIntl(<PublicClientConnect data={ready} />);
    const field = screen.getByLabelText(copy.connectorLabel);
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveValue("https://mcp.example.test/mcp");
  });

  it("states that Provena sends no email, names the member, and needs no account", () => {
    renderWithIntl(<PublicClientConnect data={ready} />);
    expect(
      screen.getByText(
        "Provena never emails you. This link came from Ivy Inviter.",
      ),
    ).toBeVisible();
    expect(screen.getByText(copy.noLogin)).toBeVisible();
    expect(screen.getByText(copy.nothingConnects)).toBeVisible();
    expect(screen.getByText("This link expires Dec 6, 2026.")).toBeVisible();
  });

  it("shows the manual steps in order", () => {
    renderWithIntl(<PublicClientConnect data={ready} />);
    const stepTexts: readonly string[] = Object.values(copy.steps);
    const steps = screen
      .getAllByRole("listitem")
      .filter((item) => stepTexts.includes(item.textContent ?? ""));
    expect(steps.map((item) => item.textContent)).toEqual([
      copy.steps.open,
      copy.steps.add,
      copy.steps.paste,
      copy.steps.signIn,
      copy.steps.finish,
    ]);
    expect(screen.getByText(copy.teamNote)).toBeVisible();
  });

  it("copies the connector address from the Add to Claude button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderWithIntl(<PublicClientConnect data={ready} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: copy.addToClaude }));
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      "https://mcp.example.test/mcp",
    );
    expect(addressStatus()).toHaveTextContent(copy.copied);
  });

  it("selects the address and explains how to copy when the browser blocks copying", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    renderWithIntl(<PublicClientConnect data={ready} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: copy.addToClaude }));
    });
    expect(addressStatus()).toHaveTextContent(copy.copyManual);
    const field = screen.getByLabelText<HTMLInputElement>(copy.connectorLabel);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it("falls back to manual copying when the clipboard is missing", async () => {
    vi.stubGlobal("navigator", {});
    renderWithIntl(<PublicClientConnect data={ready} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: copy.addToClaude }));
    });
    expect(addressStatus()).toHaveTextContent(copy.copyManual);
  });

  it("shows the sync prompt after the steps, in a labelled read-only field with a copy button", () => {
    renderWithIntl(<PublicClientConnect data={ready} />);
    const section = syncSection();
    expect(
      within(section).getByRole("heading", { level: 2, name: copy.syncTitle }),
    ).toBeVisible();
    expect(within(section).getByText(copy.syncDescription)).toBeVisible();
    const field = within(section).getByLabelText(copy.syncPromptLabel);
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveValue(mcpSyncPromptText);
    expect(
      within(section).getByRole("button", { name: copy.copySyncPrompt }),
    ).toBeVisible();
    const regions = screen
      .getAllByRole("region")
      .map((region) => region.textContent);
    expect(
      regions.findIndex((text) => text?.includes(copy.steps.open)),
    ).toBeLessThan(
      regions.findIndex((text) => text?.includes(copy.syncDescription)),
    );
  });

  it("offers exactly the words the connector's server prompt carries", () => {
    expect(copy.syncPrompt).toBe(mcpSyncPromptText);
  });

  it("copies the sync prompt exactly and says so in its own status line", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderWithIntl(<PublicClientConnect data={ready} />);
    await act(async () => {
      fireEvent.click(
        within(syncSection()).getByRole("button", {
          name: copy.copySyncPrompt,
        }),
      );
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(mcpSyncPromptText);
    expect(within(syncSection()).getByRole("status")).toHaveTextContent(
      copy.syncPromptCopied,
    );
    expect(addressStatus()).toBeEmptyDOMElement();
  });

  it("selects the sync prompt and explains how to copy it when the browser blocks copying", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    renderWithIntl(<PublicClientConnect data={ready} />);
    await act(async () => {
      fireEvent.click(
        within(syncSection()).getByRole("button", {
          name: copy.copySyncPrompt,
        }),
      );
    });
    expect(within(syncSection()).getByRole("status")).toHaveTextContent(
      copy.syncPromptCopyManual,
    );
    const field = within(syncSection()).getByLabelText<HTMLTextAreaElement>(
      copy.syncPromptLabel,
    );
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it("leaves the sync prompt out of the unavailable state", () => {
    renderWithIntl(<PublicClientConnect data={{ status: "unavailable" }} />);
    expect(screen.queryByLabelText(copy.syncPromptLabel)).toBeNull();
  });

  it("draws the unavailable state with no company or member and no connector", () => {
    const { container } = renderWithIntl(
      <PublicClientConnect data={{ status: "unavailable" }} />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: copy.unavailableTitle }),
    ).toBeVisible();
    const alert = container.querySelector("[data-client-connect]");
    expect(alert).not.toBeNull();
    expect(
      within(alert as HTMLElement).getByText(copy.unavailableDescription),
    ).toBeVisible();
    expect(screen.queryByLabelText(copy.connectorLabel)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toContain("Acme");
    expect(container.textContent).not.toContain("Ivy");
  });
});
