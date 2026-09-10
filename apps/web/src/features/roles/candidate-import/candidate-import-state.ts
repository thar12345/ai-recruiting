import type { CandidateImportArtifact } from "@provena/contracts/browser";
import type { CandidateImportPreview } from "@provena/domain";

export type CandidateImportActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      artifact: CandidateImportArtifact | null;
      inputKind: "candidate_csv" | "linkedin_urls";
      inputSha256: string;
      lookupMaximumMilliCredits: number;
      preview: CandidateImportPreview;
      scoringAttemptCeiling: number;
      selectedRowNumbers: readonly number[];
      status: "preview";
      urlLookupBlockedCount: number;
    }>
  | Readonly<{ code: string; status: "error" }>
  | Readonly<{ importId: string; runId: string; status: "queued" }>;

export const idleCandidateImportActionState: CandidateImportActionState =
  Object.freeze({ status: "idle" });
