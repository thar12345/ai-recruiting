import {
  parseWebPublicEnv,
  type WebPublicConfig,
} from "./internal/web-public-env.js";

export type { WebPublicConfig } from "./internal/web-public-env.js";

// These must remain literal property reads so Next.js can inline public values.
const environment = {
  NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
};

export const webPublicConfig: WebPublicConfig = parseWebPublicEnv(environment);
