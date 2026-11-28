// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import { sampleCandidates } from "@/features/v2/sample-data/candidates";
import { sampleDatabase } from "@/features/v2/sample-data/database";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import {
  jobProgressCycleNumber,
  jobProgressFailedSample,
  jobProgressProposals,
  jobProgressRefreshRunningSample,
  jobProgressRunningSample,
  jobProgressSample,
  jobProgressTurns,
} from "./job-progress";

describe("the job progress sample data", () => {
  it("routes every example prompt to its own turn through the matcher", () => {
    for (const turn of jobProgressTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("keeps the turn the foundation shipped", () => {
    expect(matchV2ChatTurn("Refresh the talent intelligence data")?.id).toBe(
      "job-progress.refresh",
    );
  });

  it("reaches the completed, running and failed states with a turn each", () => {
    const states = jobProgressTurns.flatMap(({ reply }) =>
      reply.parts.flatMap((part) => {
        const resolved = resolveV2ChatPart(part);

        return resolved.status === "ok" && "status" in resolved.data
          ? [resolved.data.status]
          : [];
      }),
    );

    expect(new Set(states)).toEqual(
      new Set(["completed", "running", "failed"]),
    );
  });

  it("uses the numbers of this morning's run on the Database screen", () => {
    const run = sampleDatabase.runs.find(
      ({ id }) => id === sampleDatabase.changesRunId,
    );

    expect(run?.result.kind).toBe("completed");
    const notes = jobProgressSample.steps.map(({ note }) => note).join(" | ");

    expect(notes).toContain(`${run?.companies} companies`);
    expect(notes).toContain(
      `${run?.signalsGained} gained, ${run?.signalsLost} lost`,
    );
    expect(notes).toContain(`${run?.added} added`);
    expect(jobProgressSample.status).toBe("completed");
    if (
      jobProgressSample.status === "completed" &&
      run?.result.kind === "completed"
    ) {
      expect(jobProgressSample.finishedAt).toBe(
        Date.parse(run.startedAt) + run.result.minutes * 60_000,
      );
    }

    const last =
      jobProgressRefreshRunningSample.status === "running"
        ? jobProgressRefreshRunningSample.updates?.at(-1)
        : undefined;

    expect(last?.status === "completed" ? last.spendCents : null).toBe(
      run?.spendCents,
    );
  });

  it("shows the cycle after the latest one on the Sourcing screen", () => {
    const latest = Math.max(
      ...sampleSourcingByRole.fe.cycles.map(({ number }) => number),
    );

    expect(jobProgressCycleNumber).toBe(latest + 1);
    expect(jobProgressRunningSample.title).toContain(
      `Sourcing cycle ${jobProgressCycleNumber}`,
    );
  });

  it("enriches a candidate who exists on the Founding Engineer role", () => {
    expect(
      sampleCandidates.some(
        ({ name, roleId }) => name === "Oliver Grant" && roleId === "fe",
      ),
    ).toBe(true);
    expect(jobProgressFailedSample.title).toContain("Oliver Grant");
  });

  it("proposes no writes", () => {
    expect(jobProgressProposals).toEqual([]);
  });

  it("offers only follow-ups that route to a turn", () => {
    for (const { reply } of jobProgressTurns) {
      for (const followUp of reply.followUps) {
        expect(matchV2ChatTurn(followUp), followUp).not.toBeNull();
      }
    }
  });
});
