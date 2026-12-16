// Lógica del módulo «Links de Pago» (/admin/pagos y /p/:code) — Web Bonding, C.A.
// Conecta RPCs seguras de supabase/pagos_links.sql + Edge Function pagos-api (Canal Personal VPS + Canal Corporativo PayEngine).
import { supabaseR4 } from '../components/r4/r4Api';
import { formatearNumeroVe, redondear2 } from './fiscal';

export { formatearNumeroVe, redondear2 };

const EDGE_BASE = `${String(import.meta.env.VITE_R4_SUPABASE_URL || '').replace(/\/+$/, '')}/functions/v1/pagos-api`;
const ANON_KEY = String(import.meta.env.VITE_R4_SUPABASE_ANON_KEY || '');

export const CANALES_PAGO = {
  personal: {
    id: 'personal',
    nombre: 'Personal · Williams (0 %)',
    corto: 'Personal',
    banco: 'Banco R4 (0169)',
    titular: 'Williams Briceño',
    documento: 'V-31491968',
    telefono: '0424-8014588',
    detalle: '0 % comisión de pasarela · USDT Binance P2P, USD BCV o Bs. · Verificación automática en 2–5 s',
  },
  corporativo: {
    id: 'corporativo',
    nombre: 'Oficial · Web Bonding, C.A.',
    corto: 'Corporativo R4',
    banco: 'Banco R4 (0169)',
    titular: 'Web Bonding, C.A.',
    documento: 'J-50804362-6',
    telefono: '0422-7198014',
    detalle: 'R4 Conecta (PayEngine) · Tasa oficial BCV + opción IVA 16 % · Pago Móvil oficial y Débito Inmediato',
  },
};

export const ESTADOS_LINK = {
  pendiente: { label: 'Pendiente', tono: 'ambar' },
  verificando: { label: 'En verificación', tono: 'azul' },
  pagado: { label: 'Pagado', tono: 'verde' },
  cancelado: { label: 'Cancelado', tono: 'neutro' },
};

export const METODOS_PAGADO = {
  pago_movil_personal: 'Pago Móvil · Personal',
  pago_movil_oficial: 'Pago Móvil · R4 Conecta',
  debito_inmediato: 'Débito Inmediato (OTP)',
  manual: 'Confirmación manual',
};

export function fmtBs(n) {
  return `Bs. ${formatearNumeroVe(Number(n) || 0, 2)}`;
}

export function fmtDivisa(monto, moneda) {
  if (monto == null || moneda === 'VES') return '';
  if (moneda === 'USDT') return `${formatearNumeroVe(monto, 2)} USDT`;
  return `US$ ${formatearNumeroVe(monto, 2)} BCV`;
}

export function urlPublicaLink(codigo) {
  const base = typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? window.location.origin
    : 'https://webbonding.net';
  return `${base}/p/${encodeURIComponent(codigo)}`;
}

// Máscara de dinero entrando por la derecha: '1' -> 0.01 ('0,01'), '15606' -> 156.06 ('156,06')
export function digitosDesdeMonto(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '';
  return String(Math.round(num * 100));
}

export function montoDesdeDigitos(digitos) {
  const limpio = String(digitos || '').replace(/\D/g, '').slice(0, 12);
  if (!limpio) return 0;
  return Number(limpio) / 100;
}

export function formatearMascaraDinero(digitos) {
  const limpio = String(digitos || '').replace(/\D/g, '').slice(0, 12);
  if (!limpio) return '0,00';
  return formatearNumeroVe(Number(limpio) / 100, 2);
}

export async function copiarTexto(texto) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch { /* fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function mensajeWhatsappLink(link) {
  const url = urlPublicaLink(link.codigo);
  const div = link.moneda !== 'VES' && link.monto_divisa
    ? ` (${fmtDivisa(link.monto_divisa, link.moneda)})`
    : '';
  const saludo = link.cliente_nombre ? `Hola ${link.cliente_nombre}, ` : 'Hola, ';
  return [
    `${saludo}aquí tienes tu enlace de pago de *${link.marca_nombre || 'Web Bonding'}*:`,
    '',
    `• Concepto: *${link.titulo}*`,
    `• Monto exacto: *${fmtBs(link.monto_bs)}*${div}`,
    '',
    `Entra aquí para copiar los datos y confirmar tu pago al instante:`,
    url,
  ].join('\n');
}

async function llamarEdge(cuerpo) {
  const r = await fetch(EDGE_BASE, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(ANON_KEY ? { apikey: ANON_KEY } : {}),
    },
    body: JSON.stringify(cuerpo),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(d?.error || `Error de servidor (${r.status})`);
  }
  return d;
}

// ── RPCs del Panel (/admin/pagos) ────────────────────────────────────────────────────────────────────────────

export async function resumenPagos() {
  const { data, error } = await supabaseR4.rpc('pagos_resumen');
  if (error) throw error;
  return data;
}

export async function listarLinksPago() {
  const { data, error } = await supabaseR4.rpc('pagos_listar');
  if (error) throw error;
  return data;
}

export async function crearLinkPago(datos) {
  const { data, error } = await supabaseR4.rpc('pagos_crear', { p_datos: datos });
  if (error) throw error;
  return data;
}

export async function actualizarEstadoLink(id, estado, notas = null) {
  const { data, error } = await supabaseR4.rpc('pagos_actualizar_estado', {
    p_id: id,
    p_estado: estado,
    p_notas: notas,
  });
  if (error) throw error;
  return data;
}

export async function marcarPagadoManual(id, referencia, montoBs = null, notas = null) {
  const { data, error } = await supabaseR4.rpc('pagos_marcar_manual', {
    p_id: id,
    p_referencia: referencia,
    p_monto_bs: montoBs,
    p_notas: notas,
  });
  if (error) throw error;
  return data;
}

export async function registrarLinkEnFinanzas(id, tipo = 'cobro_proyecto') {
  const { data, error } = await supabaseR4.rpc('pagos_registrar_en_finanzas', {
    p_id: id,
    p_tipo: tipo,
  });
  if (error) throw error;
  return data;
}

export async function eliminarLinkPago(id) {
  const { data, error } = await supabaseR4.rpc('pagos_eliminar', { p_id: id });
  if (error) throw error;
  return data;
}

// ── Edge Function pagos-api (Tasas en vivo + Checkout público dual-canal) ────────────────────────────────────

export const obtenerTasasPagos = (refresh = false) =>
  llamarEdge({ accion: 'tasas', refresh });

export const obtenerMetaCheckout = (code) =>
  llamarEdge({ accion: 'meta', code });

export const verificarPagoPersonal = (code, reference) =>
  llamarEdge({ accion: 'verificar_personal', code, reference });

export const reportarPagoMovilCorp = (code, reference) =>
  llamarEdge({ accion: 'corp_pago_movil', code, reference });

export const pedirOtpDebitoCorp = (code, { banco, cedula, telefono }) =>
  llamarEdge({ accion: 'corp_debito_otp', code, banco, cedula, telefono });

export const confirmarDebitoCorp = (code, { banco, cedula, telefono, otp, nombre }) =>
  llamarEdge({ accion: 'corp_debito_confirmar', code, banco, cedula, telefono, otp, nombre });

export const consultarEstadoCorp = (code) =>
  llamarEdge({ accion: 'corp_estado', code });
