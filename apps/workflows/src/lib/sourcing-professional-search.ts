import "server-only";

import {
  unavailableProfessionalSearch,
  type ProfessionalSearchPort,
} from "@provena/application";

/**
 * A5-06 registers the real bounded execution pipeline without selecting a
 * production credential. A5-14/A5-15 own provider-free acceptance and the
 * separately reviewed account activation, respectively.
 */
export function createSourcingProfessionalSearchProvider(): ProfessionalSearchPort {
  return unavailableProfessionalSearch;
}
