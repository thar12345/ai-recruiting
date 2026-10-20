import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingAnalysisSuggestionActionState } from "@/features/roles/sourcing-action-state";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  analysisSuggestionView,
  analysisView,
} from "@/test/sourcing-analysis-view";

type SuggestionAction = (
  previous: SourcingAnalysisSuggestionActionState,
  formData: FormData,
) => Promise<SourcingAnalysisSuggestionActionState>;

const applySourcingAnalysisSuggestionAction = vi.fn<SuggestionAction>(
  async () => ({ result: "applied", status: "success", versionNumber: 2 }),
);
const setSourcingAnalysisSuggestionStatusAction = vi.fn<SuggestionAction>(
  async (_previous, formData) => ({
    result: formData.get("status") === "dismissed" ? "dismissed" : "restored",
    status: "success",
  }),
);
const pollHold = vi.fn<(pending: boolean) => void>();

vi.mock("@/features/roles/sourcing-actions", () => ({
  applySourcingAnalysisSuggestionAction: (
    previous: SourcingAnalysisSuggestionActionState,
    formData: FormData,
  ) => applySourcingAnalysisSuggestionAction(previous, formData),
  setSourcingAnalysisSuggestionStatusAction: (
    previous: SourcingAnalysisSuggestionActionState,
    formData: FormData,
  ) => setSourcingAnalysisSuggestionStatusAction(previous, formData),
}));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

import { SourcingAnalysisDialog } from "./sourcing-analysis-dialog";

const roleId = "11111111-1111-4111-8111-111111111111";
const threadId = "99999999-9999-4999-8999-999999999999";
const firstId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const secondId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

function renderDialog(
  analysis = analysisView(),
  props: Partial<Parameters<typeof SourcingAnalysisDialog>[0]> = {},
) {
  const onOpenChange = vi.fn();
  const onBusy = vi.fn();
  const analyzeAction = vi.fn();
  const utils = renderWithIntl(
    <SourcingAnalysisDialog
      analysis={analysis}
      analyzeAction={analyzeAction}
      analyzePending={false}
      busyId={null}
      finalFocus={{ current: null }}
      onBusy={onBusy}
      onOpenChange={onOpenChange}
      open
      roleId={roleId}
      roleTitle="Founding Go-To-Market Hire"
      threadId={threadId}
      {...props}
    />,
  );
  return { ...utils, analyzeAction, onBusy, onOpenChange };
}

/** The suggestion cards: the items of the "Suggested changes" list. */
function suggestionCards(): HTMLElement[] {
  return screen
    .getAllByRole("heading", { level: 4 })
    .map((heading) => heading.closest<HTMLElement>("li")!);
}

const twoSuggestions = () => [
  analysisSuggestionView({ id: firstId }),
  analysisSuggestionView({
    changeLines: [
      {
        field: "current_title",
        judged: false,
        label: "exclude",
        mode: "exclude",
        signal: null,
        subject: "pool",
        text: "Growth Marketing, Intern",
      },
    ],
    id: secondId,
    impact: "narrows",
    kind: "change_pool_filter",
    ordinal: 2,
    title: "Exclude growth marketers",
    why: "They do not sell.",
  }),
];

describe("SourcingAnalysisDialog (PRO-467)", () => {
  beforeEach(() => {
    applySourcingAnalysisSuggestionAction.mockClear();
    setSourcingAnalysisSuggestionStatusAction.mockClear();
    pollHold.mockClear();
  });

  it("is a named dialog that says which Role and version it analyzed", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Strategy analysis" });
    expect(dialog).toHaveAccessibleDescription(
      "Founding Go-To-Market Hire · version 1",
    );
    expect(
      screen.getByRole("button", { name: "Close analysis" }),
    ).toBeInTheDocument();
  });

  it("scrolls its body inside a bottom sheet on a phone", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Strategy analysis" });
    expect(dialog).toHaveClass("max-sm:bottom-0", "max-sm:rounded-b-none");
    expect(dialog).toHaveClass("max-h-[calc(100svh-1.5rem)]", "flex-col");
    expect(
      dialog.querySelector(".overflow-y-auto.overscroll-contain"),
    ).not.toBeNull();
  });

  describe("running", () => {
    const running = analysisView({
      progressLabel: "estimating",
      status: "running",
      suggestions: [],
      summary: null,
      verdict: null,
    });

    it("shows three steps with the sampling step in progress, and says it can be closed", () => {
      renderDialog(running);

      expect(screen.getByRole("status")).toHaveTextContent(
        "Analyzing your strategy",
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "in version 1. This usually takes under a minute.",
      );
      const steps = within(
        screen.getByRole("list", { name: "Analysis progress" }),
      ).getAllByRole("listitem");
      expect(steps.map((step) => step.textContent)).toEqual([
        "Read the filters and requirementsdone",
        "Sampling people from the search poolin progress",
        "Writing suggested changeswaiting",
      ]);
      expect(
        screen.getByText(/You can close this window\./u),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    });

    it.each([
      ["queued", "Read the filters and requirements"],
      ["drafting_filters", "Read the filters and requirements"],
      ["looking_up", "Read the filters and requirements"],
      ["estimating", "Sampling people from the search pool"],
      ["previewing_people", "Sampling people from the search pool"],
    ])("puts the %s label on its step", (progressLabel, step) => {
      renderDialog({ ...running, progressLabel });

      const active = within(
        screen.getByRole("list", { name: "Analysis progress" }),
      )
        .getAllByRole("listitem")
        .filter((item) => item.textContent?.endsWith("in progress"));
      expect(active.map((item) => item.textContent)).toEqual([
        `${step}in progress`,
      ]);
    });

    it("drops the version from its sentence when the analyzed version is unknown", () => {
      renderDialog({ ...running, baseVersionNumber: null });

      expect(screen.getByRole("status")).not.toHaveTextContent("in version");
      expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
        "Founding Go-To-Market Hire",
      );
    });
  });

  describe("failed", () => {
    const failed = (errorCode: string | null) =>
      analysisView({
        errorCode,
        status: "failed",
        suggestions: [],
        summary: null,
        verdict: null,
      });

    it.each([
      ["provider_timeout", "The analysis took too long. Try again."],
      [
        "sourcing_chat_base_stale",
        "The strategy changed while it was being analyzed. Analyze again for the current checklist.",
      ],
      [
        "sourcing_chat_output_invalid",
        "The analysis couldn't be read. Try again.",
      ],
      ["something_else", "Something went wrong while analyzing. Try again."],
      [null, "Something went wrong while analyzing. Try again."],
    ])("explains %s and offers Try again", (code, text) => {
      renderDialog(failed(code));

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("The analysis didn't finish");
      expect(alert).toHaveTextContent(text);
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    });

    it("submits the Role and chat to the analyze action", () => {
      const { analyzeAction } = renderDialog(failed("provider_timeout"));

      const form = screen
        .getByRole("button", { name: "Try again" })
        .closest("form");
      expect(form?.querySelector('input[name="roleId"]')).toHaveValue(roleId);
      expect(form?.querySelector('input[name="threadId"]')).toHaveValue(
        threadId,
      );
      expect(analyzeAction).not.toHaveBeenCalled();
    });

    it("disables Try again while another analysis is being requested", () => {
      renderDialog(failed("provider_timeout"), { analyzePending: true });

      expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    });
  });

  describe("results", () => {
    it("shows the verdict, its summary and the code-computed facts", () => {
      renderDialog(
        analysisView({
          facts: {
            droppedSuggestionCount: 0,
            poolSize: 332451,
            quantified: true,
            requirementCount: 0,
            sampleSize: 100,
            samplePassCount: 100,
            totalCountRelation: null,
          },
        }),
      );

      const verdict = screen.getByRole("region", { name: "Verdict" });
      expect(verdict).toHaveTextContent("Verdict: too broad");
      expect(verdict).toHaveTextContent(
        "A title filter alone matches too many people.",
      );
      expect(verdict).toHaveTextContent("About 332,451 in pool");
      expect(verdict).toHaveTextContent("100 of 100 sampled passed");
      expect(verdict).toHaveTextContent("No requirements");
    });

    it("says at least when the pool count is a lower bound, and when it was not measured", () => {
      const facts = analysisView().facts!;
      const { unmount } = renderDialog(
        analysisView({
          facts: { ...facts, poolSize: 10000, totalCountRelation: "gte" },
        }),
      );
      expect(screen.getByRole("region", { name: "Verdict" })).toHaveTextContent(
        "At least 10,000 in pool",
      );
      unmount();

      renderDialog(
        analysisView({
          facts: {
            ...facts,
            poolSize: null,
            sampleSize: null,
            samplePassCount: null,
          },
        }),
      );
      const verdict = screen.getByRole("region", { name: "Verdict" });
      expect(verdict).toHaveTextContent("Pool size not measured");
      expect(verdict).not.toHaveTextContent("sampled passed");
    });

    it.each([
      ["too_niche", "Verdict: too niche"],
      ["about_right", "Verdict: about right"],
    ] as const)("words the %s verdict", (verdict, text) => {
      renderDialog(analysisView({ verdict }));

      expect(screen.getByRole("region", { name: "Verdict" })).toHaveTextContent(
        text,
      );
    });

    it("lists one numbered card per suggestion with its kind, impact, reason and change", () => {
      renderDialog(analysisView({ suggestions: twoSuggestions() }));

      expect(
        screen.getByRole("heading", { name: "Suggested changes" }),
      ).toBeInTheDocument();
      expect(screen.getByText("0 of 2 reviewed · 0 applied")).toBeVisible();
      const cards = suggestionCards();
      expect(cards).toHaveLength(2);
      const first = within(cards[0]!);
      expect(
        first.getByRole("heading", {
          name: "1. Check what people actually do",
        }),
      ).toBeInTheDocument();
      expect(first.getByText("Add requirement")).toBeVisible();
      expect(first.getByText("Narrows the pool")).toBeVisible();
      expect(
        first.getByText("A title filter cannot tell sellers from marketers."),
      ).toBeVisible();
      expect(
        first.getByRole("list", { name: "Proposed change" }),
      ).toHaveTextContent(
        "+ AddRequirement (AI judged): Current work is outbound selling",
      );
      const second = within(cards[1]!);
      expect(
        second.getByRole("list", { name: "Proposed change" }),
      ).toHaveTextContent("− ExcludeCurrent title: Growth Marketing, Intern");
    });

    it("applies each suggestion on its own, and offers no Apply all", () => {
      renderDialog(analysisView({ suggestions: twoSuggestions() }));

      expect(screen.getAllByRole("button", { name: "Apply" })).toHaveLength(2);
      expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(
        2,
      );
      expect(screen.queryByRole("button", { name: /apply all/iu })).toBeNull();
    });

    it("says nothing is suggested when the analysis found nothing to change", () => {
      renderDialog(analysisView({ suggestions: [], verdict: "about_right" }));

      expect(
        screen.getByText(
          "No changes suggested. The strategy reads well as it is.",
        ),
      ).toBeVisible();
      expect(screen.queryByText(/reviewed/u)).toBeNull();
    });

    it("closes from Done and from the close button", () => {
      const { onOpenChange } = renderDialog();

      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      onOpenChange.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Close analysis" }));
      expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
    });

    it("tells the Member that each applied suggestion saves a version", () => {
      renderDialog();

      expect(
        screen.getByText(
          "Each suggestion you apply saves a new checklist version. Approve the checklist when you are happy with it.",
        ),
      ).toBeVisible();
    });
  });

  describe("a suggestion card", () => {
    it("posts the Role, chat and suggestion to Apply, then reports the version it saved", async () => {
      renderDialog(analysisView({ suggestions: twoSuggestions() }));

      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);

      expect(
        await screen.findByText("Applied · saved as version 2"),
      ).toBeVisible();
      const [, formData] = applySourcingAnalysisSuggestionAction.mock.calls[0]!;
      expect([...formData.keys()].sort()).toEqual([
        "roleId",
        "suggestionId",
        "threadId",
      ]);
      expect(formData.get("roleId")).toBe(roleId);
      expect(formData.get("threadId")).toBe(threadId);
      expect(formData.get("suggestionId")).toBe(firstId);
      expect(screen.getAllByRole("button", { name: "Apply" })).toHaveLength(1);
    });

    it("shows an applied suggestion from the page read with its version, and no controls", () => {
      renderDialog(
        analysisView({
          suggestions: [
            analysisSuggestionView({
              appliedVersionNumber: 3,
              id: firstId,
              status: "applied",
            }),
          ],
        }),
      );

      expect(screen.getByText("Applied · saved as version 3")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
      expect(screen.getByText("1 of 1 reviewed · 1 applied")).toBeVisible();
    });

    it("applies two suggestions in a row, each posting its own id", async () => {
      applySourcingAnalysisSuggestionAction
        .mockResolvedValueOnce({
          result: "applied",
          status: "success",
          versionNumber: 2,
        })
        .mockResolvedValueOnce({
          result: "applied",
          status: "success",
          versionNumber: 3,
        });
      renderDialog(analysisView({ suggestions: twoSuggestions() }));

      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await screen.findByText("Applied · saved as version 2");
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await screen.findByText("Applied · saved as version 3");

      expect(
        applySourcingAnalysisSuggestionAction.mock.calls.map(([, formData]) =>
          formData.get("suggestionId"),
        ),
      ).toEqual([firstId, secondId]);
    });

    it("dismisses a suggestion, hides its body, and brings it back with Undo", async () => {
      renderDialog(analysisView({ suggestions: twoSuggestions() }));

      fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0]!);

      expect(await screen.findByText("Dismissed")).toBeVisible();
      expect(
        screen.queryByText(
          "A title filter cannot tell sellers from marketers.",
        ),
      ).toBeNull();
      const [, dismissed] =
        setSourcingAnalysisSuggestionStatusAction.mock.calls[0]!;
      expect(dismissed.get("status")).toBe("dismissed");
      expect(dismissed.get("suggestionId")).toBe(firstId);

      fireEvent.click(screen.getByRole("button", { name: "Undo" }));

      await waitFor(() =>
        expect(screen.queryByText("Dismissed")).not.toBeInTheDocument(),
      );
      expect(
        screen.getByText("A title filter cannot tell sellers from marketers."),
      ).toBeVisible();
      expect(screen.getAllByRole("button", { name: "Apply" })).toHaveLength(2);
      const [, restored] =
        setSourcingAnalysisSuggestionStatusAction.mock.calls[1]!;
      expect(restored.get("status")).toBe("pending");
    });

    it("shows a dismissed suggestion from the page read with Undo", () => {
      renderDialog(
        analysisView({
          suggestions: [
            analysisSuggestionView({ id: firstId, status: "dismissed" }),
          ],
        }),
      );

      expect(screen.getByText("Dismissed")).toBeVisible();
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    });

    it.each([
      [
        "stale",
        "The checklist has changed since this suggestion was made, so it no longer fits. Analyze again.",
      ],
      ["conflict", "The strategy changed at the same time. Try again."],
      [
        "role-locked",
        "This Role is archived, so its strategy cannot be changed.",
      ],
      ["unavailable", "The suggestion could not be applied. Try again."],
    ] as const)(
      "refuses a %s Apply in an alert and leaves the card as it was",
      async (code, text) => {
        applySourcingAnalysisSuggestionAction.mockResolvedValueOnce({
          code,
          status: "error",
        });
        renderDialog(analysisView({ suggestions: twoSuggestions() }));

        fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(text);
        expect(screen.getAllByRole("button", { name: "Apply" })).toHaveLength(
          2,
        );
        expect(screen.queryByText(/Applied · saved/u)).toBeNull();
      },
    );

    it("clears a refused Apply once a Dismiss succeeds, and shows a refused Apply that comes after one", async () => {
      applySourcingAnalysisSuggestionAction.mockResolvedValueOnce({
        code: "stale",
        status: "error",
      });
      renderDialog(analysisView({ suggestions: twoSuggestions() }));
      const card = () => suggestionCards()[0]!;

      fireEvent.click(
        within(card()).getByRole("button", { name: "Apply", exact: true }),
      );
      expect(await within(card()).findByRole("alert")).toHaveTextContent(
        "no longer fits",
      );

      fireEvent.click(within(card()).getByRole("button", { name: "Dismiss" }));
      await within(card()).findByText("Dismissed");
      expect(within(card()).queryByRole("alert")).toBeNull();

      fireEvent.click(within(card()).getByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(
          within(card()).getByRole("button", { name: "Apply" }),
        ).toBeVisible(),
      );
      expect(within(card()).queryByRole("alert")).toBeNull();

      applySourcingAnalysisSuggestionAction.mockResolvedValueOnce({
        code: "conflict",
        status: "error",
      });
      fireEvent.click(
        within(card()).getByRole("button", { name: "Apply", exact: true }),
      );
      expect(await within(card()).findByRole("alert")).toHaveTextContent(
        "changed at the same time",
      );
    });

    it("holds the status poll and reports itself busy while a card's action is pending", async () => {
      let release: (
        state: SourcingAnalysisSuggestionActionState,
      ) => void = () => undefined;
      applySourcingAnalysisSuggestionAction.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const { onBusy } = renderDialog(
        analysisView({ suggestions: twoSuggestions() }),
      );

      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);

      expect(
        await screen.findByRole("button", { name: "Applying…" }),
      ).toBeDisabled();
      expect(pollHold).toHaveBeenLastCalledWith(true);
      expect(onBusy).toHaveBeenLastCalledWith(firstId);

      release({ result: "applied", status: "success", versionNumber: 2 });
      await screen.findByText("Applied · saved as version 2");
      expect(onBusy).toHaveBeenLastCalledWith(null);
    });

    it("disables a card's buttons while another card's action is pending", () => {
      renderDialog(analysisView({ suggestions: twoSuggestions() }), {
        busyId: secondId,
      });

      const cards = suggestionCards();
      expect(
        within(cards[0]!).getByRole("button", { name: "Apply" }),
      ).toBeDisabled();
      expect(
        within(cards[0]!).getByRole("button", { name: "Dismiss" }),
      ).toBeDisabled();
    });
  });

  describe("keyboard and focus", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const analyzeRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button onClick={() => setOpen(true)} ref={analyzeRef} type="button">
            Analyze
          </button>
          <SourcingAnalysisDialog
            analysis={analysisView()}
            analyzeAction={vi.fn()}
            analyzePending={false}
            busyId={null}
            finalFocus={analyzeRef}
            onBusy={vi.fn()}
            onOpenChange={setOpen}
            open={open}
            roleId={roleId}
            roleTitle="Founding Go-To-Market Hire"
            threadId={threadId}
          />
        </>
      );
    }

    it.each([
      [
        "Escape",
        async () =>
          fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
      ],
      [
        "Done",
        async () =>
          fireEvent.click(screen.getByRole("button", { name: "Done" })),
      ],
    ])("closes on %s and returns focus to Analyze", async (_name, close) => {
      renderWithIntl(<Harness />);
      const analyze = screen.getByRole("button", { name: "Analyze" });
      fireEvent.click(analyze);
      expect(
        await screen.findByRole("dialog", { name: "Strategy analysis" }),
      ).toBeVisible();

      await close();

      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      await waitFor(() => expect(analyze).toHaveFocus());
    });
  });
});
