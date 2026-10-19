begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.resolve_candidate_names(p_full_name text, p_first_name text, p_last_name text)
returns table(first_name text, last_name text)
language plpgsql immutable set search_path = '' as $function$
declare
 full_value text := pg_catalog.btrim(pg_catalog.regexp_replace(normalize(pg_catalog.replace(p_full_name,pg_catalog.chr(65279),' '), NFKC), '[[:space:]]+', ' ', 'g'));
 first_value text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(normalize(pg_catalog.replace(p_first_name,pg_catalog.chr(65279),' '),NFKC),'[[:space:]]+',' ','g')), '');
 last_value text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(normalize(pg_catalog.replace(p_last_name,pg_catalog.chr(65279),' '),NFKC),'[[:space:]]+',' ','g')), '');
 prefix_value text;
 suffix_value text;
 space_at integer;
begin
 first_name := case when first_value is not null then p_first_name end;
 last_name := case when last_value is not null then p_last_name end;
 if first_name is not null and last_name is not null then return next; return; end if;
 if full_value is null or pg_catalog.char_length(full_value)>300
   or full_value !~ '[[:alpha:]]' or full_value ~ '[<>&{}]'
   or private.normalize_sending_recipient_first_name(full_value || 'X') is null
 then return next; return; end if;
 if first_name is not null then
   prefix_value := pg_catalog.btrim(pg_catalog.regexp_replace(normalize(pg_catalog.replace(first_name,pg_catalog.chr(65279),' '),NFKC),'[[:space:]]+',' ','g')) || ' ';
   if pg_catalog.left(full_value,pg_catalog.char_length(prefix_value))<>prefix_value then return next; return; end if;
   last_value := pg_catalog.substr(full_value,pg_catalog.char_length(prefix_value)+1);
   first_value := first_name;
 elsif last_name is not null then
   suffix_value := ' ' || pg_catalog.btrim(pg_catalog.regexp_replace(normalize(pg_catalog.replace(last_name,pg_catalog.chr(65279),' '),NFKC),'[[:space:]]+',' ','g'));
   if pg_catalog.right(full_value,pg_catalog.char_length(suffix_value))<>suffix_value then return next; return; end if;
   first_value := pg_catalog.left(full_value,pg_catalog.char_length(full_value)-pg_catalog.char_length(suffix_value));
   last_value := last_name;
 else
   space_at := pg_catalog.strpos(full_value,' ');
   first_value := case when space_at=0 then full_value else pg_catalog.left(full_value,space_at-1) end;
   last_value := case when space_at=0 then null else pg_catalog.substr(full_value,space_at+1) end;
 end if;
 if pg_catalog.char_length(first_value)>150 or first_value !~ '[[:alpha:]]'
   or first_value ~ '[<>&{}]' or private.normalize_sending_recipient_first_name(pg_catalog.replace(first_value,pg_catalog.chr(65279),' ') || 'X') is null
   or (last_value is not null and (pg_catalog.char_length(last_value)>150
     or last_value ~ '[<>&{}]' or private.normalize_sending_recipient_first_name(pg_catalog.replace(last_value,pg_catalog.chr(65279),' ') || 'X') is null))
 then return next; return; end if;
 first_name := first_value;
 last_name := last_value;
 return next;
end
$function$;
comment on function private.resolve_candidate_names(text,text,text) is
 'Preserves structured names; fills missing parts from agreeing full names using first word and remainder. Mononyms have no invented surname. Mirrors resolveCandidateNames.';

create function private.populate_person_name_parts()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
 select n.first_name,n.last_name into new.first_name,new.last_name
 from private.resolve_candidate_names(new.full_name,new.first_name,new.last_name) n;
 return new;
end
$function$;
comment on function private.populate_person_name_parts() is
 'Keeps canonical person name parts populated for full-name-only sources, including writers from a rolling deployment.';
create trigger people_populate_name_parts
before insert or update of full_name,first_name,last_name on app.people
for each row execute function private.populate_person_name_parts();

with repaired as (
 update app.people p set first_name=n.first_name,last_name=n.last_name,updated_at=pg_catalog.transaction_timestamp()
 from (select source.id,parts.first_name,parts.last_name from app.people source
 cross join lateral private.resolve_candidate_names(source.full_name,source.first_name,source.last_name) parts) n
 where p.id=n.id and row(p.first_name,p.last_name) is distinct from row(n.first_name,n.last_name)
 returning p.id
)
insert into app.audit_events(action,resource_type,actor_kind,after_json,occurred_at)
select 'person.name_parts_backfilled','person','system',pg_catalog.jsonb_build_object('count',pg_catalog.count(*)),pg_catalog.transaction_timestamp()
from repaired having pg_catalog.count(*)>0;

-- Search observations may derive name parts from display names. Rediscovery
-- must not replace existing structured parts with that heuristic split.
do $patch$
declare definition text;
 old_fragment text := 'set first_name = coalesce(first_name_value, person_row.first_name),
      last_name = coalesce(last_name_value, person_row.last_name),';
begin
 definition := pg_catalog.pg_get_functiondef('private.persist_sourcing_run_chunk(uuid,uuid,jsonb)'::pg_catalog.regprocedure);
 if pg_catalog.strpos(definition,old_fragment)=0 then raise exception 'Sourcing name update missing'; end if;
 definition := pg_catalog.replace(definition,old_fragment,$replacement$set (first_name,last_name) = (
      select names.first_name,names.last_name from private.resolve_candidate_names(
        full_name_value,person_row.first_name,person_row.last_name) names),$replacement$);
 execute definition;
end
$patch$;

create function private.load_role_unusable_recipient_name_count(p_member_id uuid,p_auth_user_id uuid,p_role_id uuid)
returns integer language sql stable security definer set search_path = '' as $function$
 select pg_catalog.count(*)::integer
 from app.campaign_memberships m join app.people p on p.id=m.person_id
 where m.role_id=p_role_id and m.status='email_eligible'
 and private.normalize_sending_recipient_first_name(p.first_name) is null
 having exists(select 1 from app.members actor where actor.id=p_member_id and actor.auth_user_id=p_auth_user_id and actor.status='active');
$function$;
comment on function private.load_role_unusable_recipient_name_count(uuid,uuid,uuid) is
 'Active-Member-pair checked count of email-eligible candidates excluded by the sending name policy; no personal data.';

-- Keep the existing refusal token and return shape compatible with serving web
-- builds; the new web explains the specific name blocker from its separate read.
do $patch$
declare definition text; old_fragment text := 'if published_members = 0 then';
begin
 definition := pg_catalog.pg_get_functiondef('private.launch_campaign(uuid,uuid,uuid,bigint,uuid)'::pg_catalog.regprocedure);
 if pg_catalog.strpos(definition,old_fragment)=0 then raise exception 'Launch membership guard missing'; end if;
 definition := pg_catalog.replace(definition,old_fragment,$replacement$if published_members = 0 or exists (
   select 1 from app.campaign_memberships m join app.people p on p.id=m.person_id
   where m.campaign_id=campaign_record.id and m.status='email_eligible'
   and private.normalize_sending_recipient_first_name(p.first_name) is null
 ) then$replacement$);
 execute definition;
end
$patch$;

create or replace function private.heyreach_export_scope(p_scope jsonb)
returns jsonb language plpgsql immutable set search_path=''
as $function$
declare kind text; key_count integer;
begin
  if p_scope is null or pg_catalog.jsonb_typeof(p_scope)<>'object' then return null; end if;
  select pg_catalog.count(*) into key_count from pg_catalog.jsonb_object_keys(p_scope);
  kind:=p_scope->>'kind';
  if kind='campaign' and key_count=1 then return pg_catalog.jsonb_build_object('kind','campaign'); end if;
  if kind='batch' and key_count=2 and pg_catalog.jsonb_typeof(p_scope->'batchId')='string'
    and p_scope->>'batchId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('kind','batch','batchId',(p_scope->>'batchId')::uuid);
  end if;
  if kind='member' and key_count=2 and pg_catalog.jsonb_typeof(p_scope->'membershipId')='string'
    and p_scope->>'membershipId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('kind','member','membershipId',(p_scope->>'membershipId')::uuid);
  end if;
  if kind='export' and key_count=2 and pg_catalog.jsonb_typeof(p_scope->'exportId')='string'
    and p_scope->>'exportId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('kind','export','exportId',(p_scope->>'exportId')::uuid);
  end if;
  return null;
end
$function$;

create or replace function private.heyreach_export_request_hash(p_role_id uuid,p_scope jsonb)
returns text language plpgsql immutable set search_path=''
as $function$
declare scope_value jsonb:=private.heyreach_export_scope(p_scope); document text;
begin
  if p_role_id is null or scope_value is null then return null; end if;
  -- Exact compact lexical-key JSON used by canonicalHeyReachExportRequestV1.
  document:='{"formatVersion":1,"roleId":"'||p_role_id::text||'","scope":'||
    case scope_value->>'kind'
      when 'batch' then '{"batchId":"'||(scope_value->>'batchId')||'","kind":"batch"}'
      when 'export' then '{"exportId":"'||(scope_value->>'exportId')||'","kind":"export"}'
      when 'member' then '{"kind":"member","membershipId":"'||(scope_value->>'membershipId')||'"}'
      else '{"kind":"campaign"}' end || '}';
  return pg_catalog.encode(extensions.digest(document,'sha256'),'hex');
end
$function$;

-- Internal population is the single predicate shared by snapshot and commit.
-- Explicit member scope permits re-export; automatic scopes exclude prior rows.
create or replace function private.heyreach_export_population(p_campaign_id uuid,p_scope jsonb)
returns table(membership_id uuid,candidacy_id uuid,person_id uuid,full_name text,
  first_name text,last_name text,linkedin_url text,company_name text,"position" text,location text)
language sql stable set search_path=''
as $function$
  select member.id,member.candidacy_id,person.id,person.full_name,
    coalesce(person.first_name,''),coalesce(person.last_name,''),linkedin.url,
    person.current_company_name,person.current_title,person.country_code
  from app.campaign_memberships as member
  join app.people as person on person.id=member.person_id
  join app.campaigns as campaign on campaign.id=member.campaign_id and campaign.role_id=member.role_id
  left join lateral (
    select 'https://www.'||private.normalize_linkedin_url(identifier.raw_value) as url
    from app.person_identifiers as identifier
    where identifier.person_id=person.id and identifier.kind='linkedin_url'
      and private.normalize_linkedin_url(identifier.raw_value) is not null
    order by identifier.is_primary desc,identifier.first_seen_at,identifier.id limit 1
  ) as linkedin on true
  where member.campaign_id=p_campaign_id
    and ((p_scope->>'kind'='export' and (member.status='linkedin_only' or (member.status='blocked' and member.blocked_reason='email_bounced'))
      and exists(select 1 from app.export_rows prior_row join app.exports prior on prior.id=prior_row.export_id
        where prior.id=(p_scope->>'exportId')::uuid and prior.campaign_id=p_campaign_id
          and prior_row.campaign_membership_id=member.id))
      or (p_scope->>'kind'='member' and member.id=(p_scope->>'membershipId')::uuid
      and (member.status='linkedin_only' or (member.status='blocked' and member.blocked_reason='email_bounced')))
      or (p_scope->>'kind' in ('campaign','batch') and member.status='linkedin_only'
        and (p_scope->>'kind'='campaign' or member.publication_batch_id=(p_scope->>'batchId')::uuid)
        and not exists(select 1 from app.export_rows as row where row.campaign_membership_id=member.id)))
    and private.find_person_suppression(campaign.company_id,person.id) is null
  order by member.id;
$function$;

comment on function private.heyreach_export_population(uuid,jsonb) is
 'Scopes every export to its campaign and current suppression/eligibility; explicit prior-export scope writes a fresh artifact while preserving original bytes and lineage.';

revoke all on function private.resolve_candidate_names(text,text,text),private.populate_person_name_parts(),private.load_role_unusable_recipient_name_count(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_role_unusable_recipient_name_count(uuid,uuid,uuid) to provena_web;

do $check$
begin
 if not exists(select 1 from pg_catalog.pg_trigger where tgrelid='app.people'::pg_catalog.regclass and tgname='people_populate_name_parts')
   or private.heyreach_export_scope('{"kind":"export","exportId":"00000000-0000-4000-8000-000000000001"}') is null
 then raise exception 'Candidate names migration incomplete'; end if;
end
$check$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261019162524','20261019032012',null);
reset search_path;
reset role;
commit;
