-- Alarmes por notificação push. A função alarm-push é publicada com verify_jwt = false
-- (ela mesma confere o x-cron-secret ou o token do usuário).
create extension if not exists pg_cron;
create extension if not exists pg_net schema extensions;

alter table public.bh_settings
  add column alarms jsonb not null default '{"enabled": false, "slots": [true, true, true, true]}'::jsonb,
  add column timezone text not null default 'America/Sao_Paulo';

-- Aparelhos que recebem push (RLS: cada usuário vê só os seus)
create table public.bh_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
alter table public.bh_push_subscriptions enable row level security;
revoke all on public.bh_push_subscriptions from anon;
grant select, insert, update, delete on public.bh_push_subscriptions to authenticated;
create policy "own rows select" on public.bh_push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows insert" on public.bh_push_subscriptions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows update" on public.bh_push_subscriptions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows delete" on public.bh_push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);

-- Só o servidor (service_role) usa estas duas: RLS ligado e sem políticas.
create table public.bh_alarm_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  slot smallint not null check (slot between 0 and 3),
  sent_at timestamptz not null default now(),
  primary key (user_id, day, slot)
);
create table public.bh_server_keys (id text primary key, value text not null, created_at timestamptz not null default now());
insert into public.bh_server_keys (id, value) values ('cron_secret', encode(extensions.gen_random_bytes(32), 'hex'));
-- As chaves VAPID são geradas pela função alarm-push na primeira chamada.

alter table public.bh_alarm_log enable row level security;
alter table public.bh_server_keys enable row level security;
revoke all on public.bh_alarm_log, public.bh_server_keys from anon, authenticated;
grant select, insert, update, delete on public.bh_server_keys, public.bh_alarm_log, public.bh_push_subscriptions to service_role;
grant select on public.bh_settings, public.bh_days to service_role;

-- A cada minuto, chama a função que envia os alarmes vencidos.
select cron.schedule('bh-alarm-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://giijmuigepuktppewhpn.supabase.co/functions/v1/alarm-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.bh_server_keys where id = 'cron_secret')),
    body := '{"op":"tick"}'::jsonb,
    timeout_milliseconds := 20000
  );
$$);
