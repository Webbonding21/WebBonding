// Lógica de Tesorería y Finanzas (Separación estricta USDT vs US$ BCV) — WEB BONDING, C.A.
// Conecta con las RPCs de supabase/finanzas.sql, incluye modo ?demo completo en memoria,
// consulta en vivo de tasas Venezuela (BCV + Paralelo/USDT), exportador CSV y reporte corporativo PDF (Quartz-safe).
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';
import {
  redondear2,
  formatearNumeroVe,
  fmtFechaVe,
  hoyYmdVe,
} from './fiscal';

export { redondear2, formatearNumeroVe, fmtFechaVe, hoyYmdVe };

export const MONEDAS = [
  { k: 'USDT', t: 'USDT (Real)', corto: 'USDT', prefijo: 'USDT' },
  { k: 'BCV', t: 'US$ BCV (Bolívares)', corto: 'US$ BCV', prefijo: 'US$ BCV' },
];

export const MONEDAS_PROYECTO = [
  ...MONEDAS,
  { k: 'MIX', t: 'Mixto (USDT + BCV)', corto: 'MIX', prefijo: 'US$' },
];

export const ESTADOS_PROYECTO = [
  { k: 'activo', t: 'Activo', tono: 'verde' },
  { k: 'cerrado', t: 'Cerrado', tono: 'neutro' },
  { k: 'pausado', t: 'Pausado', tono: 'ambar' },
];

export const TIPOS_MOV = [
  { k: 'cobro_proyecto', t: 'Cobro de proyecto', signo: 1, grupo: 'entrada' },
  { k: 'cobro_recurrente', t: 'Cobro recurrente', signo: 1, grupo: 'entrada' },
  { k: 'ajuste', t: 'Ingreso / Ajuste (+)', signo: 1, grupo: 'entrada' },
  { k: 'gasto_estructura', t: 'Gasto de estructura', signo: -1, grupo: 'salida' },
  { k: 'gasto_variable', t: 'Gasto variable / IVA', signo: -1, grupo: 'salida' },
  { k: 'pago_deuda', t: 'Abono / Pago de deuda', signo: -1, grupo: 'salida' },
  { k: 'retiro', t: 'Retiro / Distribución', signo: -1, grupo: 'salida' },
];

export const ESTADOS_REC = [
  { k: 'activo_empresa', t: 'Activo (Empresa)', tono: 'verde' },
  { k: 'por_activar', t: 'Por activar al entregar', tono: 'azul' },
  { k: 'personal_williams', t: 'Personal Williams (aparte)', tono: 'ambar' },
  { k: 'ninguno', t: 'Sin mensualidad', tono: 'neutro' },
];

export const PRIORIDADES_DEUDA = [
  { k: 'alta', t: 'Alta (#1)', tono: 'rojo' },
  { k: 'media', t: 'Media', tono: 'ambar' },
  { k: 'baja', t: 'Baja', tono: 'neutro' },
];

// ── Formateadores específicos de doble moneda ───────────────────────────────────────────────────────────────

export const fmtUsdt = (n) => `${formatearNumeroVe(n, 2)} USDT`;
export const fmtBcv = (n) => `US$ ${formatearNumeroVe(n, 2)} BCV`;
export const fmtEqUsdt = (n) => `${formatearNumeroVe(n, 2)} eq. USDT`;
export const fmtMoneda = (n, moneda) => {
  if (moneda === 'BCV') return fmtBcv(n);
  if (moneda === 'MIX') return `US$ ${formatearNumeroVe(n, 2)}`;
  return fmtUsdt(n);
};
export const fmtSignoUsdt = (n) => {
  const num = Number(n) || 0;
  const sg = num > 0 ? '+' : num < 0 ? '−' : '';
  return `${sg}${formatearNumeroVe(Math.abs(num), 2)} USDT`;
};
export const fmtSignoBcv = (n) => {
  const num = Number(n) || 0;
  const sg = num > 0 ? '+' : num < 0 ? '−' : '';
  return `${sg}${formatearNumeroVe(Math.abs(num), 2)} BCV`;
};

function diasEntreYmd(aYmd, bYmd) {
  if (!aYmd || !bYmd) return 999;
  const a = new Date(`${String(aYmd).slice(0, 10)}T12:00:00`);
  const b = new Date(`${String(bYmd).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 999;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

// ── Consulta de tasas en vivo (BCV Oficial + Paralelo / referencia USDT) ────────────────────────────────────

export async function obtenerTasasVe() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const [rOf, rPar] = await Promise.all([
      fetch('https://ve.dolarapi.com/v1/dolares/oficial', { signal: ctrl.signal }),
      fetch('https://ve.dolarapi.com/v1/dolares/paralelo', { signal: ctrl.signal }).catch(() => null),
    ]);
    if (!rOf.ok) throw new Error(`Error al consultar BCV (HTTP ${rOf.status})`);
    const jOf = await rOf.json();
    const bcv = Number(jOf?.promedio ?? jOf?.venta ?? jOf?.compra ?? 0);
    if (!bcv || Number.isNaN(bcv)) throw new Error('Tasa BCV no disponible');

    let usdt = null;
    if (rPar && rPar.ok) {
      const jPar = await rPar.json();
      const valPar = Number(jPar?.promedio ?? jPar?.venta ?? jPar?.compra ?? 0);
      if (valPar > 0 && !Number.isNaN(valPar)) {
        usdt = Math.round(valPar * 100) / 100;
      }
    }
    return {
      tasa_bcv: Math.round(bcv * 10000) / 10000,
      tasa_usdt: usdt,
      fecha: jOf?.fechaActualizacion || new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── Semilla inicial en memoria (?demo) — Idéntica al corte auditado 09/12/2026 ──────────────────────────────

let DEMO_FIN_CFG = {
  id: 'cfg-demo-1',
  tasa_bcv: 937.3539,
  tasa_usdt: 1096.0,
  estructura_min: 400.0,
  estructura_max: 450.0,
  estructura_base: 425.0,
  estructura_meses_corte: 2,
  corte_anterior_fecha: '2026-09-29',
  corte_anterior_disponible_usdt: 250.0,
  corte_anterior_cobros: 5701.06,
  corte_anterior_salidas: 5451.06,
  efectivo_real_usdt: 186.43,
  efectivo_real_bcv: 67.97,
  gastos_previos: [
    { categoria: 'Administrativos', detalle: 'Registro, RIF, cuentas, envíos', monto: 1129.74 },
    { categoria: 'Publicidad', detalle: 'Flyers, chupetas, camisas, videos, salón', monto: 1600.2 },
    { categoria: 'Sistema operativo', detalle: 'Zinli, Render, AppFlow, Claude', monto: 791.02 },
    { categoria: 'Aporte de socios', detalle: 'Inversión inicial al 20/09/2025', monto: 550.0 },
  ],
  notas_generales: 'Corte base actualizado al 09/12/2026 con separación estricta USDT vs US$ BCV.',
  updated_at: '2026-12-09T12:00:00-04:00',
};

let DEMO_FIN_PROYS = [
  {
    id: 'p-viago',
    codigo: 'viago',
    nombre: 'ViaGO',
    cliente: 'Alexis Suárez y Rena Odreman',
    moneda: 'USDT',
    estado: 'activo',
    monto_contratado: 1437.53,
    cuotas_totales: 4,
    cuotas_pagadas: 2,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 33.15,
    recurrente_monto_max: 33.15,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'por_activar',
    recurrente_potencial: 33.15,
    nota_fiscal: null,
    notas: 'Contrato WB-VGO-DES-001 · Monto fijo en USDT sin IVA (40/20/20/20). Restan 2 cuotas de 287,51 y 287,50 USDT.',
    orden: 10,
  },
  {
    id: 'p-tergonpro',
    codigo: 'tergonpro',
    nombre: 'Tergonpro',
    cliente: 'Giovanny Martínez',
    moneda: 'USDT',
    estado: 'activo',
    monto_contratado: 772.25,
    cuotas_totales: 2,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 54.9,
    recurrente_monto_max: 84.9,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'por_activar',
    recurrente_potencial: 84.9,
    nota_fiscal: null,
    notas: 'Opción 2 Nativa sin IVA en USDT por Binance (50/50 · base US$ 900,86 BCV). Resta 386,12 USDT contra entrega.',
    orden: 20,
  },
  {
    id: 'p-label',
    codigo: 'label',
    nombre: 'Label Construcciones',
    cliente: 'Construcciones y Mantenimientos Label, C.A.',
    moneda: 'BCV',
    estado: 'activo',
    monto_contratado: 944.44,
    cuotas_totales: 3,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 80.0,
    recurrente_monto_max: 80.0,
    recurrente_moneda: 'BCV',
    recurrente_estado: 'por_activar',
    recurrente_potencial: 80.0,
    nota_fiscal: 'Contribuyente Especial · Saldo a favor de Label por retenciones Fact. 000009 (IVA 75% Bs. 36.593,20 + ISLR 2% Bs. 6.098,87 = Bs. 42.692,07 ≈ 45,55 BCV) acreditable a la 2.ª cuota.',
    notas: 'Contrato WB-LBL-2026-001 · 3 cuotas 40/40/20 con IVA en bolívares BCV.',
    orden: 30,
  },
  {
    id: 'p-setpoint',
    codigo: 'setpoint',
    nombre: 'Set Point Beach Club',
    cliente: 'Set Point Beach Club, C.A.',
    moneda: 'BCV',
    estado: 'activo',
    monto_contratado: 824.9,
    cuotas_totales: 3,
    cuotas_pagadas: 2,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 33.41,
    recurrente_monto_max: 33.41,
    recurrente_moneda: 'BCV',
    recurrente_estado: 'por_activar',
    recurrente_potencial: 33.41,
    nota_fiscal: 'Factura 000003 (1.º pago). 3.º pago (20% = 164,98 BCV) vence el 10/12/2026.',
    notas: 'Contrato WB-STP-2026-001 · Convenio 2 (40/40/20 con IVA en bolívares BCV).',
    orden: 40,
  },
  {
    id: 'p-medina',
    codigo: 'medina',
    nombre: 'Ferreperiquito Medina',
    cliente: 'Ferreperiquito Medina, C.A.',
    moneda: 'BCV',
    estado: 'activo',
    monto_contratado: 654.3,
    cuotas_totales: 2,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 0,
    recurrente_monto_max: 0,
    recurrente_moneda: 'BCV',
    recurrente_estado: 'ninguno',
    recurrente_potencial: 0,
    nota_fiscal: 'Factura 000005 (50% = Bs. 303.773,63 el 27/11/2026). Resta 50% (327,15 BCV) contra entrega.',
    notas: 'App web de premios (Opción 1) · Solo bolívares a tasa BCV con factura fiscal.',
    orden: 50,
  },
  {
    id: 'p-sierra',
    codigo: 'carlos-sierra',
    nombre: 'Carlos Sierra (SCDESIGNER)',
    cliente: 'SCDESIGNER, C.A.',
    moneda: 'BCV',
    estado: 'activo',
    monto_contratado: 524.53,
    cuotas_totales: 3,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 29.9,
    recurrente_monto_max: 29.9,
    recurrente_moneda: 'BCV',
    recurrente_estado: 'por_activar',
    recurrente_potencial: 29.9,
    nota_fiscal: 'Factura 000004 (1.º pago 40%). Paga siempre en bolívares a tasa BCV con factura fiscal.',
    notas: 'Tienda online carlossierra.co · 40/40/20. Mensualidad inicia desde el 2.º mes tras publicar.',
    orden: 60,
  },
  {
    id: 'p-miangel',
    codigo: 'mi-angel',
    nombre: 'Mi Ángel App',
    cliente: 'Jesús Gerardo Younes',
    moneda: 'MIX',
    estado: 'cerrado',
    monto_contratado: 2093.98,
    cuotas_totales: 2,
    cuotas_pagadas: 2,
    saldo_condonado: 671.81,
    saldo_pausado: 0,
    recurrente_monto: 33.85,
    recurrente_monto_max: 100.0,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'activo_empresa',
    recurrente_potencial: 100.0,
    nota_fiscal: null,
    notas: 'Cerrado en 1.422,17 cobrados (750 BCV + 672,17 USDT). Saldo anterior de 671,81 no se cobró ni se cobrará (condonado). Mensualidad sube a ~100 USDT con app móvil.',
    orden: 110,
  },
  {
    id: 'p-kakareo',
    codigo: 'kakareo',
    nombre: 'Magric (Kakareo)',
    cliente: 'Magric De Angelis',
    moneda: 'USDT',
    estado: 'cerrado',
    monto_contratado: 1403.78,
    cuotas_totales: 2,
    cuotas_pagadas: 2,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 100.0,
    recurrente_monto_max: 100.0,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'activo_empresa',
    recurrente_potencial: 100.0,
    nota_fiscal: null,
    notas: 'Cerrado el 29/09/2026 (100% pagado; se condonaron 352,28 del presupuesto original de 1.756,06).',
    orden: 120,
  },
  {
    id: 'p-nobu',
    codigo: 'nobu-fit',
    nombre: 'Nobu Fit',
    cliente: 'Carlos Alzuro / Héctor',
    moneda: 'USDT',
    estado: 'cerrado',
    monto_contratado: 1385.0,
    cuotas_totales: 2,
    cuotas_pagadas: 2,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 156.06,
    recurrente_monto_max: 156.06,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'personal_williams',
    recurrente_potencial: 156.06,
    nota_fiscal: null,
    notas: 'Cerrado y pagado completo. Su mensualidad de 156,06 USDT/mes la toma Williams para gastos personales (no entra a caja empresa).',
    orden: 130,
  },
  {
    id: 'p-llegate',
    codigo: 'llegate',
    nombre: 'Llégate',
    cliente: 'Gerardo Torres',
    moneda: 'USDT',
    estado: 'cerrado',
    monto_contratado: 760.0,
    cuotas_totales: 1,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 0,
    recurrente_monto_max: 0,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'ninguno',
    recurrente_potencial: 0,
    nota_fiscal: null,
    notas: 'Se cobraron solo los costos (Zinli). La ganancia de 846 se canjeó por 30% del proyecto.',
    orden: 140,
  },
  {
    id: 'p-domi',
    codigo: 'domi',
    nombre: 'Domi',
    cliente: 'Domi',
    moneda: 'USDT',
    estado: 'pausado',
    monto_contratado: 3650.54,
    cuotas_totales: 4,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 2920.43,
    recurrente_monto: 0,
    recurrente_monto_max: 0,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'ninguno',
    recurrente_potencial: 0,
    nota_fiscal: null,
    notas: 'Cobró inicial del 20% (730,11) en septiembre. Proyecto pausado hasta nuevo aviso; saldo de 2.920,43 retirado de Cuentas por Cobrar activas.',
    orden: 150,
  },
  {
    id: 'p-farmacia',
    codigo: 'farmacia-libertad',
    nombre: 'Farmacia Libertad',
    cliente: 'Carlos Alzuro / Farmacia Libertad',
    moneda: 'USDT',
    estado: 'cerrado',
    monto_contratado: 0,
    cuotas_totales: 1,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 29.5,
    recurrente_monto_max: 29.5,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'activo_empresa',
    recurrente_potencial: 29.5,
    nota_fiscal: null,
    notas: 'Contrato WB-FAR-2026-001 · Desarrollo saldado. Servicio mensual software/tienda en USDT.',
    orden: 160,
  },
  {
    id: 'p-impglobal',
    codigo: 'importacion-global',
    nombre: 'Importación Global',
    cliente: 'Ana Cesar',
    moneda: 'USDT',
    estado: 'cerrado',
    monto_contratado: 0,
    cuotas_totales: 1,
    cuotas_pagadas: 1,
    saldo_condonado: 0,
    saldo_pausado: 0,
    recurrente_monto: 10.0,
    recurrente_monto_max: 10.0,
    recurrente_moneda: 'USDT',
    recurrente_estado: 'activo_empresa',
    recurrente_potencial: 10.0,
    nota_fiscal: null,
    notas: 'Contrato WB-IMP-2026-001 · Desarrollo saldado. Mantenimiento mensual en USDT.',
    orden: 170,
  },
];

let DEMO_FIN_DEUDAS = [
  {
    id: 'd-alejandro',
    codigo: 'alejandro-rodriguez',
    acreedor: 'Alejandro Rodríguez',
    concepto: 'Préstamo de 500,00 US$ BCV con interés del 20% mensual',
    moneda: 'BCV',
    capital_inicial: 500.0,
    saldo_actual: 620.0,
    tasa_interes_mensual: 20.0,
    prioridad: 'alta',
    estado: 'activa',
    notas: 'Prioridad #1 de pago: cancelar directo desde ingresos en bolívares BCV (Set Point, Medina, Carlos Sierra o Label) para frenar el 20% mensual sin perder brecha cambiaria.',
  },
  {
    id: 'd-wilmer',
    codigo: 'wilmer',
    acreedor: 'Wilmer',
    concepto: 'Laptop 820,00 y servicios adelantados 408,00',
    moneda: 'USDT',
    capital_inicial: 1228.0,
    saldo_actual: 1228.0,
    tasa_interes_mensual: 0.0,
    prioridad: 'media',
    estado: 'activa',
    notas: 'Deuda en divisa real (USDT). Cubrir preferiblemente con cartera USDT (ViaGO, Tergonpro y recurrentes).',
  },
  {
    id: 'd-orvid',
    codigo: 'orvid',
    acreedor: 'Orvid',
    concepto: 'Comisión 10% ganancia (Domi 286,55 y Magric 72,38 — corte anterior)',
    moneda: 'USDT',
    capital_inicial: 358.93,
    saldo_actual: 0.0,
    tasa_interes_mensual: 0.0,
    prioridad: 'baja',
    estado: 'saldada',
    notas: 'Sin deuda pendiente: al pausarse Domi no corresponde comisión sobre el saldo no cobrado y Magric quedó cerrado.',
  },
];

let DEMO_FIN_MOVS = [
  { id: 'm-19', fecha: '2026-12-09', tipo: 'retiro', moneda: 'USDT', monto: 96.0, proyecto_id: null, proyecto_nombre: null, deuda_id: null, deuda_acreedor: null, concepto: 'Préstamo a Roikel (por recuperar · 96,00 USDT)', referencia: 'Préstamo Roikel', es_historico: false },
  { id: 'm-18', fecha: '2026-12-09', tipo: 'gasto_variable', moneda: 'BCV', monto: 1506.69, proyecto_id: null, proyecto_nombre: null, deuda_id: null, deuda_acreedor: null, concepto: 'Gastos operativos, IVA, cambio y salidas en Bs. (oct–09 dic · cuadre a Bs. 63.712,17)', referencia: 'Cuadre 09/12', es_historico: false },
  { id: 'm-17', fecha: '2026-12-09', tipo: 'gasto_variable', moneda: 'USDT', monto: 366.22, proyecto_id: null, proyecto_nombre: null, deuda_id: null, deuda_acreedor: null, concepto: 'Gastos operativos, variables y retiros del período (oct–09 dic · cuadre a 282,43 USDT)', referencia: 'Cuadre 09/12', es_historico: false },
  { id: 'm-16', fecha: '2026-12-08', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 386.13, proyecto_id: 'p-tergonpro', proyecto_nombre: 'Tergonpro', deuda_id: null, deuda_acreedor: null, concepto: 'Tergonpro — 1.º pago (50%, Opción 2 Nativa sin IVA)', referencia: 'Binance Pay', es_historico: false },
  { id: 'm-15', fecha: '2026-12-05', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 377.78, proyecto_id: 'p-label', proyecto_nombre: 'Label Construcciones', deuda_id: null, deuda_acreedor: null, concepto: 'Label Construcciones — 1.º pago (40%, Bs. 353.734,30; ret. Bs. 42.692,07)', referencia: 'Fact. 000009', es_historico: false },
  { id: 'm-14', fecha: '2026-12-05', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 329.96, proyecto_id: 'p-setpoint', proyecto_nombre: 'Set Point Beach Club', deuda_id: null, deuda_acreedor: null, concepto: 'Set Point Beach Club — 2.º pago (40%, Convenio 2)', referencia: 'Bs. 308.958,64', es_historico: false },
  { id: 'm-13', fecha: '2026-11-30', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 287.51, proyecto_id: 'p-viago', proyecto_nombre: 'ViaGO', deuda_id: null, deuda_acreedor: null, concepto: 'ViaGO — 2.º pago (20%, Binance Pay fijo)', referencia: 'Binance Pay', es_historico: false },
  { id: 'm-12', fecha: '2026-11-27', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 327.15, proyecto_id: 'p-medina', proyecto_nombre: 'Ferreperiquito Medina', deuda_id: null, deuda_acreedor: null, concepto: 'Ferreperiquito Medina — 1.º pago (50%, Bs. 303.773,63)', referencia: 'Fact. 000005', es_historico: false },
  { id: 'm-11', fecha: '2026-11-21', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 209.81, proyecto_id: 'p-sierra', proyecto_nombre: 'Carlos Sierra (SCDESIGNER)', deuda_id: null, deuda_acreedor: null, concepto: 'Carlos Sierra (SCDESIGNER) — 1.º pago (40%, abono 23,50 + 186,31)', referencia: 'Fact. 000004', es_historico: false },
  { id: 'm-10', fecha: '2026-11-13', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 575.01, proyecto_id: 'p-viago', proyecto_nombre: 'ViaGO', deuda_id: null, deuda_acreedor: null, concepto: 'ViaGO — 1.º pago (40%, Binance Pay fijo)', referencia: 'Binance Pay', es_historico: false },
  { id: 'm-9', fecha: '2026-11-10', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 329.96, proyecto_id: 'p-setpoint', proyecto_nombre: 'Set Point Beach Club', deuda_id: null, deuda_acreedor: null, concepto: 'Set Point Beach Club — 1.º pago (40%, Convenio 2)', referencia: 'Fact. 000003', es_historico: false },
  { id: 'm-8', fecha: '2026-09-29', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 1000.0, proyecto_id: 'p-kakareo', proyecto_nombre: 'Magric (Kakareo)', deuda_id: null, deuda_acreedor: null, concepto: 'Magric (Kakareo) — pago de cierre', referencia: null, es_historico: true },
  { id: 'm-7', fecha: '2026-09-20', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 730.11, proyecto_id: 'p-domi', proyecto_nombre: 'Domi', deuda_id: null, deuda_acreedor: null, concepto: 'Domi — inicial del 20% (proyecto hoy en pausa)', referencia: null, es_historico: true },
  { id: 'm-6', fecha: '2026-09-15', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 672.17, proyecto_id: 'p-miangel', proyecto_nombre: 'Mi Ángel App', deuda_id: null, deuda_acreedor: null, concepto: 'Mi Ángel App — segundo cobro', referencia: null, es_historico: true },
  { id: 'm-5', fecha: '2026-09-10', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 600.0, proyecto_id: 'p-nobu', proyecto_nombre: 'Nobu Fit', deuda_id: null, deuda_acreedor: null, concepto: 'Nobu — Héctor, pago de cierre', referencia: null, es_historico: true },
  { id: 'm-4', fecha: '2026-08-25', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 403.78, proyecto_id: 'p-kakareo', proyecto_nombre: 'Magric (Kakareo)', deuda_id: null, deuda_acreedor: null, concepto: 'Magric (Kakareo) — primeros abonos', referencia: null, es_historico: true },
  { id: 'm-3', fecha: '2026-08-06', tipo: 'cobro_proyecto', moneda: 'BCV', monto: 750.0, proyecto_id: 'p-miangel', proyecto_nombre: 'Mi Ángel App', deuda_id: null, deuda_acreedor: null, concepto: 'Mi Ángel App — inicial, tasa BCV', referencia: 'BCV 06/08', es_historico: true },
  { id: 'm-2', fecha: '2026-06-20', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 785.0, proyecto_id: 'p-nobu', proyecto_nombre: 'Nobu Fit', deuda_id: null, deuda_acreedor: null, concepto: 'Nobu — Héctor, costos del proyecto', referencia: null, es_historico: true },
  { id: 'm-1', fecha: '2026-06-15', tipo: 'cobro_proyecto', moneda: 'USDT', monto: 760.0, proyecto_id: 'p-llegate', proyecto_nombre: 'Llégate', deuda_id: null, deuda_acreedor: null, concepto: 'Llégate — Gerardo, costos del proyecto (Zinli)', referencia: 'Zinli', es_historico: true },
];

// ── Motor único de cálculos financieros (Doble moneda estricta USDT vs US$ BCV) ─────────────────────────────

export function calcularResumenFinanzas(raw, fechaRefOverride = null) {
  const cfg = {
    ...DEMO_FIN_CFG,
    ...(raw?.config || {}),
  };
  const tasaBcv = Number(cfg.tasa_bcv) > 0 ? Number(cfg.tasa_bcv) : 937.3539;
  const tasaUsdt = Number(cfg.tasa_usdt) > 0 ? Number(cfg.tasa_usdt) : 1096.0;
  const factorBcvAUsdt = tasaBcv / tasaUsdt;
  const brechaPct = redondear2(((tasaUsdt - tasaBcv) / tasaBcv) * 100);
  const mermaPct = redondear2((1 - factorBcvAUsdt) * 100);

  const bcvAUsdt = (m) => redondear2((Number(m) || 0) * factorBcvAUsdt);
  const aEqUsdt = (m, moneda) => (moneda === 'BCV' ? bcvAUsdt(m) : redondear2(m));

  const movimientos = (raw?.movimientos || []).map((m) => ({
    ...m,
    monto: redondear2(m.monto),
    es_historico: Boolean(m.es_historico),
  }));

  // Movimientos agrupados por proyecto
  const cobrosPorProyecto = new Map();
  const primeraFechaProyecto = new Map();
  for (const m of movimientos) {
    if (m.tipo === 'cobro_proyecto' && m.proyecto_id) {
      const prev = cobrosPorProyecto.get(m.proyecto_id) || { total: 0, usdt: 0, bcv: 0, count: 0 };
      prev.total = redondear2(prev.total + m.monto);
      if (m.moneda === 'BCV') prev.bcv = redondear2(prev.bcv + m.monto);
      else prev.usdt = redondear2(prev.usdt + m.monto);
      prev.count += 1;
      cobrosPorProyecto.set(m.proyecto_id, prev);

      const fPrev = primeraFechaProyecto.get(m.proyecto_id);
      if (!fPrev || String(m.fecha) < fPrev) {
        primeraFechaProyecto.set(m.proyecto_id, String(m.fecha));
      }
    }
  }

  // Enriquecer proyectos con cobrado, saldo por cobrar, avance y equivalente USDT
  const proyectos = (raw?.proyectos || []).map((p) => {
    const agg = cobrosPorProyecto.get(p.id) || { total: 0, usdt: 0, bcv: 0, count: 0 };
    const contratado = redondear2(p.monto_contratado);
    const condonado = redondear2(p.saldo_condonado);
    const pausado = redondear2(p.saldo_pausado);
    const cobrado = agg.total;
    const saldoBruto = redondear2(contratado - cobrado - condonado - pausado);
    const saldo = p.estado === 'activo' ? Math.max(0, saldoBruto) : 0;
    const avancePct = contratado > 0 ? Math.min(100, Math.round((cobrado / contratado) * 100)) : 100;
    const cuotasTotales = Math.max(1, Number(p.cuotas_totales) || 1);
    const cuotasPagadas = Math.max(0, Number(p.cuotas_pagadas) || 0);
    const cuotasRestantes = Math.max(0, cuotasTotales - cuotasPagadas);
    return {
      ...p,
      monto_contratado: contratado,
      saldo_condonado: condonado,
      saldo_pausado: pausado,
      cuotas_totales: cuotasTotales,
      cuotas_pagadas: cuotasPagadas,
      cuotas_restantes: cuotasRestantes,
      cobrado,
      cobrado_usdt: agg.usdt,
      cobrado_bcv: agg.bcv,
      saldo_por_cobrar: saldo,
      saldo_eq_usdt: aEqUsdt(saldo, p.moneda === 'MIX' ? 'USDT' : p.moneda),
      avance_pct: avancePct,
      primera_fecha: primeraFechaProyecto.get(p.id) || null,
      recurrente_monto: redondear2(p.recurrente_monto),
      recurrente_monto_max: redondear2(Math.max(Number(p.recurrente_monto_max) || 0, Number(p.recurrente_monto) || 0)),
      recurrente_potencial: redondear2(Math.max(Number(p.recurrente_potencial) || 0, Number(p.recurrente_monto) || 0)),
    };
  });

  // ── 1. Cobros históricos vs nuevos del período (Oct–Hoy) ──────────────────────────────────────────────────
  const movsHist = movimientos.filter((m) => m.es_historico);
  const movsPeriodo = movimientos.filter((m) => !m.es_historico);

  let cobrosHistUsdt = 0;
  let cobrosHistBcv = 0;
  for (const m of movsHist) {
    if (m.tipo === 'cobro_proyecto' || m.tipo === 'cobro_recurrente') {
      if (m.moneda === 'BCV') cobrosHistBcv = redondear2(cobrosHistBcv + m.monto);
      else cobrosHistUsdt = redondear2(cobrosHistUsdt + m.monto);
    }
  }

  let cobrosProyUsdt = 0;
  let cobrosProyBcv = 0;
  let cobrosRecUsdt = 0;
  let cobrosRecBcv = 0;
  let ajustesUsdt = 0;
  let ajustesBcv = 0;
  let gastosEstRegUsdt = 0;
  let gastosEstRegBcv = 0;
  let gastosVarUsdt = 0;
  let gastosVarBcv = 0;
  let pagosDeudaUsdt = 0;
  let pagosDeudaBcv = 0;
  let retirosUsdt = 0;
  let retirosBcv = 0;

  for (const m of movsPeriodo) {
    const esBcv = m.moneda === 'BCV';
    if (m.tipo === 'cobro_proyecto') {
      if (esBcv) cobrosProyBcv = redondear2(cobrosProyBcv + m.monto);
      else cobrosProyUsdt = redondear2(cobrosProyUsdt + m.monto);
    } else if (m.tipo === 'cobro_recurrente') {
      if (esBcv) cobrosRecBcv = redondear2(cobrosRecBcv + m.monto);
      else cobrosRecUsdt = redondear2(cobrosRecUsdt + m.monto);
    } else if (m.tipo === 'ajuste') {
      if (esBcv) ajustesBcv = redondear2(ajustesBcv + m.monto);
      else ajustesUsdt = redondear2(ajustesUsdt + m.monto);
    } else if (m.tipo === 'gasto_estructura') {
      if (esBcv) gastosEstRegBcv = redondear2(gastosEstRegBcv + m.monto);
      else gastosEstRegUsdt = redondear2(gastosEstRegUsdt + m.monto);
    } else if (m.tipo === 'gasto_variable') {
      if (esBcv) gastosVarBcv = redondear2(gastosVarBcv + m.monto);
      else gastosVarUsdt = redondear2(gastosVarUsdt + m.monto);
    } else if (m.tipo === 'pago_deuda') {
      if (esBcv) pagosDeudaBcv = redondear2(pagosDeudaBcv + m.monto);
      else pagosDeudaUsdt = redondear2(pagosDeudaUsdt + m.monto);
    } else if (m.tipo === 'retiro') {
      if (esBcv) retirosBcv = redondear2(retirosBcv + m.monto);
      else retirosUsdt = redondear2(retirosUsdt + m.monto);
    }
  }

  const cobrosProyBcvEq = bcvAUsdt(cobrosProyBcv);
  const cobrosProyEqTotal = redondear2(cobrosProyUsdt + cobrosProyBcvEq);

  // ── 2. Estructura mensual y Caja Teórica Hoy ──────────────────────────────────────────────────────────────
  const estMin = redondear2(cfg.estructura_min);
  const estMax = redondear2(cfg.estructura_max);
  const estBase = redondear2(cfg.estructura_base);
  const estMeses = Math.max(0, Number(cfg.estructura_meses_corte) || 0);
  const estPeriodoTeorica = redondear2(estBase * estMeses);
  const gastosEstRegEq = redondear2(gastosEstRegUsdt + bcvAUsdt(gastosEstRegBcv));
  // Evita doble conteo si se empiezan a registrar gastos de estructura manualmente
  const estPendienteAplicarUsdt = Math.max(0, redondear2(estPeriodoTeorica - gastosEstRegEq));
  const estTotalAplicadaEq = redondear2(gastosEstRegEq + estPendienteAplicarUsdt);

  const dispAntUsdt = redondear2(cfg.corte_anterior_disponible_usdt);
  const entradasPeriodoUsdt = redondear2(cobrosProyUsdt + cobrosRecUsdt + ajustesUsdt);
  const entradasPeriodoBcv = redondear2(cobrosProyBcv + cobrosRecBcv + ajustesBcv);
  const salidasRegUsdt = redondear2(gastosEstRegUsdt + gastosVarUsdt + pagosDeudaUsdt + retirosUsdt);
  const salidasRegBcv = redondear2(gastosEstRegBcv + gastosVarBcv + pagosDeudaBcv + retirosBcv);

  const cajaHoyUsdt = redondear2(dispAntUsdt + entradasPeriodoUsdt - salidasRegUsdt - estPendienteAplicarUsdt);
  const cajaHoyBcv = redondear2(entradasPeriodoBcv - salidasRegBcv);
  const cajaHoyBcvEq = bcvAUsdt(cajaHoyBcv);
  const cajaHoyEqTotal = redondear2(cajaHoyUsdt + cajaHoyBcvEq);

  // ── 3. Cuentas por Cobrar activas (separadas USDT vs BCV) ─────────────────────────────────────────────────
  const proyectosActivos = proyectos.filter((p) => p.estado === 'activo');
  const proyectosCerrados = proyectos.filter((p) => p.estado === 'cerrado');
  const proyectosPausados = proyectos.filter((p) => p.estado === 'pausado');

  let cxcUsdt = 0;
  let cxcBcv = 0;
  let actContratadoUsdt = 0;
  let actContratadoBcv = 0;
  let actCobradoUsdt = 0;
  let actCobradoBcv = 0;
  for (const p of proyectosActivos) {
    if (p.moneda === 'BCV') {
      cxcBcv = redondear2(cxcBcv + p.saldo_por_cobrar);
      actContratadoBcv = redondear2(actContratadoBcv + p.monto_contratado);
      actCobradoBcv = redondear2(actCobradoBcv + p.cobrado);
    } else {
      cxcUsdt = redondear2(cxcUsdt + p.saldo_por_cobrar);
      actContratadoUsdt = redondear2(actContratadoUsdt + p.monto_contratado);
      actCobradoUsdt = redondear2(actCobradoUsdt + p.cobrado);
    }
  }
  const cxcBcvEq = bcvAUsdt(cxcBcv);
  const cxcEqTotal = redondear2(cxcUsdt + cxcBcvEq);

  // ── 4. Cuentas por Pagar (Deudas) ─────────────────────────────────────────────────────────────────────────
  const deudas = (raw?.deudas || []).map((d) => {
    const saldo = redondear2(d.saldo_actual);
    const cap = redondear2(d.capital_inicial);
    const tasaInt = redondear2(d.tasa_interes_mensual);
    const interesMensualMoneda = d.estado === 'activa' && tasaInt > 0
      ? redondear2((cap > 0 ? cap : saldo) * (tasaInt / 100))
      : 0;
    return {
      ...d,
      capital_inicial: cap,
      saldo_actual: saldo,
      tasa_interes_mensual: tasaInt,
      saldo_eq_usdt: aEqUsdt(saldo, d.moneda),
      interes_mensual: interesMensualMoneda,
      interes_mensual_eq_usdt: aEqUsdt(interesMensualMoneda, d.moneda),
    };
  });

  const deudasActivas = deudas.filter((d) => d.estado === 'activa' && d.saldo_actual > 0);
  let cxpUsdt = 0;
  let cxpBcv = 0;
  let cxpPrioridadAltaEq = 0;
  let cxpOtrasEq = 0;
  let costoInteresMensualEq = 0;
  for (const d of deudasActivas) {
    if (d.moneda === 'BCV') cxpBcv = redondear2(cxpBcv + d.saldo_actual);
    else cxpUsdt = redondear2(cxpUsdt + d.saldo_actual);
    if (d.prioridad === 'alta') cxpPrioridadAltaEq = redondear2(cxpPrioridadAltaEq + d.saldo_eq_usdt);
    else cxpOtrasEq = redondear2(cxpOtrasEq + d.saldo_eq_usdt);
    costoInteresMensualEq = redondear2(costoInteresMensualEq + d.interes_mensual_eq_usdt);
  }
  const cxpBcvEq = bcvAUsdt(cxpBcv);
  const cxpEqTotal = redondear2(cxpUsdt + cxpBcvEq);

  // Caja hoy descontando todas las deudas sin cobrar cartera (Alejandro se paga directo desde bolsillo BCV)
  const cajaTrasDeudasUsdt = redondear2(cajaHoyUsdt - cxpUsdt);
  const cajaTrasDeudasBcv = redondear2(cajaHoyBcv - cxpBcv);
  const cajaTrasDeudasBcvEq = bcvAUsdt(cajaTrasDeudasBcv);
  const cajaTrasDeudasEq = redondear2(cajaTrasDeudasUsdt + cajaTrasDeudasBcvEq);

  // ── 5. Ingresos Recurrentes (Activos Empresa · Personal Williams · Por Activar) ───────────────────────────
  const recActivosEmpresa = proyectos.filter((p) => p.recurrente_estado === 'activo_empresa' && p.recurrente_monto > 0);
  const recPersonal = proyectos.filter((p) => p.recurrente_estado === 'personal_williams' && p.recurrente_monto > 0);
  const recPorActivar = proyectos.filter((p) => p.recurrente_estado === 'por_activar' && p.recurrente_monto > 0);

  let recActUsdt = 0;
  let recActBcv = 0;
  let recActUpsideUsdt = 0;
  let recActUpsideBcv = 0;
  for (const p of recActivosEmpresa) {
    const upside = Math.max(0, redondear2(p.recurrente_potencial - p.recurrente_monto));
    if (p.recurrente_moneda === 'BCV') {
      recActBcv = redondear2(recActBcv + p.recurrente_monto);
      recActUpsideBcv = redondear2(recActUpsideBcv + upside);
    } else {
      recActUsdt = redondear2(recActUsdt + p.recurrente_monto);
      recActUpsideUsdt = redondear2(recActUpsideUsdt + upside);
    }
  }
  const recActBcvEq = bcvAUsdt(recActBcv);
  const recActEqTotal = redondear2(recActUsdt + recActBcvEq);
  const recActUpsideEq = redondear2(recActUpsideUsdt + bcvAUsdt(recActUpsideBcv));

  let recPersonalUsdt = 0;
  for (const p of recPersonal) {
    recPersonalUsdt = redondear2(recPersonalUsdt + aEqUsdt(p.recurrente_monto, p.recurrente_moneda));
  }

  let recPorActMinUsdt = 0;
  let recPorActMaxUsdt = 0;
  let recPorActBcv = 0;
  for (const p of recPorActivar) {
    if (p.recurrente_moneda === 'BCV') {
      recPorActBcv = redondear2(recPorActBcv + p.recurrente_monto);
    } else {
      recPorActMinUsdt = redondear2(recPorActMinUsdt + p.recurrente_monto);
      recPorActMaxUsdt = redondear2(recPorActMaxUsdt + Math.max(p.recurrente_monto, p.recurrente_monto_max));
    }
  }
  const recPorActBcvEq = bcvAUsdt(recPorActBcv);
  const recPotencialMinEq = redondear2(recActEqTotal + recActUpsideEq + recPorActMinUsdt + recPorActBcvEq);
  const recPotencialMaxEq = redondear2(recActEqTotal + recActUpsideEq + recPorActMaxUsdt + recPorActBcvEq);

  const huecoMensualMin = redondear2(estMin - recActEqTotal);
  const huecoMensualMax = redondear2(estMax - recActEqTotal);
  const huecoMensualBase = redondear2(estBase - recActEqTotal);
  const coberturaActualPct = estBase > 0 ? Math.min(100, redondear2((recActEqTotal / estBase) * 100)) : 0;
  const coberturaPotencialPct = estBase > 0 ? Math.min(140, redondear2((recPotencialMinEq / estBase) * 100)) : 0;

  // Escenario base explícito: Caja hoy SIN los cobros nuevos de proyectos del período
  const recPeriodoTeoricoUsdt = redondear2(recActEqTotal * estMeses);
  const cajaSinCobrosSoloEstUsdt = redondear2(dispAntUsdt - estPeriodoTeorica);
  const cajaSinCobrosConRecUsdt = redondear2(dispAntUsdt + recPeriodoTeoricoUsdt - estPeriodoTeorica);

  // ── 6. Conciliación opcional con Efectivo Real (Banco R4 + Binance) ───────────────────────────────────────
  const tieneRealUsdt = cfg.efectivo_real_usdt !== null && cfg.efectivo_real_usdt !== undefined && cfg.efectivo_real_usdt !== '';
  const tieneRealBcv = cfg.efectivo_real_bcv !== null && cfg.efectivo_real_bcv !== undefined && cfg.efectivo_real_bcv !== '';
  const realUsdt = tieneRealUsdt ? redondear2(cfg.efectivo_real_usdt) : null;
  const realBcv = tieneRealBcv ? redondear2(cfg.efectivo_real_bcv) : null;
  const realEqTotal = (tieneRealUsdt || tieneRealBcv)
    ? redondear2((realUsdt ?? 0) + bcvAUsdt(realBcv ?? 0))
    : null;
  const diffVarUsdt = tieneRealUsdt ? redondear2(cajaHoyUsdt - realUsdt) : null;
  const diffVarBcv = tieneRealBcv ? redondear2(cajaHoyBcv - realBcv) : null;
  const diffVarEqTotal = realEqTotal !== null ? redondear2(cajaHoyEqTotal - realEqTotal) : null;

  // ── 7. Posición Neta Operativa Real y Cruce Cartera vs Deudas ─────────────────────────────────────────────
  const netoUsdt = redondear2(cajaHoyUsdt + cxcUsdt - cxpUsdt);
  const netoBcv = redondear2(cajaHoyBcv + cxcBcv - cxpBcv);
  const netoBcvEq = bcvAUsdt(netoBcv);
  const posicionNetaEq = redondear2(netoUsdt + netoBcvEq);

  const cruceUsdt = redondear2(cxcUsdt - cxpUsdt);
  const cruceBcv = redondear2(cxcBcv - cxpBcv);
  const cruceBcvEq = bcvAUsdt(cruceBcv);
  const cruceEqTotal = redondear2(cxcEqTotal - cxpEqTotal);

  // ── 8. Proyección a 3 meses (4 escenarios en equiv. real USDT) ────────────────────────────────────────────
  const estQ1 = redondear2(estBase * 3);
  const recQ1Actual = redondear2(recActEqTotal * 3);
  const deltaRec = Math.max(0, redondear2(recPotencialMinEq - recActEqTotal));
  const recQ1Progresivo = deltaRec > 0
    ? Math.round((recQ1Actual + deltaRec * 1.445) / 10) * 10
    : recQ1Actual;

  const fechaRef = fechaRefOverride || hoyYmdVe();
  let cobrosCortosUsdt = 0;
  let cobrosCortosBcv = 0;
  for (const p of proyectosActivos) {
    if (p.saldo_por_cobrar <= 0) continue;
    const diasDesdeInicio = p.primera_fecha ? diasEntreYmd(p.primera_fecha, fechaRef) : 30;
    const recienIniciado = p.cuotas_pagadas <= 1 && diasDesdeInicio <= 10;
    if (recienIniciado) continue;
    if (p.moneda === 'BCV') {
      cobrosCortosBcv = redondear2(cobrosCortosBcv + p.saldo_por_cobrar);
    } else {
      const monto = p.cuotas_restantes > 1
        ? Math.ceil((p.saldo_por_cobrar / p.cuotas_restantes) * 100) / 100
        : p.saldo_por_cobrar;
      cobrosCortosUsdt = redondear2(cobrosCortosUsdt + monto);
    }
  }
  let cobrosCortosEq = redondear2(cobrosCortosUsdt + bcvAUsdt(cobrosCortosBcv));
  if (cobrosCortosEq === 0 && cxcEqTotal > 0) {
    cobrosCortosEq = redondear2(cxcEqTotal * 0.5);
  }

  const esc1Entra = redondear2(cxcEqTotal + recQ1Progresivo);
  const esc1Flujo = redondear2(esc1Entra - cxpEqTotal - estQ1);

  const esc2Deuda = redondear2(cxpPrioridadAltaEq + redondear2(cxpOtrasEq * 0.5));
  const esc2Entra = esc1Entra;
  const esc2Flujo = redondear2(esc2Entra - esc2Deuda - estQ1);

  const esc3Entra = redondear2(cobrosCortosEq + recQ1Actual);
  const esc3Flujo = redondear2(esc3Entra - cxpPrioridadAltaEq - estQ1);

  const esc4Entra = recQ1Actual;
  const esc4Flujo = redondear2(esc4Entra - estQ1);

  const escenarios = [
    {
      id: 'esc1',
      nombre: 'Escenario 1 · Meta ideal',
      detalle: 'Cobras 100% de cartera + recurrentes progresivos − todas las deudas − 3 meses estructura',
      entra: esc1Entra,
      deudas: cxpEqTotal,
      estructura: estQ1,
      flujo: esc1Flujo,
      nota: esc1Flujo >= 0 ? '100% libre de deudas y con superávit real' : 'Cubre deudas y requiere completar diferencia',
      tono: esc1Flujo >= 0 ? 'verde' : 'ambar',
    },
    {
      id: 'esc2',
      nombre: 'Escenario 2 · Realista con holgura',
      detalle: 'Cobras 100% de cartera + recurrentes progresivos − deuda prioritaria (100%) − 50% resto deudas − estructura',
      entra: esc2Entra,
      deudas: esc2Deuda,
      estructura: estQ1,
      flujo: esc2Flujo,
      nota: 'Liquidas préstamos con interés y dejas oxígeno en caja',
      tono: esc2Flujo >= 0 ? 'azul' : 'ambar',
    },
    {
      id: 'esc3',
      nombre: 'Escenario 3 · Conservador',
      detalle: `Cierres cercanos (${formatearNumeroVe(cobrosCortosEq)} eq.) + recurrentes actuales − deuda prioritaria − estructura`,
      entra: esc3Entra,
      deudas: cxpPrioridadAltaEq,
      estructura: estQ1,
      flujo: esc3Flujo,
      nota: 'Cancela deuda con interés directo en Bs. BCV; exige cerrar saldos',
      tono: esc3Flujo >= 0 ? 'verde' : 'ambar',
    },
    {
      id: 'esc4',
      nombre: 'Escenario 4 · Piso sin nuevos cierres',
      detalle: 'Solo recurrentes actuales de la empresa − 3 meses estructura (sin cobrar cartera ni pagar deudas)',
      entra: esc4Entra,
      deudas: 0,
      estructura: estQ1,
      flujo: esc4Flujo,
      nota: 'Muestra el déficit trimestral si no activas las nuevas mensualidades',
      tono: esc4Flujo >= 0 ? 'verde' : 'rojo',
    },
  ];

  // Gastos previos históricos (20/09/2025 – 20/03/2026)
  const gastosPrevios = Array.isArray(cfg.gastos_previos) ? cfg.gastos_previos : [];
  const totalGastosPreviosOp = redondear2(
    gastosPrevios
      .filter((g) => !String(g.categoria || '').toLowerCase().includes('aporte'))
      .reduce((acc, g) => acc + (Number(g.monto) || 0), 0),
  );
  const totalGastosPreviosTodos = redondear2(
    gastosPrevios.reduce((acc, g) => acc + (Number(g.monto) || 0), 0),
  );

  return {
    config: {
      ...cfg,
      tasa_bcv: tasaBcv,
      tasa_usdt: tasaUsdt,
      estructura_min: estMin,
      estructura_max: estMax,
      estructura_base: estBase,
      estructura_meses_corte: estMeses,
      corte_anterior_disponible_usdt: dispAntUsdt,
      corte_anterior_cobros: redondear2(cfg.corte_anterior_cobros),
      corte_anterior_salidas: redondear2(cfg.corte_anterior_salidas),
      gastos_previos: gastosPrevios,
    },
    tasas: {
      bcv: tasaBcv,
      usdt: tasaUsdt,
      factor_bcv_a_usdt: factorBcvAUsdt,
      brecha_pct: brechaPct,
      merma_pct: mermaPct,
    },
    cobros: {
      hist_usdt: cobrosHistUsdt,
      hist_bcv: cobrosHistBcv,
      hist_nominal: redondear2(cobrosHistUsdt + cobrosHistBcv),
      periodo_usdt: cobrosProyUsdt,
      periodo_bcv: cobrosProyBcv,
      periodo_bcv_eq: cobrosProyBcvEq,
      periodo_eq_total: cobrosProyEqTotal,
      rec_periodo_usdt: cobrosRecUsdt,
      rec_periodo_bcv: cobrosRecBcv,
    },
    estructura: {
      min: estMin,
      max: estMax,
      base: estBase,
      meses: estMeses,
      periodo_teorica: estPeriodoTeorica,
      registrada_eq: gastosEstRegEq,
      pendiente_aplicar_usdt: estPendienteAplicarUsdt,
      total_aplicada_eq: estTotalAplicadaEq,
    },
    caja: {
      disponible_anterior_usdt: dispAntUsdt,
      hoy_usdt: cajaHoyUsdt,
      hoy_bcv: cajaHoyBcv,
      hoy_bcv_eq: cajaHoyBcvEq,
      hoy_eq_total: cajaHoyEqTotal,
      tras_deudas_usdt: cajaTrasDeudasUsdt,
      tras_deudas_bcv: cajaTrasDeudasBcv,
      tras_deudas_bcv_eq: cajaTrasDeudasBcvEq,
      tras_deudas_eq: cajaTrasDeudasEq,
      sin_cobros_solo_est_usdt: cajaSinCobrosSoloEstUsdt,
      sin_cobros_con_rec_usdt: cajaSinCobrosConRecUsdt,
      rec_periodo_teorico_usdt: recPeriodoTeoricoUsdt,
      salidas_reg_usdt: salidasRegUsdt,
      salidas_reg_bcv: salidasRegBcv,
      real_usdt: realUsdt,
      real_bcv: realBcv,
      real_eq_total: realEqTotal,
      diff_var_usdt: diffVarUsdt,
      diff_var_bcv: diffVarBcv,
      diff_var_eq_total: diffVarEqTotal,
    },
    cxc: {
      usdt: cxcUsdt,
      bcv: cxcBcv,
      bcv_eq: cxcBcvEq,
      eq_total: cxcEqTotal,
      act_contratado_usdt: actContratadoUsdt,
      act_contratado_bcv: actContratadoBcv,
      act_cobrado_usdt: actCobradoUsdt,
      act_cobrado_bcv: actCobradoBcv,
    },
    cxp: {
      usdt: cxpUsdt,
      bcv: cxpBcv,
      bcv_eq: cxpBcvEq,
      eq_total: cxpEqTotal,
      prioridad_alta_eq: cxpPrioridadAltaEq,
      otras_eq: cxpOtrasEq,
      costo_interes_mensual_eq: costoInteresMensualEq,
      cantidad_activas: deudasActivas.length,
    },
    posicion: {
      neto_usdt: netoUsdt,
      neto_bcv: netoBcv,
      neto_bcv_eq: netoBcvEq,
      neto_eq_total: posicionNetaEq,
      cruce_usdt: cruceUsdt,
      cruce_bcv: cruceBcv,
      cruce_bcv_eq: cruceBcvEq,
      cruce_eq_total: cruceEqTotal,
    },
    recurrentes: {
      activos_empresa: recActivosEmpresa,
      personal_williams: recPersonal,
      por_activar: recPorActivar,
      act_usdt: recActUsdt,
      act_bcv: recActBcv,
      act_bcv_eq: recActBcvEq,
      act_eq_total: recActEqTotal,
      act_upside_eq: recActUpsideEq,
      personal_usdt: recPersonalUsdt,
      por_act_min_usdt: recPorActMinUsdt,
      por_act_max_usdt: recPorActMaxUsdt,
      por_act_bcv: recPorActBcv,
      por_act_bcv_eq: recPorActBcvEq,
      potencial_min_eq: recPotencialMinEq,
      potencial_max_eq: recPotencialMaxEq,
      hueco_min: huecoMensualMin,
      hueco_max: huecoMensualMax,
      hueco_base: huecoMensualBase,
      cobertura_actual_pct: coberturaActualPct,
      cobertura_potencial_pct: coberturaPotencialPct,
    },
    proyeccion: {
      est_q1: estQ1,
      rec_q1_actual: recQ1Actual,
      rec_q1_progresivo: recQ1Progresivo,
      cobros_cortos_usdt: cobrosCortosUsdt,
      cobros_cortos_bcv: cobrosCortosBcv,
      cobros_cortos_eq: cobrosCortosEq,
      escenarios,
    },
    proyectos,
    proyectos_activos: proyectosActivos,
    proyectos_cerrados: proyectosCerrados,
    proyectos_pausados: proyectosPausados,
    deudas,
    deudas_activas: deudasActivas,
    movimientos,
    movimientos_periodo: movsPeriodo,
    movimientos_hist: movsHist,
    gastos_previos_op: totalGastosPreviosOp,
    gastos_previos_todos: totalGastosPreviosTodos,
    bcvAUsdt,
    aEqUsdt,
  };
}

// ── Clientes RPC Supabase + paridad completa ?demo ──────────────────────────────────────────────────────────

function errMsg(error, fallback) {
  if (!error) return fallback;
  const m = String(error.message || '');
  if (/does not exist|finanzas_resumen|42883|PGRST202/i.test(m)) {
    return 'Aún no se ha ejecutado supabase/finanzas.sql en Supabase. Aplica la migración en el SQL Editor del proyecto nvzcfiexndqwdtwvzvph y recarga.';
  }
  return m || fallback;
}

export async function cargarPanelFinanzas() {
  if (DEMO) {
    return calcularResumenFinanzas({
      config: DEMO_FIN_CFG,
      proyectos: DEMO_FIN_PROYS,
      deudas: DEMO_FIN_DEUDAS,
      movimientos: DEMO_FIN_MOVS,
    });
  }
  const { data, error } = await supabaseR4.rpc('finanzas_resumen');
  if (error) throw new Error(errMsg(error, 'No se pudo cargar el módulo de Finanzas.'));
  return calcularResumenFinanzas(data);
}

export async function guardarConfigFinanzas(datos) {
  if (DEMO) {
    DEMO_FIN_CFG = {
      ...DEMO_FIN_CFG,
      ...datos,
      updated_at: new Date().toISOString(),
    };
    return DEMO_FIN_CFG;
  }
  const { data, error } = await supabaseR4.rpc('finanzas_guardar_config', { p_datos: datos });
  if (error) throw new Error(errMsg(error, 'No se pudo guardar la configuración.'));
  return data;
}

export async function guardarProyectoFinanzas(id, datos) {
  if (DEMO) {
    const limpio = {
      nombre: String(datos.nombre || '').trim(),
      cliente: datos.cliente ? String(datos.cliente).trim() : null,
      moneda: String(datos.moneda || 'USDT').toUpperCase(),
      estado: String(datos.estado || 'activo').toLowerCase(),
      monto_contratado: redondear2(datos.monto_contratado),
      cuotas_totales: Math.max(1, Number(datos.cuotas_totales) || 1),
      cuotas_pagadas: Math.max(0, Number(datos.cuotas_pagadas) || 0),
      saldo_condonado: Math.max(0, redondear2(datos.saldo_condonado)),
      saldo_pausado: Math.max(0, redondear2(datos.saldo_pausado)),
      recurrente_monto: Math.max(0, redondear2(datos.recurrente_monto)),
      recurrente_monto_max: Math.max(0, redondear2(datos.recurrente_monto_max)),
      recurrente_moneda: String(datos.recurrente_moneda || 'USDT').toUpperCase(),
      recurrente_estado: String(datos.recurrente_estado || 'ninguno').toLowerCase(),
      recurrente_potencial: Math.max(0, redondear2(datos.recurrente_potencial)),
      nota_fiscal: datos.nota_fiscal ? String(datos.nota_fiscal).trim() : null,
      notas: datos.notas ? String(datos.notas).trim() : null,
      orden: Number(datos.orden) || 100,
    };
    if (id) {
      DEMO_FIN_PROYS = DEMO_FIN_PROYS.map((p) => (p.id === id ? { ...p, ...limpio } : p));
      return id;
    }
    const nid = `p-${Date.now()}`;
    DEMO_FIN_PROYS = [...DEMO_FIN_PROYS, { id: nid, codigo: nid, ...limpio }];
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('finanzas_guardar_proyecto', {
    p_id: id || null,
    p_datos: datos,
  });
  if (error) throw new Error(errMsg(error, 'No se pudo guardar el proyecto.'));
  return data;
}

export async function borrarProyectoFinanzas(id) {
  if (DEMO) {
    DEMO_FIN_PROYS = DEMO_FIN_PROYS.filter((p) => p.id !== id);
    DEMO_FIN_MOVS = DEMO_FIN_MOVS.map((m) => (m.proyecto_id === id ? { ...m, proyecto_id: null, proyecto_nombre: null } : m));
    return;
  }
  const { error } = await supabaseR4.rpc('finanzas_borrar_proyecto', { p_id: id });
  if (error) throw new Error(errMsg(error, 'No se pudo eliminar el proyecto.'));
}

export async function guardarDeudaFinanzas(id, datos) {
  if (DEMO) {
    const saldo = Math.max(0, redondear2(datos.saldo_actual));
    const limpio = {
      acreedor: String(datos.acreedor || '').trim(),
      concepto: String(datos.concepto || 'Préstamo / cuenta por pagar').trim(),
      moneda: String(datos.moneda || 'USDT').toUpperCase(),
      capital_inicial: Math.max(0, redondear2(datos.capital_inicial ?? saldo)),
      saldo_actual: saldo,
      tasa_interes_mensual: Math.max(0, redondear2(datos.tasa_interes_mensual)),
      prioridad: String(datos.prioridad || 'media').toLowerCase(),
      estado: saldo === 0 ? 'saldada' : String(datos.estado || 'activa').toLowerCase(),
      notas: datos.notas ? String(datos.notas).trim() : null,
    };
    if (id) {
      DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.map((d) => (d.id === id ? { ...d, ...limpio } : d));
      return id;
    }
    const nid = `d-${Date.now()}`;
    DEMO_FIN_DEUDAS = [
      ...DEMO_FIN_DEUDAS,
      { id: nid, codigo: nid, ...limpio },
    ];
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('finanzas_guardar_deuda', {
    p_id: id || null,
    p_datos: datos,
  });
  if (error) throw new Error(errMsg(error, 'No se pudo guardar la cuenta por pagar.'));
  return data;
}

export async function borrarDeudaFinanzas(id) {
  if (DEMO) {
    DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.filter((d) => d.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('finanzas_borrar_deuda', { p_id: id });
  if (error) throw new Error(errMsg(error, 'No se pudo eliminar la cuenta por pagar.'));
}

export async function guardarMovimientoFinanzas(id, datos) {
  if (DEMO) {
    const proy = DEMO_FIN_PROYS.find((p) => p.id === datos.proyecto_id);
    const deuda = DEMO_FIN_DEUDAS.find((d) => d.id === datos.deuda_id);
    const limpio = {
      fecha: datos.fecha || hoyYmdVe(),
      tipo: String(datos.tipo || 'cobro_proyecto').toLowerCase(),
      moneda: String(datos.moneda || 'USDT').toUpperCase(),
      monto: redondear2(datos.monto),
      tasa_bcv_dia: datos.tasa_bcv_dia ? Number(datos.tasa_bcv_dia) : null,
      tasa_usdt_dia: datos.tasa_usdt_dia ? Number(datos.tasa_usdt_dia) : null,
      proyecto_id: datos.proyecto_id || null,
      proyecto_nombre: proy?.nombre || null,
      deuda_id: datos.deuda_id || null,
      deuda_acreedor: deuda?.acreedor || null,
      concepto: String(datos.concepto || '').trim(),
      referencia: datos.referencia ? String(datos.referencia).trim() : null,
      es_historico: Boolean(datos.es_historico),
    };

    if (id) {
      const prev = DEMO_FIN_MOVS.find((m) => m.id === id);
      if (prev && prev.tipo === 'pago_deuda' && prev.deuda_id) {
        DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.map((d) => (d.id === prev.deuda_id
          ? { ...d, saldo_actual: redondear2(d.saldo_actual + prev.monto), estado: 'activa' }
          : d));
      }
      DEMO_FIN_MOVS = DEMO_FIN_MOVS.map((m) => (m.id === id ? { ...m, ...limpio } : m));
      if (limpio.tipo === 'pago_deuda' && limpio.deuda_id) {
        DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.map((d) => {
          if (d.id !== limpio.deuda_id) return d;
          const ns = Math.max(0, redondear2(d.saldo_actual - limpio.monto));
          return { ...d, saldo_actual: ns, estado: ns === 0 ? 'saldada' : 'activa' };
        });
      }
      return id;
    }

    const nid = `m-${Date.now()}`;
    DEMO_FIN_MOVS = [{ id: nid, ...limpio }, ...DEMO_FIN_MOVS];
    if (limpio.tipo === 'pago_deuda' && limpio.deuda_id) {
      DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.map((d) => {
        if (d.id !== limpio.deuda_id) return d;
        const ns = Math.max(0, redondear2(d.saldo_actual - limpio.monto));
        return { ...d, saldo_actual: ns, estado: ns === 0 ? 'saldada' : 'activa' };
      });
    }
    if (limpio.tipo === 'cobro_proyecto' && limpio.proyecto_id && !limpio.es_historico) {
      DEMO_FIN_PROYS = DEMO_FIN_PROYS.map((p) => (p.id === limpio.proyecto_id
        ? { ...p, cuotas_pagadas: Math.min(p.cuotas_totales, (Number(p.cuotas_pagadas) || 0) + 1) }
        : p));
    }
    return nid;
  }

  const { data, error } = await supabaseR4.rpc('finanzas_guardar_movimiento', {
    p_id: id || null,
    p_datos: datos,
  });
  if (error) throw new Error(errMsg(error, 'No se pudo guardar el movimiento.'));
  return data;
}

export async function borrarMovimientoFinanzas(id) {
  if (DEMO) {
    const prev = DEMO_FIN_MOVS.find((m) => m.id === id);
    if (prev && prev.tipo === 'pago_deuda' && prev.deuda_id) {
      DEMO_FIN_DEUDAS = DEMO_FIN_DEUDAS.map((d) => (d.id === prev.deuda_id
        ? { ...d, saldo_actual: redondear2(d.saldo_actual + prev.monto), estado: 'activa' }
        : d));
    }
    if (prev && prev.tipo === 'cobro_proyecto' && prev.proyecto_id && !prev.es_historico) {
      DEMO_FIN_PROYS = DEMO_FIN_PROYS.map((p) => (p.id === prev.proyecto_id
        ? { ...p, cuotas_pagadas: Math.max(0, (Number(p.cuotas_pagadas) || 0) - 1) }
        : p));
    }
    DEMO_FIN_MOVS = DEMO_FIN_MOVS.filter((m) => m.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('finanzas_borrar_movimiento', { p_id: id });
  if (error) throw new Error(errMsg(error, 'No se pudo eliminar el movimiento.'));
}

// ── Exportador CSV (Excel ES-VE con BOM UTF-8) ──────────────────────────────────────────────────────────────

function escCsv(val) {
  const s = String(val ?? '');
  if (/[";\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportarMovimientosCSV(resumen) {
  const encabezados = [
    'Fecha', 'Período', 'Tipo', 'Proyecto / Acreedor', 'Concepto', 'Referencia',
    'Moneda', 'Monto', 'Equiv. USDT', 'Equiv. Bs. (tasa corte)',
  ];
  const filas = [encabezados.join(';')];
  for (const m of resumen.movimientos) {
    const tipoTxt = TIPOS_MOV.find((t) => t.k === m.tipo)?.t || m.tipo;
    const eqUsdt = resumen.aEqUsdt(m.monto, m.moneda);
    const eqBs = redondear2(m.monto * (m.moneda === 'BCV' ? resumen.tasas.bcv : resumen.tasas.usdt));
    filas.push([
      fmtFechaVe(m.fecha),
      m.es_historico ? 'Histórico (Corte 29/09)' : 'Período actual',
      tipoTxt,
      m.proyecto_nombre || m.deuda_acreedor || '—',
      m.concepto,
      m.referencia || '',
      m.moneda === 'BCV' ? 'US$ BCV' : 'USDT',
      formatearNumeroVe(m.monto),
      formatearNumeroVe(eqUsdt),
      formatearNumeroVe(eqBs),
    ].map(escCsv).join(';'));
  }
  const blob = new Blob(['\uFEFF' + filas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `WebBonding_Movimientos_${hoyYmdVe()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── Exportador Corporativo HTML → Impresión / PDF (100% Quartz-safe: cero blur, cero box-shadow) ───────────

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function imprimirReporteFinanzasPDF(resumen) {
  const { tasas, caja, cobros, cxc, cxp, posicion, recurrentes, proyeccion, estructura, config } = resumen;
  const fechaHoy = fmtFechaVe(hoyYmdVe());

  const badge = (mon) => (mon === 'BCV'
    ? '<span class="pill pill-bcv">US$ BCV</span>'
    : mon === 'MIX'
      ? '<span class="pill pill-mix">MIX</span>'
      : '<span class="pill pill-usdt">USDT</span>');

  const filasActivos = resumen.proyectos_activos.map((p) => `
    <tr>
      <td><strong>${escHtml(p.nombre)}</strong>${p.nota_fiscal ? `<div class="sub">${escHtml(p.nota_fiscal)}</div>` : ''}</td>
      <td class="c">${badge(p.moneda)}</td>
      <td class="c">${p.cuotas_pagadas}/${p.cuotas_totales}</td>
      <td class="r">${formatearNumeroVe(p.monto_contratado)}</td>
      <td class="r">${formatearNumeroVe(p.cobrado)}</td>
      <td class="r"><strong>${formatearNumeroVe(p.saldo_por_cobrar)}</strong></td>
      <td class="r">${formatearNumeroVe(p.saldo_eq_usdt)}</td>
    </tr>
  `).join('') || '<tr><td colspan="7" class="c">Sin proyectos activos.</td></tr>';

  const filasCerrados = [...resumen.proyectos_cerrados, ...resumen.proyectos_pausados]
    .filter((p) => p.monto_contratado > 0)
    .map((p) => `
      <tr>
        <td><strong>${escHtml(p.nombre)}</strong></td>
        <td class="c">${badge(p.moneda)}</td>
        <td class="c">${p.estado === 'pausado' ? '<span class="pill pill-warn">Pausado</span>' : 'Cerrado'}</td>
        <td class="r">${formatearNumeroVe(p.monto_contratado)}</td>
        <td class="r">${formatearNumeroVe(p.cobrado)}</td>
        <td class="r">${p.saldo_condonado > 0 ? `${formatearNumeroVe(p.saldo_condonado)} cond.` : p.saldo_pausado > 0 ? `${formatearNumeroVe(p.saldo_pausado)} paus.` : '0,00'}</td>
      </tr>
    `).join('');

  const filasDeudas = resumen.deudas.map((d) => `
    <tr class="${d.estado === 'saldada' ? 'muted' : d.prioridad === 'alta' ? 'alert' : ''}">
      <td><strong>${escHtml(d.acreedor)}</strong><div class="sub">${escHtml(d.concepto)}</div></td>
      <td class="c">${badge(d.moneda)}</td>
      <td class="c">${d.tasa_interes_mensual > 0 ? `${formatearNumeroVe(d.tasa_interes_mensual, 0)}%/mes` : '0%'}</td>
      <td class="r"><strong>${formatearNumeroVe(d.saldo_actual)}</strong></td>
      <td class="r">${formatearNumeroVe(d.saldo_eq_usdt)}</td>
      <td class="c">${d.estado === 'saldada' ? 'Saldada' : d.prioridad === 'alta' ? 'Prioridad #1' : 'Activa'}</td>
    </tr>
  `).join('');

  const filasRecAct = recurrentes.activos_empresa.map((p) => `
    <tr>
      <td><strong>${escHtml(p.nombre)}</strong></td>
      <td class="c">${badge(p.recurrente_moneda)}</td>
      <td class="r"><strong>${formatearNumeroVe(p.recurrente_monto)}</strong></td>
      <td class="r">${p.recurrente_potencial > p.recurrente_monto ? `Sube a ${formatearNumeroVe(p.recurrente_potencial)}` : 'Estable'}</td>
    </tr>
  `).join('');

  const filasRecPorAct = recurrentes.por_activar.map((p) => `
    <tr>
      <td><strong>${escHtml(p.nombre)}</strong></td>
      <td class="c">${badge(p.recurrente_moneda)}</td>
      <td class="r">${p.recurrente_monto_max > p.recurrente_monto
        ? `${formatearNumeroVe(p.recurrente_monto)} – ${formatearNumeroVe(p.recurrente_monto_max)}`
        : formatearNumeroVe(p.recurrente_monto)}</td>
      <td class="r">${formatearNumeroVe(resumen.aEqUsdt(p.recurrente_monto, p.recurrente_moneda))}</td>
    </tr>
  `).join('');

  const filasEsc = proyeccion.escenarios.map((e) => `
    <tr>
      <td><strong>${escHtml(e.nombre)}</strong><div class="sub">${escHtml(e.detalle)}</div></td>
      <td class="r">${formatearNumeroVe(e.entra)}</td>
      <td class="r">${formatearNumeroVe(e.deudas)}</td>
      <td class="r">${formatearNumeroVe(e.estructura)}</td>
      <td class="r ${e.flujo >= 0 ? 'pos' : 'neg'}"><strong>${e.flujo >= 0 ? '+' : '−'}${formatearNumeroVe(Math.abs(e.flujo))}</strong></td>
    </tr>
  `).join('');

  const filaConciliacion = caja.real_eq_total !== null
    ? `<tr class="dest">
         <td><strong>D. Conciliación Real declarada (Binance + Banco R4)</strong><div class="sub">Efectivo real: ${fmtUsdt(caja.real_usdt ?? 0)} + ${fmtBcv(caja.real_bcv ?? 0)} · Diferencia en gastos variables / IVA / retiros: ${fmtSignoUsdt(caja.diff_var_eq_total)}</div></td>
         <td class="r">${formatearNumeroVe(caja.real_usdt ?? 0)}</td>
         <td class="r">${formatearNumeroVe(caja.real_bcv ?? 0)}</td>
         <td class="r"><strong>${formatearNumeroVe(caja.real_eq_total)}</strong></td>
       </tr>`
    : '';

  const html = `<!doctype html>
  <html lang="es-VE"><head><meta charset="utf-8">
  <title>Web Bonding, C.A. — Movimientos de Dinero (${fechaHoy})</title>
  <style>
    @page { size: letter portrait; margin: 11mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #12141C; margin: 0; font-size: 9.8px; line-height: 1.38; background: #fff; }
    .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5px solid #12141C; padding-bottom: 8px; margin-bottom: 11px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-mark { width: 32px; height: 32px; border-radius: 7px; background: #12141C; color: #FFFFFF; font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center; letter-spacing: -.04em; }
    .head h1 { margin: 0; font-size: 15.5px; letter-spacing: -.02em; }
    .head p { margin: 2px 0 0; color: #525B6E; font-size: 9px; }
    .rate-box { text-align: right; background: #F7F6F2; border: 1px solid #D6D2C7; border-radius: 6px; padding: 5px 9px; }
    .rate-box strong { color: #12141C; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px; margin-bottom: 11px; }
    .kpi { border: 1px solid #D6D2C7; border-top: 3px solid #12141C; border-radius: 5px; padding: 7px 8px; background: #FFFFFF; }
    .kpi.teal { border-top-color: #147D72; }
    .kpi.mag { border-top-color: #E8428A; }
    .kpi.ink { border-top-color: #2E37FF; }
    .kpi .lbl { font-size: 8px; text-transform: uppercase; letter-spacing: .05em; color: #525B6E; font-weight: 700; }
    .kpi .val { font-size: 14px; font-weight: 800; margin: 3px 0 2px; font-variant-numeric: tabular-nums; }
    .kpi .det { font-size: 8.2px; color: #525B6E; font-variant-numeric: tabular-nums; }
    h2 { margin: 11px 0 5px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #12141C; border-left: 3px solid #E8428A; padding-left: 7px; }
    h2.teal { border-left-color: #147D72; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; break-inside: avoid; }
    th, td { border: 1px solid #D8DCE3; padding: 4px 6px; vertical-align: top; }
    thead th { background: #12141C; color: #F7F6F2; font-weight: 700; font-size: 8.6px; text-align: left; }
    thead th.r, tfoot th.r { text-align: right; }
    thead th.c { text-align: center; }
    tfoot th { background: #F3EFE6; color: #12141C; font-weight: 700; font-variant-numeric: tabular-nums; }
    tr.dest td { background: #EEF2FF; }
    tr.alert td { background: #FFF1F5; }
    tr.muted td { color: #7C8496; background: #FAFAFB; }
    .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .c { text-align: center; white-space: nowrap; }
    .sub { font-size: 8px; color: #525B6E; margin-top: 2px; white-space: normal; }
    .pos { color: #0F6A5E; }
    .neg { color: #BE123C; }
    .pill { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 7.8px; font-weight: 700; }
    .pill-usdt { background: #E3F6F3; color: #0F6A5E; border: 1px solid #9CDAD0; }
    .pill-bcv { background: #FCE7F1; color: #B81D65; border: 1px solid #F4B3D0; }
    .pill-mix { background: #EEF0FF; color: #2E37FF; border: 1px solid #C2C7FF; }
    .pill-warn { background: #FEF3C7; color: #92400E; border: 1px solid #FCD34D; }
    .cols2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; break-inside: avoid; }
    .nota { border: 1px solid #D6D2C7; border-left: 3px solid #147D72; background: #F7F6F2; padding: 6px 8px; border-radius: 4px; font-size: 8.6px; margin-bottom: 8px; }
    .pb { page-break-before: always; }
    .foot { margin-top: 10px; border-top: 1px solid #D8DCE3; padding-top: 5px; display: flex; justify-content: space-between; font-size: 8px; color: #6B7280; }
  </style></head><body>
    <div class="head">
      <div class="brand">
        <div class="brand-mark">WB</div>
        <div>
          <h1>WEB BONDING, C.A. — Movimientos de Dinero y Tesorería</h1>
          <p>RIF J-50804362-6 · Separación estricta USDT (divisa real) vs US$ BCV (bolívares a tasa oficial) · Corte al ${escHtml(fechaHoy)}</p>
        </div>
      </div>
      <div class="rate-box">
        <div><strong>BCV:</strong> Bs. ${formatearNumeroVe(tasas.bcv, 4)} · <strong>USDT:</strong> Bs. ${formatearNumeroVe(tasas.usdt, 2)}</div>
        <div>1 US$ BCV = <strong>${formatearNumeroVe(tasas.factor_bcv_a_usdt, 4)} USDT</strong> · Brecha <strong>${formatearNumeroVe(tasas.brecha_pct, 2)}%</strong></div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi teal">
        <div class="lbl">Tangible Hoy (Solo Cobrado)</div>
        <div class="val">${fmtEqUsdt(caja.hoy_eq_total)}</div>
        <div class="det">${fmtUsdt(caja.hoy_usdt)} + ${fmtBcv(caja.hoy_bcv)}</div>
      </div>
      <div class="kpi ink">
        <div class="lbl">Por Cobrar (Futuro)</div>
        <div class="val">${fmtEqUsdt(cxc.eq_total)}</div>
        <div class="det">${fmtUsdt(cxc.usdt)} + ${fmtBcv(cxc.bcv)}</div>
      </div>
      <div class="kpi mag">
        <div class="lbl">Por Pagar (Deudas)</div>
        <div class="val">${fmtEqUsdt(cxp.eq_total)}</div>
        <div class="det">${fmtUsdt(cxp.usdt)} + ${fmtBcv(cxp.bcv)}</div>
      </div>
      <div class="kpi">
        <div class="lbl">Proyección si cobras todo</div>
        <div class="val">${fmtEqUsdt(posicion.neto_eq_total)}</div>
        <div class="det">Cruce CxC−CxP: ${fmtSignoUsdt(posicion.cruce_eq_total)}</div>
      </div>
    </div>

    <h2 class="teal">1. Cuánto debería haber en caja hoy (${escHtml(fechaHoy)})</h2>
    <table>
      <thead>
        <tr>
          <th>Escenario de Caja</th>
          <th class="r">Bolsillo USDT</th>
          <th class="r">Bolsillo US$ BCV</th>
          <th class="r">Equiv. Real USDT</th>
        </tr>
      </thead>
      <tbody>
        <tr class="dest">
          <td><strong>A. Con lo ya cobrado (100 % tangible, sin contar saldos pendientes por cobrar)</strong><div class="sub">Disponible ${fmtFechaVe(config.corte_anterior_fecha)} (${formatearNumeroVe(caja.disponible_anterior_usdt)} USDT) + cobros nuevos (${formatearNumeroVe(cobros.periodo_usdt)} USDT y ${formatearNumeroVe(cobros.periodo_bcv)} BCV) − estructura aplicada (${formatearNumeroVe(estructura.total_aplicada_eq)} USDT)${(caja.salidas_reg_usdt > 0 || caja.salidas_reg_bcv > 0) ? ` − salidas registradas (${formatearNumeroVe(caja.salidas_reg_usdt)} USDT y ${formatearNumeroVe(caja.salidas_reg_bcv)} BCV)` : ''}.</div></td>
          <td class="r"><strong>${formatearNumeroVe(caja.hoy_usdt)}</strong></td>
          <td class="r"><strong>${formatearNumeroVe(caja.hoy_bcv)}</strong></td>
          <td class="r pos"><strong>${formatearNumeroVe(caja.hoy_eq_total)}</strong></td>
        </tr>
        <tr>
          <td><strong>B. Si pagas hoy todas las deudas sin cobrar saldos pendientes</strong><div class="sub">Cancela deudas BCV directo desde bolsillo BCV (${formatearNumeroVe(caja.hoy_bcv)} − ${formatearNumeroVe(cxp.bcv)} = ${fmtSignoBcv(caja.tras_deudas_bcv)}) sin perder brecha cambiaria.</div></td>
          <td class="r">${fmtSignoUsdt(caja.tras_deudas_usdt)}</td>
          <td class="r">${fmtSignoBcv(caja.tras_deudas_bcv)}</td>
          <td class="r ${caja.tras_deudas_eq >= 0 ? 'pos' : 'neg'}"><strong>${fmtSignoUsdt(caja.tras_deudas_eq)}</strong></td>
        </tr>
        <tr>
          <td><strong>C. Sin los cobros nuevos de proyectos del período</strong><div class="sub">Solo disponible previo (${formatearNumeroVe(caja.disponible_anterior_usdt)}) menos ${estructura.meses} meses estructura (${formatearNumeroVe(estructura.periodo_teorica)}). Sumando recurrentes empresa (${formatearNumeroVe(caja.rec_periodo_teorico_usdt)}): <strong>${fmtSignoUsdt(caja.sin_cobros_con_rec_usdt)}</strong>.</div></td>
          <td class="r neg"><strong>${fmtSignoUsdt(caja.sin_cobros_solo_est_usdt)}</strong></td>
          <td class="r">0,00</td>
          <td class="r neg"><strong>${fmtSignoUsdt(caja.sin_cobros_solo_est_usdt)}</strong></td>
        </tr>
        ${filaConciliacion}
      </tbody>
    </table>

    <h2>2. Cartera Activa de Proyectos (Separada USDT vs US$ BCV)</h2>
    <table>
      <thead>
        <tr>
          <th>Proyecto</th><th class="c">Moneda</th><th class="c">Cuotas</th>
          <th class="r">Contratado</th><th class="r">Cobrado</th><th class="r">Por Cobrar</th><th class="r">Eq. USDT</th>
        </tr>
      </thead>
      <tbody>${filasActivos}</tbody>
      <tfoot>
        <tr>
          <th colspan="3">TOTAL CARTERA ACTIVA (USDT: ${formatearNumeroVe(cxc.usdt)} · BCV: ${formatearNumeroVe(cxc.bcv)} → ${formatearNumeroVe(cxc.bcv_eq)} eq.)</th>
          <th class="r">—</th><th class="r">—</th><th class="r">—</th>
          <th class="r">${formatearNumeroVe(cxc.eq_total)}</th>
        </tr>
      </tfoot>
    </table>

    <div class="pb"></div>

    <h2>3. Cuentas por Pagar y Posición Neta Real</h2>
    <table>
      <thead>
        <tr>
          <th>Acreedor y Concepto</th><th class="c">Moneda</th><th class="c">Interés</th>
          <th class="r">Saldo Moneda</th><th class="r">Eq. USDT</th><th class="c">Estado</th>
        </tr>
      </thead>
      <tbody>${filasDeudas}</tbody>
      <tfoot>
        <tr>
          <th colspan="3">TOTAL POR PAGAR (USDT: ${formatearNumeroVe(cxp.usdt)} · BCV: ${formatearNumeroVe(cxp.bcv)} → ${formatearNumeroVe(cxp.bcv_eq)} eq.)</th>
          <th class="r">—</th>
          <th class="r">${formatearNumeroVe(cxp.eq_total)}</th>
          <th class="c">Int./mes: ${formatearNumeroVe(cxp.costo_interes_mensual_eq)}</th>
        </tr>
      </tfoot>
    </table>

    <div class="nota">
      <strong>Calce natural de monedas:</strong> En bolívares BCV tienes ${fmtBcv(caja.hoy_bcv)} cobrados + ${fmtBcv(cxc.bcv)} por cobrar frente a ${fmtBcv(cxp.bcv)} de deudas BCV (superávit de <strong>${fmtSignoBcv(posicion.neto_bcv)}</strong>). Cancela primero las deudas BCV con interés directamente en bolívares sin convertir USDT.
    </div>

    <div class="cols2">
      <div>
        <h2 class="teal">4A. Recurrentes Activos (Empresa)</h2>
        <table>
          <thead><tr><th>Cliente</th><th class="c">Moneda</th><th class="r">Hoy/mes</th><th class="r">Evolución</th></tr></thead>
          <tbody>${filasRecAct}</tbody>
          <tfoot>
            <tr><th colspan="2">SUBTOTAL EMPRESA</th><th class="r">${formatearNumeroVe(recurrentes.act_eq_total)}</th><th class="r">Est. ${formatearNumeroVe(estructura.min, 0)}–${formatearNumeroVe(estructura.max, 0)}</th></tr>
          </tfoot>
        </table>
        <div class="sub">Aparte (personal Williams, fuera de caja empresa): <strong>${fmtUsdt(recurrentes.personal_usdt)}/mes</strong>. Hueco mensual hoy: <strong>${formatearNumeroVe(recurrentes.hueco_min)} a ${formatearNumeroVe(recurrentes.hueco_max)} USDT</strong>.</div>
      </div>
      <div>
        <h2>4B. Recurrentes por Activar al Entregar</h2>
        <table>
          <thead><tr><th>Proyecto</th><th class="c">Moneda</th><th class="r">Cuota/mes</th><th class="r">Eq. USDT</th></tr></thead>
          <tbody>${filasRecPorAct}</tbody>
          <tfoot>
            <tr><th colspan="2">POTENCIAL EMPRESA</th><th class="r">—</th><th class="r">${formatearNumeroVe(recurrentes.potencial_min_eq)} – ${formatearNumeroVe(recurrentes.potencial_max_eq)}</th></tr>
          </tfoot>
        </table>
      </div>
    </div>

    <h2>5. Proyección a 3 Meses (Equivalente Real USDT · Estructura ${formatearNumeroVe(proyeccion.est_q1)} USDT)</h2>
    <table>
      <thead>
        <tr>
          <th>Escenario</th><th class="r">Entradas</th><th class="r">Deudas</th><th class="r">Estructura 3m</th><th class="r">Flujo Neto</th>
        </tr>
      </thead>
      <tbody>${filasEsc}</tbody>
    </table>

    <h2 class="teal">6. Cartera Cerrada y Proyectos Pausados (Fuera de CxC Activas)</h2>
    <table>
      <thead>
        <tr><th>Proyecto</th><th class="c">Moneda</th><th class="c">Estado</th><th class="r">Original</th><th class="r">Cobrado</th><th class="r">Excluido / Condonado</th></tr>
      </thead>
      <tbody>${filasCerrados}</tbody>
    </table>

    <div class="foot">
      <span>Generado desde Panel Finanzas · webbonding.net/admin/finanzas</span>
      <span>BCV Bs. ${formatearNumeroVe(tasas.bcv, 4)} · USDT Bs. ${formatearNumeroVe(tasas.usdt, 2)} · Corte ${escHtml(fechaHoy)}</span>
    </div>
  </body></html>`;

  const w = window.open('', '_blank', 'width=1020,height=780');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}
