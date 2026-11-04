import { type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { expect, test } from "./authenticated-test";
import {
  advanceCompanyLogoVersion,
  createCompanyLogoFixture,
  readStoredCompanyLogo,
  type CompanyLogoFixture,
} from "./company-logo-fixture";
import { waitForLandmark, workspaceMain } from "./landmarks";

const logo = englishMessages.Product.Company.logo;

// Decodable 2x2 images, so the avatar image reaches data-status="loaded" only
// once the browser has rendered what the route served; the img carries its src
// from the first render, so the src alone proves nothing.
const loadedLogo = 'img[data-slot="avatar-image"][data-status="loaded"]';

const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGPUiFrAwMDAxMDAwMDAAAANSgEmo0LrwgAAAABJRU5ErkJggg==";
const webpBase64 =
  "UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAUAmJaACdLoB+AAF9AAA/vFNr/zNExzH7V//hV8bkLCgAA==";

function message(template: string, company: string): string {
  return template.replace("{company}", company);
}

/** The Company page, once its own heading is live. */
async function companyPage(
  page: Page,
  fixture: CompanyLogoFixture,
): Promise<Locator> {
  const main = workspaceMain(page);
  await waitForLandmark(
    main.getByRole("heading", { level: 1, name: fixture.companyName }),
  );
  return main;
}

async function openCompany(
  page: Page,
  fixture: CompanyLogoFixture,
): Promise<Locator> {
  await page.goto(`/companies/${fixture.slug}`);
  return companyPage(page, fixture);
}

async function chooseLogo(
  page: Page,
  control: Locator,
  file: Readonly<{ base64: string; mimeType: string; name: string }>,
): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await control.click();
  await (
    await chooser
  ).setFiles({
    buffer: Buffer.from(file.base64, "base64"),
    mimeType: file.mimeType,
    name: file.name,
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("company logo", () => {
  test("uploads a missing logo from the Company avatar and replaces it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyLogoFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const main = await openCompany(page, fixture);

    const upload = main.getByRole("button", {
      exact: true,
      name: message(logo.upload, fixture.companyName),
    });
    await expect(upload).toBeVisible();
    await expect(upload.getByText("LU", { exact: true })).toBeVisible();
    await upload.hover();
    await testInfo.attach("company-logo-missing-hover-desktop", {
      body: await main.screenshot(),
      contentType: "image/png",
    });

    await chooseLogo(page, upload, {
      base64: pngBase64,
      mimeType: "image/png",
      name: "logo.png",
    });

    await expect(main.getByText(logo.uploaded, { exact: true })).toBeVisible();
    const replace = main.getByRole("button", {
      exact: true,
      name: message(logo.replace, fixture.companyName),
    });
    const firstSrc = `/api/companies/${fixture.companyId}/logo?v=0`;
    await expect(replace.locator(loadedLogo)).toHaveAttribute("src", firstSrc);
    expect(await readStoredCompanyLogo(fixture.companyId)).toEqual({
      bytesBase64: pngBase64,
      lockVersion: "0",
      mediaType: "image/png",
      uploadedByMemberId: syntheticSession.ids.memberId,
    });

    const served = await page.request.get(firstSrc);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toBe("image/png");
    expect(served.headers()["x-content-type-options"]).toBe("nosniff");
    expect(served.headers()["cache-control"]).toContain("no-store");
    expect((await served.body()).toString("base64")).toBe(pngBase64);
    await testInfo.attach("company-logo-uploaded-desktop", {
      body: await main.screenshot(),
      contentType: "image/png",
    });

    await chooseLogo(page, replace, {
      base64: webpBase64,
      mimeType: "image/webp",
      name: "logo.webp",
    });
    await expect(replace.locator(loadedLogo)).toHaveAttribute(
      "src",
      `/api/companies/${fixture.companyId}/logo?v=1`,
    );
    expect(await readStoredCompanyLogo(fixture.companyId)).toMatchObject({
      bytesBase64: webpBase64,
      lockVersion: "1",
      mediaType: "image/webp",
    });

    await page.reload();
    await expect(
      (await companyPage(page, fixture))
        .getByRole("button", {
          exact: true,
          name: message(logo.replace, fixture.companyName),
        })
        .locator(loadedLogo),
    ).toHaveAttribute("src", `/api/companies/${fixture.companyId}/logo?v=1`);
    await expectNoAccessibilityViolations({
      attachmentName: "company-logo-accessibility-desktop",
      page,
      testInfo,
    });
  });

  test("refuses a renamed SVG and a logo replaced since the page loaded", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createCompanyLogoFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const main = await openCompany(page, fixture);
    const upload = main.getByRole("button", {
      exact: true,
      name: message(logo.upload, fixture.companyName),
    });

    await chooseLogo(page, upload, {
      base64: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ).toString("base64"),
      mimeType: "image/png",
      name: "logo.png",
    });
    await expect(
      main.getByText(logo.errors.unsupported, { exact: true }),
    ).toBeVisible();
    expect(await readStoredCompanyLogo(fixture.companyId)).toBeNull();
    expect(
      (
        await page.request.get(`/api/companies/${fixture.companyId}/logo`)
      ).status(),
    ).toBe(404);

    await chooseLogo(page, upload, {
      base64: pngBase64,
      mimeType: "image/png",
      name: "logo.png",
    });
    const replace = main.getByRole("button", {
      exact: true,
      name: message(logo.replace, fixture.companyName),
    });
    await expect(replace.locator(loadedLogo)).toHaveAttribute(
      "src",
      `/api/companies/${fixture.companyId}/logo?v=0`,
    );

    await advanceCompanyLogoVersion(fixture.companyId);
    await chooseLogo(page, replace, {
      base64: webpBase64,
      mimeType: "image/webp",
      name: "logo.webp",
    });
    await expect(
      main.getByText(logo.errors.conflict, { exact: true }),
    ).toBeVisible();
    expect(await readStoredCompanyLogo(fixture.companyId)).toMatchObject({
      bytesBase64: pngBase64,
      lockVersion: "1",
      mediaType: "image/png",
    });
  });

  test("uploads a logo by tap at phone width without horizontal overflow", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createCompanyLogoFixture(
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ width: 320, height: 720 });
    const main = await openCompany(page, fixture);
    const upload = main.getByRole("button", {
      exact: true,
      name: message(logo.upload, fixture.companyName),
    });

    await chooseLogo(page, upload, {
      base64: pngBase64,
      mimeType: "image/png",
      name: "logo.png",
    });

    await expect(main.getByText(logo.uploaded, { exact: true })).toBeVisible();
    await expect(
      main
        .getByRole("button", {
          exact: true,
          name: message(logo.replace, fixture.companyName),
        })
        .locator(loadedLogo),
    ).toHaveAttribute("src", `/api/companies/${fixture.companyId}/logo?v=0`);
    await expectNoHorizontalOverflow(page);
    // A click hovers first, which a phone tap does not; let the hint close.
    await page.mouse.move(0, 700);
    await expect(page.getByText(logo.hint, { exact: true })).toHaveCount(0);
    await testInfo.attach("company-logo-uploaded-phone", {
      body: await main.screenshot(),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "company-logo-accessibility-phone",
      page,
      testInfo,
    });
  });
});
