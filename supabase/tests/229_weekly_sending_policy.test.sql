begin;
select plan(7);
set local role provena_migrator;
select is((select inbox_daily_send_cap::integer from app.sending_policy where id),150,'mailbox provider capacity is 150');
select is((select ramp_start::integer from app.sending_policy where id),150,'the first sending day has full capacity');
select is((select send_weekdays from app.sending_policy where id),array[1,2,3,4,5,6,7]::smallint[],'every weekday is enabled');
select ok((select bool_and((w.window_start_at at time zone 'America/Toronto')::time=time '09:00' and (w.window_end_at at time zone 'America/Toronto')::time=time '20:00')
 from app.sending_policy p cross join (values(date '2026-10-24'),(date '2026-10-25'),(date '2026-11-01'),(date '2027-03-14')) dates(day)
 cross join lateral private.sending_day_window(dates.day,p.send_time_zone,p.window_start_minute,p.window_end_minute,p.send_weekdays) w where p.id), 'weekends and DST transitions keep 9am-8pm Toronto');
select is((select private.sending_ramp_ceiling(inbox_daily_send_cap,ramp_start,ramp_increment,1) from app.sending_policy where id),150,'restarted days do not reintroduce a smaller ramp');
select ok((select minimum_warmup_hours=96 and minimum_health_score=70 and bounce_rate_halt=0.02 and complaint_rate_halt=0.001 from app.sending_policy where id),'readiness and deliverability thresholds remain unchanged');
select ok(exists(select 1 from app.schema_revisions where revision='20261021042258' and minimum_runtime_revision='20261021042258'),'policy revision refuses older workers that reject expanded allowances');
reset role;
select * from finish();
rollback;
