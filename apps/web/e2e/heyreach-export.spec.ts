import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { createHeyReachBrowserFixture } from "./heyreach-export-fixture";

const members = englishMessages.Product.Outreach.members;
const exportCopy = members.export;

async function readDownload(download: {
  createReadStream: () => Promise<NodeJS.ReadableStream>;
}): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

test.describe("private original HeyReach exports", () => {
  test("recovers a committed export whose response was lost without changing its bytes or history", async ({
    page,
    syntheticSession,
    localAuthRuntime,
  }, testInfo) => {
    const fixture = await createHeyReachBrowserFixture(
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
    );
    const cookies = syntheticSession.storageState.cookies.map(
      ({ name, value }) => ({ name, value }),
    );
    const storage = createServerClient(
      localAuthRuntime.supabaseUrl,
      localAuthRuntime.publishableKey,
      {
        cookies: {
          getAll: () => cookies,
          setAll: () => undefined,
        },
      },
    ).storage.from("heyreach-exports");
    let original = "";
    let uploadCount = 0;
    const unanswered = await fixture.perform(
      async (upload) => {
        uploadCount += 1;
        original = upload.utf8Csv;
        const response = await storage.upload(
          upload.artifact.objectPath,
          new TextEncoder().encode(original),
          { contentType: "text/csv", cacheControl: "0", upsert: false },
        );
        expect(response.error).toBeNull();
        return { outcome: "uploaded" };
      },
      { loseCommitResponse: true },
    );
    expect(unanswered).toEqual({
      outcome: "export_outcome_unknown",
      request: fixture.request,
    });
    expect(uploadCount).toBe(1);

    await page.setViewportSize({ width: 320, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const entry = card.getByRole("button", { name: members.exports });
    await entry.focus();
    await page.keyboard.press("Enter");
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "heyreach-committed-unanswered-320-reduced-motion-axe",
    });

    const history = card.getByRole("link", {
      name: /^Download the export of/u,
    });
    await expect(history).toHaveCount(1);
    const firstDownload = page.waitForEvent("download");
    await history.click();
    expect(await readDownload(await firstDownload)).toBe(original);

    // Re-entering the same application command with the retained key resolves
    // the original commit before eligibility. It must not upload again.
    const replay = await fixture.perform(async () => {
      uploadCount += 1;
      return { outcome: "upload_outcome_unknown" };
    });
    expect(replay.outcome).toBe("replayed");
    expect(uploadCount).toBe(1);
    await entry.focus();
    await page.keyboard.press("Enter");
    await expect(history).toHaveCount(0);
    await expect(entry).toBeFocused();
    await page.reload();
    await card.getByRole("button", { name: members.exports }).click();
    const reloadedHistory = card.getByRole("link", {
      name: /^Download the export of/u,
    });
    await expect(reloadedHistory).toHaveCount(1);
    const historyDownload = page.waitForEvent("download");
    await reloadedHistory.click();
    expect(await readDownload(await historyDownload)).toBe(original);

    await card
      .getByRole("button", { name: exportCopy.past.regenerate, exact: true })
      .click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByText("Synthetic CSV Candidate", { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      attachmentName: "regenerate-export-320-axe",
    });
    await testInfo.attach("regenerate-export-320", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await sheet
      .getByRole("button", {
        name: exportCopy.submit.replace("{count, number}", "1"),
        exact: true,
      })
      .click();
    const regenerated = sheet.getByRole("link", {
      name: exportCopy.result.download,
      exact: true,
    });
    await expect(regenerated).toBeVisible();
    const regeneratedDownload = page.waitForEvent("download");
    await regenerated.click();
    expect(await readDownload(await regeneratedDownload)).toBe(original);
    expect(original).toContain("Synthetic,CSV Candidate,");
    await page.reload();
    await card.getByRole("button", { name: members.exports }).click();
    await expect(
      card.getByRole("link", { name: /^Download the export of/u }),
    ).toHaveCount(2);
  });

  test("inserts privately, refuses orphan reads and overwrite/delete, then serves exact committed bytes across replay and archive", async ({
    page,
    syntheticSession,
    localAuthRuntime,
  }) => {
    const fixture = await createHeyReachBrowserFixture(
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
    );
    const cookies = syntheticSession.storageState.cookies.map(
      ({ name, value }) => ({ name, value }),
    );
    const supabase = createServerClient(
      localAuthRuntime.supabaseUrl,
      localAuthRuntime.publishableKey,
      {
        cookies: {
          getAll: () => cookies,
          setAll: (changes) => {
            for (const next of changes) {
              const old = cookies.find((cookie) => cookie.name === next.name);
              if (old) old.value = next.value;
              else cookies.push({ name: next.name, value: next.value });
            }
          },
        },
      },
    );
    const storage = supabase.storage.from("heyreach-exports");
    let original = "";
    let uploadedPath = "";
    const created = await fixture.perform(async (upload) => {
      original = upload.utf8Csv;
      uploadedPath = upload.artifact.objectPath;
      const response = await storage.upload(
        uploadedPath,
        new TextEncoder().encode(original),
        { contentType: "text/csv", cacheControl: "0", upsert: false },
      );
      expect(response.error).toBeNull();
      expect((await storage.download(uploadedPath)).error).not.toBeNull();
      return { outcome: "uploaded" };
    });
    expect(created.outcome).toBe("created");
    if (created.outcome !== "created")
      throw new Error(`Synthetic export did not commit: ${created.outcome}`);
    expect(created.skipped).toEqual([
      expect.objectContaining({
        fullName: "No URL Candidate",
        reason: "no_linkedin_url",
      }),
    ]);
    expect(
      (
        await storage.upload(uploadedPath, "replacement", {
          contentType: "text/csv",
          upsert: true,
        })
      ).error,
    ).not.toBeNull();
    await storage.remove([uploadedPath]); // RLS may report an empty successful deletion; bytes must still exist.
    const remaining = await storage.download(uploadedPath);
    expect(remaining.error).toBeNull();
    expect(new Uint8Array(await remaining.data!.arrayBuffer())).toEqual(
      new TextEncoder().encode(original),
    );
    const route = `/roles/${fixture.roleId}/outreach/exports/${created.receipt.exportId}`;
    const response = await page.request.get(route);
    expect(response.status()).toBe(200);
    expect(await response.body()).toEqual(Buffer.from(original, "utf8"));
    expect(response.headers()["content-type"]).toContain("text/csv");
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    expect(response.headers()["content-disposition"]).toMatch(
      /^attachment; filename="heyreach-.+-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    await fixture.archive();
    let called = false;
    const replay = await fixture.perform(async () => {
      called = true;
      return { outcome: "upload_outcome_unknown" };
    });
    expect(replay.outcome).toBe("replayed");
    expect(called).toBe(false);
    if (replay.outcome !== "replayed")
      throw new Error("Synthetic replay unavailable");
    expect(replay.receipt.artifact).toEqual(created.receipt.artifact);
    expect(await (await page.request.get(route)).body()).toEqual(
      Buffer.from(original, "utf8"),
    );
    const fresh = `${fixture.companyId}/${fixture.roleId}/${randomUUID()}/heyreach-v1.csv`;
    expect(
      (
        await storage.upload(fresh, "x", {
          contentType: "text/csv",
          upsert: false,
        })
      ).error,
    ).not.toBeNull();
    // Browser navigation exercises the attachment disposition, not a signed URL.
    const downloaded = page.waitForEvent("download");
    // Chromium may abort ordinary navigation when handing off an attachment;
    // the required download event and exact bytes above remain the success proof.
    const navigation = page.goto(route).catch(() => null);
    const file = await downloaded;
    await navigation;
    expect(file.suggestedFilename()).toMatch(/^heyreach-.+\.csv$/);
  });
  test("cross-Role and revoked requests cannot download a committed export", async ({
    page,
    syntheticSession,
    localAuthRuntime,
    revokeMember,
  }) => {
    const fixture = await createHeyReachBrowserFixture(
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
    );
    const storage = createServerClient(
      localAuthRuntime.supabaseUrl,
      localAuthRuntime.publishableKey,
      {
        cookies: {
          getAll: () =>
            syntheticSession.storageState.cookies.map(({ name, value }) => ({
              name,
              value,
            })),
          setAll: () => undefined,
        },
      },
    ).storage.from("heyreach-exports");
    const created = await fixture.perform(async (upload) => {
      const result = await storage.upload(
        upload.artifact.objectPath,
        new TextEncoder().encode(upload.utf8Csv),
        { contentType: "text/csv", upsert: false },
      );
      expect(result.error).toBeNull();
      return { outcome: "uploaded" };
    });
    if (created.outcome !== "created")
      throw new Error(`Synthetic export did not commit: ${created.outcome}`);
    expect(
      (
        await page.request.get(
          `/roles/${randomUUID()}/outreach/exports/${created.receipt.exportId}`,
        )
      ).status(),
    ).toBe(404);
    await revokeMember();
    const response = await page.request.get(
      `/roles/${fixture.roleId}/outreach/exports/${created.receipt.exportId}`,
      { maxRedirects: 0 },
    );
    expect([303, 307]).toContain(response.status());
    expect(response.headers()["location"]).toContain("not-authorized");
    expect(response.headers()["content-type"] ?? "").not.toContain("text/csv");
    expect(
      (await storage.download(created.receipt.artifact.objectPath)).error,
    ).not.toBeNull();
  });
  // PUB-08. The same committed export, reached the way a CPL reaches it: from
  // the Outreach tab, through the sheet, and back out of the history.
  test("exports from the Outreach tab, names the skip, moves nobody and keeps the file", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createHeyReachBrowserFixture(
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });

    // PS26. Both seeded people are LinkedIn-only with no export on record, so
    // each row offers the single-member decision.
    await expect(
      card.getByRole("button", { name: exportCopy.openMember }),
    ).toHaveCount(2);

    await card
      .getByRole("button", {
        name: "Export 2 LinkedIn-only candidates to HeyReach",
      })
      .first()
      .click();
    const sheet = page.getByRole("dialog");

    // PS33. Only one of the two has a LinkedIn URL. The count on the button is
    // the number of CSV rows; the other person is named rather than dropped.
    await expect(sheet).toContainText(
      "1 LinkedIn-only member not yet exported",
    );
    await expect(sheet).toContainText("Synthetic CSV Candidate");
    await expect(sheet).toContainText(
      "No URL Candidate \u2014 no LinkedIn URL on record",
    );
    await expect(sheet).toContainText(exportCopy.formatNote);
    await expect(sheet).toContainText(exportCopy.movesNobody);
    // axe reports no violations for a scope that matched nothing, so an include
    // selector that stops matching turns this into a check that passes without
    // scanning anything. Assert the scope exists before trusting it as coverage.
    await expect(page.locator('[data-slot="sheet-content"]')).toHaveCount(1);
    await expectNoAccessibilityViolations({
      page,
      testInfo,
      include: '[data-slot="sheet-content"]',
      attachmentName: "heyreach-export-sheet-axe",
    });

    await sheet.getByRole("button", { name: "Export 1 to HeyReach" }).click();

    // PS36.
    const result = sheet.getByRole("status");
    await expect(result).toContainText("Exported 1 \u00b7 Skipped 1");
    await expect(result).toContainText(
      "No URL Candidate \u2014 no LinkedIn URL on record",
    );
    await expect(result).toContainText(exportCopy.result.skipsStay);

    const written = page.waitForEvent("download");
    await result
      .getByRole("link", { name: exportCopy.result.download })
      .click();
    const file = await written;
    expect(file.suggestedFilename()).toMatch(/^heyreach-.+\.csv$/u);
    const csv = await readDownload(file);
    expect(csv.split(/\r?\n/u)[0]).toBe(
      "first_name,last_name,linkedin_url,company,position,location",
    );
    expect(csv).toContain("Synthetic");
    // The skip is named in the sheet and absent from the file.
    expect(csv).not.toContain("No URL Candidate");

    await page.reload();

    // E9/PS35. Exporting records who went to HeyReach and moves nobody: both
    // people are still LinkedIn-only and the campaign is unchanged.
    await expect(card).toContainText("2 LinkedIn-only");
    await expect(card).toContainText("Exported to HeyReach");
    await expect(
      card.getByRole("button", { name: exportCopy.openMember }),
    ).toHaveCount(1);

    // E6. The skipped member has no export row, so they are still awaiting one.
    // That is a different sentence from everyone having been exported.
    await card
      .getByRole("button", {
        name: "Export 1 LinkedIn-only candidate to HeyReach",
      })
      .first()
      .click();
    await expect(sheet).toContainText(exportCopy.noneWithUrl);
    await expect(sheet).not.toContainText(exportCopy.alreadyExported);
    await expect(
      sheet.getByRole("button", { name: "Export 0 to HeyReach" }),
    ).toBeDisabled();
    await sheet.getByRole("button", { name: exportCopy.close }).click();

    // PS37. The stored original, served again from the history; re-downloading
    // creates nothing, so the list still holds exactly one export.
    //
    // The cardinality is asserted by counting the download links, one per stored
    // export, rather than by the row's own text: a second export of this scope
    // would also write one row of one candidate, so `toContainText` would read
    // the same either way and the claim above would rest on nothing.
    const downloads = card.getByRole("link", {
      name: /^Download the export of/u,
    });
    await card.getByRole("button", { name: members.exports }).click();
    await expect(card).toContainText("1 candidate exported");
    await expect(downloads).toHaveCount(1);
    const again = page.waitForEvent("download");
    await downloads.click();
    expect(await readDownload(await again)).toBe(csv);
    await page.reload();
    await card.getByRole("button", { name: members.exports }).click();
    await expect(downloads).toHaveCount(1);
    await expect(card).toContainText("1 candidate exported");
  });

  test("hands a bounced member to the exact one-member export", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createHeyReachBrowserFixture(
      syntheticSession.ids.memberId,
      syntheticSession.ids.authUserId,
      { includeBounced: true },
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const card = page.getByRole("region", { name: members.title, exact: true });
    const row = card.getByRole("row").filter({
      hasText: "Synthetic Bounced Candidate",
    });

    await expect(row.getByText("Bounced", { exact: true })).toBeVisible();
    await row
      .getByRole("button", { name: exportCopy.openBounced, exact: true })
      .click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText(exportCopy.titleMember);
    await expect(sheet).toContainText(
      "This export covers Synthetic Bounced Candidate.",
    );
    await expect(sheet).toContainText(exportCopy.scope.bouncedNote);
    await expect(
      sheet.getByRole("button", { name: "Export 1 to HeyReach" }),
    ).toBeEnabled();
    await sheet.getByRole("button", { name: "Export 1 to HeyReach" }).click();

    await expect(sheet).toHaveCount(0);
    await expect(row).toContainText("Exported to HeyReach");
    await card.getByRole("button", { name: members.exports }).click();
    await expect(card).toContainText("1 candidate exported");
    const download = card.getByRole("link", {
      name: /^Download the export of/u,
    });
    await expect(download).toHaveCount(1);
    const written = page.waitForEvent("download");
    await download.click();
    const csv = await readDownload(await written);
    const rows = csv.trim().split(/\r?\n/u);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain("Synthetic,Bounced Candidate");
    expect(csv).not.toContain("Synthetic CSV Candidate");
    expect(csv).not.toContain("No URL Candidate");
  });
});
