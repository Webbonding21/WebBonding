-- supabase/notas_pendientes.sql
-- Módulo «Notas Pendientes» (/admin/notas) + hoja pública compartible con clientes (/notas/:token)
-- Proyecto Supabase: nvzcfiexndqwdtwvzvph (esquema privado web_bonding). Idempotente.
--
-- Tablas (RLS activo, acceso privado vía RPCs con public.es_admin() o public.puede_seccion('notas');
-- acceso público de solo lectura únicamente por token secreto vía public.nota_publica_ver(p_token)):
--   1. web_bonding.notas_hojas  (hoja infinita por cliente/proyecto)
--   2. web_bonding.notas_items  (líneas de checklist con orden fraccional para inserción rápida con Enter)

create schema if not exists web_bonding;

-- Agregar sección 'notas' a los roles principales (admin, ventas, lectura) si aún no la tienen
update web_bonding.roles
   set secciones = array_append(secciones, 'notas')
 where codigo in ('admin', 'ventas', 'lectura')
   and not ('notas' = any(secciones));

-- ── 1. Hojas de Notas Pendientes (una hoja infinita por cliente / proyecto) ──────────────────────────────────

create table if not exists web_bonding.notas_hojas (
  id            uuid primary key default gen_random_uuid(),
  titulo        varchar(160) not null check (length(btrim(titulo)) between 1 and 160),
  cliente       varchar(160),
  descripcion   text,
  color         varchar(24)  not null default '#2E37FF',
  token_publico text         not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  compartida    boolean      not null default true,
  archivada     boolean      not null default false,
  creada_por    uuid,
  created_at    timestamptz  not null default now(),
  updated_at    timestamptz  not null default now()
);
create index if not exists notas_hojas_updated_idx on web_bonding.notas_hojas (archivada, updated_at desc);

-- ── 2. Ítems del Checklist Infinito ──────────────────────────────────────────────────────────────────────────

create table if not exists web_bonding.notas_items (
  id               uuid primary key default gen_random_uuid(),
  hoja_id          uuid         not null references web_bonding.notas_hojas (id) on delete cascade,
  orden            numeric(14,4) not null default 1000.0000,
  texto            text         not null default '',
  hecha            boolean      not null default false,
  origen           varchar(16)  not null default 'manual' check (origen in ('manual', 'ia')),
  hecha_en         timestamptz,
  hecha_por        uuid,
  hecha_por_nombre varchar(120),
  creado_por       uuid,
  created_at       timestamptz  not null default now(),
  updated_at       timestamptz  not null default now()
);
create index if not exists notas_items_hoja_orden_idx on web_bonding.notas_items (hoja_id, orden asc, created_at asc);

-- RLS estricto: nada directo desde el navegador, todo pasa por RPCs controladas
alter table web_bonding.notas_hojas enable row level security;
alter table web_bonding.notas_items enable row level security;
revoke all on web_bonding.notas_hojas, web_bonding.notas_items from public, anon, authenticated;
grant select, insert, update, delete on web_bonding.notas_hojas, web_bonding.notas_items to service_role;

-- ── 3. Helper de permisos ────────────────────────────────────────────────────────────────────────────────────

create or replace function web_bonding.puede_notas()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.es_admin() or public.puede_seccion('notas') or public.puede_seccion('tareas');
$$;
revoke all on function web_bonding.puede_notas() from public, anon, authenticated;

-- ── 4. RPCs para el Panel (/admin/notas) ─────────────────────────────────────────────────────────────────────

create or replace function public.notas_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hojas      integer;
  v_pendientes integer;
  v_hechos     integer;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select count(*)::int into v_hojas
    from web_bonding.notas_hojas
   where not archivada;

  select
    count(*) filter (where not i.hecha and length(btrim(i.texto)) > 0)::int,
    count(*) filter (where i.hecha and length(btrim(i.texto)) > 0)::int
    into v_pendientes, v_hechos
    from web_bonding.notas_items i
    join web_bonding.notas_hojas h on h.id = i.hoja_id
   where not h.archivada;

  return jsonb_build_object(
    'hojas', coalesce(v_hojas, 0),
    'pendientes', coalesce(v_pendientes, 0),
    'hechos', coalesce(v_hechos, 0)
  );
end $$;

create or replace function public.notas_listar_hojas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', h.id,
        'titulo', h.titulo,
        'cliente', h.cliente,
        'descripcion', h.descripcion,
        'color', h.color,
        'token_publico', h.token_publico,
        'compartida', h.compartida,
        'archivada', h.archivada,
        'created_at', h.created_at,
        'updated_at', h.updated_at,
        'total_items', (select count(*)::int from web_bonding.notas_items i where i.hoja_id = h.id and length(btrim(i.texto)) > 0),
        'pendientes',  (select count(*)::int from web_bonding.notas_items i where i.hoja_id = h.id and not i.hecha and length(btrim(i.texto)) > 0),
        'hechos',      (select count(*)::int from web_bonding.notas_items i where i.hoja_id = h.id and i.hecha and length(btrim(i.texto)) > 0)
      )
      order by h.archivada asc, h.updated_at desc, h.created_at desc
    )
    from web_bonding.notas_hojas h
  ), '[]'::jsonb);
end $$;

create or replace function public.notas_obtener_hoja(p_hoja_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hoja  web_bonding.notas_hojas%rowtype;
  v_items jsonb;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into v_hoja from web_bonding.notas_hojas where id = p_hoja_id;
  if v_hoja.id is null then
    raise exception 'Esa hoja de notas ya no existe.' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'hoja_id', i.hoja_id,
      'orden', i.orden,
      'texto', i.texto,
      'hecha', i.hecha,
      'origen', i.origen,
      'hecha_en', i.hecha_en,
      'hecha_por', i.hecha_por,
      'hecha_por_nombre', i.hecha_por_nombre,
      'created_at', i.created_at,
      'updated_at', i.updated_at
    )
    order by i.orden asc, i.created_at asc
  ), '[]'::jsonb)
    into v_items
    from web_bonding.notas_items i
   where i.hoja_id = p_hoja_id;

  return jsonb_build_object(
    'hoja', to_jsonb(v_hoja),
    'items', v_items
  );
end $$;

create or replace function public.notas_guardar_hoja(p_id uuid, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hoja   web_bonding.notas_hojas%rowtype;
  v_titulo text := btrim(coalesce(p_datos->>'titulo', ''));
  v_cli    text := nullif(btrim(coalesce(p_datos->>'cliente', '')), '');
  v_desc   text := nullif(btrim(coalesce(p_datos->>'descripcion', '')), '');
  v_color  text := coalesce(nullif(btrim(coalesce(p_datos->>'color', '')), ''), '#2E37FF');
  v_comp   boolean := coalesce((p_datos->>'compartida')::boolean, true);
  v_arch   boolean := coalesce((p_datos->>'archivada')::boolean, false);
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_titulo) < 1 then
    raise exception 'Escribe un nombre para la hoja (ej. el cliente o proyecto).' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.notas_hojas (titulo, cliente, descripcion, color, compartida, archivada, creada_por)
    values (left(v_titulo, 160), left(v_cli, 160), v_desc, left(v_color, 24), v_comp, v_arch, auth.uid())
    returning * into v_hoja;
    return to_jsonb(v_hoja);
  end if;

  update web_bonding.notas_hojas
     set titulo      = left(v_titulo, 160),
         cliente     = case when p_datos ? 'cliente' then left(v_cli, 160) else cliente end,
         descripcion = case when p_datos ? 'descripcion' then v_desc else descripcion end,
         color       = case when p_datos ? 'color' then left(v_color, 24) else color end,
         compartida  = case when p_datos ? 'compartida' then v_comp else compartida end,
         archivada   = case when p_datos ? 'archivada' then v_arch else archivada end,
         updated_at  = now()
   where id = p_id
   returning * into v_hoja;

  if v_hoja.id is null then
    raise exception 'Esa hoja ya no existe.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_hoja);
end $$;

create or replace function public.notas_regenerar_token(p_hoja_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  update web_bonding.notas_hojas
     set token_publico = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
         updated_at    = now()
   where id = p_hoja_id
   returning token_publico into v_token;

  if v_token is null then
    raise exception 'Esa hoja ya no existe.' using errcode = 'P0002';
  end if;
  return v_token;
end $$;

create or replace function public.notas_borrar_hoja(p_hoja_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.notas_hojas where id = p_hoja_id;
end $$;

create or replace function public.notas_crear_item(
  p_hoja_id uuid,
  p_texto   text default '',
  p_orden   numeric default null,
  p_origen  text default 'manual'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden numeric(14,4);
  v_item  web_bonding.notas_items%rowtype;
  v_orig  text := case when p_origen = 'ia' then 'ia' else 'manual' end;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  if p_orden is null then
    select coalesce(max(orden), 0) + 1000.0000 into v_orden
      from web_bonding.notas_items
     where hoja_id = p_hoja_id;
  else
    v_orden := p_orden;
  end if;

  insert into web_bonding.notas_items (hoja_id, orden, texto, origen, creado_por)
  values (p_hoja_id, v_orden, coalesce(p_texto, ''), v_orig, auth.uid())
  returning * into v_item;

  update web_bonding.notas_hojas set updated_at = now() where id = p_hoja_id;
  return to_jsonb(v_item);
end $$;

create or replace function public.notas_crear_items_lote(
  p_hoja_id uuid,
  p_textos  text[],
  p_origen  text default 'ia'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base    numeric(14,4);
  v_orig    text := case when p_origen = 'ia' then 'ia' else 'manual' end;
  v_txt     text;
  v_creados jsonb := '[]'::jsonb;
  v_item    web_bonding.notas_items%rowtype;
  v_i       integer := 0;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_textos is null or array_length(p_textos, 1) is null then
    return '[]'::jsonb;
  end if;

  select coalesce(max(orden), 0) into v_base
    from web_bonding.notas_items
   where hoja_id = p_hoja_id;

  foreach v_txt in array p_textos loop
    v_txt := btrim(coalesce(v_txt, ''));
    if length(v_txt) > 0 then
      v_i := v_i + 1;
      insert into web_bonding.notas_items (hoja_id, orden, texto, origen, creado_por)
      values (p_hoja_id, v_base + (v_i * 1000.0000), v_txt, v_orig, auth.uid())
      returning * into v_item;
      v_creados := v_creados || jsonb_build_array(to_jsonb(v_item));
    end if;
  end loop;

  if v_i > 0 then
    update web_bonding.notas_hojas set updated_at = now() where id = p_hoja_id;
  end if;
  return v_creados;
end $$;

create or replace function public.notas_actualizar_item(
  p_id    uuid,
  p_texto text default null,
  p_hecha boolean default null,
  p_orden numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev   web_bonding.notas_items%rowtype;
  v_item   web_bonding.notas_items%rowtype;
  v_nombre text;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into v_prev from web_bonding.notas_items where id = p_id;
  if v_prev.id is null then
    raise exception 'Ese pendiente ya no existe.' using errcode = 'P0002';
  end if;

  if p_hecha is not null and p_hecha = true and not v_prev.hecha then
    select coalesce(nullif(btrim(p.nombre), ''), p.correo) into v_nombre
      from public.perfiles p
     where p.id = auth.uid();
  end if;

  update web_bonding.notas_items
     set texto            = coalesce(p_texto, texto),
         orden            = coalesce(p_orden, orden),
         hecha            = coalesce(p_hecha, hecha),
         hecha_en         = case
                              when p_hecha is null then hecha_en
                              when p_hecha = true and not v_prev.hecha then now()
                              when p_hecha = false then null
                              else hecha_en
                            end,
         hecha_por        = case
                              when p_hecha is null then hecha_por
                              when p_hecha = true and not v_prev.hecha then auth.uid()
                              when p_hecha = false then null
                              else hecha_por
                            end,
         hecha_por_nombre = case
                              when p_hecha is null then hecha_por_nombre
                              when p_hecha = true and not v_prev.hecha then left(coalesce(v_nombre, 'Equipo'), 120)
                              when p_hecha = false then null
                              else hecha_por_nombre
                            end,
         updated_at       = now()
   where id = p_id
   returning * into v_item;

  update web_bonding.notas_hojas set updated_at = now() where id = v_item.hoja_id;
  return to_jsonb(v_item);
end $$;

create or replace function public.notas_borrar_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hoja uuid;
begin
  if not web_bonding.puede_notas() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.notas_items where id = p_id returning hoja_id into v_hoja;
  if v_hoja is not null then
    update web_bonding.notas_hojas set updated_at = now() where id = v_hoja;
  end if;
end $$;

-- ── 5. RPC Pública (solo lectura por token secreto para compartir con el cliente en /notas/:token) ───────────

create or replace function public.nota_publica_ver(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tok   text := btrim(coalesce(p_token, ''));
  v_hoja  web_bonding.notas_hojas%rowtype;
  v_items jsonb;
begin
  if length(v_tok) < 20 then
    return jsonb_build_object('encontrada', false);
  end if;

  select * into v_hoja
    from web_bonding.notas_hojas
   where token_publico = v_tok
     and compartida = true
     and not archivada
   limit 1;

  if v_hoja.id is null then
    return jsonb_build_object('encontrada', false);
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', i.id,
      'texto', i.texto,
      'hecha', i.hecha,
      'hecha_en', i.hecha_en,
      'created_at', i.created_at,
      'orden', i.orden
    )
    order by i.orden asc, i.created_at asc
  ), '[]'::jsonb)
    into v_items
    from web_bonding.notas_items i
   where i.hoja_id = v_hoja.id
     and length(btrim(i.texto)) > 0;

  return jsonb_build_object(
    'encontrada', true,
    'hoja', jsonb_build_object(
      'titulo', v_hoja.titulo,
      'cliente', v_hoja.cliente,
      'descripcion', v_hoja.descripcion,
      'color', v_hoja.color,
      'updated_at', v_hoja.updated_at
    ),
    'items', v_items
  );
end $$;

-- Permisos de ejecución explícitos
revoke all on function public.notas_resumen() from public;
revoke all on function public.notas_listar_hojas() from public;
revoke all on function public.notas_obtener_hoja(uuid) from public;
revoke all on function public.notas_guardar_hoja(uuid, jsonb) from public;
revoke all on function public.notas_regenerar_token(uuid) from public;
revoke all on function public.notas_borrar_hoja(uuid) from public;
revoke all on function public.notas_crear_item(uuid, text, numeric, text) from public;
revoke all on function public.notas_crear_items_lote(uuid, text[], text) from public;
revoke all on function public.notas_actualizar_item(uuid, text, boolean, numeric) from public;
revoke all on function public.notas_borrar_item(uuid) from public;
revoke all on function public.nota_publica_ver(text) from public;

grant execute on function public.notas_resumen() to authenticated;
grant execute on function public.notas_listar_hojas() to authenticated;
grant execute on function public.notas_obtener_hoja(uuid) to authenticated;
grant execute on function public.notas_guardar_hoja(uuid, jsonb) to authenticated;
grant execute on function public.notas_regenerar_token(uuid) to authenticated;
grant execute on function public.notas_borrar_hoja(uuid) to authenticated;
grant execute on function public.notas_crear_item(uuid, text, numeric, text) to authenticated;
grant execute on function public.notas_crear_items_lote(uuid, text[], text) to authenticated;
grant execute on function public.notas_actualizar_item(uuid, text, boolean, numeric) to authenticated;
grant execute on function public.notas_borrar_item(uuid) to authenticated;
grant execute on function public.nota_publica_ver(text) to anon, authenticated;
