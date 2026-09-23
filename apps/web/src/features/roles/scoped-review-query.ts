const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type ScopedId =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "invalid" }>
  | Readonly<{ kind: "valid"; value: string }>;
export function parseScopedId(value: string | string[] | undefined): ScopedId {
  if (value === undefined) return Object.freeze({ kind: "absent" as const });
  if (typeof value !== "string" || !uuidPattern.test(value))
    return Object.freeze({ kind: "invalid" as const });
  return Object.freeze({ kind: "valid" as const, value: value.toLowerCase() });
}

export type CandidateReviewQuery = Readonly<{
  runId: string;
  pass: "pending" | "skipped";
  candidateId: string | null;
  afterResultId: string | null;
}>;

export function parseCandidateReviewQuery(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): CandidateReviewQuery | null {
  const run = parseScopedId(searchParams.run);
  const candidate = parseScopedId(searchParams.candidate);
  const after = parseScopedId(searchParams.after);
  const rawPass = searchParams.pass;
  if (
    run.kind !== "valid" ||
    candidate.kind === "invalid" ||
    after.kind === "invalid" ||
    (rawPass !== undefined && rawPass !== "pending" && rawPass !== "skipped")
  )
    return null;
  const pass = rawPass ?? "pending";
  if (pass === "pending" && after.kind !== "absent") return null;
  return Object.freeze({
    runId: run.value,
    pass,
    candidateId: candidate.kind === "valid" ? candidate.value : null,
    afterResultId: after.kind === "valid" ? after.value : null,
  });
}

export function candidateReviewHref(
  roleId: string,
  query: CandidateReviewQuery,
): `/roles/${string}/review?${string}` {
  const params = new URLSearchParams({ run: query.runId, pass: query.pass });
  if (query.afterResultId !== null) params.set("after", query.afterResultId);
  if (query.candidateId !== null) params.set("candidate", query.candidateId);
  return `/roles/${roleId}/review?${params.toString()}`;
}
