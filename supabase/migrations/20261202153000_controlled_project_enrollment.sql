-- Controlled project enrolment for new and already-operating farm projects.
-- Farmers may enrol once per project. After an approved exit, an administrator
-- must issue a one-use re-entry permission before a new enrolment is accepted.

alter table public.project_enrollments
  add column if not exists project_started_on date;

-- Preserve the best available start date from existing linked enterprises.
update public.project_enrollments pe
set project_started_on = coalesce(fe.start_date, pe.enrolled_at::date, current_date)
from public.project_enrollments source
left join public.farm_enterprises fe
  on fe.project_enrollment_id = source.id
where pe.id = source.id
  and pe.project_started_on is null;

alter table public.project_enrollments
  alter column project_started_on set default current_date,
  alter column project_started_on set not null;

create table if not exists public.project_enrollment_permissions (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  granted_by uuid not null references auth.users(id),
  reason text not null check (char_length(btrim(reason)) >= 5),
  granted_at timestamptz not null default now(),
  consumed_at timestamptz,
  consumed_enrollment_id uuid references public.project_enrollments(id),
  constraint project_enrollment_permissions_consumption_ck
    check (
      (consumed_at is null and consumed_enrollment_id is null)
      or
      (consumed_at is not null and consumed_enrollment_id is not null)
    )
);

create unique index if not exists project_enrollment_one_unused_permission_uq
  on public.project_enrollment_permissions (farmer_id, project_id)
  where consumed_at is null;

create index if not exists project_enrollment_permissions_farmer_project_idx
  on public.project_enrollment_permissions (farmer_id, project_id, granted_at desc);

alter table public.project_enrollment_permissions enable row level security;
revoke all on table public.project_enrollment_permissions from anon, authenticated;
grant select on table public.project_enrollment_permissions to authenticated;

drop policy if exists "Admins read project re-enrolment permissions"
  on public.project_enrollment_permissions;
create policy "Admins read project re-enrolment permissions"
  on public.project_enrollment_permissions
  for select to authenticated
  using ((select agripredict_private.is_admin()));

drop policy if exists "Farmers read own project re-enrolment permissions"
  on public.project_enrollment_permissions;
create policy "Farmers read own project re-enrolment permissions"
  on public.project_enrollment_permissions
  for select to authenticated
  using (
    farmer_id = (select auth.uid())
    and (select agripredict_private.account_is_active())
  );

drop trigger if exists project_enrollment_permissions_admin_audit
  on public.project_enrollment_permissions;
create trigger project_enrollment_permissions_admin_audit
  after insert or update or delete on public.project_enrollment_permissions
  for each row execute function agripredict_private.log_admin_change();

-- Project enrolments are now written only through the protected RPCs below.
-- This closes the old direct INSERT path that allowed unlimited re-enrolment.
drop policy if exists "Farmers can create own enrollments" on public.project_enrollments;
drop policy if exists "Admins can create enrollments" on public.project_enrollments;
revoke insert, update, delete on table public.project_enrollments from anon, authenticated;
grant select on table public.project_enrollments to authenticated;

create or replace function agripredict_private.create_enterprise_for_enrollment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_farm_id uuid;
  v_project_name text;
  v_project_slug text;
begin
  if new.status <> 'active' then
    return new;
  end if;

  select f.id into v_farm_id
  from public.farms f
  where f.farmer_id = new.farmer_id
  order by f.created_at asc
  limit 1;

  if v_farm_id is null then
    insert into public.farms (farmer_id, name)
    values (new.farmer_id, 'My Farm')
    returning id into v_farm_id;
  end if;

  select p.name, p.slug into v_project_name, v_project_slug
  from public.projects p
  where p.id = new.project_id;

  -- Match the same canonical enterprise keys used by cloud-data.js.
  -- Several public project slugs are shorter aliases (e.g. "layers", "dairy").
  v_project_slug := case lower(regexp_replace(coalesce(v_project_slug, ''), '[^a-zA-Z0-9]+', '_', 'g'))
    when 'broiler' then 'broiler_farming'
    when 'croiler' then 'croiler_farming'
    when 'layer' then 'layer_farming'
    when 'layers' then 'layer_farming'
    when 'piggery' then 'piggery'
    when 'fish' then 'fish_farming'
    when 'crop' then 'crop_farming'
    when 'crops' then 'crop_farming'
    when 'dairy' then 'dairy_farming'
    else coalesce(nullif(lower(regexp_replace(v_project_slug, '[^a-zA-Z0-9]+', '_', 'g')), ''), 'other')
  end;

  -- Reuse an existing active enterprise when the farmer already had one
  -- before joining AgriPredict; link it instead of creating a duplicate.
  update public.farm_enterprises
  set project_id = new.project_id,
      project_enrollment_id = new.id,
      start_date = coalesce(start_date, new.project_started_on, new.enrolled_at::date, current_date)
  where farm_id = v_farm_id
    and enterprise_type = v_project_slug
    and status = 'active'
    and project_enrollment_id is null;

  if not found then
    insert into public.farm_enterprises
      (farm_id, project_id, project_enrollment_id, enterprise_type, name, start_date)
    values (
      v_farm_id,
      new.project_id,
      new.id,
      v_project_slug,
      coalesce(v_project_name, 'Farm Enterprise'),
      coalesce(new.project_started_on, new.enrolled_at::date, current_date)
    )
    on conflict (project_enrollment_id) where project_enrollment_id is not null
    do nothing;
  end if;

  return new;
end;
$function$;

-- Ensure every successful first enrolment creates the enterprise record used by
-- the farmer's livestock, production, feed, and expense data-entry screens.
drop trigger if exists project_enrollment_create_enterprise on public.project_enrollments;
create trigger project_enrollment_create_enterprise
after insert on public.project_enrollments
for each row execute function agripredict_private.create_enterprise_for_enrollment();

create or replace function public.farmer_enroll_project(
  p_project_id uuid,
  p_project_started_on date default current_date
)
returns public.project_enrollments
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_farmer_id uuid := (select auth.uid());
  v_has_history boolean;
  v_permission_id uuid;
  v_enrollment public.project_enrollments%rowtype;
begin
  if v_farmer_id is null then
    raise exception 'Sign in before enrolling in a project.' using errcode = '42501';
  end if;

  if not (select agripredict_private.account_is_active()) then
    raise exception 'Your farmer account is not active.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'Choose a valid project.';
  end if;

  if p_project_started_on is null
     or p_project_started_on > (now() at time zone 'Africa/Kampala')::date then
    raise exception 'The project start date must be today or an earlier date.';
  end if;

  if not exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.is_active = true
  ) then
    raise exception 'This project is not currently available for enrolment.';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_farmer_id::text || ':' || p_project_id::text, 0)
  );

  if exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = v_farmer_id
      and pe.project_id = p_project_id
      and pe.status = 'active'
  ) then
    raise exception 'You are already enrolled in this project.';
  end if;

  select exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = v_farmer_id
      and pe.project_id = p_project_id
  ) into v_has_history;

  if v_has_history then
    select permission.id into v_permission_id
    from public.project_enrollment_permissions permission
    where permission.farmer_id = v_farmer_id
      and permission.project_id = p_project_id
      and permission.consumed_at is null
    order by permission.granted_at
    limit 1
    for update;

    if v_permission_id is null then
      raise exception 'This project has already been enrolled once. Ask an administrator to approve re-entry before enrolling again.'
        using errcode = '42501';
    end if;
  end if;

  insert into public.project_enrollments (
    farmer_id, project_id, enrolled_at, project_started_on, status
  )
  values (
    v_farmer_id, p_project_id, now(), p_project_started_on, 'active'
  )
  returning * into v_enrollment;

  if v_permission_id is not null then
    update public.project_enrollment_permissions
    set consumed_at = now(),
        consumed_enrollment_id = v_enrollment.id
    where id = v_permission_id
      and consumed_at is null;

    if not found then
      raise exception 'The administrator re-entry permission has already been used.';
    end if;
  end if;

  return v_enrollment;
end;
$function$;

create or replace function public.admin_enroll_farmer_project(
  p_farmer_id uuid,
  p_project_id uuid,
  p_project_started_on date default current_date
)
returns public.project_enrollments
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_has_history boolean;
  v_permission_id uuid;
  v_enrollment public.project_enrollments%rowtype;
begin
  if not (select agripredict_private.is_admin()) then
    raise exception 'Administrator access required.' using errcode = '42501';
  end if;

  if p_farmer_id is null or p_project_id is null then
    raise exception 'Select a farmer and an active project.';
  end if;

  if p_project_started_on is null
     or p_project_started_on > (now() at time zone 'Africa/Kampala')::date then
    raise exception 'The project start date must be today or an earlier date.';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_farmer_id
      and coalesce(p.role, 'farmer') = 'farmer'
      and p.account_status = 'active'
  ) then
    raise exception 'The farmer account is not available for enrolment.';
  end if;

  if not exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.is_active = true
  ) then
    raise exception 'This project is not currently active.';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_farmer_id::text || ':' || p_project_id::text, 0)
  );

  if exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = p_farmer_id
      and pe.project_id = p_project_id
      and pe.status = 'active'
  ) then
    raise exception 'This farmer is already enrolled in the selected project.';
  end if;

  select exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = p_farmer_id
      and pe.project_id = p_project_id
  ) into v_has_history;

  if v_has_history then
    select permission.id into v_permission_id
    from public.project_enrollment_permissions permission
    where permission.farmer_id = p_farmer_id
      and permission.project_id = p_project_id
      and permission.consumed_at is null
    order by permission.granted_at
    limit 1
    for update;

    if v_permission_id is null then
      raise exception 'This farmer has previous enrolment history. Grant re-entry permission before enrolling this farmer again.'
        using errcode = '42501';
    end if;
  end if;

  insert into public.project_enrollments (
    farmer_id, project_id, enrolled_at, project_started_on, status
  )
  values (
    p_farmer_id, p_project_id, now(), p_project_started_on, 'active'
  )
  returning * into v_enrollment;

  if v_permission_id is not null then
    update public.project_enrollment_permissions
    set consumed_at = now(),
        consumed_enrollment_id = v_enrollment.id
    where id = v_permission_id
      and consumed_at is null;

    if not found then
      raise exception 'The administrator re-entry permission has already been used.';
    end if;
  end if;

  return v_enrollment;
end;
$function$;

create or replace function public.admin_grant_project_reenrollment(
  p_farmer_id uuid,
  p_project_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_permission_id uuid;
begin
  if not (select agripredict_private.is_admin()) then
    raise exception 'Administrator access required.' using errcode = '42501';
  end if;

  if p_farmer_id is null or p_project_id is null
     or char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Select the farmer and project, and enter a reason of at least five characters.';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_farmer_id::text || ':' || p_project_id::text, 0)
  );

  if not exists (
    select 1 from public.profiles p
    where p.id = p_farmer_id
      and coalesce(p.role, 'farmer') = 'farmer'
      and p.account_status = 'active'
  ) then
    raise exception 'The farmer account is not active.';
  end if;

  if not exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.is_active = true
  ) then
    raise exception 'The selected project is not active.';
  end if;

  if exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = p_farmer_id
      and pe.project_id = p_project_id
      and pe.status = 'active'
  ) then
    raise exception 'The farmer is still enrolled. Approve an exit request before granting re-entry.';
  end if;

  if not exists (
    select 1 from public.project_enrollments pe
    where pe.farmer_id = p_farmer_id
      and pe.project_id = p_project_id
      and pe.status = 'unenrolled'
  ) then
    raise exception 'Re-entry permission is only available after an administrator-approved exit.';
  end if;

  if exists (
    select 1 from public.project_enrollment_permissions permission
    where permission.farmer_id = p_farmer_id
      and permission.project_id = p_project_id
      and permission.consumed_at is null
  ) then
    raise exception 'An unused re-entry permission already exists for this farmer and project.';
  end if;

  insert into public.project_enrollment_permissions (
    farmer_id, project_id, granted_by, reason
  )
  values (
    p_farmer_id, p_project_id, (select auth.uid()), btrim(p_reason)
  )
  returning id into v_permission_id;

  return v_permission_id;
end;
$function$;

revoke all on function public.farmer_enroll_project(uuid, date) from public, anon;
revoke all on function public.admin_enroll_farmer_project(uuid, uuid, date) from public, anon;
revoke all on function public.admin_grant_project_reenrollment(uuid, uuid, text) from public, anon;
grant execute on function public.farmer_enroll_project(uuid, date) to authenticated;
grant execute on function public.admin_enroll_farmer_project(uuid, uuid, date) to authenticated;
grant execute on function public.admin_grant_project_reenrollment(uuid, uuid, text) to authenticated;
