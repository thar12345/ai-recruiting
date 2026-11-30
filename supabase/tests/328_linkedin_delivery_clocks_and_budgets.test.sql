begin;
select no_plan();
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32800000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
set local role provena_migrator;

-- Continuation clock: next window slot after an absolute 24 hours, Toronto [09:00,20:00).
select is(private.linkedin_next_window_slot('2026-03-07 10:00:00-05'::timestamptz+interval '24 hours'),'2026-03-08 11:00:00-04'::timestamptz,
  'accepted 10:00 EST the day before spring-forward is messaged at 11:00 EDT');
select is(private.linkedin_next_window_slot('2026-03-07 19:30:00-05'::timestamptz+interval '24 hours'),'2026-03-09 09:00:00-04'::timestamptz,
  'accepted 19:30 EST lands at 20:30 EDT and waits for the next 09:00');
select is(private.linkedin_next_window_slot('2026-10-31 19:30:00-04'::timestamptz+interval '24 hours'),'2026-11-01 18:30:00-05'::timestamptz,
  'accepted 19:30 EDT the day before fall-back is messaged at 18:30 EST');
select is(private.linkedin_next_window_slot('2026-06-10 08:59:59-04'),'2026-06-10 09:00:00-04'::timestamptz,'08:59:59 waits for 09:00');
select is(private.linkedin_next_window_slot('2026-06-10 09:00:00-04'),'2026-06-10 09:00:00-04'::timestamptz,'09:00 is inside the window');
select is(private.linkedin_next_window_slot('2026-06-10 19:59:59-04'),'2026-06-10 19:59:59-04'::timestamptz,'19:59:59 is inside the window');
select is(private.linkedin_next_window_slot('2026-06-10 20:00:00-04'),'2026-06-11 09:00:00-04'::timestamptz,'20:00 is excluded');
select is(private.linkedin_next_window_slot('2026-06-10 09:00:00-04'::timestamptz+interval '23 hours 59 minutes'),'2026-06-11 09:00:00-04'::timestamptz,
  '23h59m after 09:00 is 08:59 and waits; 24 hours is required, never 1 day');

-- Budget days are Toronto calendar days across both DST transitions.
select is(private.linkedin_budget_day('2026-03-08 04:59:59+00'),'2026-03-07'::date,'23:59:59 EST is still March 7');
select is(private.linkedin_budget_day('2026-03-08 05:00:00+00'),'2026-03-08'::date,'midnight EST opens March 8');
select is(private.linkedin_next_budget_day_start('2026-03-08 12:00:00+00'),'2026-03-09 00:00:00-04'::timestamptz,'the day after spring-forward opens at EDT midnight');
select is(private.linkedin_budget_day('2026-11-01 03:59:59+00'),'2026-10-31'::date,'23:59:59 EDT is still October 31');
select is(private.linkedin_next_budget_day_start('2026-11-01 12:00:00+00'),'2026-11-02 00:00:00-05'::timestamptz,'the day after fall-back opens at EST midnight');

-- Budget arithmetic for one sender.
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-328/'),(pg_temp.lid(52),'https://www.linkedin.com/in/manager-328b/');
select ok(private.linkedin_action_budget_available(pg_temp.lid(51),'invite') and private.linkedin_action_budget_available(pg_temp.lid(51),'message'),'an untouched sender has budget');
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed) values
(pg_temp.lid(51),private.linkedin_budget_day(clock_timestamp()),'invite',20,0,20),
(pg_temp.lid(51),private.linkedin_budget_day(clock_timestamp()),'message',50,15,34);
select ok(not private.linkedin_action_budget_available(pg_temp.lid(51),'invite'),'twenty invites exhaust the day');
select is(private.reserve_linkedin_action_budget(pg_temp.lid(51),'invite','automated',pg_temp.lid(900),null)->>'outcome','exhausted','an exhausted day reserves nothing');
select is((private.reserve_linkedin_action_budget(pg_temp.lid(51),'invite','automated',pg_temp.lid(900),null)->>'retryAt')::timestamptz,
  private.linkedin_next_budget_day_start(clock_timestamp()),'exhaustion names the next Toronto budget day');
select ok(private.linkedin_action_budget_available(pg_temp.lid(51),'message'),'34 automated messages leave one before the manual reserve');
update app.linkedin_sender_action_budgets set consumed=35 where physical_sender_id=pg_temp.lid(51) and action_kind='message';
select ok(not private.linkedin_action_budget_available(pg_temp.lid(51),'message'),'automated messages stop at the cap less the manual reserve');
select is(private.reserve_linkedin_action_budget(pg_temp.lid(51),'message','automated',pg_temp.lid(901),null)->>'outcome','exhausted','automated reservation respects the reserve');
update app.linkedin_sender_action_budgets set consumed=50 where physical_sender_id=pg_temp.lid(51) and action_kind='message';
select is(private.reserve_linkedin_action_budget(pg_temp.lid(51),'message','manual_reply',null,pg_temp.lid(902))->>'outcome','exhausted','manual replies never exceed the full cap');
select throws_ok($q$update app.linkedin_sender_action_budgets set consumed=10 where physical_sender_id=pg_temp.lid(51) and action_kind='message'$q$,'55000',null,'consumption is never refunded');
select throws_ok($q$update app.linkedin_sender_action_budgets set cap=60 where physical_sender_id=pg_temp.lid(51) and action_kind='message'$q$,'55000',null,'a budget day keeps its cap');

-- Rolling seven days: 100 invites over the prior six days block today.
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
select pg_temp.lid(52),private.linkedin_budget_day(clock_timestamp())-day_offset,'invite',20,0,case when day_offset=6 then 0 else 20 end from pg_catalog.generate_series(1,6) day_offset;
select ok(not private.linkedin_action_budget_available(pg_temp.lid(52),'invite'),'the rolling seven-day invite cap applies before today''s cap');
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
values(pg_temp.lid(52),private.linkedin_budget_day(clock_timestamp())-7,'invite',20,0,20);
select ok(not private.linkedin_action_budget_available(pg_temp.lid(52),'invite'),'a day outside the seven-day window does not change the decision');
reset role;

select * from finish();
rollback;
