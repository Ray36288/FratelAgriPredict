alter table public.feed_purchases
  add column if not exists voided_at timestamptz;

comment on column public.feed_purchases.voided_at is
  'Timestamp when a purchase was voided while retaining its purchase and payment audit history.';
