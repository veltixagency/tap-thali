-- Table tokens start again at G-1 at 5 in the morning (India time), not at midnight.
-- A shop that is open past 12 at night would otherwise give G-1 twice in one evening,
-- even twice on the same bill.
create or replace function app_private.order_token_on_accept()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_day date := ((now() at time zone 'Asia/Kolkata') - interval '5 hours')::date;
  v_no  integer;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.token_no is null then
    -- never go back a day: tokens given after midnight by the old rule already use the new date
    update public.restaurants r
       set table_token_last = case when r.table_token_day >= v_day then r.table_token_last + 1 else 1 end,
           table_token_day = greatest(r.table_token_day, v_day)
     where r.id = new.restaurant_id
    returning r.table_token_last, r.table_token_day into v_no, v_day;
    new.token_day := v_day;
    new.token_no := v_no;
  end if;
  return new;
end;
$$;
