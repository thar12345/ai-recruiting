import "server-only";

import { createPublicJobDescriptionResolver } from "@provena/integrations/jd-extraction";

/** Credentialless, server-only adapter used by the authenticated intake action. */
export const publicJobDescriptionResolver =
  createPublicJobDescriptionResolver();
