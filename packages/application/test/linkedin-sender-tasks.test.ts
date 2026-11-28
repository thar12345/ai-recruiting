import { describe, expect, it } from "vitest";
import {
  parseChangeLinkedInSenderIncidentOwnerCommand,
  parseChangeLinkedInSenderIncidentOwnerResult,
  parseCompanyLinkedInSenderIncidents,
  parseCountOpenLinkedInSenderTasksResult,
  parseDismissLinkedInSenderTaskResult,
  parseLinkedInSenderCompanyScope,
  parseLinkedInSenderRoleScope,
  parseLinkedInSenderTask,
  parseLoadLinkedInSenderTasksResult,
  parseLoadOperatorTasksResult,
  parseRestoreLinkedInSenderTaskResult,
  parseRoleLinkedInSenderIncident,
  parseSlackOperatorTask,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const role = { roleId: id(7), title: "Synthetic Engineer", current: true };
const task = {
  id: id(1),
  kind: "linkedin_sender_disconnected",
  status: "open",
  incidentId: id(2),
  episode: 1,
  companyId: id(3),
  companyName: "Synthetic Company",
  companySlug: "synthetic-company",
  senderAccountId: id(4),
  senderFullName: "Sample Sender",
  ownerMemberId: id(5),
  ownerName: "Sample Owner",
  ownerAuthorized: true,
  ownerLockVersion: 0,
  viewerRelation: "owner",
  affectedRoles: [role],
  affectedRolesTruncated: false,
  reconnectRoleId: id(7),
  openedAt: "2026-11-22T10:00:00+00:00",
  createdAt: "2026-11-22T10:00:00+00:00",
  dismissedAt: null,
};
const incident = {
  incidentId: id(2),
  episode: 2,
  senderAccountId: id(4),
  senderFullName: "Sample Sender",
  openedAt: "2026-11-22T10:00:00+00:00",
  openedBy: "health",
  taskId: id(1),
  taskStatus: "dismissed",
  ownerMemberId: id(5),
  ownerName: "Sample Owner",
  ownerAuthorized: false,
  ownerLockVersion: 3,
  ownerChangedAt: null,
  viewerIsOwner: false,
  affectedRoles: [role],
  affectedRolesTruncated: false,
  reconnectRoleId: null,
};
const roleIncident = {
  incidentId: id(2),
  episode: 1,
  taskId: null,
  taskStatus: null,
  senderAccountId: id(4),
  senderFullName: "Sample Sender",
  openedAt: "2026-11-22T10:00:00+00:00",
  ownerMemberId: id(5),
  ownerName: "Sample Owner",
  ownerAuthorized: true,
  companySlug: "synthetic-company",
  reconnectRoleId: id(7),
};

describe("LinkedIn sender task documents", () => {
  it("reads a task row exactly", () => {
    expect(parseLinkedInSenderTask(task)).toEqual(task);
    expect(
      parseLinkedInSenderTask({
        ...task,
        status: "dismissed",
        dismissedAt: "2026-11-22T11:00:00Z",
      }),
    ).not.toBeNull();
    expect(parseLinkedInSenderTask({ ...task, profileUrl: "x" })).toBeNull();
    expect(parseLinkedInSenderTask({ ...task, ownerName: null })).toBeNull();
    expect(
      parseLinkedInSenderTask({ ...task, status: "dismissed" }),
    ).toBeNull();
    expect(
      parseLinkedInSenderTask({ ...task, status: "completed" }),
    ).toBeNull();
    expect(parseLinkedInSenderTask({ ...task, episode: 0 })).toBeNull();
    expect(
      parseLinkedInSenderTask({ ...task, viewerRelation: "member" }),
    ).toBeNull();
    expect(
      parseLinkedInSenderTask({ ...task, affectedRoles: [role, role] }),
    ).toBeNull();
    expect(
      parseLinkedInSenderTask({
        ...task,
        affectedRoles: Array.from({ length: 21 }, (_, n) => ({
          ...role,
          roleId: id(100 + n),
        })),
      }),
    ).toBeNull();
  });

  it("never reads a LinkedIn task as a Slack task or the reverse", () => {
    expect(
      parseLinkedInSenderTask({ ...task, kind: "post_approval_intro" }),
    ).toBeNull();
    expect(
      parseSlackOperatorTask({ ...task, type: "linkedin_sender_disconnected" }),
    ).toBeNull();
    expect(
      parseLoadOperatorTasksResult({
        schemaVersion: 1,
        outcome: "loaded",
        generatedAt: "2026-11-22T10:00:00Z",
        rows: [task],
        truncated: false,
      }),
    ).toBeNull();
  });

  it("reads the load and count documents without a schema version", () => {
    const loaded = {
      outcome: "loaded",
      generatedAt: "2026-11-22T12:00:00Z",
      rows: [task],
      truncated: false,
    };
    expect(parseLoadLinkedInSenderTasksResult(loaded)).toEqual(loaded);
    expect(
      parseLoadLinkedInSenderTasksResult({ ...loaded, schemaVersion: 1 }),
    ).toBeNull();
    expect(
      parseLoadLinkedInSenderTasksResult({ ...loaded, rows: [task, task] }),
    ).toBeNull();
    expect(
      parseLoadLinkedInSenderTasksResult({ outcome: "actor_forbidden" }),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(
      parseLoadLinkedInSenderTasksResult({ outcome: "not_found" }),
    ).toBeNull();
    expect(
      parseCountOpenLinkedInSenderTasksResult({ outcome: "loaded", count: 2 }),
    ).toEqual({ outcome: "loaded", count: 2 });
    expect(
      parseCountOpenLinkedInSenderTasksResult({ outcome: "loaded", count: -1 }),
    ).toBeNull();
  });

  it("keeps dismiss and restore outcomes closed and separate", () => {
    expect(
      parseDismissLinkedInSenderTaskResult({
        outcome: "dismissed",
        taskId: id(1),
      }),
    ).toEqual({ outcome: "dismissed", taskId: id(1) });
    expect(
      parseDismissLinkedInSenderTaskResult({ outcome: "not_open" }),
    ).toEqual({ outcome: "not_open" });
    expect(
      parseDismissLinkedInSenderTaskResult({ outcome: "work_completed" }),
    ).toBeNull();
    expect(
      parseDismissLinkedInSenderTaskResult({ outcome: "dedupe_conflict" }),
    ).toBeNull();
    expect(
      parseDismissLinkedInSenderTaskResult({
        outcome: "restored",
        taskId: id(1),
      }),
    ).toBeNull();
    expect(
      parseRestoreLinkedInSenderTaskResult({ outcome: "work_completed" }),
    ).toEqual({ outcome: "work_completed" });
    expect(
      parseRestoreLinkedInSenderTaskResult({
        outcome: "replayed",
        taskId: id(1),
      }),
    ).toEqual({ outcome: "replayed", taskId: id(1) });
    expect(
      parseRestoreLinkedInSenderTaskResult({ outcome: "not_open" }),
    ).toBeNull();
    expect(
      parseRestoreLinkedInSenderTaskResult({
        outcome: "restored",
        taskId: id(1),
        extra: true,
      }),
    ).toBeNull();
  });
});

describe("LinkedIn sender incident documents", () => {
  it("reads the Company incidents document", () => {
    const loaded = {
      outcome: "loaded",
      companyId: id(3),
      incidents: [incident],
      incidentsTruncated: false,
      eligibleMembers: [{ id: id(5), displayName: "Sample Owner" }],
      eligibleMembersTruncated: false,
    };
    expect(parseCompanyLinkedInSenderIncidents(loaded)).toEqual(loaded);
    expect(
      parseCompanyLinkedInSenderIncidents({
        ...loaded,
        incidents: [{ ...incident, taskId: null }],
      }),
    ).toBeNull();
    expect(
      parseCompanyLinkedInSenderIncidents({
        ...loaded,
        incidents: [{ ...incident, openedBy: "manual" }],
      }),
    ).toBeNull();
    expect(
      parseCompanyLinkedInSenderIncidents({ outcome: "not_found" }),
    ).toEqual({ outcome: "not_found" });
  });

  it("reads the Role incident document", () => {
    const loaded = {
      outcome: "loaded",
      roleId: id(7),
      incident: roleIncident,
      incidentCount: 1,
    };
    expect(parseRoleLinkedInSenderIncident(loaded)).toEqual(loaded);
    expect(
      parseRoleLinkedInSenderIncident({
        ...loaded,
        incident: null,
        incidentCount: 0,
      }),
    ).not.toBeNull();
    expect(
      parseRoleLinkedInSenderIncident({ ...loaded, incidentCount: 0 }),
    ).toBeNull();
    expect(
      parseRoleLinkedInSenderIncident({ outcome: "actor_forbidden" }),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it("reads owner change commands and results exactly", () => {
    const command = {
      incidentId: id(2),
      targetMemberId: id(5),
      expectedOwnerLockVersion: 0,
      idempotencyKey: id(8),
      correlationId: id(9),
    };
    expect(parseChangeLinkedInSenderIncidentOwnerCommand(command)).toEqual(
      command,
    );
    expect(
      parseChangeLinkedInSenderIncidentOwnerCommand({
        ...command,
        expectedOwnerLockVersion: "0",
      }),
    ).toBeNull();
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({
        outcome: "claimed",
        incidentId: id(2),
        ownerMemberId: id(5),
        ownerLockVersion: 1,
      }),
    ).toMatchObject({ outcome: "claimed", ownerLockVersion: 1 });
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({
        outcome: "state_conflict",
        ownerMemberId: id(6),
        ownerLockVersion: 2,
      }),
    ).toEqual({
      outcome: "state_conflict",
      ownerMemberId: id(6),
      ownerLockVersion: 2,
    });
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({
        outcome: "state_conflict",
      }),
    ).toBeNull();
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({
        outcome: "unchanged",
        incidentId: id(2),
        ownerMemberId: id(5),
        ownerLockVersion: 1,
      }),
    ).toEqual({
      outcome: "unchanged",
      incidentId: id(2),
      ownerMemberId: id(5),
      ownerLockVersion: 1,
    });
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({ outcome: "unchanged" }),
    ).toBeNull();
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({ outcome: "resolved" }),
    ).toEqual({ outcome: "resolved" });
    expect(
      parseChangeLinkedInSenderIncidentOwnerResult({ outcome: "dismissed" }),
    ).toBeNull();
  });

  it("reads scope commands exactly", () => {
    expect(parseLinkedInSenderCompanyScope({ companyId: id(3) })).toEqual({
      companyId: id(3),
    });
    expect(parseLinkedInSenderCompanyScope({ companyId: "x" })).toBeNull();
    expect(
      parseLinkedInSenderRoleScope({ roleId: id(7), companyId: id(3) }),
    ).toBeNull();
  });
});
