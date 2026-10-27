import Ajv from "ajv";

interface Readiness {
  status: "ready";
  schemaRevision: string;
  minimumRuntimeSchemaRevision: string;
  runtimeMinimumSchemaRevision: string;
  runtimeMaximumSchemaRevision: string;
}
interface Evidence {
  environment: "staging" | "production";
  projectRef: string;
  web: Readiness;
  worker: Readiness;
}
const revisionPattern = /^\d{14}$/u;
const revision = { type: "string", pattern: "^[0-9]{14}$" };
const readiness = {
  type: "object",
  required: [
    "status",
    "schemaRevision",
    "minimumRuntimeSchemaRevision",
    "runtimeMinimumSchemaRevision",
    "runtimeMaximumSchemaRevision",
  ],
  properties: {
    status: { const: "ready" },
    schemaRevision: revision,
    minimumRuntimeSchemaRevision: revision,
    runtimeMinimumSchemaRevision: revision,
    runtimeMaximumSchemaRevision: revision,
  },
};
const evidenceSchema = {
  type: "object",
  additionalProperties: false,
  required: ["environment", "projectRef", "web", "worker"],
  properties: {
    environment: { enum: ["staging", "production"] },
    projectRef: { type: "string", pattern: "^[a-z]{20}$" },
    web: readiness,
    worker: readiness,
  },
};
const validateEvidence = new Ajv().compile<Evidence>(evidenceSchema);
const validateEnvelope = new Ajv().compile<{
  runId: string;
  runAttempt: string;
  createdAt: number;
  proof: Evidence;
}>({
  type: "object",
  additionalProperties: false,
  required: ["runId", "runAttempt", "createdAt", "proof"],
  properties: {
    runId: { type: "string", pattern: "^[1-9][0-9]*$" },
    runAttempt: { type: "string", pattern: "^[1-9][0-9]*$" },
    createdAt: { type: "integer", minimum: 1 },
    proof: evidenceSchema,
  },
});

/** Evidence files are single-run release artifacts, never reusable operator overrides. */
export function parseServingRuntimeEvidence(
  value: unknown,
  run: Readonly<{
    githubActions: string | undefined;
    id: string | undefined;
    attempt: string | undefined;
  }>,
  nowSeconds: number,
): Evidence {
  if (
    !validateEnvelope(value) ||
    run.githubActions !== "true" ||
    value.runId !== run.id ||
    value.runAttempt !== run.attempt ||
    !Number.isSafeInteger(nowSeconds) ||
    value.createdAt > nowSeconds ||
    nowSeconds - value.createdAt > 300
  ) {
    throw new Error(
      "Serving runtime evidence is outside the current release run.",
    );
  }
  return value.proof;
}

/** Authenticated serving-deployment responses must match the database being migrated. */
export function servingRuntimeEvidenceAdmitsFloor(
  evidence: unknown,
  target: Readonly<{
    environment: "staging" | "production";
    projectRef: string;
    head: string;
    floor: string;
  }>,
  current: Readonly<{ head: unknown; floor: unknown }>,
): boolean {
  if (
    !validateEvidence(evidence) ||
    typeof current.head !== "string" ||
    typeof current.floor !== "string" ||
    !revisionPattern.test(current.head) ||
    !revisionPattern.test(current.floor) ||
    current.floor > current.head ||
    !revisionPattern.test(target.head) ||
    !revisionPattern.test(target.floor) ||
    target.floor > target.head ||
    target.floor > current.head ||
    current.head > target.head ||
    current.floor > target.floor ||
    evidence.environment !== target.environment ||
    evidence.projectRef !== target.projectRef
  )
    return false;
  return [evidence.web, evidence.worker].every(
    (runtime) =>
      runtime.schemaRevision === current.head &&
      runtime.minimumRuntimeSchemaRevision === current.floor &&
      runtime.runtimeMinimumSchemaRevision <= runtime.schemaRevision &&
      runtime.runtimeMinimumSchemaRevision <=
        runtime.runtimeMaximumSchemaRevision &&
      runtime.runtimeMaximumSchemaRevision >=
        runtime.minimumRuntimeSchemaRevision &&
      runtime.runtimeMinimumSchemaRevision <= target.head &&
      runtime.runtimeMaximumSchemaRevision >= target.floor,
  );
}
