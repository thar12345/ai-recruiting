begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set role provena_migrator;
set search_path='';

-- This is a no-call hint, never paid-call authority. Each child still claims
-- canonically and rechecks freshness, suppression, ordering and current intent.
create or replace function private.register_enrichment_work(p_batch_id uuid,p_request_outbox_id uuid,p_generation bigint)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare result jsonb; reusable boolean;
begin
 result:=private.bind_enrichment_work(p_batch_id,p_request_outbox_id,p_generation,true);
 if result->>'outcome' not in('registered','replayed') then return result;end if;
 select exists(select 1 from app.enrichment_work_items w
   where w.publication_batch_id=p_batch_id and w.request_outbox_id=p_request_outbox_id and w.generation=p_generation)
  and not exists(select 1 from app.enrichment_work_items w
   where w.publication_batch_id=p_batch_id and w.request_outbox_id=p_request_outbox_id and w.generation=p_generation
   and not exists(select 1 from app.contact_methods contact cross join app.enrichment_policy policy
     where policy.singleton and contact.person_id=w.person_id and contact.kind='email'
      and contact.classification='personal' and contact.verification_status='verified'
      and contact.invalidated_at is null
      and contact.verified_at>=clock_timestamp()-make_interval(days=>policy.reuse_freshness_days)))
 into reusable;
 return result||jsonb_build_object('allContactsReusable',reusable);
end $fn$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923020000','20260923020000',null);
reset search_path;
reset role;
commit;
