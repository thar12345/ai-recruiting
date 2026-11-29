import { mcpSyncPromptText } from "@provena/contracts";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, syntheticMemberDisplayName, test } from "./authenticated-test";
import {
  createClientConnectCompany,
  createClientConnectInvitationFixture,
  expireClientConnectInvitationFixture,
  readClientConnectInvitation,
  revokeClientConnectInvitationFixture,
} from "./client-connect-fixture";
import { waitForLandmark } from "./landmarks";

const copy = englishMessages.Product.ClientConnect;
const connectorAddress = "http://127.0.0.1:3001/mcp";

function format(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{${key}}`, value),
    template,
  );
}

for (const width of [1440, 320]) {
  test.describe(`client connect link at ${width}px`, () => {
    test(`a client with no session opens a valid private connect link at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createClientConnectInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId, contactName: "Cam Client" },
      );
      await expect(
        readClientConnectInvitation(invitation.invitationId),
      ).resolves.toMatchObject({ status: "pending", openedAt: null });

      const context = await browser.newContext({
        ...(baseURL === undefined ? {} : { baseURL }),
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
        permissions: ["clipboard-read", "clipboard-write"],
      });
      try {
        const page = await context.newPage();
        const response = await page.goto(invitation.path);
        expect(response?.status()).toBe(200);
        expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
        expect(response?.headers()["cache-control"]).toContain("no-store");
        expect(response?.headers()["x-robots-tag"]).toContain("noindex");
        expect(new URL(page.url()).pathname).toBe(invitation.path);

        const main = await waitForLandmark(page.getByRole("main"));
        await expect(
          main.getByRole("heading", { level: 1, name: copy.title }),
        ).toBeVisible();
        await expect(main.getByText("Hello Cam Client,")).toBeVisible();
        await expect(
          main.getByText(
            format(copy.invitedBy, {
              member: syntheticMemberDisplayName,
              company: company.name,
            }),
          ),
        ).toBeVisible();
        for (const ask of Object.values(copy.asks))
          await expect(main.getByText(ask)).toBeVisible();
        await expect(main.getByLabel(copy.connectorLabel)).toHaveValue(
          connectorAddress,
        );
        await expect(
          main.getByRole("button", { name: copy.addToClaude }),
        ).toBeVisible();
        await expect(
          main.getByText(
            format(copy.noEmail, { member: syntheticMemberDisplayName }),
          ),
        ).toBeVisible();
        await expect(main.getByText(copy.noLogin)).toBeVisible();

        const cookie = (await context.cookies()).find(
          ({ name }) => name === "provena_client_connect",
        );
        expect(cookie).toMatchObject({
          httpOnly: true,
          sameSite: "Lax",
          path: "/connect/mcp",
          value: invitation.token,
        });
        expect(
          await page.evaluate(() => document.cookie),
          "the binding cookie is not readable by page script",
        ).not.toContain("provena_client_connect");

        const opened = await readClientConnectInvitation(
          invitation.invitationId,
        );
        expect(opened).toMatchObject({ status: "opened", lockVersion: 1 });
        expect(opened.openedAt).not.toBeNull();

        await page.reload();
        await expect(
          (await waitForLandmark(page.getByRole("main"))).getByRole("heading", {
            level: 1,
            name: copy.title,
          }),
        ).toBeVisible();
        await expect(
          readClientConnectInvitation(invitation.invitationId),
        ).resolves.toEqual(opened);

        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);

        await main.getByRole("button", { name: copy.addToClaude }).click();
        await expect(
          main
            .getByRole("region", { name: copy.connectorTitle })
            .getByRole("status"),
        ).toContainText(copy.copied);
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
          connectorAddress,
        );

        const sync = main.getByRole("region", { name: copy.syncTitle });
        await expect(sync.getByText(copy.syncDescription)).toBeVisible();
        await expect(sync.getByLabel(copy.syncPromptLabel)).toHaveValue(
          mcpSyncPromptText,
        );
        await sync
          .getByRole("button", { name: copy.copySyncPrompt })
          .scrollIntoViewIfNeeded();
        await sync.getByRole("button", { name: copy.copySyncPrompt }).click();
        await expect(sync.getByRole("status")).toContainText(
          copy.syncPromptCopied,
        );
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
          mcpSyncPromptText,
        );
        const afterCopy = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(afterCopy).toBeLessThanOrEqual(0);

        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `client-connect-axe-${width}`,
        });
        await testInfo.attach(`client-connect-valid-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      } finally {
        await context.close();
      }
    });

    test(`an expired, revoked or tampered connect link fails closed at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const expired = await createClientConnectInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      await expireClientConnectInvitationFixture(expired.invitationId);
      const revoked = await createClientConnectInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      await revokeClientConnectInvitationFixture(
        syntheticSession.ids,
        revoked.invitationId,
      );
      const live = await createClientConnectInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const lastCharacter = live.token.slice(-1);
      const tampered = `${live.token.slice(0, -1)}${lastCharacter === "A" ? "B" : "A"}`;
      const before = await Promise.all(
        [expired, revoked, live].map((item) =>
          readClientConnectInvitation(item.invitationId),
        ),
      );

      const context = await browser.newContext({
        ...(baseURL === undefined ? {} : { baseURL }),
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        for (const [label, path] of [
          ["expired", expired.path],
          ["revoked", revoked.path],
          ["tampered", `/connect/mcp/${tampered}`],
        ] as const) {
          const page = await context.newPage();
          const response = await page.goto(path);
          expect(response?.status(), label).toBe(200);
          expect(response?.headers()["referrer-policy"], label).toBe(
            "no-referrer",
          );
          expect(response?.headers()["cache-control"], label).toContain(
            "no-store",
          );
          const main = await waitForLandmark(page.getByRole("main"));
          await expect(
            main.getByRole("heading", {
              level: 1,
              name: copy.unavailableTitle,
            }),
            label,
          ).toBeVisible();
          await expect(
            main.getByText(copy.unavailableDescription),
          ).toBeVisible();
          const text = (await page.locator("body").innerText()).toLowerCase();
          expect(text, label).not.toContain(company.name.toLowerCase());
          expect(text, label).not.toContain(
            syntheticMemberDisplayName.toLowerCase(),
          );
          await expect(main.getByLabel(copy.connectorLabel)).toHaveCount(0);
          await expectNoAccessibilityViolations({
            page,
            testInfo,
            attachmentName: `client-connect-${label}-axe-${width}`,
          });
          await testInfo.attach(`client-connect-${label}-${width}`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          });
          await page.close();
        }
      } finally {
        await context.close();
      }

      const after = await Promise.all(
        [expired, revoked, live].map((item) =>
          readClientConnectInvitation(item.invitationId),
        ),
      );
      expect(after, "a dead or guessed link writes nothing").toEqual(before);
    });
  });
}
