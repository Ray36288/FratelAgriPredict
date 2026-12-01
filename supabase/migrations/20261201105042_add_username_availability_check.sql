-- Check username availability before Supabase Auth signup.
-- The RPC returns only a boolean; it never returns profile or identity data.
-- The case-insensitive index is the database-level guard against case variants.

create unique index if not exists profiles_username_ci_unique
on public.profiles (lower(btrim(username)))
where username is not null and btrim(username) <> '';

create or replace function public.is_username_available(candidate_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when candidate_username is null
      or candidate_username !~ '^[A-Za-z0-9_]{3,30}$'
    then false
    else not exists (
      select 1
      from public.profiles p
      where lower(btrim(p.username)) = lower(btrim(candidate_username))
    )
  end;
$function$;

-- Intentional public RPC: anonymous users need this boolean check during signup.
-- Do not grant table access or return the matching profile row.
revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;
