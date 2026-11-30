-- Tabelas principais do Banco de horas (aplicada no projeto como "banco_de_horas_schema").
-- Cada usuário lê e grava apenas as próprias linhas (RLS).
create table public.bh_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  name text not null default '',
  company text not null default '',
  contract_minutes integer not null default 9600 check (contract_minutes > 0),
  schedule jsonb not null,
  updated_at timestamptz not null default now()
);
create table public.bh_days (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  t1 text not null default '', t2 text not null default '', t3 text not null default '', t4 text not null default '',
  type text not null default 'work' check (type in ('work', 'holiday', 'vacation', 'medical', 'off')),
  note text not null default '' check (char_length(note) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create table public.bh_months (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ym text not null check (ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  manual_minutes integer,
  contract_minutes integer check (contract_minutes is null or contract_minutes > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, ym)
);
create table public.bh_openings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  year integer not null check (year between 1900 and 3000),
  minutes integer not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, year)
);
-- RLS e políticas "own rows" (select/insert/update/delete) em cada tabela,
-- trigger de updated_at e revoke de anon: ver histórico de migrações no Supabase.
