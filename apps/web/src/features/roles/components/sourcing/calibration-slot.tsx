import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";

import { CalibrationDisclosure } from "./calibration-disclosure";

/**
 * The Calibration row's server half: it waits for the Role's samples so the
 * chat does not. The page puts it in a Suspense boundary of its own, so the
 * transcript and the composer render while the queue read is still in flight.
 * A Role the tab does not show it for draws nothing.
 */
export async function CalibrationSlot({
  read,
  roleId,
}: Readonly<{ read: Promise<SourcingCalibrationData>; roleId: string }>) {
  const data = await read;
  if (data.status === "hidden") return null;
  return <CalibrationDisclosure data={data} roleId={roleId} />;
}
