import "server-only";

import {
  unavailableCandidateImportLookup,
  type CandidateImportLookupPort,
} from "@provena/application";

/**
 * Real import lookup stays closed until A5-15 proves account behavior and the
 * URL endpoint's total cost bound. Synthetic workflow tests inject this port.
 */
export function createCandidateImportLookupProvider(): CandidateImportLookupPort {
  return unavailableCandidateImportLookup;
}
