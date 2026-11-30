// Lógica tributaria y fiscal (Venezuela) — WEB BONDING, C.A. (RIF J-50804362-6, Contribuyente Ordinario IVA,
// Municipio Iribarren - SEMAT). Conecta con las RPCs de supabase/fiscal.sql e incluye exportadores SENIAT (CSV + Impresión/PDF).
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

export const TIPOS_DOC = [
  { k: 'factura', t: 'Factura', corto: 'FAC', signo: 1 },
  { k: 'nota_debito', t: 'Nota de Débito', corto: 'ND', signo: 1 },
  { k: 'nota_credito', t: 'Nota de Crédito', corto: 'NC', signo: -1 },
];

export const CATEGORIAS_GASTO = [
  'Infraestructura / Nube',
  'Servicios Profesionales',
  'Alquiler / Oficina',
  'Equipos y Tecnología',
  'Imprenta / Papelería',
  'Transporte / Logística',
  'Servicios Públicos / Internet',
  'Marketing / Publicidad',
  'Otros Gastos Operativos',
];

export const ESTADOS_DECL = [
  { k: 'pendiente', t: 'Pendiente', tono: 'ambar' },
  { k: 'declarada', t: 'Declarada', tono: 'azul' },
  { k: 'pagada', t: 'Pagada', tono: 'verde' },
];

// ── Redondeo, validación estricta IVA 16% y máscara de dinero (entrando por la derecha: 1 → 0,01) ─────────────

export const redondear2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export function calcularDocumento({ baseImponible = 0, exento = 0, alicuota = 16 }) {
  const base = redondear2(baseImponible);
  const ex = redondear2(exento);
  const pct = Number(alicuota) || 0;
  const iva = redondear2(base * (pct / 100));
  const total = redondear2(base + ex + iva);
  return { base, exento: ex, iva, total };
}

export function validarDocumentoFiscal({ baseImponible = 0, exento = 0, alicuota = 16, ivaIngresado, totalIngresado }) {
  const { base, exento: ex, iva: ivaEsperado, total: totalEsperado } = calcularDocumento({
    baseImponible, exento, alicuota,
  });
  const ivaNum = redondear2(ivaIngresado);
  const totNum = redondear2(totalIngresado);
  const errores = [];

  if (Math.abs(ivaNum - ivaEsperado) > 0) {
    // Detectar específicamente el error clásico de dividir entre 0.84 en lugar de multiplicar por 0.16
    const posibleError84 = alicuota === 16 && base > 0 && Math.abs((base / 0.84 - base) - ivaNum) <= 0.05;
    errores.push(
      posibleError84
        ? `Error de fórmula detectado: parece que dividiste entre 0,84. El IVA 16% correcto es Base × 0,16 = ${fmtVes(ivaEsperado)} (ingresaste ${fmtVes(ivaNum)}).`
        : `IVA incorrecto: para base ${fmtVes(base)} al ${alicuota}% el IVA exacto es ${fmtVes(ivaEsperado)} (ingresaste ${fmtVes(ivaNum)}).`,
    );
  }
  if (Math.abs(totNum - totalEsperado) > 0) {
    errores.push(`El Total con IVA debe ser Base + Exento + IVA = ${fmtVes(totalEsperado)} (ingresaste ${fmtVes(totNum)}).`);
  }
  return { valido: errores.length === 0, errores, ivaEsperado, totalEsperado, base, exento: ex };
}

// Máscara entrando por la derecha (regla UX Web Bonding): "1" → 0.01, "1250" → 12.50
export function parsearMascaraDinero(valorTexto) {
  const digitos = String(valorTexto ?? '').replace(/\D/g, '').slice(0, 14);
  if (!digitos) return 0;
  return Number(digitos) / 100;
}

export function formatearNumeroVe(n, decimales = 2) {
  const num = Number(n) || 0;
  return new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(num);
}

export const fmtVes = (n) => `Bs. ${formatearNumeroVe(n, 2)}`;
export const fmtUsd = (n) => `US$ ${formatearNumeroVe(n, 2)}`;

export function fmtFechaVe(ymd) {
  if (!ymd) return '—';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(ymd);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function periodoActualVe() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function hoyYmdVe() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function nombrePeriodo(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 15);
  const txt = d.toLocaleDateString('es-VE', { month: 'long', year: 'numeric' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

export function moverPeriodo(ym, deltaMeses) {
  const m = String(ym || periodoActualVe()).match(/^(\d{4})-(\d{2})$/);
  const y = m ? Number(m[1]) : new Date().getFullYear();
  const mes = m ? Number(m[2]) - 1 : new Date().getMonth();
  const d = new Date(y, mes + deltaMeses, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function vencimientosPeriodo(ym) {
  const sig = moverPeriodo(ym, 1);
  const [yS, mS] = sig.split('-');
  const anio = Number(String(ym).slice(0, 4)) || new Date().getFullYear();
  return {
    ivaSeniat: `15/${mS}/${yS}`,
    municipalSemat: `15/${mS}/${yS}`,
    islrRetencionesTerceros: `10/${mS}/${yS}`,
    islrDefinitiva: `01/01/${anio + 1} al 31/03/${anio + 1}`,
  };
}

export function normalizarRif(rif) {
  const v = String(rif || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^[JVGECP][0-9]{9}$/.test(v)) return `${v[0]}-${v.slice(1, 9)}-${v[9]}`;
  if (/^[JVGECP]-[0-9]{9}$/.test(v)) return `${v[0]}-${v.slice(2, 10)}-${v[10]}`;
  return v;
}

// ── Tasa oficial BCV (referencia rápida) ─────────────────────────────────────────────────────────────────────
export async function obtenerTasaBcvOficial() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch('https://ve.dolarapi.com/v1/dolares/oficial', { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const valor = Number(j?.promedio ?? j?.venta ?? j?.compra ?? 0);
    if (!valor || Number.isNaN(valor)) throw new Error('Tasa no disponible');
    return { tasa: Math.round(valor * 10000) / 10000, fecha: j?.fechaActualizacion || new Date().toISOString() };
  } finally {
    clearTimeout(t);
  }
}

// ── Datos demo en memoria (?demo en desarrollo) ──────────────────────────────────────────────────────────────
let DEMO_CFG = {
  razon_social: 'WEB BONDING, C.A.',
  rif: 'J-50804362-6',
  domicilio_fiscal: 'Carrera 15, entre Calles 27 y 28, Edif. Torre Centro, Piso 1, Oficina 1-A, Sector Centro, Barquisimeto, Estado Lara.',
  municipio_tributario: 'Municipio Iribarren (Portal SEMAT)',
  tipo_contribuyente: 'ORDINARIO',
  alicuota_iva_general: 16,
  alicuota_municipal: 1.5,
  porcentaje_reserva_islr: 15,
  tasa_bcv_referencia: 48.5,
};
let DEMO_TERCEROS = [
  { id: 'tf1', rif: 'J-50238792-7', nombre_razon_social: 'INVERSIONES SET POINT, C.A.', tipo_tercero: 'cliente', es_contribuyente_especial: true, porcentaje_retencion_iva: 75, porcentaje_retencion_islr: 2, telefono: '0414-5550101', direccion_fiscal: 'Acarigua, Portuguesa' },
  { id: 'tf2', rif: 'J-40123456-0', nombre_razon_social: 'LA IMPRENTA DIGITAL, C.A.', tipo_tercero: 'proveedor', es_contribuyente_especial: false, porcentaje_retencion_iva: 0, porcentaje_retencion_islr: 0, telefono: '0412-5550202', direccion_fiscal: 'Araure, Portuguesa' },
];
let DEMO_VENTAS = [
  {
    id: 'lv1', fecha_emision: '2026-11-12', periodo_fiscal: '2026-11', tercero_id: 'tf1',
    tipo_documento: 'factura', numero_documento: '000003', numero_control: '00-000003', documento_afectado: null,
    estado: 'activa', descripcion: 'Desarrollo de plataforma web — Etapa 2', tasa_bcv: 48.5, monto_usd: 500,
    ventas_exentas: 0, base_imponible: 24250, porcentaje_iva: 16, monto_iva: 3880, total_ventas_con_iva: 28130,
    iva_retenido: 2910, numero_comprobante_retencion: '20261100000001', fecha_comprobante_retencion: '2026-11-14',
    islr_retenido: 485, numero_comprobante_islr: 'ISLR-2026-011',
  },
];
let DEMO_COMPRAS = [
  {
    id: 'lc1', fecha_emision: '2026-11-15', periodo_fiscal: '2026-11', tercero_id: 'tf2',
    tipo_documento: 'factura', numero_documento: '000412', numero_control: '00-000412', documento_afectado: null,
    concepto_gasto: 'Talonario de facturas fiscales autorizado SENIAT', categoria_gasto: 'Imprenta / Papelería',
    deducible_islr: true, tasa_bcv: 48.5, monto_usd: 80,
    compras_exentas: 0, base_imponible: 3880, porcentaje_iva: 16, monto_iva_credito: 620.8, total_compras_con_iva: 4500.8,
    igtf_pagado: 0, porcentaje_islr_retenido: 0, islr_retenido_tercero: 0, numero_comprobante_islr_emitido: null, islr_enterado: false,
  },
];
let DEMO_DECLS = {};

function construirDemoResumen(periodo) {
  const per = periodo || periodoActualVe();
  const anio = per.slice(0, 4);
  const mapT = Object.fromEntries(DEMO_TERCEROS.map((t) => [t.id, t]));
  const ventas = DEMO_VENTAS.filter((v) => v.periodo_fiscal === per).map((v) => ({
    ...v,
    tercero_rif: mapT[v.tercero_id]?.rif ?? '',
    tercero_nombre: mapT[v.tercero_id]?.nombre_razon_social ?? '',
    tercero_especial: Boolean(mapT[v.tercero_id]?.es_contribuyente_especial),
    tercero_pct_ret_iva: mapT[v.tercero_id]?.porcentaje_retencion_iva ?? 0,
  }));
  const compras = DEMO_COMPRAS.filter((c) => c.periodo_fiscal === per).map((c) => ({
    ...c,
    tercero_rif: mapT[c.tercero_id]?.rif ?? '',
    tercero_nombre: mapT[c.tercero_id]?.nombre_razon_social ?? '',
    tercero_especial: Boolean(mapT[c.tercero_id]?.es_contribuyente_especial),
  }));
  const sg = (d) => (d.estado === 'anulada' ? 0 : d.tipo_documento === 'nota_credito' ? -1 : 1);
  const debitos = redondear2(ventas.reduce((a, v) => a + sg(v) * v.monto_iva, 0));
  const retMes = redondear2(ventas.reduce((a, v) => a + sg(v) * v.iva_retenido, 0));
  const retIslrMes = redondear2(ventas.reduce((a, v) => a + sg(v) * v.islr_retenido, 0));
  const ingBrutos = redondear2(ventas.reduce((a, v) => a + sg(v) * (v.base_imponible + v.ventas_exentas), 0));
  const creditos = redondear2(compras.reduce((a, c) => a + sg(c) * c.monto_iva_credito, 0));
  const gDeduc = redondear2(compras.reduce((a, c) => a + (c.deducible_islr ? sg(c) * (c.base_imponible + c.compras_exentas) : 0), 0));
  const igtfMes = redondear2(compras.reduce((a, c) => a + sg(c) * c.igtf_pagado, 0));
  const islrTerc = redondear2(compras.reduce((a, c) => a + sg(c) * c.islr_retenido_tercero, 0));
  const decl = DEMO_DECLS[per] ?? null;
  const excAnt = Number(decl?.excedente_credito_anterior ?? 0);
  const retAnt = Number(decl?.retenciones_iva_anteriores ?? 0);
  const cuota = Math.max(0, redondear2(debitos - (creditos + excAnt)));
  const excCredSig = Math.max(0, redondear2((creditos + excAnt) - debitos));
  const ivaPagar = Math.max(0, redondear2(cuota - (retMes + retAnt)));
  const excRetSig = Math.max(0, redondear2((retMes + retAnt) - cuota));
  const muni = redondear2(Math.max(0, ingBrutos) * (DEMO_CFG.alicuota_municipal / 100));
  const provIslr = Math.max(0, redondear2(Math.max(0, ingBrutos - gDeduc) * (DEMO_CFG.porcentaje_reserva_islr / 100) - retIslrMes));
  const cajaEntr = redondear2(ventas.reduce((a, v) => a + sg(v) * (v.total_ventas_con_iva - v.iva_retenido - v.islr_retenido), 0));
  const cajaSal = redondear2(compras.reduce((a, c) => a + sg(c) * (c.total_compras_con_iva + c.igtf_pagado - c.islr_retenido_tercero), 0));
  return {
    periodo: per,
    anio,
    config: { ...DEMO_CFG },
    resumen_mes: {
      ventas_total_con_iva: redondear2(ventas.reduce((a, v) => a + sg(v) * v.total_ventas_con_iva, 0)),
      ventas_exentas: redondear2(ventas.reduce((a, v) => a + sg(v) * v.ventas_exentas, 0)),
      ventas_base_imponible: redondear2(ventas.reduce((a, v) => a + sg(v) * v.base_imponible, 0)),
      ingresos_brutos_mes: ingBrutos,
      debitos_fiscales_iva: debitos,
      retenciones_iva_periodo: retMes,
      retenciones_islr_recibidas: retIslrMes,
      compras_total_con_iva: redondear2(compras.reduce((a, c) => a + sg(c) * c.total_compras_con_iva, 0)),
      compras_exentas: redondear2(compras.reduce((a, c) => a + sg(c) * c.compras_exentas, 0)),
      compras_base_imponible: redondear2(compras.reduce((a, c) => a + sg(c) * c.base_imponible, 0)),
      creditos_fiscales_iva: creditos,
      gastos_deducibles_mes: gDeduc,
      igtf_pagado_mes: igtfMes,
      islr_retenido_terceros_mes: islrTerc,
      islr_retenido_terceros_pendiente: redondear2(compras.reduce((a, c) => a + (!c.islr_enterado ? sg(c) * c.islr_retenido_tercero : 0), 0)),
      excedente_credito_anterior: excAnt,
      retenciones_iva_anteriores: retAnt,
      cuota_tributaria_iva: cuota,
      iva_a_pagar: ivaPagar,
      excedente_credito_siguiente: excCredSig,
      excedente_retenciones_siguiente: excRetSig,
      impuesto_municipal_estimado: muni,
      provision_islr_mes: provIslr,
      caja_entradas_reales: cajaEntr,
      caja_salidas_reales: cajaSal,
      saldo_libre_caja_mes: redondear2(cajaEntr - cajaSal - ivaPagar - muni - islrTerc - provIslr),
    },
    proyeccion_islr: {
      anio,
      ingresos_brutos_anuales: ingBrutos,
      gastos_deducibles_anuales: gDeduc,
      igtf_no_deducible_anual: igtfMes,
      enriquecimiento_neto: Math.max(0, redondear2(ingBrutos - gDeduc)),
      porcentaje_reserva: DEMO_CFG.porcentaje_reserva_islr,
      reserva_islr_bruta: redondear2(Math.max(0, ingBrutos - gDeduc) * (DEMO_CFG.porcentaje_reserva_islr / 100)),
      retenciones_islr_recibidas_anual: retIslrMes,
      islr_neto_proyectado: provIslr,
    },
    declaracion: decl,
    ventas,
    compras,
    terceros: DEMO_TERCEROS.map((t) => ({ ...t })),
    declaraciones_historial: Object.values(DEMO_DECLS),
  };
}

// ── RPCs Supabase ────────────────────────────────────────────────────────────────────────────────────────────

export async function cargarPanelFiscal(periodo) {
  if (DEMO) return construirDemoResumen(periodo);
  const { data, error } = await supabaseR4.rpc('fiscal_resumen_periodo', { p_periodo: periodo || null });
  if (error) throw error;
  return data;
}

export async function guardarConfigFiscal(datos) {
  if (DEMO) {
    DEMO_CFG = { ...DEMO_CFG, ...datos };
    return DEMO_CFG;
  }
  const { data, error } = await supabaseR4.rpc('fiscal_guardar_config', { p_datos: datos });
  if (error) throw error;
  return data;
}

export async function guardarTerceroFiscal(id, datos) {
  if (DEMO) {
    const obj = { ...datos, rif: normalizarRif(datos.rif) };
    if (id) {
      DEMO_TERCEROS = DEMO_TERCEROS.map((t) => (t.id === id ? { ...t, ...obj } : t));
      return id;
    }
    const nid = `tf-${Date.now()}`;
    DEMO_TERCEROS.push({ id: nid, ...obj });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('fiscal_guardar_tercero', { p_id: id ?? null, p_datos: datos });
  if (error) throw error;
  return data;
}

export async function borrarTerceroFiscal(id) {
  if (DEMO) {
    DEMO_TERCEROS = DEMO_TERCEROS.filter((t) => t.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('fiscal_borrar_tercero', { p_id: id });
  if (error) throw error;
}

export async function guardarVentaFiscal(id, datos) {
  if (DEMO) {
    if (id) {
      DEMO_VENTAS = DEMO_VENTAS.map((v) => (v.id === id ? { ...v, ...datos } : v));
      return id;
    }
    const nid = `lv-${Date.now()}`;
    DEMO_VENTAS.push({ id: nid, ...datos });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('fiscal_guardar_venta', { p_id: id ?? null, p_datos: datos });
  if (error) throw error;
  return data;
}

export async function borrarVentaFiscal(id) {
  if (DEMO) {
    DEMO_VENTAS = DEMO_VENTAS.filter((v) => v.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('fiscal_borrar_venta', { p_id: id });
  if (error) throw error;
}

export async function guardarCompraFiscal(id, datos) {
  if (DEMO) {
    if (id) {
      DEMO_COMPRAS = DEMO_COMPRAS.map((c) => (c.id === id ? { ...c, ...datos } : c));
      return id;
    }
    const nid = `lc-${Date.now()}`;
    DEMO_COMPRAS.push({ id: nid, ...datos });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('fiscal_guardar_compra', { p_id: id ?? null, p_datos: datos });
  if (error) throw error;
  return data;
}

export async function borrarCompraFiscal(id) {
  if (DEMO) {
    DEMO_COMPRAS = DEMO_COMPRAS.filter((c) => c.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('fiscal_borrar_compra', { p_id: id });
  if (error) throw error;
}

export async function guardarDeclaracionFiscal(periodo, datos) {
  if (DEMO) {
    DEMO_DECLS[periodo] = { periodo_fiscal: periodo, ...datos };
    return DEMO_DECLS[periodo];
  }
  const { data, error } = await supabaseR4.rpc('fiscal_guardar_declaracion', {
    p_periodo: periodo,
    p_datos: datos,
  });
  if (error) throw error;
  return data;
}

// ── Exportadores SENIAT (CSV compatible Excel UTF-8 BOM + Impresión/PDF oficial sin blur Quartz) ─────────────

function escCsv(val) {
  const s = String(val ?? '');
  if (/[;"\n\r,]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function descargarCsv(nombreArchivo, filas) {
  const bom = '\uFEFF';
  const contenido = bom + filas.map((f) => f.map(escCsv).join(';')).join('\r\n');
  const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const numCsv = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');

export function exportarLibroVentasCSV(datos) {
  const cfg = datos?.config ?? {};
  const res = datos?.resumen_mes ?? {};
  const ventas = datos?.ventas ?? [];
  const filas = [
    ['LIBRO DE VENTAS — SENIAT (VENEZUELA)'],
    ['Contribuyente:', cfg.razon_social || 'WEB BONDING, C.A.', 'RIF:', cfg.rif || 'J-50804362-6'],
    ['Domicilio Fiscal:', cfg.domicilio_fiscal || '', 'Período Fiscal:', `${datos?.periodo} (${nombrePeriodo(datos?.periodo)})`],
    [],
    [
      'N° Oper.', 'Fecha Emisión', 'RIF', 'Nombre o Razón Social', 'Tipo Doc.', 'Estado',
      'N° Documento', 'N° Control', 'Doc. Afectado', 'Total Ventas con IVA (Bs.)',
      'Ventas Exentas (Bs.)', 'Base Imponible (Bs.)', '% IVA', 'Impuesto IVA / Débito Fiscal (Bs.)',
      'IVA Retenido por Comprador (Bs.)', 'N° Comprobante Retención', 'Fecha Comprobante', 'ISLR Retenido (Bs.)',
    ],
  ];

  ventas.forEach((v, idx) => {
    const an = v.estado === 'anulada';
    const sg = an ? 0 : v.tipo_documento === 'nota_credito' ? -1 : 1;
    const tipoTxt = an ? 'ANULADA' : (TIPOS_DOC.find((x) => x.k === v.tipo_documento)?.corto ?? v.tipo_documento);
    filas.push([
      idx + 1,
      fmtFechaVe(v.fecha_emision),
      an ? '—' : (v.tercero_rif || '—'),
      an ? 'ANULADA' : (v.tercero_nombre || '—'),
      tipoTxt,
      an ? 'ANULADA' : 'ACTIVA',
      v.numero_documento,
      v.numero_control,
      v.documento_afectado || '',
      numCsv(sg * (Number(v.total_ventas_con_iva) || 0)),
      numCsv(sg * (Number(v.ventas_exentas) || 0)),
      numCsv(sg * (Number(v.base_imponible) || 0)),
      an ? '0,00' : numCsv(v.porcentaje_iva),
      numCsv(sg * (Number(v.monto_iva) || 0)),
      numCsv(sg * (Number(v.iva_retenido) || 0)),
      v.numero_comprobante_retencion || '',
      v.fecha_comprobante_retencion ? fmtFechaVe(v.fecha_comprobante_retencion) : '',
      numCsv(sg * (Number(v.islr_retenido) || 0)),
    ]);
  });

  filas.push([
    '', '', '', 'TOTALES DEL PERÍODO', '', '', '', '', '',
    numCsv(res.ventas_total_con_iva),
    numCsv(res.ventas_exentas),
    numCsv(res.ventas_base_imponible),
    '',
    numCsv(res.debitos_fiscales_iva),
    numCsv(res.retenciones_iva_periodo),
    '', '',
    numCsv(res.retenciones_islr_recibidas),
  ]);
  filas.push([]);
  filas.push(['RESUMEN DEL PERÍODO', 'Monto (Bs.)']);
  filas.push(['Total Ingresos Brutos sin IVA (Base Municipal SEMAT)', numCsv(res.ingresos_brutos_mes)]);
  filas.push(['Débitos Fiscales IVA (16%)', numCsv(res.debitos_fiscales_iva)]);
  filas.push(['IVA Retenido por Contribuyentes Especiales', numCsv(res.retenciones_iva_periodo)]);
  filas.push([`Impuesto Municipal Estimado Iribarren (${cfg.alicuota_municipal ?? 1.5}%)`, numCsv(res.impuesto_municipal_estimado)]);

  descargarCsv(`Libro_Ventas_${cfg.rif || 'J-50804362-6'}_${datos?.periodo}.csv`, filas);
}

export function exportarLibroComprasCSV(datos) {
  const cfg = datos?.config ?? {};
  const res = datos?.resumen_mes ?? {};
  const compras = datos?.compras ?? [];
  const filas = [
    ['LIBRO DE COMPRAS — SENIAT (VENEZUELA)'],
    ['Contribuyente:', cfg.razon_social || 'WEB BONDING, C.A.', 'RIF:', cfg.rif || 'J-50804362-6'],
    ['Domicilio Fiscal:', cfg.domicilio_fiscal || '', 'Período Fiscal:', `${datos?.periodo} (${nombrePeriodo(datos?.periodo)})`],
    [],
    [
      'N° Oper.', 'Fecha Emisión', 'RIF Proveedor', 'Nombre o Razón Social', 'Tipo Doc.',
      'N° Documento', 'N° Control', 'Doc. Afectado', 'Concepto', 'Deducible ISLR',
      'Total Compras con IVA (Bs.)', 'Compras Exentas (Bs.)', 'Base Imponible (Bs.)',
      '% IVA', 'IVA Crédito Fiscal (Bs.)', 'IGTF Pagado 3% (Bs.)', 'ISLR Retenido a Tercero (Bs.)',
    ],
  ];

  compras.forEach((c, idx) => {
    const sg = c.tipo_documento === 'nota_credito' ? -1 : 1;
    const tipoTxt = TIPOS_DOC.find((x) => x.k === c.tipo_documento)?.corto ?? c.tipo_documento;
    filas.push([
      idx + 1,
      fmtFechaVe(c.fecha_emision),
      c.tercero_rif || '—',
      c.tercero_nombre || '—',
      tipoTxt,
      c.numero_documento,
      c.numero_control,
      c.documento_afectado || '',
      c.concepto_gasto || '',
      c.deducible_islr ? 'SÍ' : 'NO',
      numCsv(sg * (Number(c.total_compras_con_iva) || 0)),
      numCsv(sg * (Number(c.compras_exentas) || 0)),
      numCsv(sg * (Number(c.base_imponible) || 0)),
      numCsv(c.porcentaje_iva),
      numCsv(sg * (Number(c.monto_iva_credito) || 0)),
      numCsv(sg * (Number(c.igtf_pagado) || 0)),
      numCsv(sg * (Number(c.islr_retenido_tercero) || 0)),
    ]);
  });

  filas.push([
    '', '', '', 'TOTALES DEL PERÍODO', '', '', '', '', '', '',
    numCsv(res.compras_total_con_iva),
    numCsv(res.compras_exentas),
    numCsv(res.compras_base_imponible),
    '',
    numCsv(res.creditos_fiscales_iva),
    numCsv(res.igtf_pagado_mes),
    numCsv(res.islr_retenido_terceros_mes),
  ]);

  descargarCsv(`Libro_Compras_${cfg.rif || 'J-50804362-6'}_${datos?.periodo}.csv`, filas);
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

export function imprimirReporteSENIAT(tipo, datos) {
  const cfg = datos?.config ?? {};
  const res = datos?.resumen_mes ?? {};
  const islr = datos?.proyeccion_islr ?? {};
  const decl = datos?.declaracion ?? {};
  const ventas = datos?.ventas ?? [];
  const compras = datos?.compras ?? [];
  const venc = vencimientosPeriodo(datos?.periodo);
  const horizontal = tipo === 'ventas' || tipo === 'compras';

  let cuerpo = '';
  if (tipo === 'ventas') {
    const filas = ventas.map((v, i) => {
      const an = v.estado === 'anulada';
      const sg = an ? 0 : v.tipo_documento === 'nota_credito' ? -1 : 1;
      const tipoTxt = an ? 'ANULADA' : (TIPOS_DOC.find((x) => x.k === v.tipo_documento)?.corto ?? v.tipo_documento);
      return `<tr class="${an ? 'anulada' : ''}">
        <td class="c">${i + 1}</td>
        <td class="c">${escHtml(fmtFechaVe(v.fecha_emision))}</td>
        <td class="c">${an ? '—' : escHtml(v.tercero_rif || '—')}</td>
        <td>${an ? '<strong>ANULADA</strong>' : escHtml(v.tercero_nombre || '—')}</td>
        <td class="c">${escHtml(tipoTxt)}</td>
        <td class="c">${escHtml(v.numero_documento)}</td>
        <td class="c">${escHtml(v.numero_control)}</td>
        <td class="c">${escHtml(v.documento_afectado || '—')}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(v.total_ventas_con_iva) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(v.ventas_exentas) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(v.base_imponible) || 0))}</td>
        <td class="c">${an ? '0%' : `${Number(v.porcentaje_iva || 16)}%`}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(v.monto_iva) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(v.iva_retenido) || 0))}</td>
        <td class="c">${escHtml(v.numero_comprobante_retencion || '—')}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="15" class="c">Sin operaciones registradas en este período.</td></tr>';

    cuerpo = `
      <h2>LIBRO DE VENTAS — PERÍODO ${escHtml(nombrePeriodo(datos?.periodo).toUpperCase())}</h2>
      <table>
        <thead><tr>
          <th>N°</th><th>Fecha</th><th>RIF</th><th>Cliente / Razón Social</th><th>Tipo</th>
          <th>N° Doc.</th><th>N° Control</th><th>Afectado</th><th>Total c/IVA</th>
          <th>Exentas</th><th>Base Imp.</th><th>%</th><th>IVA Débito</th><th>IVA Ret.</th><th>Comprobante Ret.</th>
        </tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr>
          <th colspan="8" class="r">TOTALES DEL PERÍODO (Bs.)</th>
          <th class="r">${formatearNumeroVe(res.ventas_total_con_iva)}</th>
          <th class="r">${formatearNumeroVe(res.ventas_exentas)}</th>
          <th class="r">${formatearNumeroVe(res.ventas_base_imponible)}</th>
          <th></th>
          <th class="r">${formatearNumeroVe(res.debitos_fiscales_iva)}</th>
          <th class="r">${formatearNumeroVe(res.retenciones_iva_periodo)}</th>
          <th></th>
        </tr></tfoot>
      </table>`;
  } else if (tipo === 'compras') {
    const filas = compras.map((c, i) => {
      const sg = c.tipo_documento === 'nota_credito' ? -1 : 1;
      const tipoTxt = TIPOS_DOC.find((x) => x.k === c.tipo_documento)?.corto ?? c.tipo_documento;
      return `<tr>
        <td class="c">${i + 1}</td>
        <td class="c">${escHtml(fmtFechaVe(c.fecha_emision))}</td>
        <td class="c">${escHtml(c.tercero_rif || '—')}</td>
        <td>${escHtml(c.tercero_nombre || '—')}</td>
        <td class="c">${escHtml(tipoTxt)}</td>
        <td class="c">${escHtml(c.numero_documento)}</td>
        <td class="c">${escHtml(c.numero_control)}</td>
        <td>${escHtml(c.concepto_gasto || '—')}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.total_compras_con_iva) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.compras_exentas) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.base_imponible) || 0))}</td>
        <td class="c">${Number(c.porcentaje_iva || 16)}%</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.monto_iva_credito) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.igtf_pagado) || 0))}</td>
        <td class="r">${formatearNumeroVe(sg * (Number(c.islr_retenido_tercero) || 0))}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="15" class="c">Sin compras registradas en este período.</td></tr>';

    cuerpo = `
      <h2>LIBRO DE COMPRAS — PERÍODO ${escHtml(nombrePeriodo(datos?.periodo).toUpperCase())}</h2>
      <table>
        <thead><tr>
          <th>N°</th><th>Fecha</th><th>RIF</th><th>Proveedor / Razón Social</th><th>Tipo</th>
          <th>N° Doc.</th><th>N° Control</th><th>Concepto</th><th>Total c/IVA</th>
          <th>Exentas</th><th>Base Imp.</th><th>%</th><th>IVA Crédito</th><th>IGTF 3%</th><th>Ret. ISLR</th>
        </tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr>
          <th colspan="8" class="r">TOTALES DEL PERÍODO (Bs.)</th>
          <th class="r">${formatearNumeroVe(res.compras_total_con_iva)}</th>
          <th class="r">${formatearNumeroVe(res.compras_exentas)}</th>
          <th class="r">${formatearNumeroVe(res.compras_base_imponible)}</th>
          <th></th>
          <th class="r">${formatearNumeroVe(res.creditos_fiscales_iva)}</th>
          <th class="r">${formatearNumeroVe(res.igtf_pagado_mes)}</th>
          <th class="r">${formatearNumeroVe(res.islr_retenido_terceros_mes)}</th>
        </tr></tfoot>
      </table>`;
  } else {
    cuerpo = `
      <h2>RESUMEN DE DECLARACIÓN MENSUAL — ${escHtml(nombrePeriodo(datos?.periodo).toUpperCase())}</h2>
      <div class="grid">
        <div class="box">
          <h3>1. Declaración de IVA (SENIAT — Forma 30)</h3>
          <table>
            <tbody>
              <tr><td>Débitos Fiscales del Período (Ventas 16%)</td><td class="r">${fmtVes(res.debitos_fiscales_iva)}</td></tr>
              <tr><td>(−) Créditos Fiscales del Período (Compras 16%)</td><td class="r">${fmtVes(res.creditos_fiscales_iva)}</td></tr>
              <tr><td>(−) Excedente de Crédito Fiscal Mes Anterior</td><td class="r">${fmtVes(res.excedente_credito_anterior)}</td></tr>
              <tr><td><strong>Cuota Tributaria del Período</strong></td><td class="r"><strong>${fmtVes(res.cuota_tributaria_iva)}</strong></td></tr>
              <tr><td>(−) Retenciones de IVA del Período (Clientes Especiales)</td><td class="r">${fmtVes(res.retenciones_iva_periodo)}</td></tr>
              <tr><td>(−) Retenciones de IVA Acumuladas Meses Anteriores</td><td class="r">${fmtVes(res.retenciones_iva_anteriores)}</td></tr>
              <tr class="dest"><td><strong>TOTAL IVA A PAGAR SENIAT (vence ${escHtml(venc.ivaSeniat)})</strong></td><td class="r"><strong>${fmtVes(res.iva_a_pagar)}</strong></td></tr>
              <tr><td>Excedente de Crédito Fiscal para Mes Siguiente</td><td class="r">${fmtVes(res.excedente_credito_siguiente)}</td></tr>
              <tr><td>Excedente de Retenciones IVA para Mes Siguiente</td><td class="r">${fmtVes(res.excedente_retenciones_siguiente)}</td></tr>
            </tbody>
          </table>
          <p class="meta">Estado SENIAT: <strong>${escHtml((decl.estado_declaracion_seniat || 'pendiente').toUpperCase())}</strong>${decl.numero_planilla_seniat ? ` · Planilla: ${escHtml(decl.numero_planilla_seniat)}` : ''}</p>
        </div>
        <div class="box">
          <h3>2. Alcaldía Iribarren (SEMAT) y Retenciones ISLR</h3>
          <table>
            <tbody>
              <tr><td>Ingresos Brutos del Mes (sin IVA)</td><td class="r">${fmtVes(res.ingresos_brutos_mes)}</td></tr>
              <tr><td>Alícuota Municipal Aplicada</td><td class="r">${formatearNumeroVe(cfg.alicuota_municipal ?? 1.5, 2)}%</td></tr>
              <tr class="dest"><td><strong>IMPUESTO MUNICIPAL SEMAT (vence ${escHtml(venc.municipalSemat)})</strong></td><td class="r"><strong>${fmtVes(res.impuesto_municipal_estimado)}</strong></td></tr>
              <tr><td>Retenciones ISLR efectuadas a terceros (vence ${escHtml(venc.islrRetencionesTerceros)})</td><td class="r">${fmtVes(res.islr_retenido_terceros_mes)}</td></tr>
              <tr><td>IGTF 3% Pagado en Compras (Gasto contable no deducible ISLR)</td><td class="r">${fmtVes(res.igtf_pagado_mes)}</td></tr>
            </tbody>
          </table>
          <h3 style="margin-top:14px">3. Proyección ISLR Anual (${escHtml(islr.anio)}) y Caja Libre</h3>
          <table>
            <tbody>
              <tr><td>Ingresos Brutos Acumulados ${escHtml(islr.anio)}</td><td class="r">${fmtVes(islr.ingresos_brutos_anuales)}</td></tr>
              <tr><td>(−) Costos y Gastos Deducibles Acumulados</td><td class="r">${fmtVes(islr.gastos_deducibles_anuales)}</td></tr>
              <tr><td>Enriquecimiento Neto Proyectado</td><td class="r">${fmtVes(islr.enriquecimiento_neto)}</td></tr>
              <tr><td>Reserva ISLR (${formatearNumeroVe(islr.porcentaje_reserva ?? 15, 1)}%) menos Retenciones (${fmtVes(islr.retenciones_islr_recibidas_anual)})</td><td class="r"><strong>${fmtVes(islr.islr_neto_proyectado)}</strong></td></tr>
              <tr class="dest"><td><strong>SALDO LIBRE REAL EN CAJA DEL MES</strong></td><td class="r"><strong>${fmtVes(res.saldo_libre_caja_mes)}</strong></td></tr>
            </tbody>
          </table>
        </div>
      </div>`;
  }

  const html = `<!doctype html>
  <html lang="es-VE"><head><meta charset="utf-8"><title>${escHtml(cfg.razon_social)} — ${escHtml(tipo.toUpperCase())} ${escHtml(datos?.periodo)}</title>
  <style>
    @page { size: A4 ${horizontal ? 'landscape' : 'portrait'}; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0E0E11; margin: 0; font-size: ${horizontal ? '10px' : '11.5px'}; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0E0E11; padding-bottom: 8px; margin-bottom: 12px; }
    .head h1 { margin: 0; font-size: 16px; letter-spacing: -.02em; }
    .head p { margin: 2px 0 0; color: #4B5563; font-size: 10px; }
    .tag { display: inline-block; padding: 3px 8px; border: 1px solid #2E37FF; border-radius: 4px; color: #2E37FF; font-weight: 700; font-size: 10px; }
    h2 { margin: 0 0 10px; font-size: 13px; color: #0E0E11; }
    h3 { margin: 0 0 6px; font-size: 11.5px; color: #2E37FF; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    th, td { border: 1px solid #D1D5DB; padding: 4px 6px; vertical-align: middle; }
    thead th { background: #0E0E11; color: #F3EFE6; font-weight: 700; text-align: center; }
    tfoot th { background: #F3EFE6; color: #0E0E11; font-weight: 700; }
    tr.anulada td { color: #9CA3AF; background: #F9FAFB; }
    tr.dest td { background: #EEF0FF; }
    .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .c { text-align: center; white-space: nowrap; }
    .grid { display: grid; grid-template-columns: 1fr; gap: 14px; }
    .box { border: 1px solid #D1D5DB; border-radius: 6px; padding: 10px; }
    .meta { margin: 6px 0 0; font-size: 10px; color: #4B5563; }
    .foot { margin-top: 14px; border-top: 1px solid #D1D5DB; padding-top: 6px; display: flex; justify-content: space-between; font-size: 9.5px; color: #6B7280; }
  </style></head><body>
    <div class="head">
      <div>
        <h1>${escHtml(cfg.razon_social || 'WEB BONDING, C.A.')}</h1>
        <p><strong>RIF:</strong> ${escHtml(cfg.rif || 'J-50804362-6')} · <strong>Clasificación:</strong> Contribuyente ${escHtml(cfg.tipo_contribuyente || 'ORDINARIO')} del IVA</p>
        <p>${escHtml(cfg.domicilio_fiscal || '')}</p>
      </div>
      <div style="text-align:right">
        <span class="tag">${escHtml(cfg.municipio_tributario || 'Municipio Iribarren — SEMAT')}</span>
        <p>Emitido: ${escHtml(new Date().toLocaleDateString('es-VE'))}</p>
      </div>
    </div>
    ${cuerpo}
    <div class="foot">
      <span>Generado desde Panel Fiscal · webbonding.net</span>
      <span>Moneda funcional: Bolívares (VES)${Number(cfg.tasa_bcv_referencia) > 0 ? ` · Tasa BCV ref.: Bs. ${formatearNumeroVe(cfg.tasa_bcv_referencia, 4)}/US$` : ''}</span>
    </div>
  </body></html>`;

  const w = window.open('', '_blank', 'width=1120,height=780');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}
