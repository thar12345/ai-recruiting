import { describe, expect, it, vi } from "vitest";

import {
  publicJobDescriptionResolutionFailure,
  resolvePublicJobDescription,
  type PublicJobDescriptionResolverPort,
} from "../src/index.js";

const input = Object.freeze({
  correlationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  sourceUrl: "https://jobs.lever.co/acme/example-role",
});

describe("public JD resolution application boundary", () => {
  it("returns the resolver's frozen normalized success", async () => {
    const value = Object.freeze({
      canonicalSourceUrl: input.sourceUrl,
      contentChecksum:
        "22af645d1859cb5ca6da0c484f1f37ea5958d4ebf9bde572f28b149277967273",
      contentClassification: "untrusted_public_job_description" as const,
      extractorVersion: "jd-extraction-v1" as const,
      retrievedAt: "2026-08-30T14:00:00.000Z",
      sourceFamily: "lever" as const,
      sourceKind: "plain_text" as const,
      text: "Staff Engineer",
    });
    const result = Object.freeze({ ok: true as const, value });
    const resolver: PublicJobDescriptionResolverPort = {
      resolve: vi.fn().mockResolvedValue(result),
    };

    await expect(resolvePublicJobDescription(resolver, input)).resolves.toBe(
      result,
    );
  });

  it("maps an unexpected adapter exception without exposing its message or URL", async () => {
    const privateMarker = "private-body-marker";
    const resolver: PublicJobDescriptionResolverPort = {
      resolve: vi.fn().mockRejectedValue(new Error(privateMarker)),
    };

    const result = await resolvePublicJobDescription(resolver, input);

    expect(result).toEqual({
      error: {
        code: "extraction_failed",
        correlationId: input.correlationId,
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(privateMarker);
    expect(JSON.stringify(result)).not.toContain(input.sourceUrl);
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) expect(Object.isFrozen(result.error)).toBe(true);
  });

  it("constructs only the safe failure fields", () => {
    const result = publicJobDescriptionResolutionFailure(
      "blocked_destination",
      input.correlationId,
    );

    expect(result).toEqual({
      error: {
        code: "blocked_destination",
        correlationId: input.correlationId,
        kind: "job_description_resolution_failed",
      },
      ok: false,
    });
    expect(Object.isFrozen(result)).toBe(true);
  });
});
