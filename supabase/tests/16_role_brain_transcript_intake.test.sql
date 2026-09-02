begin;

select plan(40);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260902120000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'transcript intake records an additive schema revision'
);

select results_eq(
  $$select id, public, file_size_limit, allowed_mime_types
    from storage.buckets where id = 'intake-transcripts'$$,
  $$values (
    'intake-transcripts'::text,
    false,
    900000::bigint,
    array['text/plain', 'text/markdown', 'text/vtt']::text[]
  )$$,
  'the transcript bucket is private and bounded to supported text MIME types'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_proc as function_row
    where function_row.oid in (
      'private.authorize_intake_transcript_object(uuid,text)'::pg_catalog.regprocedure,
      'private.record_role_transcript(uuid,uuid,uuid,text,text,uuid,text,text,text,bigint,text,jsonb,timestamptz,timestamptz,uuid,uuid)'::pg_catalog.regprocedure,
      'private.load_role_brain_workspace(uuid,uuid,uuid)'::pg_catalog.regprocedure
    )
      and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  3,
  'all A2 functions are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(
      array[
        'private.record_role_transcript(uuid,uuid,uuid,text,text,uuid,text,text,text,bigint,text,jsonb,timestamptz,timestamptz,uuid,uuid)',
        'private.load_role_brain_workspace(uuid,uuid,uuid)'
      ]
    ) as signature(value)
    where pg_catalog.has_function_privilege(
      'provena_web', signature.value, 'EXECUTE'
    )
  ),
  2,
  'the web runtime reaches only the guarded transcript write and read'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_backup', 'provena_worker'
      ]
    ) as role_name(value)
    cross join pg_catalog.unnest(
      array[
        'private.record_role_transcript(uuid,uuid,uuid,text,text,uuid,text,text,text,bigint,text,jsonb,timestamptz,timestamptz,uuid,uuid)',
        'private.load_role_brain_workspace(uuid,uuid,uuid)'
      ]
    ) as signature(value)
    where pg_catalog.has_function_privilege(
      role_name.value, signature.value, 'EXECUTE'
    )
  ),
  'API, Auth, backup, and worker identities cannot execute A2 business commands'
);

select ok(
  not pg_catalog.has_schema_privilege('authenticated', 'private', 'USAGE')
    and pg_catalog.has_function_privilege(
      'authenticated',
      'private.authorize_intake_transcript_object(uuid,text)',
      'EXECUTE'
    )
    and not pg_catalog.has_function_privilege(
      'anon',
      'private.authorize_intake_transcript_object(uuid,text)',
      'EXECUTE'
    ),
  'only authenticated Storage policy evaluation reaches the membership helper'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.intake_transcripts', 'SELECT,INSERT,UPDATE,DELETE')
    and not pg_catalog.has_table_privilege('provena_web', 'app.transcript_lines', 'SELECT,INSERT,UPDATE,DELETE')
    and not pg_catalog.has_table_privilege('provena_web', 'app.file_artifacts', 'SELECT,INSERT,UPDATE,DELETE'),
  'the web runtime receives no direct transcript or artifact table access'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_policy as policy_row
    where policy_row.polrelid = 'storage.objects'::pg_catalog.regclass
      and policy_row.polname in (
        'intake_transcripts_member_insert',
        'intake_transcripts_member_select',
        'intake_transcripts_member_delete'
      )
  ),
  3,
  'private transcript objects have exact insert, select, and delete policies'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.load_role_brain_workspace(uuid,uuid,uuid)'::pg_catalog.regprocedure
  ) !~ '(sending_|campaign|suppression|slack|candidate)',
  'the A2 read contains no B-owned table or feature dependency'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000001601'),
  ('00000000-0000-4000-8000-000000001602'),
  ('00000000-0000-4000-8000-000000001603');

set local role provena_migrator;

insert into app.members (
  id,
  auth_user_id,
  email,
  display_name,
  status,
  revoked_at
)
values
  (
    '00000000-0000-4000-8000-000000001611',
    '00000000-0000-4000-8000-000000001601',
    'transcript-cpl@example.com',
    'Transcript CPL',
    'active',
    null
  ),
  (
    '00000000-0000-4000-8000-000000001612',
    '00000000-0000-4000-8000-000000001602',
    'revoked-transcript@example.com',
    'Revoked Transcript CPL',
    'revoked',
    '2026-09-01 00:00:00+00'
  ),
  (
    '00000000-0000-4000-8000-000000001613',
    '00000000-0000-4000-8000-000000001603',
    'other-transcript@example.com',
    'Other Transcript CPL',
    'active',
    null
  );

insert into app.companies (
  id, name, slug, status, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000001621',
    'Transcript Company',
    'transcript-company',
    'active',
    '00000000-0000-4000-8000-000000001611'
  ),
  (
    '00000000-0000-4000-8000-000000001622',
    'Other Transcript Company',
    'other-transcript-company',
    'active',
    '00000000-0000-4000-8000-000000001613'
  );

insert into app.roles (
  id,
  company_id,
  title,
  status,
  weekly_approval_target,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000001631',
    '00000000-0000-4000-8000-000000001621',
    'Transcript Role',
    'draft',
    3,
    '00000000-0000-4000-8000-000000001611'
  ),
  (
    '00000000-0000-4000-8000-000000001632',
    '00000000-0000-4000-8000-000000001622',
    'Other Transcript Role',
    'draft',
    3,
    '00000000-0000-4000-8000-000000001613'
  ),
  (
    '00000000-0000-4000-8000-000000001633',
    '00000000-0000-4000-8000-000000001621',
    'Brainless Transcript Role',
    'draft',
    3,
    '00000000-0000-4000-8000-000000001611'
  );

insert into app.role_brains (id, role_id)
values
  (
    '00000000-0000-4000-8000-000000001641',
    '00000000-0000-4000-8000-000000001631'
  ),
  (
    '00000000-0000-4000-8000-000000001642',
    '00000000-0000-4000-8000-000000001632'
  );

create temporary table transcript_payloads (
  name text primary key,
  raw_text text not null,
  content_checksum text not null,
  lines jsonb not null
) on commit drop;

insert into transcript_payloads (name, raw_text, content_checksum, lines)
select
  payload.name,
  payload.raw_text,
  pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(payload.raw_text, 'UTF8')),
    'hex'
  ),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'lineNumber', 1,
      'speakerLabel', null,
      'startedOffsetMs', null,
      'text', payload.raw_text,
      'contentChecksum', pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to(
            '1' || pg_catalog.chr(31) || pg_catalog.chr(31)
              || pg_catalog.chr(31) || payload.raw_text,
            'UTF8'
          )
        ),
        'hex'
      )
    )
  )
from (
  values
    ('first', 'Need outbound experience'),
    ('second', 'Remote in Canada'),
    ('upload', 'Experience with product-led growth')
) as payload(name, raw_text);

grant select on table transcript_payloads to provena_web;

select ok(
  private.authorize_intake_transcript_object(
    '00000000-0000-4000-8000-000000001601',
    '00000000-0000-4000-8000-000000001621/00000000-0000-4000-8000-000000001631/00000000-0000-4000-8000-000000001651/transcript.txt'
  ),
  'an active Member can access the exact Role-scoped opaque path'
);

select ok(
  not private.authorize_intake_transcript_object(
    '00000000-0000-4000-8000-000000001601',
    '00000000-0000-4000-8000-000000001622/00000000-0000-4000-8000-000000001631/00000000-0000-4000-8000-000000001651/transcript.txt'
  ),
  'a Company and Role path mismatch fails closed'
);

select ok(
  not private.authorize_intake_transcript_object(
    '00000000-0000-4000-8000-000000001601',
    '../00000000-0000-4000-8000-000000001631/transcript.txt'
  ),
  'a traversal-shaped object path fails closed'
);

select ok(
  not private.authorize_intake_transcript_object(
    '00000000-0000-4000-8000-000000001602',
    '00000000-0000-4000-8000-000000001621/00000000-0000-4000-8000-000000001631/00000000-0000-4000-8000-000000001651/transcript.txt'
  ),
  'a revoked Member cannot access transcript Storage with an unexpired JWT'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null,
      '2026-09-02 12:00:00+00',
      '00000000-0000-4000-8000-000000001661',
      '00000000-0000-4000-8000-000000001671'
    )
  ),
  'created',
  'an active paired Member records one pasted transcript'
);


select is(
  (select version_number from app.intake_transcripts where role_id = '00000000-0000-4000-8000-000000001631'),
  1,
  'the first transcript receives version one'
);

select is(
  (select pg_catalog.count(*)::integer from app.intake_transcripts where role_id = '00000000-0000-4000-8000-000000001631'),
  1,
  'one immutable transcript row is durable'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.transcript_lines as line_row
    join app.intake_transcripts as transcript_row on transcript_row.id = line_row.transcript_id
    where transcript_row.role_id = '00000000-0000-4000-8000-000000001631'
  ),
  1,
  'one stable source line is durable'
);

select ok(
  (
    select audit_row.after_json ?& array[
      'roleId', 'companyId', 'sourceKind', 'versionNumber', 'byteCount',
      'lineCount', 'parserVersion', 'artifactId'
    ]
      and not audit_row.after_json ?| array[
        'rawText', 'text', 'speakerLabel', 'originalFilename',
        'contentChecksum', 'sha256'
      ]
    from app.audit_events as audit_row
    where audit_row.action = 'role.transcript_recorded'
  ),
  'the transcript audit contains only redacted operational metadata'
);

select ok(
  (
    select audit_row.after_json::text
    from app.audit_events as audit_row
    where audit_row.action = 'role.transcript_recorded'
  ) not like '%Need outbound experience%',
  'the transcript body is absent from audit JSON'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null,
      '2026-09-02 12:05:00+00',
      '00000000-0000-4000-8000-000000001661',
      '00000000-0000-4000-8000-000000001672'
    )
  ),
  'replayed',
  'the same idempotency key and content replays despite a later capture time'
);


select is(
  (select pg_catalog.count(*)::integer from app.intake_transcripts where role_id = '00000000-0000-4000-8000-000000001631'),
  1,
  'an idempotent replay creates no duplicate transcript or lines'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'second'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'second'),
      (select lines from transcript_payloads where name = 'second'),
      null,
      '2026-09-02 12:06:00+00',
      '00000000-0000-4000-8000-000000001661',
      '00000000-0000-4000-8000-000000001673'
    )
  ),
  'idempotency_conflict',
  'one idempotency key cannot be reused for different transcript content'
);


select is(
  (select pg_catalog.count(*)::integer from app.intake_transcripts where role_id = '00000000-0000-4000-8000-000000001631'),
  1,
  'an idempotency conflict writes no transcript'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'second'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'second'),
      (select lines from transcript_payloads where name = 'second'),
      null,
      '2026-09-02 12:10:00+00',
      '00000000-0000-4000-8000-000000001662',
      '00000000-0000-4000-8000-000000001674'
    )
  ),
  'created',
  'a new idempotency key records the next transcript version'
);


select results_eq(
  $$select version_number from app.intake_transcripts
    where role_id = '00000000-0000-4000-8000-000000001631'
    order by version_number$$,
  $$values (1), (2)$$,
  'the locked Role sequence assigns increasing transcript versions'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001603',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null, now(),
      '00000000-0000-4000-8000-000000001663',
      '00000000-0000-4000-8000-000000001675'
    )
  ),
  'actor_forbidden',
  'a mismatched Member and Auth identity fails closed'
);

select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001612',
      '00000000-0000-4000-8000-000000001602',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null, now(),
      '00000000-0000-4000-8000-000000001664',
      '00000000-0000-4000-8000-000000001676'
    )
  ),
  'actor_forbidden',
  'a revoked Member cannot record a transcript'
);

select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000009999',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null, now(),
      '00000000-0000-4000-8000-000000001665',
      '00000000-0000-4000-8000-000000001677'
    )
  ),
  'role_not_found',
  'an unknown Role writes nothing'
);

select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001633',
      'granola_paste',
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null, now(),
      '00000000-0000-4000-8000-000000001669',
      '00000000-0000-4000-8000-000000001681'
    )
  ),
  'role_not_found',
  'a Role without its required Brain root cannot receive a transcript'
);

select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_paste',
      'Invalid checksum line',
      null, null, null, null, null,
      pg_catalog.encode(
        pg_catalog.sha256(pg_catalog.convert_to('Invalid checksum line', 'UTF8')),
        'hex'
      ),
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'lineNumber', 1,
          'speakerLabel', null,
          'startedOffsetMs', null,
          'text', 'Invalid checksum line',
          'contentChecksum', pg_catalog.repeat('0', 64)
        )
      ),
      null, now(),
      '00000000-0000-4000-8000-000000001666',
      '00000000-0000-4000-8000-000000001678'
    )
  ),
  'invalid_request',
  'a line checksum mismatch fails before any durable write'
);

select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      null,
      (select raw_text from transcript_payloads where name = 'first'),
      null, null, null, null, null,
      (select content_checksum from transcript_payloads where name = 'first'),
      (select lines from transcript_payloads where name = 'first'),
      null, now(),
      '00000000-0000-4000-8000-000000001668',
      '00000000-0000-4000-8000-000000001680'
    )
  ),
  'invalid_request',
  'a missing transcript source kind fails before any durable write'
);

select is(
  (
    select outcome
    from private.load_role_brain_workspace(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631'
    )
    limit 1
  ),
  'loaded',
  'an active paired Member can load the A2 workspace'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_brain_workspace(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631'
    ) as workspace
    where workspace.line_number is not null
  ),
  2,
  'the A2 workspace returns every stable persisted line'
);

select is(
  (
    select outcome
    from private.load_role_brain_workspace(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001603',
      '00000000-0000-4000-8000-000000001631'
    )
  ),
  'actor_forbidden',
  'the A2 read rejects a mismatched Member pair'
);

select is(
  (
    select outcome
    from private.load_role_brain_workspace(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000009999'
    )
  ),
  'role_not_found',
  'the A2 read does not leak an unknown Role'
);


select throws_ok(
  $$update app.intake_transcripts set captured_at = now() where role_id = '00000000-0000-4000-8000-000000001631'$$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'persisted transcript versions remain immutable'
);


select is(
  (
    select outcome
    from private.record_role_transcript(
      '00000000-0000-4000-8000-000000001611',
      '00000000-0000-4000-8000-000000001601',
      '00000000-0000-4000-8000-000000001631',
      'granola_upload',
      null,
      '00000000-0000-4000-8000-000000001652',
      '00000000-0000-4000-8000-000000001621/00000000-0000-4000-8000-000000001631/00000000-0000-4000-8000-000000001652/transcript.md',
      'intake.md',
      'text/markdown',
      pg_catalog.octet_length((select raw_text from transcript_payloads where name = 'upload')),
      (select content_checksum from transcript_payloads where name = 'upload'),
      (select lines from transcript_payloads where name = 'upload'),
      null,
      '2026-09-02 12:20:00+00',
      '00000000-0000-4000-8000-000000001667',
      '00000000-0000-4000-8000-000000001679'
    )
  ),
  'created',
  'a validated upload commits artifact metadata and stable lines atomically'
);


select results_eq(
  $$select bucket, purpose, retention_class, scan_status::text
    from app.file_artifacts
    where id = '00000000-0000-4000-8000-000000001652'$$,
  $$values (
    'intake-transcripts'::text,
    'role_intake_transcript'::text,
    'engagement'::text,
    'succeeded'::text
  )$$,
  'upload metadata is private, Role-owned, retained, and parser-validated'
);

select ok(
  exists (
    select 1
    from app.intake_transcripts as transcript_row
    where transcript_row.file_artifact_id = '00000000-0000-4000-8000-000000001652'
      and transcript_row.raw_text is null
      and transcript_row.source_kind = 'granola_upload'
  ),
  'uploaded bytes stay out of PostgreSQL transcript text'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events as outbox_row
    where outbox_row.aggregate_type = 'role_brain'
      or outbox_row.event_type like 'provena/role-brain.%'
  ),
  0,
  'P1 creates no AI job, outbox request, or external side effect'
);

select * from finish();

rollback;
