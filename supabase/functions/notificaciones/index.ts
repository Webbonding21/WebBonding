// Función de Supabase «notificaciones» (Web Push VAPID para la PWA de webbonding.net/admin):
//   · GET  ?accion=clave_publica → devuelve VAPID_PUBLIC_KEY (pública, necesaria para PushManager.subscribe)
//   · POST { accion: 'despachar', notificacion_id } (x-cron-secret) → envía Web Push real a las suscripciones del usuario
//   · POST { accion: 'probar' } (Authorization: Bearer <jwt>) → inserta una notificación de prueba y dispara el push real
// Se despliega con:
//   supabase functions deploy notificaciones --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
import postgres from 'npm:postgres@3.4.5';
import webpush from 'npm:web-push@3.6.7';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-cron-secret',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const json = (datos: unknown, estado = 200) =>
  new Response(JSON.stringify(datos), { status: estado, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });

let _sql: ReturnType<typeof postgres> | null = null;
const db = () => (_sql ??= postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 }));

let _vapidListo = false;
function prepararVapid() {
  const pub = Deno.env.get('VAPID_PUBLIC_KEY');
  const priv = Deno.env.get('VAPID_PRIVATE_KEY');
  const sub = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:webbonding21@gmail.com';
  if (!pub || !priv) return null;
  if (!_vapidListo) {
    webpush.setVapidDetails(sub, pub, priv);
    _vapidListo = true;
  }
  return { pub, priv };
}

async function enviarAUsuario(usuarioId: string, payload: { id?: string; titulo: string; cuerpo: string; ruta: string; tag?: string }) {
  if (!prepararVapid()) return { enviados: 0, eliminados: 0, error: 'Faltan claves VAPID' };
  const subs = await db()`
    select id, endpoint, p256dh, auth
      from web_bonding.push_suscripciones
     where usuario_id = ${usuarioId}`;
  if (!subs.length) return { enviados: 0, eliminados: 0 };

  let enviados = 0;
  let eliminados = 0;
  const cuerpo = JSON.stringify(payload);
  await Promise.allSettled(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          cuerpo,
          { TTL: 86400 },
        );
        enviados += 1;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          await db()`delete from web_bonding.push_suscripciones where id = ${s.id}`.catch(() => {});
          eliminados += 1;
        } else {
          console.error('push error', s.id, status, err);
        }
      }
    }),
  );
  return { enviados, eliminados };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const pub = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
      return json({ ok: Boolean(pub), clave_publica: pub });
    }
    const cuerpo = await req.json().catch(() => ({}));
    const accion = String(cuerpo.accion ?? '');

    if (accion === 'despachar') {
      const cronSecret = Deno.env.get('FIRMAS_CRON_SECRET');
      const hdrSecret = req.headers.get('x-cron-secret') ?? '';
      if (!cronSecret || hdrSecret !== cronSecret) return json({ error: 'No autorizado' }, 401);
      const nid = String(cuerpo.notificacion_id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(nid)) return json({ error: 'ID inválido' }, 400);
      const [n] = await db()`select * from web_bonding.notificaciones where id = ${nid}`;
      if (!n) return json({ ok: true, enviados: 0 });
      const res = await enviarAUsuario(n.usuario_id, {
        id: n.id,
        titulo: n.titulo,
        cuerpo: n.cuerpo ?? '',
        ruta: n.ruta ?? '/admin/tareas',
        tag: `wb-${n.tipo}-${n.id}`,
      });
      return json({ ok: true, ...res });
    }

    if (accion === 'probar') {
      const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!jwt) return json({ error: 'Inicia sesión primero.' }, 401);
      const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, {
        headers: { authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')! },
      });
      if (!r.ok) return json({ error: 'Sesión vencida.' }, 401);
      const u = await r.json();
      const [n] = await db()`
        insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
        values (${u.id}, ${u.id}, 'prueba', 'Notificaciones activas en Web Bonding',
                'Así te llegarán los avisos de tareas asignadas, comentarios, leads nuevos y pagos.', '/admin/tareas')
        returning id, titulo, cuerpo, ruta`;
      const res = await enviarAUsuario(u.id, {
        id: n.id,
        titulo: n.titulo,
        cuerpo: n.cuerpo ?? '',
        ruta: n.ruta ?? '/admin/tareas',
        tag: `wb-prueba-${n.id}`,
      });
      return json({ ok: true, id: n.id, ...res });
    }

    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'Error al procesar notificaciones.' }, 500);
  }
});
