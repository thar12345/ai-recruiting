import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

type JsonObject = Record<string, unknown>;

interface CloudFormationResource extends JsonObject {
  readonly Type: string;
  readonly Condition?: string;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
  readonly Properties: JsonObject;
}

interface CloudFormationTemplate extends JsonObject {
  readonly Outputs: JsonObject;
  readonly Parameters: JsonObject;
  readonly Resources: Record<string, CloudFormationResource>;
  readonly Rules: JsonObject;
}

const templatePath = fileURLToPath(
  new URL(
    "../../infrastructure/aws/production-backup-foundation.json",
    import.meta.url,
  ),
);
const template = JSON.parse(
  readFileSync(templatePath, "utf8"),
) as CloudFormationTemplate;

function object(value: unknown): JsonObject {
  assert.equal(typeof value, "object");
  assert.notEqual(value, null);
  assert.equal(Array.isArray(value), false);
  return value as JsonObject;
}

function array(value: unknown): readonly unknown[] {
  assert.ok(Array.isArray(value));
  return value;
}

function actions(role: CloudFormationResource): readonly string[] {
  const policies = array(role.Properties.Policies);
  assert.equal(policies.length, 1);
  const document = object(object(policies[0]).PolicyDocument);
  return array(document.Statement).flatMap((statement) => {
    const action = object(statement).Action;
    return typeof action === "string"
      ? [action]
      : array(action).map((entry) => {
          assert.equal(typeof entry, "string");
          return entry as string;
        });
  });
}

test("defines only the production backup foundation resources and outputs", () => {
  assert.deepEqual(Object.keys(template.Resources).sort(), [
    "AccessLogBucket",
    "AccessLogBucketPolicy",
    "AlarmEmailSubscription",
    "AlarmKey",
    "AlarmTopic",
    "AlarmTopicPolicy",
    "BackupBucket",
    "BackupBucketPolicy",
    "BackupCompletionStaleAlarm",
    "BackupCompletionUnhealthyAlarm",
    "BackupKey",
    "BackupKeyAlias",
    "BackupMonitorFunction",
    "BackupMonitorInvokePermission",
    "BackupMonitorLogGroup",
    "BackupMonitorRole",
    "BackupMonitorSchedule",
    "BackupWorkflowFailureAlarm",
    "GitHubBackupRole",
    "GitHubOidcProvider",
    "RestoreRole",
  ]);
  assert.deepEqual(Object.keys(template.Outputs).sort(), [
    "AccessLogBucketName",
    "AlarmTopicArn",
    "BackupBucketArn",
    "BackupBucketName",
    "BackupKmsAlias",
    "BackupKmsKeyArn",
    "GitHubBackupRoleArn",
    "GitHubOidcProviderArn",
    "Region",
    "RestoreRoleArn",
  ]);
  assert.deepEqual(Object.keys(template.Parameters).sort(), [
    "AlarmNotificationEmail",
    "CreateGitHubOidcProvider",
    "RestorePrincipalRolePath",
  ]);
  assert.match(JSON.stringify(template.Rules), /us-east-1/);
});

test("retains encrypted, private, versioned backups with separate access logs", () => {
  const retained = [
    template.Resources.GitHubOidcProvider,
    template.Resources.BackupKey,
    template.Resources.BackupKeyAlias,
    template.Resources.AlarmKey,
    template.Resources.AccessLogBucket,
    template.Resources.AccessLogBucketPolicy,
    template.Resources.BackupBucket,
    template.Resources.BackupBucketPolicy,
  ];
  for (const resource of retained) {
    assert.ok(resource);
    assert.equal(resource.DeletionPolicy, "Retain");
    assert.equal(resource.UpdateReplacePolicy, "Retain");
  }

  const key = template.Resources.BackupKey;
  const backup = template.Resources.BackupBucket;
  const accessLogs = template.Resources.AccessLogBucket;
  assert.ok(key && backup && accessLogs);
  assert.equal(key.Properties.EnableKeyRotation, true);
  assert.equal(key.Properties.RotationPeriodInDays, 365);
  assert.equal(key.Properties.PendingWindowInDays, 30);

  assert.deepEqual(backup.Properties.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true,
    BlockPublicPolicy: true,
    IgnorePublicAcls: true,
    RestrictPublicBuckets: true,
  });
  assert.deepEqual(backup.Properties.VersioningConfiguration, {
    Status: "Enabled",
  });
  assert.match(JSON.stringify(backup.Properties.BucketEncryption), /aws:kms/);
  assert.match(JSON.stringify(backup.Properties.BucketEncryption), /BackupKey/);
  assert.match(
    JSON.stringify(backup.Properties.LoggingConfiguration),
    /AccessLogBucket/,
  );
  assert.match(
    JSON.stringify(accessLogs.Properties.BucketEncryption),
    /AES256/,
  );
  assert.doesNotMatch(
    JSON.stringify(accessLogs.Properties.BucketEncryption),
    /aws:kms/,
  );

  const backupLifecycle = JSON.stringify(
    backup.Properties.LifecycleConfiguration,
  );
  assert.match(backupLifecycle, /AbortIncompleteMultipartUploads/);
  assert.doesNotMatch(backupLifecycle, /ExpirationInDays/);
  assert.equal("ObjectLockEnabled" in backup.Properties, false);
});

test("trusts only the live immutable GitHub environment subject", () => {
  const provider = template.Resources.GitHubOidcProvider;
  const role = template.Resources.GitHubBackupRole;
  assert.ok(provider && role);
  assert.equal(
    provider.Properties.Url,
    "https://token.actions.githubusercontent.com",
  );
  assert.deepEqual(provider.Properties.ClientIdList, ["sts.amazonaws.com"]);

  const trust = JSON.stringify(role.Properties.AssumeRolePolicyDocument);
  assert.match(trust, /sts:AssumeRoleWithWebIdentity/);
  assert.match(trust, /token\.actions\.githubusercontent\.com:aud/);
  assert.match(trust, /sts\.amazonaws\.com/);
  assert.match(
    trust,
    /repo:provena-eng@314539554\/provena-os@1346527154:environment:production-backup/,
  );
  assert.doesNotMatch(
    trust,
    /repo:provena-eng\/provena-os:environment:production-backup/,
  );
});

test("trusts the recovery operator and exact recovery GitHub environment", () => {
  const backupRole = template.Resources.GitHubBackupRole;
  const restoreRole = template.Resources.RestoreRole;
  assert.ok(backupRole && restoreRole);

  const backupTrust = array(
    object(backupRole.Properties.AssumeRolePolicyDocument).Statement,
  );
  const restoreTrust = array(
    object(restoreRole.Properties.AssumeRolePolicyDocument).Statement,
  );
  assert.equal(backupTrust.length, 1);
  assert.equal(restoreTrust.length, 2);

  const operator = object(restoreTrust[0]);
  assert.deepEqual(operator, {
    Action: "sts:AssumeRole",
    Effect: "Allow",
    Principal: {
      AWS: {
        "Fn::Sub":
          "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/${RestorePrincipalRolePath}",
      },
    },
  });

  const backupGitHub = object(backupTrust[0]);
  const recoveryGitHub = object(restoreTrust[1]);
  assert.deepEqual(recoveryGitHub, {
    Action: "sts:AssumeRoleWithWebIdentity",
    Condition: {
      StringEquals: {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub":
          "repo:provena-eng@314539554/provena-os@1346527154:environment:production-recovery",
      },
    },
    Effect: "Allow",
    Principal: backupGitHub.Principal,
  });
});

test("keeps backup and restore roles least privilege", () => {
  const backupRole = template.Resources.GitHubBackupRole;
  const restoreRole = template.Resources.RestoreRole;
  assert.ok(backupRole && restoreRole);

  const backupActions = actions(backupRole);
  assert.ok(backupActions.includes("s3:PutObject"));
  assert.ok(backupActions.includes("s3:GetObject"));
  assert.ok(backupActions.includes("s3:GetBucketPublicAccessBlock"));
  assert.ok(backupActions.includes("s3:GetBucketVersioning"));
  assert.ok(backupActions.includes("s3:GetEncryptionConfiguration"));
  assert.ok(backupActions.includes("kms:Encrypt"));
  assert.ok(backupActions.includes("kms:Decrypt"));
  assert.equal(
    backupActions.some((action) => action.includes("Delete")),
    false,
  );
  assert.equal(
    backupActions.some((action) => action === "s3:*"),
    false,
  );
  assert.equal(
    backupActions.some((action) => action === "kms:*"),
    false,
  );
  assert.equal(
    backupActions.some((action) => action.startsWith("iam:")),
    false,
  );

  const restoreActions = actions(restoreRole);
  assert.deepEqual([...restoreActions].sort(), [
    "kms:Decrypt",
    "kms:DescribeKey",
    "s3:GetBucketLocation",
    "s3:GetObject",
    "s3:GetObjectVersion",
    "s3:ListBucket",
    "s3:ListBucketVersions",
  ]);
  assert.equal(
    restoreActions.some((action) => action.startsWith("cloudwatch:")),
    false,
  );

  const rolePolicies = `${JSON.stringify(backupRole.Properties.Policies)}${JSON.stringify(restoreRole.Properties.Policies)}`;
  assert.match(rolePolicies, /kms:ViaService/);
  assert.match(rolePolicies, /kms:EncryptionContext:aws:s3:arn/);
  assert.match(rolePolicies, /s3\.\$\{AWS::Region\}\.\$\{AWS::URLSuffix\}/);

  const bucketPolicy = JSON.stringify(
    template.Resources.BackupBucketPolicy?.Properties.PolicyDocument,
  );
  assert.match(bucketPolicy, /DenyInsecureTransport/);
  assert.match(bucketPolicy, /DenyUploadsWithoutKms/);
  assert.match(bucketPolicy, /DenyUploadsWithWrongKmsKey/);
});

test("checks retained completion evidence hourly with least privilege", () => {
  const monitor = template.Resources.BackupMonitorFunction;
  const role = template.Resources.BackupMonitorRole;
  const schedule = template.Resources.BackupMonitorSchedule;
  const permission = template.Resources.BackupMonitorInvokePermission;
  const logs = template.Resources.BackupMonitorLogGroup;
  assert.ok(monitor && role && schedule && permission && logs);

  assert.equal(
    monitor.Properties.FunctionName,
    "provena-production-backup-monitor",
  );
  assert.equal(monitor.Properties.Runtime, "python3.14");
  assert.equal(monitor.Properties.Handler, "index.handler");
  assert.equal(monitor.Properties.MemorySize, 256);
  assert.equal(monitor.Properties.Timeout, 30);
  assert.equal(monitor.Properties.ReservedConcurrentExecutions, undefined);
  assert.equal(schedule.Properties.ScheduleExpression, "cron(47 * * * ? *)");
  assert.equal(schedule.Properties.State, "ENABLED");
  const targets = array(schedule.Properties.Targets);
  assert.equal(object(targets[0]).Id, "BackupMonitor");
  assert.deepEqual(object(targets[0]).RetryPolicy, {
    MaximumEventAgeInSeconds: 3600,
    MaximumRetryAttempts: 2,
  });
  assert.equal(logs.Properties.RetentionInDays, 30);
  assert.match(JSON.stringify(permission.Properties), /BackupMonitorSchedule/);

  assert.deepEqual([...actions(role)].sort(), [
    "cloudwatch:PutMetricData",
    "kms:Decrypt",
    "logs:CreateLogStream",
    "logs:PutLogEvents",
    "s3:GetObjectVersion",
    "s3:ListBucketVersions",
  ]);
  const policy = JSON.stringify(role.Properties.Policies);
  assert.match(policy, /completions\//);
  assert.match(policy, /Provena\/ProductionBackup/);
  assert.match(policy, /cloudwatch:namespace/);
  assert.match(policy, /kms:ViaService/);
  assert.doesNotMatch(policy, /s3:Delete|s3:\*|kms:\*/);

  const code = object(monitor.Properties.Code).ZipFile;
  assert.equal(typeof code, "string");
  const compilation = spawnSync(
    "python3",
    ["-c", "import sys; compile(sys.stdin.read(), '<monitor>', 'exec')"],
    { encoding: "utf8", input: code as string },
  );
  assert.equal(compilation.status, 0, compilation.stderr);
  assert.match(code as string, /list_object_versions/);
  assert.match(code as string, /VersionId/);
  assert.match(code as string, /CompletionHealthy/);
  assert.match(code as string, /CompletionAgeSeconds/);
  assert.match(code as string, /MAX_COMPLETION_BYTES = 8 \* 1024 \* 1024/);
});

test("routes encrypted backup alarms to one confirmed company email", () => {
  const key = template.Resources.AlarmKey;
  const topic = template.Resources.AlarmTopic;
  const policy = template.Resources.AlarmTopicPolicy;
  const subscription = template.Resources.AlarmEmailSubscription;
  assert.ok(key && topic && policy && subscription);

  assert.equal(key.DeletionPolicy, "Retain");
  assert.equal(key.UpdateReplacePolicy, "Retain");
  assert.equal(key.Properties.EnableKeyRotation, true);
  assert.match(JSON.stringify(topic.Properties.KmsMasterKeyId), /AlarmKey/);
  assert.equal(topic.Properties.SignatureVersion, "2");
  assert.equal(subscription.Properties.Protocol, "email");
  assert.match(
    JSON.stringify(subscription.Properties.Endpoint),
    /AlarmNotificationEmail/,
  );

  const keyPolicy = JSON.stringify(key.Properties.KeyPolicy);
  const topicPolicy = JSON.stringify(policy.Properties.PolicyDocument);
  for (const document of [keyPolicy, topicPolicy]) {
    assert.match(document, /cloudwatch\.amazonaws\.com/);
    assert.match(document, /aws:SourceAccount/);
    assert.match(document, /provena-production-backup-\*/);
  }
  assert.match(keyPolicy, /kms:GenerateDataKey\*/);
  assert.match(keyPolicy, /sns\.amazonaws\.com/);
  assert.match(keyPolicy, /kms:EncryptionContext:aws:sns:topicArn/);
  assert.match(topicPolicy, /sns:Publish/);
});

test("alerts on unhealthy, stale, and failed production backups", () => {
  const unhealthy = template.Resources.BackupCompletionUnhealthyAlarm;
  const stale = template.Resources.BackupCompletionStaleAlarm;
  const workflow = template.Resources.BackupWorkflowFailureAlarm;
  assert.ok(unhealthy && stale && workflow);

  assert.deepEqual(unhealthy.Properties, {
    AlarmActions: [{ Ref: "AlarmTopic" }],
    AlarmDescription:
      "The newest retained production backup completion is missing, unreadable, deleted, overwritten, or malformed. https://github.com/provena-eng/provena-os/blob/main/docs/OPERATIONS_RUNBOOKS.md#runbook-production-backup-alarm",
    AlarmName: "provena-production-backup-unhealthy",
    ComparisonOperator: "LessThanThreshold",
    DatapointsToAlarm: 1,
    Dimensions: [{ Name: "Environment", Value: "production" }],
    EvaluationPeriods: 1,
    MetricName: "CompletionHealthy",
    Namespace: "Provena/ProductionBackup",
    OKActions: [{ Ref: "AlarmTopic" }],
    Period: 3600,
    Statistic: "Minimum",
    Threshold: 1,
    TreatMissingData: "breaching",
  });
  assert.equal(stale.Properties.MetricName, "CompletionAgeSeconds");
  assert.equal(stale.Properties.Threshold, 93_600);
  assert.equal(stale.Properties.TreatMissingData, "notBreaching");
  assert.deepEqual(stale.Properties.AlarmActions, [{ Ref: "AlarmTopic" }]);
  assert.deepEqual(stale.Properties.OKActions, [{ Ref: "AlarmTopic" }]);
  assert.equal(workflow.Properties.MetricName, "WorkflowFailure");
  assert.equal(workflow.Properties.Threshold, 1);
  assert.equal(workflow.Properties.Period, 60);
  assert.equal(workflow.Properties.TreatMissingData, "notBreaching");
  assert.deepEqual(workflow.Properties.AlarmActions, [{ Ref: "AlarmTopic" }]);
  assert.equal("OKActions" in workflow.Properties, false);

  for (const alarm of [unhealthy, stale, workflow]) {
    assert.match(
      String(alarm.Properties.AlarmDescription),
      /OPERATIONS_RUNBOOKS[.]md#runbook-production-backup-alarm/,
    );
  }

  const backupRolePolicy = JSON.stringify(
    template.Resources.GitHubBackupRole?.Properties.Policies,
  );
  assert.match(backupRolePolicy, /cloudwatch:PutMetricData/);
  assert.match(backupRolePolicy, /cloudwatch:namespace/);
  assert.match(backupRolePolicy, /Provena\/ProductionBackup/);
});
