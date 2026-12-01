import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousJudgeReplay,
  finalizeAutonomousFitJudgeReplay,
  prepareAutonomousFitJudgeReplayBrief,
  runAutonomousFitJudgeReplayStep,
  type AutonomousFitJudgeReplayStopReason,
  type AutonomousFitJudgeReplayWorkerPort,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
  type AutonomousSourcingFitJudgePort,
} from "@provena/application";
import {
  autonomousSourcingFitJudgeReplayRequestedEnvelopeSchema,
  autonomousSourcingFitJudgeReplayRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingFitJudgeReplayRequestedEvent = eventType(
  autonomousSourcingFitJudgeReplayRequestedEventName,
  {
    schema: autonomousSourcingFitJudgeReplayRequestedEnvelopeSchema,
    version: "1",
  },
);

export type AutonomousFitJudgeReplayStore = AutonomousFitJudgeReplayWorkerPort &
  Pick<AutonomousSourcingBriefSource, "loadAutonomousSourcingBriefInputs"> &
  Pick<
    AutonomousSourcingBriefSnapshotStore,
    "saveAutonomousSourcingBriefSnapshot"
  >;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A round is one step that judges profiles for at most 450 seconds, inside the route's 600
 * second limit, and a profile starts only when its two calls still fit. A replay selects at most
 * 1,000 decided profiles and a wave of six runs at once, so sixty rounds bound the work without
 * promising that it all fits: a replay still unfinished after the last round ends with
 * `rounds_exhausted`, and the profiles left are recorded as not reached.
 */
const maximumRounds = 60;

/**
 * PRO-794. Replays the fit judge against the decisions Members made: each selected profile is
 * judged again alone, with the Role's pinned brief, by the same code and the same repair rule the
 * engine's fit judge uses, and only counts, readings and verdicts are kept. The replay and its
 * results were written, with the job run and this event, by the operator's request before this
 * event existed. The prompt row is read, never changed.
 *
 * Retries are 3 and cover crashes only. Every paid call is fenced in PostgreSQL: the AI run is
 * written before the call, so a re-run step never sends a call a second time as the same attempt,
 * a call a crash left behind is charged its reserve by the next claim and never repeated, and no
 * call is admitted that could take the replay past its cost cap. Concurrency is one replay at a
 * time overall, which the database enforces as well with its one active replay rule, shared with
 * the batch judge's replay.
 *
 * The first step pins the Role's brief and releases its claim; a brief that cannot be built stops
 * the replay before any call. Each round then claims, works and releases, and the final step
 * claims again and finalizes. A step holds the profiles it reads, so Inngest never persists them:
 * step outputs carry counts and codes, and no reason, quote, reading or profile is read here.
 */
export function createReplayAutonomousSourcingFitJudgement(
  inngest: Inngest,
  database: AutonomousFitJudgeReplayStore,
  fitJudge: AutonomousSourcingFitJudgePort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "replay-autonomous-sourcing-fit-judgement-v1",
      name: "Replay the fit judge against past review decisions",
      // The same wait through a live lease as the batch judge replay's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as retries exhausted
      // instead of a replay that stays judging. The dead letter door reads no kind.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-fit-judge-replay${suffix}`, () =>
              deadLetterAutonomousJudgeReplay(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-fit-judge-replay-lease"
                : `wait-for-fit-judge-replay-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingFitJudgeReplayRequestedEvent],
    },
    async ({ event, step }) => {
      const replayId = event.data.recordId;
      let stopReason: AutonomousFitJudgeReplayStopReason | null = null;
      let backoffs = 0;

      const brief = await step.run("prepare-fit-replay-brief", async () => {
        const prepared = await prepareAutonomousFitJudgeReplayBrief(
          { briefSource: database, briefStore: database, doors: database },
          { replayId },
        );
        if (prepared.outcome === "busy") {
          throw new RetryAfterError(
            "autonomous_fit_judge_replay_claim_busy",
            afterLease(prepared.retryAt),
          );
        }
        workflowsLogger.info(
          {
            outcome: prepared.outcome,
            replay_id: replayId,
            stop_reason:
              prepared.outcome === "stopped" ? prepared.stopReason : null,
          },
          "autonomous_fit_judge_replay_brief_step",
        );
        return prepared;
      });
      if (brief.outcome === "stale" || brief.outcome === "not_found") {
        return { outcome: brief.outcome, replayId, stopReason: null };
      }
      if (brief.outcome === "stopped") stopReason = brief.stopReason;

      for (let round = 0; stopReason === null; round += 1) {
        const judged = await step.run(
          `replay-fit-judge-${String(round)}`,
          async () => {
            const attempt = await runAutonomousFitJudgeReplayStep(
              { doors: database, judge: fitJudge },
              { replayId },
            );
            if (attempt.outcome === "busy") {
              if (attempt.retryAt === null) {
                throw new Error("autonomous_fit_judge_replay_claim_busy");
              }
              throw new RetryAfterError(
                "autonomous_fit_judge_replay_claim_busy",
                afterLease(attempt.retryAt),
              );
            }
            workflowsLogger.info(
              {
                calls: attempt.calls,
                invalid: attempt.invalid,
                judged: attempt.judged,
                not_reached: attempt.notReached,
                outcome: attempt.outcome,
                pending: attempt.pending,
                repair_turns: attempt.repairTurns,
                replay_id: replayId,
                round,
                skipped: attempt.skipped,
                stop_reason: attempt.stopReason,
              },
              "autonomous_fit_judge_replay_step",
            );
            return attempt;
          },
        );

        if (judged.outcome === "stale" || judged.outcome === "not_found") {
          return { outcome: judged.outcome, replayId, stopReason: null };
        }
        if (judged.stopReason !== null) {
          stopReason = judged.stopReason;
          break;
        }
        if (judged.outcome === "replay_done") break;
        if (judged.outcome === "replay_backoff" && judged.retryAt !== null) {
          backoffs += 1;
          await step.sleepUntil(
            `fit-judge-replay-backoff-${String(backoffs)}`,
            new Date(judged.retryAt),
          );
        }
        if (round + 1 >= maximumRounds) {
          stopReason = "rounds_exhausted";
          break;
        }
      }

      return step.run("finalize-fit-replay", async () => {
        const finalized = await finalizeAutonomousFitJudgeReplay(database, {
          replayId,
          stopReason,
        });
        if (finalized.outcome === "busy") {
          if (finalized.retryAt === null) {
            throw new Error("autonomous_fit_judge_replay_claim_busy");
          }
          throw new RetryAfterError(
            "autonomous_fit_judge_replay_claim_busy",
            afterLease(finalized.retryAt),
          );
        }
        workflowsLogger.info(
          {
            invalid: finalized.invalid,
            judged: finalized.judged,
            not_reached: finalized.notReached,
            outcome: finalized.outcome,
            replay_id: replayId,
            skipped: finalized.skipped,
            stop_reason: stopReason,
          },
          "autonomous_fit_judge_replay_finalize_step",
        );
        return {
          invalid: finalized.invalid,
          judged: finalized.judged,
          notReached: finalized.notReached,
          outcome: finalized.outcome,
          replayId,
          skipped: finalized.skipped,
          stopReason,
        };
      });
    },
  );
}
