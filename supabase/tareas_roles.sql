-- supabase/tareas_roles.sql
-- Tipos de usuario dinámicos (roles con permisos por sección) y tablero de tareas estilo Trello (/admin/tareas y
-- /admin/equipo) para webbonding.net/admin. Se aplica en el proyecto Supabase nvzcfiexndqwdtwvzvph después de
-- admin.sql, leads.sql y portafolio.sql. Es idempotente: se puede correr varias veces sin romper datos.

create schema if not exists web_bonding;
revoke all on schema web_bonding from public, anon, authenticated;
grant usage on schema web_bonding to service_role;

-- ── 1. Tipos de usuario (roles dinámicos con permisos por sección) ──────────────────────────────────────────

create table if not exists web_bonding.roles (
  codigo      text primary key check (codigo ~ '^[a-z0-9_-]{2,32}$'),
  nombre      text not null check (length(btrim(nombre)) between 2 and 60),
  descripcion text check (descripcion is null or length(descripcion) <= 300),
  color       text not null default '#2E37FF' check (color ~ '^#[0-9a-fA-F]{6}$'),
  secciones   text[] not null default array['inicio', 'tareas']::text[],
  sistema     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table web_bonding.roles is 'Tipos de usuario del panel /admin con las secciones permitidas. Ver WebBonding/supabase/tareas_roles.sql';

alter table web_bonding.roles enable row level security;
revoke all on web_bonding.roles from public, anon, authenticated;
grant all on web_bonding.roles to service_role;

-- Roles base del sistema (si ya existen, se respetan los cambios salvo admin que siempre conserva todo)
insert into web_bonding.roles (codigo, nombre, descripcion, color, secciones, sistema) values
  ('admin', 'Administrador',
   'Acceso total: tareas, la web, portafolio, leads, catálogo, contratos, cotizador, cuentas R4, usuarios y tipos de usuario.',
   '#2E37FF',
   array['inicio','tareas','portafolio','apps','proyectos','planes','servicios','preguntas','cifras','palabras','pilares','pasos','leads','catalogo','contratos','cotizador','equipo','r4']::text[],
   true),
  ('ventas', 'Ventas',
   'Tablero de tareas, leads, cotizador con la guía de ventas y cuentas R4 en solo lectura.',
   '#15803D',
   array['inicio','tareas','leads','cotizador','r4']::text[],
   true),
  ('lectura', 'Solo lectura',
   'Tablero de tareas y consulta de cuentas R4.',
   '#6B7280',
   array['inicio','tareas','r4']::text[],
   true)
on conflict (codigo) do nothing;

-- Asegura que 'admin' siempre tenga sistema = true y todas las secciones
update web_bonding.roles
   set sistema = true,
       secciones = array['inicio','tareas','portafolio','apps','proyectos','planes','servicios','preguntas','cifras','palabras','pilares','pasos','leads','catalogo','contratos','cotizador','equipo','r4']::text[]
 where codigo = 'admin';

-- Nombre visible por usuario en public.perfiles + FK contra web_bonding.roles en vez del CHECK rígido
alter table public.perfiles add column if not exists nombre text;
alter table public.perfiles drop constraint if exists perfiles_nombre_check;
alter table public.perfiles add constraint perfiles_nombre_check check (nombre is null or length(nombre) <= 100);
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles drop constraint if exists perfiles_rol_fkey;
alter table public.perfiles add constraint perfiles_rol_fkey
  foreign key (rol) references web_bonding.roles (codigo) on update cascade;

-- ── 2. Funciones de permiso (respaldan los roles personalizados a nivel de base de datos) ───────────────────

create or replace function public.puede_seccion(p_seccion text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.id = (select auth.uid())
       and (p.rol = 'admin' or p_seccion = any(coalesce(r.secciones, '{}'::text[])))
  );
$$;

-- es_ventas() ahora reconoce también cualquier rol personalizado con permiso en 'leads' o 'cotizador'
create or replace function public.es_ventas()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.id = (select auth.uid())
       and (
         p.rol in ('admin', 'ventas')
         or 'leads' = any(coalesce(r.secciones, '{}'::text[]))
         or 'cotizador' = any(coalesce(r.secciones, '{}'::text[]))
       )
  );
$$;

revoke all on function public.puede_seccion(text) from public, anon;
grant execute on function public.puede_seccion(text) to authenticated;
revoke all on function public.es_ventas() from public, anon;
grant execute on function public.es_ventas() to authenticated;

-- Actualizar RPCs de contenido y portafolio para respetar roles con permisos por sección
create or replace function public.contenido_admin(p_seccion text)
returns setof web_bonding.contenido
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion(p_seccion) or (p_seccion = 'ajustes' and public.puede_seccion('catalogo'))) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query select * from web_bonding.contenido c where c.seccion = p_seccion order by c.orden, c.created_at;
end $$;

create or replace function public.guardar_contenido(
  p_id      uuid,
  p_seccion text,
  p_datos   jsonb,
  p_visible boolean default true,
  p_orden   integer default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not (public.es_admin() or public.puede_seccion(p_seccion) or (p_seccion = 'ajustes' and public.puede_seccion('catalogo'))) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Datos no válidos' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.contenido (seccion, datos, visible, orden)
    values (p_seccion, p_datos, coalesce(p_visible, true),
            coalesce(p_orden, coalesce((select max(x.orden) from web_bonding.contenido x where x.seccion = p_seccion), 0) + 1))
    returning id into v_id;
  else
    update web_bonding.contenido
       set datos = p_datos, visible = coalesce(p_visible, true), updated_at = now()
     where id = p_id and seccion = p_seccion
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese elemento ya no existe' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.mostrar_contenido(p_ids uuid[], p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() and exists (
    select 1 from web_bonding.contenido c where c.id = any(p_ids) and not public.puede_seccion(c.seccion)
  ) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.contenido set visible = coalesce(p_visible, true), updated_at = now() where id = any(p_ids);
end $$;

create or replace function public.ordenar_contenido(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() and exists (
    select 1 from web_bonding.contenido c where c.id = any(p_ids) and not public.puede_seccion(c.seccion)
  ) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.contenido c
     set orden = o.n, updated_at = now()
    from unnest(p_ids) with ordinality as o(id, n)
   where c.id = o.id;
end $$;

create or replace function public.borrar_contenido(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if not public.es_admin() and exists (
    select 1 from web_bonding.contenido c where c.id = any(p_ids) and not public.puede_seccion(c.seccion)
  ) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.contenido where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.resumen_contenido()
returns table (seccion text, total bigint, visibles bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query
    select c.seccion, count(*), count(*) filter (where c.visible)
      from web_bonding.contenido c
     where public.es_admin() or public.puede_seccion(c.seccion)
     group by c.seccion
    union all
    select 'portafolio'::text, count(*), count(*) filter (where p.visible)
      from web_bonding.portafolio p
     where public.es_admin() or public.puede_seccion('portafolio');
end $$;

create or replace function public.portafolio_admin()
returns setof web_bonding.portafolio
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('portafolio')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query select * from web_bonding.portafolio p order by p.orden, p.created_at;
end $$;

create or replace function public.guardar_video(
  p_id          uuid,
  p_enlace      text,
  p_titulo      text,
  p_etiqueta    text,
  p_tipo        text    default null,
  p_descripcion text    default null,
  p_duracion    text    default null,
  p_portada     text    default null,
  p_visible     boolean default true
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enlace text := btrim(coalesce(p_enlace, ''));
  v_codigo text := coalesce(substring(v_enlace from '/(?:reels?|p|tv)/([A-Za-z0-9_-]+)'), v_enlace);
  v_id     uuid;
begin
  if not (public.es_admin() or public.puede_seccion('portafolio')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_codigo !~ '^[A-Za-z0-9_-]{5,64}$' then
    raise exception 'Ese enlace no es de una publicación de Instagram' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.portafolio (codigo, titulo, tipo, etiqueta, descripcion, duracion, portada, visible, orden)
    values (v_codigo, btrim(p_titulo), nullif(btrim(p_tipo), ''), btrim(p_etiqueta), nullif(btrim(p_descripcion), ''),
            nullif(btrim(p_duracion), ''), nullif(btrim(p_portada), ''), coalesce(p_visible, true),
            coalesce((select max(x.orden) from web_bonding.portafolio x), 0) + 1)
    returning id into v_id;
  else
    update web_bonding.portafolio
       set codigo = v_codigo, titulo = btrim(p_titulo), tipo = nullif(btrim(p_tipo), ''), etiqueta = btrim(p_etiqueta),
           descripcion = nullif(btrim(p_descripcion), ''), duracion = nullif(btrim(p_duracion), ''),
           portada = nullif(btrim(p_portada), ''), visible = coalesce(p_visible, true), updated_at = now()
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Ese video ya no está en el portafolio' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.mostrar_video(p_id uuid, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('portafolio')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.portafolio set visible = coalesce(p_visible, true), updated_at = now() where id = p_id;
end $$;

create or replace function public.ordenar_portafolio(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('portafolio')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.portafolio p
     set orden = o.n, updated_at = now()
    from unnest(p_ids) with ordinality as o(id, n)
   where p.id = o.id;
end $$;

create or replace function public.quitar_video(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('portafolio')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.portafolio where id = p_id;
end $$;

-- Políticas de Storage para que roles con permiso de portafolio o contenido web puedan subir imágenes
drop policy if exists contenido_ver on storage.objects;
drop policy if exists contenido_subir on storage.objects;
drop policy if exists contenido_borrar on storage.objects;
create policy contenido_ver    on storage.objects for select to authenticated using (bucket_id = 'contenido' and (public.es_admin() or public.puede_seccion('apps') or public.puede_seccion('servicios') or public.puede_seccion('proyectos')));
create policy contenido_subir  on storage.objects for insert to authenticated with check (bucket_id = 'contenido' and (public.es_admin() or public.puede_seccion('apps') or public.puede_seccion('servicios') or public.puede_seccion('proyectos')));
create policy contenido_borrar on storage.objects for delete to authenticated using (bucket_id = 'contenido' and (public.es_admin() or public.puede_seccion('apps') or public.puede_seccion('servicios') or public.puede_seccion('proyectos')));

drop policy if exists portafolio_ver on storage.objects;
drop policy if exists portafolio_subir on storage.objects;
drop policy if exists portafolio_borrar on storage.objects;
create policy portafolio_ver    on storage.objects for select to authenticated using (bucket_id = 'portafolio' and (public.es_admin() or public.puede_seccion('portafolio')));
create policy portafolio_subir  on storage.objects for insert to authenticated with check (bucket_id = 'portafolio' and (public.es_admin() or public.puede_seccion('portafolio')));
create policy portafolio_borrar on storage.objects for delete to authenticated using (bucket_id = 'portafolio' and (public.es_admin() or public.puede_seccion('portafolio')));

-- ── 3. RPCs de acceso, roles y equipo ───────────────────────────────────────────────────────────────────────

create or replace function public.mi_acceso()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_rol text := 'lectura';
  v_nom text;
  v_rec web_bonding.roles%rowtype;
begin
  if v_uid is null then
    return null;
  end if;
  select coalesce(p.rol, 'lectura'), p.nombre into v_rol, v_nom
    from public.perfiles p
   where p.id = v_uid;
  v_rol := coalesce(v_rol, 'lectura');

  select * into v_rec from web_bonding.roles where codigo = v_rol;
  if not found then
    select * into v_rec from web_bonding.roles where codigo = 'lectura';
  end if;

  return jsonb_build_object(
    'rol', v_rol,
    'rol_nombre', coalesce(v_rec.nombre, v_rol),
    'rol_color', coalesce(v_rec.color, '#6B7280'),
    'nombre', v_nom,
    'secciones', coalesce(to_jsonb(v_rec.secciones), '["inicio","tareas"]'::jsonb)
  );
end $$;

create or replace function public.listar_roles()
returns table (
  codigo text,
  nombre text,
  descripcion text,
  color text,
  secciones text[],
  sistema boolean,
  usuarios bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query
    select r.codigo, r.nombre, r.descripcion, r.color, r.secciones, r.sistema,
           (select count(*) from public.perfiles p where p.rol = r.codigo) as usuarios
      from web_bonding.roles r
     order by case when r.codigo = 'admin' then 0 when r.sistema then 1 else 2 end, r.nombre;
end $$;

create or replace function public.guardar_rol(
  p_codigo      text,
  p_nombre      text,
  p_descripcion text default null,
  p_color       text default '#2E37FF',
  p_secciones   text[] default array['inicio', 'tareas']::text[]
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cod  text := lower(regexp_replace(btrim(coalesce(p_codigo, '')), '[^a-zA-Z0-9_-]+', '_', 'g'));
  v_nom  text := btrim(coalesce(p_nombre, ''));
  v_desc text := nullif(left(btrim(coalesce(p_descripcion, '')), 300), '');
  v_col  text := coalesce(nullif(btrim(p_color), ''), '#2E37FF');
  v_secs text[] := coalesce(p_secciones, array['inicio']::text[]);
  v_validas constant text[] := array['inicio','tareas','portafolio','apps','proyectos','planes','servicios','preguntas','cifras','palabras','pilares','pasos','leads','catalogo','contratos','cotizador','equipo','r4']::text[];
begin
  if not public.es_admin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_cod !~ '^[a-z0-9_-]{2,32}$' then
    raise exception 'El código del tipo de usuario debe tener entre 2 y 32 letras o números.' using errcode = '22023';
  end if;
  if length(v_nom) not between 2 and 60 then
    raise exception 'El nombre del tipo de usuario va de 2 a 60 letras.' using errcode = '22023';
  end if;
  if v_col !~ '^#[0-9a-fA-F]{6}$' then
    v_col := '#2E37FF';
  end if;

  -- Filtrar solo secciones válidas y asegurar siempre 'inicio'
  select array(
    select distinct s from unnest(v_secs || array['inicio']::text[]) as s where s = any(v_validas)
  ) into v_secs;

  -- El rol 'admin' siempre conserva todas las secciones
  if v_cod = 'admin' then
    v_secs := v_validas;
  end if;

  insert into web_bonding.roles (codigo, nombre, descripcion, color, secciones, sistema)
  values (v_cod, v_nom, v_desc, v_col, v_secs, false)
  on conflict (codigo) do update
     set nombre = excluded.nombre,
         descripcion = excluded.descripcion,
         color = excluded.color,
         secciones = case when web_bonding.roles.codigo = 'admin' then v_validas else excluded.secciones end,
         updated_at = now();

  return v_cod;
end $$;

create or replace function public.borrar_rol(p_codigo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sis boolean;
  v_uso bigint;
begin
  if not public.es_admin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  select sistema into v_sis from web_bonding.roles where codigo = p_codigo;
  if not found then
    raise exception 'Ese tipo de usuario ya no existe.' using errcode = 'P0002';
  end if;
  if v_sis then
    raise exception 'Los tipos base del sistema no se eliminan.' using errcode = '42501';
  end if;
  select count(*) into v_uso from public.perfiles where rol = p_codigo;
  if v_uso > 0 then
    raise exception 'Todavía hay % usuario(s) con este tipo. Cámbiales el tipo primero.', v_uso using errcode = '23503';
  end if;
  delete from web_bonding.roles where codigo = p_codigo;
end $$;

drop function if exists public.equipo_admin();
create or replace function public.equipo_admin()
returns table (
  id uuid,
  correo text,
  nombre text,
  rol text,
  rol_nombre text,
  rol_color text,
  creado timestamptz,
  ultimo_acceso timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  return query
    select u.id,
           coalesce(p.correo, u.email)::text,
           p.nombre,
           coalesce(p.rol, 'lectura')::text,
           coalesce(r.nombre, coalesce(p.rol, 'lectura'))::text,
           coalesce(r.color, '#6B7280')::text,
           u.created_at,
           u.last_sign_in_at
      from auth.users u
      left join public.perfiles p on p.id = u.id
      left join web_bonding.roles r on r.codigo = coalesce(p.rol, 'lectura')
     order by u.created_at;
end $$;

create or replace function public.cambiar_rol(p_id uuid, p_rol text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_id = (select auth.uid()) then
    raise exception 'Tu propio tipo de usuario no se cambia desde aquí' using errcode = '22023';
  end if;
  if not exists (select 1 from web_bonding.roles where codigo = p_rol) then
    raise exception 'Tipo de usuario no válido' using errcode = '22023';
  end if;
  insert into public.perfiles (id, correo, rol)
  select u.id, u.email, p_rol from auth.users u where u.id = p_id
  on conflict (id) do update set rol = excluded.rol;
  if not found then
    raise exception 'Ese usuario ya no existe' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.actualizar_perfil_nombre(p_id uuid, p_nombre text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nom text := nullif(left(btrim(coalesce(p_nombre, '')), 100), '');
begin
  if not (public.es_admin() or p_id = (select auth.uid())) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  insert into public.perfiles (id, correo, nombre, rol)
  select u.id, u.email, v_nom, 'lectura' from auth.users u where u.id = p_id
  on conflict (id) do update set nombre = excluded.nombre;
end $$;

create or replace function public.miembros_equipo()
returns table (
  id uuid,
  nombre text,
  correo text,
  rol text,
  rol_nombre text,
  rol_color text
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
    select u.id,
           coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email), '@', 1))::text as nombre,
           coalesce(p.correo, u.email)::text as correo,
           coalesce(p.rol, 'lectura')::text as rol,
           coalesce(r.nombre, coalesce(p.rol, 'lectura'))::text as rol_nombre,
           coalesce(r.color, '#6B7280')::text as rol_color
      from auth.users u
      left join public.perfiles p on p.id = u.id
      left join web_bonding.roles r on r.codigo = coalesce(p.rol, 'lectura')
     order by coalesce(nullif(btrim(p.nombre), ''), coalesce(p.correo, u.email));
end $$;

revoke all on function public.mi_acceso() from public, anon;
grant execute on function public.mi_acceso() to authenticated;
revoke all on function public.listar_roles() from public, anon;
grant execute on function public.listar_roles() to authenticated;
revoke all on function public.guardar_rol(text, text, text, text, text[]) from public, anon;
grant execute on function public.guardar_rol(text, text, text, text, text[]) to authenticated;
revoke all on function public.borrar_rol(text) from public, anon;
grant execute on function public.borrar_rol(text) to authenticated;
revoke all on function public.equipo_admin() from public, anon;
grant execute on function public.equipo_admin() to authenticated;
revoke all on function public.cambiar_rol(uuid, text) from public, anon;
grant execute on function public.cambiar_rol(uuid, text) to authenticated;
revoke all on function public.actualizar_perfil_nombre(uuid, text) from public, anon;
grant execute on function public.actualizar_perfil_nombre(uuid, text) to authenticated;
revoke all on function public.miembros_equipo() from public, anon;
grant execute on function public.miembros_equipo() to authenticated;

-- ── 4. Tablero de tareas estilo Trello (web_bonding.tareas_columnas y web_bonding.tareas) ───────────────────

create table if not exists web_bonding.tareas_columnas (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null check (length(btrim(nombre)) between 1 and 60),
  color      text not null default '#2E37FF' check (color ~ '^#[0-9a-fA-F]{6}$'),
  orden      integer not null default 0,
  es_final   boolean not null default false,
  created_at timestamptz not null default now()
);
comment on table web_bonding.tareas_columnas is 'Columnas del tablero estilo Trello (/admin/tareas).';

create table if not exists web_bonding.tareas (
  id           uuid primary key default gen_random_uuid(),
  columna_id   uuid not null references web_bonding.tareas_columnas (id) on delete cascade,
  orden        integer not null default 0,
  titulo       text not null check (length(btrim(titulo)) between 1 and 180),
  descripcion  text check (descripcion is null or length(descripcion) <= 4000),
  asignado_a   uuid references auth.users (id) on delete set null,
  proyecto     text check (proyecto is null or length(proyecto) <= 80),
  prioridad    text not null default 'media' check (prioridad in ('baja', 'media', 'alta', 'urgente')),
  fecha_limite date,
  checklist    jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array' and octet_length(checklist::text) <= 12000),
  etiquetas    text[] not null default '{}'::text[],
  creado_por   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table web_bonding.tareas is 'Tarjetas de tareas del tablero estilo Trello (/admin/tareas).';

create index if not exists tareas_col_orden on web_bonding.tareas (columna_id, orden, created_at);
create index if not exists tareas_asignado on web_bonding.tareas (asignado_a);

create table if not exists web_bonding.tareas_vistas (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null check (length(btrim(nombre)) between 1 and 50),
  tipo       text not null default 'board' check (tipo in ('board', 'table', 'list', 'calendar')),
  config     jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 4000),
  orden      integer not null default 0,
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table web_bonding.tareas_vistas is 'Vistas guardadas estilo Notion para /admin/tareas.';

alter table web_bonding.tareas_columnas enable row level security;
alter table web_bonding.tareas enable row level security;
alter table web_bonding.tareas_vistas enable row level security;
revoke all on web_bonding.tareas_columnas, web_bonding.tareas, web_bonding.tareas_vistas from public, anon, authenticated;
grant all on web_bonding.tareas_columnas, web_bonding.tareas, web_bonding.tareas_vistas to service_role;

-- Columnas iniciales estilo Trello (solo si la tabla está vacía)
do $$
begin
  if not exists (select 1 from web_bonding.tareas_columnas) then
    insert into web_bonding.tareas_columnas (nombre, color, orden, es_final) values
      ('Por hacer',    '#6B7280', 1, false),
      ('En progreso',  '#2E37FF', 2, false),
      ('En revisión',  '#D97706', 3, false),
      ('Listo',        '#15803D', 4, true);
  end if;
end $$;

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

create or replace function public.guardar_vista_tarea(
  p_id     uuid default null,
  p_nombre text default '',
  p_tipo   text default 'board',
  p_config jsonb default '{}'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid;
  v_nom  text := btrim(coalesce(p_nombre, ''));
  v_tipo text := case when p_tipo in ('board', 'table', 'list', 'calendar') then p_tipo else 'board' end;
  v_cfg  jsonb := case when p_config is not null and jsonb_typeof(p_config) = 'object' then p_config else '{}'::jsonb end;
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_nom) not between 1 and 50 then
    raise exception 'El nombre de la vista va de 1 a 50 letras.' using errcode = '22023';
  end if;
  if p_id is null then
    insert into web_bonding.tareas_vistas (nombre, tipo, config, orden, creado_por)
    values (v_nom, v_tipo, v_cfg, coalesce((select max(orden) from web_bonding.tareas_vistas), 0) + 1, (select auth.uid()))
    returning id into v_id;
  else
    update web_bonding.tareas_vistas
       set nombre = v_nom, tipo = v_tipo, config = v_cfg
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Esa vista ya no existe.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.borrar_vista_tarea(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.tareas_vistas where id = p_id;
end $$;

create or replace function public.guardar_columna_tarea(
  p_id       uuid default null,
  p_nombre   text default '',
  p_color    text default '#2E37FF',
  p_es_final boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id  uuid;
  v_nom text := btrim(coalesce(p_nombre, ''));
  v_col text := coalesce(nullif(btrim(p_color), ''), '#2E37FF');
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_nom) not between 1 and 60 then
    raise exception 'El nombre de la columna va de 1 a 60 letras.' using errcode = '22023';
  end if;
  if v_col !~ '^#[0-9a-fA-F]{6}$' then v_col := '#2E37FF'; end if;

  if p_id is null then
    insert into web_bonding.tareas_columnas (nombre, color, orden, es_final)
    values (v_nom, v_col, coalesce((select max(orden) from web_bonding.tareas_columnas), 0) + 1, coalesce(p_es_final, false))
    returning id into v_id;
  else
    update web_bonding.tareas_columnas
       set nombre = v_nom, color = v_col, es_final = coalesce(p_es_final, es_final)
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Esa columna ya no existe.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.ordenar_columnas_tarea(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update web_bonding.tareas_columnas c
     set orden = o.n
    from unnest(p_ids) with ordinality as o(id, n)
   where c.id = o.id;
end $$;

create or replace function public.borrar_columna_tarea(p_id uuid, p_mover_a uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_tareas integer;
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  select count(*) into v_total from web_bonding.tareas_columnas;
  if v_total <= 1 then
    raise exception 'El tablero necesita al menos una columna.' using errcode = '22023';
  end if;
  select count(*) into v_tareas from web_bonding.tareas where columna_id = p_id;
  if v_tareas > 0 then
    if p_mover_a is null or p_mover_a = p_id then
      raise exception 'Esta columna tiene % tarea(s). Muévelas antes de eliminarla.', v_tareas using errcode = '23503';
    end if;
    update web_bonding.tareas
       set columna_id = p_mover_a,
           orden = orden + coalesce((select max(x.orden) from web_bonding.tareas x where x.columna_id = p_mover_a), 0),
           updated_at = now()
     where columna_id = p_id;
  end if;
  delete from web_bonding.tareas_columnas where id = p_id;
end $$;

create or replace function public.guardar_tarea(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_col    uuid := nullif(btrim(coalesce(p_datos->>'columna_id', '')), '')::uuid;
  v_tit    text := btrim(coalesce(p_datos->>'titulo', ''));
  v_desc   text := nullif(left(btrim(coalesce(p_datos->>'descripcion', '')), 4000), '');
  v_asig   uuid := nullif(btrim(coalesce(p_datos->>'asignado_a', '')), '')::uuid;
  v_proy   text := nullif(left(btrim(coalesce(p_datos->>'proyecto', '')), 80), '');
  v_prio   text := coalesce(nullif(btrim(p_datos->>'prioridad'), ''), 'media');
  v_fecha  date := nullif(btrim(coalesce(p_datos->>'fecha_limite', '')), '')::date;
  v_check  jsonb := case when p_datos ? 'checklist' and jsonb_typeof(p_datos->'checklist') = 'array' then p_datos->'checklist' else null end;
  v_etq    text[] := case when p_datos ? 'etiquetas' and jsonb_typeof(p_datos->'etiquetas') = 'array'
                          then array(select left(btrim(x), 30) from jsonb_array_elements_text(p_datos->'etiquetas') as x where btrim(x) <> '')
                          else null end;
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_tit) not between 1 and 180 then
    raise exception 'El título de la tarea va de 1 a 180 letras.' using errcode = '22023';
  end if;
  if v_prio not in ('baja', 'media', 'alta', 'urgente') then
    v_prio := 'media';
  end if;

  if p_id is null then
    if v_col is null then
      select id into v_col from web_bonding.tareas_columnas order by orden, created_at limit 1;
    end if;
    insert into web_bonding.tareas (
      columna_id, orden, titulo, descripcion, asignado_a, proyecto, prioridad, fecha_limite, checklist, etiquetas, creado_por
    ) values (
      v_col,
      coalesce((select max(x.orden) from web_bonding.tareas x where x.columna_id = v_col), 0) + 1,
      v_tit, v_desc, v_asig, v_proy, v_prio, v_fecha,
      coalesce(v_check, '[]'::jsonb), coalesce(v_etq, '{}'::text[]), (select auth.uid())
    ) returning id into v_id;
  else
    update web_bonding.tareas t
       set columna_id   = coalesce(v_col, t.columna_id),
           titulo       = v_tit,
           descripcion  = case when p_datos ? 'descripcion' then v_desc else t.descripcion end,
           asignado_a   = case when p_datos ? 'asignado_a' then v_asig else t.asignado_a end,
           proyecto     = case when p_datos ? 'proyecto' then v_proy else t.proyecto end,
           prioridad    = v_prio,
           fecha_limite = case when p_datos ? 'fecha_limite' then v_fecha else t.fecha_limite end,
           checklist    = coalesce(v_check, t.checklist),
           etiquetas    = coalesce(v_etq, t.etiquetas),
           updated_at   = now()
     where t.id = p_id
    returning t.id into v_id;
    if v_id is null then
      raise exception 'Esa tarea ya no existe.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.mover_tarea(p_id uuid, p_columna_id uuid, p_orden integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pos integer := greatest(coalesce(p_orden, 0), 0);
  v_ids uuid[];
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if not exists (select 1 from web_bonding.tareas_columnas where id = p_columna_id) then
    raise exception 'Esa columna no existe.' using errcode = 'P0002';
  end if;

  update web_bonding.tareas
     set columna_id = p_columna_id, updated_at = now()
   where id = p_id;
  if not found then
    raise exception 'Esa tarea ya no existe.' using errcode = 'P0002';
  end if;

  -- Reconstruir el orden limpio de la columna destino insertando p_id en la posición v_pos
  select array(
    select t.id from web_bonding.tareas t
     where t.columna_id = p_columna_id and t.id <> p_id
     order by t.orden, t.created_at
  ) into v_ids;

  if v_pos >= coalesce(array_length(v_ids, 1), 0) then
    v_ids := v_ids || p_id;
  elsif v_pos = 0 then
    v_ids := p_id || v_ids;
  else
    v_ids := v_ids[1:v_pos] || p_id || v_ids[v_pos + 1:array_length(v_ids, 1)];
  end if;

  update web_bonding.tareas t
     set orden = o.n
    from unnest(v_ids) with ordinality as o(id, n)
   where t.id = o.id;
end $$;

create or replace function public.borrar_tarea(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.tareas where id = p_id;
end $$;

create or replace function public.resumen_tareas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_hoy date := (now() at time zone 'America/Caracas')::date;
begin
  if not (public.es_admin() or public.puede_seccion('tareas')) then
    return jsonb_build_object('pendientes', 0, 'mias', 0, 'urgentes', 0, 'vencidas', 0, 'proximas', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'pendientes', (select count(*)::int from web_bonding.tareas t join web_bonding.tareas_columnas c on c.id = t.columna_id where not c.es_final),
    'mias', (select count(*)::int from web_bonding.tareas t join web_bonding.tareas_columnas c on c.id = t.columna_id where not c.es_final and t.asignado_a = v_uid),
    'urgentes', (select count(*)::int from web_bonding.tareas t join web_bonding.tareas_columnas c on c.id = t.columna_id where not c.es_final and t.prioridad in ('urgente', 'alta')),
    'vencidas', (select count(*)::int from web_bonding.tareas t join web_bonding.tareas_columnas c on c.id = t.columna_id where not c.es_final and t.fecha_limite is not null and t.fecha_limite < v_hoy),
    'proximas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'titulo', t.titulo, 'proyecto', t.proyecto, 'prioridad', t.prioridad,
        'fecha_limite', t.fecha_limite, 'columna', c.nombre, 'columna_color', c.color,
        'asignado_a', t.asignado_a,
        'asignado_nombre', coalesce(nullif(btrim(p.nombre), ''), split_part(coalesce(p.correo, u.email), '@', 1))
      ) order by case t.prioridad when 'urgente' then 0 when 'alta' then 1 when 'media' then 2 else 3 end, t.fecha_limite nulls last, t.created_at)
      from (
        select t2.* from web_bonding.tareas t2
        join web_bonding.tareas_columnas c2 on c2.id = t2.columna_id
        where not c2.es_final
        order by case when t2.asignado_a = v_uid then 0 else 1 end,
                 case t2.prioridad when 'urgente' then 0 when 'alta' then 1 when 'media' then 2 else 3 end,
                 t2.fecha_limite nulls last, t2.created_at
        limit 6
      ) t
      join web_bonding.tareas_columnas c on c.id = t.columna_id
      left join auth.users u on u.id = t.asignado_a
      left join public.perfiles p on p.id = t.asignado_a
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.tablero_tareas() from public, anon;
grant execute on function public.tablero_tareas() to authenticated;
revoke all on function public.guardar_columna_tarea(uuid, text, text, boolean) from public, anon;
grant execute on function public.guardar_columna_tarea(uuid, text, text, boolean) to authenticated;
revoke all on function public.ordenar_columnas_tarea(uuid[]) from public, anon;
grant execute on function public.ordenar_columnas_tarea(uuid[]) to authenticated;
revoke all on function public.borrar_columna_tarea(uuid, uuid) from public, anon;
grant execute on function public.borrar_columna_tarea(uuid, uuid) to authenticated;
revoke all on function public.guardar_tarea(uuid, jsonb) from public, anon;
grant execute on function public.guardar_tarea(uuid, jsonb) to authenticated;
revoke all on function public.mover_tarea(uuid, uuid, integer) from public, anon;
grant execute on function public.mover_tarea(uuid, uuid, integer) to authenticated;
revoke all on function public.borrar_tarea(uuid) from public, anon;
grant execute on function public.borrar_tarea(uuid) to authenticated;
revoke all on function public.resumen_tareas() from public, anon;
grant execute on function public.resumen_tareas() to authenticated;
revoke all on function public.guardar_vista_tarea(uuid, text, text, jsonb) from public, anon;
grant execute on function public.guardar_vista_tarea(uuid, text, text, jsonb) to authenticated;
revoke all on function public.borrar_vista_tarea(uuid) from public, anon;
grant execute on function public.borrar_vista_tarea(uuid) to authenticated;

notify pgrst, 'reload schema';
