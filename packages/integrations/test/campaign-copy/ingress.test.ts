import { describe, expect, it } from "vitest";
import { groundCampaignCopyDraft } from "@provena/domain";

import { campaignBodySanitizer } from "../../src/campaign-copy/ingress.js";

describe("campaign copy ingress entry point", () => {
  it("keeps manual source intact while machine grounding refuses the same duplicate closing", () => {
    const body =
      "<p>Would you like to talk?</p><p>Best,<br />Alex Morgan<br />Head of Talent at Warp</p>";
    const result = campaignBodySanitizer.sanitizeBody(body);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Synthetic copy must sanitize");
    expect(result.html).toBe(body);
    expect(
      groundCampaignCopyDraft(
        [
          {
            model: result.model,
            links: result.links,
            subject: null,
            stepNumber: 1,
          },
        ],
        {
          antiPatterns: [],
          companyDomain: null,
          jobDescriptionSourceUrl: null,
          knownText: ["Warp", "Alex Morgan -- Head of Talent"],
          salaryBand: [],
          senderNames: ["Alex Morgan"],
        },
      ),
    ).toMatchObject({
      ok: false,
      violations: [{ code: "sender_signature_in_body" }],
    });
  });
  it("exposes the sanitizer port the web deployable imports", () => {
    const result = campaignBodySanitizer.sanitizeBody(
      "<div>Hi <b>Ada</b></div>",
    );
    expect(result).toStrictEqual({
      html: "<p>Hi Ada</p>",
      links: [],
      model: [
        { children: [{ kind: "text", text: "Hi Ada" }], kind: "paragraph" },
      ],
      ok: true,
      variables: [],
    });
  });
});
