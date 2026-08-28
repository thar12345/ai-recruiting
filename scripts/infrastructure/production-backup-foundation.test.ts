import assert from "node:assert/strict";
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
    "BackupBucket",
    "BackupBucketPolicy",
    "BackupKey",
    "BackupKeyAlias",
    "GitHubBackupRole",
    "GitHubOidcProvider",
    "RestoreRole",
  ]);
  assert.deepEqual(Object.keys(template.Outputs).sort(), [
    "AccessLogBucketName",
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
    JSON.stringify(restoreRole.Properties.AssumeRolePolicyDocument).includes(
      "${AWS::AccountId}:role/${RestorePrincipalRolePath}",
    ),
    true,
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
