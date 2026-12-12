-- Horas extras: vários períodos (início/fim) por dia, guardados como [["18:00","20:00"], ...].
alter table public.bh_days
  add column extra jsonb not null default '[]'::jsonb
  check (jsonb_typeof(extra) = 'array' and jsonb_array_length(extra) <= 20);
