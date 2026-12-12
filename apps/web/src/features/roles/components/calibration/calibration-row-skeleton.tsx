"use client";

import { Skeleton } from "@/components/ui/skeleton";

/** The Calibration row's place while the Role's samples are read: one row of
 * the height the closed row has, so the page does not move when it arrives. It
 * says nothing the row would not. */
export function CalibrationRowSkeleton() {
  return (
    <div aria-busy="true" data-slot="calibration-row-skeleton">
      <Skeleton
        aria-hidden="true"
        className="h-11 w-full motion-reduce:animate-none lg:h-8"
      />
    </div>
  );
}
