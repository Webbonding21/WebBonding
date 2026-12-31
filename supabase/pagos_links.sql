-- supabase/pagos_links.sql
-- Módulo «Links de Pago» (/admin/pagos) + Checkout minimalista público (/p/:code)
-- Soporta DOBLE CANAL de cobro:
--   1. personal    -> Cuenta personal Williams (Banco R4 0169 · V-31491968 · 0424-8014588) vía Bank Driver API (0 % comisión, USDT/BCV/Bs.)
--   2. corporativo -> Cuenta oficial Web Bonding, C.A. (Banco R4 0169 · RIF J-50804362-6 · 0422-7198014) vía RikoApi/PayEngine (BCV, opcional IVA 16 %, Pago Móvil + Débito Inmediato OTP)
-- Proyecto Supabase: nvzcfiexndqwdtwvzvph (esquema privado web_bonding). Idempotente.

create schema if not exists web_bonding;

-- Agregar sección 'pagos' a los roles admin y ventas si aún no la tienen
update web_bonding.roles
   set secciones = array_append(secciones, 'pagos')
 where codigo in ('admin', 'ventas')
   and not ('pagos' = any(secciones));

-- ── 1. Tabla principal: Links de Pago ────────────────────────────────────────────────────────────────────────

create table if not exists web_bonding.pagos_links (
  id                      uuid primary key default gen_random_uuid(),
  codigo                  varchar(64)   not null unique check (codigo ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
  canal                   varchar(20)   not null default 'personal' check (canal in ('personal', 'corporativo')),
  titulo                  varchar(180)  not null check (length(btrim(titulo)) between 2 and 180),
  cliente_nombre          varchar(160),
  proyecto_id             uuid          references web_bonding.finanzas_proyectos (id) on delete set null,
  marca_nombre            varchar(100)  not null default 'Web Bonding',
  mostrar_logo_wb         boolean       not null default true,
  moneda                  varchar(16)   not null default 'USDT' check (moneda in ('USDT', 'USD_BCV', 'VES')),
  monto_divisa            numeric(14,2) check (monto_divisa is null or monto_divisa > 0),
  tasa_cambio             numeric(14,4) check (tasa_cambio is null or tasa_cambio > 0),
  aplica_iva              boolean       not null default false,
  base_imponible_bs       numeric(16,2) check (base_imponible_bs is null or base_imponible_bs >= 0),
  iva_bs                  numeric(16,2) check (iva_bs is null or iva_bs >= 0),
  monto_bs                numeric(16,2) not null check (monto_bs > 0),
  permitir_debito         boolean       not null default true,
  estado                  varchar(20)   not null default 'pendiente'
                            check (estado in ('pendiente', 'verificando', 'pagado', 'cancelado')),
  referencia_pagada       varchar(80),
  monto_pagado_bs         numeric(16,2),
  metodo_pagado           varchar(32)
                            check (metodo_pagado is null or metodo_pagado in ('pago_movil_personal', 'pago_movil_oficial', 'debito_inmediato', 'manual')),
  pagado_en               timestamptz,
  tx_detalle              jsonb,
  vps_code                varchar(80),
  movimiento_finanzas_id  uuid          references web_bonding.finanzas_movimientos (id) on delete set null,
  notas_internas          text,
  creado_por              uuid,
  created_at              timestamptz   not null default now(),
  updated_at              timestamptz   not null default now()
);

create index if not exists pagos_links_estado_idx   on web_bonding.pagos_links (estado, created_at desc);
create index if not exists pagos_links_canal_idx    on web_bonding.pagos_links (canal, created_at desc);
create index if not exists pagos_links_proyecto_idx on web_bonding.pagos_links (proyecto_id);
create index if not exists pagos_links_ref_idx      on web_bonding.pagos_links (referencia_pagada) where referencia_pagada is not null;

-- ── 2. Tabla de intentos de cobro (idempotencia escrita ANTES de llamar al motor/VPS) ────────────────────────

create table if not exists web_bonding.pagos_intentos (
  id                   uuid primary key default gen_random_uuid(),
  link_id              uuid          not null references web_bonding.pagos_links (id) on delete cascade,
  canal                varchar(20)   not null check (canal in ('personal', 'corporativo')),
  metodo               varchar(32)   not null check (metodo in ('pago_movil_personal', 'pago_movil_oficial', 'debito_inmediato')),
  idempotency_key      varchar(140)  not null unique,
  estado               varchar(24)   not null default 'en_vuelo'
                         check (estado in ('en_vuelo', 'sin_veredicto', 'aprobado', 'rechazado')),
  banco_pagador        varchar(10),
  cedula_pagador       varchar(24),
  telefono_pagador     varchar(24),
  referencia           varchar(80),
  monto_bs             numeric(16,2) not null,
  motor_movimiento_id  varchar(120),
  motor_uuid           varchar(120),
  mensaje              text,
  respuesta_cruda      jsonb,
  revisado_en          timestamptz,
  created_at           timestamptz   not null default now(),
  updated_at           timestamptz   not null default now()
);

create index if not exists pagos_intentos_link_idx on web_bonding.pagos_intentos (link_id, created_at desc);
create index if not exists pagos_intentos_vivo_idx on web_bonding.pagos_intentos (estado, created_at desc)
  where estado in ('en_vuelo', 'sin_veredicto');

-- RLS estricto: nada directo desde el navegador; todo entra por RPCs seguras o Edge Function (service_role)
alter table web_bonding.pagos_links    enable row level security;
alter table web_bonding.pagos_intentos enable row level security;
revoke all on web_bonding.pagos_links, web_bonding.pagos_intentos from public, anon, authenticated;
grant all on web_bonding.pagos_links, web_bonding.pagos_intentos to service_role;

-- ── 3. Semilla idempotente del link real ya en vivo en el VPS (wb-15606) ─────────────────────────────────────

insert into web_bonding.pagos_links (
  codigo, canal, titulo, cliente_nombre, marca_nombre, mostrar_logo_wb,
  moneda, monto_divisa, tasa_cambio, aplica_iva, base_imponible_bs, iva_bs, monto_bs,
  permitir_debito, estado, vps_code, notas_internas, created_at
)
values (
  'wb-15606',
  'personal',
  'Pago de servicios',
  null,
  'Web Bonding',
  true,
  'USDT',
  156.06,
  1069.7800,
  false,
  166949.87,
  0.00,
  166949.87,
  false,
  'pendiente',
  'wb-15606',
  'Enlace sincronizado desde Bank Driver API VPS (https://2-25-221-45.sslip.io/p/wb-15606).',
  '2026-12-16T20:37:14.359Z'::timestamptz
)
on conflict (codigo) do nothing;

-- ── 4. Helper de permisos ────────────────────────────────────────────────────────────────────────────────────

create or replace function web_bonding.puede_pagos()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.es_admin() or public.puede_seccion('pagos') or public.puede_seccion('finanzas');
$$;
revoke all on function web_bonding.puede_pagos() from public, anon, authenticated;

-- ── 5. RPCs para el Panel (/admin/pagos) ─────────────────────────────────────────────────────────────────────

create or replace function public.pagos_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pendientes  integer;
  v_verificando integer;
  v_pagados     integer;
  v_total_bs    numeric(16,2);
begin
  if not web_bonding.puede_pagos() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select
    count(*) filter (where estado = 'pendiente')::int,
    count(*) filter (where estado = 'verificando')::int,
    count(*) filter (where estado = 'pagado')::int,
    coalesce(sum(coalesce(monto_pagado_bs, monto_bs)) filter (where estado = 'pagado'), 0)
    into v_pendientes, v_verificando, v_pagados, v_total_bs
    from web_bonding.pagos_links;

  return jsonb_build_object(
    'pendientes', coalesce(v_pendientes, 0),
    'verificando', coalesce(v_verificando, 0),
    'pagados', coalesce(v_pagados, 0),
    'total_cobrado_bs', coalesce(v_total_bs, 0)
  );
end $$;

create or replace function public.pagos_listar()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_links     jsonb;
  v_proyectos jsonb;
  v_stats     jsonb;
begin
  if not web_bonding.puede_pagos() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.created_at desc), '[]'::jsonb)
    into v_links
    from (
      select
        l.*,
        p.nombre as proyecto_nombre,
        p.cliente as proyecto_cliente,
        p.moneda as proyecto_moneda,
        (
          select count(*)::int
            from web_bonding.pagos_intentos i
           where i.link_id = l.id
        ) as intentos_count,
        (
          select jsonb_build_object(
            'id', i.id,
            'metodo', i.metodo,
            'estado', i.estado,
            'referencia', i.referencia,
            'mensaje', i.mensaje,
            'created_at', i.created_at
          )
            from web_bonding.pagos_intentos i
           where i.link_id = l.id
           order by i.created_at desc
           limit 1
        ) as ultimo_intento
      from web_bonding.pagos_links l
      left join web_bonding.finanzas_proyectos p on p.id = l.proyecto_id
    ) q;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'codigo', codigo,
    'nombre', nombre,
    'cliente', cliente,
    'moneda', moneda,
    'estado', estado
  ) order by orden asc, nombre asc), '[]'::jsonb)
    into v_proyectos
    from web_bonding.finanzas_proyectos;

  select jsonb_build_object(
    'total', count(*)::int,
    'pendientes', count(*) filter (where estado = 'pendiente')::int,
    'verificando', count(*) filter (where estado = 'verificando')::int,
    'pagados', count(*) filter (where estado = 'pagado')::int,
    'cancelados', count(*) filter (where estado = 'cancelado')::int,
    'cobrado_bs_total', coalesce(sum(coalesce(monto_pagado_bs, monto_bs)) filter (where estado = 'pagado'), 0),
    'cobrado_bs_personal', coalesce(sum(coalesce(monto_pagado_bs, monto_bs)) filter (where estado = 'pagado' and canal = 'personal'), 0),
    'cobrado_bs_corporativo', coalesce(sum(coalesce(monto_pagado_bs, monto_bs)) filter (where estado = 'pagado' and canal = 'corporativo'), 0),
    'pendiente_bs_total', coalesce(sum(monto_bs) filter (where estado in ('pendiente', 'verificando')), 0)
  )
    into v_stats
    from web_bonding.pagos_links;

  return jsonb_build_object(
    'links', v_links,
    'proyectos', v_proyectos,
    'stats', v_stats
  );
end $$;

create or replace function public.pagos_crear(p_datos jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_canal      text := lower(btrim(coalesce(p_datos->>'canal', 'personal')));
  v_moneda     text := upper(btrim(coalesce(p_datos->>'moneda', 'USDT')));
  v_titulo     text := btrim(coalesce(p_datos->>'titulo', ''));
  v_cliente    text := nullif(btrim(coalesce(p_datos->>'cliente_nombre', '')), '');
  v_marca      text := coalesce(nullif(btrim(coalesce(p_datos->>'marca_nombre', '')), ''), 'Web Bonding');
  v_logo       boolean := coalesce((p_datos->>'mostrar_logo_wb')::boolean, true);
  v_aplica_iva boolean := coalesce((p_datos->>'aplica_iva')::boolean, false);
  v_debito     boolean := coalesce((p_datos->>'permitir_debito')::boolean, true);
  v_proy_id    uuid := nullif(btrim(coalesce(p_datos->>'proyecto_id', '')), '')::uuid;
  v_notas      text := nullif(btrim(coalesce(p_datos->>'notas_internas', '')), '');
  v_divisa     numeric(14,2) := nullif(btrim(coalesce(p_datos->>'monto_divisa', '')), '')::numeric;
  v_tasa       numeric(14,4) := nullif(btrim(coalesce(p_datos->>'tasa_cambio', '')), '')::numeric;
  v_bs_in      numeric(16,2) := nullif(btrim(coalesce(p_datos->>'monto_bs', '')), '')::numeric;
  v_base_bs    numeric(16,2);
  v_iva_bs     numeric(16,2) := 0.00;
  v_total_bs   numeric(16,2);
  v_codigo     text := lower(regexp_replace(btrim(coalesce(p_datos->>'codigo', '')), '[^a-z0-9-]+', '-', 'g'));
  v_row        web_bonding.pagos_links;
begin
  if not web_bonding.puede_pagos() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  if v_canal not in ('personal', 'corporativo') then
    raise exception 'Canal inválido (usa personal o corporativo)';
  end if;
  if v_moneda not in ('USDT', 'USD_BCV', 'VES') then
    raise exception 'Moneda inválida';
  end if;
  if v_canal = 'corporativo' and v_moneda = 'USDT' then
    -- En el canal corporativo oficial la tasa de cobro es BCV o Bs. directo
    v_moneda := 'USD_BCV';
  end if;
  if length(v_titulo) < 2 then
    raise exception 'Indica el concepto o título del pago';
  end if;

  if v_moneda = 'VES' then
    if v_bs_in is null or v_bs_in <= 0 then
      raise exception 'Indica el monto en bolívares mayor a cero';
    end if;
    v_divisa := null;
    v_tasa := null;
    v_base_bs := round(v_bs_in, 2);
  else
    if v_divisa is null or v_divisa <= 0 then
      raise exception 'Indica el monto en divisa mayor a cero';
    end if;
    if v_tasa is null or v_tasa <= 0 then
      raise exception 'Indica la tasa de cambio en bolívares';
    end if;
    v_base_bs := round(v_divisa * v_tasa, 2);
  end if;

  if v_canal = 'corporativo' and v_aplica_iva then
    v_iva_bs := round(v_base_bs * 0.16, 2);
    v_total_bs := round(v_base_bs + v_iva_bs, 2);
  else
    v_aplica_iva := false;
    v_iva_bs := 0.00;
    v_total_bs := v_base_bs;
  end if;

  if v_total_bs <= 0 then
    raise exception 'El monto final en bolívares debe ser mayor a cero';
  end if;

  v_codigo := trim(both '-' from v_codigo);
  if v_codigo = '' then
    v_codigo := 'wb-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  elsif length(v_codigo) < 3 then
    v_codigo := 'wb-' || v_codigo;
  end if;

  -- Evitar colisión accidental de código si no fue forzado
  while exists (select 1 from web_bonding.pagos_links where codigo = v_codigo) loop
    v_codigo := 'wb-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end loop;

  insert into web_bonding.pagos_links (
    codigo, canal, titulo, cliente_nombre, proyecto_id, marca_nombre, mostrar_logo_wb,
    moneda, monto_divisa, tasa_cambio, aplica_iva, base_imponible_bs, iva_bs, monto_bs,
    permitir_debito, estado, notas_internas, creado_por
  ) values (
    v_codigo, v_canal, v_titulo, v_cliente, v_proy_id, v_marca, v_logo,
    v_moneda, v_divisa, v_tasa, v_aplica_iva, v_base_bs, v_iva_bs, v_total_bs,
    (v_canal = 'corporativo' and v_debito), 'pendiente', v_notas, auth.uid()
  )
  returning * into v_row;

  return to_jsonb(v_row);
end $$;

create or replace function public.pagos_actualizar_estado(p_id uuid, p_estado text, p_notas text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row web_bonding.pagos_links;
begin
  if not web_bonding.puede_pagos() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  if p_estado not in ('pendiente', 'cancelado') then
    raise exception 'Solo puedes cambiar manualmente a pendiente o cancelado (usa confirmar manual para marcar pagado)';
  end if;

  update web_bonding.pagos_links
     set estado = p_estado,
         notas_internas = coalesce(p_notas, notas_internas),
         updated_at = now()
   where id = p_id
     and estado <> 'pagado'
  returning * into v_row;

  if not found then
    raise exception 'Enlace no encontrado o ya está pagado';
  end if;

  return to_jsonb(v_row);
end $$;

create or replace function public.pagos_marcar_manual(
  p_id uuid,
  p_referencia text,
  p_monto_bs numeric default null,
  p_notas text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ref text := btrim(coalesce(p_referencia, ''));
  v_row web_bonding.pagos_links;
begin
  if not web_bonding.puede_pagos() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_ref) < 3 then
    raise exception 'Indica la referencia bancaria para confirmar el pago';
  end if;

  update web_bonding.pagos_links
     set estado = 'pagado',
         referencia_pagada = v_ref,
         monto_pagado_bs = coalesce(p_monto_bs, monto_bs),
         metodo_pagado = 'manual',
         pagado_en = now(),
         notas_internas = coalesce(nullif(btrim(coalesce(p_notas, '')), ''), notas_internas),
         updated_at = now()
   where id = p_id
  returning * into v_row;

  if not found then
    raise exception 'Enlace de pago no encontrado';
  end if;

  return to_jsonb(v_row);
end $$;

create or replace function public.pagos_registrar_en_finanzas(p_id uuid, p_tipo text default 'cobro_proyecto')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_link   web_bonding.pagos_links;
  v_mov_id uuid;
  v_moneda text;
  v_monto  numeric(14,2);
  v_tasa_bcv numeric(14,4);
  v_tasa_usdt numeric(14,4);
  v_concepto text;
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'Solo administración/finanzas puede registrar movimientos en Tesorería' using errcode = '42501';
  end if;

  select * into v_link from web_bonding.pagos_links where id = p_id for update;
  if not found then
    raise exception 'Enlace no encontrado';
  end if;
  if v_link.estado <> 'pagado' then
    raise exception 'El enlace debe estar pagado antes de registrarlo en Finanzas';
  end if;
  if v_link.movimiento_finanzas_id is not null then
    return jsonb_build_object('ya_registrado', true, 'movimiento_id', v_link.movimiento_finanzas_id);
  end if;

  select tasa_bcv, tasa_usdt into v_tasa_bcv, v_tasa_usdt from web_bonding.finanzas_config limit 1;

  if v_link.moneda = 'USDT' and v_link.monto_divisa is not null then
    v_moneda := 'USDT';
    v_monto := v_link.monto_divisa;
    v_tasa_usdt := coalesce(v_link.tasa_cambio, v_tasa_usdt);
  elsif v_link.moneda = 'USD_BCV' and v_link.monto_divisa is not null then
    v_moneda := 'BCV';
    v_monto := v_link.monto_divisa;
    v_tasa_bcv := coalesce(v_link.tasa_cambio, v_tasa_bcv);
  else
    v_moneda := case when v_link.canal = 'corporativo' then 'BCV' else 'USDT' end;
    v_monto := round(
      coalesce(v_link.monto_pagado_bs, v_link.monto_bs) /
      nullif(case when v_moneda = 'BCV' then v_tasa_bcv else v_tasa_usdt end, 0),
      2
    );
  end if;

  if v_monto is null or v_monto <= 0 then
    raise exception 'No se pudo calcular el monto equivalente para Finanzas';
  end if;

  v_concepto := left(
    coalesce(nullif(v_link.cliente_nombre, '') || ' · ', '') || v_link.titulo || ' (Link #' || upper(v_link.codigo) || ')',
    240
  );

  insert into web_bonding.finanzas_movimientos (
    codigo, fecha, tipo, moneda, monto, tasa_bcv_dia, tasa_usdt_dia,
    proyecto_id, concepto, referencia, es_historico
  ) values (
    'link-' || v_link.codigo,
    coalesce((v_link.pagado_en at time zone 'America/Caracas')::date, (now() at time zone 'America/Caracas')::date),
    case when p_tipo in ('cobro_proyecto', 'cobro_recurrente', 'ajuste') then p_tipo else 'cobro_proyecto' end,
    v_moneda,
    v_monto,
    v_tasa_bcv,
    v_tasa_usdt,
    v_link.proyecto_id,
    v_concepto,
    v_link.referencia_pagada,
    false
  )
  returning id into v_mov_id;

  update web_bonding.pagos_links
     set movimiento_finanzas_id = v_mov_id,
         updated_at = now()
   where id = v_link.id;

  return jsonb_build_object('ok', true, 'movimiento_id', v_mov_id, 'moneda', v_moneda, 'monto', v_monto);
end $$;

create or replace function public.pagos_eliminar(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_estado text;
begin
  if not public.es_admin() then
    raise exception 'Solo administradores pueden eliminar enlaces' using errcode = '42501';
  end if;

  select estado into v_estado from web_bonding.pagos_links where id = p_id;
  if not found then
    raise exception 'Enlace no encontrado';
  end if;
  if v_estado = 'pagado' then
    raise exception 'No se pueden eliminar enlaces ya pagados (quedan para auditoría financiera)';
  end if;

  delete from web_bonding.pagos_links where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Privilegios de ejecución para usuarios autenticados (control interno por rol)
revoke all on function
  public.pagos_resumen(),
  public.pagos_listar(),
  public.pagos_crear(jsonb),
  public.pagos_actualizar_estado(uuid, text, text),
  public.pagos_marcar_manual(uuid, text, numeric, text),
  public.pagos_registrar_en_finanzas(uuid, text),
  public.pagos_eliminar(uuid)
from public, anon;

grant execute on function
  public.pagos_resumen(),
  public.pagos_listar(),
  public.pagos_crear(jsonb),
  public.pagos_actualizar_estado(uuid, text, text),
  public.pagos_marcar_manual(uuid, text, numeric, text),
  public.pagos_registrar_en_finanzas(uuid, text),
  public.pagos_eliminar(uuid)
to authenticated, service_role;

-- ── 6. Reconciliación automática de Débito Inmediato en vuelo (pg_cron cada 2 min) ──────────────────────────
-- Solo dispara HTTP si existen intentos corporativos vivos (< 24 h) con motor_movimiento_id/motor_uuid.
select cron.unschedule(jobid)
  from cron.job
 where jobname = 'web_bonding_pagos_reconciliar';

select cron.schedule(
  'web_bonding_pagos_reconciliar',
  '*/2 * * * *',
  $cron$
  do $blk$
  begin
    if exists (
      select 1
        from web_bonding.pagos_intentos i
        join web_bonding.pagos_links l on l.id = i.link_id
       where i.canal = 'corporativo'
         and i.estado in ('en_vuelo', 'sin_veredicto')
         and (i.motor_movimiento_id is not null or i.motor_uuid is not null)
         and i.created_at > now() - interval '24 hours'
         and l.estado <> 'pagado'
    ) then
      perform net.http_post(
        url := 'https://nvzcfiexndqwdtwvzvph.supabase.co/functions/v1/pagos-api',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'firmas_cron_secret' limit 1)
        ),
        body := jsonb_build_object('accion', 'reconciliar_pendientes')
      );
    end if;
  end $blk$;
  $cron$
);
