-- supabase/cotizaciones.sql
-- Módulo de Cotizaciones con Inteligencia Artificial de WEB BONDING, C.A. (/admin/cotizaciones).
-- Proyecto Supabase: nvzcfiexndqwdtwvzvph (esquema privado web_bonding). Idempotente.
--
-- Incluye:
--   1. Permiso de sección 'cotizaciones' para los roles 'admin' y 'ventas'.
--   2. Tabla `web_bonding.cotizaciones` con estructura completa de cotización Web Bonding (Opción 1 Web /
--      Opción 2 Nativa, ítems, IVA 16 %, descuentos, modalidades de pago, mantenimiento 10/15/20 %,
--      condiciones), benchmark de precio sugerido por IA (`sugerencia_ia`) e historial conversacional
--      (`historial_chat`) para iterar igual que en el chat de Cotizar.

create schema if not exists web_bonding;

-- Agregar sección 'cotizaciones' a los roles admin y ventas
update web_bonding.roles
   set secciones = array_append(secciones, 'cotizaciones')
 where codigo in ('admin', 'ventas')
   and not ('cotizaciones' = any(secciones));

create sequence if not exists web_bonding.cotizaciones_seq start with 1 increment by 1;

create table if not exists web_bonding.cotizaciones (
  id                 uuid primary key default gen_random_uuid(),
  codigo             varchar(32)  not null unique,
  estado             varchar(20)  not null default 'borrador'
                     check (estado in ('borrador', 'enviada', 'aprobada', 'rechazada', 'archivada')),
  cliente_nombre     varchar(160) not null default '',
  cliente_empresa    varchar(160),
  cliente_correo     varchar(160),
  cliente_telefono   varchar(40),
  titulo_proyecto    varchar(240) not null default 'Nueva cotización',
  fecha_emision      date         not null default current_date,
  validez_dias       int          not null default 15 check (validez_dias between 1 and 180),
  tiene_opcion_2     boolean      not null default true,
  incluye_iva        boolean      not null default true,
  moneda             varchar(10)  not null default 'BCV' check (moneda in ('BCV', 'USDT', 'USD')),
  descuento_pct      numeric(5,2) not null default 0.00 check (descuento_pct >= 0 and descuento_pct <= 70),
  descuento_etiqueta varchar(90),
  total_op1          numeric(14,2) not null default 0.00,
  total_op2          numeric(14,2),
  mant_op1           numeric(14,2) not null default 0.00,
  mant_op2           numeric(14,2),
  sugerencia_ia      jsonb        not null default '{}'::jsonb,
  datos              jsonb        not null default '{}'::jsonb,
  historial_chat     jsonb        not null default '[]'::jsonb,
  creado_por         uuid         references auth.users (id) on delete set null,
  creado_en          timestamptz  not null default now(),
  actualizado_en     timestamptz  not null default now()
);

create index if not exists cotizaciones_actualizado_idx
  on web_bonding.cotizaciones (actualizado_en desc);

create index if not exists cotizaciones_estado_idx
  on web_bonding.cotizaciones (estado, actualizado_en desc);

-- RLS estricto: todo pasa por la Edge Function `cotizaciones-ia` (service_role con validación JWT + rol)
alter table web_bonding.cotizaciones enable row level security;

revoke all on web_bonding.cotizaciones from public, anon, authenticated;
grant all on web_bonding.cotizaciones to service_role;
grant usage, select on sequence web_bonding.cotizaciones_seq to service_role;
