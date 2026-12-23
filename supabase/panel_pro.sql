-- supabase/panel_pro.sql
-- Funciones avanzadas del panel /admin:
--   1. Notificaciones in-app (campana) + Web Push real (VAPID) disparado por trigger pg_net (una sola fuente de verdad).
--   2. Comentarios en cada tarea (/admin/tareas) con notificación automática al responsable y creador.
--   3. Registro de tiempo trabajado por tarea (cronómetro en vivo) y duplicar tarea en 1 clic.
--   4. Trigger automático cuando entra un lead nuevo en web_bonding.leads → notifica al equipo de ventas y admin.
-- Se aplica después de tareas_roles.sql. Idempotente.

create schema if not exists web_bonding;

-- ── 1. Tiempo trabajado y comentarios por tarea ─────────────────────────────────────────────────────────────

alter table web_bonding.tareas add column if not exists tiempo_seg integer not null default 0;
alter table web_bonding.tareas drop constraint if exists tareas_tiempo_seg_check;
alter table web_bonding.tareas add constraint tareas_tiempo_seg_check check (tiempo_seg >= 0 and tiempo_seg <= 36000000);

create table if not exists web_bonding.tareas_comentarios (
  id         uuid primary key default gen_random_uuid(),
  tarea_id   uuid not null references web_bonding.tareas (id) on delete cascade,
  autor_id   uuid references auth.users (id) on delete set null,
  texto      text not null check (length(btrim(texto)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists tareas_comentarios_tarea on web_bonding.tareas_comentarios (tarea_id, created_at);
alter table web_bonding.tareas_comentarios enable row level security;
revoke all on web_bonding.tareas_comentarios from public, anon, authenticated;
grant all on web_bonding.tareas_comentarios to service_role;

-- Actualizar tablero_tareas() para incluir tiempo_seg y comentarios_count por tarea
create or replace function public.tablero_tareas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'columnas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'nombre', c.nombre, 'color', c.color, 'orden', c.orden, 'es_final', c.es_final
      ) order by c.orden, c.created_at)
      from web_bonding.tareas_columnas c
    ), '[]'::jsonb),
    'tareas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'columna_id', t.columna_id,
        'orden', t.orden,
        'titulo', t.titulo,
        'descripcion', t.descripcion,
        'asignado_a', t.asignado_a,
        'proyecto', t.proyecto,
        'prioridad', t.prioridad,
        'fecha_limite', t.fecha_limite,
        'checklist', t.checklist,
        'etiquetas', t.etiquetas,
        'tiempo_seg', t.tiempo_seg,
        'comentarios_count', (select count(*)::int from web_bonding.tareas_comentarios cm where cm.tarea_id = t.id),
        'creado_por', t.creado_por,
        'created_at', t.created_at,
        'updated_at', t.updated_at
      ) order by t.orden, t.created_at)
      from web_bonding.tareas t
    ), '[]'::jsonb),
    'vistas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'nombre', v.nombre, 'tipo', v.tipo, 'config', v.config, 'orden', v.orden
      ) order by v.orden, v.created_at)
      from web_bonding.tareas_vistas v
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.comentarios_tarea(p_tarea_id uuid)
returns table (
  id uuid,
  tarea_id uuid,
  autor_id uuid,
  autor_nombre text,
  autor_color text,
  texto text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query
    select c.id, c.tarea_id, c.autor_id,
           coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email, 'Equipo'), '@', 1))::text,
           coalesce(r.color, '#2E37FF')::text,
           c.texto,
           c.created_at
      from web_bonding.tareas_comentarios c
      left join auth.users u on u.id = c.autor_id
      left join public.perfiles p on p.id = c.autor_id
      left join web_bonding.roles r on r.codigo = coalesce(p.rol, 'lectura')
     where c.tarea_id = p_tarea_id
     order by c.created_at asc;
end $$;

create or replace function public.agregar_comentario_tarea(p_tarea_id uuid, p_texto text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id  uuid;
  v_txt text := btrim(coalesce(p_texto, ''));
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_txt) not between 1 and 2000 then
    raise exception 'El comentario va de 1 a 2000 caracteres.' using errcode = '22023';
  end if;
  insert into web_bonding.tareas_comentarios (tarea_id, autor_id, texto)
  values (p_tarea_id, (select auth.uid()), v_txt)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.borrar_comentario_tarea(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.tareas_comentarios
   where id = p_id and (public.es_admin() or autor_id = (select auth.uid()));
end $$;

create or replace function public.sumar_tiempo_tarea(p_tarea_id uuid, p_segundos integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_add   integer := greatest(0, least(coalesce(p_segundos, 0), 86400));
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.tareas
     set tiempo_seg = tiempo_seg + v_add, updated_at = now()
   where id = p_tarea_id
  returning tiempo_seg into v_total;
  if v_total is null then
    raise exception 'Esa tarea ya no existe.' using errcode = 'P0002';
  end if;
  return v_total;
end $$;

create or replace function public.duplicar_tarea(p_tarea_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orig web_bonding.tareas%rowtype;
  v_id   uuid;
  v_chk  jsonb;
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  select * into v_orig from web_bonding.tareas where id = p_tarea_id;
  if not found then
    raise exception 'Esa tarea ya no existe.' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', elem->>'id', 'texto', elem->>'texto', 'hecha', false)), '[]'::jsonb)
    into v_chk
    from jsonb_array_elements(coalesce(v_orig.checklist, '[]'::jsonb)) as elem;

  insert into web_bonding.tareas (
    columna_id, orden, titulo, descripcion, asignado_a, proyecto, prioridad, fecha_limite, checklist, etiquetas, tiempo_seg, creado_por
  ) values (
    v_orig.columna_id,
    coalesce((select max(x.orden) from web_bonding.tareas x where x.columna_id = v_orig.columna_id), 0) + 1,
    left(v_orig.titulo || ' (copia)', 180),
    v_orig.descripcion, v_orig.asignado_a, v_orig.proyecto, v_orig.prioridad, v_orig.fecha_limite,
    v_chk, v_orig.etiquetas, 0, (select auth.uid())
  ) returning id into v_id;
  return v_id;
end $$;

-- ── 2. Notificaciones in-app + Suscripciones Web Push (una sola fuente de verdad) ───────────────────────────

create table if not exists web_bonding.notificaciones (
  id         uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references auth.users (id) on delete cascade,
  actor_id   uuid references auth.users (id) on delete set null,
  tipo       text not null check (tipo in ('tarea_asignada', 'tarea_estado', 'tarea_completada', 'tarea_comentario', 'tarea_recordatorio', 'nota_pendiente', 'lead_nuevo', 'pago_recordatorio', 'sistema', 'prueba')),
  titulo     text not null check (length(btrim(titulo)) between 1 and 140),
  cuerpo     text check (cuerpo is null or length(cuerpo) <= 400),
  ruta       text not null default '/admin/tareas',
  leida_en   timestamptz,
  created_at timestamptz not null default now()
);
-- Actualizar constraint en instalaciones existentes para aceptar tarea_estado, tarea_completada, tarea_recordatorio y nota_pendiente
alter table web_bonding.notificaciones drop constraint if exists notificaciones_tipo_check;
alter table web_bonding.notificaciones add constraint notificaciones_tipo_check
  check (tipo in ('tarea_asignada', 'tarea_estado', 'tarea_completada', 'tarea_comentario', 'tarea_recordatorio', 'nota_pendiente', 'lead_nuevo', 'pago_recordatorio', 'sistema', 'prueba'));
create index if not exists notificaciones_usuario on web_bonding.notificaciones (usuario_id, created_at desc);

create table if not exists web_bonding.push_suscripciones (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid not null references auth.users (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  dispositivo text check (dispositivo is null or length(dispositivo) <= 160),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists push_suscripciones_usuario on web_bonding.push_suscripciones (usuario_id);

alter table web_bonding.notificaciones enable row level security;
alter table web_bonding.push_suscripciones enable row level security;
revoke all on web_bonding.notificaciones, web_bonding.push_suscripciones from public, anon, authenticated;
grant all on web_bonding.notificaciones, web_bonding.push_suscripciones to service_role;

-- Trigger maestro: cada fila insertada en web_bonding.notificaciones dispara Web Push vía pg_net → Edge Function «notificaciones»
create or replace function web_bonding.notificacion_disparar_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  -- Las pruebas manuales y recordatorios de tareas se despachan de forma síncrona desde la función «notificaciones»
  if new.tipo in ('prueba', 'tarea_recordatorio') then return new; end if;
  -- Solo llama a la Edge Function si el destinatario tiene al menos una suscripción Web Push activa
  if not exists (select 1 from web_bonding.push_suscripciones ps where ps.usuario_id = new.usuario_id) then
    return new;
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'firmas_cron_secret' limit 1;
  if v_secret is null then
    return new;
  end if;

  perform net.http_post(
    url := 'https://nvzcfiexndqwdtwvzvph.supabase.co/functions/v1/notificaciones',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('accion', 'despachar', 'notificacion_id', new.id),
    timeout_milliseconds := 15000
  );
  return new;
exception when others then
  -- Nunca bloquear un INSERT principal por un fallo transitorio de red
  return new;
end $$;

drop trigger if exists trg_notificacion_push on web_bonding.notificaciones;
create trigger trg_notificacion_push
  after insert on web_bonding.notificaciones
  for each row execute function web_bonding.notificacion_disparar_push();

-- Trigger 1: cuando se asigna o reasigna una tarea a otra persona
create or replace function web_bonding.trg_fn_tarea_asignada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_actor_nom text;
  v_proy text := case when new.proyecto is not null then '[' || new.proyecto || '] ' else '' end;
begin
  if new.asignado_a is null then return new; end if;
  if tg_op = 'UPDATE' and old.asignado_a is not distinct from new.asignado_a then return new; end if;
  if v_actor is not null and new.asignado_a = v_actor then return new; end if;

  select coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email, 'Un compañero'), '@', 1))
    into v_actor_nom
    from auth.users u left join public.perfiles p on p.id = u.id
   where u.id = v_actor;

  insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
  values (
    new.asignado_a,
    v_actor,
    'tarea_asignada',
    'Nueva tarea asignada',
    left(v_proy || new.titulo || coalesce(' · por ' || v_actor_nom, ''), 380),
    '/admin/tareas'
  );
  return new;
end $$;

drop trigger if exists trg_tarea_asignada on web_bonding.tareas;
create trigger trg_tarea_asignada
  after insert or update of asignado_a on web_bonding.tareas
  for each row execute function web_bonding.trg_fn_tarea_asignada();

-- Trigger 1B: cuando una tarea cambia de estado/columna (ej. Por hacer → En revisión → Listo)
--   · Si se completa (columna final): notifica a TODOS los admins, al responsable, al creador Y al propio actor (aunque la complete el mismo usuario).
--   · Si cambia a otro estado (ej. En progreso / En revisión): notifica a todos los admins, al responsable y al creador (excluyendo al actor para evitar eco, salvo que un miembro del equipo la mueva).
create or replace function web_bonding.trg_fn_tarea_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor     uuid := (select auth.uid());
  v_actor_nom text;
  v_col_old   record;
  v_col_new   record;
  v_proy      text := case when new.proyecto is not null then '[' || new.proyecto || '] ' else '' end;
  v_tipo      text;
  v_titulo    text;
  v_cuerpo    text;
  v_dest      uuid;
begin
  if old.columna_id is not distinct from new.columna_id then
    return new;
  end if;

  select nombre, es_final into v_col_old from web_bonding.tareas_columnas where id = old.columna_id;
  select nombre, es_final into v_col_new from web_bonding.tareas_columnas where id = new.columna_id;
  if v_col_new.nombre is null then
    return new;
  end if;

  select coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email, 'Un compañero'), '@', 1))
    into v_actor_nom
    from auth.users u left join public.perfiles p on p.id = u.id
   where u.id = v_actor;
  v_actor_nom := coalesce(v_actor_nom, 'Alguien del equipo');

  if coalesce(v_col_new.es_final, false) then
    v_tipo   := 'tarea_completada';
    v_titulo := left('✅ Tarea completada: ' || new.titulo, 140);
    v_cuerpo := left(v_proy || v_actor_nom || ' la pasó de «' || coalesce(v_col_old.nombre, 'Anterior') || '» a «' || v_col_new.nombre || '»', 380);
  else
    v_tipo   := 'tarea_estado';
    v_titulo := left('🔄 ' || v_actor_nom || ' movió a ' || v_col_new.nombre, 140);
    v_cuerpo := left(v_proy || '«' || new.titulo || '» · ' || coalesce(v_col_old.nombre, 'Anterior') || ' → ' || v_col_new.nombre, 380);
  end if;

  for v_dest in
    select distinct dest_id
      from (
        -- Todos los administradores reciben SIEMPRE cualquier cambio de estado o completado (incluso si lo movieron desde otro dispositivo)
        select p.id as dest_id from public.perfiles p where p.rol = 'admin'
        union all
        select new.asignado_a where new.asignado_a is not null and (coalesce(v_col_new.es_final, false) or new.asignado_a is distinct from v_actor)
        union all
        select new.creado_por where new.creado_por is not null and (coalesce(v_col_new.es_final, false) or new.creado_por is distinct from v_actor)
        union all
        select v_actor where v_actor is not null and coalesce(v_col_new.es_final, false)
      ) q
     where dest_id is not null
  loop
    insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
    values (v_dest, v_actor, v_tipo, v_titulo, v_cuerpo, '/admin/tareas');
  end loop;

  return new;
end $$;

drop trigger if exists trg_tarea_estado on web_bonding.tareas;
create trigger trg_tarea_estado
  after update of columna_id on web_bonding.tareas
  for each row execute function web_bonding.trg_fn_tarea_estado();

-- Trigger 2: cuando alguien comenta en una tarea → avisa al responsable y creador (salvo al mismo que comentó)
create or replace function web_bonding.trg_fn_tarea_comentario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tarea web_bonding.tareas%rowtype;
  v_autor text;
  v_dest  uuid;
begin
  select * into v_tarea from web_bonding.tareas where id = new.tarea_id;
  if not found then return new; end if;

  select coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email, 'Equipo'), '@', 1))
    into v_autor
    from auth.users u left join public.perfiles p on p.id = u.id
   where u.id = new.autor_id;

  for v_dest in
    select distinct x from unnest(array[v_tarea.asignado_a, v_tarea.creado_por]) as x
     where x is not null and x is distinct from new.autor_id
  loop
    insert into web_bonding.notificaciones (usuario_id, actor_id, tipo, titulo, cuerpo, ruta)
    values (
      v_dest,
      new.autor_id,
      'tarea_comentario',
      left(coalesce(v_autor, 'Alguien') || ' comentó en «' || v_tarea.titulo || '»', 140),
      left(new.texto, 360),
      '/admin/tareas'
    );
  end loop;
  return new;
end $$;

drop trigger if exists trg_tarea_comentario on web_bonding.tareas_comentarios;
create trigger trg_tarea_comentario
  after insert on web_bonding.tareas_comentarios
  for each row execute function web_bonding.trg_fn_tarea_comentario();

-- Trigger 3: cuando llega un lead nuevo en web_bonding.leads → notifica a admin y ventas
create or replace function web_bonding.trg_fn_lead_nuevo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  for v_uid in
    select p.id
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.rol = 'admin' or 'leads' = any(coalesce(r.secciones, '{}'::text[]))
  loop
    insert into web_bonding.notificaciones (usuario_id, tipo, titulo, cuerpo, ruta)
    values (
      v_uid,
      'lead_nuevo',
      'Nuevo lead en webbonding.net',
      left(coalesce(new.nombre, 'Prospecto') || ' · ' || coalesce(new.tipo, 'Consulta') || ' (' || coalesce(new.telefono, '') || ')', 360),
      '/admin/leads'
    );
  end loop;
  return new;
end $$;

drop trigger if exists trg_lead_nuevo_noti on web_bonding.leads;
create trigger trg_lead_nuevo_noti
  after insert on web_bonding.leads
  for each row execute function web_bonding.trg_fn_lead_nuevo();

-- ── 3. RPCs de la campana y suscripciones Web Push ──────────────────────────────────────────────────────────

create or replace function public.mis_notificaciones(p_limite integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_lim integer := greatest(1, least(coalesce(p_limite, 30), 100));
begin
  if v_uid is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'no_leidas', (select count(*)::int from web_bonding.notificaciones n where n.usuario_id = v_uid and n.leida_en is null),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'tipo', n.tipo, 'titulo', n.titulo, 'cuerpo', n.cuerpo,
        'ruta', n.ruta, 'leida_en', n.leida_en, 'created_at', n.created_at
      ) order by n.created_at desc)
      from (
        select * from web_bonding.notificaciones
         where usuario_id = v_uid
         order by created_at desc
         limit v_lim
      ) n
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.marcar_notificaciones_leidas(p_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_id is null then
    update web_bonding.notificaciones set leida_en = now() where usuario_id = v_uid and leida_en is null;
  else
    update web_bonding.notificaciones set leida_en = now() where id = p_id and usuario_id = v_uid and leida_en is null;
  end if;
end $$;

create or replace function public.guardar_push_suscripcion(
  p_endpoint    text,
  p_p256dh      text,
  p_auth        text,
  p_dispositivo text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  insert into web_bonding.push_suscripciones (usuario_id, endpoint, p256dh, auth, dispositivo, updated_at)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(coalesce(p_dispositivo, ''), 160), now())
  on conflict (endpoint) do update
     set usuario_id = excluded.usuario_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         dispositivo = excluded.dispositivo,
         updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.quitar_push_suscripcion(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.push_suscripciones where endpoint = p_endpoint and usuario_id = v_uid;
end $$;

revoke all on function public.comentarios_tarea(uuid) from public, anon;
grant execute on function public.comentarios_tarea(uuid) to authenticated;
revoke all on function public.agregar_comentario_tarea(uuid, text) from public, anon;
grant execute on function public.agregar_comentario_tarea(uuid, text) to authenticated;
revoke all on function public.borrar_comentario_tarea(uuid) from public, anon;
grant execute on function public.borrar_comentario_tarea(uuid) to authenticated;
revoke all on function public.sumar_tiempo_tarea(uuid, integer) from public, anon;
grant execute on function public.sumar_tiempo_tarea(uuid, integer) to authenticated;
revoke all on function public.duplicar_tarea(uuid) from public, anon;
grant execute on function public.duplicar_tarea(uuid) to authenticated;
revoke all on function public.mis_notificaciones(integer) from public, anon;
grant execute on function public.mis_notificaciones(integer) to authenticated;
revoke all on function public.marcar_notificaciones_leidas(uuid) from public, anon;
grant execute on function public.marcar_notificaciones_leidas(uuid) to authenticated;
revoke all on function public.guardar_push_suscripcion(text, text, text, text) from public, anon;
grant execute on function public.guardar_push_suscripcion(text, text, text, text) to authenticated;
revoke all on function public.quitar_push_suscripcion(text) from public, anon;
grant execute on function public.quitar_push_suscripcion(text) to authenticated;

notify pgrst, 'reload schema';
