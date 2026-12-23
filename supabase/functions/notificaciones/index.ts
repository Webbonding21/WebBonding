// Función de Supabase «notificaciones» (Web Push VAPID para la PWA de webbonding.net/admin):
//   · GET  ?accion=clave_publica → devuelve VAPID_PUBLIC_KEY (pública, necesaria para PushManager.subscribe)
//   · POST { accion: 'despachar', notificacion_id } (x-cron-secret) → envía Web Push real a las suscripciones del usuario
//   · POST { accion: 'cron_recordatorios_tareas' } (x-cron-secret) → envía recordatorio diario de tareas y notas pendientes
//   · POST { accion: 'recordar_pendientes' } (Authorization: Bearer <jwt>) → envía al usuario su resumen de pendientes ahora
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

function fechaHoyCaracas(): string {
  // Venezuela es UTC-4 fijo sin horario de verano
  const ahoraVe = new Date(Date.now() - 4 * 60 * 60 * 1000);
  return ahoraVe.toISOString().slice(0, 10);
}

function fechaYmd(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function cortar(txt: string, max: number): string {
  const s = String(txt ?? '').trim().replace(/\s+/g, ' ');
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

const PESO_PRIO: Record<string, number> = { urgente: 0, alta: 1, media: 2, baja: 3 };

interface FilaTarea {
  id: string;
  titulo: string;
  proyecto: string | null;
  prioridad: string | null;
  fecha_limite: unknown;
  asignado_a: string | null;
  columna_nombre: string;
  columna_orden: number;
}

interface FilaHoja {
  id: string;
  titulo: string;
  cliente: string | null;
  pendientes: number;
}

async function despacharRecordatoriosPendientes(
  usuarios: Array<{ id: string; rol: string; nombre: string }>,
  respetarCooldown: boolean,
) {
  const hoy = fechaHoyCaracas();
  const [tareasRaw, hojasRaw] = await Promise.all([
    db()`
      select t.id, t.titulo, t.proyecto, t.prioridad, t.fecha_limite, t.asignado_a,
             c.nombre as columna_nombre, c.orden as columna_orden
        from web_bonding.tareas t
        join web_bonding.tareas_columnas c on c.id = t.columna_id
       where not coalesce(c.es_final, false)
       order by c.orden asc, t.orden asc`,
    db()`
      select h.id, h.titulo, h.cliente,
             count(i.id)::int as pendientes
        from web_bonding.notas_hojas h
        join web_bonding.notas_items i on i.hoja_id = h.id and not coalesce(i.hecha, false)
       where not coalesce(h.archivada, false)
       group by h.id, h.titulo, h.cliente, h.updated_at
       having count(i.id) > 0
       order by count(i.id) desc, h.updated_at desc`,
  ]);

  const tareas: FilaTarea[] = tareasRaw.map((r) => ({
    id: String(r.id),
    titulo: String(r.titulo ?? ''),
    proyecto: r.proyecto ? String(r.proyecto) : null,
    prioridad: r.prioridad ? String(r.prioridad) : 'media',
    fecha_limite: r.fecha_limite,
    asignado_a: r.asignado_a ? String(r.asignado_a) : null,
    columna_nombre: String(r.columna_nombre ?? ''),
    columna_orden: Number(r.columna_orden ?? 0),
  }));

  const hojas: FilaHoja[] = hojasRaw.map((r) => ({
    id: String(r.id),
    titulo: String(r.titulo ?? ''),
    cliente: r.cliente ? String(r.cliente) : null,
    pendientes: Number(r.pendientes ?? 0),
  }));

  const ordenarTareas = (lista: FilaTarea[]) =>
    [...lista].sort((a, b) => {
      const fa = fechaYmd(a.fecha_limite);
      const fb = fechaYmd(b.fecha_limite);
      const va = fa && fa < hoy ? 0 : fa === hoy ? 1 : 2;
      const vb = fb && fb < hoy ? 0 : fb === hoy ? 1 : 2;
      if (va !== vb) return va - vb;
      const pa = PESO_PRIO[a.prioridad ?? 'media'] ?? 2;
      const pb = PESO_PRIO[b.prioridad ?? 'media'] ?? 2;
      if (pa !== pb) return pa - pb;
      return b.columna_orden - a.columna_orden;
    });

  let notificacionesCreadas = 0;
  let pushEnviados = 0;
  let pushEliminados = 0;
  const detalle: Array<{ usuario_id: string; ruta: string; titulo: string; enviados: number }> = [];

  const yaNotificadoReciente = async (usuarioId: string, ruta: string) => {
    if (!respetarCooldown) return false;
    const [r] = await db()`
      select 1
        from web_bonding.notificaciones
       where usuario_id = ${usuarioId}
         and tipo = 'tarea_recordatorio'
         and ruta = ${ruta}
         and created_at > now() - interval '90 minutes'
       limit 1`;
    return Boolean(r);
  };

  for (const u of usuarios) {
    const esAdmin = u.rol === 'admin';

    // 1) Resumen de Tablero de Tareas (/admin/tareas)
    const misTareas = ordenarTareas(tareas.filter((t) => t.asignado_a === u.id));
    const sinAsignar = esAdmin ? tareas.filter((t) => !t.asignado_a) : [];
    const enRevisionEquipo = esAdmin
      ? tareas.filter((t) => t.asignado_a && t.asignado_a !== u.id && /revisi/i.test(t.columna_nombre))
      : [];

    if (misTareas.length > 0 || sinAsignar.length > 0 || enRevisionEquipo.length > 0) {
      if (!(await yaNotificadoReciente(u.id, '/admin/tareas'))) {
        const vencidas = misTareas.filter((t) => { const f = fechaYmd(t.fecha_limite); return Boolean(f) && f < hoy; }).length;
        const vencenHoy = misTareas.filter((t) => fechaYmd(t.fecha_limite) === hoy).length;
        const urgentes = misTareas.filter((t) => t.prioridad === 'urgente' || t.prioridad === 'alta').length;

        const extrasTit: string[] = [];
        if (vencidas > 0) extrasTit.push(`${vencidas} vencida${vencidas === 1 ? '' : 's'}`);
        if (vencenHoy > 0) extrasTit.push(`${vencenHoy} para hoy`);
        if (urgentes > 0 && vencidas === 0) extrasTit.push(`${urgentes} urgente${urgentes === 1 ? '' : 's'}`);

        let titulo = '';
        if (misTareas.length > 0) {
          titulo = `📋 Tienes ${misTareas.length} tarea${misTareas.length === 1 ? '' : 's'} pendiente${misTareas.length === 1 ? '' : 's'}`;
          if (extrasTit.length) titulo += ` (${extrasTit.slice(0, 2).join(', ')})`;
        } else if (enRevisionEquipo.length > 0) {
          titulo = `📋 ${enRevisionEquipo.length} tarea${enRevisionEquipo.length === 1 ? '' : 's'} del equipo en revisión`;
        } else {
          titulo = `📋 ${sinAsignar.length} tarea${sinAsignar.length === 1 ? '' : 's'} sin asignar`;
        }
        titulo = cortar(titulo, 138);

        const baseLista = misTareas.length > 0 ? misTareas : (enRevisionEquipo.length > 0 ? enRevisionEquipo : sinAsignar);
        const top = baseLista.slice(0, 3).map((t) => {
          const pref = t.proyecto ? `[${t.proyecto}] ` : '';
          const f = fechaYmd(t.fecha_limite);
          const tag = f && f < hoy
            ? ' (Vencida)'
            : f === hoy
              ? ' (Hoy)'
              : t.prioridad === 'urgente'
                ? ' (Urgente)'
                : '';
          return `${pref}${cortar(t.titulo, 52)}${tag}`;
        });

        const partesCuerpo = [top.join(' · ')];
        if (baseLista.length > 3) partesCuerpo.push(`+${baseLista.length - 3} más`);
        if (esAdmin && misTareas.length > 0 && enRevisionEquipo.length > 0) {
          partesCuerpo.push(`${enRevisionEquipo.length} del equipo en revisión`);
        }
        if (esAdmin && misTareas.length > 0 && sinAsignar.length > 0) {
          partesCuerpo.push(`${sinAsignar.length} sin asignar`);
        }
        const cuerpo = cortar(partesCuerpo.join(' · '), 380);

        const [n] = await db()`
          insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
          values (${u.id}, null, 'tarea_recordatorio', ${titulo}, ${cuerpo}, '/admin/tareas')
          returning id`;
        const resPush = await enviarAUsuario(u.id, {
          id: n.id,
          titulo,
          cuerpo,
          ruta: '/admin/tareas',
          tag: 'wb-recordatorio-tareas',
        });
        notificacionesCreadas += 1;
        pushEnviados += resPush.enviados;
        pushEliminados += resPush.eliminados;
        detalle.push({ usuario_id: u.id, ruta: '/admin/tareas', titulo, enviados: resPush.enviados });
      }
    }

    // 2) Resumen de Notas Pendientes (/admin/notas) — para administradores
    if (esAdmin && hojas.length > 0) {
      if (!(await yaNotificadoReciente(u.id, '/admin/notas'))) {
        const totalItems = hojas.reduce((acc, h) => acc + h.pendientes, 0);
        const titulo = cortar(
          `📝 ${totalItems} pendiente${totalItems === 1 ? '' : 's'} en ${hojas.length} hoja${hojas.length === 1 ? '' : 's'} de Notas`,
          138,
        );
        const resumenHojas = hojas.slice(0, 6).map((h) => `${cortar(h.titulo, 26)} (${h.pendientes})`).join(' · ');
        const cuerpo = cortar(
          hojas.length > 6 ? `${resumenHojas} · +${hojas.length - 6} hojas` : resumenHojas,
          380,
        );

        const [n] = await db()`
          insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
          values (${u.id}, null, 'tarea_recordatorio', ${titulo}, ${cuerpo}, '/admin/notas')
          returning id`;
        const resPush = await enviarAUsuario(u.id, {
          id: n.id,
          titulo,
          cuerpo,
          ruta: '/admin/notas',
          tag: 'wb-recordatorio-notas',
        });
        notificacionesCreadas += 1;
        pushEnviados += resPush.enviados;
        pushEliminados += resPush.eliminados;
        detalle.push({ usuario_id: u.id, ruta: '/admin/notas', titulo, enviados: resPush.enviados });
      }
    }
  }

  return {
    ok: true,
    notificaciones: notificacionesCreadas,
    enviados: pushEnviados,
    eliminados: pushEliminados,
    detalle,
  };
}

async function autenticarUsuario(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return null;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, {
    headers: {
      authorization: `Bearer ${jwt}`,
      apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    },
  });
  if (!r.ok) return null;
  const u = await r.json();
  const [p] = await db()`select id, rol, nombre from public.perfiles where id = ${u.id}`;
  return { id: String(u.id), rol: String(p?.rol ?? 'lectura'), nombre: String(p?.nombre ?? u.email ?? '') };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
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

    if (accion === 'cron_recordatorios_tareas') {
      const cronSecret = Deno.env.get('FIRMAS_CRON_SECRET');
      const hdrSecret = req.headers.get('x-cron-secret') ?? '';
      if (!cronSecret || hdrSecret !== cronSecret) return json({ error: 'No autorizado' }, 401);
      const perfiles = await db()`
        select id, rol, coalesce(nombre, '') as nombre
          from public.perfiles
         where rol in ('admin', 'ventas')`;
      const lista = perfiles.map((p) => ({ id: String(p.id), rol: String(p.rol), nombre: String(p.nombre) }));
      const res = await despacharRecordatoriosPendientes(lista, !cuerpo.forzar);
      return json(res);
    }

    if (accion === 'recordar_pendientes') {
      const u = await autenticarUsuario(req);
      if (!u) return json({ error: 'Inicia sesión primero.' }, 401);
      const res = await despacharRecordatoriosPendientes([u], false);
      return json(res);
    }

    if (accion === 'probar') {
      const u = await autenticarUsuario(req);
      if (!u) return json({ error: 'Inicia sesión primero.' }, 401);
      const [n] = await db()`
        insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
        values (${u.id}, ${u.id}, 'prueba', 'Notificaciones activas en Web Bonding',
                'Así te llegarán los avisos de tareas pendientes, notas, cambios de estado, comentarios, leads y pagos.', '/admin/tareas')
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
