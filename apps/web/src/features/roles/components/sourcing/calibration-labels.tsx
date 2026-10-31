"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type CalibrationLabels = Readonly<{
  /** The samples this Member labelled since the screen opened. */
  labelled: readonly string[];
  markLabelled: (sampleId: string) => void;
}>;

const noLabels: CalibrationLabels = Object.freeze({
  labelled: Object.freeze([]),
  markLabelled: () => undefined,
});

const CalibrationLabelsContext = createContext<CalibrationLabels>(noLabels);

/**
 * Holds which samples the Member has labelled, above both places the card can
 * open: the list column and the phone drawer's list. The drawer unmounts its
 * list when it closes, and the labelling action does not refresh the page, so
 * state kept inside the row would offer a labelled sample again on reopening.
 * A refreshed page lists no sample the Member has labelled, and the consumers
 * only count a label against a sample still listed.
 */
export function CalibrationLabelsProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const [labelled, setLabelled] = useState<readonly string[]>([]);
  const markLabelled = useCallback((sampleId: string) => {
    setLabelled((previous) =>
      previous.includes(sampleId) ? previous : [...previous, sampleId],
    );
  }, []);
  const value = useMemo(
    () => Object.freeze({ labelled, markLabelled }),
    [labelled, markLabelled],
  );
  return (
    <CalibrationLabelsContext.Provider value={value}>
      {children}
    </CalibrationLabelsContext.Provider>
  );
}

export function useCalibrationLabels(): CalibrationLabels {
  return useContext(CalibrationLabelsContext);
}
