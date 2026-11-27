// Función de Supabase «equipo» (webbonding.net/admin/equipo): permite a un administrador crear nuevos usuarios del
// panel (correo, contraseña inicial, nombre y tipo de usuario/rol) y eliminar usuarios directamente desde /admin/equipo
// sin entrar al dashboard de Supabase. Se publica con:
//   supabase functions deploy equipo --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
import postgres from 'npm:postgres@3.4.5';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (datos: unknown, estado = 200) =>
  new Response(JSON.stringify(datos), { status: estado, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });

let _sql: ReturnType<typeof postgres> | null = null;
const db = () => (_sql ??= postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 }));

async function verificarAdmin(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw { estado: 401, mensaje: 'Entra con tu usuario administrador.' };
  const url = Deno.env.get('SUPABASE_URL')!;
  const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? sr },
  });
  if (!r.ok) throw { estado: 401, mensaje: 'Tu sesión venció: entra de nuevo.' };
  const u = await r.json();
  const [p] = await db()`select rol from public.perfiles where id = ${u.id}`;
  if (p?.rol !== 'admin') throw { estado: 403, mensaje: 'Solo un administrador puede crear o eliminar usuarios.' };
  return { id: String(u.id), correo: String(u.email ?? '') };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const admin = await verificarAdmin(req);
    const cuerpo = await req.json().catch(() => ({}));
    const accion = String(cuerpo.accion ?? '');
    const url = Deno.env.get('SUPABASE_URL')!;
    const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    if (accion === 'crear_usuario') {
      const correo = String(cuerpo.correo ?? '').trim().toLowerCase();
      const clave = String(cuerpo.clave ?? '');
      const nombre = String(cuerpo.nombre ?? '').trim().slice(0, 100) || null;
      const rol = String(cuerpo.rol ?? 'lectura').trim().toLowerCase();

      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) {
        return json({ error: 'Escribe un correo válido.' }, 400);
      }
      if (clave.length < 8) {
        return json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, 400);
      }
      const [existeRol] = await db()`select codigo from web_bonding.roles where codigo = ${rol}`;
      if (!existeRol) {
        return json({ error: 'Ese tipo de usuario no existe.' }, 400);
      }

      const r = await fetch(`${url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: { authorization: `Bearer ${sr}`, apikey: sr, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: correo,
          password: clave,
          email_confirm: true,
          user_metadata: nombre ? { nombre } : {},
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = String(j.msg ?? j.message ?? j.error_description ?? '');
        if (/already|registered|exists/i.test(msg)) return json({ error: 'Ya existe un usuario con ese correo.' }, 409);
        return json({ error: msg || `No se pudo crear el usuario (${r.status}).` }, 400);
      }
      const nuevoId = String(j.id);
      await db()`
        insert into public.perfiles (id, correo, nombre, rol)
        values (${nuevoId}, ${correo}, ${nombre}, ${rol})
        on conflict (id) do update set correo = excluded.correo, nombre = excluded.nombre, rol = excluded.rol`;
      return json({ ok: true, id: nuevoId, correo, nombre, rol });
    }

    if (accion === 'eliminar_usuario') {
      const id = String(cuerpo.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Usuario no válido.' }, 400);
      if (id === admin.id) return json({ error: 'No puedes eliminar tu propio usuario.' }, 400);
      const r = await fetch(`${url}/auth/v1/admin/users/${id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${sr}`, apikey: sr },
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        return json({ error: j.msg ?? j.message ?? `No se pudo eliminar (${r.status}).` }, 400);
      }
      return json({ ok: true });
    }

    return json({ error: 'Acción desconocida' }, 400);
  } catch (e: unknown) {
    const err = e as { estado?: number; mensaje?: string };
    if (err?.estado) return json({ error: err.mensaje ?? 'Error' }, err.estado);
    console.error(e);
    return json({ error: 'Algo falló en el servidor. Intenta de nuevo.' }, 500);
  }
});
