import { describe, expect, it } from "vitest";

import { campaignBodySanitizer } from "../../src/campaign-copy/ingress.js";

describe("campaign copy ingress entry point", () => {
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
