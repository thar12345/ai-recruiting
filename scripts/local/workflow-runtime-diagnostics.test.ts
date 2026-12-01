import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseError } from "pg";

import {
  childExitFailureReason,
  formatWorkflowRuntimeFailure,
  parseWorkflowRuntimeChildFailure,
  reportWorkflowRuntimeChildFailure,
  workflowRuntimeChecks,
} from "./workflow-runtime-diagnostics.ts";

function syntheticRefusal(): DatabaseError {
  const refusal = new DatabaseError(
    "duplicate key value synthetic-private-row",
    0,
    "error",
  );
  Object.assign(refusal, {
    code: "23505",
    constraint: "members_pkey",
    detail: "Key (email)=(synthetic@example.invalid) already exists.",
  });
  return refusal;
}

test("a child reports its stage and only the redacted class of what it threw", () => {
  const lines: string[] = [];
  reportWorkflowRuntimeChildFailure("prepare", undefined, (line) =>
    lines.push(line),
  );
  reportWorkflowRuntimeChildFailure("fixture", syntheticRefusal(), (line) =>
    lines.push(line),
  );
  assert.deepEqual(lines, [
    "provena_workflow_runtime_failure:prepare",
    "provena_workflow_runtime_failure:fixture DatabaseError code:23505 constraint:members_pkey",
  ]);
  assert.doesNotMatch(lines.join("\n"), /synthetic/u);
});

test("the parent reads the first complete marker as the root cause", () => {
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  reportWorkflowRuntimeChildFailure("exercise", new Error("private"), write);
  reportWorkflowRuntimeChildFailure("cleanup", syntheticRefusal(), write);
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      `synthetic-private-output\n${lines.join("\n")}\n`,
    ),
    { cause: "Error", stage: "exercise", step: null },
  );
});

test("a child names the scenario step within its stage", () => {
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  reportWorkflowRuntimeChildFailure("exercise", undefined, write, "judgement");
  reportWorkflowRuntimeChildFailure(
    "exercise",
    new Error("private"),
    write,
    "checklist-judgement",
  );
  reportWorkflowRuntimeChildFailure(
    "exercise",
    new Error("private"),
    write,
    "A b=c",
  );
  assert.deepEqual(lines, [
    "provena_workflow_runtime_failure:exercise/judgement",
    "provena_workflow_runtime_failure:exercise/checklist-judgement Error",
    "provena_workflow_runtime_failure:exercise Error",
  ]);
});

test("the parent reads the step, with or without a cause and with CRLF", () => {
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      "provena_workflow_runtime_failure:exercise/checklist-judgement Error\n",
    ),
    { cause: "Error", stage: "exercise", step: "checklist-judgement" },
  );
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      "provena_workflow_runtime_failure:exercise/company-facts\r\n",
    ),
    { cause: null, stage: "exercise", step: "company-facts" },
  );
});

test("an unsafe step is withheld without losing the stage or the cause", () => {
  for (const step of [
    "reason=forged",
    "Upper",
    "1leading-digit",
    "x".repeat(41),
    "",
  ])
    assert.deepEqual(
      parseWorkflowRuntimeChildFailure(
        `provena_workflow_runtime_failure:exercise/${step} Error\n`,
      ),
      { cause: "Error", stage: "exercise", step: null },
    );
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      `provena_workflow_runtime_failure:exercise/${"x".repeat(40)}\n`,
    ),
    { cause: null, stage: "exercise", step: "x".repeat(40) },
  );
});

test("a space ends the step, so the rest is read, and withheld, as a cause", () => {
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      "provena_workflow_runtime_failure:exercise/two words check=forged\n",
    ),
    { cause: "withheld", stage: "exercise", step: "two" },
  );
});

test("the parent accepts CRLF lines and a marker without a cause", () => {
  assert.deepEqual(
    parseWorkflowRuntimeChildFailure(
      "provena_workflow_runtime_failure:topology\r\n",
    ),
    { cause: null, stage: "topology", step: null },
  );
});

test("anything but a whole, terminated, closed marker line is ignored", () => {
  for (const stderr of [
    "",
    "synthetic-private-output\n",
    "provena_workflow_runtime_failure:fixture Error",
    "provena_workflow_runtime_failure:unknown Error\n",
    "prefix provena_workflow_runtime_failure:fixture Error\n",
    "provena_workflow_runtime_failure:fixtures Error\n",
  ])
    assert.deepEqual(parseWorkflowRuntimeChildFailure(stderr), {
      cause: null,
      stage: null,
      step: null,
    });
});

test("a forged or unsafe cause is withheld whole", () => {
  for (const cause of [
    "Error check=forged",
    "Error with a private value (synthetic@example.invalid)",
    `Error ${"x".repeat(80)}`,
  ])
    assert.deepEqual(
      parseWorkflowRuntimeChildFailure(
        `provena_workflow_runtime_failure:exercise ${cause}\n`,
      ),
      { cause: "withheld", stage: "exercise", step: null },
    );
});

test("simulated-assistant is one of the closed check names, after the Brain build", () => {
  const names: readonly string[] = workflowRuntimeChecks;
  assert.ok(names.includes("simulated-assistant"));
  assert.equal(
    names.indexOf("simulated-assistant"),
    names.indexOf("context-brain-build") + 1,
  );
  assert.equal(new Set(names).size, names.length);
  assert.equal(
    formatWorkflowRuntimeFailure({
      cause: "Error",
      check: "simulated-assistant",
      reason: "exit_nonzero",
      stage: "exercise",
      step: "ask-results",
    }),
    "Workflow runtime check failed: check=simulated-assistant reason=exit_nonzero stage=exercise step=ask-results cause=Error.",
  );
});

test("child exits map to closed reasons", () => {
  assert.equal(childExitFailureReason([0, null]), null);
  assert.equal(childExitFailureReason([1, null]), "exit_nonzero");
  assert.equal(childExitFailureReason([null, "SIGTERM"]), "signal");
  assert.equal(childExitFailureReason(null), "deadline_exceeded");
});

test("the formatted diagnostic names check, reason, stage and cause only", () => {
  assert.equal(
    formatWorkflowRuntimeFailure({
      cause: null,
      check: "outbox-dispatch",
      reason: "deadline_exceeded",
      stage: null,
      step: null,
    }),
    "Workflow runtime check failed: check=outbox-dispatch reason=deadline_exceeded.",
  );
  assert.equal(
    formatWorkflowRuntimeFailure({
      cause: "DatabaseError code:23505",
      check: "role-brain-diff",
      reason: "exit_nonzero",
      stage: "fixture",
      step: null,
    }),
    "Workflow runtime check failed: check=role-brain-diff reason=exit_nonzero stage=fixture cause=DatabaseError code:23505.",
  );
  assert.equal(
    formatWorkflowRuntimeFailure({
      cause: "Error",
      check: "sourcing-run",
      reason: "exit_nonzero",
      stage: "exercise",
      step: "checklist-judgement",
    }),
    "Workflow runtime check failed: check=sourcing-run reason=exit_nonzero stage=exercise step=checklist-judgement cause=Error.",
  );
  assert.equal(
    formatWorkflowRuntimeFailure({
      cause: "Error reason=forged",
      check: "outbox-dispatch",
      reason: "failed",
      stage: null,
      step: null,
    }),
    "Workflow runtime check failed: check=outbox-dispatch reason=failed cause=withheld.",
  );
});
