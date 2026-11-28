"use client";

import { useEffect, useMemo, useState } from "react";

import { jobProgressFrames } from "./job-progress-format";
import type { JobProgressData, JobProgressFrame } from "./schema";

/** How long the simulated job watch waits between polls. */
export const jobProgressPollMs = 10_000;

/**
 * The frame to show now. A running card with scripted `updates` advances one
 * frame per poll; polling stops on a terminal frame or when the frames run
 * out, and the timer is cleared on unmount. Nothing is fetched.
 */
export function useJobProgressPolling(data: JobProgressData): JobProgressFrame {
  const frames = useMemo(() => jobProgressFrames(data), [data]);
  const [index, setIndex] = useState(0);
  const lastIndex = frames.length - 1;
  const current = frames[Math.min(index, lastIndex)] ?? data;
  const polling = index < lastIndex && current.status === "running";

  useEffect(() => {
    if (!polling) return;

    const timer = setTimeout(
      () => setIndex((value) => value + 1),
      jobProgressPollMs,
    );

    return () => clearTimeout(timer);
  }, [polling, index]);

  return current;
}
