import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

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
      25,
    );
    assert.equal(
      fixture.cases.filter(
        (entry) => entry.source === "adversarial_hand_authored",
      ).length,
      10,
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

  it("covers the search brief behaviours", () => {
    const ids = fixture.cases.map((entry) => entry.id);
    for (const required of [
      "brief_vague_prompt_asks_one_question",
      "brief_open_required_refuses_search",
      "brief_brain_answers_not_asked",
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
          /\[earlier: (?:conversation_rename|focus_set|roles_create_draft|sourcing_ask_question|sourcing_run_search|sourcing_update_brief) → [^\]]*to reload\]/u,
          "a stub of a write or spend tool carries a reload hint",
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
      /sourcing_propose_search was recorded at version 99 and is now 1/u,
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
