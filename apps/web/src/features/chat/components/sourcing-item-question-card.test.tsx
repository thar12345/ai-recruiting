import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/features/chat/sourcing-brief-actions", () => ({
  saveSourcingBriefAnswerAction: mocks.save,
}));

import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  type SourcingBrief,
} from "@provena/contracts";

import {
  chatFixtureIds as ids,
  okCall,
  sourcingQuestionCompaniesFixture,
  sourcingQuestionLocationFixture,
  sourcingQuestionOptionalFixture,
  sourcingQuestionToolCallId,
} from "@/features/chat/chat-fixtures";
import {
  SourcingBriefPreviewProvider,
  SourcingBriefProvider,
  type SourcingBriefContextValue,
} from "@/features/chat/sourcing-brief-context";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingItemQuestionCard } from "./sourcing-item-question-card";

function modelOf(data: Parameters<typeof okCall<"sourcing_question">>[1]) {
  const { view } = toToolCallView(okCall("sourcing_question", data));
  if (
    view.state !== "ready" ||
    !("form" in view.model) ||
    view.model.form !== "item"
  ) {
    throw new Error("expected a ready question");
  }
  return view.model;
}

function briefWith(
  items: Partial<SourcingBrief["items"]>,
  pendingItem: "compensation" | "location" | "target_companies" | null,
): SourcingBrief {
  const empty = emptySourcingBrief(null);
  return {
    ...empty,
    items: { ...empty.items, ...items },
    pendingQuestion:
      pendingItem === null
        ? null
        : {
            itemKey: pendingItem,
            kind: "item" as const,
            toolCallId: sourcingQuestionToolCallId,
            turnId: "00000000-0000-4000-8000-000000000e92",
          },
  };
}

function context(
  brief: SourcingBrief,
  overrides: Partial<SourcingBriefContextValue> = {},
): SourcingBriefContextValue {
  return {
    brief,
    canAnswer: true,
    conversationId: "00000000-0000-4000-8000-000000000e93",
    roleId: ids.roleA1,
    versionNumber: 2,
    ...overrides,
  };
}

function renderCard(
  data: Parameters<typeof okCall<"sourcing_question">>[1],
  value: SourcingBriefContextValue | null,
  props: Readonly<{
    onSend?: (message: string) => void;
    sendDisabled?: boolean;
  }> = {},
) {
  const wrap = (children: ReactNode) => (
    <SourcingBriefProvider value={value}>{children}</SourcingBriefProvider>
  );
  return renderWithIntl(
    wrap(
      <SourcingItemQuestionCard
        model={modelOf(data)}
        onSend={props.onSend ?? vi.fn()}
        sendDisabled={props.sendDisabled ?? false}
      />,
    ),
  );
}

beforeEach(() => {
  mocks.save.mockReset();
  mocks.save.mockResolvedValue({ status: "saved", versionNumber: 3 });
});

describe("SourcingItemQuestionCard while the brief waits on it", () => {
  const waiting = (item: "compensation" | "location" | "target_companies") =>
    context(briefWith({}, item));

  it("shows the item's title, the progress, why it is asked and the suggestions", () => {
    renderCard(sourcingQuestionLocationFixture, waiting("location"));

    expect(screen.getByText("Location")).toBeVisible();
    expect(screen.getByText("Required")).toBeVisible();
    expect(screen.getByText("Question 3 of about 6")).toBeVisible();
    expect(
      screen.getByText("Where the person lives decides who can be found."),
    ).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Suggestions for Location" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "United States" })).toBeVisible();
    expect(screen.getByLabelText("Or answer in your own words")).toBeVisible();
  });

  it("does not wait on a card, even one that carries the same call", () => {
    const card = sourcingBriefPendingQuestionSchema.parse({
      kind: "card",
      questions: [
        {
          itemKey: "location",
          kind: "choice",
          options: [
            {
              answer: {
                any: true,
                countryCodes: [],
                places: [],
                relocationOk: null,
                workMode: "any",
              },
              label: "Any",
              recommended: true,
            },
          ],
          recommendedFrom: { source: "agent" },
          text: "Where should they live?",
        },
      ],
      toolCallId: sourcingQuestionToolCallId,
      turnId: "00000000-0000-4000-8000-000000000e92",
    });
    renderCard(
      sourcingQuestionLocationFixture,
      context({ ...briefWith({}, null), pendingQuestion: card }),
    );
    expect(screen.getByText("Not answered in this chat")).toBeVisible();
    expect(screen.queryByLabelText("Or answer in your own words")).toBeNull();
  });

  it("offers Any on a required item and Skip only on an optional one", () => {
    const required = renderCard(
      sourcingQuestionLocationFixture,
      waiting("location"),
    );
    expect(screen.getByRole("button", { name: "Any" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    required.unmount();

    renderCard(sourcingQuestionOptionalFixture, waiting("compensation"));
    expect(screen.getByRole("button", { name: "Skip" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Any" })).toBeNull();
  });

  it("sends the picked suggestions and typed words to the agent, and saves nothing itself", async () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionLocationFixture, waiting("location"), {
      onSend,
    });

    expect(screen.getByRole("button", { name: "Send answer" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "United States" }));
    fireEvent.change(screen.getByLabelText("Or answer in your own words"), {
      target: { value: "Austin or Denver" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));

    expect(onSend).toHaveBeenCalledWith(
      "Location: United States; Austin or Denver",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    expect(
      screen.getByText("Sent: United States; Austin or Denver"),
    ).toBeVisible();
  });

  it("sends with Ctrl+Enter in the text", () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionLocationFixture, waiting("location"), {
      onSend,
    });

    const field = screen.getByLabelText("Or answer in your own words");
    fireEvent.change(field, { target: { value: "Anywhere in Texas" } });
    fireEvent.keyDown(field, { ctrlKey: true, key: "Enter" });

    expect(onSend).toHaveBeenCalledWith("Location: Anywhere in Texas");
  });

  it("saves Any as the Member's answer, then tells the agent", async () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionLocationFixture, waiting("location"), {
      onSend,
    });

    fireEvent.click(screen.getByRole("button", { name: "Any" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("Location: any is fine."),
    );
    const form = mocks.save.mock.calls[0]?.[0] as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({
      companyIds: "[]",
      conversationId: "00000000-0000-4000-8000-000000000e93",
      expectedVersion: "2",
      itemKey: "location",
      mode: "any",
      quantifier: "any",
      roleId: ids.roleA1,
    });
  });

  it("saves a skip of an optional item", async () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionOptionalFixture, waiting("compensation"), {
      onSend,
    });

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("Skip Compensation."),
    );
    expect((mocks.save.mock.calls[0]?.[0] as FormData).get("mode")).toBe(
      "skip",
    );
  });

  it("saves picked companies by id with the chosen meaning, then names them to the agent", async () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionCompaniesFixture, waiting("target_companies"), {
      onSend,
    });

    fireEvent.click(screen.getByRole("button", { name: "Ramp" }));
    fireEvent.click(screen.getByRole("button", { name: "Brex" }));
    fireEvent.click(screen.getByRole("radio", { name: "They work there now" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("Target companies: Ramp, Brex"),
    );
    const form = mocks.save.mock.calls[0]?.[0] as FormData;
    expect(form.get("mode")).toBe("companies");
    expect(form.get("companyIds")).toBe(
      JSON.stringify(["ramp-com", "brex-com"]),
    );
    expect(form.get("quantifier")).toBe("current");
  });

  it("sends companies and words together to the agent instead of saving", () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionCompaniesFixture, waiting("target_companies"), {
      onSend,
    });

    fireEvent.click(screen.getByRole("button", { name: "Ramp" }));
    fireEvent.change(screen.getByLabelText("Or answer in your own words"), {
      target: { value: "and similar fintechs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));

    expect(onSend).toHaveBeenCalledWith(
      "Target companies: Ramp; and similar fintechs",
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([
    [
      "conflict",
      "The brief changed while this question was open. Reload the chat and answer again.",
    ],
    ["turn_running", "A reply is still running. Answer when it has finished."],
    [
      "invalid",
      "That answer could not be saved. Try again, or answer in your own words.",
    ],
    ["not_found", "This brief is no longer available to answer here."],
    [
      "role_brain_not_ready",
      "Approve the Role's current Role Brain on its Overview before answering.",
    ],
    [
      "unavailable",
      "That answer could not be saved right now. Try again in a moment.",
    ],
  ] as const)(
    "says why a %s save failed, keeps the card open and sends nothing",
    async (code, copy) => {
      mocks.save.mockResolvedValue({ code, status: "error" });
      const onSend = vi.fn();
      renderCard(sourcingQuestionLocationFixture, waiting("location"), {
        onSend,
      });

      fireEvent.click(screen.getByRole("button", { name: "Any" }));

      expect((await screen.findByRole("alert")).textContent).toBe(copy);
      expect(onSend).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Any" })).toBeEnabled(),
      );
    },
  );

  it("disables every control while a reply is running and says to wait", () => {
    renderCard(sourcingQuestionLocationFixture, waiting("location"), {
      sendDisabled: true,
    });

    for (const name of ["Send answer", "Any", "United States"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(screen.getByLabelText("Or answer in your own words")).toBeDisabled();
    expect(
      screen.getByText("Wait for the reply to finish before answering."),
    ).toBeVisible();
  });

  it("moves focus to the sent line after answering", async () => {
    renderCard(sourcingQuestionLocationFixture, waiting("location"));
    fireEvent.click(screen.getByRole("button", { name: "Any" }));

    const sent = await screen.findByText("Sent: Any");
    await waitFor(() => expect(sent).toHaveFocus());
  });
});

describe("SourcingItemQuestionCard once the item is settled", () => {
  const answeredLocation = context(
    briefWith(
      {
        location: {
          answer: {
            any: false,
            countryCodes: ["US"],
            places: [],
            relocationOk: null,
            workMode: "remote",
          },
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      },
      null,
    ),
  );

  it("collapses to the item, its status and a one-line summary", () => {
    renderCard(sourcingQuestionLocationFixture, answeredLocation);

    expect(screen.getByText("Location")).toBeVisible();
    expect(screen.getByText("Answered")).toBeVisible();
    expect(screen.getByText("In United States; Remote")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
  });

  it("reopens as a form on Edit, sends an edit message and cancels with Escape", () => {
    const onSend = vi.fn();
    renderCard(sourcingQuestionLocationFixture, answeredLocation, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit Location" }));
    expect(screen.getByRole("button", { name: "Send answer" })).toBeVisible();
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), {
      key: "Escape",
    });
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit Location" }));
    fireEvent.change(screen.getByLabelText("Or answer in your own words"), {
      target: { value: "Germany" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onSend).toHaveBeenCalledWith("Change Location to: Germany");
  });

  it("shows a skipped item as skipped", () => {
    renderCard(
      sourcingQuestionOptionalFixture,
      context(
        briefWith(
          {
            compensation: {
              answer: null,
              citations: [],
              skipReason: "no_preference",
              source: "member",
              status: "skipped",
            },
          },
          null,
        ),
      ),
    );

    expect(screen.getByText("Skipped")).toBeVisible();
  });

  it("says a question the brief no longer waits on was not answered here, and offers no form", () => {
    renderCard(sourcingQuestionLocationFixture, context(briefWith({}, null)));

    expect(screen.getByText("Not answered in this chat")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
  });

  it("is read only for a Member who does not own the chat", () => {
    renderCard(
      sourcingQuestionLocationFixture,
      context(briefWith({}, "location"), { canAnswer: false }),
    );

    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/u })).toBeNull();
  });
});

describe("SourcingItemQuestionCard in the design-system preview", () => {
  it("is a live form that sends every answer to the agent as a message", async () => {
    const onSend = vi.fn();
    renderWithIntl(
      <SourcingBriefPreviewProvider>
        <SourcingItemQuestionCard
          model={modelOf(sourcingQuestionLocationFixture)}
          onSend={onSend}
          sendDisabled={false}
        />
      </SourcingBriefPreviewProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Any" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("Location: any is fine."),
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("SourcingItemQuestionCard on a chat page with no brief to answer into", () => {
  it.each([
    ["no provider at all", "none"],
    ["a provider holding no brief", "null"],
  ] as const)("offers no way to answer with %s", (_name, how) => {
    const onSend = vi.fn();
    const card = (
      <SourcingItemQuestionCard
        model={modelOf(sourcingQuestionLocationFixture)}
        onSend={onSend}
        sendDisabled={false}
      />
    );
    renderWithIntl(
      how === "none" ? (
        card
      ) : (
        <SourcingBriefProvider value={null}>{card}</SourcingBriefProvider>
      ),
    );

    expect(screen.getByText("Location")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText("Or answer in your own words")).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("offers no way to answer for a Role other than the one the brief is for", () => {
    renderCard(
      sourcingQuestionLocationFixture,
      context(briefWith({}, "location"), {
        roleId: "00000000-0000-4000-8000-000000000f99",
      }),
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
