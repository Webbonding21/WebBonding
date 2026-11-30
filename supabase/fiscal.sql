-- supabase/fiscal.sql
-- Módulo Tributario y Fiscal (Venezuela) para WEB BONDING, C.A. (RIF J-50804362-6, Contribuyente Ordinario IVA,
-- Municipio Iribarren - SEMAT). Se aplica en Supabase (nvzcfiexndqwdtwvzvph) después de tareas_roles.sql. Idempotente.
--
-- Tablas (esquema privado web_bonding, RLS activo, acceso solo vía RPCs con public.es_admin() o public.puede_seccion('fiscal')):
--   1. web_bonding.configuracion_fiscal
--   2. web_bonding.terceros_fiscales
--   3. web_bonding.libro_ventas
--   4. web_bonding.libro_compras
--   5. web_bonding.declaraciones_mensuales

create schema if not exists web_bonding;

-- Agregar sección 'fiscal' al rol admin si no está presente
update web_bonding.roles
   set secciones = array_append(secciones, 'fiscal')
 where codigo = 'admin'
   and not ('fiscal' = any(secciones));

-- ── 1. Configuración Fiscal de la Empresa ───────────────────────────────────────────────────────────────────

create table if not exists web_bonding.configuracion_fiscal (
  id                      uuid primary key default gen_random_uuid(),
  razon_social            varchar(150) not null default 'WEB BONDING, C.A.',
  rif                     varchar(20)  not null default 'J-50804362-6',
  domicilio_fiscal        text         not null default 'Carrera 15, entre Calles 27 y 28, Edif. Torre Centro, Piso 1, Oficina 1-A, Sector Centro, Barquisimeto, Estado Lara.',
  municipio_tributario    varchar(120) not null default 'Municipio Iribarren (Portal SEMAT)',
  tipo_contribuyente      varchar(30)  not null default 'ORDINARIO' check (tipo_contribuyente in ('ORDINARIO', 'ESPECIAL')),
  alicuota_iva_general    numeric(5,2) not null default 16.00 check (alicuota_iva_general >= 0 and alicuota_iva_general <= 30),
  alicuota_municipal      numeric(5,2) not null default 1.50  check (alicuota_municipal >= 0 and alicuota_municipal <= 20),
  porcentaje_reserva_islr numeric(5,2) not null default 15.00 check (porcentaje_reserva_islr >= 0 and porcentaje_reserva_islr <= 50),
  tasa_bcv_referencia     numeric(14,4) not null default 0.0000 check (tasa_bcv_referencia >= 0),
  updated_at              timestamptz not null default now()
);

-- Semilla única por defecto de Web Bonding, C.A.
insert into web_bonding.configuracion_fiscal (
  razon_social, rif, domicilio_fiscal, municipio_tributario, tipo_contribuyente,
  alicuota_iva_general, alicuota_municipal, porcentaje_reserva_islr
)
select
  'WEB BONDING, C.A.',
  'J-50804362-6',
  'Carrera 15, entre Calles 27 y 28, Edif. Torre Centro, Piso 1, Oficina 1-A, Sector Centro, Barquisimeto, Estado Lara.',
  'Municipio Iribarren (Portal SEMAT)',
  'ORDINARIO',
  16.00,
  1.50,
  15.00
where not exists (select 1 from web_bonding.configuracion_fiscal);

-- ── 2. Clientes y Proveedores (Terceros Fiscales) ───────────────────────────────────────────────────────────

create table if not exists web_bonding.terceros_fiscales (
  id                         uuid primary key default gen_random_uuid(),
  rif                        varchar(20)  not null unique,
  nombre_razon_social        varchar(200) not null check (length(btrim(nombre_razon_social)) between 2 and 200),
  tipo_tercero               varchar(20)  not null default 'ambos' check (tipo_tercero in ('cliente', 'proveedor', 'ambos')),
  direccion_fiscal           text,
  telefono                   varchar(30),
  correo                     varchar(160),
  es_contribuyente_especial  boolean      not null default false,
  porcentaje_retencion_iva   numeric(5,2) not null default 0.00 check (porcentaje_retencion_iva in (0.00, 75.00, 100.00)),
  porcentaje_retencion_islr  numeric(5,2) not null default 0.00 check (porcentaje_retencion_islr >= 0 and porcentaje_retencion_islr <= 34),
  created_at                 timestamptz  not null default now(),
  updated_at                 timestamptz  not null default now()
);
create index if not exists terceros_fiscales_nombre_idx on web_bonding.terceros_fiscales (nombre_razon_social);

-- ── 3. Libro de Ventas (Documentos Emitidos) ────────────────────────────────────────────────────────────────

create table if not exists web_bonding.libro_ventas (
  id                          uuid primary key default gen_random_uuid(),
  fecha_emision               date         not null,
  periodo_fiscal              varchar(7)   not null check (periodo_fiscal ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  tercero_id                  uuid         references web_bonding.terceros_fiscales (id) on delete restrict,
  tipo_documento              varchar(20)  not null check (tipo_documento in ('factura', 'nota_debito', 'nota_credito')),
  numero_documento            varchar(20)  not null check (length(btrim(numero_documento)) between 1 and 20),
  numero_control              varchar(25)  not null check (length(btrim(numero_control)) between 1 and 25),
  documento_afectado          varchar(20),
  estado                      varchar(15)  not null default 'activa' check (estado in ('activa', 'anulada')),
  descripcion                 text,
  tasa_bcv                    numeric(14,4) check (tasa_bcv is null or tasa_bcv >= 0),
  monto_usd                   numeric(14,2) check (monto_usd is null or monto_usd >= 0),
  total_ventas_con_iva        numeric(14,2) not null default 0.00 check (total_ventas_con_iva >= 0),
  ventas_exentas              numeric(14,2) not null default 0.00 check (ventas_exentas >= 0),
  base_imponible              numeric(14,2) not null default 0.00 check (base_imponible >= 0),
  porcentaje_iva              numeric(5,2)  not null default 16.00 check (porcentaje_iva >= 0 and porcentaje_iva <= 30),
  monto_iva                   numeric(14,2) not null default 0.00 check (monto_iva >= 0),
  iva_retenido                numeric(14,2) not null default 0.00 check (iva_retenido >= 0),
  numero_comprobante_retencion varchar(30),
  fecha_comprobante_retencion date,
  islr_retenido               numeric(14,2) not null default 0.00 check (islr_retenido >= 0),
  numero_comprobante_islr     varchar(30),
  created_at                  timestamptz  not null default now(),
  updated_at                  timestamptz  not null default now()
);
create index if not exists libro_ventas_periodo_idx on web_bonding.libro_ventas (periodo_fiscal, fecha_emision, numero_documento);

-- ── 4. Libro de Compras (Facturas de Gastos / Proveedores) ──────────────────────────────────────────────────

create table if not exists web_bonding.libro_compras (
  id                               uuid primary key default gen_random_uuid(),
  fecha_emision                    date         not null,
  periodo_fiscal                   varchar(7)   not null check (periodo_fiscal ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  tercero_id                       uuid         references web_bonding.terceros_fiscales (id) on delete restrict,
  tipo_documento                   varchar(20)  not null check (tipo_documento in ('factura', 'nota_debito', 'nota_credito')),
  numero_documento                 varchar(25)  not null check (length(btrim(numero_documento)) between 1 and 25),
  numero_control                   varchar(25)  not null check (length(btrim(numero_control)) between 1 and 25),
  documento_afectado               varchar(25),
  concepto_gasto                   varchar(150),
  categoria_gasto                  varchar(60),
  deducible_islr                   boolean      not null default true,
  tasa_bcv                         numeric(14,4) check (tasa_bcv is null or tasa_bcv >= 0),
  monto_usd                        numeric(14,2) check (monto_usd is null or monto_usd >= 0),
  total_compras_con_iva            numeric(14,2) not null default 0.00 check (total_compras_con_iva >= 0),
  compras_exentas                  numeric(14,2) not null default 0.00 check (compras_exentas >= 0),
  base_imponible                   numeric(14,2) not null default 0.00 check (base_imponible >= 0),
  porcentaje_iva                   numeric(5,2)  not null default 16.00 check (porcentaje_iva >= 0 and porcentaje_iva <= 30),
  monto_iva_credito                numeric(14,2) not null default 0.00 check (monto_iva_credito >= 0),
  igtf_pagado                      numeric(14,2) not null default 0.00 check (igtf_pagado >= 0),
  porcentaje_islr_retenido         numeric(5,2)  not null default 0.00 check (porcentaje_islr_retenido >= 0 and porcentaje_islr_retenido <= 34),
  islr_retenido_tercero            numeric(14,2) not null default 0.00 check (islr_retenido_tercero >= 0),
  numero_comprobante_islr_emitido  varchar(30),
  islr_enterado                    boolean      not null default false,
  created_at                       timestamptz  not null default now(),
  updated_at                       timestamptz  not null default now()
);
create index if not exists libro_compras_periodo_idx on web_bonding.libro_compras (periodo_fiscal, fecha_emision, numero_documento);

-- ── 5. Cierres y Declaraciones Mensuales (IVA SENIAT + Alcaldía Iribarren SEMAT) ────────────────────────────

create table if not exists web_bonding.declaraciones_mensuales (
  id                              uuid primary key default gen_random_uuid(),
  periodo_fiscal                  varchar(7)   not null unique check (periodo_fiscal ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  debitos_fiscales_iva            numeric(14,2) not null default 0.00,
  creditos_fiscales_iva           numeric(14,2) not null default 0.00,
  excedente_credito_anterior      numeric(14,2) not null default 0.00 check (excedente_credito_anterior >= 0),
  retenciones_iva_periodo         numeric(14,2) not null default 0.00,
  retenciones_iva_anteriores      numeric(14,2) not null default 0.00 check (retenciones_iva_anteriores >= 0),
  iva_a_pagar                     numeric(14,2) not null default 0.00,
  excedente_credito_siguiente     numeric(14,2) not null default 0.00,
  excedente_retenciones_siguiente numeric(14,2) not null default 0.00,
  ingresos_brutos_mes             numeric(14,2) not null default 0.00,
  impuesto_municipal_estimado     numeric(14,2) not null default 0.00,
  estado_declaracion_seniat       varchar(20)  not null default 'pendiente' check (estado_declaracion_seniat in ('pendiente', 'declarada', 'pagada')),
  numero_planilla_seniat          varchar(30),
  fecha_pago                      date,
  estado_declaracion_municipal    varchar(20)  not null default 'pendiente' check (estado_declaracion_municipal in ('pendiente', 'declarada', 'pagada')),
  numero_planilla_municipal       varchar(30),
  fecha_pago_municipal            date,
  notas                           text,
  updated_at                      timestamptz  not null default now()
);

-- RLS y privilegios mínimos
alter table web_bonding.configuracion_fiscal    enable row level security;
alter table web_bonding.terceros_fiscales       enable row level security;
alter table web_bonding.libro_ventas            enable row level security;
alter table web_bonding.libro_compras           enable row level security;
alter table web_bonding.declaraciones_mensuales enable row level security;

revoke all on
  web_bonding.configuracion_fiscal,
  web_bonding.terceros_fiscales,
  web_bonding.libro_ventas,
  web_bonding.libro_compras,
  web_bonding.declaraciones_mensuales
from public, anon, authenticated;

grant all on
  web_bonding.configuracion_fiscal,
  web_bonding.terceros_fiscales,
  web_bonding.libro_ventas,
  web_bonding.libro_compras,
  web_bonding.declaraciones_mensuales
to service_role;

-- ── Helpers internos de autorización y cálculo ──────────────────────────────────────────────────────────────

create or replace function web_bonding.fiscal_periodo_anterior(p_periodo text)
returns text
language sql
immutable
as $$
  select to_char((to_date(p_periodo || '-01', 'YYYY-MM-DD') - interval '1 month')::date, 'YYYY-MM');
$$;

create or replace function web_bonding.fiscal_normalizar_rif(p_rif text)
returns text
language plpgsql
immutable
as $$
declare
  v text := upper(regexp_replace(btrim(coalesce(p_rif, '')), '\s+', '', 'g'));
begin
  -- Si viene como J508043626 o J-508043626 lo normaliza a J-50804362-6 o mantiene guiones válidos
  if v ~ '^[JVGECP][0-9]{9}$' then
    return substr(v, 1, 1) || '-' || substr(v, 2, 8) || '-' || substr(v, 10, 1);
  elsif v ~ '^[JVGECP]-[0-9]{9}$' then
    return substr(v, 1, 1) || '-' || substr(v, 3, 8) || '-' || substr(v, 11, 1);
  end if;
  return v;
end $$;

-- ── 6. RPC Principal: Panel Fiscal del período + proyección anual ISLR + saldo libre real ───────────────────

create or replace function public.fiscal_resumen_periodo(p_periodo text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_per          text := coalesce(nullif(btrim(p_periodo), ''), to_char(now() at time zone 'America/Caracas', 'YYYY-MM'));
  v_anio         text := left(v_per, 4);
  v_per_ant      text;
  v_cfg          web_bonding.configuracion_fiscal%rowtype;
  v_decl         web_bonding.declaraciones_mensuales%rowtype;
  v_decl_ant     web_bonding.declaraciones_mensuales%rowtype;
  v_tiene_decl   boolean := false;

  -- Mes actual (IVA + Municipal + Caja)
  v_debitos      numeric(14,2) := 0;
  v_ret_iva_mes  numeric(14,2) := 0;
  v_ret_islr_mes numeric(14,2) := 0;
  v_ing_brutos   numeric(14,2) := 0;
  v_v_exentas    numeric(14,2) := 0;
  v_v_base       numeric(14,2) := 0;
  v_v_total_iva  numeric(14,2) := 0;
  v_caja_entr    numeric(14,2) := 0;

  v_creditos     numeric(14,2) := 0;
  v_g_deduc_mes  numeric(14,2) := 0;
  v_c_exentas    numeric(14,2) := 0;
  v_c_base       numeric(14,2) := 0;
  v_c_total_iva  numeric(14,2) := 0;
  v_igtf_mes     numeric(14,2) := 0;
  v_islr_terc    numeric(14,2) := 0;
  v_islr_terc_p  numeric(14,2) := 0;
  v_caja_sal     numeric(14,2) := 0;

  v_exc_cred_ant numeric(14,2) := 0;
  v_ret_iva_ant  numeric(14,2) := 0;
  v_cuota_trib   numeric(14,2) := 0;
  v_exc_cred_sig numeric(14,2) := 0;
  v_iva_pagar    numeric(14,2) := 0;
  v_exc_ret_sig  numeric(14,2) := 0;
  v_muni_est     numeric(14,2) := 0;
  v_prov_islr_m  numeric(14,2) := 0;
  v_caja_libre   numeric(14,2) := 0;

  -- Año fiscal (ISLR Definitiva)
  v_ing_anio     numeric(14,2) := 0;
  v_g_ded_anio   numeric(14,2) := 0;
  v_igtf_anio    numeric(14,2) := 0;
  v_ret_islr_an  numeric(14,2) := 0;
  v_enriq_neto   numeric(14,2) := 0;
  v_islr_bruto   numeric(14,2) := 0;
  v_islr_neto    numeric(14,2) := 0;
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_per !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Período fiscal inválido. Usa formato YYYY-MM.' using errcode = '22023';
  end if;

  v_per_ant := web_bonding.fiscal_periodo_anterior(v_per);

  select * into v_cfg from web_bonding.configuracion_fiscal limit 1;
  select * into v_decl from web_bonding.declaraciones_mensuales where periodo_fiscal = v_per;
  v_tiene_decl := found;
  select * into v_decl_ant from web_bonding.declaraciones_mensuales where periodo_fiscal = v_per_ant;

  -- Excedentes heredados (si el período actual ya tiene cierre/ajuste guardado se usa ese; si no, hereda del mes anterior)
  v_exc_cred_ant := case when v_tiene_decl then coalesce(v_decl.excedente_credito_anterior, 0)
                         else coalesce(v_decl_ant.excedente_credito_siguiente, 0) end;
  v_ret_iva_ant  := case when v_tiene_decl then coalesce(v_decl.retenciones_iva_anteriores, 0)
                         else coalesce(v_decl_ant.excedente_retenciones_siguiente, 0) end;

  -- Totales de Ventas del mes (nota_credito resta, anulada = 0)
  select
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.monto_iva else v.monto_iva end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.iva_retenido else v.iva_retenido end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.islr_retenido else v.islr_retenido end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -(v.base_imponible + v.ventas_exentas) else (v.base_imponible + v.ventas_exentas) end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.ventas_exentas else v.ventas_exentas end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.base_imponible else v.base_imponible end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.total_ventas_con_iva else v.total_ventas_con_iva end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -(v.total_ventas_con_iva - v.iva_retenido - v.islr_retenido) else (v.total_ventas_con_iva - v.iva_retenido - v.islr_retenido) end), 0)
    into v_debitos, v_ret_iva_mes, v_ret_islr_mes, v_ing_brutos, v_v_exentas, v_v_base, v_v_total_iva, v_caja_entr
    from web_bonding.libro_ventas v
   where v.periodo_fiscal = v_per;

  -- Totales de Compras del mes (IGTF es gasto contable, NO crédito fiscal de IVA ni deducible ISLR Art. 18 Ley IGTF)
  select
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.monto_iva_credito else c.monto_iva_credito end), 0),
    coalesce(sum(case when not c.deducible_islr then 0 when c.tipo_documento = 'nota_credito' then -(c.base_imponible + c.compras_exentas) else (c.base_imponible + c.compras_exentas) end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.compras_exentas else c.compras_exentas end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.base_imponible else c.base_imponible end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.total_compras_con_iva else c.total_compras_con_iva end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.igtf_pagado else c.igtf_pagado end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.islr_retenido_tercero else c.islr_retenido_tercero end), 0),
    coalesce(sum(case when c.islr_enterado then 0 when c.tipo_documento = 'nota_credito' then -c.islr_retenido_tercero else c.islr_retenido_tercero end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -(c.total_compras_con_iva + c.igtf_pagado - c.islr_retenido_tercero) else (c.total_compras_con_iva + c.igtf_pagado - c.islr_retenido_tercero) end), 0)
    into v_creditos, v_g_deduc_mes, v_c_exentas, v_c_base, v_c_total_iva, v_igtf_mes, v_islr_terc, v_islr_terc_p, v_caja_sal
    from web_bonding.libro_compras c
   where c.periodo_fiscal = v_per;

  -- Cálculo Forma 30 IVA (SENIAT)
  v_cuota_trib   := greatest(0::numeric, v_debitos - (v_creditos + v_exc_cred_ant));
  v_exc_cred_sig := greatest(0::numeric, (v_creditos + v_exc_cred_ant) - v_debitos);
  v_iva_pagar    := greatest(0::numeric, v_cuota_trib - (v_ret_iva_mes + v_ret_iva_ant));
  v_exc_ret_sig  := greatest(0::numeric, (v_ret_iva_mes + v_ret_iva_ant) - v_cuota_trib);

  -- Impuesto Municipal (Alcaldía Iribarren - SEMAT: sobre ingresos brutos sin IVA)
  v_muni_est := round(greatest(0::numeric, v_ing_brutos) * (coalesce(v_cfg.alicuota_municipal, 1.50) / 100.0), 2);

  -- Provisión mensual sugerida de ISLR y Saldo Libre Real en Caja del mes
  v_prov_islr_m := greatest(0::numeric,
    round(greatest(0::numeric, v_ing_brutos - v_g_deduc_mes) * (coalesce(v_cfg.porcentaje_reserva_islr, 15.00) / 100.0), 2) - greatest(0::numeric, v_ret_islr_mes)
  );
  v_caja_libre := round(v_caja_entr - v_caja_sal - v_iva_pagar - v_muni_est - greatest(0::numeric, v_islr_terc) - v_prov_islr_m, 2);

  -- Acumulado Anual ISLR (01 ene - 31 dic del año del período seleccionado)
  select
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -(v.base_imponible + v.ventas_exentas) else (v.base_imponible + v.ventas_exentas) end), 0),
    coalesce(sum(case when v.estado = 'anulada' then 0 when v.tipo_documento = 'nota_credito' then -v.islr_retenido else v.islr_retenido end), 0)
    into v_ing_anio, v_ret_islr_an
    from web_bonding.libro_ventas v
   where left(v.periodo_fiscal, 4) = v_anio;

  select
    coalesce(sum(case when not c.deducible_islr then 0 when c.tipo_documento = 'nota_credito' then -(c.base_imponible + c.compras_exentas) else (c.base_imponible + c.compras_exentas) end), 0),
    coalesce(sum(case when c.tipo_documento = 'nota_credito' then -c.igtf_pagado else c.igtf_pagado end), 0)
    into v_g_ded_anio, v_igtf_anio
    from web_bonding.libro_compras c
   where left(c.periodo_fiscal, 4) = v_anio;

  v_enriq_neto := greatest(0::numeric, v_ing_anio - v_g_ded_anio);
  v_islr_bruto := round(v_enriq_neto * (coalesce(v_cfg.porcentaje_reserva_islr, 15.00) / 100.0), 2);
  v_islr_neto  := greatest(0::numeric, v_islr_bruto - greatest(0::numeric, v_ret_islr_an));

  return jsonb_build_object(
    'periodo', v_per,
    'anio', v_anio,
    'config', to_jsonb(v_cfg),
    'resumen_mes', jsonb_build_object(
      'ventas_total_con_iva', v_v_total_iva,
      'ventas_exentas', v_v_exentas,
      'ventas_base_imponible', v_v_base,
      'ingresos_brutos_mes', v_ing_brutos,
      'debitos_fiscales_iva', v_debitos,
      'retenciones_iva_periodo', v_ret_iva_mes,
      'retenciones_islr_recibidas', v_ret_islr_mes,
      'compras_total_con_iva', v_c_total_iva,
      'compras_exentas', v_c_exentas,
      'compras_base_imponible', v_c_base,
      'creditos_fiscales_iva', v_creditos,
      'gastos_deducibles_mes', v_g_deduc_mes,
      'igtf_pagado_mes', v_igtf_mes,
      'islr_retenido_terceros_mes', v_islr_terc,
      'islr_retenido_terceros_pendiente', v_islr_terc_p,
      'excedente_credito_anterior', v_exc_cred_ant,
      'retenciones_iva_anteriores', v_ret_iva_ant,
      'cuota_tributaria_iva', v_cuota_trib,
      'iva_a_pagar', v_iva_pagar,
      'excedente_credito_siguiente', v_exc_cred_sig,
      'excedente_retenciones_siguiente', v_exc_ret_sig,
      'impuesto_municipal_estimado', v_muni_est,
      'provision_islr_mes', v_prov_islr_m,
      'caja_entradas_reales', v_caja_entr,
      'caja_salidas_reales', v_caja_sal,
      'saldo_libre_caja_mes', v_caja_libre
    ),
    'proyeccion_islr', jsonb_build_object(
      'anio', v_anio,
      'ingresos_brutos_anuales', v_ing_anio,
      'gastos_deducibles_anuales', v_g_ded_anio,
      'igtf_no_deducible_anual', v_igtf_anio,
      'enriquecimiento_neto', v_enriq_neto,
      'porcentaje_reserva', coalesce(v_cfg.porcentaje_reserva_islr, 15.00),
      'reserva_islr_bruta', v_islr_bruto,
      'retenciones_islr_recibidas_anual', v_ret_islr_an,
      'islr_neto_proyectado', v_islr_neto
    ),
    'declaracion', case when v_tiene_decl then to_jsonb(v_decl) else null end,
    'ventas', coalesce((
      select jsonb_agg(
        to_jsonb(v) || jsonb_build_object(
          'tercero_rif', t.rif,
          'tercero_nombre', t.nombre_razon_social,
          'tercero_especial', coalesce(t.es_contribuyente_especial, false),
          'tercero_pct_ret_iva', coalesce(t.porcentaje_retencion_iva, 0)
        )
        order by v.fecha_emision asc, v.numero_documento asc, v.created_at asc
      )
      from web_bonding.libro_ventas v
      left join web_bonding.terceros_fiscales t on t.id = v.tercero_id
      where v.periodo_fiscal = v_per
    ), '[]'::jsonb),
    'compras', coalesce((
      select jsonb_agg(
        to_jsonb(c) || jsonb_build_object(
          'tercero_rif', t.rif,
          'tercero_nombre', t.nombre_razon_social,
          'tercero_especial', coalesce(t.es_contribuyente_especial, false)
        )
        order by c.fecha_emision asc, c.numero_documento asc, c.created_at asc
      )
      from web_bonding.libro_compras c
      left join web_bonding.terceros_fiscales t on t.id = c.tercero_id
      where c.periodo_fiscal = v_per
    ), '[]'::jsonb),
    'terceros', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.nombre_razon_social asc)
      from web_bonding.terceros_fiscales t
    ), '[]'::jsonb),
    'declaraciones_historial', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.periodo_fiscal desc)
      from (select * from web_bonding.declaraciones_mensuales order by periodo_fiscal desc limit 24) d
    ), '[]'::jsonb)
  );
end $$;

-- ── 7. RPC Configuración Fiscal ─────────────────────────────────────────────────────────────────────────────

create or replace function public.fiscal_guardar_config(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id  uuid;
  v_row web_bonding.configuracion_fiscal%rowtype;
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select id into v_id from web_bonding.configuracion_fiscal limit 1;
  if v_id is null then
    insert into web_bonding.configuracion_fiscal default values returning id into v_id;
  end if;

  update web_bonding.configuracion_fiscal
     set razon_social            = coalesce(nullif(btrim(p_datos->>'razon_social'), ''), razon_social),
         rif                     = coalesce(nullif(web_bonding.fiscal_normalizar_rif(p_datos->>'rif'), ''), rif),
         domicilio_fiscal        = coalesce(nullif(btrim(p_datos->>'domicilio_fiscal'), ''), domicilio_fiscal),
         municipio_tributario    = coalesce(nullif(btrim(p_datos->>'municipio_tributario'), ''), municipio_tributario),
         tipo_contribuyente      = coalesce(nullif(upper(btrim(p_datos->>'tipo_contribuyente')), ''), tipo_contribuyente),
         alicuota_iva_general    = coalesce((p_datos->>'alicuota_iva_general')::numeric(5,2), alicuota_iva_general),
         alicuota_municipal      = coalesce((p_datos->>'alicuota_municipal')::numeric(5,2), alicuota_municipal),
         porcentaje_reserva_islr = coalesce((p_datos->>'porcentaje_reserva_islr')::numeric(5,2), porcentaje_reserva_islr),
         tasa_bcv_referencia     = coalesce((p_datos->>'tasa_bcv_referencia')::numeric(14,4), tasa_bcv_referencia),
         updated_at              = now()
   where id = v_id
   returning * into v_row;

  return to_jsonb(v_row);
end $$;

-- ── 8. RPCs Terceros Fiscales (Clientes y Proveedores) ──────────────────────────────────────────────────────

create or replace function public.fiscal_guardar_tercero(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid;
  v_rif  text := web_bonding.fiscal_normalizar_rif(p_datos->>'rif');
  v_nom  text := btrim(coalesce(p_datos->>'nombre_razon_social', ''));
  v_esp  boolean := coalesce((p_datos->>'es_contribuyente_especial')::boolean, false);
  v_pct  numeric(5,2) := case when v_esp then coalesce((p_datos->>'porcentaje_retencion_iva')::numeric(5,2), 75.00) else 0.00 end;
  v_islr numeric(5,2) := coalesce((p_datos->>'porcentaje_retencion_islr')::numeric(5,2), 0.00);
  v_tipo text := coalesce(nullif(btrim(p_datos->>'tipo_tercero'), ''), 'ambos');
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_rif !~ '^[JVGECP]-[0-9]{7,9}(-[0-9])?$' then
    raise exception 'RIF inválido. Ejemplo válido: J-50804362-6 o V-31491968-4.' using errcode = '22023';
  end if;
  if length(v_nom) < 2 then
    raise exception 'Indica el nombre o razón social del cliente/proveedor.' using errcode = '22023';
  end if;
  if v_pct not in (0.00, 75.00, 100.00) then
    raise exception 'La retención de IVA de un Contribuyente Especial debe ser 75%% o 100%%.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.terceros_fiscales (
      rif, nombre_razon_social, tipo_tercero, direccion_fiscal, telefono, correo,
      es_contribuyente_especial, porcentaje_retencion_iva, porcentaje_retencion_islr
    ) values (
      v_rif, v_nom, v_tipo, nullif(btrim(p_datos->>'direccion_fiscal'), ''),
      nullif(btrim(p_datos->>'telefono'), ''), nullif(btrim(p_datos->>'correo'), ''),
      v_esp, v_pct, v_islr
    ) returning id into v_id;
    return v_id;
  end if;

  update web_bonding.terceros_fiscales
     set rif                       = v_rif,
         nombre_razon_social       = v_nom,
         tipo_tercero              = v_tipo,
         direccion_fiscal          = nullif(btrim(p_datos->>'direccion_fiscal'), ''),
         telefono                  = nullif(btrim(p_datos->>'telefono'), ''),
         correo                    = nullif(btrim(p_datos->>'correo'), ''),
         es_contribuyente_especial = v_esp,
         porcentaje_retencion_iva  = v_pct,
         porcentaje_retencion_islr = v_islr,
         updated_at                = now()
   where id = p_id
   returning id into v_id;

  if v_id is null then
    raise exception 'Ese cliente/proveedor ya no existe.' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create or replace function public.fiscal_borrar_tercero(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if exists (select 1 from web_bonding.libro_ventas where tercero_id = p_id)
     or exists (select 1 from web_bonding.libro_compras where tercero_id = p_id) then
    raise exception 'No se puede borrar: este RIF ya tiene documentos registrados en los Libros.' using errcode = '23503';
  end if;
  delete from web_bonding.terceros_fiscales where id = p_id;
end $$;

-- ── 9. RPCs Libro de Ventas (con validación estricta IVA = round(base * alícuota, 2)) ───────────────────────

create or replace function public.fiscal_guardar_venta(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id          uuid;
  v_fecha       date := (p_datos->>'fecha_emision')::date;
  v_per         text := coalesce(nullif(btrim(p_datos->>'periodo_fiscal'), ''), to_char(v_fecha, 'YYYY-MM'));
  v_terc        uuid := nullif(btrim(coalesce(p_datos->>'tercero_id', '')), '')::uuid;
  v_tipo        text := coalesce(nullif(btrim(p_datos->>'tipo_documento'), ''), 'factura');
  v_num         text := btrim(coalesce(p_datos->>'numero_documento', ''));
  v_ctrl        text := btrim(coalesce(p_datos->>'numero_control', ''));
  v_afec        text := nullif(btrim(coalesce(p_datos->>'documento_afectado', '')), '');
  v_estado      text := coalesce(nullif(btrim(p_datos->>'estado'), ''), 'activa');
  v_pct         numeric(5,2)  := coalesce((p_datos->>'porcentaje_iva')::numeric(5,2), 16.00);
  v_exenta      numeric(14,2) := coalesce((p_datos->>'ventas_exentas')::numeric(14,2), 0.00);
  v_base        numeric(14,2) := coalesce((p_datos->>'base_imponible')::numeric(14,2), 0.00);
  v_iva         numeric(14,2) := coalesce((p_datos->>'monto_iva')::numeric(14,2), round(v_base * (v_pct / 100.0), 2));
  v_total       numeric(14,2) := coalesce((p_datos->>'total_ventas_con_iva')::numeric(14,2), round(v_base + v_exenta + v_iva, 2));
  v_iva_ret     numeric(14,2) := coalesce((p_datos->>'iva_retenido')::numeric(14,2), 0.00);
  v_comp_ret    text := nullif(btrim(coalesce(p_datos->>'numero_comprobante_retencion', '')), '');
  v_fec_ret     date := nullif(btrim(coalesce(p_datos->>'fecha_comprobante_retencion', '')), '')::date;
  v_islr_ret    numeric(14,2) := coalesce((p_datos->>'islr_retenido')::numeric(14,2), 0.00);
  v_comp_islr   text := nullif(btrim(coalesce(p_datos->>'numero_comprobante_islr', '')), '');
  v_tasa        numeric(14,4) := nullif(btrim(coalesce(p_datos->>'tasa_bcv', '')), '')::numeric(14,4);
  v_usd         numeric(14,2) := nullif(btrim(coalesce(p_datos->>'monto_usd', '')), '')::numeric(14,2);
  v_iva_esp     numeric(14,2);
  v_tot_esp     numeric(14,2);
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_fecha is null then
    raise exception 'Indica la fecha de emisión del documento.' using errcode = '22023';
  end if;
  if length(v_num) = 0 or length(v_ctrl) = 0 then
    raise exception 'Indica el N° de Documento y el N° de Control.' using errcode = '22023';
  end if;
  if v_tipo in ('nota_debito', 'nota_credito') and v_afec is null then
    raise exception 'Las Notas de Débito y Crédito deben indicar la factura afectada.' using errcode = '22023';
  end if;

  if v_estado = 'anulada' then
    -- Factura anulada: permanece en orden cronológico con montos en 0.00 y etiqueta ANULADA
    v_exenta := 0.00; v_base := 0.00; v_iva := 0.00; v_total := 0.00;
    v_iva_ret := 0.00; v_comp_ret := null; v_fec_ret := null;
    v_islr_ret := 0.00; v_comp_islr := null; v_usd := 0.00;
  else
    if v_terc is null then
      raise exception 'Selecciona el cliente (RIF) para el documento activo.' using errcode = '22023';
    end if;
    v_iva_esp := round(v_base * (v_pct / 100.0), 2);
    if abs(v_iva - v_iva_esp) > 0.00 then
      raise exception 'Cálculo de IVA inválido: para base Bs. % al %%% el IVA exacto es Bs. % (no Bs. %). Recuerda multiplicar Base × 0.16, nunca dividir entre 0.84.',
        v_base, v_pct, v_iva_esp, v_iva using errcode = '22023';
    end if;
    v_tot_esp := round(v_base + v_exenta + v_iva, 2);
    if abs(v_total - v_tot_esp) > 0.00 then
      raise exception 'El Total con IVA (Bs. %) debe ser igual a Base + Exento + IVA (Bs. %).',
        v_total, v_tot_esp using errcode = '22023';
    end if;
    if v_iva_ret > v_iva then
      raise exception 'El IVA retenido (Bs. %) no puede superar el IVA facturado (Bs. %).', v_iva_ret, v_iva using errcode = '22023';
    end if;
  end if;

  if p_id is null then
    insert into web_bonding.libro_ventas (
      fecha_emision, periodo_fiscal, tercero_id, tipo_documento, numero_documento, numero_control,
      documento_afectado, estado, descripcion, tasa_bcv, monto_usd,
      total_ventas_con_iva, ventas_exentas, base_imponible, porcentaje_iva, monto_iva,
      iva_retenido, numero_comprobante_retencion, fecha_comprobante_retencion,
      islr_retenido, numero_comprobante_islr
    ) values (
      v_fecha, v_per, v_terc, v_tipo, v_num, v_ctrl,
      v_afec, v_estado, nullif(btrim(p_datos->>'descripcion'), ''), v_tasa, v_usd,
      v_total, v_exenta, v_base, v_pct, v_iva,
      v_iva_ret, v_comp_ret, v_fec_ret,
      v_islr_ret, v_comp_islr
    ) returning id into v_id;
    return v_id;
  end if;

  update web_bonding.libro_ventas
     set fecha_emision                = v_fecha,
         periodo_fiscal               = v_per,
         tercero_id                   = v_terc,
         tipo_documento               = v_tipo,
         numero_documento             = v_num,
         numero_control               = v_ctrl,
         documento_afectado           = v_afec,
         estado                       = v_estado,
         descripcion                  = nullif(btrim(p_datos->>'descripcion'), ''),
         tasa_bcv                     = v_tasa,
         monto_usd                    = v_usd,
         total_ventas_con_iva         = v_total,
         ventas_exentas               = v_exenta,
         base_imponible               = v_base,
         porcentaje_iva               = v_pct,
         monto_iva                    = v_iva,
         iva_retenido                 = v_iva_ret,
         numero_comprobante_retencion = v_comp_ret,
         fecha_comprobante_retencion  = v_fec_ret,
         islr_retenido                = v_islr_ret,
         numero_comprobante_islr      = v_comp_islr,
         updated_at                   = now()
   where id = p_id
   returning id into v_id;

  if v_id is null then
    raise exception 'Ese documento de venta ya no existe.' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create or replace function public.fiscal_borrar_venta(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.libro_ventas where id = p_id;
end $$;

-- ── 10. RPCs Libro de Compras (con validación estricta IVA + IGTF 3% + Retención ISLR a terceros) ───────────

create or replace function public.fiscal_guardar_compra(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id         uuid;
  v_fecha      date := (p_datos->>'fecha_emision')::date;
  v_per        text := coalesce(nullif(btrim(p_datos->>'periodo_fiscal'), ''), to_char(v_fecha, 'YYYY-MM'));
  v_terc       uuid := nullif(btrim(coalesce(p_datos->>'tercero_id', '')), '')::uuid;
  v_tipo       text := coalesce(nullif(btrim(p_datos->>'tipo_documento'), ''), 'factura');
  v_num        text := btrim(coalesce(p_datos->>'numero_documento', ''));
  v_ctrl       text := btrim(coalesce(p_datos->>'numero_control', ''));
  v_afec       text := nullif(btrim(coalesce(p_datos->>'documento_afectado', '')), '');
  v_deduc      boolean := coalesce((p_datos->>'deducible_islr')::boolean, true);
  v_pct        numeric(5,2)  := coalesce((p_datos->>'porcentaje_iva')::numeric(5,2), 16.00);
  v_exenta     numeric(14,2) := coalesce((p_datos->>'compras_exentas')::numeric(14,2), 0.00);
  v_base       numeric(14,2) := coalesce((p_datos->>'base_imponible')::numeric(14,2), 0.00);
  v_iva        numeric(14,2) := coalesce((p_datos->>'monto_iva_credito')::numeric(14,2), round(v_base * (v_pct / 100.0), 2));
  v_total      numeric(14,2) := coalesce((p_datos->>'total_compras_con_iva')::numeric(14,2), round(v_base + v_exenta + v_iva, 2));
  v_igtf       numeric(14,2) := coalesce((p_datos->>'igtf_pagado')::numeric(14,2), 0.00);
  v_pct_islr   numeric(5,2)  := coalesce((p_datos->>'porcentaje_islr_retenido')::numeric(5,2), 0.00);
  v_islr_ret   numeric(14,2) := coalesce((p_datos->>'islr_retenido_tercero')::numeric(14,2), 0.00);
  v_comp_islr  text := nullif(btrim(coalesce(p_datos->>'numero_comprobante_islr_emitido', '')), '');
  v_enterado   boolean := coalesce((p_datos->>'islr_enterado')::boolean, false);
  v_tasa       numeric(14,4) := nullif(btrim(coalesce(p_datos->>'tasa_bcv', '')), '')::numeric(14,4);
  v_usd        numeric(14,2) := nullif(btrim(coalesce(p_datos->>'monto_usd', '')), '')::numeric(14,2);
  v_iva_esp    numeric(14,2);
  v_tot_esp    numeric(14,2);
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_fecha is null then
    raise exception 'Indica la fecha de emisión del documento de compra.' using errcode = '22023';
  end if;
  if v_terc is null then
    raise exception 'Selecciona el proveedor (RIF).' using errcode = '22023';
  end if;
  if length(v_num) = 0 or length(v_ctrl) = 0 then
    raise exception 'Indica el N° de Documento y el N° de Control del proveedor.' using errcode = '22023';
  end if;
  if v_tipo in ('nota_debito', 'nota_credito') and v_afec is null then
    raise exception 'Las Notas de Débito y Crédito deben indicar la factura afectada.' using errcode = '22023';
  end if;

  v_iva_esp := round(v_base * (v_pct / 100.0), 2);
  if abs(v_iva - v_iva_esp) > 0.00 then
    raise exception 'Cálculo de IVA inválido en compra: para base Bs. % al %%% el IVA exacto es Bs. % (no Bs. %).',
      v_base, v_pct, v_iva_esp, v_iva using errcode = '22023';
  end if;
  v_tot_esp := round(v_base + v_exenta + v_iva, 2);
  if abs(v_total - v_tot_esp) > 0.00 then
    raise exception 'El Total con IVA (Bs. %) debe ser igual a Base + Exento + IVA (Bs. %).',
      v_total, v_tot_esp using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.libro_compras (
      fecha_emision, periodo_fiscal, tercero_id, tipo_documento, numero_documento, numero_control,
      documento_afectado, concepto_gasto, categoria_gasto, deducible_islr, tasa_bcv, monto_usd,
      total_compras_con_iva, compras_exentas, base_imponible, porcentaje_iva, monto_iva_credito,
      igtf_pagado, porcentaje_islr_retenido, islr_retenido_tercero, numero_comprobante_islr_emitido, islr_enterado
    ) values (
      v_fecha, v_per, v_terc, v_tipo, v_num, v_ctrl,
      v_afec, nullif(btrim(p_datos->>'concepto_gasto'), ''), nullif(btrim(p_datos->>'categoria_gasto'), ''),
      v_deduc, v_tasa, v_usd,
      v_total, v_exenta, v_base, v_pct, v_iva,
      v_igtf, v_pct_islr, v_islr_ret, v_comp_islr, v_enterado
    ) returning id into v_id;
    return v_id;
  end if;

  update web_bonding.libro_compras
     set fecha_emision                   = v_fecha,
         periodo_fiscal                  = v_per,
         tercero_id                      = v_terc,
         tipo_documento                  = v_tipo,
         numero_documento                = v_num,
         numero_control                  = v_ctrl,
         documento_afectado              = v_afec,
         concepto_gasto                  = nullif(btrim(p_datos->>'concepto_gasto'), ''),
         categoria_gasto                 = nullif(btrim(p_datos->>'categoria_gasto'), ''),
         deducible_islr                  = v_deduc,
         tasa_bcv                        = v_tasa,
         monto_usd                       = v_usd,
         total_compras_con_iva           = v_total,
         compras_exentas                 = v_exenta,
         base_imponible                  = v_base,
         porcentaje_iva                  = v_pct,
         monto_iva_credito               = v_iva,
         igtf_pagado                     = v_igtf,
         porcentaje_islr_retenido        = v_pct_islr,
         islr_retenido_tercero           = v_islr_ret,
         numero_comprobante_islr_emitido = v_comp_islr,
         islr_enterado                   = v_enterado,
         updated_at                      = now()
   where id = p_id
   returning id into v_id;

  if v_id is null then
    raise exception 'Ese documento de compra ya no existe.' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create or replace function public.fiscal_borrar_compra(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.libro_compras where id = p_id;
end $$;

-- ── 11. RPC Guardar Cierre y Declaración Mensual (IVA SENIAT + Alcaldía Iribarren SEMAT) ────────────────────

create or replace function public.fiscal_guardar_declaracion(p_periodo text, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_per          text := btrim(coalesce(p_periodo, ''));
  v_cfg          web_bonding.configuracion_fiscal%rowtype;
  v_exc_ant      numeric(14,2) := coalesce((p_datos->>'excedente_credito_anterior')::numeric(14,2), 0.00);
  v_ret_ant      numeric(14,2) := coalesce((p_datos->>'retenciones_iva_anteriores')::numeric(14,2), 0.00);
  v_debitos      numeric(14,2) := 0;
  v_ret_mes      numeric(14,2) := 0;
  v_ing_brutos   numeric(14,2) := 0;
  v_creditos     numeric(14,2) := 0;
  v_cuota        numeric(14,2) := 0;
  v_iva_pagar    numeric(14,2) := 0;
  v_exc_cred_sig numeric(14,2) := 0;
  v_exc_ret_sig  numeric(14,2) := 0;
  v_muni         numeric(14,2) := 0;
  v_row          web_bonding.declaraciones_mensuales%rowtype;
begin
  if not (public.es_admin() or public.puede_seccion('fiscal')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_per !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Período fiscal inválido. Usa formato YYYY-MM.' using errcode = '22023';
  end if;

  select * into v_cfg from web_bonding.configuracion_fiscal limit 1;

  select
    coalesce(sum(case when estado = 'anulada' then 0 when tipo_documento = 'nota_credito' then -monto_iva else monto_iva end), 0),
    coalesce(sum(case when estado = 'anulada' then 0 when tipo_documento = 'nota_credito' then -iva_retenido else iva_retenido end), 0),
    coalesce(sum(case when estado = 'anulada' then 0 when tipo_documento = 'nota_credito' then -(base_imponible + ventas_exentas) else (base_imponible + ventas_exentas) end), 0)
    into v_debitos, v_ret_mes, v_ing_brutos
    from web_bonding.libro_ventas
   where periodo_fiscal = v_per;

  select
    coalesce(sum(case when tipo_documento = 'nota_credito' then -monto_iva_credito else monto_iva_credito end), 0)
    into v_creditos
    from web_bonding.libro_compras
   where periodo_fiscal = v_per;

  v_cuota        := greatest(0::numeric, v_debitos - (v_creditos + v_exc_ant));
  v_exc_cred_sig := greatest(0::numeric, (v_creditos + v_exc_ant) - v_debitos);
  v_iva_pagar    := greatest(0::numeric, v_cuota - (v_ret_mes + v_ret_ant));
  v_exc_ret_sig  := greatest(0::numeric, (v_ret_mes + v_ret_ant) - v_cuota);
  v_muni         := round(greatest(0::numeric, v_ing_brutos) * (coalesce(v_cfg.alicuota_municipal, 1.50) / 100.0), 2);

  insert into web_bonding.declaraciones_mensuales (
    periodo_fiscal, debitos_fiscales_iva, creditos_fiscales_iva, excedente_credito_anterior,
    retenciones_iva_periodo, retenciones_iva_anteriores, iva_a_pagar,
    excedente_credito_siguiente, excedente_retenciones_siguiente,
    ingresos_brutos_mes, impuesto_municipal_estimado,
    estado_declaracion_seniat, numero_planilla_seniat, fecha_pago,
    estado_declaracion_municipal, numero_planilla_municipal, fecha_pago_municipal, notas, updated_at
  ) values (
    v_per, v_debitos, v_creditos, v_exc_ant,
    v_ret_mes, v_ret_ant, v_iva_pagar,
    v_exc_cred_sig, v_exc_ret_sig,
    v_ing_brutos, v_muni,
    coalesce(nullif(btrim(p_datos->>'estado_declaracion_seniat'), ''), 'pendiente'),
    nullif(btrim(p_datos->>'numero_planilla_seniat'), ''),
    nullif(btrim(coalesce(p_datos->>'fecha_pago', '')), '')::date,
    coalesce(nullif(btrim(p_datos->>'estado_declaracion_municipal'), ''), 'pendiente'),
    nullif(btrim(p_datos->>'numero_planilla_municipal'), ''),
    nullif(btrim(coalesce(p_datos->>'fecha_pago_municipal', '')), '')::date,
    nullif(btrim(p_datos->>'notas'), ''),
    now()
  )
  on conflict (periodo_fiscal) do update
     set debitos_fiscales_iva            = excluded.debitos_fiscales_iva,
         creditos_fiscales_iva           = excluded.creditos_fiscales_iva,
         excedente_credito_anterior      = excluded.excedente_credito_anterior,
         retenciones_iva_periodo         = excluded.retenciones_iva_periodo,
         retenciones_iva_anteriores      = excluded.retenciones_iva_anteriores,
         iva_a_pagar                     = excluded.iva_a_pagar,
         excedente_credito_siguiente     = excluded.excedente_credito_siguiente,
         excedente_retenciones_siguiente = excluded.excedente_retenciones_siguiente,
         ingresos_brutos_mes             = excluded.ingresos_brutos_mes,
         impuesto_municipal_estimado     = excluded.impuesto_municipal_estimado,
         estado_declaracion_seniat       = excluded.estado_declaracion_seniat,
         numero_planilla_seniat          = excluded.numero_planilla_seniat,
         fecha_pago                      = excluded.fecha_pago,
         estado_declaracion_municipal    = excluded.estado_declaracion_municipal,
         numero_planilla_municipal       = excluded.numero_planilla_municipal,
         fecha_pago_municipal            = excluded.fecha_pago_municipal,
         notas                           = excluded.notas,
         updated_at                      = now()
  returning * into v_row;

  return to_jsonb(v_row);
end $$;

-- Permisos de ejecución de RPCs
revoke all on function public.fiscal_resumen_periodo(text) from public, anon;
grant execute on function public.fiscal_resumen_periodo(text) to authenticated;
revoke all on function public.fiscal_guardar_config(jsonb) from public, anon;
grant execute on function public.fiscal_guardar_config(jsonb) to authenticated;
revoke all on function public.fiscal_guardar_tercero(uuid, jsonb) from public, anon;
grant execute on function public.fiscal_guardar_tercero(uuid, jsonb) to authenticated;
revoke all on function public.fiscal_borrar_tercero(uuid) from public, anon;
grant execute on function public.fiscal_borrar_tercero(uuid) to authenticated;
revoke all on function public.fiscal_guardar_venta(uuid, jsonb) from public, anon;
grant execute on function public.fiscal_guardar_venta(uuid, jsonb) to authenticated;
revoke all on function public.fiscal_borrar_venta(uuid) from public, anon;
grant execute on function public.fiscal_borrar_venta(uuid) to authenticated;
revoke all on function public.fiscal_guardar_compra(uuid, jsonb) from public, anon;
grant execute on function public.fiscal_guardar_compra(uuid, jsonb) to authenticated;
revoke all on function public.fiscal_borrar_compra(uuid) from public, anon;
grant execute on function public.fiscal_borrar_compra(uuid) to authenticated;
revoke all on function public.fiscal_guardar_declaracion(text, jsonb) from public, anon;
grant execute on function public.fiscal_guardar_declaracion(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
