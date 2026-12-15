create index if not exists piggery_feeding_variables_created_by_idx
  on public.piggery_feeding_variables (created_by);

create index if not exists piggery_feeding_variables_updated_by_idx
  on public.piggery_feeding_variables (updated_by);