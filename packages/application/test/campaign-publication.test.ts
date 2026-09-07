import { describe, expect, it } from "vitest";

import {
  campaignPublicationRefusalCodes,
  prepareCampaignPublicationRequest,
  prepareHeyReachExportRequest,
} from "../src/index.js";

const roleId = "11111111-1111-4111-8111-111111111111";
const candidacyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const idempotencyKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("publication request preparation", () => {
  it("validates explicit identifiers without gate booleans, counts or supplied hashes", async () => {
    const input = { roleId, candidacyIds: [candidacyId], idempotencyKey };
    expect(await prepareCampaignPublicationRequest(input)).toEqual({
      ok: true,
      value: {
        request: input,
        selectionHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
    });
    for (const extra of [
      { clientReviewed: true },
      { suppressed: false },
      { count: 1 },
      { selectionHash: "trusted" },
    ])
      expect(
        await prepareCampaignPublicationRequest({ ...input, ...extra }),
      ).toEqual({ ok: false, reason: "invalid_request" });
  });

  it("never admits artifact identity or scope expansion into export preparation", async () => {
    const input = {
      roleId,
      scope: { kind: "member", membershipId: candidacyId },
      idempotencyKey,
    };
    expect(await prepareHeyReachExportRequest(input)).toMatchObject({
      ok: true,
      value: { request: input },
    });
    for (const extra of [
      { artifactId: candidacyId },
      { campaignId: candidacyId },
      { requestHash: "trusted" },
      { emails: ["synthetic@example.com"] },
    ])
      expect(
        await prepareHeyReachExportRequest({ ...input, ...extra }),
      ).toEqual({ ok: false, reason: "invalid_request" });
  });

  it("keeps whole-request refusal codes distinct from per-candidacy exclusions", () => {
    expect(campaignPublicationRefusalCodes).toContain("client_review_required");
    expect(campaignPublicationRefusalCodes).toContain("check_unavailable");
    expect(campaignPublicationRefusalCodes).not.toContain("suppressed");
    expect(campaignPublicationRefusalCodes).not.toContain("already_published");
  });
});
