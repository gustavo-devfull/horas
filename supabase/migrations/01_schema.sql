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

create or replace function public.bh_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- RLS: cada usuário lê e grava só as próprias linhas; anon não acessa nada.
do $$
declare t text;
begin
  foreach t in array array['bh_settings','bh_days','bh_months','bh_openings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "own rows select" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows insert" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows update" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows delete" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create trigger bh_touch before update on public.%I for each row execute function public.bh_touch_updated_at()', t);
  end loop;
end $$;
