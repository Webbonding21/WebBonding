-- supabase/finanzas.sql
-- Módulo de Tesorería y Finanzas (Separación estricta USDT vs US$ BCV) para WEB BONDING, C.A.
-- Proyecto Supabase: nvzcfiexndqwdtwvzvph (esquema privado web_bonding). Idempotente.
--
-- Tablas (RLS activo, acceso únicamente vía RPCs con public.es_admin() o public.puede_seccion('finanzas')):
--   1. web_bonding.finanzas_config
--   2. web_bonding.finanzas_proyectos
--   3. web_bonding.finanzas_deudas
--   4. web_bonding.finanzas_movimientos
--
-- Incluye semilla idempotente al corte 09/12/2026 (cartera activa, proyectos cerrados/pausados,
-- cobros históricos y nuevos, deudas Wilmer / Alejandro Rodríguez / Orvid y recurrentes).

create schema if not exists web_bonding;

-- Agregar sección 'finanzas' al rol admin si no está presente
update web_bonding.roles
   set secciones = array_append(secciones, 'finanzas')
 where codigo = 'admin'
   and not ('finanzas' = any(secciones));

-- ── 1. Configuración de Tesorería y Tasas ───────────────────────────────────────────────────────────────────

create table if not exists web_bonding.finanzas_config (
  id                             uuid primary key default gen_random_uuid(),
  tasa_bcv                       numeric(14,4) not null default 937.3539 check (tasa_bcv > 0),
  tasa_usdt                      numeric(14,4) not null default 1096.0000 check (tasa_usdt > 0),
  estructura_min                 numeric(14,2) not null default 400.00 check (estructura_min >= 0),
  estructura_max                 numeric(14,2) not null default 450.00 check (estructura_max >= 0),
  estructura_base                numeric(14,2) not null default 425.00 check (estructura_base >= 0),
  estructura_meses_corte         integer       not null default 2 check (estructura_meses_corte between 0 and 24),
  corte_anterior_fecha           date          not null default '2026-09-29',
  corte_anterior_disponible_usdt numeric(14,2) not null default 250.00,
  corte_anterior_cobros          numeric(14,2) not null default 5701.06,
  corte_anterior_salidas         numeric(14,2) not null default 5451.06,
  efectivo_real_usdt             numeric(14,2),
  efectivo_real_bcv              numeric(14,2),
  gastos_previos                 jsonb         not null default '[
    {"categoria":"Administrativos","detalle":"Registro, RIF, cuentas, envíos","monto":1129.74},
    {"categoria":"Publicidad","detalle":"Flyers, chupetas, camisas, videos, salón","monto":1600.20},
    {"categoria":"Sistema operativo","detalle":"Zinli, Render, AppFlow, Claude","monto":791.02},
    {"categoria":"Aporte de socios","detalle":"Inversión inicial al 20/09/2025","monto":550.00}
  ]'::jsonb,
  notas_generales                text,
  updated_at                     timestamptz   not null default now()
);

insert into web_bonding.finanzas_config (
  tasa_bcv, tasa_usdt, estructura_min, estructura_max, estructura_base, estructura_meses_corte,
  corte_anterior_fecha, corte_anterior_disponible_usdt, corte_anterior_cobros, corte_anterior_salidas,
  efectivo_real_usdt, efectivo_real_bcv, notas_generales
)
select
  937.3539, 1096.0000, 400.00, 450.00, 425.00, 2,
  '2026-09-29'::date, 250.00, 5701.06, 5451.06,
  186.43, 67.97,
  'Corte al 09/12/2026: saldo tangible 186,43 USDT y Bs. 63.712,17 (67,97 US$ BCV), descontado préstamo de 96,00 USDT a Roikel (por recuperar).'
where not exists (select 1 from web_bonding.finanzas_config);

-- ── 2. Cartera de Proyectos y Recurrentes ───────────────────────────────────────────────────────────────────

create table if not exists web_bonding.finanzas_proyectos (
  id                   uuid primary key default gen_random_uuid(),
  codigo               varchar(40)   unique,
  nombre               varchar(140)  not null check (length(btrim(nombre)) between 2 and 140),
  cliente              varchar(160),
  moneda               varchar(10)   not null default 'USDT' check (moneda in ('USDT', 'BCV', 'MIX')),
  estado               varchar(15)   not null default 'activo' check (estado in ('activo', 'cerrado', 'pausado')),
  monto_contratado     numeric(14,2) not null default 0.00 check (monto_contratado >= 0),
  cuotas_totales       integer       not null default 3 check (cuotas_totales between 1 and 24),
  cuotas_pagadas       integer       not null default 0 check (cuotas_pagadas >= 0),
  saldo_condonado      numeric(14,2) not null default 0.00 check (saldo_condonado >= 0),
  saldo_pausado        numeric(14,2) not null default 0.00 check (saldo_pausado >= 0),
  recurrente_monto     numeric(14,2) not null default 0.00 check (recurrente_monto >= 0),
  recurrente_monto_max numeric(14,2) not null default 0.00 check (recurrente_monto_max >= 0),
  recurrente_moneda    varchar(10)   not null default 'USDT' check (recurrente_moneda in ('USDT', 'BCV')),
  recurrente_estado    varchar(24)   not null default 'ninguno'
                         check (recurrente_estado in ('activo_empresa', 'personal_williams', 'por_activar', 'ninguno')),
  recurrente_potencial numeric(14,2) not null default 0.00 check (recurrente_potencial >= 0),
  nota_fiscal          text,
  notas                text,
  orden                integer       not null default 100,
  created_at           timestamptz   not null default now(),
  updated_at           timestamptz   not null default now()
);
create index if not exists finanzas_proyectos_estado_idx on web_bonding.finanzas_proyectos (estado, orden);

-- ── 3. Cuentas por Pagar (Deudas y Préstamos) ───────────────────────────────────────────────────────────────

create table if not exists web_bonding.finanzas_deudas (
  id                   uuid primary key default gen_random_uuid(),
  codigo               varchar(40)   unique,
  acreedor             varchar(140)  not null check (length(btrim(acreedor)) between 2 and 140),
  concepto             text          not null,
  moneda               varchar(10)   not null default 'USDT' check (moneda in ('USDT', 'BCV')),
  capital_inicial      numeric(14,2) not null default 0.00 check (capital_inicial >= 0),
  saldo_actual         numeric(14,2) not null default 0.00 check (saldo_actual >= 0),
  tasa_interes_mensual numeric(6,2)  not null default 0.00 check (tasa_interes_mensual >= 0 and tasa_interes_mensual <= 100),
  prioridad            varchar(12)   not null default 'media' check (prioridad in ('alta', 'media', 'baja')),
  estado               varchar(15)   not null default 'activa' check (estado in ('activa', 'saldada')),
  notas                text,
  created_at           timestamptz   not null default now(),
  updated_at           timestamptz   not null default now()
);
create index if not exists finanzas_deudas_estado_idx on web_bonding.finanzas_deudas (estado, prioridad);

-- ── 4. Movimientos de Dinero (Cobros, Salidas, Abonos) ──────────────────────────────────────────────────────

create table if not exists web_bonding.finanzas_movimientos (
  id             uuid primary key default gen_random_uuid(),
  codigo         varchar(60)   unique,
  fecha          date          not null default (now() at time zone 'America/Caracas')::date,
  tipo           varchar(24)   not null
                   check (tipo in ('cobro_proyecto', 'cobro_recurrente', 'gasto_estructura', 'gasto_variable', 'pago_deuda', 'retiro', 'ajuste')),
  moneda         varchar(10)   not null default 'USDT' check (moneda in ('USDT', 'BCV')),
  monto          numeric(14,2) not null check (monto > 0),
  tasa_bcv_dia   numeric(14,4) check (tasa_bcv_dia is null or tasa_bcv_dia > 0),
  tasa_usdt_dia  numeric(14,4) check (tasa_usdt_dia is null or tasa_usdt_dia > 0),
  proyecto_id    uuid          references web_bonding.finanzas_proyectos (id) on delete set null,
  deuda_id       uuid          references web_bonding.finanzas_deudas (id) on delete set null,
  concepto       varchar(240)  not null check (length(btrim(concepto)) between 2 and 240),
  referencia     varchar(100),
  es_historico   boolean       not null default false,
  created_at     timestamptz   not null default now(),
  updated_at     timestamptz   not null default now()
);
create index if not exists finanzas_movimientos_fecha_idx on web_bonding.finanzas_movimientos (fecha desc, created_at desc);
create index if not exists finanzas_movimientos_proy_idx  on web_bonding.finanzas_movimientos (proyecto_id);
create index if not exists finanzas_movimientos_deuda_idx on web_bonding.finanzas_movimientos (deuda_id);

-- RLS y privilegios mínimos
alter table web_bonding.finanzas_config      enable row level security;
alter table web_bonding.finanzas_proyectos   enable row level security;
alter table web_bonding.finanzas_deudas      enable row level security;
alter table web_bonding.finanzas_movimientos enable row level security;

revoke all on
  web_bonding.finanzas_config,
  web_bonding.finanzas_proyectos,
  web_bonding.finanzas_deudas,
  web_bonding.finanzas_movimientos
from public, anon, authenticated;

grant all on
  web_bonding.finanzas_config,
  web_bonding.finanzas_proyectos,
  web_bonding.finanzas_deudas,
  web_bonding.finanzas_movimientos
to service_role;

-- ── 5. Semilla inicial idempotente (Corte 09/12/2026) ───────────────────────────────────────────────────────

-- Proyectos activos (6) + cerrados/pausados (5) + recurrentes standalone (2)
insert into web_bonding.finanzas_proyectos (
  codigo, nombre, cliente, moneda, estado, monto_contratado, cuotas_totales, cuotas_pagadas,
  saldo_condonado, saldo_pausado, recurrente_monto, recurrente_monto_max, recurrente_moneda,
  recurrente_estado, recurrente_potencial, nota_fiscal, notas, orden
) values
  -- 6 proyectos activos en desarrollo
  ('viago', 'ViaGO', 'Alexis Suárez y Rena Odreman', 'USDT', 'activo', 1437.53, 4, 2,
   0, 0, 33.15, 33.15, 'USDT', 'por_activar', 33.15,
   null, 'Contrato WB-VGO-DES-001 · Monto fijo en USDT sin IVA (40/20/20/20). Restan 2 cuotas de 287,51 y 287,50 USDT.', 10),
  ('tergonpro', 'Tergonpro', 'Giovanny Martínez', 'USDT', 'activo', 772.25, 2, 1,
   0, 0, 54.90, 84.90, 'USDT', 'por_activar', 84.90,
   null, 'Opción 2 Nativa sin IVA en USDT por Binance (50/50 · base US$ 900,86 BCV). Resta 386,12 USDT contra entrega.', 20),
  ('label', 'Label Construcciones', 'Construcciones y Mantenimientos Label, C.A.', 'BCV', 'activo', 944.44, 3, 1,
   0, 0, 80.00, 80.00, 'BCV', 'por_activar', 80.00,
   'Contribuyente Especial · Saldo a favor de Label por retenciones Fact. 000009 (IVA 75% Bs. 36.593,20 + ISLR 2% Bs. 6.098,87 = Bs. 42.692,07 ≈ 45,55 BCV) acreditable a la 2.ª cuota.',
   'Contrato WB-LBL-2026-001 · 3 cuotas 40/40/20 con IVA en bolívares BCV.', 30),
  ('setpoint', 'Set Point Beach Club', 'Set Point Beach Club, C.A.', 'BCV', 'activo', 824.90, 3, 2,
   0, 0, 33.41, 33.41, 'BCV', 'por_activar', 33.41,
   'Factura 000003 (1.º pago). 3.º pago (20% = 164,98 BCV) vence el 10/12/2026.',
   'Contrato WB-STP-2026-001 · Convenio 2 (40/40/20 con IVA en bolívares BCV).', 40),
  ('medina', 'Ferreperiquito Medina', 'Ferreperiquito Medina, C.A.', 'BCV', 'activo', 654.30, 2, 1,
   0, 0, 0, 0, 'BCV', 'ninguno', 0,
   'Factura 000005 (50% = Bs. 303.773,63 el 27/11/2026). Resta 50% (327,15 BCV) contra entrega.',
   'App web de premios (Opción 1) · Solo bolívares a tasa BCV con factura fiscal.', 50),
  ('carlos-sierra', 'Carlos Sierra (SCDESIGNER)', 'SCDESIGNER, C.A.', 'BCV', 'activo', 524.53, 3, 1,
   0, 0, 29.90, 29.90, 'BCV', 'por_activar', 29.90,
   'Factura 000004 (1.º pago 40%). Paga siempre en bolívares a tasa BCV con factura fiscal.',
   'Tienda online carlossierra.co · 40/40/20. Mensualidad inicia desde el 2.º mes tras publicar.', 60),

  -- Proyectos cerrados / pausados del corte previo (Jun–Sep 2026)
  ('mi-angel', 'Mi Ángel App', 'Jesús Gerardo Younes', 'MIX', 'cerrado', 2093.98, 2, 2,
   671.81, 0, 33.85, 100.00, 'USDT', 'activo_empresa', 100.00,
   null, 'Cerrado en 1.422,17 cobrados (750 BCV + 672,17 USDT). Saldo anterior de 671,81 no se cobró ni se cobrará (condonado). Mensualidad variable actual ~33,85 USDT; sube a ~100 USDT con app móvil.', 110),
  ('kakareo', 'Magric (Kakareo)', 'Magric De Angelis', 'USDT', 'cerrado', 1403.78, 2, 2,
   0, 0, 100.00, 100.00, 'USDT', 'activo_empresa', 100.00,
   null, 'Cerrado el 29/09/2026 (100% pagado; se condonaron 352,28 del presupuesto original de 1.756,06).', 120),
  ('nobu-fit', 'Nobu Fit', 'Carlos Alzuro / Héctor', 'USDT', 'cerrado', 1385.00, 2, 2,
   0, 0, 156.06, 156.06, 'USDT', 'personal_williams', 156.06,
   null, 'Cerrado y pagado completo. Su mensualidad de 156,06 USDT/mes la toma Williams para gastos personales (no entra a caja empresa).', 130),
  ('llegate', 'Llégate', 'Gerardo Torres', 'USDT', 'cerrado', 760.00, 1, 1,
   0, 0, 0, 0, 'USDT', 'ninguno', 0,
   null, 'Se cobraron solo los costos (Zinli). La ganancia de 846 se canjeó por 30% del proyecto.', 140),
  ('domi', 'Domi', 'Domi', 'USDT', 'pausado', 3650.54, 4, 1,
   0, 2920.43, 0, 0, 'USDT', 'ninguno', 0,
   null, 'Cobró inicial del 20% (730,11) en septiembre. Proyecto pausado hasta nuevo aviso; saldo de 2.920,43 retirado de Cuentas por Cobrar activas.', 150),

  -- Recurrentes activos de clientes ya cerrados (Lote 30-nov)
  ('farmacia-libertad', 'Farmacia Libertad', 'Carlos Alzuro / Farmacia Libertad', 'USDT', 'cerrado', 0, 1, 1,
   0, 0, 29.50, 29.50, 'USDT', 'activo_empresa', 29.50,
   null, 'Contrato WB-FAR-2026-001 · Desarrollo saldado. Servicio mensual software/tienda en USDT.', 160),
  ('importacion-global', 'Importación Global', 'Ana Cesar', 'USDT', 'cerrado', 0, 1, 1,
   0, 0, 10.00, 10.00, 'USDT', 'activo_empresa', 10.00,
   null, 'Contrato WB-IMP-2026-001 · Desarrollo saldado. Mantenimiento mensual en USDT.', 170)
on conflict (codigo) do nothing;

-- Deudas iniciales (Wilmer en USDT · Alejandro Rodríguez en US$ BCV · Orvid saldado)
insert into web_bonding.finanzas_deudas (
  codigo, acreedor, concepto, moneda, capital_inicial, saldo_actual, tasa_interes_mensual, prioridad, estado, notas
) values
  ('wilmer', 'Wilmer', 'Laptop 820,00 y servicios adelantados 408,00', 'USDT', 1228.00, 1228.00, 0.00, 'media', 'activa',
   'Deuda en divisa real (USDT). Cubrir preferiblemente con cartera USDT (ViaGO, Tergonpro y recurrentes).'),
  ('alejandro-rodriguez', 'Alejandro Rodríguez', 'Préstamo de 500,00 US$ BCV con interés del 20% mensual', 'BCV', 500.00, 620.00, 20.00, 'alta', 'activa',
   'Prioridad #1 de pago: cancelar directo desde ingresos en bolívares BCV (Set Point, Medina, Carlos Sierra o Label) para frenar el 20% mensual sin perder brecha cambiaria.'),
  ('orvid', 'Orvid', 'Comisión 10% ganancia (Domi 286,55 y Magric 72,38 — corte anterior)', 'USDT', 358.93, 0.00, 0.00, 'baja', 'saldada',
   'Sin deuda pendiente: al pausarse Domi no corresponde comisión sobre el saldo no cobrado y Magric quedó cerrado.')
on conflict (codigo) do nothing;

-- Movimientos históricos (Jun–Sep 2026 · es_historico = true) y nuevos (Oct–09 Dic 2026 · es_historico = false)
insert into web_bonding.finanzas_movimientos (
  codigo, fecha, tipo, moneda, monto, proyecto_id, concepto, referencia, es_historico
)
select v.codigo, v.fecha, v.tipo, v.moneda, v.monto, p.id, v.concepto, v.referencia, v.es_historico
from (values
  -- Históricos (Jun–Sep 2026, ya cerrados en el disponible de 250,00 del 29/09)
  ('hist-llegate-1',   '2026-06-15'::date, 'cobro_proyecto', 'USDT',  760.00, 'llegate',  'Llégate — Gerardo, costos del proyecto (Zinli)', 'Zinli', true),
  ('hist-nobu-1',      '2026-06-20'::date, 'cobro_proyecto', 'USDT',  785.00, 'nobu-fit', 'Nobu — Héctor, costos del proyecto', null, true),
  ('hist-miangel-1',   '2026-08-06'::date, 'cobro_proyecto', 'BCV',   750.00, 'mi-angel', 'Mi Ángel App — inicial, tasa BCV', 'BCV 06/08', true),
  ('hist-magric-1',    '2026-08-25'::date, 'cobro_proyecto', 'USDT',  403.78, 'kakareo',  'Magric (Kakareo) — primeros abonos', null, true),
  ('hist-nobu-2',      '2026-09-10'::date, 'cobro_proyecto', 'USDT',  600.00, 'nobu-fit', 'Nobu — Héctor, pago de cierre', null, true),
  ('hist-miangel-2',   '2026-09-15'::date, 'cobro_proyecto', 'USDT',  672.17, 'mi-angel', 'Mi Ángel App — segundo cobro', null, true),
  ('hist-domi-1',      '2026-09-20'::date, 'cobro_proyecto', 'USDT',  730.11, 'domi',     'Domi — inicial del 20% (proyecto hoy en pausa)', null, true),
  ('hist-magric-2',    '2026-09-29'::date, 'cobro_proyecto', 'USDT', 1000.00, 'kakareo',  'Magric (Kakareo) — pago de cierre', null, true),

  -- Nuevos cobros (Oct–09 Dic 2026, impactan la caja actual)
  ('nov-setpoint-1',   '2026-11-10'::date, 'cobro_proyecto', 'BCV',   329.96, 'setpoint',      'Set Point Beach Club — 1.º pago (40%, Convenio 2)', 'Fact. 000003', false),
  ('nov-viago-1',      '2026-11-13'::date, 'cobro_proyecto', 'USDT',  575.01, 'viago',         'ViaGO — 1.º pago (40%, Binance Pay fijo)', 'Binance Pay', false),
  ('nov-sierra-1',     '2026-11-21'::date, 'cobro_proyecto', 'BCV',   209.81, 'carlos-sierra', 'Carlos Sierra (SCDESIGNER) — 1.º pago (40%, abono 23,50 + 186,31)', 'Fact. 000004', false),
  ('nov-medina-1',     '2026-11-27'::date, 'cobro_proyecto', 'BCV',   327.15, 'medina',        'Ferreperiquito Medina — 1.º pago (50%, Bs. 303.773,63)', 'Fact. 000005', false),
  ('nov-viago-2',      '2026-11-30'::date, 'cobro_proyecto', 'USDT',  287.51, 'viago',         'ViaGO — 2.º pago (20%, Binance Pay fijo)', 'Binance Pay', false),
  ('dic-setpoint-2',   '2026-12-05'::date, 'cobro_proyecto', 'BCV',   329.96, 'setpoint',      'Set Point Beach Club — 2.º pago (40%, Convenio 2)', 'Bs. 308.958,64', false),
  ('dic-label-1',            '2026-12-05'::date, 'cobro_proyecto', 'BCV',   377.78, 'label',         'Label Construcciones — 1.º pago (40%, Bs. 353.734,30; ret. Bs. 42.692,07)', 'Fact. 000009', false),
  ('dic-tergonpro-1',        '2026-12-08'::date, 'cobro_proyecto', 'USDT',  386.13, 'tergonpro',     'Tergonpro — 1.º pago (50%, Opción 2 Nativa sin IVA)', 'Binance Pay', false),
  ('cuadre-2026-12-09-usdt',     '2026-12-09'::date, 'gasto_variable', 'USDT',  366.22, null, 'Gastos operativos, variables y retiros del período (oct–09 dic · cuadre a 282,43 USDT)', 'Cuadre 09/12', false),
  ('cuadre-2026-12-09-bcv',      '2026-12-09'::date, 'gasto_variable', 'BCV',  1506.69, null, 'Gastos operativos, IVA, cambio y salidas en Bs. (oct–09 dic · cuadre a Bs. 63.712,17)', 'Cuadre 09/12', false),
  ('prestamo-roikel-2026-12-09', '2026-12-09'::date, 'retiro',         'USDT',   96.00, null, 'Préstamo a Roikel (por recuperar · 96,00 USDT)', 'Préstamo Roikel', false)
) as v(codigo, fecha, tipo, moneda, monto, proy_cod, concepto, referencia, es_historico)
left join web_bonding.finanzas_proyectos p on p.codigo = v.proy_cod
on conflict (codigo) do nothing;

-- ── 6. RPCs de Lectura y Escritura ──────────────────────────────────────────────────────────────────────────

create or replace function public.finanzas_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg   web_bonding.finanzas_config%rowtype;
  v_proys jsonb;
  v_deud  jsonb;
  v_movs  jsonb;
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into v_cfg from web_bonding.finanzas_config limit 1;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.orden asc, p.created_at asc), '[]'::jsonb)
    into v_proys
    from web_bonding.finanzas_proyectos p;

  select coalesce(jsonb_agg(to_jsonb(d) order by
           case d.estado when 'activa' then 0 else 1 end,
           case d.prioridad when 'alta' then 0 when 'media' then 1 else 2 end,
           d.saldo_actual desc), '[]'::jsonb)
    into v_deud
    from web_bonding.finanzas_deudas d;

  select coalesce(jsonb_agg(
           to_jsonb(m) || jsonb_build_object(
             'proyecto_nombre', p.nombre,
             'deuda_acreedor',  d.acreedor
           ) order by m.fecha desc, m.created_at desc
         ), '[]'::jsonb)
    into v_movs
    from web_bonding.finanzas_movimientos m
    left join web_bonding.finanzas_proyectos p on p.id = m.proyecto_id
    left join web_bonding.finanzas_deudas d    on d.id = m.deuda_id;

  return jsonb_build_object(
    'config',      to_jsonb(v_cfg),
    'proyectos',   v_proys,
    'deudas',      v_deud,
    'movimientos', v_movs
  );
end $$;

create or replace function public.finanzas_guardar_config(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id  uuid;
  v_row web_bonding.finanzas_config%rowtype;
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select id into v_id from web_bonding.finanzas_config limit 1;
  if v_id is null then
    insert into web_bonding.finanzas_config default values returning id into v_id;
  end if;

  update web_bonding.finanzas_config
     set tasa_bcv                       = coalesce((p_datos->>'tasa_bcv')::numeric(14,4), tasa_bcv),
         tasa_usdt                      = coalesce((p_datos->>'tasa_usdt')::numeric(14,4), tasa_usdt),
         estructura_min                 = coalesce((p_datos->>'estructura_min')::numeric(14,2), estructura_min),
         estructura_max                 = coalesce((p_datos->>'estructura_max')::numeric(14,2), estructura_max),
         estructura_base                = coalesce((p_datos->>'estructura_base')::numeric(14,2), estructura_base),
         estructura_meses_corte         = coalesce((p_datos->>'estructura_meses_corte')::integer, estructura_meses_corte),
         corte_anterior_fecha           = coalesce(nullif(btrim(p_datos->>'corte_anterior_fecha'), '')::date, corte_anterior_fecha),
         corte_anterior_disponible_usdt = coalesce((p_datos->>'corte_anterior_disponible_usdt')::numeric(14,2), corte_anterior_disponible_usdt),
         corte_anterior_cobros          = coalesce((p_datos->>'corte_anterior_cobros')::numeric(14,2), corte_anterior_cobros),
         corte_anterior_salidas         = coalesce((p_datos->>'corte_anterior_salidas')::numeric(14,2), corte_anterior_salidas),
         efectivo_real_usdt             = case when p_datos ? 'efectivo_real_usdt'
                                            then nullif(btrim(coalesce(p_datos->>'efectivo_real_usdt', '')), '')::numeric(14,2)
                                            else efectivo_real_usdt end,
         efectivo_real_bcv              = case when p_datos ? 'efectivo_real_bcv'
                                            then nullif(btrim(coalesce(p_datos->>'efectivo_real_bcv', '')), '')::numeric(14,2)
                                            else efectivo_real_bcv end,
         gastos_previos                 = coalesce(p_datos->'gastos_previos', gastos_previos),
         notas_generales                = case when p_datos ? 'notas_generales'
                                            then nullif(btrim(coalesce(p_datos->>'notas_generales', '')), '')
                                            else notas_generales end,
         updated_at                     = now()
   where id = v_id
   returning * into v_row;

  return to_jsonb(v_row);
end $$;

create or replace function public.finanzas_guardar_proyecto(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_nom    text := btrim(coalesce(p_datos->>'nombre', ''));
  v_mon    text := upper(coalesce(nullif(btrim(p_datos->>'moneda'), ''), 'USDT'));
  v_est    text := lower(coalesce(nullif(btrim(p_datos->>'estado'), ''), 'activo'));
  v_rec_m  text := upper(coalesce(nullif(btrim(p_datos->>'recurrente_moneda'), ''), 'USDT'));
  v_rec_e  text := lower(coalesce(nullif(btrim(p_datos->>'recurrente_estado'), ''), 'ninguno'));
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_nom) < 2 then
    raise exception 'Indica el nombre del proyecto.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.finanzas_proyectos (
      nombre, cliente, moneda, estado, monto_contratado, cuotas_totales, cuotas_pagadas,
      saldo_condonado, saldo_pausado, recurrente_monto, recurrente_monto_max,
      recurrente_moneda, recurrente_estado, recurrente_potencial, nota_fiscal, notas, orden
    ) values (
      v_nom,
      nullif(btrim(p_datos->>'cliente'), ''),
      v_mon,
      v_est,
      coalesce((p_datos->>'monto_contratado')::numeric(14,2), 0),
      greatest(1, coalesce((p_datos->>'cuotas_totales')::integer, 3)),
      greatest(0, coalesce((p_datos->>'cuotas_pagadas')::integer, 0)),
      greatest(0, coalesce((p_datos->>'saldo_condonado')::numeric(14,2), 0)),
      greatest(0, coalesce((p_datos->>'saldo_pausado')::numeric(14,2), 0)),
      greatest(0, coalesce((p_datos->>'recurrente_monto')::numeric(14,2), 0)),
      greatest(0, coalesce((p_datos->>'recurrente_monto_max')::numeric(14,2), 0)),
      v_rec_m,
      v_rec_e,
      greatest(0, coalesce((p_datos->>'recurrente_potencial')::numeric(14,2), 0)),
      nullif(btrim(p_datos->>'nota_fiscal'), ''),
      nullif(btrim(p_datos->>'notas'), ''),
      coalesce((p_datos->>'orden')::integer, 100)
    ) returning id into v_id;
    return v_id;
  end if;

  update web_bonding.finanzas_proyectos
     set nombre               = v_nom,
         cliente              = nullif(btrim(p_datos->>'cliente'), ''),
         moneda               = v_mon,
         estado               = v_est,
         monto_contratado     = coalesce((p_datos->>'monto_contratado')::numeric(14,2), monto_contratado),
         cuotas_totales       = greatest(1, coalesce((p_datos->>'cuotas_totales')::integer, cuotas_totales)),
         cuotas_pagadas       = greatest(0, coalesce((p_datos->>'cuotas_pagadas')::integer, cuotas_pagadas)),
         saldo_condonado      = greatest(0, coalesce((p_datos->>'saldo_condonado')::numeric(14,2), saldo_condonado)),
         saldo_pausado        = greatest(0, coalesce((p_datos->>'saldo_pausado')::numeric(14,2), saldo_pausado)),
         recurrente_monto     = greatest(0, coalesce((p_datos->>'recurrente_monto')::numeric(14,2), recurrente_monto)),
         recurrente_monto_max = greatest(0, coalesce((p_datos->>'recurrente_monto_max')::numeric(14,2), recurrente_monto_max)),
         recurrente_moneda    = v_rec_m,
         recurrente_estado    = v_rec_e,
         recurrente_potencial = greatest(0, coalesce((p_datos->>'recurrente_potencial')::numeric(14,2), recurrente_potencial)),
         nota_fiscal          = nullif(btrim(p_datos->>'nota_fiscal'), ''),
         notas                = nullif(btrim(p_datos->>'notas'), ''),
         orden                = coalesce((p_datos->>'orden')::integer, orden),
         updated_at           = now()
   where id = p_id
   returning id into v_id;

  if v_id is null then
    raise exception 'Ese proyecto ya no existe.' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create or replace function public.finanzas_borrar_proyecto(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.finanzas_proyectos where id = p_id;
end $$;

create or replace function public.finanzas_guardar_deuda(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_acr   text := btrim(coalesce(p_datos->>'acreedor', ''));
  v_con   text := btrim(coalesce(p_datos->>'concepto', ''));
  v_mon   text := upper(coalesce(nullif(btrim(p_datos->>'moneda'), ''), 'USDT'));
  v_saldo numeric(14,2) := greatest(0, coalesce((p_datos->>'saldo_actual')::numeric(14,2), 0));
  v_est   text := case when v_saldo = 0 then 'saldada' else lower(coalesce(nullif(btrim(p_datos->>'estado'), ''), 'activa')) end;
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(v_acr) < 2 then
    raise exception 'Indica el nombre del acreedor.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.finanzas_deudas (
      acreedor, concepto, moneda, capital_inicial, saldo_actual, tasa_interes_mensual, prioridad, estado, notas
    ) values (
      v_acr,
      coalesce(nullif(v_con, ''), 'Préstamo / cuenta por pagar'),
      v_mon,
      greatest(0, coalesce((p_datos->>'capital_inicial')::numeric(14,2), v_saldo)),
      v_saldo,
      greatest(0, coalesce((p_datos->>'tasa_interes_mensual')::numeric(6,2), 0)),
      lower(coalesce(nullif(btrim(p_datos->>'prioridad'), ''), 'media')),
      v_est,
      nullif(btrim(p_datos->>'notas'), '')
    ) returning id into v_id;
    return v_id;
  end if;

  update web_bonding.finanzas_deudas
     set acreedor             = v_acr,
         concepto             = coalesce(nullif(v_con, ''), concepto),
         moneda               = v_mon,
         capital_inicial      = greatest(0, coalesce((p_datos->>'capital_inicial')::numeric(14,2), capital_inicial)),
         saldo_actual         = v_saldo,
         tasa_interes_mensual = greatest(0, coalesce((p_datos->>'tasa_interes_mensual')::numeric(6,2), tasa_interes_mensual)),
         prioridad            = lower(coalesce(nullif(btrim(p_datos->>'prioridad'), ''), prioridad)),
         estado               = v_est,
         notas                = nullif(btrim(p_datos->>'notas'), ''),
         updated_at           = now()
   where id = p_id
   returning id into v_id;

  if v_id is null then
    raise exception 'Esa cuenta por pagar ya no existe.' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create or replace function public.finanzas_borrar_deuda(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from web_bonding.finanzas_deudas where id = p_id;
end $$;

create or replace function public.finanzas_guardar_movimiento(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id       uuid;
  v_prev     web_bonding.finanzas_movimientos%rowtype;
  v_fecha    date          := coalesce(nullif(btrim(p_datos->>'fecha'), '')::date, (now() at time zone 'America/Caracas')::date);
  v_tipo     text          := lower(coalesce(nullif(btrim(p_datos->>'tipo'), ''), 'cobro_proyecto'));
  v_mon      text          := upper(coalesce(nullif(btrim(p_datos->>'moneda'), ''), 'USDT'));
  v_monto    numeric(14,2) := coalesce((p_datos->>'monto')::numeric(14,2), 0);
  v_proy     uuid          := nullif(btrim(coalesce(p_datos->>'proyecto_id', '')), '')::uuid;
  v_deuda    uuid          := nullif(btrim(coalesce(p_datos->>'deuda_id', '')), '')::uuid;
  v_con      text          := btrim(coalesce(p_datos->>'concepto', ''));
  v_ref      text          := nullif(btrim(coalesce(p_datos->>'referencia', '')), '');
  v_hist     boolean       := coalesce((p_datos->>'es_historico')::boolean, false);
  v_t_bcv    numeric(14,4) := nullif(btrim(coalesce(p_datos->>'tasa_bcv_dia', '')), '')::numeric(14,4);
  v_t_usdt   numeric(14,4) := nullif(btrim(coalesce(p_datos->>'tasa_usdt_dia', '')), '')::numeric(14,4);
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_monto <= 0 then
    raise exception 'El monto debe ser mayor a cero.' using errcode = '22023';
  end if;
  if length(v_con) < 2 then
    raise exception 'Indica el concepto del movimiento.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into web_bonding.finanzas_movimientos (
      fecha, tipo, moneda, monto, tasa_bcv_dia, tasa_usdt_dia,
      proyecto_id, deuda_id, concepto, referencia, es_historico
    ) values (
      v_fecha, v_tipo, v_mon, v_monto, v_t_bcv, v_t_usdt,
      v_proy, v_deuda, v_con, v_ref, v_hist
    ) returning id into v_id;

    -- Efecto automático en deuda si es abono/pago de deuda
    if v_tipo = 'pago_deuda' and v_deuda is not null then
      update web_bonding.finanzas_deudas
         set saldo_actual = greatest(0, saldo_actual - v_monto),
             estado       = case when greatest(0, saldo_actual - v_monto) = 0 then 'saldada' else 'activa' end,
             updated_at   = now()
       where id = v_deuda;
    end if;

    -- Efecto automático en cuotas pagadas del proyecto si es un cobro nuevo
    if v_tipo = 'cobro_proyecto' and v_proy is not null and not v_hist then
      update web_bonding.finanzas_proyectos
         set cuotas_pagadas = least(cuotas_totales, cuotas_pagadas + 1),
             updated_at     = now()
       where id = v_proy;
    end if;

    return v_id;
  end if;

  select * into v_prev from web_bonding.finanzas_movimientos where id = p_id;
  if not found then
    raise exception 'Ese movimiento ya no existe.' using errcode = 'P0002';
  end if;

  -- Revertir efecto previo si era pago_deuda
  if v_prev.tipo = 'pago_deuda' and v_prev.deuda_id is not null then
    update web_bonding.finanzas_deudas
       set saldo_actual = saldo_actual + v_prev.monto,
           estado       = 'activa',
           updated_at   = now()
     where id = v_prev.deuda_id;
  end if;

  update web_bonding.finanzas_movimientos
     set fecha         = v_fecha,
         tipo          = v_tipo,
         moneda        = v_mon,
         monto         = v_monto,
         tasa_bcv_dia  = v_t_bcv,
         tasa_usdt_dia = v_t_usdt,
         proyecto_id   = v_proy,
         deuda_id      = v_deuda,
         concepto      = v_con,
         referencia    = v_ref,
         es_historico  = v_hist,
         updated_at    = now()
   where id = p_id
   returning id into v_id;

  -- Aplicar nuevo efecto si es pago_deuda
  if v_tipo = 'pago_deuda' and v_deuda is not null then
    update web_bonding.finanzas_deudas
       set saldo_actual = greatest(0, saldo_actual - v_monto),
           estado       = case when greatest(0, saldo_actual - v_monto) = 0 then 'saldada' else 'activa' end,
           updated_at   = now()
     where id = v_deuda;
  end if;

  return v_id;
end $$;

create or replace function public.finanzas_borrar_movimiento(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev web_bonding.finanzas_movimientos%rowtype;
begin
  if not (public.es_admin() or public.puede_seccion('finanzas')) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select * into v_prev from web_bonding.finanzas_movimientos where id = p_id;
  if not found then return; end if;

  if v_prev.tipo = 'pago_deuda' and v_prev.deuda_id is not null then
    update web_bonding.finanzas_deudas
       set saldo_actual = saldo_actual + v_prev.monto,
           estado       = 'activa',
           updated_at   = now()
     where id = v_prev.deuda_id;
  end if;

  if v_prev.tipo = 'cobro_proyecto' and v_prev.proyecto_id is not null and not v_prev.es_historico then
    update web_bonding.finanzas_proyectos
       set cuotas_pagadas = greatest(0, cuotas_pagadas - 1),
           updated_at     = now()
     where id = v_prev.proyecto_id;
  end if;

  delete from web_bonding.finanzas_movimientos where id = p_id;
end $$;

-- Permisos de ejecución
revoke all on function public.finanzas_resumen() from public, anon;
grant execute on function public.finanzas_resumen() to authenticated;
revoke all on function public.finanzas_guardar_config(jsonb) from public, anon;
grant execute on function public.finanzas_guardar_config(jsonb) to authenticated;
revoke all on function public.finanzas_guardar_proyecto(uuid, jsonb) from public, anon;
grant execute on function public.finanzas_guardar_proyecto(uuid, jsonb) to authenticated;
revoke all on function public.finanzas_borrar_proyecto(uuid) from public, anon;
grant execute on function public.finanzas_borrar_proyecto(uuid) to authenticated;
revoke all on function public.finanzas_guardar_deuda(uuid, jsonb) from public, anon;
grant execute on function public.finanzas_guardar_deuda(uuid, jsonb) to authenticated;
revoke all on function public.finanzas_borrar_deuda(uuid) from public, anon;
grant execute on function public.finanzas_borrar_deuda(uuid) to authenticated;
revoke all on function public.finanzas_guardar_movimiento(uuid, jsonb) from public, anon;
grant execute on function public.finanzas_guardar_movimiento(uuid, jsonb) to authenticated;
revoke all on function public.finanzas_borrar_movimiento(uuid) from public, anon;
grant execute on function public.finanzas_borrar_movimiento(uuid) to authenticated;

notify pgrst, 'reload schema';
