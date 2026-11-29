import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, syntheticMemberDisplayName, test } from "./authenticated-test";
import {
  beginConsentAuthorizationFixture,
  consentIssuer,
  createConsentInvitationFixture,
  expireConsentHandleFixture,
  readCompaniesNamed,
  readConsentFixtureState,
} from "./client-connect-consent-fixture";
import {
  createClientConnectCompany,
  expireClientConnectInvitationFixture,
} from "./client-connect-fixture";
import { waitForLandmark } from "./landmarks";

const copy = englishMessages.Product.ClientConnect.consent;
const callbackPattern = /^http:\/\/127\.0\.0\.1:59999\/callback(\?|$)/u;

function format(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{${key}}`, value),
    template,
  );
}

type Session = Readonly<{
  context: BrowserContext;
  page: Page;
  callbacks: string[];
  hosts: Set<string>;
}>;

/**
 * A browser with no Member session. The callback address is answered locally,
 * so the redirect can be read without anything leaving the machine, and every
 * host the page talks to is recorded.
 */
async function openBrowser(
  browser: Browser,
  baseURL: string | undefined,
  width: number,
): Promise<Session> {
  const context = await browser.newContext({
    ...(baseURL === undefined ? {} : { baseURL }),
    viewport: { width, height: 1000 },
    reducedMotion: "reduce",
  });
  const callbacks: string[] = [];
  await context.route(callbackPattern, (route) => {
    callbacks.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "text/plain",
      body: "callback reached",
    });
  });
  const page = await context.newPage();
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).host));
  return { context, page, callbacks, hosts };
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function fillIdentity(page: Page, title = "Head of People") {
  await page.getByLabel(copy.titleLabel).fill(title);
}

for (const width of [1440, 320]) {
  test.describe(`client connect consent at ${width}px`, () => {
    test(`allows an existing Company with the keyboard alone at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo: TestInfo) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
        { contactName: "Cam Client" },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks, hosts } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        const response = await page.goto(authorization.path);
        expect(response?.status()).toBe(200);
        expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
        expect(response?.headers()["cache-control"]).toContain("no-store");
        expect(response?.headers()["x-robots-tag"]).toContain("noindex");
        expect(response?.headers()["set-cookie"]).toBeUndefined();

        const main = await waitForLandmark(page.getByRole("main"));
        await expect(
          main.getByRole("heading", {
            level: 1,
            name: copy.titleDevice,
          }),
        ).toBeVisible();
        await expect(
          main.getByText(
            format(copy.invitedBy, {
              member: syntheticMemberDisplayName,
              company: company.name,
            }),
          ),
        ).toBeVisible();
        await expect(main.getByLabel(copy.emailLabel)).toHaveValue(
          invitation.contactEmail,
        );
        await expect(main.getByLabel(copy.emailLabel)).not.toBeEditable();
        await expect(main.getByLabel(copy.nameLabel)).toHaveValue("Cam Client");
        await expect(main.getByLabel(copy.companyExistingLabel)).toHaveValue(
          company.name,
        );
        await expect(main.getByText(copy.phishingWarning)).toBeVisible();
        for (const source of Object.values(copy.sources)) {
          const box = main.getByRole("checkbox", { name: source.label });
          await expect(box).not.toBeChecked();
          await expect(box).toHaveAccessibleDescription(source.note);
        }
        await noOverflow(page);
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `client-connect-consent-axe-${width}`,
        });
        await testInfo.attach(`client-connect-consent-ready-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await fillIdentity(page);
        const slack = main.getByRole("checkbox", {
          name: copy.sources.slack.label,
        });
        await slack.focus();
        await page.keyboard.press("Space");
        await page.keyboard.press("Tab");
        await expect(
          main.getByRole("checkbox", { name: copy.sources.google_drive.label }),
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          main.getByRole("checkbox", { name: copy.sources.gmail.label }),
        ).toBeFocused();
        await page.keyboard.press("Space");
        for (let step = 0; step < 4; step += 1)
          await page.keyboard.press("Tab");
        const allow = main.getByRole("button", { name: copy.allow });
        await expect(allow).toBeFocused();
        await expect(slack).toBeChecked();
        await expect(
          main.getByRole("checkbox", { name: copy.sources.gmail.label }),
        ).toBeChecked();
        await page.keyboard.press("Enter");

        await expect.poll(() => callbacks.length).toBe(1);
        const callback = new URL(callbacks[0] ?? "");
        expect(callback.searchParams.get("code")).toMatch(
          /^[A-Za-z0-9_-]{43}$/u,
        );
        expect(callback.searchParams.get("state")).toBe(authorization.state);
        expect(callback.searchParams.get("iss")).toBe(consentIssuer);
        expect(callback.searchParams.get("error")).toBeNull();
        expect(
          [...hosts].filter(
            (host) => host !== new URL(baseURL ?? consentIssuer).host,
          ),
        ).toEqual(["127.0.0.1:59999"]);

        const state = await readConsentFixtureState(
          authorization.handle,
          invitation.invitationId,
        );
        expect(state.inviteStatus).toBe("accepted");
        expect(state.handleConsumed).toBe(true);
        expect(state.connections).toHaveLength(1);
        expect(state.connections[0]).toMatchObject({
          companyId: company.companyId,
          contactEmail: invitation.contactEmail,
          contactName: "Cam Client",
          contactTitle: "Head of People",
          assistant: "other",
          status: "active",
        });
        expect(state.sources).toEqual({
          slack: true,
          google_drive: false,
          gmail: true,
          notion: false,
          meeting_notes: false,
          other_documents: false,
        });
        expect(state.grants).toEqual([
          {
            companyId: company.companyId,
            connectionId: state.connections[0]?.id,
          },
        ]);
        const cookies = await context.cookies();
        expect(
          cookies.find(({ name }) => name === "provena_client_connect")?.value,
          "the invite cookie stays so a retry can resume",
        ).toBe(invitation.token);
      } finally {
        await context.close();
      }
    });

    test(`creates a new company on Allow and shows an unavailable page on replay at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo: TestInfo) => {
      const name = `Consent New ${crypto.randomUUID().slice(0, 8)}`;
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { proposedName: name, trainingUse: "denied" },
        { contactEmail: "pat.contact@consent-new.example.test" },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(authorization.path);
        const main = await waitForLandmark(page.getByRole("main"));
        await expect(main.getByLabel(copy.companyNameLabel)).toHaveValue(name);
        await expect(main.getByLabel(copy.companyDomainLabel)).toHaveValue(
          "consent-new.example.test",
        );
        await main.getByLabel(copy.nameLabel).fill("Pat Contact");
        await fillIdentity(page, "CEO");
        await main
          .getByRole("checkbox", { name: copy.sources.notion.label })
          .click();
        await main.getByRole("button", { name: copy.allow }).click();

        await expect.poll(() => callbacks.length).toBe(1);
        expect(new URL(callbacks[0] ?? "").searchParams.get("iss")).toBe(
          consentIssuer,
        );
        const companies = await readCompaniesNamed(name);
        expect(companies).toHaveLength(1);
        expect(companies[0]).toMatchObject({
          primaryDomain: "consent-new.example.test",
          createdByMemberId: syntheticSession.ids.memberId,
          trainingUse: "denied",
          brainJobs: 1,
        });
        const state = await readConsentFixtureState(
          authorization.handle,
          invitation.invitationId,
        );
        expect(state.inviteStatus).toBe("accepted");
        expect(state.connections[0]?.companyId).toBe(companies[0]?.id);
        expect(state.connections[0]?.domainMismatch).toBe(false);

        await page.goto(authorization.path);
        await expect(
          (await waitForLandmark(page.getByRole("main"))).getByRole("heading", {
            level: 1,
            name: copy.unavailableTitle,
          }),
        ).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);
        await expect(page.getByRole("checkbox")).toHaveCount(0);
        await expect(
          readConsentFixtureState(
            authorization.handle,
            invitation.invitationId,
          ),
        ).resolves.toMatchObject({ connections: [expect.anything()] });
        await testInfo.attach(`client-connect-consent-replay-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      } finally {
        await context.close();
      }
    });

    test(`asks for a source and writes nothing when none is ticked at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo: TestInfo) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(authorization.path);
        const main = await waitForLandmark(page.getByRole("main"));
        await main.getByLabel(copy.nameLabel).fill("Cam Client");
        await fillIdentity(page);
        await main.getByRole("button", { name: copy.allow }).click();
        await expect(main.getByRole("alert")).toHaveText(copy.errors.no_source);
        await expect(
          main.getByRole("group", { name: copy.sourcesLegend }),
        ).toHaveAccessibleDescription(
          `${copy.sourcesHelp} ${copy.errors.no_source}`,
        );
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `client-connect-consent-no-source-axe-${width}`,
        });
        expect(callbacks).toHaveLength(0);
        await expect(
          readConsentFixtureState(
            authorization.handle,
            invitation.invitationId,
          ),
        ).resolves.toMatchObject({
          handleConsumed: false,
          inviteStatus: "opened",
          connections: [],
        });
      } finally {
        await context.close();
      }
    });

    test(`denies with access_denied and changes nothing at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }) => {
      const name = `Consent Deny ${crypto.randomUUID().slice(0, 8)}`;
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { proposedName: name, trainingUse: "allowed" },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(authorization.path);
        const main = await waitForLandmark(page.getByRole("main"));
        await main.getByRole("button", { name: copy.deny }).click();
        await expect.poll(() => callbacks.length).toBe(1);
        const callback = new URL(callbacks[0] ?? "");
        expect(callback.searchParams.get("error")).toBe("access_denied");
        expect(callback.searchParams.get("code")).toBeNull();
        expect(callback.searchParams.get("state")).toBe(authorization.state);
        expect(callback.searchParams.get("iss")).toBe(consentIssuer);
        await expect(readCompaniesNamed(name)).resolves.toEqual([]);
        await expect(
          readConsentFixtureState(
            authorization.handle,
            invitation.invitationId,
          ),
        ).resolves.toMatchObject({
          handleConsumed: true,
          inviteStatus: "opened",
          connections: [],
          grants: [],
        });
      } finally {
        await context.close();
      }
    });

    test(`offers nothing but the invite link message without the invite cookie at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo: TestInfo) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page } = await openBrowser(browser, baseURL, width);
      try {
        const response = await page.goto(authorization.path);
        expect(response?.status()).toBe(200);
        const main = await waitForLandmark(page.getByRole("main"));
        await expect(
          main.getByRole("heading", {
            level: 1,
            name: copy.inviteRequiredTitle,
          }),
        ).toBeVisible();
        await expect(
          main.getByText(copy.inviteRequiredDescription),
        ).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);
        await expect(page.getByRole("checkbox")).toHaveCount(0);
        await expect(page.getByRole("textbox")).toHaveCount(0);
        await noOverflow(page);
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `client-connect-consent-invite-axe-${width}`,
        });
        await testInfo.attach(`client-connect-consent-no-cookie-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        await expect(
          readConsentFixtureState(
            authorization.handle,
            invitation.invitationId,
          ),
        ).resolves.toMatchObject({
          handleConsumed: false,
          inviteStatus: "pending",
        });
      } finally {
        await context.close();
      }
    });

    test(`stops a name collision for review and attaches nothing at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }, testInfo: TestInfo) => {
      const existing = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        {
          proposedName: `Consent Other ${crypto.randomUUID().slice(0, 8)}`,
          trainingUse: "denied",
        },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(authorization.path);
        const main = await waitForLandmark(page.getByRole("main"));
        await main.getByLabel(copy.companyNameLabel).fill(existing.name);
        await main.getByLabel(copy.nameLabel).fill("Kim Poe");
        await fillIdentity(page, "VP");
        await main
          .getByRole("checkbox", { name: copy.sources.gmail.label })
          .click();
        await main.getByRole("button", { name: copy.allow }).click();
        await expect(
          main.getByRole("heading", {
            level: 1,
            name: copy.needsReviewTitle,
          }),
        ).toBeVisible();
        await expect(main.getByText(copy.needsReviewDescription)).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);
        await noOverflow(page);
        await expectNoAccessibilityViolations({
          page,
          testInfo,
          attachmentName: `client-connect-consent-review-axe-${width}`,
        });
        await testInfo.attach(`client-connect-consent-review-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
        expect(callbacks).toHaveLength(0);
        const state = await readConsentFixtureState(
          authorization.handle,
          invitation.invitationId,
        );
        expect(state).toMatchObject({
          handleConsumed: true,
          inviteStatus: "needs_review",
          reviewReason: "company_name_collision",
          reviewCompanyId: existing.companyId,
          confirmedCompanyName: existing.name,
          connections: [],
          grants: [],
        });
        await expect(readCompaniesNamed(existing.name)).resolves.toHaveLength(
          1,
        );
      } finally {
        await context.close();
      }
    });

    test(`shows an unavailable page for an expired handle and an invite message for an expired invite at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const liveInvitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const expiredHandle = await beginConsentAuthorizationFixture();
      await expireConsentHandleFixture(expiredHandle.handle);
      const expiredInvitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const liveHandle = await beginConsentAuthorizationFixture();
      const { context, page } = await openBrowser(browser, baseURL, width);
      try {
        await page.goto(liveInvitation.path);
        await page.goto(expiredHandle.path);
        await expect(
          (await waitForLandmark(page.getByRole("main"))).getByRole("heading", {
            level: 1,
            name: copy.unavailableTitle,
          }),
        ).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);

        await page.goto(expiredInvitation.path);
        await expireClientConnectInvitationFixture(
          expiredInvitation.invitationId,
        );
        await page.goto(liveHandle.path);
        await expect(
          (await waitForLandmark(page.getByRole("main"))).getByRole("heading", {
            level: 1,
            name: copy.inviteRequiredTitle,
          }),
        ).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);
        await expect(
          readConsentFixtureState(
            liveHandle.handle,
            expiredInvitation.invitationId,
          ),
        ).resolves.toMatchObject({ handleConsumed: false, connections: [] });
      } finally {
        await context.close();
      }
    });

    test(`lets the client allow again from a new sign-in when the first code was never redeemed at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const first = await beginConsentAuthorizationFixture();
      const second = await beginConsentAuthorizationFixture(first.clientId);
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(first.path);
        let main = await waitForLandmark(page.getByRole("main"));
        await main.getByLabel(copy.nameLabel).fill("Cam Client");
        await fillIdentity(page);
        await main
          .getByRole("checkbox", { name: copy.sources.slack.label })
          .click();
        await main.getByRole("button", { name: copy.allow }).click();
        await expect.poll(() => callbacks.length).toBe(1);

        await page.goto(second.path);
        main = await waitForLandmark(page.getByRole("main"));
        await expect(main.getByLabel(copy.companyExistingLabel)).toHaveValue(
          company.name,
        );
        await main.getByLabel(copy.nameLabel).fill("Cam Client");
        await fillIdentity(page, "CEO");
        await main
          .getByRole("checkbox", { name: copy.sources.notion.label })
          .click();
        await main.getByRole("button", { name: copy.allow }).click();
        await expect.poll(() => callbacks.length).toBe(2);
        const codes = callbacks.map((url) =>
          new URL(url).searchParams.get("code"),
        );
        expect(codes[0]).not.toBe(codes[1]);

        const state = await readConsentFixtureState(
          second.handle,
          invitation.invitationId,
        );
        expect(state.connections).toHaveLength(1);
        expect(state.connections[0]).toMatchObject({
          companyId: company.companyId,
          contactTitle: "CEO",
        });
        expect(state.sources).toMatchObject({ slack: false, notion: true });
        expect(state.grants).toEqual([
          {
            companyId: company.companyId,
            connectionId: state.connections[0]?.id,
          },
        ]);
        expect(state.handleConsumed).toBe(true);
      } finally {
        await context.close();
      }
    });

    test(`shows an unavailable page when the browser goes back after Allow at ${width}px`, async ({
      browser,
      baseURL,
      syntheticSession,
    }) => {
      const company = await createClientConnectCompany(
        syntheticSession.ids.memberId,
      );
      const invitation = await createConsentInvitationFixture(
        syntheticSession.ids,
        { companyId: company.companyId },
      );
      const authorization = await beginConsentAuthorizationFixture();
      const { context, page, callbacks } = await openBrowser(
        browser,
        baseURL,
        width,
      );
      try {
        await page.goto(invitation.path);
        await page.goto(authorization.path);
        const main = await waitForLandmark(page.getByRole("main"));
        await main.getByLabel(copy.nameLabel).fill("Cam Client");
        await fillIdentity(page);
        await main
          .getByRole("checkbox", { name: copy.sources.slack.label })
          .click();
        await main.getByRole("button", { name: copy.allow }).click();
        await expect.poll(() => callbacks.length).toBe(1);

        await page.goBack();
        await page.reload();
        await expect(
          (await waitForLandmark(page.getByRole("main"))).getByRole("heading", {
            level: 1,
            name: copy.unavailableTitle,
          }),
        ).toBeVisible();
        await expect(page.getByRole("button")).toHaveCount(0);
        const state = await readConsentFixtureState(
          authorization.handle,
          invitation.invitationId,
        );
        expect(state.connections).toHaveLength(1);
        expect(state.grants).toHaveLength(1);
      } finally {
        await context.close();
      }
    });
  });
}
