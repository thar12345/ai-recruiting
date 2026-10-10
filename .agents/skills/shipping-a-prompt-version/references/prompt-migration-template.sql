-- Source: supabase/migrations/20261007000000_sourcing_chat_prompt_v19.sql
-- Shape used by every sourcing chat prompt version since v10. The template
-- text and the schema JSON are elided here; copy both from the previous
-- version's migration and edit them. Replace every <PLACEHOLDER>:
--   <REVISION>     the migration timestamp from `pnpm db:migration:new`
--   <TICKET>       the tracking ticket id
--   <NEW>/<OLD>    the new and previous version numbers
--   <NEW_NN>/<OLD_NN>  the same numbers zero padded to two digits; the UUID
--                  scheme is c7000000-0000-4000-8000-0000000000<NN>
--   <CAPABILITY>   the capability name, for example sourcing_chat_turn
-- Keep the dollar-quote tags exactly as written. The drift test reads the
-- template with /\$prompt\$(.*?)\$prompt\$;/s and the schema with
-- /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/s.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- <TICKET>. Prompt v<NEW>: say in two or three sentences what differs from
-- v<OLD> (which paragraphs, which schema keys) and what is byte-identical.
-- State the model and reasoning effort and that this retires v<OLD> through
-- the reviewed retire-then-activate shape. State whether schema_version stays.
-- ---------------------------------------------------------------------------

do $prompt_v<NEW>$
declare
  previous_id constant uuid := 'c7000000-0000-4000-8000-0000000000<OLD_NN>';
  previous_record app.ai_prompt_versions%rowtype;
  new_prompt constant text := $prompt$<FULL TEMPLATE TEXT, copied from v<OLD> and edited>$prompt$;
  new_schema constant jsonb := $schema$<FULL OUTPUT SCHEMA JSON, copied from v<OLD>; edited only when the schema changes>$schema$::jsonb;
  new_schema_hash text;
  new_prompt_hash text;
  activated_value timestamptz := pg_catalog.transaction_timestamp();
begin
  -- Lock and verify the exact reviewed active predecessor.
  select prompt_row.* into previous_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = previous_id
    and prompt_row.capability = '<CAPABILITY>'
    and prompt_row.version_number = <OLD>
  for update;

  if previous_record.id is null
    or previous_record.provider <> 'openai'
    or previous_record.model_default <> '<PREVIOUS MODEL>'
    or previous_record.activated_at is null
    or previous_record.retired_at is not null then
    raise exception using errcode = '55000',
      message = '<Capability> prompt v<NEW> requires the exact reviewed active v<OLD> prompt.';
  end if;

  new_schema_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(new_schema::text, 'UTF8'), 'sha256'
    ), 'hex'
  );
  new_prompt_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(new_prompt, 'UTF8'), 'sha256'
    ), 'hex'
  );

  -- Idempotent branch: a database that already holds v<NEW> must hold exactly
  -- the reviewed row, or the migration refuses.
  if exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = '<CAPABILITY>'
      and prompt_row.version_number = <NEW>
  ) then
    if not exists (
      select 1
      from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = '<CAPABILITY>'
        and prompt_row.version_number = <NEW>
        and prompt_row.provider = 'openai'
        and prompt_row.model_default = '<NEW MODEL>'
        and prompt_row.reasoning_effort = '<minimal|low|medium|high>'
        and prompt_row.schema_hash = new_schema_hash
        and prompt_row.output_schema_json = new_schema
        and pg_catalog.encode(
          extensions.digest(
            pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'
          ), 'hex'
        ) = new_prompt_hash
        and prompt_row.activated_at is not null
        and prompt_row.retired_at is null
    ) then
      raise exception using errcode = '23514',
        message = '<Capability> prompt version <NEW> conflicts with the reviewed seed.';
    end if;
  else
    -- Retire first, then insert the new active row, in this one transaction.
    -- The one-active-per-capability index would refuse the reverse order.
    update app.ai_prompt_versions as prompt_row
    set retired_at = activated_value
    where prompt_row.id = previous_id;

    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, reasoning_effort,
      activated_at
    ) values (
      'c7000000-0000-4000-8000-0000000000<NEW_NN>'::uuid,
      '<CAPABILITY>', <NEW>, 'openai', '<NEW MODEL>',
      new_prompt, new_schema, new_schema_hash, '<minimal|low|medium|high>',
      activated_value
    );
  end if;
end
$prompt_v<NEW>$;

-- An activating migration sets the runtime floor to its own revision. An
-- inactive seed keeps the previous floor instead (see SKILL.md step 5).
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('<REVISION>', '<REVISION>', null);

reset search_path;
reset role;

commit;
