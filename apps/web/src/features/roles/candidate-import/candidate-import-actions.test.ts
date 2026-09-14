// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  commit: vi.fn(),
  createDatabase: vi.fn(),
  download: vi.fn(),
  load: vi.fn(),
  redirect: vi.fn(),
  remove: vi.fn(),
  repair: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
  requireActiveMember: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  commitCandidateImport: mocks.commit,
  loadCandidateImports: mocks.load,
  repairCandidateImportRow: mocks.repair,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));
vi.mock("@/server/candidate-import-storage", () => ({
  downloadCandidateImportObject: mocks.download,
  removeCandidateImportObject: mocks.remove,
  uploadCandidateImportObject: mocks.upload,
}));

import { idleCandidateImportActionState } from "./candidate-import-state";
import {
  candidateImportAction,
  repairCandidateImportRowAction,
} from "./candidate-import-actions";

const ids = Object.freeze({
  artifact: "11111111-1111-4111-8111-111111111111",
  auth: "22222222-2222-4222-8222-222222222222",
  company: "33333333-3333-4333-8333-333333333333",
  idempotency: "44444444-4444-4444-8444-444444444444",
  import: "55555555-5555-4555-8555-555555555555",
  member: "66666666-6666-4666-8666-666666666666",
  outbox: "77777777-7777-4777-8777-777777777777",
  role: "88888888-8888-4888-8888-888888888888",
  run: "99999999-9999-4999-8999-999999999999",
});
const database = Object.freeze({ close: mocks.close });

function baseForm(intent: "commit" | "preview"): FormData {
  const form = new FormData();
  form.set("idempotencyKey", ids.idempotency);
  form.set("intent", intent);
  form.set("roleId", ids.role);
  form.set("source", "candidate_csv");
  return form;
}

describe("Candidate Import Server Action", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.commit.mockReset().mockResolvedValue({
      artifactId: ids.artifact,
      importId: ids.import,
      outcome: "created",
      outboxEventId: ids.outbox,
      runId: ids.run,
      schemaVersion: 1,
    });
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.download.mockReset();
    mocks.load.mockReset().mockResolvedValue({
      outcome: "ready",
      workspace: {
        companyId: ids.company,
        imports: [],
        roleId: ids.role,
        schemaVersion: 1,
        urlLookupReleaseBlocked: true,
      },
    });
    mocks.redirect.mockReset();
    mocks.remove.mockReset().mockResolvedValue(undefined);
    mocks.repair.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.scheduleWake.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue({
      authUserId: ids.auth,
      id: ids.member,
    });
    mocks.upload.mockReset().mockResolvedValue({
      object: {
        bucket: "candidate-imports",
        objectPath: `${ids.company}/${ids.role}/${ids.artifact}/candidates.csv`,
      },
      ok: true,
    });
  });

  it("carries only the selected receipt and identity to the protected repair command with the authenticated Member", async () => {
    mocks.repair.mockResolvedValueOnce({ outcome: "queued" });
    const form = new FormData();
    for (const [name, value] of Object.entries({
      roleId: ids.role,
      importId: ids.import,
      importRowId: ids.run,
      idempotencyKey: ids.idempotency,
      expectedRevision: "2",
      sourceReceiptId: ids.artifact,
      providerPersonId: "42",
      fullName: "Synthetic Person",
      company: "Synthetic Company",
      reason: "Selected a stored match",
      actorMemberId: "browser-cannot-choose-member",
      profile: "browser-cannot-supply-selected-evidence",
    }))
      form.set(name, value);
    await repairCandidateImportRowAction(form);
    expect(mocks.repair).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorMemberId: ids.member,
        actorAuthUserId: ids.auth,
        selection: { receiptId: ids.artifact, providerPersonId: "42" },
        expectedRevision: 2,
      }),
    );
    expect(JSON.stringify(mocks.repair.mock.calls[0]?.[1])).not.toMatch(
      /browser-cannot/,
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
  });

  it("authorizes, parses and uploads a private preview before confirmation", async () => {
    const form = baseForm("preview");
    form.set(
      "candidateFile",
      new File(
        [
          "\ufefflinkedin_url,full_name,company,title,location,profile_text\r\n" +
            ',Ada Lovelace,Analytical Engines,Mathematician,London,"Algorithm, notes"',
        ],
        "candidates.csv",
        { type: "text/csv" },
      ),
    );

    const state = await candidateImportAction(
      idleCandidateImportActionState,
      form,
    );

    expect(state).toMatchObject({
      artifact: expect.objectContaining({
        artifactId: expect.any(String),
        bucket: "candidate-imports",
        mediaType: "text/csv",
        objectPath: expect.stringContaining("/candidates.csv"),
      }),
      lookupMaximumMilliCredits: 60,
      scoringAttemptCeiling: 1,
      selectedRowNumbers: [2],
      status: "preview",
      urlLookupBlockedCount: 0,
    });
    expect(mocks.load).toHaveBeenCalledBefore(mocks.upload);
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        bytes: expect.any(Uint8Array),
        companyId: ids.company,
        roleId: ids.role,
      }),
    );
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("commits the server-returned preview without requiring the file again", async () => {
    const previewForm = baseForm("preview");
    previewForm.set(
      "candidateFile",
      new File(
        [
          "linkedin_url,full_name,company,title,location,profile_text\n" +
            ",Ada Lovelace,Analytical Engines,Mathematician,London,Algorithm",
        ],
        "candidates.csv",
        { type: "text/csv" },
      ),
    );
    const preview = await candidateImportAction(
      idleCandidateImportActionState,
      previewForm,
    );
    if (preview.status !== "preview" || preview.artifact === null)
      throw new Error("Candidate Import preview fixture failed.");
    mocks.commit.mockResolvedValueOnce({
      artifactId: preview.artifact.artifactId,
      importId: ids.import,
      outcome: "created",
      outboxEventId: ids.outbox,
      runId: ids.run,
      schemaVersion: 1,
    });
    const commitForm = baseForm("commit");
    commitForm.append("selectedRow", "2");
    mocks.download.mockResolvedValueOnce({
      bytes: new TextEncoder().encode(
        "linkedin_url,full_name,company,title,location,profile_text\n" +
          ",Ada Lovelace,Analytical Engines,Mathematician,London,Algorithm",
      ),
      ok: true,
    });

    await expect(candidateImportAction(preview, commitForm)).resolves.toEqual({
      importId: ids.import,
      runId: ids.run,
      status: "queued",
    });
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.download).toHaveBeenCalledWith(preview.artifact);
    expect(mocks.commit).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        artifact: preview.artifact,
        rows: [expect.objectContaining({ rowNumber: 2 })],
        selectionSha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
      }),
    );
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId: ids.outbox,
    });
    // Revalidating would hold the queued result behind a full Sourcing page
    // render; the panel refreshes after showing it instead.
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("removes an uncommitted preview artifact after a refused commit", async () => {
    const previewForm = baseForm("preview");
    previewForm.set(
      "candidateFile",
      new File(
        [
          "linkedin_url,full_name,company,title,location,profile_text\n" +
            ",Ada Lovelace,Analytical Engines,Mathematician,London,Algorithm",
        ],
        "candidates.csv",
        { type: "text/csv" },
      ),
    );
    const preview = await candidateImportAction(
      idleCandidateImportActionState,
      previewForm,
    );
    if (preview.status !== "preview" || preview.artifact === null)
      throw new Error("Candidate Import preview fixture failed.");
    mocks.commit.mockResolvedValueOnce({ outcome: "conflict" });
    const commitForm = baseForm("commit");
    commitForm.append("selectedRow", "2");
    mocks.download.mockResolvedValueOnce({
      bytes: new TextEncoder().encode(
        "linkedin_url,full_name,company,title,location,profile_text\n" +
          ",Ada Lovelace,Analytical Engines,Mathematician,London,Algorithm",
      ),
      ok: true,
    });

    await expect(candidateImportAction(preview, commitForm)).resolves.toEqual({
      code: "conflict",
      status: "error",
    });
    expect(mocks.remove).toHaveBeenCalledWith(preview.artifact);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("refuses confirmation when the private artifact no longer matches the preview", async () => {
    const previewForm = baseForm("preview");
    previewForm.set(
      "candidateFile",
      new File(
        [
          "linkedin_url,full_name,company,title,location,profile_text\n" +
            ",Ada Lovelace,Analytical Engines,Mathematician,London,Algorithm",
        ],
        "candidates.csv",
        { type: "text/csv" },
      ),
    );
    const preview = await candidateImportAction(
      idleCandidateImportActionState,
      previewForm,
    );
    if (preview.status !== "preview" || preview.artifact === null)
      throw new Error("Candidate Import preview fixture failed.");
    mocks.download.mockResolvedValueOnce({
      bytes: new TextEncoder().encode(
        "linkedin_url,full_name,company,title,location,profile_text\n" +
          ",Grace Hopper,US Navy,Rear Admiral,Arlington,Compiler pioneer",
      ),
      ok: true,
    });
    const commitForm = baseForm("commit");
    commitForm.append("selectedRow", "2");

    await expect(candidateImportAction(preview, commitForm)).resolves.toEqual({
      code: "preview_changed",
      status: "error",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
