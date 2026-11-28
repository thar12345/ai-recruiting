import type { JobProgressData, JobProgressFrame } from "./schema";

const dayMs = 24 * 60 * 60 * 1000;

export type JobProgressNextDay = "today" | "tomorrow" | "other";

/** Whether the next run is on the same UTC day as the finish, the day after, or later. */
export function jobProgressNextDay(
  finishedAt: number,
  nextRunAt: number,
): JobProgressNextDay {
  const days = Math.floor(nextRunAt / dayMs) - Math.floor(finishedAt / dayMs);

  if (days === 0) return "today";

  return days === 1 ? "tomorrow" : "other";
}

export type JobProgressFooterItem =
  | Readonly<{ kind: "started"; minutes: number }>
  | Readonly<{ kind: "spentSoFar"; cents: number }>
  | Readonly<{ kind: "finishedAt"; at: number }>
  | Readonly<{ kind: "finishedJustNow" }>
  | Readonly<{
      kind: "next";
      at: number;
      day: JobProgressNextDay;
      job: JobProgressData["job"];
    }>
  | Readonly<{ kind: "spent"; cents: number }>;

/** What a running or completed card says under its steps, in order. */
export function jobProgressFooterItems(
  frame: Exclude<JobProgressFrame, { status: "failed" }>,
  job: JobProgressData["job"],
): readonly JobProgressFooterItem[] {
  if (frame.status === "running") {
    return [
      { kind: "started", minutes: frame.startedMinutesAgo },
      { kind: "spentSoFar", cents: frame.spendCents },
    ];
  }

  const items: JobProgressFooterItem[] =
    frame.finishedAt === null
      ? [{ kind: "finishedJustNow" }]
      : [{ kind: "finishedAt", at: frame.finishedAt }];

  if (frame.finishedAt !== null && frame.nextRunAt !== undefined) {
    items.push({
      kind: "next",
      at: frame.nextRunAt,
      day: jobProgressNextDay(frame.finishedAt, frame.nextRunAt),
      job,
    });
  }
  if (frame.spendCents !== undefined) {
    items.push({ kind: "spent", cents: frame.spendCents });
  }

  return items;
}

/** The card as first shown, then each scripted poll result in order. */
export function jobProgressFrames(
  data: JobProgressData,
): readonly JobProgressFrame[] {
  return data.status === "running" ? [data, ...(data.updates ?? [])] : [data];
}
