-- supabase/agente_ia.sql
-- Agente de Inteligencia Artificial Corporativo de WEB BONDING, C.A. (/admin — botón flotante + pantalla completa).
-- Proyecto Supabase: nvzcfiexndqwdtwvzvph (esquema privado web_bonding). Idempotente.
--
-- Incluye:
--   1. Tabla satélite `web_bonding.firma_documentos_texto` (respeta la inmutabilidad del trigger `firma_proteger`
--      de `web_bonding.firma_documentos`) para cachear el texto legal extraído de cada PDF de contrato y citar
--      cláusulas exactas al instante.
--   2. Tablas persistentes `web_bonding.agente_conversaciones` y `web_bonding.agente_mensajes` con RLS estricto
--      (acceso únicamente vía Edge Function `agente-ia` con validación de JWT + perfil del equipo).

create schema if not exists web_bonding;

-- Limpieza si existían columnas previas en firma_documentos (mantener firma_documentos 100 % inmutable)
alter table web_bonding.firma_documentos
  drop column if exists texto_extraido,
  drop column if exists texto_extraido_en;

-- ── 1. Caché de texto legal extraído de los PDFs de contratos ────────────────────────────────────────────────

create table if not exists web_bonding.firma_documentos_texto (
  documento_id uuid        primary key references web_bonding.firma_documentos (id) on delete cascade,
  texto        text        not null,
  extraido_en  timestamptz not null default now()
);

comment on table web_bonding.firma_documentos_texto is
  'Texto plano extraído de los PDFs de firma_documentos para consulta instantánea del Agente IA de Web Bonding.';

-- ── 2. Conversaciones persistentes del Agente IA ─────────────────────────────────────────────────────────────

create table if not exists web_bonding.agente_conversaciones (
  id             uuid primary key default gen_random_uuid(),
  usuario_id     uuid        not null references auth.users (id) on delete cascade,
  titulo         varchar(160) not null default 'Nueva consulta',
  seccion_origen varchar(40),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create index if not exists agente_conv_usuario_idx
  on web_bonding.agente_conversaciones (usuario_id, actualizado_en desc);

create table if not exists web_bonding.agente_mensajes (
  id              uuid primary key default gen_random_uuid(),
  conversacion_id uuid        not null references web_bonding.agente_conversaciones (id) on delete cascade,
  rol             varchar(16) not null check (rol in ('usuario', 'asistente')),
  contenido       text        not null,
  fuentes         jsonb       not null default '[]'::jsonb,
  herramientas    jsonb       not null default '[]'::jsonb,
  modelo          varchar(80),
  creado_en       timestamptz not null default now()
);

create index if not exists agente_msg_conv_idx
  on web_bonding.agente_mensajes (conversacion_id, creado_en asc);

-- ── 3. Auditoría de correos corporativos enviados con aprobación desde el Agente IA (vía Resend) ────────────

create table if not exists web_bonding.agente_correos_enviados (
  id              uuid primary key default gen_random_uuid(),
  conversacion_id uuid         references web_bonding.agente_conversaciones (id) on delete set null,
  mensaje_id      uuid         references web_bonding.agente_mensajes (id) on delete set null,
  usuario_id      uuid         not null references auth.users (id) on delete restrict,
  para            varchar(200) not null,
  cc              varchar(200),
  asunto          varchar(240) not null,
  cuerpo          text         not null,
  contrato_codigo varchar(40),
  resend_id       varchar(120),
  enviado_en      timestamptz  not null default now()
);

create index if not exists agente_correos_conv_idx
  on web_bonding.agente_correos_enviados (conversacion_id, enviado_en desc);

-- RLS estricto: nada directo desde el navegador, todo pasa por la Edge Function `agente-ia` (service_role)
alter table web_bonding.firma_documentos_texto  enable row level security;
alter table web_bonding.agente_conversaciones   enable row level security;
alter table web_bonding.agente_mensajes         enable row level security;
alter table web_bonding.agente_correos_enviados enable row level security;

revoke all on
  web_bonding.firma_documentos_texto,
  web_bonding.agente_conversaciones,
  web_bonding.agente_mensajes,
  web_bonding.agente_correos_enviados
from public, anon, authenticated;

grant all on
  web_bonding.firma_documentos_texto,
  web_bonding.agente_conversaciones,
  web_bonding.agente_mensajes,
  web_bonding.agente_correos_enviados
to service_role;
