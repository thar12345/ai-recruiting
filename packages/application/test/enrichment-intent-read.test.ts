import { describe, expect, it } from "vitest";
import {
  parseListEnrichmentWorkQuery,
  parseListEnrichmentWorkResult,
  parseLoadEnrichmentIntentQuery,
  parseLoadEnrichmentIntentResult,
} from "../src/index.ts";
import { ids, initialIntent } from "./enrichment-work-support.ts";

const target = {
  kind: "child",
  workItemId: ids.work,
  membershipId: ids.membership,
  generation: 0,
  requestOutboxId: ids.outbox,
};
const page = {
  outcome: "available",
  batchId: ids.batch,
  generation: 0,
  requestOutboxId: ids.outbox,
  items: [target],
  nextWorkItemId: ids.work,
};
const canonicalId = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const mixedCaseId = "Abcdefab-cdef-4abc-8def-abcdefabcdef";

describe("canonical enrichment intent and bounded work enumeration", () => {
  it("requires canonical lowercase input IDs and page cursors", () => {
    expect(
      parseLoadEnrichmentIntentQuery({
        batchId: canonicalId,
        requestOutboxId: ids.outbox,
      }),
    ).not.toBeNull();
    expect(
      parseLoadEnrichmentIntentQuery({
        batchId: mixedCaseId,
        requestOutboxId: ids.outbox,
      }),
    ).toBeNull();
    expect(
      parseLoadEnrichmentIntentQuery({
        batchId: ids.batch,
        requestOutboxId: mixedCaseId,
      }),
    ).toBeNull();
    expect(
      parseListEnrichmentWorkQuery({
        batchId: ids.batch,
        requestOutboxId: ids.outbox,
        generation: 0,
        afterWorkItemId: mixedCaseId,
        limit: 100,
      }),
    ).toBeNull();
  });
  it("refuses case-variant duplicate UUIDs before page comparison", () => {
    expect(
      parseListEnrichmentWorkResult({
        ...page,
        items: [
          { ...target, workItemId: mixedCaseId },
          { ...target, workItemId: canonicalId, membershipId: ids.role },
        ],
        nextWorkItemId: canonicalId,
      }),
    ).toBeNull();
    expect(
      parseListEnrichmentWorkResult({
        ...page,
        items: [{ ...target, workItemId: canonicalId }],
        nextWorkItemId: mixedCaseId,
      }),
    ).toBeNull();
  });
  it.each(["companyId", "roleId", "correlationId"])(
    "requires a lowercase canonical envelope %s",
    (key) => {
      expect(
        parseLoadEnrichmentIntentResult({
          outcome: "available",
          intent: {
            ...initialIntent(),
            envelope: { ...initialIntent().envelope, [key]: mixedCaseId },
          },
        }),
      ).toBeNull();
    },
  );
  it("loads generation from the persisted association, not a caller field", () => {
    const query = { batchId: ids.batch, requestOutboxId: ids.outbox };
    expect(parseLoadEnrichmentIntentQuery(query)).toEqual(query);
    expect(
      parseLoadEnrichmentIntentQuery({ ...query, generation: 1 }),
    ).toBeNull();
    const result = { outcome: "available", intent: initialIntent() };
    expect(parseLoadEnrichmentIntentResult(result)).toEqual(result);
    expect(
      parseLoadEnrichmentIntentResult({
        ...result,
        intent: { ...initialIntent(), aggregateId: ids.role },
      }),
    ).toBeNull();
  });
  it.each(["unavailable", "not_found", "stale_generation"])(
    "keeps %s content-free",
    (outcome) => {
      expect(parseLoadEnrichmentIntentResult({ outcome })).toEqual({ outcome });
      expect(parseListEnrichmentWorkResult({ outcome })).toEqual({ outcome });
      expect(
        parseLoadEnrichmentIntentResult({ outcome, intent: initialIntent() }),
      ).toBeNull();
      expect(parseListEnrichmentWorkResult({ outcome, items: [] })).toBeNull();
    },
  );
  it.each([0, 101, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "refuses unbounded enumeration limit %s",
    (limit) => {
      expect(
        parseListEnrichmentWorkQuery({
          batchId: ids.batch,
          requestOutboxId: ids.outbox,
          generation: 0,
          afterWorkItemId: null,
          limit,
        }),
      ).toBeNull();
    },
  );
  it("accepts a keyset page and an explicit empty completed page", () => {
    const query = {
      batchId: ids.batch,
      requestOutboxId: ids.outbox,
      generation: 0,
      afterWorkItemId: null,
      limit: 100,
    };
    expect(parseListEnrichmentWorkQuery(query)).toEqual(query);
    expect(parseListEnrichmentWorkResult(page)).toEqual(page);
    const empty = { ...page, items: [], nextWorkItemId: null };
    expect(parseListEnrichmentWorkResult(empty)).toEqual(empty);
  });
  it.each([
    { ...page, items: [target, target] },
    { ...page, items: [{ ...target, generation: 1 }] },
    { ...page, items: [{ ...target, requestOutboxId: ids.role }] },
    {
      ...page,
      items: [{ ...target, profileUrl: "https://www.linkedin.com/in/private" }],
    },
    { ...page, items: [], nextWorkItemId: ids.work },
    { ...page, nextWorkItemId: ids.role },
    { ...page, items: [{ ...target, workItemId: ids.token }, target] },
    {
      ...page,
      items: [target, { ...target, workItemId: ids.token }],
      nextWorkItemId: ids.token,
    },
  ])("rejects a mixed, repeated, unordered or leaking page %#", (result) => {
    expect(parseListEnrichmentWorkResult(result)).toBeNull();
  });
});
