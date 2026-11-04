import * as Sentry from "@sentry/nextjs";
import { afterAll, describe, expect, it } from "vitest";

import { privateDataCollection } from "@provena/observability/sentry";

describe("Sentry data collection as the SDK resolves it", () => {
  afterAll(async () => {
    await Sentry.close();
  });

  it("collects no user information, cookies, headers, bodies or query strings", () => {
    // The SDK resolves categories left unset from permissive defaults once
    // `dataCollection` is present, so the resolved object is what counts.
    Sentry.init({
      dataCollection: privateDataCollection,
      defaultIntegrations: false,
      sendDefaultPii: false,
      skipOpenTelemetrySetup: true,
    });

    const client = Sentry.getClient();
    expect(client).toBeDefined();
    // Sentry infers the client IP and user agent whenever userInfo is true.
    expect(client?.getDataCollectionOptions()).toEqual(
      expect.objectContaining({
        cookies: false,
        databaseQueryData: false,
        genAI: { inputs: false, outputs: false },
        graphQL: { document: false, variables: false },
        httpBodies: [],
        httpHeaders: { request: false, response: false },
        stackFrameVariables: false,
        urlQueryParams: false,
        userInfo: false,
      }),
    );
  });
});
