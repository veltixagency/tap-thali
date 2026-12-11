-- Guest list: emails our Edge Functions are about to create (server only).
create table if not exists app_private.signup_allowlist (
  email text primary key,
  created_at timestamptz not null default now()
);
revoke all on app_private.signup_allowlist from public, anon, authenticated;

-- Only the server (service_role) can add an email to the list.
create or replace function public.allow_signup(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into app_private.signup_allowlist (email)
  values (lower(p_email))
  on conflict (email) do update set created_at = now();
$$;
revoke execute on function public.allow_signup(text) from public, anon, authenticated;
grant execute on function public.allow_signup(text) to service_role;

-- Smart lock: allow listed emails (for 5 minutes), block every other self-signup.
create or replace function app_private.block_self_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.is_anonymous, false) = false and new.email_confirmed_at is null then
    if exists (
      select 1 from app_private.signup_allowlist a
      where a.email = lower(new.email)
        and a.created_at > now() - interval '5 minutes'
    ) then
      delete from app_private.signup_allowlist where email = lower(new.email);
      return new;
    end if;
    raise exception 'SIGNUP_DISABLED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;