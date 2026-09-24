begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- Canonical day settlement releases a proven not-dispatched effect and requeues
-- the same intent, while retaining its receipt. Such evidence is not transport
-- uncertainty. Preserve every receipt and permit retirement only when ALL prior
-- attempts prove no dispatch; every other receipt continues to block retirement.
do $receipt$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.retire_redundant_undispatched_day_activation(uuid)'::regprocedure);
 needle:=$old$   or exists(select 1 from app.provider_campaign_control_settlement_receipts receipt where receipt.request_id=q.id)$old$;
 if strpos(definition,needle)=0 then raise exception 'Redundant activation receipt fence changed.';end if;
 execute replace(definition,needle,$new$   or exists(select 1 from app.provider_campaign_control_settlement_receipts receipt where receipt.request_id=q.id
    and (receipt.resolution='not_dispatched' and receipt.reason='not_dispatched'
      and receipt.projection='evidence_only' and receipt.external_id is null) is not true)$new$);
end
$receipt$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921080000','20260920150000',null);
reset role;
commit;
