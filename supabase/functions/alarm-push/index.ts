// Banco de horas: alarmes por notificação push.
//
// GET  ?op=public-key       -> chave pública VAPID (o app usa para assinar o push)
// POST {op:"tick"}          -> chamado a cada minuto pelo pg_cron (cabeçalho x-cron-secret)
// POST {op:"test"}          -> envia uma notificação de teste para quem está logado (Authorization: Bearer <jwt>)
//
// As chaves VAPID são geradas aqui na primeira chamada e guardadas em bh_server_keys,
// tabela que só o service role lê.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const APP_URL = "https://horas-lac.vercel.app";
const SLOT_NAMES = ["a entrada", "a saída para o almoço", "a volta do almoço", "a saída"];
const WINDOW_MIN = 15; // envia se o horário passou há no máximo 15 min (tolera atrasos do agendador)
const CREDITED = new Set(["holiday", "vacation", "medical", "off"]);
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function getKey(id: string): Promise<string | null> {
  const { data, error } = await db.from("bh_server_keys").select("value").eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

let vapidReady: Promise<string> | null = null;
function setupVapid(): Promise<string> {
  vapidReady ??= (async () => {
    let pub = await getKey("vapid_public");
    let priv = await getKey("vapid_private");
    if (!pub || !priv) {
      const k = webpush.generateVAPIDKeys();
      // As duas linhas entram na mesma instrução: ou as duas existem, ou nenhuma.
      const { error } = await db.from("bh_server_keys").upsert(
        [{ id: "vapid_public", value: k.publicKey }, { id: "vapid_private", value: k.privateKey }],
        { onConflict: "id", ignoreDuplicates: true },
      );
      if (error) throw error;
      pub = await getKey("vapid_public");
      priv = await getKey("vapid_private");
    }
    webpush.setVapidDetails(APP_URL, pub!, priv!);
    return pub!;
  })();
  vapidReady.catch(() => { vapidReady = null; });
  return vapidReady;
}

function localNow(timeZone: string) {
  let tz = timeZone;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { tz = "America/Sao_Paulo"; }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: WD[parts.weekday as string],
  };
}

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

async function sendTo(subs: Sub[], payload: Record<string, unknown>) {
  const results: number[] = [];
  for (const s of subs) {
    try {
      const r = await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 30, urgency: "high", topic: String(payload.tag ?? "bh").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) },
      );
      results.push(r.statusCode);
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 0;
      results.push(code);
      // Assinatura expirada ou cancelada: remove.
      if (code === 404 || code === 410) await db.from("bh_push_subscriptions").delete().eq("id", s.id);
      else console.error("push failed", code, (err as Error).message);
    }
  }
  return results;
}

async function tick() {
  await setupVapid();
  const { data: users, error } = await db
    .from("bh_settings")
    .select("user_id, schedule, alarms, timezone")
    .eq("alarms->>enabled", "true");
  if (error) throw error;

  const report: Array<Record<string, unknown>> = [];
  for (const u of users ?? []) {
    const now = localNow(u.timezone);
    const sch: string[] | null = u.schedule?.[String(now.weekday)] ?? null;
    if (!sch) continue;
    const enabled: boolean[] = u.alarms?.slots ?? [true, true, true, true];
    const due = [0, 1, 2, 3].filter((i) => {
      if (!sch[i] || enabled[i] === false) return false;
      const diff = now.minutes - toMin(sch[i]);
      return diff >= 0 && diff < WINDOW_MIN;
    });
    if (!due.length) continue;

    const { data: dayRow } = await db
      .from("bh_days").select("t1, t2, t3, t4, type")
      .eq("user_id", u.user_id).eq("day", now.day).maybeSingle();
    if (dayRow && CREDITED.has(dayRow.type)) continue;
    const filled = dayRow ? [dayRow.t1, dayRow.t2, dayRow.t3, dayRow.t4] : ["", "", "", ""];

    for (const i of due.filter((i) => !filled[i])) {
      // Registra antes de enviar; se já existir, outro ciclo já avisou.
      const { error: logErr } = await db.from("bh_alarm_log").insert({ user_id: u.user_id, day: now.day, slot: i });
      if (logErr) continue;
      const { data: subs } = await db
        .from("bh_push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", u.user_id);
      if (!subs?.length) continue;
      const results = await sendTo(subs, {
        title: `Hora de registrar ${SLOT_NAMES[i]}`,
        body: `Horário padrão: ${sch[i]}. Toque para registrar.`,
        tag: `bh-${now.day}-${i}`,
        date: now.day,
        slot: i,
        time: sch[i],
        url: `/?alarm=${i}&date=${now.day}`,
      });
      report.push({ slot: i, results });
    }
  }
  // Limpa o histórico antigo.
  await db.from("bh_alarm_log").delete().lt("day", new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10));
  return { checked: users?.length ?? 0, sent: report };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = new URL(req.url);
    if (req.method === "GET" && url.searchParams.get("op") === "public-key") {
      return json({ publicKey: await setupVapid() });
    }
    if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
    const body = await req.json().catch(() => ({}));

    if (body.op === "tick") {
      const secret = await getKey("cron_secret");
      if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "unauthorized" }, 401);
      return json(await tick());
    }

    if (body.op === "test") {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: { user } } = await db.auth.getUser(token);
      if (!user) return json({ error: "unauthorized" }, 401);
      await setupVapid();
      const { data: subs } = await db
        .from("bh_push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", user.id);
      if (!subs?.length) return json({ error: "no-subscription" }, 404);
      const results = await sendTo(subs, {
        title: "Alarme de teste",
        body: "As notificações do Banco de horas estão funcionando.",
        tag: "bh-test",
        url: "/",
      });
      return json({ results });
    }

    return json({ error: "unknown op" }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: "internal" }, 500);
  }
});
