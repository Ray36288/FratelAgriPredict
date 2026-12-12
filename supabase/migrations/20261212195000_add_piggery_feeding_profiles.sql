alter table public.piggery_farm_profiles
  add column if not exists feeding_data jsonb not null default '{}'::jsonb;

alter table public.piggery_farm_profiles
  drop constraint if exists piggery_farm_profiles_feeding_data_object;

alter table public.piggery_farm_profiles
  add constraint piggery_farm_profiles_feeding_data_object
  check (jsonb_typeof(feeding_data) = 'object');

comment on column public.piggery_farm_profiles.feeding_data is
  'Farmer-entered current daily feed intake per head and feed cost per kg by pig production/reproductive category. Blank values mean not recorded; no default ration is assumed.';
