import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousJudgeReplay,
  finalizeAutonomousJudgeReplay,
  runAutonomousJudgeReplayLearningStep,
  runAutonomousJudgeReplayStep,
  type AutonomousJudgeReplayWorkerPort,
  type AutonomousSourcingLearningAgentPort,
  type AutonomousSourcingProfileJudgePort,
} from "@provena/application";
import {
  autonomousSourcingJudgeReplayRequestedEnvelopeSchema,
  autonomousSourcingJudgeReplayRequestedEventName,
} from "@provena/contracts";
import {
  autonomousLearningReplayAttemptsMaximum,
  type AutonomousJudgeReplayStopReason,
} from "@provena/domain";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingJudgeReplayRequestedEvent = eventType(
  autonomousSourcingJudgeReplayRequestedEventName,
  {
    schema: autonomousSourcingJudgeReplayRequestedEnvelopeSchema,
    version: "1",
  },
);

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * Each round is one step that judges up to four batches at once inside its 200 second budget.
 * A batch holds at most eight results, and never mixes Roles, Role Brain versions or learnings
 * versions, so the 1,000 results a replay may select make at least 125 batches and can make
 * more. A step can also yield early, and a rate-limited or crashed attempt is tried again in a
 * later round. Sixty rounds therefore bound the work and do not promise that it all fits: a
 * replay still unfinished after the last round ends with `rounds_exhausted`, and the batches
 * left are recorded as not reached.
 */
const maximumRounds = 60;

/**
 * PRO-662. Replays a stored judge prompt against the decisions Members made: each selected
 * result is judged again with the inputs its original judgement was given, by the same code
 * the engine's judge uses, and only counts, readings and verdicts are kept. The replay, its
 * results and the inputs they pin were written, with the job run and this event, by the
 * operator's request before this event existed. The prompt row is read, never changed.
 *
 * Retries are 3 and cover crashes only. Every paid call is fenced in PostgreSQL: the AI run is
 * written before the call, so a re-run step never sends a batch a second time as the same
 * attempt, a call a crash left behind is charged its reserve by the next claim and never
 * repeated, and no batch is admitted that could take the replay past its cost cap. Concurrency
 * is one replay at a time overall, which the database enforces as well with its one active
 * replay rule.
 *
 * PRO-663. A learning replay first rebuilds the Role's learnings, in `replay-learning-attempt-1`
 * and, only when the agent's first answer was invalid, `replay-learning-attempt-2`. A prompt
 * replay, or a learning replay whose learnings are written, passes both without a call. A
 * learning step that stops (the prompt was retired, a Company withdrew its consent, the cap has
 * no room for a judge batch, the answer was refused twice) goes straight to the final step with
 * its stop reason, and no batch is judged. The learning calls are fenced like the judge's:
 * the AI run is written before each call, a call a crash leaves behind is charged and never
 * repeated, and at most two are made.
 *
 * The claim token never leaves a step. Each round claims, works and releases; the final step
 * claims again and finalizes. A step holds the profiles the batches read, so Inngest never
 * persists them in a step output: step outputs carry counts and codes, and no reason,
 * evidence, reading or profile is ever read here at all.
 */
export function createReplayAutonomousSourcingJudgement(
  inngest: Inngest,
  database: AutonomousJudgeReplayWorkerPort,
  profileJudge: AutonomousSourcingProfileJudgePort,
  learningAgent: AutonomousSourcingLearningAgentPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "replay-autonomous-sourcing-judgement-v1",
      name: "Replay a judge prompt against past review decisions",
      // The same wait through a live lease as a cycle's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as retries
      // exhausted instead of a replay that stays judging.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-judge-replay${suffix}`, () =>
              deadLetterAutonomousJudgeReplay(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-judge-replay-lease"
                : `wait-for-judge-replay-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingJudgeReplayRequestedEvent],
    },
    async ({ event, step }) => {
      const replayId = event.data.recordId;
      let stopReason: AutonomousJudgeReplayStopReason | null = null;
      let backoffs = 0;

      for (
        let attempt = 1;
        attempt <= autonomousLearningReplayAttemptsMaximum;
        attempt += 1
      ) {
        const learned = await step.run(
          `replay-learning-attempt-${String(attempt)}`,
          async () => {
            const result = await runAutonomousJudgeReplayLearningStep(
              { agent: learningAgent, doors: database },
              { replayId },
            );
            if (result.outcome === "busy") {
              if (result.retryAt === null) {
                throw new Error("autonomous_judge_replay_claim_busy");
              }
              throw new RetryAfterError(
                "autonomous_judge_replay_claim_busy",
                afterLease(result.retryAt),
              );
            }
            workflowsLogger.info(
              {
                agent_called: result.agentCalled,
                attempt,
                counts: result.counts,
                outcome: result.outcome,
                replay_id: replayId,
                stop_reason: result.stopReason,
              },
              "autonomous_judge_replay_learning_step",
            );
            return result;
          },
        );
        if (learned.outcome === "stale" || learned.outcome === "not_found") {
          return { outcome: learned.outcome, replayId, stopReason: null };
        }
        if (learned.outcome === "stopped") {
          stopReason = learned.stopReason;
          break;
        }
        if (learned.outcome !== "retry") break;
        // The record door stops the step on the second invalid answer, so a retry after the last
        // attempt is a defect, and the replay ends as an invalid answer rather than judging
        // without its learnings.
        if (attempt >= autonomousLearningReplayAttemptsMaximum) {
          stopReason = "learning_output_invalid";
        }
      }

      for (let round = 0; stopReason === null; round += 1) {
        const judged = await step.run(
          `replay-judge-batches-${String(round)}`,
          async () => {
            const attempt = await runAutonomousJudgeReplayStep(
              { doors: database, judge: profileJudge },
              { replayId },
            );
            if (attempt.outcome === "busy") {
              if (attempt.retryAt === null) {
                throw new Error("autonomous_judge_replay_claim_busy");
              }
              throw new RetryAfterError(
                "autonomous_judge_replay_claim_busy",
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
                replay_id: replayId,
                round,
                stop_reason: attempt.stopReason,
              },
              "autonomous_judge_replay_step",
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
            `judge-replay-backoff-${String(backoffs)}`,
            new Date(judged.retryAt),
          );
        }
        if (round + 1 >= maximumRounds) {
          stopReason = "rounds_exhausted";
          break;
        }
      }

      return step.run("finalize-replay", async () => {
        const finalized = await finalizeAutonomousJudgeReplay(database, {
          replayId,
          stopReason,
        });
        if (finalized.outcome === "busy") {
          if (finalized.retryAt === null) {
            throw new Error("autonomous_judge_replay_claim_busy");
          }
          throw new RetryAfterError(
            "autonomous_judge_replay_claim_busy",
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
          "autonomous_judge_replay_finalize_step",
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
