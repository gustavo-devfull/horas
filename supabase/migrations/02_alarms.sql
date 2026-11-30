-- Alarmes por notificação push (aplicada como "banco_de_horas_alarmes",
-- "banco_de_horas_service_role_grants", "banco_de_horas_alarm_cron" e "move_pg_net_to_extensions_schema").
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

grant select, insert, update, delete on public.bh_server_keys, public.bh_alarm_log, public.bh_push_subscriptions to service_role;
grant select on public.bh_settings, public.bh_days to service_role;

-- A cada minuto, chama a função que envia os alarmes vencidos.
select cron.schedule('bh-alarm-tick', '* * * * *', $$
  select net.http_post(
    url := 'https://pmnivfllnwwqkyznhovo.supabase.co/functions/v1/alarm-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.bh_server_keys where id = 'cron_secret')),
    body := '{"op":"tick"}'::jsonb,
    timeout_milliseconds := 20000
  );
$$);
