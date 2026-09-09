import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Both modules the sheet posts to are `server-only`. Mocking them keeps this
// file about what a CPL reads and what the sheet sends.
const actions = vi.hoisted(() => ({
  createHeyReachExportAction: vi.fn(),
  loadHeyReachExportPreviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/heyreach-export-actions", () => ({
  createHeyReachExportAction: actions.createHeyReachExportAction,
}));
vi.mock("@/features/outreach/heyreach-export-preview-actions", () => ({
  loadHeyReachExportPreviewAction: actions.loadHeyReachExportPreviewAction,
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type {
  MembersExportView,
  MembersOptionalView,
} from "../members-view-model";
import {
  HeyReachExportSheet,
  type HeyReachExportSheetScope,
} from "./heyreach-export-sheet";

const copy = englishMessages.Product.Outreach.members.export;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = id(1);
const batchId = id(2);
const exportId = id(3);
const trigger = "Export 3 LinkedIn-only candidates to HeyReach";

function candidate(
  n: number,
  fullName: string,
  kind: "exportable" | "no_linkedin_url" = "exportable",
) {
  return { fullName, kind, membershipId: id(n) };
}
const withUrl = candidate(10, "Dana Fischer");
const alsoWithUrl = candidate(11, "Ravi Menon");
const withoutUrl = candidate(12, "Priya Raman", "no_linkedin_url");

function preview(
  candidates: readonly ReturnType<typeof candidate>[],
  overrides: Record<string, unknown> = {},
) {
  return {
    candidates,
    outcome: "loaded",
    roleId,
    scope: { kind: "campaign" },
    ...overrides,
  };
}

const storedExports: readonly MembersExportView[] = [
  {
    createdAt: "2026-09-04T15:00:00.000Z",
    createdByName: "Sam Whitfield",
    id: exportId,
    rowCount: 6,
  },
  {
    createdAt: "2026-08-30T09:30:00.000Z",
    createdByName: null,
    id: id(4),
    rowCount: 1,
  },
];

function render(
  scope: HeyReachExportSheetScope = { kind: "campaign" },
  exports: MembersOptionalView<readonly MembersExportView[]> = {
    status: "available",
    value: storedExports,
  },
) {
  return renderWithIntl(
    <HeyReachExportSheet
      exports={exports}
      roleId={roleId}
      scope={scope}
      triggerLabel={trigger}
    />,
  );
}

async function open(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: trigger }));
  return screen.findByRole("dialog");
}

function submitButton(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

async function exportNow(count = 2): Promise<void> {
  fireEvent.click(submitButton(`Export ${count} to HeyReach`));
  await waitFor(() =>
    expect(actions.createHeyReachExportAction).toHaveBeenCalled(),
  );
}

beforeEach(() => {
  actions.createHeyReachExportAction.mockReset();
  actions.loadHeyReachExportPreviewAction.mockReset();
  actions.loadHeyReachExportPreviewAction.mockResolvedValue(
    preview([withUrl, alsoWithUrl, withoutUrl]),
  );
});

// `screens.md` PS33. The scope is stated, not chosen, and the count on the
// button is the number of rows the file will have.
describe("a new export states its scope", () => {
  it("names everyone in the population and counts only who has a URL", async () => {
    render();
    const sheet = await open();

    expect(
      await within(sheet).findByText(
        "2 LinkedIn-only members not yet exported",
      ),
    ).toBeVisible();
    expect(within(sheet).getByText("Dana Fischer")).toBeVisible();
    expect(within(sheet).getByText("Ravi Menon")).toBeVisible();
    // A member with no URL is still named, so the count is explained rather
    // than silently short.
    expect(
      within(sheet).getByText("Priya Raman — no LinkedIn URL on record"),
    ).toBeVisible();
    expect(submitButton("Export 2 to HeyReach")).toBeEnabled();

    expect(actions.loadHeyReachExportPreviewAction).toHaveBeenCalledWith({
      roleId,
      scope: { kind: "campaign" },
    });
  });

  it("names the batch it is scoped to", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(
      preview([withUrl], { scope: { batchId, kind: "batch" } }),
    );
    render({ batchId, confirmedAt: "2026-09-04T15:00:00.000Z", kind: "batch" });
    const sheet = await open();

    expect(
      await within(sheet).findByText("1 from the batch of Sep 4, 2026"),
    ).toBeVisible();
    expect(actions.loadHeyReachExportPreviewAction).toHaveBeenCalledWith({
      roleId,
      scope: { batchId, kind: "batch" },
    });
  });

  it("disables the action when everyone LinkedIn-only is already exported", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(preview([]));
    render();
    const sheet = await open();

    expect(await within(sheet).findByText(copy.alreadyExported)).toBeVisible();
    expect(submitButton("Export 0 to HeyReach")).toBeDisabled();
  });

  // A population of named skips is not the same as an empty one: nobody has
  // been exported, so the sheet says why rather than claiming they have.
  it("distinguishes a population that is only named skips", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(
      preview([withoutUrl]),
    );
    render();
    const sheet = await open();

    expect(await within(sheet).findByText(copy.noneWithUrl)).toBeVisible();
    expect(within(sheet).queryByText(copy.alreadyExported)).toBeNull();
    expect(submitButton("Export 0 to HeyReach")).toBeDisabled();
  });

  it.each([
    ["a refused read", { outcome: "unavailable" }],
    ["another Role's population", preview([withUrl], { roleId: id(99) })],
    [
      "another scope's population",
      preview([withUrl], { scope: { batchId, kind: "batch" } }),
    ],
    ["a duplicated member", preview([withUrl, withUrl])],
  ])("shows no people for %s", async (_label, result) => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(result);
    render();
    const sheet = await open();

    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      copy.previewUnavailable,
    );
    expect(within(sheet).queryByText("Dana Fischer")).toBeNull();
    expect(submitButton("Export 0 to HeyReach")).toBeDisabled();
  });
});

// PS33a. One member, one decision.
describe("a single-member export", () => {
  const memberScope = {
    bounced: true,
    fullName: "Dana Fischer",
    kind: "member",
    membershipId: id(10),
  } as const;

  it("names the person and says why a bounced member is a decision", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(
      preview([withUrl], { scope: { kind: "member", membershipId: id(10) } }),
    );
    render(memberScope);
    const sheet = await open();

    expect(
      await within(sheet).findByRole("heading", { name: copy.titleMember }),
    ).toBeVisible();
    expect(
      within(sheet).getByText("This export covers Dana Fischer."),
    ).toBeVisible();
    expect(within(sheet).getByText(copy.scope.bouncedNote)).toBeVisible();
    expect(submitButton("Export 1 to HeyReach")).toBeEnabled();
  });

  // A LinkedIn-only member was never reachable by email, so there is no
  // bounce to explain.
  it("explains no bounce for a LinkedIn-only member", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(
      preview([withUrl], { scope: { kind: "member", membershipId: id(10) } }),
    );
    render({ ...memberScope, bounced: false });
    const sheet = await open();

    await within(sheet).findByText("This export covers Dana Fischer.");
    expect(within(sheet).queryByText(copy.scope.bouncedNote)).toBeNull();
  });
});

// PS34/PS35. What the file contains, and what exporting does not do.
describe("what the sheet always says", () => {
  it("gives the column order and states that exporting moves nobody", async () => {
    render();
    const sheet = await open();

    expect(within(sheet).getByText(copy.formatNote)).toBeVisible();
    expect(within(sheet).getByText(copy.movesNobody)).toBeVisible();
  });
});

describe("the request the sheet posts", () => {
  beforeEach(() => {
    actions.createHeyReachExportAction.mockResolvedValue({ status: "idle" });
  });

  it("posts the role, the scope and a key, and nothing else", async () => {
    render();
    await open();
    await within(await screen.findByRole("dialog")).findByText("Dana Fischer");
    await exportNow();

    const posted = actions.createHeyReachExportAction.mock.calls[0]?.[1];
    expect(Array.from(posted?.keys() ?? []).sort()).toEqual([
      "idempotencyKey",
      "roleId",
      "scope",
    ]);
    expect(posted?.get("roleId")).toBe(roleId);
    expect(JSON.parse(String(posted?.get("scope")))).toEqual({
      kind: "campaign",
    });
    expect(posted?.get("idempotencyKey")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
  });

  it("posts the one membership a single-member sheet is about", async () => {
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(
      preview([withUrl], { scope: { kind: "member", membershipId: id(10) } }),
    );
    render({
      bounced: false,
      fullName: "Dana Fischer",
      kind: "member",
      membershipId: id(10),
    });
    await open();
    await screen.findByText("This export covers Dana Fischer.");
    await exportNow(1);

    const posted = actions.createHeyReachExportAction.mock.calls[0]?.[1];
    expect(JSON.parse(String(posted?.get("scope")))).toEqual({
      kind: "member",
      membershipId: id(10),
    });
  });
});

// PS36. What was written, who was left out, and the file itself.
describe("a committed export", () => {
  const exported = {
    exportId,
    request: {
      idempotencyKey: id(7),
      roleId,
      scope: { kind: "campaign" as const },
    },
    rowCount: 2,
    skipped: [
      {
        fullName: "Priya Raman",
        membershipId: id(12),
        reason: "no_linkedin_url",
      },
    ],
    status: "exported" as const,
  };

  it("reports the counts, names the skip and offers the file just written", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(exported);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();

    const result = await screen.findByRole("status");
    expect(within(result).getByText("Exported 2 · Skipped 1")).toBeVisible();
    expect(
      within(result).getByText("Priya Raman — no LinkedIn URL on record"),
    ).toBeVisible();
    // E6. A missing URL is not a failure; that person is still awaiting export.
    expect(within(result).getByText(copy.result.skipsStay)).toBeVisible();
    expect(
      within(result).getByRole("link", { name: copy.result.download }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach/exports/${exportId}`);
  });

  // Reopening is a fresh decision about whoever is still awaiting export, so
  // the result of the attempt that is over does not stand in for it.
  it("clears a settled result when the sheet is reopened", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(exported);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();
    await screen.findByRole("status");

    fireEvent.click(screen.getByRole("button", { name: copy.close }));
    fireEvent.click(screen.getByRole("button", { name: trigger }));
    await screen.findByText("Dana Fischer");

    expect(screen.queryByText("Exported 2 · Skipped 1")).toBeNull();
    expect(submitButton("Export 2 to HeyReach")).toBeEnabled();
  });

  // Exporting again is a fresh decision taken from a reopened sheet, not a
  // second press of the button that already wrote a file.
  it("will not press the same button twice", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(exported);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();

    await screen.findByRole("status");
    expect(submitButton("Export 2 to HeyReach")).toBeDisabled();
  });
});

// PS38. Only when no export transaction committed.
describe("a definite failure", () => {
  const failure = (
    code: string,
    skipped: readonly Record<string, string>[] = [],
  ) => ({ code, request: null, skipped, status: "error" as const });

  it.each([
    ["invalid_request", copy.failure.invalidRequest],
    ["idempotency_conflict", copy.failure.idempotencyConflict],
    ["role_not_found", copy.failure.roleNotFound],
    ["actor_forbidden", copy.failure.actorForbidden],
    ["stale_selection", copy.failure.staleSelection],
    ["export_too_large", copy.failure.tooLarge],
    ["precommit_unavailable", copy.failure.precommitUnavailable],
    ["upload_unavailable", copy.failure.uploadUnavailable],
  ])("says nothing was exported and names %s", async (code, cause) => {
    actions.createHeyReachExportAction.mockResolvedValue(failure(code));
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(copy.failure.title)).toBeVisible();
    expect(within(alert).getByText(cause)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: copy.result.download }),
    ).toBeNull();
  });

  it("names who had no URL when there was nothing to export", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(
      failure("nothing_to_export", [
        { fullName: "Priya Raman", membershipId: id(12) },
      ]),
    );
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(copy.failure.nothingToExport)).toBeVisible();
    expect(
      within(alert).getByText("Priya Raman — no LinkedIn URL on record"),
    ).toBeVisible();
  });

  // The attempt is known not to have committed, so a retry is a fresh request
  // rather than a replay of one that might already exist.
  it("retries a definite failure under a fresh key", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(
      failure("upload_unavailable"),
    );
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();
    await screen.findByRole("alert");
    await exportNow();

    const [first, second] = actions.createHeyReachExportAction.mock.calls;
    expect(second?.[1].get("idempotencyKey")).not.toBe(
      first?.[1].get("idempotencyKey"),
    );
  });
});

// PS38a. A commit may have landed, so the sheet neither claims a failure nor
// offers a key that would write a second export.
describe("an outcome that could not be confirmed", () => {
  const unknown = {
    code: "export_outcome_unknown" as const,
    request: {
      idempotencyKey: id(7),
      roleId,
      scope: { kind: "campaign" as const },
    },
    skipped: [],
    status: "error" as const,
  };

  it("never says nothing was exported, and offers a check", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(unknown);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(copy.unconfirmed.title)).toBeVisible();
    expect(within(alert).getByText(copy.unconfirmed.description)).toBeVisible();
    expect(screen.queryByText(copy.failure.title)).toBeNull();
    expect(submitButton(copy.retryUnconfirmed)).toBeEnabled();
  });

  it("retries under the original key so a committed export replays", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(unknown);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();
    await screen.findByRole("alert");

    fireEvent.click(submitButton(copy.retryUnconfirmed));
    await waitFor(() =>
      expect(actions.createHeyReachExportAction).toHaveBeenCalledTimes(2),
    );
    const [first, second] = actions.createHeyReachExportAction.mock.calls;
    expect(second?.[1].get("idempotencyKey")).toBe(
      first?.[1].get("idempotencyKey"),
    );
    expect(JSON.parse(String(second?.[1].get("scope")))).toEqual({
      kind: "campaign",
    });
  });

  // The population read after an unconfirmed attempt may legitimately be empty
  // -- the export it cannot confirm may be the reason -- so the check stays
  // available rather than being disabled into a dead end.
  it("keeps the check available when the population reads as empty", async () => {
    actions.createHeyReachExportAction.mockResolvedValue(unknown);
    render();
    await open();
    await screen.findByText("Dana Fischer");
    await exportNow();
    await screen.findByRole("alert");

    // Reopening re-reads, and the export this attempt could not confirm may be
    // the reason nobody is left. The check must survive that.
    actions.loadHeyReachExportPreviewAction.mockResolvedValue(preview([]));
    fireEvent.click(screen.getByRole("button", { name: copy.close }));
    fireEvent.click(screen.getByRole("button", { name: trigger }));
    await screen.findByText(copy.alreadyExported);

    expect(submitButton(copy.retryUnconfirmed)).toBeEnabled();
  });
});

// PS37. Downloads are served from the stored artifact; re-downloading creates
// nothing.
describe("past exports", () => {
  it("lists every stored export with its own download", async () => {
    render();
    const sheet = await open();

    expect(
      within(sheet).getByRole("heading", { name: copy.past.title }),
    ).toBeVisible();
    expect(
      within(sheet).getByText(
        "Sep 4, 2026, 3:00 PM UTC · Sam Whitfield · 6 rows",
      ),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("link", {
        name: "Download the export of Sep 4, 2026, 3:00 PM",
      }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach/exports/${exportId}`);
    // `app.members.display_name` is nullable, so an export whose author cannot
    // be named still says when it was written and stays downloadable.
    expect(
      within(sheet).getByText(
        "Aug 30, 2026, 9:30 AM UTC · Member name unavailable · 1 row",
      ),
    ).toBeVisible();
  });

  it.each([
    ["none yet", { status: "available", value: [] } as const, copy.past.empty],
    [
      "a refused read",
      { status: "unavailable" } as const,
      copy.past.unavailable,
    ],
  ])("says when there are %s", async (_label, exports, message) => {
    render({ kind: "campaign" }, exports);
    const sheet = await open();

    expect(within(sheet).getByText(message)).toBeVisible();
    expect(
      within(sheet).queryByRole("link", { name: /^Download the export/u }),
    ).toBeNull();
  });
});
