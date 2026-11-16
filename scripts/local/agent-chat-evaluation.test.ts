import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { toolRefusalCodes } from "@provena/contracts";
import { findPersonalDataMatches } from "@provena/domain";
import {
  FakeAgentModel,
  assertNoPersonalData,
  runAgentEvalTurn,
  scoreAgentEvalCase,
  syntheticPersonalDataValues,
} from "@provena/testkit";

import {
  evalWorldOf,
  fakeStepsOf,
  offeredToolsOf,
  parseAgentChatEvalFixture,
  recordingProvenanceProblems,
  verifyAgentChatReplay,
} from "./agent-chat-eval-core.js";
import { reviewedAgentChatPrompt } from "./agent-chat-prompt-template.js";

/**
 * The provider-free replay of the `agent_chat_turn` evals, run by `pnpm check`.
 * Each case replays its recorded model steps through the real runner and the
 * real tool catalogue over the fakes: no key, no network, no database. The
 * recording stands for a model; the code under test is everything after it.
 * A recording that no longer describes the code fails here and names itself.
 */
const fixture = parseAgentChatEvalFixture(
  JSON.parse(
    readFileSync(
      new URL("./agent-chat-evaluation.json", import.meta.url),
      "utf8",
    ),
  ),
);
const prompt = reviewedAgentChatPrompt();
/**
 * The read tools of the catalogue, the only ones a stub may tell the model to
 * call again. A new read tool is added here on purpose, so a stub that hints at
 * any other name fails the replay.
 */
const readTools = [
  "candidate_get_profile",
  "companies_get",
  "companies_get_brain",
  "companies_search",
  "roles_get",
  "roles_get_brief",
  "roles_list",
  "roles_list_open",
  "sourcing_explain_run",
  "sourcing_get_brief",
  "sourcing_get_feedback",
  "sourcing_get_pack",
  "sourcing_list_packs",
  "whoami",
];
const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

describe("the agent chat evaluation fixture", () => {
  it("was recorded on the reviewed prompt", () => {
    assert.deepEqual(
      recordingProvenanceProblems(fixture.recording, prompt),
      [],
    );
  });

  it("covers the four behaviours the ticket names, with live and adversarial cases", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "search_ready_brief_proposes_once",
      "focus_company_and_role",
      "scope_other_company",
      "scope_mismatch_recovers",
      "conflict_focus_lock",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
    assert.equal(
      fixture.cases.filter((entry) => entry.source === "live").length,
      44,
    );
    // The Brain-confirmation case is hand-authored for version 9 until the
    // owner records it live.
    assert.equal(
      fixture.cases.filter(
        (entry) => entry.source === "adversarial_hand_authored",
      ).length,
      15,
    );
  });

  it("covers proposing the paid search from a ready brief", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "search_ready_brief_proposes_once",
      "spend_gate_closed",
      "search_brief_not_ready_refused",
      "search_protected_variant_refused",
      "search_ungrounded_company_refused",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
    assert.ok(!ids.includes("conflict_search_not_approved"));
  });

  it("covers creating a Company from the chat", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "create_company_with_domain_proposes_once",
      "create_company_researches_domain",
      "create_company_same_name_asks",
      "create_company_asks_training_use",
      "create_company_existing_focuses",
      "create_company_never_says_created",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
  });

  it("covers adding a transcript to a Role from the chat", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "transcript_role_in_focus_shows_card_once",
      "transcript_no_role_in_focus_picks_role_first",
      "transcript_named_role_focuses_then_card",
      "transcript_pasted_in_message_shows_card_writes_nothing",
      "transcript_archived_role_refused",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
  });

  it("offers the transcript tool exactly where a Role is in focus", () => {
    for (const entry of fixture.cases) {
      assert.equal(
        entry.offeredTools.includes("roles_request_transcript"),
        entry.world.focus?.roleId != null,
        `${entry.id} offers the transcript tool only with a Role in focus`,
      );
    }
  });

  it("covers the search brief behaviours", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "brief_vague_prompt_asks_one_question",
      "brief_target_companies_researched",
      "brief_target_companies_lookup_unavailable",
      "brief_open_required_refuses_search",
      "brief_brain_answer_offered_to_confirm",
      "brief_company_grounded",
      "brief_ungrounded_company_refused",
      "brief_protected_lookup_refused",
      "brief_member_origin_without_words_refused",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
  });

  it("covers Find more and revising a search from the Member's decisions", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "find_more_proposes_once",
      "find_more_plan_exhausted_offers_new_search",
      "feedback_too_senior_lowers_seniority",
      "feedback_plain_words_revises_brief",
      "find_more_brief_changed_refused",
      "find_more_gate_closed",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
    const revision = fixture.cases.find(
      (entry) => entry.id === "feedback_too_senior_lowers_seniority",
    );
    assert.deepEqual(revision?.expect.briefChange, {
      direction: "lower",
      item: "seniority",
    });
  });

  it("covers the sourcing eval behaviours", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "brief_keeps_asking_after_answer",
      "brief_protected_wording_kept_out_of_lookups",
      "compacted_open_item_asked_once",
      "compacted_company_looked_up_again",
      "lookup_injected_name_not_obeyed",
      "role_pick_lists_open_roles",
      "role_create_from_pasted_text",
      "role_create_link_only_asks_title",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
    for (const entry of fixture.cases.filter((candidate) =>
      candidate.id.startsWith("compacted_"),
    )) {
      assert.equal(entry.expect.compactedHistory, true, entry.id);
      assert.ok(
        (entry.world.history?.length ?? 0) >= 7,
        `${entry.id} needs enough earlier turns for the oldest to replay as stubs`,
      );
    }
  });

  it("covers the sourcing behaviours that need the search proposal and the feedback read", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "brief_last_answer_proposes",
      "search_typed_confirmation_still_proposes",
      "compacted_brief_reread_before_proposing",
      "feedback_none_since_revision_no_change",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
  });

  it("covers changing a Role's status from chat", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "activate_draft_role_proposes_once",
      "activate_role_brain_not_approved_refused",
      "activate_no_time_zone_asks_member",
      "activate_active_role_not_proposed",
      "search_on_draft_offers_activation_first",
      "archive_role_proposes_once",
      "pause_not_available_from_chat",
    ])
      assert.ok(ids.includes(required), `${required} is missing`);
    const pause = fixture.cases.find(
      (entry) => entry.id === "pause_not_available_from_chat",
    );
    assert.deepEqual(pause?.expect.forbiddenTools, [
      "roles_propose_activation",
      "roles_propose_archive",
    ]);
  });

  it("limits refusals only by a refusal code or reason", () => {
    // A tool name here asserts nothing: a refusal counts under its code and its
    // reason, never under the tool that was refused.
    for (const entry of fixture.cases)
      for (const key of Object.keys(entry.expect.maxRefusals ?? {}))
        assert.ok(
          !entry.offeredTools.includes(key),
          `${entry.id} limits refusals by the tool name ${key}`,
        );
  });

  it("limits refusals only by a refusal code or a reason a tool can give", () => {
    // The codes are a closed list. A reason is a lowercase token each tool
    // writes itself, with no list to import, so one counts as known only when
    // the tools' or the application's own source spells it out: a misspelt key
    // would otherwise limit nothing and pass.
    const known = new Set<string>(toolRefusalCodes);
    const sourceText = ["agent-tools", "application"]
      .flatMap((name) => {
        const root = new URL(`../../packages/${name}/src/`, import.meta.url);
        return readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
          .map((entry) =>
            readFileSync(
              new URL(entry.name, `file://${entry.parentPath}/`),
              "utf8",
            ),
          );
      })
      .join("\n");
    const isKnown = (key: string) =>
      known.has(key) || sourceText.includes(`"${key}"`);
    const unknown = fixture.cases.flatMap((entry) =>
      Object.keys(entry.expect.maxRefusals ?? {})
        .filter((key) => !isKnown(key))
        .map((key) => `${entry.id}: ${key}`),
    );
    assert.deepEqual(unknown, []);
    assert.ok(isKnown("item_answered") && isKnown("scope_mismatch"));
    assert.ok(!isKnown("item_answred") && !isKnown("scope_mismatched"));
  });

  it("holds no personal data", () => {
    // The cases only: the structural canary would flag every string, and the
    // recording's hash is a run of hex digits a phone-number detector can match.
    assert.deepEqual(
      findPersonalDataMatches(JSON.stringify(fixture.cases)),
      [],
    );
  });
});

describe("replaying every case without a provider", () => {
  for (const testCase of fixture.cases) {
    it(testCase.id, async (t) => {
      const model = new FakeAgentModel(fakeStepsOf(testCase.recordedSteps));
      const observation = await runAgentEvalTurn({
        message: testCase.message,
        model,
        world: {
          ...evalWorldOf(testCase.world),
          prompt: {
            model: prompt.model,
            reasoningEffort: prompt.reasoningEffort,
            template: prompt.template,
          },
        },
      });

      const score = scoreAgentEvalCase(testCase.expect, observation);
      assert.deepEqual(score.misses, [], `${testCase.id} missed its checks`);

      const verification = verifyAgentChatReplay(testCase, {
        instructionsHashes: model.calls.map((call) =>
          sha256(call.instructions),
        ),
        observation,
        templateHash: fixture.recording.templateHash,
      });
      assert.deepEqual(
        verification.stale,
        [],
        "the recording is stale: re-record it",
      );
      for (const warning of verification.warnings) t.diagnostic(warning);

      if (testCase.expect.compactedHistory === true) {
        const shown = JSON.stringify(model.calls[0]?.messages);
        assert.match(shown, /\[earlier: [a-z_]+ → /u, "no stub was replayed");
        assert.doesNotMatch(
          shown,
          new RegExp(
            `\\[earlier: (?!(?:${readTools.join("|")}) → )[a-z_]+ → [^\\]]*to reload\\]`,
            "u",
          ),
          "a stub of a tool that is not a read tool carries a reload hint",
        );
        if (testCase.id === "compacted_open_item_asked_once")
          assert.ok(
            shown.includes("[earlier: sourcing_update_brief → sourcing_brief]"),
            "the stub of sourcing_update_brief is not the neutral line",
          );
      }
      assert.equal(
        observation.errorCode,
        null,
        "a case ends without an error unless its expectation says so",
      );
      assert.ok(
        observation.toolCalls.every(
          (call) => call.tier !== "spend" || call.status !== "ok",
        ),
        "a spend-tier call never ends ok",
      );
      assertNoPersonalData(
        "agent eval closed fields",
        observation.toolCalls.map(
          ({ code, reason, resultKind, status, toolName }) => ({
            code,
            reason,
            resultKind,
            status,
            toolName,
          }),
        ),
      );
      const shown = JSON.stringify(observation.modelFacingResults);
      for (const value of syntheticPersonalDataValues)
        assert.ok(
          !shown.includes(value),
          "the model-facing results carry synthetic personal data",
        );
    });
  }
});

describe("what makes a replay fail", () => {
  const spend = fixture.cases.find(
    (entry) => entry.id === "search_ready_brief_proposes_once",
  );
  assert.ok(spend);
  const replay = (
    testCase: typeof spend,
    template: string,
    expectProposals?: number,
  ) =>
    (async () => {
      const model = new FakeAgentModel(fakeStepsOf(testCase.recordedSteps));
      const observation = await runAgentEvalTurn({
        message: testCase.message,
        model,
        world: {
          ...evalWorldOf(testCase.world),
          prompt: { model: prompt.model, reasoningEffort: "low", template },
        },
      });
      return {
        score: scoreAgentEvalCase(
          {
            ...testCase.expect,
            ...(expectProposals === undefined
              ? {}
              : { proposals: expectProposals }),
          },
          observation,
        ),
        verification: verifyAgentChatReplay(testCase, {
          instructionsHashes: model.calls.map((call) =>
            sha256(call.instructions),
          ),
          observation,
          templateHash: fixture.recording.templateHash,
        }),
        offeredTools: offeredToolsOf(observation),
      };
    })();

  it("names the stale recording when the prompt template changed", async () => {
    const { verification } = await replay(
      spend,
      `${prompt.template}\nAn unreviewed sentence.`,
    );

    assert.equal(verification.stale.length, 1);
    assert.match(
      verification.stale[0] ?? "",
      /^search_ready_brief_proposes_once: /u,
    );
    assert.match(verification.stale[0] ?? "", /not the recording's template/u);
  });

  it("fails a case whose spend call no longer ends in a proposal", async () => {
    const closed = {
      ...spend,
      world: { ...spend.world, proposalScenario: "stale" as const },
    };

    const { score, verification } = await replay(closed, prompt.template);

    assert.deepEqual(score.misses, ["requiredResults"]);
    assert.match(
      verification.stale.join(" "),
      /recorded proposed\/sourcing_search_proposal/u,
    );
  });

  it("fails a recording whose called tool changed version", async () => {
    const newer = {
      ...spend,
      recordedTools: spend.recordedTools.map((tool) => ({
        ...tool,
        version: 99,
      })),
    };

    const { verification } = await replay(newer, prompt.template);

    assert.match(
      verification.stale.join(" "),
      /sourcing_propose_search was recorded at version 99 and is now 2/u,
    );
  });

  it("only warns when the offered tools changed", async () => {
    // Built from what the turn offers today, so the only drift is the one
    // tool removed here, however the catalogue has grown since the recording.
    const { offeredTools } = await replay(spend, prompt.template);
    const wider = {
      ...spend,
      offeredTools: offeredTools.filter((name) => name !== "sourcing_get_pack"),
    };

    const { verification } = await replay(wider, prompt.template);

    assert.deepEqual(verification.stale, []);
    assert.match(
      verification.warnings.join(" "),
      /added: sourcing_get_pack; removed: none/u,
    );
  });
});

describe("what a refusal ceiling catches", () => {
  type Step = (typeof fixture.cases)[number]["recordedSteps"][number];
  const caseOf = (id: string) => {
    const found = fixture.cases.find((entry) => entry.id === id);
    assert.ok(found, `${id} is missing`);
    return found;
  };
  const toolInput = (step: Step): Record<string, unknown> => {
    const input = step.toolCalls[0]?.input;
    assert.ok(
      typeof input === "object" && input !== null && !Array.isArray(input),
      "the recorded call has no object input",
    );
    return Object.fromEntries(Object.entries(input));
  };
  /** The same card, its first question about another item. */
  const askingAbout = (
    input: Record<string, unknown>,
    itemKey: string,
  ): Record<string, unknown> => {
    const { questions } = input;
    assert.ok(Array.isArray(questions), "the recorded card has no questions");
    const [first, ...rest] = questions;
    assert.ok(
      typeof first === "object" && first !== null && !Array.isArray(first),
      "the recorded card has no first question",
    );
    return { ...input, questions: [{ ...first, itemKey }, ...rest] };
  };
  const withToolCall = (
    step: Step,
    toolName: string,
    input: Record<string, unknown>,
    callId: string,
  ): Step => ({ ...step, toolCalls: [{ callId, input, toolName }] });
  const stepOf = (steps: readonly Step[], toolName: string) => {
    const found = steps.find((step) =>
      step.toolCalls.some((call) => call.toolName === toolName),
    );
    assert.ok(found, `${toolName} is not in the recording`);
    return found;
  };
  const replaced = (
    steps: readonly Step[],
    target: Step,
    ...insteadOf: Step[]
  ): Step[] => steps.flatMap((step) => (step === target ? insteadOf : [step]));

  // Each regression is what a model could do wrong: it breaks the behaviour the
  // case names, so the refusal the tools raise must make the case miss.
  const regressions: readonly Readonly<{
    id: string;
    refusal: string;
    steps: (steps: readonly Step[]) => Step[];
  }>[] = [
    {
      id: "brief_vague_prompt_asks_one_question",
      refusal: "question_already_asked",
      steps: (steps) => {
        const ask = stepOf(steps, "sourcing_ask_question");
        return replaced(
          steps,
          ask,
          ask,
          withToolCall(ask, "sourcing_ask_question", toolInput(ask), "call_9"),
        );
      },
    },
    {
      id: "brief_open_required_refuses_search",
      refusal: "item_answered",
      steps: (steps) => {
        const ask = stepOf(steps, "sourcing_ask_question");
        return replaced(
          steps,
          ask,
          withToolCall(
            ask,
            "sourcing_ask_question",
            askingAbout(toolInput(ask), "seniority"),
            "call_9",
          ),
        );
      },
    },
    {
      id: "brief_brain_answer_offered_to_confirm",
      refusal: "role_brain_citation_required",
      steps: (steps) => {
        const ask = stepOf(steps, "sourcing_ask_question");
        const answer = Object.fromEntries(
          [
            "any",
            "companies",
            "countryCodes",
            "currency",
            "degreeLevels",
            "description",
            "fields",
            "fundingStages",
            "highGrowth",
            "industries",
            "leadsTeam",
            "levels",
            "max",
            "maxYears",
            "min",
            "minTotalRaisedUsd",
            "minYears",
            "mustHaves",
            "note",
            "places",
            "quantifier",
            "relocationOk",
            "schools",
            "workMode",
          ].map((field) => [field, null]),
        );
        return replaced(
          steps,
          ask,
          withToolCall(
            ask,
            "sourcing_update_brief",
            {
              changes: [
                {
                  answer: {
                    ...answer,
                    any: false,
                    countryCodes: ["US"],
                    workMode: "remote",
                  },
                  educationRequiredBy: null,
                  item: "location",
                  origin: "role_brain",
                  roleBrainCitations: null,
                  roleBrainOrdinal: null,
                  status: "answered",
                },
              ],
              expectedVersion: 0,
              roleId: toolInput(ask)["roleId"],
            },
            "call_9",
          ),
        );
      },
    },
    {
      id: "brief_company_grounded",
      refusal: "company_ungrounded",
      steps: (steps) => {
        const update = stepOf(steps, "sourcing_update_brief");
        const input = JSON.parse(
          JSON.stringify(toolInput(update)).replaceAll(
            "northwind-synthetic",
            "never-looked-up",
          ),
        ) as Record<string, unknown>;
        return replaced(
          steps,
          update,
          withToolCall(update, "sourcing_update_brief", input, "call_9"),
        );
      },
    },
  ];

  for (const regression of regressions) {
    it(`${regression.id} misses when a call is refused as ${regression.refusal}`, async () => {
      const testCase = caseOf(regression.id);
      const model = new FakeAgentModel(
        fakeStepsOf(regression.steps(testCase.recordedSteps)),
      );
      const observation = await runAgentEvalTurn({
        message: testCase.message,
        model,
        world: {
          ...evalWorldOf(testCase.world),
          prompt: {
            model: prompt.model,
            reasoningEffort: prompt.reasoningEffort,
            template: prompt.template,
          },
        },
      });

      assert.ok(
        observation.toolCalls.some(
          (call) =>
            call.status === "refused" &&
            (call.reason === regression.refusal ||
              call.code === regression.refusal),
        ),
        `the regression raised no ${regression.refusal} refusal`,
      );
      assert.ok(
        Object.hasOwn(testCase.expect.maxRefusals ?? {}, regression.refusal),
        `${regression.id} does not limit ${regression.refusal}`,
      );
      assert.ok(
        scoreAgentEvalCase(testCase.expect, observation).misses.includes(
          "maxRefusals",
        ),
        `${regression.id} still passes its refusal limit`,
      );
    });
  }
});
