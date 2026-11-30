import { describe, expect, it, vi } from "vitest";

import type { ClientConnectionCallPort } from "../src/client-connection-calls.ts";
import {
  ContextAskCatalogueDriftError,
  type ClientContextRequestPort,
  type OpenContextAskRecord,
} from "../src/client-context-requests.ts";
import {
  finishContextRequest,
  startContextSync,
  type ContextSyncPorts,
} from "../src/client-context-sync.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const askId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const scope = { connectionId, companyId };

function ports() {
  return {
    recordReportedContextSources:
      vi.fn<ClientConnectionCallPort["recordReportedContextSources"]>(),
    loadClientConnectionStatus:
      vi.fn<ClientConnectionCallPort["loadClientConnectionStatus"]>(),
    loadOpenContextAsks:
      vi.fn<ClientContextRequestPort["loadOpenContextAsks"]>(),
    recordContextAskResults:
      vi.fn<ClientContextRequestPort["recordContextAskResults"]>(),
  } satisfies ContextSyncPorts;
}

const openAsk: OpenContextAskRecord = {
  requestId,
  requestKind: "company_initial",
  requestStatus: "queued",
  expiresAt: "2026-12-13T00:00:00.000Z",
  fulfilledAt: null,
  askId,
  askCode: "company_competitors",
  roleId: null,
  roleTitle: null,
  roleReference: null,
  questionText: null,
};

function loadedAsks(asks: readonly OpenContextAskRecord[] = [openAsk]) {
  return {
    outcome: "loaded",
    companyName: "Acme",
    allowedSourceGroups: ["slack"],
    asks,
    truncated: false,
  } as const;
}

describe("startContextSync", () => {
  it("stores the reported sources in canonical order, then reads the open asks", async () => {
    const fake = ports();
    fake.recordReportedContextSources.mockResolvedValue({
      outcome: "recorded",
      sourceGroups: ["gmail", "slack"],
    });
    fake.loadOpenContextAsks.mockResolvedValue(loadedAsks());
    const result = await startContextSync(fake, {
      scope,
      availableSourceGroups: ["gmail", "slack"],
    });
    expect(fake.recordReportedContextSources).toHaveBeenCalledExactlyOnceWith({
      connectionId,
      companyId,
      sourceGroups: ["slack", "gmail"],
    });
    expect(result).toMatchObject({
      outcome: "started",
      companyName: "Acme",
      allowedSourceGroups: ["slack"],
      truncated: false,
    });
    if (result.outcome !== "started") throw new Error("expected started");
    expect(result.asks).toHaveLength(1);
    expect(result.asks[0]).toMatchObject({ askId, scope: "company" });
  });

  it("stores an empty report: the assistant can reach no source", async () => {
    const fake = ports();
    fake.recordReportedContextSources.mockResolvedValue({
      outcome: "recorded",
      sourceGroups: [],
    });
    fake.loadOpenContextAsks.mockResolvedValue(loadedAsks([]));
    await expect(
      startContextSync(fake, { scope, availableSourceGroups: [] }),
    ).resolves.toMatchObject({ outcome: "started", asks: [] });
    expect(fake.recordReportedContextSources).toHaveBeenCalledWith(
      expect.objectContaining({ sourceGroups: [] }),
    );
  });

  it("stores nothing when the assistant reported nothing", async () => {
    const fake = ports();
    fake.loadOpenContextAsks.mockResolvedValue(loadedAsks());
    await startContextSync(fake, { scope, availableSourceGroups: null });
    expect(fake.recordReportedContextSources).not.toHaveBeenCalled();
    expect(fake.loadOpenContextAsks).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unknown group", ["sharepoint"]],
    ["a repeated group", ["slack", "slack"]],
    ["a non-string entry", [1]],
  ])(
    "answers invalid_request for %s without calling a port",
    async (_n, groups) => {
      const fake = ports();
      await expect(
        startContextSync(fake, { scope, availableSourceGroups: groups }),
      ).resolves.toStrictEqual({ outcome: "invalid_request" });
      expect(fake.recordReportedContextSources).not.toHaveBeenCalled();
      expect(fake.loadOpenContextAsks).not.toHaveBeenCalled();
    },
  );

  it("answers invalid_request for a bad scope without calling a port", async () => {
    const fake = ports();
    await expect(
      startContextSync(fake, {
        scope: { connectionId: "x", companyId },
        availableSourceGroups: null,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(fake.loadOpenContextAsks).not.toHaveBeenCalled();
  });

  it.each(["not_found", "invalid_request"] as const)(
    "stops at a %s from the report and does not read the asks",
    async (outcome) => {
      const fake = ports();
      fake.recordReportedContextSources.mockResolvedValue({ outcome });
      await expect(
        startContextSync(fake, { scope, availableSourceGroups: ["slack"] }),
      ).resolves.toStrictEqual({ outcome });
      expect(fake.loadOpenContextAsks).not.toHaveBeenCalled();
    },
  );

  it("passes on a refusal of the read", async () => {
    const fake = ports();
    fake.loadOpenContextAsks.mockResolvedValue({ outcome: "not_found" });
    await expect(
      startContextSync(fake, { scope, availableSourceGroups: null }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("fails closed when an ask is not in the catalogue", async () => {
    const fake = ports();
    fake.loadOpenContextAsks.mockResolvedValue(
      loadedAsks([{ ...openAsk, askCode: "company_golf" }]),
    );
    await expect(
      startContextSync(fake, { scope, availableSourceGroups: null }),
    ).rejects.toBeInstanceOf(ContextAskCatalogueDriftError);
  });

  it("lets a port failure propagate as it was thrown", async () => {
    const fake = ports();
    const failure = new Error("fixed database failure");
    fake.recordReportedContextSources.mockRejectedValue(failure);
    await expect(
      startContextSync(fake, { scope, availableSourceGroups: ["slack"] }),
    ).rejects.toBe(failure);
  });
});

describe("finishContextRequest", () => {
  const results = [{ askId, outcome: "found" }];
  const recorded = {
    outcome: "recorded",
    requestId,
    status: "in_progress",
    recordedCount: 1,
    alreadyReportedCount: 0,
    openAskCount: 8,
  } as const;

  it("reports the results, then says whether anything is still open", async () => {
    const fake = ports();
    fake.recordContextAskResults.mockResolvedValue(recorded);
    fake.loadClientConnectionStatus.mockResolvedValue({
      outcome: "loaded",
      companyName: "Acme",
      contactName: "Pat",
      sourceGroups: ["slack"],
      openRequest: true,
    });
    await expect(
      finishContextRequest(fake, { scope, requestId, results, correlationId }),
    ).resolves.toStrictEqual({
      outcome: "recorded",
      requestStatus: "in_progress",
      recordedCount: 1,
      alreadyReportedCount: 0,
      openAskCount: 8,
      anythingStillOpen: true,
    });
    expect(fake.recordContextAskResults).toHaveBeenCalledExactlyOnceWith(
      scope,
      { requestId, results, correlationId },
    );
  });

  it("says nothing is open when the connection has nothing left", async () => {
    const fake = ports();
    fake.recordContextAskResults.mockResolvedValue({
      ...recorded,
      status: "fulfilled",
      openAskCount: 0,
    });
    fake.loadClientConnectionStatus.mockResolvedValue({
      outcome: "loaded",
      companyName: "Acme",
      contactName: "Pat",
      sourceGroups: ["slack"],
      openRequest: false,
    });
    await expect(
      finishContextRequest(fake, { scope, requestId, results, correlationId }),
    ).resolves.toMatchObject({
      requestStatus: "fulfilled",
      anythingStillOpen: false,
    });
  });

  it("does not know what is open when the status cannot be read back", async () => {
    const fake = ports();
    fake.recordContextAskResults.mockResolvedValue(recorded);
    fake.loadClientConnectionStatus.mockResolvedValue({ outcome: "not_found" });
    await expect(
      finishContextRequest(fake, { scope, requestId, results, correlationId }),
    ).resolves.toMatchObject({ outcome: "recorded", anythingStillOpen: null });
  });

  it("answers request_closed with the request's status and reads nothing back", async () => {
    const fake = ports();
    fake.recordContextAskResults.mockResolvedValue({
      outcome: "request_closed",
      requestId,
      status: "expired",
    });
    await expect(
      finishContextRequest(fake, { scope, requestId, results, correlationId }),
    ).resolves.toStrictEqual({
      outcome: "request_closed",
      requestStatus: "expired",
    });
    expect(fake.loadClientConnectionStatus).not.toHaveBeenCalled();
  });

  it.each(["not_found", "invalid_request"] as const)(
    "passes on %s and reads nothing back",
    async (outcome) => {
      const fake = ports();
      fake.recordContextAskResults.mockResolvedValue({ outcome });
      await expect(
        finishContextRequest(fake, {
          scope,
          requestId,
          results,
          correlationId,
        }),
      ).resolves.toStrictEqual({ outcome });
      expect(fake.loadClientConnectionStatus).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a repeated ask", [results[0], results[0]]],
    ["an unknown outcome", [{ askId, outcome: "maybe" }]],
    ["no results", []],
    ["an extra key", [{ askId, outcome: "found", note: "x" }]],
  ])(
    "answers invalid_request for %s without calling a port",
    async (_n, bad) => {
      const fake = ports();
      await expect(
        finishContextRequest(fake, {
          scope,
          requestId,
          results: bad,
          correlationId,
        }),
      ).resolves.toStrictEqual({ outcome: "invalid_request" });
      expect(fake.recordContextAskResults).not.toHaveBeenCalled();
      expect(fake.loadClientConnectionStatus).not.toHaveBeenCalled();
    },
  );

  it("lets a failure of the read-back propagate, since repeating the report is harmless", async () => {
    const fake = ports();
    const failure = new Error("fixed database failure");
    fake.recordContextAskResults.mockResolvedValue(recorded);
    fake.loadClientConnectionStatus.mockRejectedValue(failure);
    await expect(
      finishContextRequest(fake, { scope, requestId, results, correlationId }),
    ).rejects.toBe(failure);
  });
});
