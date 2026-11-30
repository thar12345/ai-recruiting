import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildLinkedInStageSpecification,
  renderLinkedInStageProviderText,
  type LinkedInStageSpecificationInputs,
} from "../src/linkedin-stage-preparation.ts";

const inputs: LinkedInStageSpecificationInputs = {
  workspaceId: "123",
  providerAccountId: "456",
  stage: "invite",
  campaignName: "campaign",
  externalReference: "00000000-0000-4000-8000-000000000001",
  connectionNote: "Hi {first_name}, {sender_first_name} from {company_name}.",
  recruitingMessage: "Our {role_title} role. {sender_title}",
  senderFirstName: "Synthetic",
  senderTitle: "Manager",
  roleTitle: "Engineer",
  companyName: "Example",
};

describe("shared LinkedIn stage specification", () => {
  it("renders the reviewed stage copy and the full provider specification", () => {
    const text = renderLinkedInStageProviderText(inputs);
    expect(text).toBe("Hi {FIRST_NAME}, Synthetic from Example.");
    expect(buildLinkedInStageSpecification(inputs, text!, "111")).toEqual({
      workspaceId: "123",
      name: "campaign",
      listId: "111",
      senderAccountId: "456",
      stage: "invite",
      externalReference: inputs.externalReference,
      providerText: text,
      exclusions: {
        excludeContactedFromOtherCampaigns: true,
        excludeHasOtherAccConversations: true,
        excludeContactedFromSenderInOtherCampaign: true,
        excludeFromLeadBlacklist: true,
        excludeFromCompanyBlacklist: true,
        excludeListId: null,
      },
    });
    expect(
      renderLinkedInStageProviderText({ ...inputs, stage: "message" }),
    ).toBe("Our Engineer role. Manager");
    expect(buildLinkedInStageSpecification(inputs, text!, null)).toBeNull();
  });

  it("refuses unbuildable copy", () => {
    expect(
      renderLinkedInStageProviderText({ ...inputs, senderFirstName: null }),
    ).toBeNull();
    expect(
      renderLinkedInStageProviderText({ ...inputs, companyName: "{x}" }),
    ).toBeNull();
    expect(
      renderLinkedInStageProviderText({
        ...inputs,
        connectionNote: "Hi <b>there</b>",
      }),
    ).toBeNull();
    expect(
      renderLinkedInStageProviderText({
        ...inputs,
        connectionNote: "x".repeat(301),
      }),
    ).toBeNull();
  });
});

describe("Resume is never automatic", () => {
  it("keeps account reconciliation code free of any Resume path", async () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const sources = [
      `${root}packages/application/src/reconcile-linkedin-accounts.ts`,
      `${root}apps/workflows/src/inngest/reconcile-provider.ts`,
      `${root}apps/workflows/src/lib/heyreach-account-health.ts`,
      `${root}apps/workflows/src/lib/heyreach-controls.ts`,
      `${root}apps/workflows/src/inngest/process-linkedin-controls.ts`,
    ];
    for (const source of sources) {
      const text = await readFile(source, "utf8");
      expect(text, source).not.toMatch(
        /resumeLinkedInRole|resume_linkedin_role/u,
      );
    }
    const workflowFiles = await readdir(`${root}apps/workflows/src`, {
      recursive: true,
    });
    for (const file of workflowFiles.filter(
      (name) => /\.ts$/u.test(name) && !/\.test\.ts$/u.test(name),
    )) {
      const text = await readFile(`${root}apps/workflows/src/${file}`, "utf8");
      expect(text, file).not.toMatch(
        /resumeLinkedInRole|resume_linkedin_role/u,
      );
    }
  });
});
