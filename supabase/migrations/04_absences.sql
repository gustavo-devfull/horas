-- Ausências: vários períodos (início/fim) por dia que descontam do trabalhado, como [["14:00","15:00"], ...].
alter table public.bh_days
  add column absence jsonb not null default '[]'::jsonb
  check (jsonb_typeof(absence) = 'array' and jsonb_array_length(absence) <= 20);
