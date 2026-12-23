/* eslint-disable react/prop-types */
// /admin/fiscal: Módulo Tributario y Fiscal (Venezuela) para WEB BONDING, C.A. (RIF J-50804362-6, Contribuyente Ordinario IVA,
// Municipio Iribarren - SEMAT). 5 pestañas: Resumen y Cierre, Libro de Ventas, Libro de Compras, Terceros (RIF) y Configuración.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle, FiBookOpen, FiCalendar, FiCheck, FiChevronLeft, FiChevronRight, FiCpu, FiDollarSign, FiDownload,
  FiFileText, FiPercent, FiPlus, FiPrinter, FiRefreshCw, FiSearch, FiSettings, FiShield, FiShoppingBag, FiUsers, FiX,
} from 'react-icons/fi';
import {
  ESTADOS_DECL, TIPOS_DOC, borrarCompraFiscal, borrarTerceroFiscal, borrarVentaFiscal, cargarPanelFiscal,
  exportarLibroComprasCSV, exportarLibroVentasCSV, fmtFechaVe, fmtUsd, fmtVes, formatearNumeroVe,
  guardarCompraFiscal, guardarConfigFiscal, guardarDeclaracionFiscal, guardarTerceroFiscal, guardarVentaFiscal,
  imprimirReporteSENIAT, moverPeriodo, nombrePeriodo, obtenerTasaBcvOficial, periodoActualVe, vencimientosPeriodo,
} from '../../lib/fiscal';
import { CampoDinero, DrawerCompra, DrawerTercero, DrawerVenta } from './FiscalDrawers';
import FiscalEscanerIA from './FiscalEscanerIA';
import { mensajeDeError } from './datos';
import '../../assets/Fiscal.css';

const TABS = [
  { id: 'resumen', t: 'Resumen y Cierre', icono: FiPercent },
  { id: 'ventas', t: 'Libro de Ventas', icono: FiBookOpen },
  { id: 'compras', t: 'Libro de Compras', icono: FiShoppingBag },
  { id: 'terceros', t: 'Clientes y Proveedores', icono: FiUsers },
  { id: 'config', t: 'Configuración', icono: FiSettings },
];

export default function Fiscal() {
  const [periodo, setPeriodo] = useState(periodoActualVe);
  const [tab, setTab] = useState('resumen');
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // drawers activos
  const [ventaEdit, setVentaEdit] = useState(null);
  const [compraEdit, setCompraEdit] = useState(null);
  const [terceroEdit, setTerceroEdit] = useState(null);
  const [escanerIaAbierto, setEscanerIaAbierto] = useState(false);

  // filtros locales por pestaña
  const [buscar, setBuscar] = useState('');
  const [filtroTercero, setFiltroTercero] = useState('todos'); // todos | cliente | proveedor | especiales
  const [filtroVenta, setFiltroVenta] = useState('todas'); // todas | activas | anuladas | con_retencion
  const [filtroCompra, setFiltroCompra] = useState('todas'); // todas | deducibles | igtf | islr_pendiente

  // tasa BCV en vivo
  const [trayendoBcv, setTrayendoBcv] = useState(false);

  const cargar = useCallback(async (per = periodo) => {
    setCargando(true);
    try {
      const res = await cargarPanelFiscal(per);
      setDatos(res);
      setError('');
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setCargando(false);
  }, [periodo]);

  useEffect(() => { cargar(periodo); }, [periodo, cargar]);

  const cfg = useMemo(() => datos?.config ?? {}, [datos?.config]);
  const res = useMemo(() => datos?.resumen_mes ?? {}, [datos?.resumen_mes]);
  const islr = useMemo(() => datos?.proyeccion_islr ?? {}, [datos?.proyeccion_islr]);
  const ventas = useMemo(() => datos?.ventas ?? [], [datos?.ventas]);
  const compras = useMemo(() => datos?.compras ?? [], [datos?.compras]);
  const terceros = useMemo(() => datos?.terceros ?? [], [datos?.terceros]);
  const historial = useMemo(() => datos?.declaraciones_historial ?? [], [datos?.declaraciones_historial]);
  const venc = useMemo(() => vencimientosPeriodo(periodo), [periodo]);
  const tasaBcv = Number(cfg.tasa_bcv_referencia) || 0;

  const aUsd = (ves) => (tasaBcv > 0 ? fmtUsd((Number(ves) || 0) / tasaBcv) : null);

  // Alertas automáticas de cumplimiento SENIAT
  const alertas = useMemo(() => {
    const out = [];
    const sinComprobante = ventas.filter((v) => v.estado !== 'anulada' && Number(v.iva_retenido) > 0 && !v.numero_comprobante_retencion);
    if (sinComprobante.length > 0) {
      out.push(`Tienes ${sinComprobante.length} venta${sinComprobante.length === 1 ? '' : 's'} con retención de IVA sin N° de Comprobante cargado. Pídelo al cliente Contribuyente Especial para rebajar ese IVA en la Forma 30.`);
    }
    if (Number(res.islr_retenido_terceros_pendiente) > 0) {
      out.push(`Tienes ${fmtVes(res.islr_retenido_terceros_pendiente)} en retenciones de ISLR a terceros pendientes por enterar al SENIAT antes del ${venc.islrRetencionesTerceros}.`);
    }
    return out;
  }, [ventas, res.islr_retenido_terceros_pendiente, venc.islrRetencionesTerceros]);

  // Filtros de tablas
  const ventasFiltradas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return ventas.filter((v) => {
      if (filtroVenta === 'activas' && v.estado === 'anulada') return false;
      if (filtroVenta === 'anuladas' && v.estado !== 'anulada') return false;
      if (filtroVenta === 'con_retencion' && !(Number(v.iva_retenido) > 0 || Number(v.islr_retenido) > 0)) return false;
      if (!q) return true;
      return `${v.numero_documento} ${v.numero_control} ${v.tercero_rif ?? ''} ${v.tercero_nombre ?? ''} ${v.descripcion ?? ''} ${v.numero_comprobante_retencion ?? ''}`.toLowerCase().includes(q);
    });
  }, [ventas, filtroVenta, buscar]);

  const comprasFiltradas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return compras.filter((c) => {
      if (filtroCompra === 'deducibles' && !c.deducible_islr) return false;
      if (filtroCompra === 'igtf' && !(Number(c.igtf_pagado) > 0)) return false;
      if (filtroCompra === 'islr_pendiente' && !(Number(c.islr_retenido_tercero) > 0 && !c.islr_enterado)) return false;
      if (!q) return true;
      return `${c.numero_documento} ${c.numero_control} ${c.tercero_rif ?? ''} ${c.tercero_nombre ?? ''} ${c.concepto_gasto ?? ''} ${c.categoria_gasto ?? ''}`.toLowerCase().includes(q);
    });
  }, [compras, filtroCompra, buscar]);

  const tercerosFiltrados = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return terceros.filter((t) => {
      if (filtroTercero === 'cliente' && t.tipo_tercero === 'proveedor') return false;
      if (filtroTercero === 'proveedor' && t.tipo_tercero === 'cliente') return false;
      if (filtroTercero === 'especiales' && !t.es_contribuyente_especial) return false;
      if (!q) return true;
      return `${t.rif} ${t.nombre_razon_social} ${t.telefono ?? ''} ${t.direccion_fiscal ?? ''}`.toLowerCase().includes(q);
    });
  }, [terceros, filtroTercero, buscar]);

  const sincronizarBcv = async () => {
    setTrayendoBcv(true);
    setError('');
    try {
      const r = await obtenerTasaBcvOficial();
      await guardarConfigFiscal({ tasa_bcv_referencia: r.tasa });
      setAviso(`Tasa oficial BCV actualizada: Bs. ${formatearNumeroVe(r.tasa, 4)} / US$.`);
      await cargar(periodo);
    } catch (e) {
      setError(`No se pudo consultar la tasa BCV automática (${mensajeDeError(e)}). Puedes editarla en Configuración.`);
    }
    setTrayendoBcv(false);
  };

  const crearTerceroRapido = async (payload) => {
    const id = await guardarTerceroFiscal(null, payload);
    await cargar(periodo);
    setAviso(`RIF ${payload.rif} agregado a tu directorio fiscal.`);
    return id;
  };

  return (
    <div className="fs">
      {/* Cabecera */}
      <div className="pn-cab">
        <div>
          <div className="fs-kicker">
            <span className="fs-badge fs-badge--ord"><FiShield aria-hidden="true" /> Contribuyente {cfg.tipo_contribuyente || 'ORDINARIO'}</span>
            <span>RIF {cfg.rif || 'J-50804362-6'}</span>
            <span>·</span>
            <span>{cfg.municipio_tributario || 'Municipio Iribarren (SEMAT)'}</span>
          </div>
          <h1>Módulo Fiscal y SENIAT</h1>
          <p>Libros de Ventas y Compras, retenciones de Contribuyentes Especiales, Forma 30 IVA, Alcaldía de Iribarren (SEMAT), proyección ISLR y caja libre real.</p>
        </div>
        <div className="pn-cab__acc fs-cab-acc">
          <button type="button" className="ld-btn" onClick={sincronizarBcv} disabled={trayendoBcv}
            title="Consultar tasa oficial BCV actual y guardarla como referencia">
            <FiDollarSign aria-hidden="true" />
            <span>{tasaBcv > 0 ? `BCV Bs. ${formatearNumeroVe(tasaBcv, 2)}` : 'Traer tasa BCV'}</span>
            {trayendoBcv && <FiRefreshCw aria-hidden="true" className="ld-girando" />}
          </button>
          <button type="button" className="ld-btn fs-btn-ia" onClick={() => setEscanerIaAbierto(true)}
            title="Subir PDF o foto de factura / retención para que la IA la lea antes de confirmar">
            <FiCpu aria-hidden="true" /> Leer PDF con IA
          </button>
          <button type="button" className="ld-btn" onClick={() => setCompraEdit({})}>
            <FiPlus aria-hidden="true" /> Compra / Gasto
          </button>
          <button type="button" className="ld-btn ld-btn--primario" onClick={() => setVentaEdit({})}>
            <FiPlus aria-hidden="true" /> Venta / Factura
          </button>
        </div>
      </div>

      {/* Selector de período mensual + acciones rápidas de exportación */}
      <div className="fs-periodo-bar">
        <div className="fs-periodo-nav">
          <button type="button" className="pn-ico pn-ico--chico" aria-label="Mes anterior"
            onClick={() => setPeriodo((p) => moverPeriodo(p, -1))}><FiChevronLeft aria-hidden="true" /></button>
          <div className="fs-periodo-actual">
            <FiCalendar aria-hidden="true" />
            <strong>{nombrePeriodo(periodo)}</strong>
            <input type="month" aria-label="Elegir período fiscal" value={periodo}
              onChange={(e) => { if (e.target.value) setPeriodo(e.target.value); }} />
          </div>
          <button type="button" className="pn-ico pn-ico--chico" aria-label="Mes siguiente"
            onClick={() => setPeriodo((p) => moverPeriodo(p, 1))}><FiChevronRight aria-hidden="true" /></button>
          <button type="button" className="ld-btn fs-btn-sm" onClick={() => setPeriodo(periodoActualVe())}>Mes actual</button>
        </div>

        <div className="fs-periodo-acc">
          <button type="button" className="pn-ico pn-ico--chico" title="Recargar período" aria-label="Recargar"
            onClick={() => cargar(periodo)} disabled={cargando}>
            <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
          </button>
          <button type="button" className="ld-btn fs-btn-sm" disabled={!datos}
            onClick={() => imprimirReporteSENIAT(tab === 'ventas' ? 'ventas' : tab === 'compras' ? 'compras' : 'resumen', datos)}>
            <FiPrinter aria-hidden="true" /> Imprimir / PDF
          </button>
        </div>
      </div>

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {aviso && <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {aviso}</p>}
      {alertas.map((a, i) => (
        <p key={i} className="fs-alerta" role="status"><FiAlertTriangle aria-hidden="true" /> <span>{a}</span></p>
      ))}

      {/* Pestañas */}
      <div className="nt-tabs" role="tablist" aria-label="Secciones fiscales">
        {TABS.map((t) => {
          const Ico = t.icono;
          const activa = tab === t.id;
          const conteo = t.id === 'ventas' ? ventas.length : t.id === 'compras' ? compras.length : t.id === 'terceros' ? terceros.length : null;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={activa}
              className={`nt-tab${activa ? ' is-activa' : ''}`}
              onClick={() => { setTab(t.id); setBuscar(''); }}>
              <Ico aria-hidden="true" />
              <span>{t.t}</span>
              {conteo !== null && <b className="fs-tab-n">{conteo}</b>}
            </button>
          );
        })}
      </div>

      {cargando && !datos ? (
        <p className="pn-nota">Cargando datos fiscales de {nombrePeriodo(periodo)}…</p>
      ) : tab === 'resumen' ? (
        <VistaResumen
          periodo={periodo}
          cfg={cfg}
          res={res}
          islr={islr}
          declaracion={datos?.declaracion}
          historial={historial}
          venc={venc}
          aUsd={aUsd}
          alIrPeriodo={(p) => setPeriodo(p)}
          alImprimir={(tipo) => imprimirReporteSENIAT(tipo, datos)}
          alExportarVentas={() => exportarLibroVentasCSV(datos)}
          alExportarCompras={() => exportarLibroComprasCSV(datos)}
          alGuardarDeclaracion={async (payload) => {
            setError('');
            try {
              await guardarDeclaracionFiscal(periodo, payload);
              setAviso(`Cierre y declaración de ${nombrePeriodo(periodo)} guardados.`);
              await cargar(periodo);
            } catch (e) {
              setError(mensajeDeError(e));
            }
          }}
        />
      ) : tab === 'ventas' ? (
        <VistaLibroVentas
          ventas={ventasFiltradas}
          res={res}
          buscar={buscar}
          setBuscar={setBuscar}
          filtro={filtroVenta}
          setFiltro={setFiltroVenta}
          alEditar={(v) => setVentaEdit(v)}
          alNueva={() => setVentaEdit({})}
          alEscanear={() => setEscanerIaAbierto(true)}
          alCsv={() => exportarLibroVentasCSV(datos)}
          alImprimir={() => imprimirReporteSENIAT('ventas', datos)}
        />
      ) : tab === 'compras' ? (
        <VistaLibroCompras
          compras={comprasFiltradas}
          res={res}
          buscar={buscar}
          setBuscar={setBuscar}
          filtro={filtroCompra}
          setFiltro={setFiltroCompra}
          alEditar={(c) => setCompraEdit(c)}
          alNueva={() => setCompraEdit({})}
          alEscanear={() => setEscanerIaAbierto(true)}
          alCsv={() => exportarLibroComprasCSV(datos)}
          alImprimir={() => imprimirReporteSENIAT('compras', datos)}
        />
      ) : tab === 'terceros' ? (
        <VistaTerceros
          terceros={tercerosFiltrados}
          buscar={buscar}
          setBuscar={setBuscar}
          filtro={filtroTercero}
          setFiltro={setFiltroTercero}
          alEditar={(t) => setTerceroEdit(t)}
          alNuevo={() => setTerceroEdit({})}
        />
      ) : (
        <VistaConfiguracion
          cfg={cfg}
          alSincronizarBcv={sincronizarBcv}
          trayendoBcv={trayendoBcv}
          alGuardar={async (payload) => {
            setError('');
            try {
              await guardarConfigFiscal(payload);
              setAviso('Configuración fiscal de Web Bonding actualizada.');
              await cargar(periodo);
            } catch (e) {
              setError(mensajeDeError(e));
            }
          }}
        />
      )}

      {/* Drawers laterales */}
      {ventaEdit && (
        <DrawerVenta
          inicial={ventaEdit.id ? ventaEdit : null}
          periodo={periodo}
          config={cfg}
          terceros={terceros}
          cerrar={() => setVentaEdit(null)}
          alCrearTerceroRapido={crearTerceroRapido}
          alGuardar={async (id, payload) => {
            await guardarVentaFiscal(id, payload);
            setVentaEdit(null);
            setAviso(id ? 'Documento de venta actualizado.' : 'Documento registrado en el Libro de Ventas.');
            await cargar(periodo);
          }}
          alBorrar={async (id) => {
            await borrarVentaFiscal(id);
            setVentaEdit(null);
            setAviso('Registro eliminado del Libro de Ventas.');
            await cargar(periodo);
          }}
        />
      )}

      {compraEdit && (
        <DrawerCompra
          inicial={compraEdit.id ? compraEdit : null}
          periodo={periodo}
          config={cfg}
          terceros={terceros}
          cerrar={() => setCompraEdit(null)}
          alCrearTerceroRapido={crearTerceroRapido}
          alGuardar={async (id, payload) => {
            await guardarCompraFiscal(id, payload);
            setCompraEdit(null);
            setAviso(id ? 'Documento de compra actualizado.' : 'Gasto registrado en el Libro de Compras.');
            await cargar(periodo);
          }}
          alBorrar={async (id) => {
            await borrarCompraFiscal(id);
            setCompraEdit(null);
            setAviso('Registro eliminado del Libro de Compras.');
            await cargar(periodo);
          }}
        />
      )}

      {terceroEdit && (
        <DrawerTercero
          inicial={terceroEdit.id ? terceroEdit : null}
          cerrar={() => setTerceroEdit(null)}
          alGuardar={async (id, payload) => {
            await guardarTerceroFiscal(id, payload);
            setTerceroEdit(null);
            setAviso(id ? 'RIF actualizado.' : 'Nuevo cliente/proveedor registrado.');
            await cargar(periodo);
          }}
          alBorrar={async (id) => {
            await borrarTerceroFiscal(id);
            setTerceroEdit(null);
            setAviso('Tercero eliminado.');
            await cargar(periodo);
          }}
        />
      )}

      {escanerIaAbierto && (
        <FiscalEscanerIA
          periodo={periodo}
          config={cfg}
          terceros={terceros}
          alConfirmarAlguno={async (periodoDoc, resumen) => {
            setAviso(resumen);
            if (periodoDoc && periodoDoc !== periodo) {
              setPeriodo(periodoDoc);
            } else {
              await cargar(periodo);
            }
          }}
          cerrar={(periodoGuardado) => {
            setEscanerIaAbierto(false);
            if (periodoGuardado && periodoGuardado !== periodo) {
              setPeriodo(periodoGuardado);
            }
          }}
        />
      )}
    </div>
  );
}

// ── PESTAÑA 1: RESUMEN, FORMA 30 IVA, SEMAT IRIBARREN, PROYECCIÓN ISLR Y CIERRE MENSUAL ─────────────────────
function VistaResumen({
  periodo, cfg, res, islr, declaracion, historial, venc, aUsd,
  alIrPeriodo, alImprimir, alExportarVentas, alExportarCompras, alGuardarDeclaracion,
}) {
  const [f, setF] = useState({
    excedente_credito_anterior: Number(res.excedente_credito_anterior ?? 0),
    retenciones_iva_anteriores: Number(res.retenciones_iva_anteriores ?? 0),
    estado_declaracion_seniat: declaracion?.estado_declaracion_seniat ?? 'pendiente',
    numero_planilla_seniat: declaracion?.numero_planilla_seniat ?? '',
    fecha_pago: declaracion?.fecha_pago ? String(declaracion.fecha_pago).slice(0, 10) : '',
    estado_declaracion_municipal: declaracion?.estado_declaracion_municipal ?? 'pendiente',
    numero_planilla_municipal: declaracion?.numero_planilla_municipal ?? '',
    fecha_pago_municipal: declaracion?.fecha_pago_municipal ? String(declaracion.fecha_pago_municipal).slice(0, 10) : '',
    notas: declaracion?.notas ?? '',
  });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setF({
      excedente_credito_anterior: Number(res.excedente_credito_anterior ?? 0),
      retenciones_iva_anteriores: Number(res.retenciones_iva_anteriores ?? 0),
      estado_declaracion_seniat: declaracion?.estado_declaracion_seniat ?? 'pendiente',
      numero_planilla_seniat: declaracion?.numero_planilla_seniat ?? '',
      fecha_pago: declaracion?.fecha_pago ? String(declaracion.fecha_pago).slice(0, 10) : '',
      estado_declaracion_municipal: declaracion?.estado_declaracion_municipal ?? 'pendiente',
      numero_planilla_municipal: declaracion?.numero_planilla_municipal ?? '',
      fecha_pago_municipal: declaracion?.fecha_pago_municipal ? String(declaracion.fecha_pago_municipal).slice(0, 10) : '',
      notas: declaracion?.notas ?? '',
    });
  }, [periodo, declaracion, res.excedente_credito_anterior, res.retenciones_iva_anteriores]);

  const excedenteTotalSig = (Number(res.excedente_credito_siguiente) || 0) + (Number(res.excedente_retenciones_siguiente) || 0);
  const guardar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    await alGuardarDeclaracion(f);
    setGuardando(false);
  };

  const estSeniat = ESTADOS_DECL.find((x) => x.k === (declaracion?.estado_declaracion_seniat ?? 'pendiente')) ?? ESTADOS_DECL[0];
  const estMuni = ESTADOS_DECL.find((x) => x.k === (declaracion?.estado_declaracion_municipal ?? 'pendiente')) ?? ESTADOS_DECL[0];

  return (
    <div className="fs-resumen">
      {/* 4 KPIs principales */}
      <div className="fs-kpis">
        <article className={`fs-kpi${Number(res.iva_a_pagar) > 0 ? ' is-alerta' : ' is-ok'}`}>
          <div className="fs-kpi__top">
            <span>{Number(res.iva_a_pagar) > 0 ? 'IVA a Pagar (SENIAT)' : 'IVA del Mes (Sin saldo a pagar)'}</span>
            <em className={`fs-pill is-${estSeniat.tono}`}>{estSeniat.t}</em>
          </div>
          <b>{fmtVes(res.iva_a_pagar)}</b>
          <small>
            {Number(res.iva_a_pagar) > 0
              ? `${aUsd(res.iva_a_pagar) ? `${aUsd(res.iva_a_pagar)} · ` : ''}Declara antes del ${venc.ivaSeniat}`
              : excedenteTotalSig > 0
                ? `Excedente a favor mes sig.: ${fmtVes(excedenteTotalSig)}`
                : `Vence ${venc.ivaSeniat}`}
          </small>
        </article>

        <article className="fs-kpi">
          <div className="fs-kpi__top">
            <span>Alcaldía Iribarren (SEMAT · {formatearNumeroVe(cfg.alicuota_municipal ?? 1.5, 2)}%)</span>
            <em className={`fs-pill is-${estMuni.tono}`}>{estMuni.t}</em>
          </div>
          <b>{fmtVes(res.impuesto_municipal_estimado)}</b>
          <small>
            {aUsd(res.impuesto_municipal_estimado) ? `${aUsd(res.impuesto_municipal_estimado)} · ` : ''}
            Sobre {fmtVes(res.ingresos_brutos_mes)} · vence {venc.municipalSemat}
          </small>
        </article>

        <article className="fs-kpi">
          <div className="fs-kpi__top">
            <span>Proyección ISLR Anual ({islr.anio})</span>
            <em className="fs-pill is-azul">{formatearNumeroVe(islr.porcentaje_reserva ?? 15, 0)}% util.</em>
          </div>
          <b>{fmtVes(islr.islr_neto_proyectado)}</b>
          <small>
            {aUsd(islr.islr_neto_proyectado) ? `${aUsd(islr.islr_neto_proyectado)} · ` : ''}
            Definitiva: {venc.islrDefinitiva}
          </small>
        </article>

        <article className="fs-kpi is-caja">
          <div className="fs-kpi__top">
            <span>Saldo Libre Real en Caja ({nombrePeriodo(periodo).split(' ')[0]})</span>
            <em className="fs-pill is-lima">Neto real</em>
          </div>
          <b>{fmtVes(res.saldo_libre_caja_mes)}</b>
          <small>
            {aUsd(res.saldo_libre_caja_mes) ? `${aUsd(res.saldo_libre_caja_mes)} · ` : ''}
            Descontando IVA, SEMAT, retenciones y reserva ISLR
          </small>
        </article>
      </div>

      {/* Fila 1: Forma 30 IVA + Flujo de Caja Libre y SEMAT (misma altura, sin huecos) */}
      <div className="fs-grid-2 fs-grid-2--igual">
        <section className="pn-bloque fs-card">
          <div className="pn-bloque__cab">
            <h2>1. Liquidación de IVA (Forma 30 · SENIAT)</h2>
            <div className="fs-card-acc">
              <button type="button" className="fs-link-btn" onClick={alExportarVentas}><FiDownload aria-hidden="true" /> Ventas CSV</button>
              <button type="button" className="fs-link-btn" onClick={alExportarCompras}><FiDownload aria-hidden="true" /> Compras CSV</button>
            </div>
          </div>
          <dl className="fs-tabla-kv">
            <div><dt>Débitos Fiscales del mes (Ventas 16%)</dt><dd>{fmtVes(res.debitos_fiscales_iva)}</dd></div>
            <div><dt>(−) Créditos Fiscales del mes (Compras 16%)</dt><dd>{fmtVes(res.creditos_fiscales_iva)}</dd></div>
            <div><dt>(−) Excedente de crédito fiscal mes anterior</dt><dd>{fmtVes(res.excedente_credito_anterior)}</dd></div>
            <div className="is-sub"><dt>Cuota Tributaria del período</dt><dd>{fmtVes(res.cuota_tributaria_iva)}</dd></div>
            <div><dt>(−) Retenciones IVA del período (Clientes Especiales)</dt><dd>{fmtVes(res.retenciones_iva_periodo)}</dd></div>
            <div><dt>(−) Retenciones IVA acumuladas meses anteriores</dt><dd>{fmtVes(res.retenciones_iva_anteriores)}</dd></div>
            <div className="is-total"><dt>Total IVA a pagar en Portal SENIAT</dt><dd>{fmtVes(res.iva_a_pagar)}</dd></div>
            <div><dt>Excedente de crédito fiscal para mes siguiente</dt><dd>{fmtVes(res.excedente_credito_siguiente)}</dd></div>
            <div><dt>Excedente de retenciones IVA para mes siguiente</dt><dd>{fmtVes(res.excedente_retenciones_siguiente)}</dd></div>
          </dl>
        </section>

        <section className="pn-bloque fs-card">
          <div className="pn-bloque__cab">
            <h2>2. Flujo de Caja Libre y SEMAT ({nombrePeriodo(periodo)})</h2>
            <button type="button" className="fs-link-btn" onClick={() => alImprimir('resumen')}><FiPrinter aria-hidden="true" /> Planilla PDF</button>
          </div>
          <dl className="fs-tabla-kv">
            <div><dt>Cobrado neto de ventas (Total − Ret. IVA − Ret. ISLR)</dt><dd>{fmtVes(res.caja_entradas_reales)}</dd></div>
            <div><dt>(−) Pagado en compras y gastos (incl. IGTF 3%)</dt><dd>{fmtVes(res.caja_salidas_reales)}</dd></div>
            <div><dt>(−) Apartado IVA SENIAT del mes</dt><dd>{fmtVes(res.iva_a_pagar)}</dd></div>
            <div><dt>(−) Apartado Alcaldía Iribarren SEMAT ({formatearNumeroVe(cfg.alicuota_municipal ?? 1.5, 2)}%)</dt><dd>{fmtVes(res.impuesto_municipal_estimado)}</dd></div>
            {Number(res.islr_retenido_terceros_mes) > 0 && (
              <div><dt>(−) Retenciones ISLR a enterar (antes del {venc.islrRetencionesTerceros})</dt><dd>{fmtVes(res.islr_retenido_terceros_mes)}</dd></div>
            )}
            <div><dt>(−) Reserva mensual sugerida de ISLR ({formatearNumeroVe(cfg.porcentaje_reserva_islr ?? 15, 0)}%)</dt><dd>{fmtVes(res.provision_islr_mes)}</dd></div>
            <div className="is-total is-caja-row"><dt>Saldo Libre Real Disponible en Caja</dt><dd>{fmtVes(res.saldo_libre_caja_mes)}</dd></div>
          </dl>
        </section>
      </div>

      {/* Fila 2: Proyección ISLR Anual + Calendario de Vencimientos del Período */}
      <div className="fs-grid-2 fs-grid-2--igual">
        <section className="pn-bloque fs-card">
          <div className="pn-bloque__cab">
            <h2>3. Proyección ISLR Anual ({islr.anio})</h2>
            <span className="fs-sub-tag">01 ene – 31 dic</span>
          </div>
          <dl className="fs-tabla-kv">
            <div><dt>Ingresos brutos anuales (sin IVA)</dt><dd>{fmtVes(islr.ingresos_brutos_anuales)}</dd></div>
            <div><dt>(−) Costos y gastos deducibles anuales</dt><dd>{fmtVes(islr.gastos_deducibles_anuales)}</dd></div>
            {Number(islr.igtf_no_deducible_anual) > 0 && (
              <div><dt>IGTF 3% pagado en el año (no deducible Art. 18)</dt><dd>{fmtVes(islr.igtf_no_deducible_anual)}</dd></div>
            )}
            <div className="is-sub"><dt>Enriquecimiento neto proyectado</dt><dd>{fmtVes(islr.enriquecimiento_neto)}</dd></div>
            <div><dt>Reserva ISLR bruta ({formatearNumeroVe(islr.porcentaje_reserva ?? 15, 1)}%)</dt><dd>{fmtVes(islr.reserva_islr_bruta)}</dd></div>
            <div><dt>(−) Retenciones ISLR recibidas de clientes</dt><dd>{fmtVes(islr.retenciones_islr_recibidas_anual)}</dd></div>
            <div className="is-total"><dt>ISLR Neto Proyectado (Definitiva)</dt><dd>{fmtVes(islr.islr_neto_proyectado)}</dd></div>
          </dl>
        </section>

        <section className="pn-bloque fs-card">
          <div className="pn-bloque__cab">
            <h2>Calendario Fiscal — {nombrePeriodo(periodo)}</h2>
            <span className="fs-sub-tag">Fechas límite</span>
          </div>
          <dl className="fs-tabla-kv">
            <div>
              <dt><b>IVA Ordinario (Forma 30 · SENIAT)</b><small className="fs-sub-mono">Primeros 15 días del mes siguiente</small></dt>
              <dd><span className={`fs-pill is-${estSeniat.tono}`}>{venc.ivaSeniat}</span></dd>
            </div>
            <div>
              <dt><b>Alcaldía de Iribarren (Portal SEMAT)</b><small className="fs-sub-mono">{formatearNumeroVe(cfg.alicuota_municipal ?? 1.5, 2)}% sobre ingresos brutos sin IVA</small></dt>
              <dd><span className={`fs-pill is-${estMuni.tono}`}>{venc.municipalSemat}</span></dd>
            </div>
            <div>
              <dt><b>Retenciones ISLR a Terceros</b><small className="fs-sub-mono">Primeros 10 días del mes siguiente</small></dt>
              <dd><span className={`fs-pill is-${Number(res.islr_retenido_terceros_pendiente) > 0 ? 'ambar' : 'gris'}`}>{venc.islrRetencionesTerceros}</span></dd>
            </div>
            <div>
              <dt><b>ISLR Definitiva Anual ({islr.anio})</b><small className="fs-sub-mono">Declaración ejercicio fiscal completo</small></dt>
              <dd><span className="fs-pill is-azul">{venc.islrDefinitiva}</span></dd>
            </div>
            <div className="is-total">
              <dt>Total impuestos del mes a apartar (IVA + SEMAT + ISLR)</dt>
              <dd>{fmtVes((Number(res.iva_a_pagar) || 0) + (Number(res.impuesto_municipal_estimado) || 0) + (Number(res.provision_islr_mes) || 0) + (Number(res.islr_retenido_terceros_mes) || 0))}</dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Formulario de Cierre y Declaración Mensual */}
      <form className="pn-bloque fs-card" onSubmit={guardar}>
        <div className="pn-bloque__cab">
          <h2>4. Cierre y Control de Declaraciones — {nombrePeriodo(periodo)}</h2>
          <span className="fs-sub-tag">Guarda el cierre para heredar excedentes automáticamente al mes siguiente</span>
        </div>

        <div className="fs-cierre-grid">
          <div>
            <label className="fs-lbl">Excedente crédito fiscal mes anterior (Bs.)</label>
            <CampoDinero valor={f.excedente_credito_anterior} ariaLabel="Excedente crédito anterior"
              alCambiar={(v) => setF((x) => ({ ...x, excedente_credito_anterior: v }))} />
          </div>
          <div>
            <label className="fs-lbl">Retenciones IVA meses anteriores (Bs.)</label>
            <CampoDinero valor={f.retenciones_iva_anteriores} ariaLabel="Retenciones IVA anteriores"
              alCambiar={(v) => setF((x) => ({ ...x, retenciones_iva_anteriores: v }))} />
          </div>

          <label>
            <span className="fs-lbl">Estado IVA SENIAT</span>
            <select className="ld-campo" value={f.estado_declaracion_seniat}
              onChange={(e) => setF((x) => ({ ...x, estado_declaracion_seniat: e.target.value }))}>
              {ESTADOS_DECL.map((o) => <option key={o.k} value={o.k}>{o.t}</option>)}
            </select>
          </label>
          <label>
            <span className="fs-lbl">N° Planilla SENIAT (Forma 30)</span>
            <input className="ld-campo pn-mono" maxLength={30} placeholder="Ej. 260001234567"
              value={f.numero_planilla_seniat}
              onChange={(e) => setF((x) => ({ ...x, numero_planilla_seniat: e.target.value }))} />
          </label>
          <label>
            <span className="fs-lbl">Fecha pago SENIAT</span>
            <input className="ld-campo" type="date" value={f.fecha_pago}
              onChange={(e) => setF((x) => ({ ...x, fecha_pago: e.target.value }))} />
          </label>

          <label>
            <span className="fs-lbl">Estado Alcaldía Iribarren (SEMAT)</span>
            <select className="ld-campo" value={f.estado_declaracion_municipal}
              onChange={(e) => setF((x) => ({ ...x, estado_declaracion_municipal: e.target.value }))}>
              {ESTADOS_DECL.map((o) => <option key={o.k} value={o.k}>{o.t}</option>)}
            </select>
          </label>
          <label>
            <span className="fs-lbl">N° Planilla SEMAT</span>
            <input className="ld-campo pn-mono" maxLength={30} placeholder="Ej. SEMAT-2026-11..."
              value={f.numero_planilla_municipal}
              onChange={(e) => setF((x) => ({ ...x, numero_planilla_municipal: e.target.value }))} />
          </label>
          <label>
            <span className="fs-lbl">Fecha pago SEMAT</span>
            <input className="ld-campo" type="date" value={f.fecha_pago_municipal}
              onChange={(e) => setF((x) => ({ ...x, fecha_pago_municipal: e.target.value }))} />
          </label>
        </div>

        <div className="fs-cierre-pie">
          <input className="ld-campo" maxLength={400} placeholder="Notas internas del cierre contable (opcional)…"
            value={f.notas} onChange={(e) => setF((x) => ({ ...x, notas: e.target.value }))} />
          <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
            <FiCheck aria-hidden="true" /> {guardando ? 'Guardando cierre…' : 'Guardar cierre del período'}
          </button>
        </div>
      </form>

      {/* Historial de períodos cerrados */}
      {historial.length > 0 && (
        <section className="pn-bloque fs-card">
          <div className="pn-bloque__cab">
            <h2>Historial de Cierres Mensuales</h2>
          </div>
          <div className="nt-tabla-wrap" style={{ marginTop: 10 }}>
            <table className="nt-tabla fs-tabla">
              <thead>
                <tr>
                  <th>Período</th>
                  <th className="r">Débitos IVA</th>
                  <th className="r">Créditos IVA</th>
                  <th className="r">Ret. IVA</th>
                  <th className="r">IVA a Pagar</th>
                  <th className="r">Excedente Sig.</th>
                  <th className="r">SEMAT</th>
                  <th>SENIAT</th>
                  <th>Alcaldía</th>
                </tr>
              </thead>
              <tbody>
                {historial.map((h) => {
                  const s1 = ESTADOS_DECL.find((x) => x.k === h.estado_declaracion_seniat) ?? ESTADOS_DECL[0];
                  const s2 = ESTADOS_DECL.find((x) => x.k === h.estado_declaracion_municipal) ?? ESTADOS_DECL[0];
                  const exc = (Number(h.excedente_credito_siguiente) || 0) + (Number(h.excedente_retenciones_siguiente) || 0);
                  return (
                    <tr key={h.periodo_fiscal} className="fs-tr-click" onClick={() => alIrPeriodo(h.periodo_fiscal)}>
                      <td><b>{nombrePeriodo(h.periodo_fiscal)}</b></td>
                      <td className="r">{fmtVes(h.debitos_fiscales_iva)}</td>
                      <td className="r">{fmtVes(h.creditos_fiscales_iva)}</td>
                      <td className="r">{fmtVes(h.retenciones_iva_periodo)}</td>
                      <td className="r"><b>{fmtVes(h.iva_a_pagar)}</b></td>
                      <td className="r">{fmtVes(exc)}</td>
                      <td className="r">{fmtVes(h.impuesto_municipal_estimado)}</td>
                      <td><span className={`fs-pill is-${s1.tono}`}>{s1.t}</span></td>
                      <td><span className={`fs-pill is-${s2.tono}`}>{s2.t}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

// ── PESTAÑA 2: LIBRO DE VENTAS SENIAT ────────────────────────────────────────────────────────────────────────
function VistaLibroVentas({ ventas, res, buscar, setBuscar, filtro, setFiltro, alEditar, alNueva, alEscanear, alCsv, alImprimir }) {
  return (
    <div className="fs-libro">
      <div className="fs-toolbar">
        <label className="ld-buscar nt-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar factura, control, RIF, cliente o comprobante…"
            value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && <button type="button" className="ld-buscar__borrar" aria-label="Limpiar" onClick={() => setBuscar('')}><FiX aria-hidden="true" /></button>}
        </label>
        <div className="fs-filtros">
          {[['todas', 'Todas'], ['activas', 'Activas'], ['anuladas', 'Anuladas'], ['con_retencion', 'Con retención']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtro === k ? ' is-on' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>
        <div className="fs-toolbar__acc">
          <button type="button" className="ld-btn fs-btn-sm fs-btn-ia" onClick={alEscanear}><FiCpu aria-hidden="true" /> Leer PDF IA</button>
          <button type="button" className="ld-btn fs-btn-sm" onClick={alCsv}><FiDownload aria-hidden="true" /> Excel / CSV</button>
          <button type="button" className="ld-btn fs-btn-sm" onClick={alImprimir}><FiPrinter aria-hidden="true" /> PDF SENIAT</button>
          <button type="button" className="ld-btn ld-btn--primario fs-btn-sm" onClick={alNueva}><FiPlus aria-hidden="true" /> Nueva venta</button>
        </div>
      </div>

      <div className="nt-tabla-wrap">
        <table className="nt-tabla fs-tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Doc / Control</th>
              <th>Cliente (RIF)</th>
              <th className="r">Base Imp.</th>
              <th className="r">Exentas</th>
              <th className="r">IVA 16%</th>
              <th className="r">Total c/IVA</th>
              <th className="r">IVA Ret.</th>
              <th>Comprobante Ret.</th>
              <th className="r">ISLR Ret.</th>
            </tr>
          </thead>
          <tbody>
            {ventas.length === 0 ? (
              <tr>
                <td colSpan={10} className="nt-tabla__vacio">
                  Sin documentos de venta en este período. Pulsa <b>+ Nueva venta</b> para registrar tu primera factura o nota.
                </td>
              </tr>
            ) : ventas.map((v) => {
              const an = v.estado === 'anulada';
              const esNc = v.tipo_documento === 'nota_credito';
              const sg = an ? 0 : esNc ? -1 : 1;
              const tipoObj = TIPOS_DOC.find((x) => x.k === v.tipo_documento);
              const faltaComp = !an && Number(v.iva_retenido) > 0 && !v.numero_comprobante_retencion;
              return (
                <tr key={v.id} className={`fs-tr-click${an ? ' is-anulada' : ''}`} onClick={() => alEditar(v)}>
                  <td className="pn-mono">{fmtFechaVe(v.fecha_emision)}</td>
                  <td>
                    <div className="fs-doc-cel">
                      <span className={`fs-pill is-${an ? 'gris' : esNc ? 'rojo' : 'azul'}`}>
                        {an ? 'ANULADA' : (tipoObj?.corto ?? 'FAC')}
                      </span>
                      <b className="pn-mono">{v.numero_documento}</b>
                    </div>
                    <small className="fs-sub-mono">Ctrl: {v.numero_control}{v.documento_afectado ? ` · Afec: ${v.documento_afectado}` : ''}</small>
                  </td>
                  <td>
                    {an ? (
                      <span className="fs-anulada-txt">ANULADA (0,00)</span>
                    ) : (
                      <>
                        <b>{v.tercero_nombre || '—'}</b>
                        <small className="fs-sub-mono">
                          {v.tercero_rif || '—'}
                          {v.tercero_especial && <em className="fs-esp-tag">Especial {v.tercero_pct_ret_iva}%</em>}
                        </small>
                      </>
                    )}
                  </td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(v.base_imponible) || 0))}</td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(v.ventas_exentas) || 0))}</td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(v.monto_iva) || 0))}</td>
                  <td className="r pn-mono"><b>{fmtVes(sg * (Number(v.total_ventas_con_iva) || 0))}</b></td>
                  <td className="r pn-mono">{Number(v.iva_retenido) > 0 && !an ? fmtVes(sg * Number(v.iva_retenido)) : '—'}</td>
                  <td>
                    {v.numero_comprobante_retencion ? (
                      <span className="pn-mono fs-comp-ok">{v.numero_comprobante_retencion}</span>
                    ) : faltaComp ? (
                      <span className="fs-pill is-ambar">Falta comprobante</span>
                    ) : '—'}
                  </td>
                  <td className="r pn-mono">{Number(v.islr_retenido) > 0 && !an ? fmtVes(sg * Number(v.islr_retenido)) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
          {ventas.length > 0 && (
            <tfoot>
              <tr className="fs-tfoot">
                <td colSpan={3}><b>TOTALES DEL PERÍODO</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.ventas_base_imponible)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.ventas_exentas)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.debitos_fiscales_iva)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.ventas_total_con_iva)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.retenciones_iva_periodo)}</b></td>
                <td />
                <td className="r pn-mono"><b>{fmtVes(res.retenciones_islr_recibidas)}</b></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// ── PESTAÑA 3: LIBRO DE COMPRAS SENIAT ───────────────────────────────────────────────────────────────────────
function VistaLibroCompras({ compras, res, buscar, setBuscar, filtro, setFiltro, alEditar, alNueva, alEscanear, alCsv, alImprimir }) {
  return (
    <div className="fs-libro">
      <div className="fs-toolbar">
        <label className="ld-buscar nt-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar factura, proveedor, RIF o concepto…"
            value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && <button type="button" className="ld-buscar__borrar" aria-label="Limpiar" onClick={() => setBuscar('')}><FiX aria-hidden="true" /></button>}
        </label>
        <div className="fs-filtros">
          {[['todas', 'Todas'], ['deducibles', 'Deducibles ISLR'], ['igtf', 'Con IGTF 3%'], ['islr_pendiente', 'Ret. ISLR pendiente']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtro === k ? ' is-on' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>
        <div className="fs-toolbar__acc">
          <button type="button" className="ld-btn fs-btn-sm fs-btn-ia" onClick={alEscanear}><FiCpu aria-hidden="true" /> Leer PDF IA</button>
          <button type="button" className="ld-btn fs-btn-sm" onClick={alCsv}><FiDownload aria-hidden="true" /> Excel / CSV</button>
          <button type="button" className="ld-btn fs-btn-sm" onClick={alImprimir}><FiPrinter aria-hidden="true" /> PDF SENIAT</button>
          <button type="button" className="ld-btn ld-btn--primario fs-btn-sm" onClick={alNueva}><FiPlus aria-hidden="true" /> Nueva compra</button>
        </div>
      </div>

      <div className="nt-tabla-wrap">
        <table className="nt-tabla fs-tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Doc / Control</th>
              <th>Proveedor (RIF)</th>
              <th>Concepto</th>
              <th className="r">Base Imp.</th>
              <th className="r">Exentas</th>
              <th className="r">IVA Créd.</th>
              <th className="r">Total c/IVA</th>
              <th className="r">IGTF 3%</th>
              <th className="r">Ret. ISLR</th>
            </tr>
          </thead>
          <tbody>
            {compras.length === 0 ? (
              <tr>
                <td colSpan={10} className="nt-tabla__vacio">
                  Sin compras o gastos registrados en este período. Pulsa <b>+ Nueva compra</b> para cargar facturas de proveedores y sumar créditos fiscales.
                </td>
              </tr>
            ) : compras.map((c) => {
              const esNc = c.tipo_documento === 'nota_credito';
              const sg = esNc ? -1 : 1;
              const tipoObj = TIPOS_DOC.find((x) => x.k === c.tipo_documento);
              return (
                <tr key={c.id} className="fs-tr-click" onClick={() => alEditar(c)}>
                  <td className="pn-mono">{fmtFechaVe(c.fecha_emision)}</td>
                  <td>
                    <div className="fs-doc-cel">
                      <span className={`fs-pill is-${esNc ? 'rojo' : 'azul'}`}>{tipoObj?.corto ?? 'FAC'}</span>
                      <b className="pn-mono">{c.numero_documento}</b>
                    </div>
                    <small className="fs-sub-mono">Ctrl: {c.numero_control}</small>
                  </td>
                  <td>
                    <b>{c.tercero_nombre || '—'}</b>
                    <small className="fs-sub-mono">{c.tercero_rif || '—'}</small>
                  </td>
                  <td>
                    <span>{c.concepto_gasto || c.categoria_gasto || '—'}</span>
                    <small className="fs-sub-mono">
                      {c.deducible_islr ? 'Deducible ISLR' : 'No deducible'}
                    </small>
                  </td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(c.base_imponible) || 0))}</td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(c.compras_exentas) || 0))}</td>
                  <td className="r pn-mono">{fmtVes(sg * (Number(c.monto_iva_credito) || 0))}</td>
                  <td className="r pn-mono"><b>{fmtVes(sg * (Number(c.total_compras_con_iva) || 0))}</b></td>
                  <td className="r pn-mono">{Number(c.igtf_pagado) > 0 ? fmtVes(sg * Number(c.igtf_pagado)) : '—'}</td>
                  <td className="r pn-mono">
                    {Number(c.islr_retenido_tercero) > 0 ? (
                      <div>
                        <b>{fmtVes(sg * Number(c.islr_retenido_tercero))}</b>
                        <small className={`fs-sub-mono ${c.islr_enterado ? 'is-ok-txt' : 'is-warn-txt'}`}>
                          {c.islr_enterado ? 'Enterado' : 'Por enterar'}
                        </small>
                      </div>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {compras.length > 0 && (
            <tfoot>
              <tr className="fs-tfoot">
                <td colSpan={4}><b>TOTALES DEL PERÍODO</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.compras_base_imponible)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.compras_exentas)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.creditos_fiscales_iva)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.compras_total_con_iva)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.igtf_pagado_mes)}</b></td>
                <td className="r pn-mono"><b>{fmtVes(res.islr_retenido_terceros_mes)}</b></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// ── PESTAÑA 4: DIRECTORIO DE TERCEROS FISCALES (CLIENTES Y PROVEEDORES) ─────────────────────────────────────
function VistaTerceros({ terceros, buscar, setBuscar, filtro, setFiltro, alEditar, alNuevo }) {
  return (
    <div className="fs-libro">
      <div className="fs-toolbar">
        <label className="ld-buscar nt-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar por RIF, nombre o razón social…"
            value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && <button type="button" className="ld-buscar__borrar" aria-label="Limpiar" onClick={() => setBuscar('')}><FiX aria-hidden="true" /></button>}
        </label>
        <div className="fs-filtros">
          {[['todos', 'Todos'], ['cliente', 'Clientes'], ['proveedor', 'Proveedores'], ['especiales', 'Contribuyentes Especiales']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtro === k ? ' is-on' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>
        <button type="button" className="ld-btn ld-btn--primario fs-btn-sm" onClick={alNuevo}>
          <FiPlus aria-hidden="true" /> Nuevo RIF
        </button>
      </div>

      <div className="nt-tabla-wrap">
        <table className="nt-tabla fs-tabla">
          <thead>
            <tr>
              <th>RIF</th>
              <th>Nombre o Razón Social</th>
              <th>Relación</th>
              <th>Clasificación IVA</th>
              <th>ISLR Habitual</th>
              <th>Contacto / Dirección</th>
            </tr>
          </thead>
          <tbody>
            {terceros.length === 0 ? (
              <tr>
                <td colSpan={6} className="nt-tabla__vacio">
                  Aún no hay terceros registrados con ese filtro. Registra tus clientes y proveedores con su RIF para autocompletar los Libros.
                </td>
              </tr>
            ) : terceros.map((t) => (
              <tr key={t.id} className="fs-tr-click" onClick={() => alEditar(t)}>
                <td className="pn-mono"><b>{t.rif}</b></td>
                <td><b>{t.nombre_razon_social}</b></td>
                <td><span className="fs-pill is-gris">{t.tipo_tercero === 'ambos' ? 'Cliente y Prov.' : t.tipo_tercero === 'cliente' ? 'Cliente' : 'Proveedor'}</span></td>
                <td>
                  {t.es_contribuyente_especial ? (
                    <span className="fs-pill is-ambar">Especial · Retiene {t.porcentaje_retencion_iva}%</span>
                  ) : (
                    <span className="fs-pill is-verde">Ordinario (0% ret.)</span>
                  )}
                </td>
                <td className="pn-mono">{Number(t.porcentaje_retencion_islr) > 0 ? `${t.porcentaje_retencion_islr}%` : '—'}</td>
                <td>
                  <span>{t.telefono || '—'}</span>
                  {t.direccion_fiscal && <small className="fs-sub-mono">{t.direccion_fiscal}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── PESTAÑA 5: CONFIGURACIÓN FISCAL DE WEB BONDING, C.A. ─────────────────────────────────────────────────────
function VistaConfiguracion({ cfg, alGuardar, alSincronizarBcv, trayendoBcv }) {
  const [f, setF] = useState({
    razon_social: cfg.razon_social ?? 'WEB BONDING, C.A.',
    rif: cfg.rif ?? 'J-50804362-6',
    domicilio_fiscal: cfg.domicilio_fiscal ?? 'Carrera 15, entre Calles 27 y 28, Edif. Torre Centro, Piso 1, Oficina 1-A, Sector Centro, Barquisimeto, Estado Lara.',
    municipio_tributario: cfg.municipio_tributario ?? 'Municipio Iribarren (Portal SEMAT)',
    tipo_contribuyente: cfg.tipo_contribuyente ?? 'ORDINARIO',
    alicuota_iva_general: cfg.alicuota_iva_general ?? 16,
    alicuota_municipal: cfg.alicuota_municipal ?? 1.5,
    porcentaje_reserva_islr: cfg.porcentaje_reserva_islr ?? 15,
    tasa_bcv_referencia: cfg.tasa_bcv_referencia ?? 0,
  });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setF({
      razon_social: cfg.razon_social ?? 'WEB BONDING, C.A.',
      rif: cfg.rif ?? 'J-50804362-6',
      domicilio_fiscal: cfg.domicilio_fiscal ?? '',
      municipio_tributario: cfg.municipio_tributario ?? 'Municipio Iribarren (Portal SEMAT)',
      tipo_contribuyente: cfg.tipo_contribuyente ?? 'ORDINARIO',
      alicuota_iva_general: cfg.alicuota_iva_general ?? 16,
      alicuota_municipal: cfg.alicuota_municipal ?? 1.5,
      porcentaje_reserva_islr: cfg.porcentaje_reserva_islr ?? 15,
      tasa_bcv_referencia: cfg.tasa_bcv_referencia ?? 0,
    });
  }, [cfg]);

  const enviar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    await alGuardar({
      ...f,
      alicuota_iva_general: Number(f.alicuota_iva_general) || 16,
      alicuota_municipal: Number(f.alicuota_municipal) || 1.5,
      porcentaje_reserva_islr: Number(f.porcentaje_reserva_islr) || 15,
      tasa_bcv_referencia: Number(f.tasa_bcv_referencia) || 0,
    });
    setGuardando(false);
  };

  return (
    <div className="fs-grid-2">
      <form className="pn-bloque fs-card" onSubmit={enviar}>
        <div className="pn-bloque__cab">
          <h2>Datos del Contribuyente y Alícuotas</h2>
        </div>
        <div className="pn-campos" style={{ marginTop: 12 }}>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Razón Social</span>
            <input className="ld-campo" required value={f.razon_social}
              onChange={(e) => setF((x) => ({ ...x, razon_social: e.target.value }))} />
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">RIF</span>
            <input className="ld-campo pn-mono" required value={f.rif}
              onChange={(e) => setF((x) => ({ ...x, rif: e.target.value.toUpperCase() }))} />
          </label>
          <label className="pn-campo">
            <span className="pn-campo__nombre">Domicilio Fiscal</span>
            <textarea className="ld-campo" rows={2} value={f.domicilio_fiscal}
              onChange={(e) => setF((x) => ({ ...x, domicilio_fiscal: e.target.value }))} />
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Municipio Tributario</span>
            <input className="ld-campo" value={f.municipio_tributario}
              onChange={(e) => setF((x) => ({ ...x, municipio_tributario: e.target.value }))} />
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Clasificación SENIAT</span>
            <select className="ld-campo" value={f.tipo_contribuyente}
              onChange={(e) => setF((x) => ({ ...x, tipo_contribuyente: e.target.value }))}>
              <option value="ORDINARIO">Contribuyente Ordinario</option>
              <option value="ESPECIAL">Sujeto Pasivo Especial</option>
            </select>
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Alícuota IVA General (%)</span>
            <input className="ld-campo pn-mono" type="number" step="0.01" min="0" max="30"
              value={f.alicuota_iva_general}
              onChange={(e) => setF((x) => ({ ...x, alicuota_iva_general: e.target.value }))} />
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Alícuota Municipal SEMAT (%)</span>
            <input className="ld-campo pn-mono" type="number" step="0.01" min="0" max="20"
              value={f.alicuota_municipal}
              onChange={(e) => setF((x) => ({ ...x, alicuota_municipal: e.target.value }))} />
          </label>
          <label className="pn-campo pn-campo--medio">
            <span className="pn-campo__nombre">Provisión ISLR anual (%)</span>
            <input className="ld-campo pn-mono" type="number" step="0.5" min="0" max="50"
              value={f.porcentaje_reserva_islr}
              onChange={(e) => setF((x) => ({ ...x, porcentaje_reserva_islr: e.target.value }))} />
          </label>
          <div className="pn-campo pn-campo--medio">
            <div className="fs-label-bar">
              <span className="pn-campo__nombre">Tasa BCV Referencia (Bs./US$)</span>
              <button type="button" className="fs-link-btn" onClick={alSincronizarBcv} disabled={trayendoBcv}>
                <FiRefreshCw aria-hidden="true" className={trayendoBcv ? 'ld-girando' : ''} /> Traer hoy
              </button>
            </div>
            <input className="ld-campo pn-mono" type="number" step="0.0001" min="0"
              value={f.tasa_bcv_referencia}
              onChange={(e) => setF((x) => ({ ...x, tasa_bcv_referencia: e.target.value }))} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
            <FiCheck aria-hidden="true" /> {guardando ? 'Guardando…' : 'Guardar configuración fiscal'}
          </button>
        </div>
      </form>

      <section className="pn-bloque fs-card fs-guia">
        <div className="pn-bloque__cab">
          <h2><FiFileText aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />Reglas Fiscales Activas (Venezuela)</h2>
        </div>
        <ul className="fs-guia__lista">
          <li><b>IVA 16% blindado:</b> el sistema exige <code>IVA = round(Base × 0,16, 2)</code> y bloquea el error común de dividir entre <code>0,84</code> tanto en el navegador como en PostgreSQL.</li>
          <li><b>Contribuyente Ordinario:</b> Web Bonding, C.A. nunca retiene IVA a proveedores ni cobra 3% de IGTF al facturar.</li>
          <li><b>Clientes Contribuyentes Especiales:</b> retienen 75% o 100% del IVA y entregan comprobante (<code>AAAAMM00000001</code>). El módulo lo descuenta de tu Forma 30 y arrastra excedentes automáticamente.</li>
          <li><b>IGTF 3% en Compras:</b> solo se registra si pagas en divisas en efectivo a un Contribuyente Especial. No genera crédito fiscal de IVA ni es deducible del ISLR.</li>
          <li><b>Alcaldía de Iribarren (SEMAT):</b> se calcula mensualmente sobre <code>Base + Exento</code> sin IVA y vence los primeros 15 días continuos del mes siguiente.</li>
          <li><b>ISLR Anual y Retenciones a Terceros:</b> retenciones efectuadas (2%/5%) se enteran antes del día 10 del mes siguiente; la Definitiva anual se declara entre el 1 de enero y el 31 de marzo.</li>
        </ul>
      </section>
    </div>
  );
}
