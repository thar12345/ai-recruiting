# Production backup AWS foundation

This directory owns the AWS destination for an independent production backup.
The CloudFormation stack creates only:

- a retained, versioned, private S3 backup bucket in `us-east-1`;
- a retained, rotating KMS key and stable alias for backup encryption;
- a separate retained SSE-S3 bucket for S3 server access logs;
- a GitHub Actions role that can upload and verify, but cannot delete, backups;
- a read-only restore role trusted by one exact same-account recovery role and
  the exact protected GitHub recovery environment;
- the GitHub Actions OIDC provider when the account does not already have one;
- an hourly read-only completion monitor with 30-day logs; and
- encrypted CloudWatch alarms delivered to one company-owned email address
  through SNS.

The monitor uses the account's unreserved Lambda concurrency. Its 30-second
timeout and read-only metric publication make a rare overlapping invocation
safe; reserving one execution fails in accounts whose total concurrency quota
is the AWS minimum of 10.

The template is
[`production-backup-foundation.json`](./production-backup-foundation.json). Its
fixed stack name is `provena-production-backup-foundation` and its deterministic
bucket names include the target AWS account ID and region.

**Live status (August 28, 2026):** this template has not been deployed. The
configured `browser-login` AWS session is expired and its current login
configuration resolves through the root identity, which this runbook forbids.
The protected backup workflow exists in the repository, but no production or
recovery Supabase project exists, the `production-backup` GitHub environment
contains zero variables and zero secrets, and the `production-recovery` GitHub
environment does not exist. Do not treat the checked template or either trust
path as functioning infrastructure until every applicable verification below
and the corresponding protected workflow run succeed.

## Decisions required before the first deployment

Use the company-controlled AWS account, not a personal account. The account
owner must select a stable, same-account IAM **role** whose named recovery
operators are allowed to assume the generated read-only restore role. Do not
use the root principal, an IAM user, the current temporary session ARN, an
account-wide principal, or a wildcard. Record the selected role and its primary
and backup owners in the company infrastructure inventory.

The stack does not create or guess that recovery-operator role. Its path and
name, without the `arn:aws:iam::<account-id>:role/` prefix, are the required
`RestorePrincipalRolePath` parameter. The template constructs the ARN with the
deploying account ID, so cross-account restore trust cannot be supplied. The
same generated restore role also trusts only the repository's exact
`production-recovery` GitHub OIDC subject; it grants both callers the same
read-only S3/KMS policy.

Select a company-owned alert email with a named primary owner. Prefer a
distribution list that reaches a named backup owner as well. If the owner
explicitly chooses a single-recipient address, record that coverage gap in the
infrastructure inventory and treat alarm handoff as incomplete until a backup
owner is added. The exact address is the required `AlarmNotificationEmail`
parameter. The recipient must accept the SNS confirmation email after
deployment; an unconfirmed subscription receives no alarms and is a failed
deployment check.

If the account requires an IAM permissions boundary, a CloudFormation service
role, mandatory tags beyond the checked template, or an Organizations service
control policy exception, add that reviewed account contract before deploying.
Do not bypass it from an administrator session.

## Preflight

Authenticate both CLIs, then use explicit target values on every AWS command.
The existing AWS session must be refreshed and changed to an approved non-root
company role before continuing:

```sh
aws login --profile browser-login
gh auth status

export PROVENA_AWS_PROFILE=browser-login
export PROVENA_AWS_REGION=us-east-1
export PROVENA_AWS_STACK=provena-production-backup-foundation
export PROVENA_RESTORE_PRINCIPAL_ROLE_PATH='<optional-path>/<recovery-operator-role>'
export PROVENA_ALARM_NOTIFICATION_EMAIL='<company-owned-alert-distribution@example.com>'

aws sts get-caller-identity \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --query '{Account:Account,Arn:Arn}'
```

Stop if the caller is root or the account is not the company-controlled target.
Set the account ID only after that check:

```sh
export PROVENA_AWS_ACCOUNT_ID="$(aws sts get-caller-identity \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --query Account \
  --output text)"

export PROVENA_BACKUP_BUCKET="provena-production-backups-${PROVENA_AWS_ACCOUNT_ID}-${PROVENA_AWS_REGION}"
export PROVENA_ACCESS_LOG_BUCKET="provena-production-backup-access-logs-${PROVENA_AWS_ACCOUNT_ID}-${PROVENA_AWS_REGION}"
export PROVENA_RESTORE_PRINCIPAL_ARN="arn:aws:iam::${PROVENA_AWS_ACCOUNT_ID}:role/${PROVENA_RESTORE_PRINCIPAL_ROLE_PATH}"
```

Verify the recovery role exists and that its returned ARN exactly equals
`PROVENA_RESTORE_PRINCIPAL_ARN`. The `--role-name` value is the final role-name
component, without an ARN path:

```sh
aws iam get-role \
  --profile "$PROVENA_AWS_PROFILE" \
  --role-name '<recovery-operator-role>' \
  --query 'Role.{Arn:Arn,PermissionsBoundary:PermissionsBoundary}'
```

The repository uses GitHub's immutable OIDC subject because it was created
after the July 15, 2026 rollout. Re-read the live contract immediately before
every deployment:

```sh
gh api repos/provena-eng/provena-os \
  --jq '{id,owner_id:.owner.id,default_branch}'
gh api repos/provena-eng/provena-os/actions/oidc/customization/sub
gh api repos/provena-eng/provena-os/environments/production-backup \
  --jq '{name,deployment_branch_policy,protection_rules:[.protection_rules[].type]}'
gh api repos/provena-eng/provena-os/environments/production-backup/deployment-branch-policies \
  --jq '{total_count,policies:[.branch_policies[]|{name,type}]}'
gh api repos/provena-eng/provena-os/environments/production-recovery \
  --jq '{name,deployment_branch_policy,protection_rules:[.protection_rules[].type]}'
gh api repos/provena-eng/provena-os/environments/production-recovery/deployment-branch-policies \
  --jq '{total_count,policies:[.branch_policies[]|{name,type}]}'
export PROVENA_MAIN_RULESET_ID="$(gh api \
  'repos/provena-eng/provena-os/rulesets?includes_parents=true' \
  --jq 'map(select(.name == "protect-main" and .source_type == "Repository")) | if length == 1 then .[0].id else error("expected one protect-main ruleset") end')"
gh api "repos/provena-eng/provena-os/rulesets/${PROVENA_MAIN_RULESET_ID}" \
  --jq '{name,enforcement,bypass_actors,current_user_can_bypass,conditions,rules}'
gh api repos/provena-eng/provena-os/rules/branches/main \
  --jq '[.[]|{ruleset_id,ruleset_source,type,parameters}]'
```

The repository and owner IDs must be `1346527154` and `314539554`, and
`sub_claim_prefix` must be
`repo:provena-eng@314539554/provena-os@1346527154`. The write/verify role trusts
only the backup subject, while the read-only restore role trusts only the
recovery subject in addition to its exact same-account operator role:

```text
repo:provena-eng@314539554/provena-os@1346527154:environment:production-backup
repo:provena-eng@314539554/provena-os@1346527154:environment:production-recovery
```

The `production-backup` and `production-recovery` environments must each use
custom branch policies and have exactly one `branch` policy named `main` before
this template is deployed. Verify their current existence, protection, and
outstanding setup actions against the canonical environment contract below. If
either environment is missing or its policy differs, stop before creating an AWS
change set. GitHub can auto-create a referenced missing environment without
protection, and an environment OIDC subject does not also carry the branch ref.

The canonical repository and environment protection requirements, verified
live state, and outstanding pre-production actions are maintained in
[Environments, Secrets, and Deployment](../../docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md).
Re-run the inventory above immediately before deployment and stop if any
effective setting differs from that contract. Do not copy a dated check name,
approval count, or owner count into this runbook.

If any repository, OIDC, environment, branch-policy, or effective main-rule
value differs, update and review the infrastructure contract before deployment.

Inventory the account before creating a change set:

```sh
aws configure list --profile "$PROVENA_AWS_PROFILE"
aws s3control get-public-access-block \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --account-id "$PROVENA_AWS_ACCOUNT_ID"
aws cloudformation describe-stacks \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK"
aws iam list-open-id-connect-providers \
  --profile "$PROVENA_AWS_PROFILE"
aws kms list-aliases \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --query "Aliases[?AliasName=='alias/provena-production-backup']"
aws s3api head-bucket \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_BACKUP_BUCKET"
aws s3api head-bucket \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_ACCESS_LOG_BUCKET"
```

`describe-stacks` and `head-bucket` normally report not-found before the first
deployment. An existing unmanaged stack, bucket, KMS alias, malformed GitHub
OIDC provider, or resource owned by another account is a stop condition. Import
or reconcile it explicitly; do not overwrite or adopt it blindly.

If the list contains the exact same-account provider, retrieve its live URL,
client IDs, and thumbprints rather than trusting the list projection:

```sh
export PROVENA_GITHUB_OIDC_PROVIDER_ARN="arn:aws:iam::${PROVENA_AWS_ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"

aws iam get-open-id-connect-provider \
  --profile "$PROVENA_AWS_PROFILE" \
  --open-id-connect-provider-arn "$PROVENA_GITHUB_OIDC_PROVIDER_ARN" \
  --query '{Url:Url,ClientIDList:ClientIDList,ThumbprintList:ThumbprintList}'
```

Require URL `token.actions.githubusercontent.com` and a client ID list containing
`sts.amazonaws.com`. Set `PROVENA_CREATE_GITHUB_OIDC_PROVIDER=false` only after
that verification. If the exact provider is absent, set it to `true`; the
template constructs or reuses only the deploying account's fixed provider ARN:

```sh
export PROVENA_CREATE_GITHUB_OIDC_PROVIDER=true
```

## Validate and deploy

Validate the template through CloudFormation:

```sh
aws cloudformation validate-template \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --template-body file://infrastructure/aws/production-backup-foundation.json
```

Create an explicit, non-executed change set. Use `CREATE` for the first stack
and `UPDATE` afterward, and use a unique reviewed name:

```sh
export PROVENA_AWS_CHANGE_SET=initial-reviewed-foundation
export PROVENA_AWS_CHANGE_SET_TYPE=CREATE

aws cloudformation create-change-set \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --change-set-name "$PROVENA_AWS_CHANGE_SET" \
  --change-set-type "$PROVENA_AWS_CHANGE_SET_TYPE" \
  --capabilities CAPABILITY_IAM \
  --template-body file://infrastructure/aws/production-backup-foundation.json \
  --parameters \
    "ParameterKey=CreateGitHubOidcProvider,ParameterValue=${PROVENA_CREATE_GITHUB_OIDC_PROVIDER}" \
    "ParameterKey=AlarmNotificationEmail,ParameterValue=${PROVENA_ALARM_NOTIFICATION_EMAIL}" \
    "ParameterKey=RestorePrincipalRolePath,ParameterValue=${PROVENA_RESTORE_PRINCIPAL_ROLE_PATH}" \
  --tags \
    Key=Application,Value=provena-os \
    Key=Environment,Value=production-backup \
    Key=ManagedBy,Value=cloudformation

aws cloudformation wait change-set-create-complete \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --change-set-name "$PROVENA_AWS_CHANGE_SET"

aws cloudformation describe-change-set \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --change-set-name "$PROVENA_AWS_CHANGE_SET" \
  --query '{Status:Status,ExecutionStatus:ExecutionStatus,Changes:Changes[*].ResourceChange.{Action:Action,LogicalResourceId:LogicalResourceId,ResourceType:ResourceType,Replacement:Replacement}}'
```

Review every IAM, KMS, S3, replacement, and retained-resource change before
execution. Then execute the reviewed change set and wait for the matching
`stack-create-complete` or `stack-update-complete` waiter:

```sh
aws cloudformation execute-change-set \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --change-set-name "$PROVENA_AWS_CHANGE_SET"

aws cloudformation wait stack-create-complete \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK"

aws cloudformation update-termination-protection \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --enable-termination-protection
```

## Post-deployment verification

Record the non-secret outputs in the company infrastructure inventory:

```sh
aws cloudformation describe-stacks \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --query 'Stacks[0].{Status:StackStatus,TerminationProtection:EnableTerminationProtection,Outputs:Outputs}'

export PROVENA_RESTORE_ROLE_ARN="$(aws cloudformation describe-stacks \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='RestoreRoleArn'].OutputValue | [0]" \
  --output text)"
test -n "$PROVENA_RESTORE_ROLE_ARN"

aws s3api get-public-access-block \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_BACKUP_BUCKET"
aws s3api get-bucket-encryption \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_BACKUP_BUCKET"
aws s3api get-bucket-versioning \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_BACKUP_BUCKET"
aws s3api get-bucket-logging \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --bucket "$PROVENA_BACKUP_BUCKET"
aws kms get-key-rotation-status \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --key-id alias/provena-production-backup
```

Retrieve the alarm topic output, confirm its email subscription, and inspect
the monitor and alarms:

```sh
export PROVENA_ALARM_TOPIC_ARN="$(aws cloudformation describe-stacks \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='AlarmTopicArn'].OutputValue | [0]" \
  --output text)"

aws sns list-subscriptions-by-topic \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --topic-arn "$PROVENA_ALARM_TOPIC_ARN" \
  --query 'Subscriptions[].{Protocol:Protocol,Endpoint:Endpoint,Status:SubscriptionArn}'
aws events describe-rule \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --name provena-production-backup-monitor
aws lambda get-function-configuration \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --function-name provena-production-backup-monitor \
  --query '{State:State,Runtime:Runtime,Timeout:Timeout,LastUpdateStatus:LastUpdateStatus}'
aws cloudwatch describe-alarms \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --alarm-name-prefix provena-production-backup- \
  --query 'MetricAlarms[].{Name:AlarmName,State:StateValue,Metric:MetricName,Missing:TreatMissingData}'
```

Open the AWS confirmation email and accept it, then repeat
`list-subscriptions-by-topic`. Require one `email` subscription whose endpoint
exactly matches `PROVENA_ALARM_NOTIFICATION_EMAIL` and whose status is an ARN,
not `PendingConfirmation`. Exercise the real CloudWatch-to-encrypted-SNS path
and confirm both test state-change messages arrive:

```sh
aws cloudwatch set-alarm-state \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --alarm-name provena-production-backup-unhealthy \
  --state-value OK \
  --state-reason 'Notification-path test reset; no production recovery claim'
aws cloudwatch set-alarm-state \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --alarm-name provena-production-backup-unhealthy \
  --state-value ALARM \
  --state-reason 'Notification-path test only; no production backup failure'
```

The next scheduled metric evaluation replaces the temporary test state.

Exercise the real workflow-failure metric rather than only forcing alarm state.
Publish `1`, require an `ALARM` state/history entry and email, then publish `0`
and require the alarm to return to `OK`:

```sh
aws cloudwatch put-metric-data \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --namespace Provena/ProductionBackup \
  --metric-data 'MetricName=WorkflowFailure,Dimensions=[{Name=Environment,Value=production}],Value=1,Unit=Count'
aws cloudwatch describe-alarms \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --alarm-names provena-production-backup-workflow-failed \
  --query 'MetricAlarms[0].{State:StateValue,Reason:StateReason}'
aws cloudwatch put-metric-data \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --namespace Provena/ProductionBackup \
  --metric-data 'MetricName=WorkflowFailure,Dimensions=[{Name=Environment,Value=production}],Value=0,Unit=Count'
aws cloudwatch describe-alarm-history \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --alarm-name provena-production-backup-workflow-failed \
  --history-item-type StateUpdate \
  --max-records 10 \
  --query 'AlarmHistoryItems[].{Time:Timestamp,Summary:HistorySummary}'
```

Repeat the read-only state/history commands as CloudWatch evaluates each
one-minute period. The failure alarm is an edge notification: missing data is
healthy and it intentionally has no `OK` notification. Actual backup recovery
is proven by a later successful protected run plus the completion-health and
freshness alarms, which do send `OK` notifications.

The hourly monitor reads only exact versioned `completions/` objects, validates
the newest current completion record and its SSE-KMS key, and publishes
`CompletionHealthy` plus `CompletionAgeSeconds` in
`Provena/ProductionBackup`. The unhealthy alarm treats a missing health metric
as a failure; the stale alarm fires at 26 hours. The protected backup workflow
also publishes `WorkflowFailure=0|1`, so a reachable failed run alerts without
waiting for the stale threshold. Hard cancellation or an AWS credential failure
can prevent that immediate metric; the independent hourly monitor remains the
backstop.

The monitor accepts completion records up to 8 MiB and has 256 MiB of memory.
If the completion inventory approaches that bound or the protected workflow's
30-minute budget, revise the execution and monitor limits together before a
valid backup can be misclassified.

Start a drift detection and inspect its final result:

```sh
export PROVENA_AWS_DRIFT_ID="$(aws cloudformation detect-stack-drift \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-name "$PROVENA_AWS_STACK" \
  --query StackDriftDetectionId \
  --output text)"

aws cloudformation describe-stack-drift-detection-status \
  --profile "$PROVENA_AWS_PROFILE" \
  --region "$PROVENA_AWS_REGION" \
  --stack-drift-detection-id "$PROVENA_AWS_DRIFT_ID"
```

Repeat the final read-only command until `DetectionStatus` is
`DETECTION_COMPLETE`, then require `StackDriftStatus` to be `IN_SYNC`. The AWS
CLI has no CloudFormation drift-detection waiter.

Do not upload production data merely to test this foundation. After the stack
is verified, copy its exact `BackupBucketName`, `BackupKmsKeyArn`, and
`GitHubBackupRoleArn` outputs into the protected `production-backup` environment
variables `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, and
`AWS_BACKUP_ROLE_ARN`, and set `AWS_REGION=us-east-1`. Copy the same bucket and
KMS outputs plus `RestoreRoleArn` into the protected `production-recovery`
environment as `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, and
`AWS_RESTORE_ROLE_ARN`, with `AWS_REGION=us-east-1`. These are non-secret
identifiers; never add long-lived AWS access keys to either environment. Then
follow the
[backup bring-up runbook](../../docs/OPERATIONS_RUNBOOKS.md#bring-up-production-backup-execution)
to provision `provena_backup_login`, add the production Supabase/Storage values,
and run the checked workflow once manually. The backup publisher validates this
stack's account, region, versioning, public-access block, KMS key, and assumed
role again on every run.

Backup execution, classification, exact-version recovery verification in an
isolated local PostgreSQL database, and external completion/failure alerting are
checked in. The hosted-recovery AWS trust path is also checked, but no live
`production-recovery` environment, recovery Supabase project, credentials, or
successful hosted exercise exists. Retention deletion is not implemented.
Until this stack is deployed, the email subscription is confirmed, and real
protected runs verify both paths, the checked infrastructure remains code rather
than operational evidence.

## Retained-resource warning

The backup bucket, access-log bucket, both bucket policies, backup KMS key and
alias, alarm KMS key, and stack-created OIDC provider use both
`DeletionPolicy: Retain` and
`UpdateReplacePolicy: Retain`. Deleting the stack or replacing one of those
resources does not delete the retained AWS resource, its security policy, or
its data. The KMS key has a 30-day pending-deletion window, but this template
never schedules deletion.

The backup bucket deliberately has no object-expiration rule and no Object Lock.
The checked operations policy requires 35 daily and 12 monthly snapshots, but
automated deletion and immutable retention remain pending legal review. The
checked backup execution owns `runs/` and `completions/` prefixes and has no
delete permission. Do not add deletion until that decision is recorded.
