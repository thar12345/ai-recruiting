import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import { sampleDatabase } from "@/features/v2/sample-data/database";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import { v2ChatReply } from "./helpers";

type JobProgress = V2ChatPartData<"job-progress">;

const minuteMs = 60_000;

/** The refresh that ran this morning, which the Database screen lists first. */
function todaysRun() {
  const run = sampleDatabase.runs.find(
    ({ id }) => id === sampleDatabase.changesRunId,
  );

  if (run === undefined || run.result.kind !== "completed") {
    throw new Error("The sample database has no completed run for today");
  }

  return { run, minutes: run.result.minutes };
}

const { run: refreshRun, minutes: refreshMinutes } = todaysRun();
const refreshStartedAt = Date.parse(refreshRun.startedAt);
const nextRefreshAt = Date.UTC(2026, 10, 28, 6, 0);

const checkedNote = `${refreshRun.companies} companies`;
const newsNote = `${refreshRun.newsTasks} news searches`;
const signalsNote = `${refreshRun.signalsGained} gained, ${refreshRun.signalsLost} lost`;
const addedNote = `${refreshRun.added} added`;

const refreshTitle = "Talent intelligence refresh";

/** Completed: this morning's refresh, with the numbers /v2/database shows. */
export const jobProgressSample: JobProgress = {
  job: "refresh",
  title: refreshTitle,
  status: "completed",
  steps: [
    { label: "Check tracked companies", status: "done", note: checkedNote },
    { label: "Research news", status: "done", note: newsNote },
    { label: "Update signals", status: "done", note: signalsNote },
    { label: "Add new people", status: "done", note: addedNote },
  ],
  finishedAt: refreshStartedAt + refreshMinutes * minuteMs,
  nextRunAt: nextRefreshAt,
};

/** Running, then completed on its own: the refresh asked for in chat. */
export const jobProgressRefreshRunningSample: JobProgress = {
  job: "refresh",
  title: refreshTitle,
  status: "running",
  steps: [
    { label: "Check tracked companies", status: "done", note: checkedNote },
    { label: "Research news", status: "inProgress" },
    { label: "Update signals", status: "pending" },
    { label: "Add new people", status: "pending" },
  ],
  startedMinutesAgo: 0,
  spendCents: 420,
  updates: [
    {
      status: "running",
      steps: [
        { label: "Check tracked companies", status: "done", note: checkedNote },
        { label: "Research news", status: "done", note: newsNote },
        { label: "Update signals", status: "inProgress" },
        { label: "Add new people", status: "pending" },
      ],
      startedMinutesAgo: 1,
      spendCents: 1960,
    },
    {
      status: "completed",
      steps: [
        { label: "Check tracked companies", status: "done", note: checkedNote },
        { label: "Research news", status: "done", note: newsNote },
        { label: "Update signals", status: "done", note: signalsNote },
        { label: "Add new people", status: "done", note: addedNote },
      ],
      finishedAt: null,
      spendCents: refreshRun.spendCents,
    },
  ],
};

const latestCycle = sampleSourcingByRole.fe.cycles.reduce(
  (latest, { number }) => Math.max(latest, number),
  0,
);

/** The cycle after the latest one on the Sourcing screen. */
export const jobProgressCycleNumber = latestCycle + 1;

const cycleTitle = `Sourcing cycle ${jobProgressCycleNumber} · Founding Engineer`;
const rankedNote = "6 companies";
const searchedNote = "418 profiles";

/** Running with two scripted polls: judging, then the review queue, then done. */
export const jobProgressRunningSample: JobProgress = {
  job: "sourcingCycle",
  title: cycleTitle,
  status: "running",
  steps: [
    { label: "Rank target companies", status: "done", note: rankedNote },
    { label: "Search personas", status: "done", note: searchedNote },
    { label: "Judge profiles", status: "inProgress" },
    { label: "Add to the review queue", status: "pending" },
  ],
  startedMinutesAgo: 2,
  spendCents: 1240,
  updates: [
    {
      status: "running",
      steps: [
        { label: "Rank target companies", status: "done", note: rankedNote },
        { label: "Search personas", status: "done", note: searchedNote },
        { label: "Judge profiles", status: "done" },
        { label: "Add to the review queue", status: "inProgress" },
      ],
      startedMinutesAgo: 2,
      spendCents: 1610,
    },
    {
      status: "completed",
      steps: [
        { label: "Rank target companies", status: "done", note: rankedNote },
        { label: "Search personas", status: "done", note: searchedNote },
        { label: "Judge profiles", status: "done" },
        { label: "Add to the review queue", status: "done" },
      ],
      finishedAt: null,
      spendCents: 1820,
    },
  ],
};

/** Failed: a contact lookup that timed out, so nothing was charged. */
export const jobProgressFailedSample: JobProgress = {
  job: "enrichment",
  title: "Contact enrichment · Oliver Grant",
  status: "failed",
  steps: [
    { label: "Look up email", status: "failed" },
    { label: "Verify email", status: "pending" },
  ],
  reason: "The provider timed out.",
  chargedCents: 0,
};

export const jobProgressTurns: readonly V2ScriptedTurn[] = [
  {
    id: "job-progress.refresh",
    examples: ["Refresh the talent intelligence data"],
    patterns: [/refresh (the )?talent/iu, /refresh (the )?data/iu],
    reply: v2ChatReply({
      checked: ["Talent intelligence"],
      text: "The refresh is running. This preview only simulates it, so no data is fetched.",
      parts: [chatPart("job-progress", jobProgressRefreshRunningSample)],
      openIn: [{ screen: "database", view: "runs" }],
    }),
  },
  {
    id: "job-progress.last-refresh",
    examples: ["When was the last refresh?"],
    patterns: [/\b(last|latest) (talent intelligence )?refresh\b/iu],
    reply: v2ChatReply({
      checked: ["Database › Refresh runs"],
      text: "Today's refresh finished at 06:16.",
      parts: [chatPart("job-progress", jobProgressSample)],
      followUps: ["Which tracked companies picked up new signals?"],
    }),
  },
  {
    id: "job-progress.sourcing-running",
    examples: ["Is sourcing running?", "Is the sourcing cycle still running?"],
    patterns: [/\bis (the )?sourcing( cycle)? (still )?running\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Cycles"],
      text: `Yes. Cycle ${jobProgressCycleNumber} for Founding Engineer is judging profiles now.`,
      parts: [chatPart("job-progress", jobProgressRunningSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "cycles" },
      ],
      followUps: ["Who's waiting for review?"],
    }),
  },
  {
    id: "job-progress.enrichment-failed",
    examples: ["Did Oliver Grant's enrichment work?"],
    patterns: [/\boliver grant['’]?s? (contact )?enrichment\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Candidates › Oliver Grant"],
      text: "No. The email lookup for Oliver Grant timed out before it found anything, so his email is still pending.",
      parts: [chatPart("job-progress", jobProgressFailedSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
];

export const jobProgressProposals: readonly V2ScriptedProposal[] = [];
