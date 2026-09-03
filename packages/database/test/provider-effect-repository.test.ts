import { describe, expect, it, vi } from "vitest";

import {
  createProviderEffectRepository,
  ProviderEffectRepositoryError,
  providerIdempotencyFor,
  type ProviderEffectQueryExecutor,
} from "../src/provider-effect-repository.js";

const now = new Date("2026-09-02T12:00:00.000Z");
const subjectId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const scope = "provider_effect:instantly";
const idempotencyKey = `v1|send_sequence_step|${subjectId}`;

function claimInput(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey,
    leaseSeconds: 300,
    now,
    requestFingerprint: idempotencyKey,
    scope,
    ...overrides,
  } as Parameters<
    ReturnType<typeof createProviderEffectRepository>["claimProviderEffect"]
  >[0];
}

function completeInput(overrides: Record<string, unknown> = {}) {
  return {
    externalId: "external-1",
    idempotencyKey,
    now,
    resourceType: "sequence_message",
    scope,
    ...overrides,
  } as Parameters<
    ReturnType<typeof createProviderEffectRepository>["completeProviderEffect"]
  >[0];
}

function claimRow(overrides: Record<string, unknown> = {}) {
  return {
    errorCode: null,
    externalId: null,
    outcome: "claimed",
    ...overrides,
  };
}

function sqlText(
  execute: ReturnType<typeof vi.fn<ProviderEffectQueryExecutor>>,
) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

async function expectRepositoryError(
  promise: Promise<unknown>,
  code: ProviderEffectRepositoryError["code"],
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(ProviderEffectRepositoryError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("provider effect repository claim", () => {
  it("calls the claim function with the identity, fingerprint, and lease", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([claimRow()]);

    await expect(
      createProviderEffectRepository(execute).claimProviderEffect(claimInput()),
    ).resolves.toEqual({ outcome: "claimed" });
    expect(sqlText(execute)).toContain("from private.claim_provider_effect(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      scope,
      idempotencyKey,
      idempotencyKey,
      300,
    ]);
  });

  it.each([
    ["in_flight", claimRow({ outcome: "in_flight" }), { outcome: "in_flight" }],
    [
      "expired_claim",
      claimRow({ outcome: "expired_claim" }),
      { outcome: "expired_claim" },
    ],
    [
      "fingerprint_conflict",
      claimRow({ outcome: "fingerprint_conflict" }),
      { outcome: "fingerprint_conflict" },
    ],
    [
      "completed with an external id",
      claimRow({ externalId: "external-1", outcome: "completed" }),
      { externalId: "external-1", outcome: "completed" },
    ],
    [
      "completed without an external id",
      claimRow({ outcome: "completed" }),
      { externalId: null, outcome: "completed" },
    ],
    [
      "failed_permanently with a code",
      claimRow({ errorCode: "provider_422", outcome: "failed_permanently" }),
      { errorCode: "provider_422", outcome: "failed_permanently" },
    ],
    [
      "failed_permanently without a code",
      claimRow({ outcome: "failed_permanently" }),
      { errorCode: "provider_effect_failed", outcome: "failed_permanently" },
    ],
  ])("maps the %s outcome onto the port", async (_label, row, expected) => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([row]);

    await expect(
      createProviderEffectRepository(execute).claimProviderEffect(claimInput()),
    ).resolves.toEqual(expected);
  });

  it.each([
    [
      "a scope outside the provider-effect family",
      { scope: "role.create_draft" },
    ],
    [
      "a scope with an uppercase provider",
      { scope: "provider_effect:Instantly" },
    ],
    [
      "a key without the version prefix",
      { idempotencyKey: `send|${subjectId}` },
    ],
    [
      "a key whose subject is not a UUID",
      { idempotencyKey: "v1|send_sequence_step|not-a-uuid" },
    ],
    [
      "a key whose effect name is too short",
      { idempotencyKey: `v1|ab|${subjectId}` },
    ],
    ["a blank fingerprint", { requestFingerprint: "   " }],
    [
      "a fingerprint above the SQL cap",
      { requestFingerprint: "x".repeat(513) },
    ],
    ["a lease below thirty seconds", { leaseSeconds: 29 }],
    ["a lease above one hour", { leaseSeconds: 3601 }],
    ["a fractional lease", { leaseSeconds: 300.5 }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<ProviderEffectQueryExecutor>();

    await expectRepositoryError(
      createProviderEffectRepository(execute).claimProviderEffect(
        claimInput(overrides),
      ),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [claimRow({ outcome: "retry_later" })]],
    ["a non-string outcome", [claimRow({ outcome: null })]],
    ["an extra column", [claimRow({ startedAt: now })]],
    ["a missing column", [{ externalId: null, outcome: "claimed" }]],
    ["two rows", [claimRow(), claimRow()]],
    ["no rows", []],
    ["a non-array answer", { outcome: "claimed" }],
    [
      "an external id on a fresh claim",
      [claimRow({ externalId: "external-1" })],
    ],
    [
      "an error code on a completed effect",
      [claimRow({ errorCode: "provider_422", outcome: "completed" })],
    ],
    [
      "a blank external id on a completed effect",
      [claimRow({ externalId: "  ", outcome: "completed" })],
    ],
    [
      "an external id on a failed effect",
      [claimRow({ externalId: "external-1", outcome: "failed_permanently" })],
    ],
    [
      "a free-text error code on a failed effect",
      [
        claimRow({
          errorCode: "Provider said no",
          outcome: "failed_permanently",
        }),
      ],
    ],
  ])("rejects an answer with %s", async (_label, rows) => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue(rows);

    await expectRepositoryError(
      createProviderEffectRepository(execute).claimProviderEffect(claimInput()),
      "invalid_result",
    );
  });

  it("reports a failing query as an outage rather than a bad input", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));

    await expectRepositoryError(
      createProviderEffectRepository(execute).claimProviderEffect(claimInput()),
      "query_failed",
    );
  });

  it("throws the caller's error class when one is supplied", async () => {
    class LaneError extends Error {}
    const execute = vi.fn<ProviderEffectQueryExecutor>();

    await expect(
      createProviderEffectRepository(
        execute,
        () => new LaneError(),
      ).claimProviderEffect(claimInput({ leaseSeconds: 1 })),
    ).rejects.toBeInstanceOf(LaneError);
  });
});

describe("provider effect repository completion", () => {
  it("records the external id and resource type against the held claim", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ completed: true }]);

    await expect(
      createProviderEffectRepository(execute).completeProviderEffect(
        completeInput(),
      ),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain(
      "from private.complete_provider_effect(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      scope,
      idempotencyKey,
      "external-1",
      "sequence_message",
    ]);
  });

  it("passes a null external id through for an empty success body", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ completed: true }]);

    await createProviderEffectRepository(execute).completeProviderEffect(
      completeInput({ externalId: null }),
    );
    expect(execute.mock.calls[0]?.[3]).toBeNull();
  });

  it.each([
    ["a blank external id", { externalId: " " }],
    ["an external id above the SQL cap", { externalId: "x".repeat(201) }],
    ["a resource type with a hyphen", { resourceType: "sequence-message" }],
    ["a resource type starting with a digit", { resourceType: "1message" }],
    ["a malformed key", { idempotencyKey: "v1|send_sequence_step|" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<ProviderEffectQueryExecutor>();

    await expectRepositoryError(
      createProviderEffectRepository(execute).completeProviderEffect(
        completeInput(overrides),
      ),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["a null marker", [{ completed: null }]],
    ["an extra column", [{ completed: true, id: subjectId }]],
  ])("rejects a completion answer with %s", async (_label, rows) => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue(rows);

    await expectRepositoryError(
      createProviderEffectRepository(execute).completeProviderEffect(
        completeInput(),
      ),
      "invalid_result",
    );
  });

  it("reports a refused transition as a failed query", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockRejectedValue(new Error("Provider effect is not processing."));

    await expectRepositoryError(
      createProviderEffectRepository(execute).completeProviderEffect(
        completeInput(),
      ),
      "query_failed",
    );
  });
});

describe("provider effect repository failure and ambiguity", () => {
  it("records a permanent failure code", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ failed: true }]);

    await expect(
      createProviderEffectRepository(execute).failProviderEffect({
        errorCode: "provider_422",
        idempotencyKey,
        now,
        scope,
      }),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain("from private.fail_provider_effect(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      scope,
      idempotencyKey,
      "provider_422",
    ]);
  });

  it.each([
    ["free text", "Provider said no"],
    ["an uppercase code", "PROVIDER_422"],
    ["an empty code", ""],
    ["a code above the SQL cap", "a".repeat(65)],
  ])(
    "refuses %s as an error code before querying",
    async (_label, errorCode) => {
      const execute = vi.fn<ProviderEffectQueryExecutor>();

      await expectRepositoryError(
        createProviderEffectRepository(execute).failProviderEffect({
          errorCode,
          idempotencyKey,
          now,
          scope,
        }),
        "invalid_input",
      );
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("marks a held claim ambiguous with its reason code", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ marked: true }]);

    await expect(
      createProviderEffectRepository(execute).markProviderEffectAmbiguous({
        idempotencyKey,
        now,
        reasonCode: "provider_exposes_no_queryable_resource",
        scope,
      }),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain(
      "from private.mark_provider_effect_ambiguous(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      scope,
      idempotencyKey,
      "provider_exposes_no_queryable_resource",
    ]);
  });

  it("refuses a free-text ambiguity reason before querying", async () => {
    const execute = vi.fn<ProviderEffectQueryExecutor>();

    await expectRepositoryError(
      createProviderEffectRepository(execute).markProviderEffectAmbiguous({
        idempotencyKey,
        now,
        reasonCode: "the provider never answered us",
        scope,
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["failure", "failProviderEffect" as const],
    ["ambiguity", "markProviderEffectAmbiguous" as const],
  ])("rejects a %s answer without the done marker", async (_label, method) => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ marked: false }]);
    const repository = createProviderEffectRepository(execute);

    await expectRepositoryError(
      method === "failProviderEffect"
        ? repository.failProviderEffect({
            errorCode: "provider_422",
            idempotencyKey,
            now,
            scope,
          })
        : repository.markProviderEffectAmbiguous({
            idempotencyKey,
            now,
            reasonCode: "provider_retention_window_elapsed",
            scope,
          }),
      "invalid_result",
    );
  });
});

describe("provider effect repository release", () => {
  it.each([true, false])(
    "accepts a %s release answer as the claim being gone",
    async (released) => {
      const execute = vi
        .fn<ProviderEffectQueryExecutor>()
        .mockResolvedValue([{ released }]);

      await expect(
        createProviderEffectRepository(execute).releaseProviderEffect({
          idempotencyKey,
          scope,
        }),
      ).resolves.toBeUndefined();
      expect(sqlText(execute)).toContain("private.release_provider_effect(");
      expect(execute.mock.calls[0]?.slice(1)).toEqual([scope, idempotencyKey]);
    },
  );

  it("rejects a release answer that is not a boolean", async () => {
    const execute = vi
      .fn<ProviderEffectQueryExecutor>()
      .mockResolvedValue([{ released: "t" }]);

    await expectRepositoryError(
      createProviderEffectRepository(execute).releaseProviderEffect({
        idempotencyKey,
        scope,
      }),
      "invalid_result",
    );
  });

  it("refuses a malformed identity before querying", async () => {
    const execute = vi.fn<ProviderEffectQueryExecutor>();

    await expectRepositoryError(
      createProviderEffectRepository(execute).releaseProviderEffect({
        idempotencyKey: "worker-foundation:role:1",
        scope,
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("providerIdempotencyFor", () => {
  it("presents the store's members under the port's names", async () => {
    const store = {
      claimProviderEffect: vi.fn().mockResolvedValue({ outcome: "claimed" }),
      completeProviderEffect: vi.fn().mockResolvedValue(undefined),
      failProviderEffect: vi.fn().mockResolvedValue(undefined),
      markProviderEffectAmbiguous: vi.fn().mockResolvedValue(undefined),
      releaseProviderEffect: vi.fn().mockResolvedValue(undefined),
    };
    const port = providerIdempotencyFor(store);

    await expect(port.claim(claimInput())).resolves.toEqual({
      outcome: "claimed",
    });
    await port.complete(completeInput());
    await port.fail({ errorCode: "provider_422", idempotencyKey, now, scope });
    await port.markAmbiguous({
      idempotencyKey,
      now,
      reasonCode: "provider_retention_window_elapsed",
      scope,
    });
    await port.release({ idempotencyKey, scope });

    expect(store.claimProviderEffect).toHaveBeenCalledWith(claimInput());
    expect(store.completeProviderEffect).toHaveBeenCalledWith(completeInput());
    expect(store.failProviderEffect).toHaveBeenCalledOnce();
    expect(store.markProviderEffectAmbiguous).toHaveBeenCalledOnce();
    expect(store.releaseProviderEffect).toHaveBeenCalledWith({
      idempotencyKey,
      scope,
    });
    expect(Object.isFrozen(port)).toBe(true);
  });
});
