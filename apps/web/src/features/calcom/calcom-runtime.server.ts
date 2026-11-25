import "server-only";

import type { CalcomSecretCipher } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createCalcomSecretCipher } from "@provena/integrations/calcom/ingress";

export type CalcomWebRuntime = Readonly<{
  cipher: CalcomSecretCipher;
  oauth: Readonly<{ clientId: string; redirectUri: string }> | null;
}>;

/**
 * cal.com connections need the encryption key: without it nothing is offered
 * and nothing is stored. OAuth is offered only when its client pair is set;
 * web never sees the client secret's value beyond its presence.
 */
export function loadCalcomWebRuntime(): CalcomWebRuntime | null {
  try {
    const config = loadWebServerConfig();
    if (config.calcomTokenEncryptionKey === undefined) return null;
    return {
      cipher: createCalcomSecretCipher([
        { version: 1, key: config.calcomTokenEncryptionKey },
      ]),
      oauth:
        config.calcomOAuth === undefined
          ? null
          : {
              clientId: config.calcomOAuth.clientId,
              redirectUri: new URL(
                "/connect/calcom/callback",
                config.appOrigin,
              ).toString(),
            },
    };
  } catch {
    return null;
  }
}
