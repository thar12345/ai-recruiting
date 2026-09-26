begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The read signature and privilege surface are unchanged; preserve the existing
-- runtime floor. This is a projection of immutable facts, not a profile rewrite.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260926010000', '20260923220000', null);

create function private.triage_profile_snapshot_text_legacy(p_snapshot_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.left(pg_catalog.array_to_string(
    array[
      snapshot.full_name,
      snapshot.current_headline,
      snapshot.current_title,
      snapshot.current_company_name
    ] || coalesce((
      select pg_catalog.array_agg(leaf.text_value order by leaf.path_ordinal, leaf.element_ordinal)
      from (
        select value_node.path_ordinal, element.element_ordinal,
          pg_catalog.btrim(element.text_value) as text_value
        from pg_catalog.jsonb_path_query(snapshot.profile_json, 'strict $.**.value')
          with ordinality as value_node(node, path_ordinal)
        cross join lateral (
          select value_node.node #>> '{}' as text_value, 0::bigint as element_ordinal
          where pg_catalog.jsonb_typeof(value_node.node) = 'string'
          union all
          select array_element.value, array_element.element_ordinal
          from pg_catalog.jsonb_array_elements_text(
            case when pg_catalog.jsonb_typeof(value_node.node) = 'array'
              then value_node.node else '[]'::jsonb end)
            with ordinality as array_element(value, element_ordinal)
        ) as element
      ) as leaf
      where leaf.text_value <> ''
        and leaf.text_value !~* '^https?://'
    ), array[]::text[]),
    E'\n'), 16000)
  from app.person_profile_snapshots as snapshot
  where snapshot.id = p_snapshot_id
$function$;

revoke all on function private.triage_profile_snapshot_text_legacy(uuid) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;

create or replace function private.triage_profile_snapshot_text(p_snapshot_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  snapshot app.person_profile_snapshots%rowtype;
  facts text[] := array[]::text[];
  parts text[];
  collection_name text;
  field_name text;
  entry jsonb;
  node jsonb;
  text_value text;
  label_value text;
  date_name text;
  field_limit integer;
  date_valid boolean;
  date_text text;
  date_precision text;
begin
  select row.* into snapshot from app.person_profile_snapshots row where row.id=p_snapshot_id;
  if snapshot.id is null then return null; end if;
  foreach text_value in array array[snapshot.full_name,snapshot.current_headline,snapshot.current_title,snapshot.current_company_name] loop
    text_value:=pg_catalog.btrim(pg_catalog.regexp_replace(text_value,'[[:space:]]+',' ','g'));
    if text_value<>'' and pg_catalog.char_length(text_value)<=1000
      and text_value!~* '(https?://|www\.|mailto:|ftp://|[<>])' then
      facts:=pg_catalog.array_append(facts,text_value);
    end if;
  end loop;

  if snapshot.profile_json->'schemaVersion' in ('2'::jsonb,'3'::jsonb) then
    if pg_catalog.jsonb_typeof(snapshot.profile_json->'location')='string' then
      text_value:=pg_catalog.btrim(pg_catalog.regexp_replace(snapshot.profile_json->>'location','[[:space:]]+',' ','g'));
      if text_value<>'' and pg_catalog.char_length(text_value)<=300
        and text_value!~* '(https?://|www\.|mailto:|ftp://|[<>])' then
        facts:=pg_catalog.array_append(facts,'Reported location: '||text_value);
      end if;
    end if;
    foreach collection_name in array array['currentEmployment','pastEmployment','schools'] loop
      for entry in
        select element.value from pg_catalog.jsonb_array_elements(
          case when pg_catalog.jsonb_typeof(snapshot.profile_json->collection_name)='array'
            then snapshot.profile_json->collection_name else '[]'::jsonb end)
          with ordinality as element(value,ordinal)
        where element.ordinal<=10 order by element.ordinal
      loop
        if pg_catalog.jsonb_typeof(entry) is distinct from 'object' then continue; end if;
        parts:=array[]::text[];
        foreach field_name in array case when collection_name='schools'
          then array['name','degree','description','location'] else array['employerName','title'] end
        loop
          node:=entry->field_name;
          -- Schema 2 education may use school; no arbitrary nested/provider fields.
          if collection_name='schools' and field_name='name' and (node is null or node='null'::jsonb) then node:=entry->'school'; end if;
          if pg_catalog.jsonb_typeof(node) is distinct from 'string' then continue; end if;
          text_value:=pg_catalog.btrim(pg_catalog.regexp_replace(node#>>'{}','[[:space:]]+',' ','g'));
          field_limit:=case when field_name='description' then 4000 else 300 end;
          if text_value='' or pg_catalog.char_length(text_value)>field_limit
            or text_value~* '(https?://|www\.|mailto:|ftp://|[<>])' then continue; end if;
          label_value:=case field_name when 'employerName' then 'Employer' when 'title' then 'Title'
            when 'name' then 'School' when 'degree' then 'Degree field'
            when 'description' then 'Description field' else 'Location field' end;
          if entry->(field_name||'Truncated')='true'::jsonb then label_value:=label_value||' (source truncated)'; end if;
          parts:=pg_catalog.array_append(parts,label_value||': '||text_value);
        end loop;
        -- Dates without any named employment, or education without a school,
        -- cannot become a claimed tenure or qualification for an unknown entry.
        if pg_catalog.cardinality(parts)=0 or (collection_name='schools' and not exists(
          select 1 from pg_catalog.unnest(parts) part where (part like 'School: %' or part like 'School (source truncated): %'))) then continue; end if;
        foreach date_name in array array['startDate','endDate'] loop
          node:=entry->date_name;
          date_valid := false;
          date_text := node->>'value';
          date_precision := node->>'precision';
          if pg_catalog.jsonb_typeof(node)='object'
            and pg_catalog.jsonb_typeof(node->'value')='string'
            and pg_catalog.jsonb_typeof(node->'precision')='string' then
            -- Validate only the reported precision and calendar value; never
            -- expand a partial date or derive tenure/completion from it.
            begin
              if date_precision='year' and date_text ~ '^[1-9][0-9]{3}$' then
                perform pg_catalog.make_date(date_text::integer,1,1);
                date_valid := true;
              elsif date_precision='month' and date_text ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then
                perform pg_catalog.make_date(pg_catalog.substr(date_text,1,4)::integer,pg_catalog.substr(date_text,6,2)::integer,1);
                date_valid := true;
              elsif date_precision='day' and date_text ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
                perform pg_catalog.make_date(pg_catalog.substr(date_text,1,4)::integer,pg_catalog.substr(date_text,6,2)::integer,pg_catalog.substr(date_text,9,2)::integer);
                date_valid := true;
              end if;
            exception when data_exception then date_valid := false;
            end;
          end if;
          if date_valid then
            parts:=pg_catalog.array_append(parts,
              case date_name when 'startDate' then 'Start date' else 'End date' end
              ||' ('||(node->>'precision')||'): '||(node->>'value'));
          end if;
        end loop;
        facts:=pg_catalog.array_append(facts,
          case collection_name when 'currentEmployment' then 'Reported current employment: '
            when 'pastEmployment' then 'Reported past employment: ' else 'Reported education: ' end
          ||pg_catalog.array_to_string(parts,'; '));
      end loop;
    end loop;
  else
    return private.triage_profile_snapshot_text_legacy(p_snapshot_id);
  end if;
  return pg_catalog.left(pg_catalog.array_to_string(facts,E'\n'),16000);
end
$function$;

-- Source checksums pin the rendered input, not merely the immutable snapshot.
-- Pending jobs retain the old projection; newly requested jobs use the new one.
create function private.triage_profile_snapshot_text_pinned(p_snapshot_id uuid, p_checksum text)
returns text language plpgsql stable security definer set search_path = ''
as $function$
declare projected text;
begin
  projected := private.triage_profile_snapshot_text(p_snapshot_id);
  if pg_catalog.encode(extensions.digest(pg_catalog.convert_to(coalesce(projected, ''), 'UTF8'), 'sha256'), 'hex') = p_checksum then
    return projected;
  end if;
  projected := private.triage_profile_snapshot_text_legacy(p_snapshot_id);
  if pg_catalog.encode(extensions.digest(pg_catalog.convert_to(coalesce(projected, ''), 'UTF8'), 'sha256'), 'hex') = p_checksum then
    return projected;
  end if;
  raise exception using errcode = '23514', message = 'profile_source_checksum_mismatch';
end
$function$;
revoke all on function private.triage_profile_snapshot_text_pinned(uuid,text) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;

do $migration$
declare definition text;
  old_expression constant text := 'select private.triage_profile_snapshot_text(source.source_id)';
  new_expression constant text := 'select private.triage_profile_snapshot_text_pinned(source.source_id, source.content_checksum)';
begin
  definition := pg_catalog.pg_get_functiondef('private.claim_message_draft(uuid)'::regprocedure);
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, old_expression, ''))) / pg_catalog.length(old_expression) <> 1 then
    raise exception 'unexpected_claim_profile_projection';
  end if;
  execute pg_catalog.replace(definition, old_expression, new_expression);
end
$migration$;

reset search_path;
reset role;
commit;
