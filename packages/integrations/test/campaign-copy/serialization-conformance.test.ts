import { describe, expect, it } from "vitest";
import {
  campaignBodyMaximumCharacters,
  campaignCopyConformanceCases,
  campaignLinkHrefForDomain,
  composeSenderClosing,
  sendingCopyConformanceCases,
  sendingCopyConformanceContext,
} from "@provena/domain";
import {
  serializeProviderCampaign,
  type ProviderCampaignCopyInput,
} from "@provena/application";
import { campaignBodySanitizer } from "../../src/campaign-copy/sanitizer.js";

function input(body: string): ProviderCampaignCopyInput {
  return {
    versionId: "source-version",
    roleTitle: sendingCopyConformanceContext.roleTitle,
    sender: { ...sendingCopyConformanceContext, inboxId: "sender-mailbox" },
    steps: [
      {
        id: "one",
        position: 1,
        dayOffset: 0,
        subject: "A role for {first_name}",
        body,
      },
      {
        id: "two",
        position: 2,
        dayOffset: 5,
        subject: null,
        body: "<p>One more thought.</p>",
      },
    ],
  };
}
const serialize = (body: string) =>
  serializeProviderCampaign(input(body), campaignBodySanitizer);

describe("Sending serializer over the real campaign-copy sanitizer", () => {
  it.each(sendingCopyConformanceCases)(
    "agrees with shared model and preview: $name",
    async (fixture) => {
      const sanitized = campaignBodySanitizer.sanitizeBody(fixture.source);
      expect(sanitized.ok).toBe(true);
      if (!sanitized.ok) throw new Error("Conformance source was refused");
      expect(sanitized.model).toEqual(fixture.model);
      const result = await serialize(fixture.source);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.code);
      const closing = "<p>Priya Nair<br />Talent Partner @ Warp &amp; Co</p>";
      expect(result.value.sequences[0].steps[0]?.variants[0].body).toBe(
        fixture.providerBodyWithoutClosing + closing,
      );
      // The product preview supplies its sample first name. Reparse that concrete
      // rendition through the actual sanitizer, proving every text node remains
      // within the existing paragraph/list model and each link remains literal.
      const rendered = campaignBodySanitizer.sanitizeBody(
        (fixture.providerBodyWithoutClosing + closing).replaceAll(
          "{{firstName}}",
          "Sample",
        ),
      );
      expect(rendered.ok).toBe(true);
      if (!rendered.ok) throw new Error("Serialized HTML was not accepted");
      expect(rendered.links).toEqual(sanitized.links);
      expect(rendered.variables).toEqual([]);
    },
  );
  it.each([
    ["bare text", "body_not_canonical"],
    ["<p>Kept.</p>bare text", "body_not_canonical"],
    ["<div>Unsupported wrapper</div>", "body_not_canonical"],
    ["<p>{unknown}</p>", "copy_refused"],
    ["<p>{{firstName}}</p>", "copy_refused"],
    ["<p>{{first_name}}</p>", "unresolved_variable"],
    ["<p>A literal {</p>", "unresolved_variable"],
    ["<p>A literal }</p>", "unresolved_variable"],
    [
      '<p><a href="https://warp.example/{first_name}">Link</a></p>',
      "copy_refused",
    ],
    ['<p><a href="javascript:alert(1)">Link</a></p>', "copy_refused"],
    ['<p><a href="http://warp.example">Link</a></p>', "copy_refused"],
    ["", "copy_refused"],
  ])("refuses unsafe/unreviewed source %s", async (body, code) => {
    expect(await serialize(body)).toMatchObject({
      ok: false,
      code,
      stepNumber: 1,
    });
  });
  it("reuses the existing ingress conformance table without making rejected copy sendable", async () => {
    for (const fixture of campaignCopyConformanceCases) {
      const sanitized = campaignBodySanitizer.sanitizeBody(fixture.source);
      const result = await serialize(fixture.source);
      if (!sanitized.ok)
        expect(result).toMatchObject({ ok: false, code: "copy_refused" });
      else if (fixture.source !== sanitized.html)
        expect(result).toMatchObject({ ok: false, code: "body_not_canonical" });
      else if (result.ok) {
        const body = result.value.sequences[0].steps[0]?.variants[0].body;
        expect(body?.length).toBeLessThanOrEqual(campaignBodyMaximumCharacters);
        expect(body?.startsWith("<p>") || body?.startsWith("<ul>")).toBe(true);
      }
    }
  });
  it("preserves the refreshed Company/JD link targets and mailto while resolving their visible text", async () => {
    const companyHref = campaignLinkHrefForDomain("warp.example");
    expect(companyHref).toBe("https://warp.example");
    const body = `<p><a href="${companyHref}">{company_name}</a> <a href="https://jobs.example/role?id=3&amp;source=brief">{role_title}</a> <a href="mailto:recruiting@warp.example">Email</a></p>`;
    const result = await serialize(body);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    expect(result.value.sequences[0].steps[0]?.variants[0].body).toContain(
      '<a href="https://warp.example">Warp &amp; Co</a>',
    );
    expect(result.value.sequences[0].steps[0]?.variants[0].body).toContain(
      'href="https://jobs.example/role?id=3&amp;source=brief"',
    );
    expect(result.value.sequences[0].steps[0]?.variants[0].body).toContain(
      'href="mailto:recruiting@warp.example"',
    );
  });
  it("escapes resolved facts, appends the composer once and preserves author-written copy", async () => {
    const original = input("<p>{company_name} and {sender_first_name}.</p>");
    const source = {
      ...original,
      sender: {
        ...original.sender,
        firstName: "Priya <A>",
        companyName: "Warp & <Co>",
      },
    };
    const result = await serializeProviderCampaign(
      source,
      campaignBodySanitizer,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.code);
    const body = result.value.sequences[0].steps[0]?.variants[0].body;
    expect(body).toBe(
      "<p>Warp &amp; &lt;Co&gt; and Priya &lt;A&gt;.</p><p>Priya &lt;A&gt; Nair<br />Talent Partner @ Warp &amp; &lt;Co&gt;</p>",
    );
    const composed = composeSenderClosing(sendingCopyConformanceContext);
    expect(composed).toBe("Priya Nair\nTalent Partner @ Warp & Co");
    // Manually typed signatures remain authored copy, visible as duplicates in
    // preview. The serializer adds its one closing rather than editing the body.
    const authored = "<p>Priya Nair</p>";
    const duplicate = await serialize(authored);
    if (!duplicate.ok) throw new Error(duplicate.code);
    expect(duplicate.value.sequences[0].steps[0]?.variants[0].body).toBe(
      authored + "<p>Priya Nair<br />Talent Partner @ Warp &amp; Co</p>",
    );
  });
  it("enforces post-resolution bounds including the composed closing; provider overrides never raise them", async () => {
    const atStoredLimit = `<p>${"a".repeat(campaignBodyMaximumCharacters - 7)}</p>`;
    expect(await serialize(atStoredLimit)).toMatchObject({
      code: "body_too_long",
    });
    expect(
      await serializeProviderCampaign(
        {
          ...input(atStoredLimit),
          providerLimits: {
            bodyMaximumCharacters: 100000,
            subjectMaximumCharacters: 1000,
          },
        },
        campaignBodySanitizer,
      ),
    ).toMatchObject({ code: "body_too_long" });
    const expanded = input(`<p>${"{role_title}".repeat(200)}</p>`);
    expect(
      await serializeProviderCampaign(
        { ...expanded, roleTitle: "R".repeat(100) },
        campaignBodySanitizer,
      ),
    ).toMatchObject({ code: "body_too_long" });
    const subject = input("<p>Body.</p>");
    expect(
      await serializeProviderCampaign(
        {
          ...subject,
          roleTitle: "R".repeat(200),
          steps: subject.steps.map((step) =>
            step.position === 1
              ? { ...step, subject: "{role_title} for you" }
              : step,
          ),
        },
        campaignBodySanitizer,
      ),
    ).toMatchObject({ code: "subject_too_long" });
  });
  it.each([
    "Hi {unregistered}",
    "Hi {",
    "Hi }",
    "Hi {{first_name}}",
    "Hi\r\nBcc: nobody",
  ])("refuses unsafe subject %j", async (subject) => {
    const source = input("<p>Body.</p>");
    expect(
      await serializeProviderCampaign(
        {
          ...source,
          steps: source.steps.map((step) =>
            step.position === 1 ? { ...step, subject } : step,
          ),
        },
        campaignBodySanitizer,
      ),
    ).toMatchObject({ code: "unresolved_variable" });
  });
});
