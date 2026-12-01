import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { autonomousSourcingPersonaTextMentionsProtectedAttribute } from "@provena/contracts";
import type {
  AutonomousSourcingBrief,
  AutonomousSourcingBriefInputs,
} from "@provena/domain";

import {
  checkAutonomousSourcingBriefChange,
  loadAutonomousSourcingBrief,
  snapshotAutonomousSourcingBrief,
  type AutonomousSourcingBriefInputsResult,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
  type ReadAutonomousSourcingBriefSnapshotResult,
  type SaveAutonomousSourcingBriefSnapshotResult,
} from "../src/index.ts";

/**
 * Read at runtime, as the integrations tests read this package's vectors: a static import across
 * packages would cross the boundary dependency-cruiser enforces, and the file is a test vector,
 * not a public export of `@provena/domain`.
 */
const vectorsPath = fileURLToPath(
  new URL(
    "../../domain/src/autonomous-sourcing/brief.vectors.json",
    import.meta.url,
  ),
);
type Vectors = {
  builds: ReadonlyArray<{
    expected: Record<string, unknown> & { outcome: string };
    inputs: AutonomousSourcingBriefInputs;
    name: string;
    protectedTexts: string[];
  }>;
  fingerprints: ReadonlyArray<{ expected: string }>;
};
const vectors: Vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));

const readyVector = vectors.builds[0];
if (readyVector === undefined) throw new Error("missing ready vector");
const roleId = readyVector.inputs.role.id;
const briefId = "55555555-5555-4555-8555-555555555555";

type InputsDraft = {
  -readonly [
    Key in keyof AutonomousSourcingBriefInputs
  ]: AutonomousSourcingBriefInputs[Key];
};

function draftOf(inputs: AutonomousSourcingBriefInputs): InputsDraft {
  return structuredClone(inputs);
}

function sourceOf(
  inputs: AutonomousSourcingBriefInputs | null,
): AutonomousSourcingBriefSource & {
  loadAutonomousSourcingBriefInputs: ReturnType<typeof vi.fn>;
} {
  const result: AutonomousSourcingBriefInputsResult =
    inputs === null
      ? { outcome: "role_not_found" }
      : { inputs: structuredClone(inputs), outcome: "loaded" };
  return {
    loadAutonomousSourcingBriefInputs: vi.fn(async () => result),
  };
}

function storeOf(
  save: SaveAutonomousSourcingBriefSnapshotResult,
  read: ReadAutonomousSourcingBriefSnapshotResult = { outcome: "not_found" },
): AutonomousSourcingBriefSnapshotStore & {
  readAutonomousSourcingBriefSnapshot: ReturnType<typeof vi.fn>;
  saveAutonomousSourcingBriefSnapshot: ReturnType<typeof vi.fn>;
} {
  return {
    readAutonomousSourcingBriefSnapshot: vi.fn(async () => read),
    saveAutonomousSourcingBriefSnapshot: vi.fn(async () => save),
  };
}

function snapshotOf(
  fingerprint: string,
): ReadAutonomousSourcingBriefSnapshotResult {
  return {
    brief: readyVector?.expected.brief as AutonomousSourcingBrief,
    briefId,
    createdAt: new Date("2026-11-29T00:00:00.000Z"),
    fingerprint,
    outcome: "loaded",
    roleId,
    source: {
      clientStageLockVersion: 3,
      companyBrainVersionId: "44444444-4444-4444-8444-444444444444",
      kind: "role_brain",
      roleBrainVersionId: "33333333-3333-4333-8333-333333333333",
    },
  };
}

function itemTexts(inputs: AutonomousSourcingBriefInputs): string[] {
  return [
    inputs.role.title,
    ...inputs.roleBrain.items.map((item) => item.text),
    ...(inputs.companyBrain?.items.map((item) => item.text) ?? []),
  ];
}

describe("the brief vectors and the real screen", () => {
  it("flags exactly the texts each vector names as protected", () => {
    for (const entry of vectors.builds) {
      for (const text of itemTexts(entry.inputs)) {
        const trimmed = text.trim();
        if (trimmed === "") continue;
        expect(
          autonomousSourcingPersonaTextMentionsProtectedAttribute(trimmed),
          `${entry.name}: ${trimmed}`,
        ).toBe(entry.protectedTexts.includes(trimmed));
      }
    }
  });
});

describe("loadAutonomousSourcingBrief", () => {
  it("answers every vector the way the domain builder does, with the real screen", async () => {
    for (const entry of vectors.builds) {
      const source = sourceOf(entry.inputs);
      const result = await loadAutonomousSourcingBrief(source, roleId);
      expect(source.loadAutonomousSourcingBriefInputs).toHaveBeenCalledTimes(1);
      expect(source.loadAutonomousSourcingBriefInputs).toHaveBeenCalledWith(
        roleId,
      );
      if (entry.expected.outcome === "ready") {
        expect(result).toMatchObject({
          brief: entry.expected.brief,
          outcome: "ready",
          screening: entry.expected.screening,
          source: entry.expected.source,
        });
        if (result.outcome === "ready") {
          expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
        }
      } else {
        expect(result).toEqual(entry.expected);
      }
    }
  });

  it("answers ready with the mapped sections, consecutive ids and the pinned fingerprint", async () => {
    const result = await loadAutonomousSourcingBrief(
      sourceOf(readyVector.inputs),
      roleId,
    );
    if (result.outcome !== "ready") throw new Error("expected ready");
    expect(result.brief.mustHaves.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(result.brief.niceToHaves.map((item) => item.id)).toEqual(["n1"]);
    expect(result.brief.antiPatterns.map((item) => item.id)).toEqual(["a1"]);
    expect(result.fingerprint).toBe(vectors.fingerprints[0]?.expected);
  });

  it("names a missing part by its engine code", async () => {
    const inputs = draftOf(readyVector.inputs);
    inputs.companyBrain = null;
    expect(await loadAutonomousSourcingBrief(sourceOf(inputs), roleId)).toEqual(
      { missing: ["company_brain_missing"], outcome: "not_ready" },
    );
  });

  it("answers role_not_found without building", async () => {
    expect(await loadAutonomousSourcingBrief(sourceOf(null), roleId)).toEqual({
      outcome: "role_not_found",
    });
  });

  it("does not catch a source failure", async () => {
    const source = {
      loadAutonomousSourcingBriefInputs: vi.fn(async () => {
        throw new Error("source down");
      }),
    };
    await expect(loadAutonomousSourcingBrief(source, roleId)).rejects.toThrow(
      "source down",
    );
  });
});

describe("snapshotAutonomousSourcingBrief", () => {
  it("saves a ready brief with its fingerprint, screening counts and source", async () => {
    const source = sourceOf(readyVector.inputs);
    const store = storeOf({
      briefId,
      fingerprint: "a".repeat(64),
      outcome: "saved",
    });
    const result = await snapshotAutonomousSourcingBrief(
      { source, store },
      roleId,
    );
    expect(result).toMatchObject({
      briefId,
      fingerprint: "a".repeat(64),
      outcome: "saved",
    });
    expect(store.saveAutonomousSourcingBriefSnapshot).toHaveBeenCalledTimes(1);
    expect(store.saveAutonomousSourcingBriefSnapshot).toHaveBeenCalledWith({
      brief: readyVector.expected.brief,
      fingerprint: vectors.fingerprints[0]?.expected,
      roleId,
      screening: readyVector.expected.screening,
      source: readyVector.expected.source,
    });
  });

  it.each(["saved", "existing"] as const)(
    "passes %s through",
    async (outcome) => {
      const store = storeOf({ briefId, fingerprint: "b".repeat(64), outcome });
      const result = await snapshotAutonomousSourcingBrief(
        { source: sourceOf(readyVector.inputs), store },
        roleId,
      );
      expect(result.outcome).toBe(outcome);
    },
  );

  it.each([
    "sources_changed",
    "role_not_found",
    "fingerprint_conflict",
    "invalid_request",
  ] as const)("passes the store's %s through", async (outcome) => {
    const store = storeOf({ outcome });
    expect(
      await snapshotAutonomousSourcingBrief(
        { source: sourceOf(readyVector.inputs), store },
        roleId,
      ),
    ).toEqual({ outcome });
    expect(store.saveAutonomousSourcingBriefSnapshot).toHaveBeenCalledTimes(1);
  });

  it("never calls the store for a brief that is not ready", async () => {
    const inputs = draftOf(readyVector.inputs);
    inputs.clientStage = null;
    const source = sourceOf(inputs);
    const store = storeOf({
      briefId,
      fingerprint: "c".repeat(64),
      outcome: "saved",
    });
    expect(
      await snapshotAutonomousSourcingBrief({ source, store }, roleId),
    ).toEqual({ missing: ["client_stage_unknown"], outcome: "not_ready" });
    expect(source.loadAutonomousSourcingBriefInputs).toHaveBeenCalledTimes(1);
    expect(store.saveAutonomousSourcingBriefSnapshot).not.toHaveBeenCalled();
  });

  it("never calls the store for an unknown Role", async () => {
    const store = storeOf({
      briefId,
      fingerprint: "c".repeat(64),
      outcome: "saved",
    });
    expect(
      await snapshotAutonomousSourcingBrief(
        { source: sourceOf(null), store },
        roleId,
      ),
    ).toEqual({ outcome: "role_not_found" });
    expect(store.saveAutonomousSourcingBriefSnapshot).not.toHaveBeenCalled();
  });

  it("does not retry a failing store", async () => {
    const store = storeOf({
      briefId,
      fingerprint: "c".repeat(64),
      outcome: "saved",
    });
    store.saveAutonomousSourcingBriefSnapshot.mockRejectedValueOnce(
      new Error("store down"),
    );
    await expect(
      snapshotAutonomousSourcingBrief(
        { source: sourceOf(readyVector.inputs), store },
        roleId,
      ),
    ).rejects.toThrow("store down");
    expect(store.saveAutonomousSourcingBriefSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe("checkAutonomousSourcingBriefChange", () => {
  const query = { briefId, roleId };

  it("is unchanged for equal content", async () => {
    const fingerprint = vectors.fingerprints[0]?.expected ?? "";
    const store = storeOf(
      { briefId, fingerprint, outcome: "existing" },
      snapshotOf(fingerprint),
    );
    expect(
      await checkAutonomousSourcingBriefChange(
        { source: sourceOf(readyVector.inputs), store },
        query,
      ),
    ).toEqual({
      currentFingerprint: fingerprint,
      outcome: "unchanged",
      snapshotFingerprint: fingerprint,
    });
    expect(store.readAutonomousSourcingBriefSnapshot).toHaveBeenCalledWith(
      query,
    );
    expect(store.saveAutonomousSourcingBriefSnapshot).not.toHaveBeenCalled();
  });

  it("is changed after a must-have changes", async () => {
    const fingerprint = vectors.fingerprints[0]?.expected ?? "";
    const inputs = draftOf(readyVector.inputs);
    const first = inputs.roleBrain.items.find(
      (item) => item.section === "must_have",
    );
    if (first === undefined) throw new Error("missing must-have");
    (first as { text: string }).text = "Closed enterprise deals above 500k";
    const store = storeOf(
      { briefId, fingerprint, outcome: "existing" },
      snapshotOf(fingerprint),
    );
    const result = await checkAutonomousSourcingBriefChange(
      { source: sourceOf(inputs), store },
      query,
    );
    expect(result.outcome).toBe("changed");
    if (result.outcome === "changed") {
      expect(result.snapshotFingerprint).toBe(fingerprint);
      expect(result.currentFingerprint).not.toBe(fingerprint);
    }
  });

  it("answers snapshot_not_found without reading the source", async () => {
    const source = sourceOf(readyVector.inputs);
    const store = storeOf({
      briefId,
      fingerprint: "a".repeat(64),
      outcome: "saved",
    });
    expect(
      await checkAutonomousSourcingBriefChange({ source, store }, query),
    ).toEqual({ outcome: "snapshot_not_found" });
    expect(source.loadAutonomousSourcingBriefInputs).not.toHaveBeenCalled();
  });

  it("answers not_ready when the Role cannot be built now", async () => {
    const inputs = draftOf(readyVector.inputs);
    inputs.roleBrain = {
      items: [],
      seniorityBand: null,
      state: "not_approved",
      versionId: inputs.roleBrain.versionId,
    };
    const store = storeOf(
      { briefId, fingerprint: "a".repeat(64), outcome: "saved" },
      snapshotOf("a".repeat(64)),
    );
    expect(
      await checkAutonomousSourcingBriefChange(
        { source: sourceOf(inputs), store },
        query,
      ),
    ).toEqual({ missing: ["role_brain_not_approved"], outcome: "not_ready" });
  });

  it("answers role_not_found for an unknown Role", async () => {
    const store = storeOf(
      { briefId, fingerprint: "a".repeat(64), outcome: "saved" },
      snapshotOf("a".repeat(64)),
    );
    expect(
      await checkAutonomousSourcingBriefChange(
        { source: sourceOf(null), store },
        query,
      ),
    ).toEqual({ outcome: "role_not_found" });
  });
});
