/* eslint-disable react/prop-types */
// /admin/finanzas: Módulo de Tesorería y Finanzas (Separación estricta USDT vs US$ BCV) — WEB BONDING, C.A.
// 6 pestañas: Resumen y Caja Hoy, Cartera, Movimientos, Por Pagar, Recurrentes y Histórico/Config.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle,
  FiArrowDownLeft,
  FiArrowUpRight,
  FiBriefcase,
  FiCheck,
  FiCreditCard,
  FiDollarSign,
  FiDownload,
  FiEdit2,
  FiLayers,
  FiList,
  FiPlus,
  FiPrinter,
  FiRefreshCw,
  FiRepeat,
  FiSearch,
  FiSettings,
  FiShield,
  FiTrash2,
  FiTrendingUp,
  FiX,
} from 'react-icons/fi';
import {
  ESTADOS_PROYECTO,
  PRIORIDADES_DEUDA,
  TIPOS_MOV,
  borrarDeudaFinanzas,
  borrarMovimientoFinanzas,
  borrarProyectoFinanzas,
  cargarPanelFinanzas,
  exportarMovimientosCSV,
  fmtBcv,
  fmtEqUsdt,
  fmtFechaVe,
  fmtMoneda,
  fmtSignoBcv,
  fmtSignoUsdt,
  fmtUsdt,
  formatearNumeroVe,
  guardarConfigFinanzas,
  guardarDeudaFinanzas,
  guardarMovimientoFinanzas,
  guardarProyectoFinanzas,
  imprimirReporteFinanzasPDF,
  obtenerTasasVe,
  redondear2,
} from '../../lib/finanzas';
import { CampoDineroFin, DrawerDeuda, DrawerMovimiento, DrawerProyecto } from './FinanzasDrawers';
import { mensajeDeError } from './datos';
import '../../assets/Finanzas.css';

const TABS = [
  { id: 'resumen', t: 'Resumen y Caja Hoy', icono: FiTrendingUp },
  { id: 'cartera', t: 'Cartera', icono: FiBriefcase },
  { id: 'movimientos', t: 'Movimientos', icono: FiList },
  { id: 'deudas', t: 'Por Pagar', icono: FiCreditCard },
  { id: 'recurrentes', t: 'Recurrentes', icono: FiRepeat },
  { id: 'config', t: 'Histórico y Config', icono: FiSettings },
];

function PillMoneda({ moneda }) {
  const cls = moneda === 'BCV' ? 'is-bcv' : moneda === 'MIX' ? 'is-mix' : 'is-usdt';
  const txt = moneda === 'BCV' ? 'US$ BCV' : moneda === 'MIX' ? 'MIX' : 'USDT';
  return <span className={`fn-pill ${cls}`}>{txt}</span>;
}

export default function Finanzas() {
  const [tab, setTab] = useState('resumen');
  const [resumen, setResumen] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // Drawers activos
  const [movEdit, setMovEdit] = useState(null);
  const [proyEdit, setProyEdit] = useState(null);
  const [deudaEdit, setDeudaEdit] = useState(null);

  // Filtros locales
  const [buscar, setBuscar] = useState('');
  const [filtroProy, setFiltroProy] = useState('activo'); // activo | cerrado | pausado | todos
  const [filtroMovPeriodo, setFiltroMovPeriodo] = useState('actual'); // actual | historico | todos
  const [filtroMovMoneda, setFiltroMovMoneda] = useState('todas'); // todas | USDT | BCV
  const [filtroMovSentido, setFiltroMovSentido] = useState('todos'); // todos | entrada | salida

  // Sincronización tasas en vivo
  const [trayendoTasas, setTrayendoTasas] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await cargarPanelFinanzas();
      setResumen(r);
      setError('');
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setCargando(false);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const notificar = (msg) => {
    setAviso(msg);
    setError('');
  };

  const sincronizarTasas = async () => {
    setTrayendoTasas(true);
    setError('');
    try {
      const t = await obtenerTasasVe();
      const payload = { tasa_bcv: t.tasa_bcv };
      if (t.tasa_usdt) payload.tasa_usdt = t.tasa_usdt;
      await guardarConfigFinanzas(payload);
      await cargar();
      notificar(
        `Tasas actualizadas: BCV Bs. ${formatearNumeroVe(t.tasa_bcv, 4)}${t.tasa_usdt ? ` · Paralelo/USDT Bs. ${formatearNumeroVe(t.tasa_usdt, 2)}` : ''}.`,
      );
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setTrayendoTasas(false);
  };

  // Filtrado de cartera
  const proyectosFiltrados = useMemo(() => {
    if (!resumen) return [];
    const q = buscar.trim().toLowerCase();
    return resumen.proyectos.filter((p) => {
      if (filtroProy !== 'todos' && p.estado !== filtroProy) return false;
      if (q) {
        const hay = `${p.nombre} ${p.cliente || ''} ${p.notas || ''} ${p.nota_fiscal || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [resumen, filtroProy, buscar]);

  // Filtrado de movimientos
  const movimientosFiltrados = useMemo(() => {
    if (!resumen) return [];
    const q = buscar.trim().toLowerCase();
    return resumen.movimientos.filter((m) => {
      if (filtroMovPeriodo === 'actual' && m.es_historico) return false;
      if (filtroMovPeriodo === 'historico' && !m.es_historico) return false;
      if (filtroMovMoneda !== 'todas' && m.moneda !== filtroMovMoneda) return false;
      if (filtroMovSentido !== 'todos') {
        const t = TIPOS_MOV.find((x) => x.k === m.tipo);
        if (t?.grupo !== filtroMovSentido) return false;
      }
      if (q) {
        const hay = `${m.concepto} ${m.proyecto_nombre || ''} ${m.deuda_acreedor || ''} ${m.referencia || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [resumen, filtroMovPeriodo, filtroMovMoneda, filtroMovSentido, buscar]);

  // Alerta de deudas con interés activo
  const deudaConInteres = useMemo(
    () => (resumen?.deudas_activas || []).find((d) => d.tasa_interes_mensual > 0) || null,
    [resumen],
  );

  return (
    <div className="fn">
      {/* Cabecera */}
      <div className="pn-cab">
        <div>
          <div className="fn-kicker">
            <span className="fn-badge fn-badge--usdt">USDT Real</span>
            <span className="fn-badge fn-badge--bcv">US$ BCV (Bolívares)</span>
            <span>Tesorería gerencial · Web Bonding, C.A.</span>
          </div>
          <h1>Finanzas y Tesorería</h1>
          <p>Caja teórica y real, cartera de proyectos, cuentas por pagar, recurrentes y proyecciones sin mezclar USDT con US$ BCV.</p>
        </div>

        <div className="pn-cab__acc fn-cab-acc">
          <button type="button" className="ld-btn" onClick={() => setMovEdit({ tipo: 'gasto_variable' })}>
            <FiArrowUpRight aria-hidden="true" /> Gasto / Abono
          </button>
          <button type="button" className="ld-btn ld-btn--primario" onClick={() => setMovEdit({ tipo: 'cobro_proyecto' })}>
            <FiPlus aria-hidden="true" /> Registrar cobro
          </button>
        </div>
      </div>

      {/* Barra de tasas en vivo y exportación */}
      {resumen && (
        <div className="fn-tasas-bar">
          <div className="fn-tasas-chips">
            <div className="fn-tasa-chip">
              <span>Tasa BCV</span>
              <strong className="pn-mono">Bs. {formatearNumeroVe(resumen.tasas.bcv, 4)}</strong>
            </div>
            <div className="fn-tasa-chip">
              <span>Tasa USDT</span>
              <strong className="pn-mono">Bs. {formatearNumeroVe(resumen.tasas.usdt, 2)}</strong>
            </div>
            <div className="fn-tasa-chip fn-tasa-chip--brecha">
              <span>1 US$ BCV = {formatearNumeroVe(resumen.tasas.factor_bcv_a_usdt, 4)} USDT</span>
              <strong className="pn-mono">Brecha {formatearNumeroVe(resumen.tasas.brecha_pct, 2)}%</strong>
            </div>
          </div>

          <div className="fn-tasas-acc">
            <button type="button" className="ld-btn fn-btn-sm" onClick={sincronizarTasas} disabled={trayendoTasas}
              title="Consultar tasas oficiales y paralelo del día en Venezuela">
              <FiRefreshCw aria-hidden="true" className={trayendoTasas ? 'ld-girando' : ''} />
              <span>{trayendoTasas ? 'Consultando…' : 'Traer tasas hoy'}</span>
            </button>
            <button type="button" className="pn-ico pn-ico--chico" title="Recargar finanzas" aria-label="Recargar"
              onClick={cargar} disabled={cargando}>
              <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
            </button>
            <button type="button" className="ld-btn fn-btn-sm" onClick={() => imprimirReporteFinanzasPDF(resumen)}>
              <FiPrinter aria-hidden="true" /> Exportar PDF
            </button>
          </div>
        </div>
      )}

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {aviso && (
        <p className="pn-aviso" role="status">
          <FiCheck aria-hidden="true" /> <span>{aviso}</span>
          <button type="button" className="fn-aviso-x" aria-label="Cerrar aviso" onClick={() => setAviso('')}><FiX aria-hidden="true" /></button>
        </p>
      )}

      {deudaConInteres && (
        <div className="fn-alerta-roja" role="status">
          <FiAlertTriangle aria-hidden="true" />
          <div className="fn-alerta-roja__txt">
            <b>Prioridad #1 de pago ({deudaConInteres.acreedor}):</b> saldo de{' '}
            <strong className="pn-mono">{fmtMoneda(deudaConInteres.saldo_actual, deudaConInteres.moneda)}</strong>{' '}
            al <b>{formatearNumeroVe(deudaConInteres.tasa_interes_mensual, 0)}% mensual</b>{' '}
            (≈ {fmtMoneda(deudaConInteres.interes_mensual, deudaConInteres.moneda)}/mes).{' '}
            {deudaConInteres.moneda === 'BCV'
              ? 'Págala directo desde ingresos en bolívares BCV sin quemar tus USDT.'
              : 'Liquídala cuanto antes para frenar intereses.'}
          </div>
          <button type="button" className="ld-btn fn-btn-sm fn-btn-alerta"
            onClick={() => setMovEdit({ tipo: 'pago_deuda', deuda_id: deudaConInteres.id })}>
            Registrar abono
          </button>
        </div>
      )}

      {/* Pestañas */}
      <div className="nt-tabs" role="tablist" aria-label="Secciones de finanzas">
        {TABS.map((t) => {
          const Ico = t.icono;
          const activa = tab === t.id;
          const conteo = !resumen ? null
            : t.id === 'cartera' ? resumen.proyectos_activos.length
              : t.id === 'movimientos' ? resumen.movimientos_periodo.length
                : t.id === 'deudas' ? resumen.deudas_activas.length
                  : null;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={activa}
              className={`nt-tab${activa ? ' is-activa' : ''}`}
              onClick={() => { setTab(t.id); setBuscar(''); }}>
              <Ico aria-hidden="true" />
              <span>{t.t}</span>
              {conteo !== null && <b className="fn-tab-n">{conteo}</b>}
            </button>
          );
        })}
      </div>

      {cargando && !resumen ? (
        <p className="pn-nota">Cargando tesorería y cálculos en doble moneda…</p>
      ) : !resumen ? null : tab === 'resumen' ? (
        <VistaResumen
          resumen={resumen}
          alGuardarConciliacion={async (payload) => {
            await guardarConfigFinanzas(payload);
            await cargar();
            notificar('Conciliación de efectivo real guardada.');
          }}
          alIrTab={(t) => setTab(t)}
          alNuevoCobro={() => setMovEdit({ tipo: 'cobro_proyecto' })}
        />
      ) : tab === 'cartera' ? (
        <VistaCartera
          resumen={resumen}
          proyectos={proyectosFiltrados}
          buscar={buscar}
          setBuscar={setBuscar}
          filtro={filtroProy}
          setFiltro={setFiltroProy}
          alNuevo={() => setProyEdit({})}
          alEditar={(p) => setProyEdit(p)}
          alCobrar={(p) => setMovEdit({ tipo: 'cobro_proyecto', proyecto_id: p.id })}
        />
      ) : tab === 'movimientos' ? (
        <VistaMovimientos
          resumen={resumen}
          movimientos={movimientosFiltrados}
          buscar={buscar}
          setBuscar={setBuscar}
          filtroPeriodo={filtroMovPeriodo}
          setFiltroPeriodo={setFiltroMovPeriodo}
          filtroMoneda={filtroMovMoneda}
          setFiltroMoneda={setFiltroMovMoneda}
          filtroSentido={filtroMovSentido}
          setFiltroSentido={setFiltroMovSentido}
          alNuevo={(tipo) => setMovEdit({ tipo })}
          alEditar={(m) => setMovEdit(m)}
          alCsv={() => exportarMovimientosCSV(resumen)}
        />
      ) : tab === 'deudas' ? (
        <VistaDeudas
          resumen={resumen}
          alNueva={() => setDeudaEdit({})}
          alEditar={(d) => setDeudaEdit(d)}
          alAbonar={(d) => setMovEdit({ tipo: 'pago_deuda', deuda_id: d.id })}
        />
      ) : tab === 'recurrentes' ? (
        <VistaRecurrentes
          resumen={resumen}
          alEditarProyecto={(p) => setProyEdit(p)}
          alCobrarRec={(p) => setMovEdit({ tipo: 'cobro_recurrente', proyecto_id: p.id })}
        />
      ) : (
        <VistaConfig
          resumen={resumen}
          trayendoTasas={trayendoTasas}
          alSincronizarTasas={sincronizarTasas}
          alGuardar={async (payload) => {
            await guardarConfigFinanzas(payload);
            await cargar();
            notificar('Configuración de tesorería actualizada.');
          }}
        />
      )}

      {/* Drawers laterales */}
      {movEdit !== null && resumen && (
        <DrawerMovimiento
          inicial={movEdit}
          resumen={resumen}
          cerrar={() => setMovEdit(null)}
          alGuardar={async (id, payload) => {
            await guardarMovimientoFinanzas(id, payload);
            setMovEdit(null);
            await cargar();
            notificar(id ? 'Movimiento actualizado.' : 'Movimiento registrado y balances recalculados.');
          }}
          alBorrar={async (id) => {
            await borrarMovimientoFinanzas(id);
            setMovEdit(null);
            await cargar();
            notificar('Movimiento eliminado.');
          }}
        />
      )}

      {proyEdit !== null && (
        <DrawerProyecto
          inicial={proyEdit}
          cerrar={() => setProyEdit(null)}
          alGuardar={async (id, payload) => {
            await guardarProyectoFinanzas(id, payload);
            setProyEdit(null);
            await cargar();
            notificar(id ? 'Proyecto actualizado.' : 'Proyecto añadido a cartera.');
          }}
          alBorrar={async (id) => {
            await borrarProyectoFinanzas(id);
            setProyEdit(null);
            await cargar();
            notificar('Proyecto eliminado.');
          }}
        />
      )}

      {deudaEdit !== null && resumen && (
        <DrawerDeuda
          inicial={deudaEdit}
          tasas={resumen.tasas}
          cerrar={() => setDeudaEdit(null)}
          alGuardar={async (id, payload) => {
            await guardarDeudaFinanzas(id, payload);
            setDeudaEdit(null);
            await cargar();
            notificar(id ? 'Cuenta por pagar actualizada.' : 'Cuenta por pagar registrada.');
          }}
          alBorrar={async (id) => {
            await borrarDeudaFinanzas(id);
            setDeudaEdit(null);
            await cargar();
            notificar('Cuenta por pagar eliminada.');
          }}
        />
      )}
    </div>
  );
}

// ── 1. Pestaña Resumen y Caja Hoy ───────────────────────────────────────────────────────────────────────────

function VistaResumen({ resumen, alGuardarConciliacion, alIrTab, alNuevoCobro }) {
  const { caja, cobros, cxc, cxp, posicion, proyeccion, estructura, config } = resumen;
  const [realUsdt, setRealUsdt] = useState(config.efectivo_real_usdt);
  const [realBcv, setRealBcv] = useState(config.efectivo_real_bcv);
  const [guardandoReal, setGuardandoReal] = useState(false);

  useEffect(() => {
    setRealUsdt(config.efectivo_real_usdt);
    setRealBcv(config.efectivo_real_bcv);
  }, [config.efectivo_real_usdt, config.efectivo_real_bcv]);

  const guardarReal = async (e) => {
    e.preventDefault();
    setGuardandoReal(true);
    try {
      await alGuardarConciliacion({
        efectivo_real_usdt: realUsdt,
        efectivo_real_bcv: realBcv,
      });
    } finally {
      setGuardandoReal(false);
    }
  };

  return (
    <div className="fn-resumen">
      {/* 4 KPIs ejecutivos con desglose estricto de bolsillos */}
      <div className="fn-kpis">
        <article className="fn-kpi is-hero">
          <div className="fn-kpi__top">
            <span>Tangible Hoy en Caja</span>
            <span className="fn-pill is-lima">Solo cobrado</span>
          </div>
          <b>{fmtEqUsdt(caja.hoy_eq_total)}</b>
          <div className="fn-kpi__bolsillos">
            <span><i className="fn-dot is-usdt" /> {fmtUsdt(caja.hoy_usdt)}</span>
            <span><i className="fn-dot is-bcv" /> {fmtBcv(caja.hoy_bcv)} (Bs. {formatearNumeroVe(redondear2(caja.hoy_bcv * resumen.tasas.bcv), 2)})</span>
          </div>
        </article>

        <article className="fn-kpi" onClick={() => alIrTab('cartera')} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') alIrTab('cartera'); }}>
          <div className="fn-kpi__top">
            <span>Por Cobrar (Futuro)</span>
            <span className="fn-pill is-azul">{resumen.proyectos_activos.length} proy.</span>
          </div>
          <b>{fmtEqUsdt(cxc.eq_total)}</b>
          <div className="fn-kpi__bolsillos">
            <span><i className="fn-dot is-usdt" /> {fmtUsdt(cxc.usdt)}</span>
            <span><i className="fn-dot is-bcv" /> {fmtBcv(cxc.bcv)}</span>
          </div>
        </article>

        <article className={`fn-kpi${cxp.costo_interes_mensual_eq > 0 ? ' is-alerta' : ''}`}
          onClick={() => alIrTab('deudas')} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') alIrTab('deudas'); }}>
          <div className="fn-kpi__top">
            <span>Por Pagar (Deudas)</span>
            <span className={`fn-pill ${cxp.costo_interes_mensual_eq > 0 ? 'is-rojo' : 'is-gris'}`}>
              {cxp.costo_interes_mensual_eq > 0 ? 'Con interés' : `${cxp.cantidad_activas} act.`}
            </span>
          </div>
          <b>{fmtEqUsdt(cxp.eq_total)}</b>
          <div className="fn-kpi__bolsillos">
            <span><i className="fn-dot is-usdt" /> {fmtUsdt(cxp.usdt)}</span>
            <span><i className="fn-dot is-bcv" /> {fmtBcv(cxp.bcv)}</span>
          </div>
        </article>

        <article className="fn-kpi is-ok">
          <div className="fn-kpi__top">
            <span>Proyección si cobras todo</span>
            <span className="fn-pill is-verde">Incluye CxC − CxP</span>
          </div>
          <b>{fmtEqUsdt(posicion.neto_eq_total)}</b>
          <div className="fn-kpi__bolsillos">
            <span><i className="fn-dot is-usdt" /> {fmtSignoUsdt(posicion.neto_usdt)}</span>
            <span><i className="fn-dot is-bcv" /> {fmtSignoBcv(posicion.neto_bcv)}</span>
          </div>
        </article>
      </div>

      {/* Bloque explícito: Cuánto debería haber en caja hoy (100% tangible) */}
      <section className="pn-bloque fn-card">
        <div className="pn-bloque__cab">
          <div>
            <h2>¿Cuánto debería haber HOY en caja? (100 % tangible, cero pendiente)</h2>
            <span className="fn-sub-tag">
              Solo dinero ya cobrado: saldo {fmtFechaVe(config.corte_anterior_fecha)} ({fmtUsdt(caja.disponible_anterior_usdt)}) + cobros reales ({fmtUsdt(cobros.periodo_usdt)} y {fmtBcv(cobros.periodo_bcv)}) − estructura ({fmtUsdt(estructura.total_aplicada_eq)})
              {(caja.salidas_reg_usdt > 0 || caja.salidas_reg_bcv > 0)
                ? ` − salidas/gastos registrados (${fmtUsdt(caja.salidas_reg_usdt)} y ${fmtBcv(caja.salidas_reg_bcv)})`
                : ''}. Sin contar lo que falta por cobrar ni ingresos esperados.
            </span>
          </div>
          <button type="button" className="fn-link-btn" onClick={alNuevoCobro}>
            <FiPlus aria-hidden="true" /> Registrar movimiento
          </button>
        </div>

        <div className="nt-tabla-wrap fn-caja-wrap">
          <table className="nt-tabla fn-tabla">
            <thead>
              <tr>
                <th>Efectivo Tangible Hoy (Sin Cartera Futura)</th>
                <th className="r">Bolsillo USDT</th>
                <th className="r">Bolsillo US$ BCV (y Bs.)</th>
                <th className="r">Total Tangible Eq. USDT</th>
              </tr>
            </thead>
            <tbody>
              <tr className="fn-row-dest">
                <td>
                  <strong>A. Tangible hoy en tus cuentas (solo lo ya cobrado − estructura)</strong>
                  <small className="fn-sub-txt">
                    No incluye ni un dólar de cuentas por cobrar ni recurrentes futuros. Antes de gastos variables, IVA o retiros que hayas pagado aparte.
                  </small>
                </td>
                <td className="r pn-mono"><b>{fmtUsdt(caja.hoy_usdt)}</b></td>
                <td className="r pn-mono">
                  <b>{fmtBcv(caja.hoy_bcv)}</b>
                  <small className="fn-sub-txt">Bs. {formatearNumeroVe(redondear2(caja.hoy_bcv * resumen.tasas.bcv), 2)} · eq. {fmtUsdt(caja.hoy_bcv_eq)}</small>
                </td>
                <td className="r pn-mono fn-val-pos"><strong>{fmtEqUsdt(caja.hoy_eq_total)}</strong></td>
              </tr>

              <tr>
                <td>
                  <strong>B. Tangible libre HOY si liquidas ya las 2 deudas (sin cobrar nada más)</strong>
                  <small className="fn-sub-txt">
                    Pagas Alejandro ({fmtBcv(cxp.bcv)}) directo en Bs. BCV y reservas Wilmer ({fmtUsdt(cxp.usdt)}) sin esperar cobros futuros.
                  </small>
                </td>
                <td className={`r pn-mono ${caja.tras_deudas_usdt < 0 ? 'fn-val-neg' : ''}`}>{fmtSignoUsdt(caja.tras_deudas_usdt)}</td>
                <td className={`r pn-mono ${caja.tras_deudas_bcv >= 0 ? 'fn-val-pos' : 'fn-val-neg'}`}>
                  {fmtSignoBcv(caja.tras_deudas_bcv)}
                  <small className="fn-sub-txt">Bs. {formatearNumeroVe(redondear2(caja.tras_deudas_bcv * resumen.tasas.bcv), 2)}</small>
                </td>
                <td className={`r pn-mono ${caja.tras_deudas_eq >= 0 ? 'fn-val-pos' : 'fn-val-neg'}`}>
                  <strong>{fmtSignoUsdt(caja.tras_deudas_eq)}</strong>
                </td>
              </tr>

              <tr className="fn-row-warn">
                <td>
                  <strong>C. Referencia: caja hoy SIN los cobros nuevos de proyectos del período</strong>
                  <small className="fn-sub-txt">
                    Solo saldo inicial ({fmtUsdt(caja.disponible_anterior_usdt)}) menos {estructura.meses} meses de estructura ({fmtUsdt(estructura.periodo_teorica)}).{' '}
                    Si ya entraron los recurrentes empresa del período ({fmtUsdt(caja.rec_periodo_teorico_usdt)}):{' '}
                    <b className={caja.sin_cobros_con_rec_usdt < 0 ? 'fn-val-neg' : 'fn-val-pos'}>{fmtSignoUsdt(caja.sin_cobros_con_rec_usdt)}</b>.
                  </small>
                </td>
                <td className="r pn-mono fn-val-neg"><strong>{fmtSignoUsdt(caja.sin_cobros_solo_est_usdt)}</strong></td>
                <td className="r pn-mono">US$ 0,00 BCV</td>
                <td className="r pn-mono fn-val-neg"><strong>{fmtSignoUsdt(caja.sin_cobros_solo_est_usdt)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Fila 2: Conciliación con Efectivo Real + Calce Natural de Monedas */}
      <div className="fn-grid-2">
        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Conciliación real (Binance + Banco R4)</h2>
            <span className="fn-sub-tag">Opcional</span>
          </div>
          <p className="fn-desc">
            Anota cuánto tienes hoy realmente en Binance/Zinli (USDT) y en Banco R4 (US$ BCV) para medir la diferencia en gastos variables, IVA o retiros del período.
          </p>
          <form className="fn-concil-form" onSubmit={guardarReal}>
            <div className="fn-concil-grid">
              <div>
                <span className="fn-lbl">Real en Binance / Zinli</span>
                <CampoDineroFin prefijo="USDT" permiteVacio valor={realUsdt} alCambiar={setRealUsdt} />
              </div>
              <div>
                <span className="fn-lbl">Real en Banco R4 (equiv. BCV)</span>
                <CampoDineroFin prefijo="US$ BCV" permiteVacio valor={realBcv} alCambiar={setRealBcv} />
              </div>
            </div>
            <div className="fn-concil-pie">
              {(realUsdt !== null || realBcv !== null) && (
                <button type="button" className="fn-link-btn" onClick={() => { setRealUsdt(null); setRealBcv(null); }}>
                  Limpiar campos
                </button>
              )}
              <button type="submit" className="ld-btn ld-btn--primario fn-btn-sm" disabled={guardandoReal}>
                {guardandoReal ? 'Guardando…' : 'Guardar conciliación'}
              </button>
            </div>
          </form>

          {caja.real_eq_total !== null && (
            <dl className="fn-kv fn-kv--compact">
              <div>
                <dt>Efectivo real consolidado hoy</dt>
                <dd>{fmtEqUsdt(caja.real_eq_total)}</dd>
              </div>
              <div className="is-total">
                <dt>Diferencia (gastos variables / IVA / retiros)</dt>
                <dd className={caja.diff_var_eq_total > 0 ? 'fn-val-neg' : 'fn-val-pos'}>
                  {fmtEqUsdt(caja.diff_var_eq_total)}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Posición Neta y Calce de Monedas</h2>
            <span className="fn-sub-tag">Caja + CxC − CxP</span>
          </div>
          <dl className="fn-kv">
            <div>
              <dt><PillMoneda moneda="USDT" /> Bolsillo USDT neto</dt>
              <dd className={posicion.neto_usdt >= 0 ? 'fn-val-pos' : 'fn-val-neg'}>{fmtSignoUsdt(posicion.neto_usdt)}</dd>
            </div>
            <div>
              <dt><PillMoneda moneda="BCV" /> Bolsillo US$ BCV neto</dt>
              <dd className={posicion.neto_bcv >= 0 ? 'fn-val-pos' : 'fn-val-neg'}>{fmtSignoBcv(posicion.neto_bcv)}</dd>
            </div>
            <div>
              <dt>Bolsillo BCV convertido a USDT real</dt>
              <dd>{fmtUsdt(posicion.neto_bcv_eq)}</dd>
            </div>
            <div>
              <dt>Cruce puro Cartera futura − Deudas (sin tocar caja hoy)</dt>
              <dd className={posicion.cruce_eq_total >= 0 ? 'fn-val-pos' : 'fn-val-neg'}>{fmtSignoUsdt(posicion.cruce_eq_total)}</dd>
            </div>
            <div className="is-total is-hero-row">
              <dt>Posición Neta Operativa Real</dt>
              <dd>{fmtEqUsdt(posicion.neto_eq_total)}</dd>
            </div>
          </dl>
          <p className="fn-tip-inline" style={{ marginTop: 12 }}>
            <FiShield aria-hidden="true" />
            <span>
              <b>Regla de calce:</b> en US$ BCV tienes {fmtBcv(caja.hoy_bcv)} cobrados + {fmtBcv(cxc.bcv)} por cobrar contra {fmtBcv(cxp.bcv)} de deudas BCV. Paga tus compromisos BCV directo en bolívares y protege tus USDT para estructura y deuda USDT.
            </span>
          </p>
        </section>
      </div>

      {/* Proyección 3 meses (4 escenarios) */}
      <section className="pn-bloque fn-card">
        <div className="pn-bloque__cab">
          <div>
            <h2>Proyección a 3 meses (Equivalente Real USDT)</h2>
            <span className="fn-sub-tag">
              Estructura proyectada 3 meses: {fmtUsdt(proyeccion.est_q1)} · Recurrentes actuales 3m: {fmtUsdt(proyeccion.rec_q1_actual)} · Progresivo 3m: {fmtUsdt(proyeccion.rec_q1_progresivo)}
            </span>
          </div>
        </div>

        <div className="fn-esc-grid">
          {proyeccion.escenarios.map((e) => (
            <article key={e.id} className={`fn-esc-card is-${e.tono}`}>
              <div className="fn-esc-card__top">
                <strong>{e.nombre}</strong>
                <span className={`fn-esc-val ${e.flujo >= 0 ? 'fn-val-pos' : 'fn-val-neg'}`}>
                  {fmtSignoUsdt(e.flujo)}
                </span>
              </div>
              <p className="fn-esc-card__det">{e.detalle}</p>
              <div className="fn-esc-card__nums">
                <span>Entra: <b className="pn-mono">{formatearNumeroVe(e.entra)}</b></span>
                <span>Deudas: <b className="pn-mono">{formatearNumeroVe(e.deudas)}</b></span>
                <span>Est. 3m: <b className="pn-mono">{formatearNumeroVe(e.estructura)}</b></span>
              </div>
              <small className="fn-esc-card__nota">{e.nota}</small>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

// ── 2. Pestaña Cartera de Proyectos ─────────────────────────────────────────────────────────────────────────

function VistaCartera({ resumen, proyectos, buscar, setBuscar, filtro, setFiltro, alNuevo, alEditar, alCobrar }) {
  const { cxc } = resumen;
  return (
    <div className="fn-vista">
      <div className="fn-toolbar">
        <label className="ld-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar proyecto, cliente o nota fiscal…"
            value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && <button type="button" className="ld-buscar__borrar" aria-label="Limpiar" onClick={() => setBuscar('')}><FiX aria-hidden="true" /></button>}
        </label>

        <div className="fn-filtros">
          {[
            ['activo', `Activos (${resumen.proyectos_activos.length})`],
            ['cerrado', `Cerrados (${resumen.proyectos_cerrados.length})`],
            ['pausado', `Pausados (${resumen.proyectos_pausados.length})`],
            ['todos', `Todos (${resumen.proyectos.length})`],
          ].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtro === k ? ' is-on' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
          ))}
        </div>

        <div className="fn-toolbar__acc">
          <button type="button" className="ld-btn ld-btn--primario fn-btn-sm" onClick={alNuevo}>
            <FiPlus aria-hidden="true" /> Nuevo proyecto
          </button>
        </div>
      </div>

      {/* Subtotales de cartera activa separados por moneda */}
      <div className="fn-strip-bolsillos">
        <div>
          <PillMoneda moneda="USDT" />
          <span>Por cobrar USDT: <b className="pn-mono">{fmtUsdt(cxc.usdt)}</b> (cobrado {fmtUsdt(cxc.act_cobrado_usdt)} de {fmtUsdt(cxc.act_contratado_usdt)})</span>
        </div>
        <div>
          <PillMoneda moneda="BCV" />
          <span>Por cobrar BCV: <b className="pn-mono">{fmtBcv(cxc.bcv)}</b> → <b className="pn-mono">{fmtEqUsdt(cxc.bcv_eq)}</b></span>
        </div>
        <div className="fn-strip-bolsillos__tot">
          <span>Total CxC Real:</span>
          <strong className="pn-mono">{fmtEqUsdt(cxc.eq_total)}</strong>
        </div>
      </div>

      <div className="nt-tabla-wrap">
        <table className="nt-tabla fn-tabla">
          <thead>
            <tr>
              <th>Proyecto y Cliente</th>
              <th>Moneda</th>
              <th>Avance / Cuotas</th>
              <th className="r">Contratado</th>
              <th className="r">Cobrado</th>
              <th className="r">Por Cobrar</th>
              <th className="r">Eq. USDT</th>
              <th className="r">Acción</th>
            </tr>
          </thead>
          <tbody>
            {proyectos.length === 0 ? (
              <tr>
                <td colSpan={8} className="nt-tabla__vacio">No hay proyectos que coincidan con ese filtro.</td>
              </tr>
            ) : proyectos.map((p) => {
              const estObj = ESTADOS_PROYECTO.find((x) => x.k === p.estado);
              return (
                <tr key={p.id} className="fn-tr-click" onClick={() => alEditar(p)}>
                  <td>
                    <div className="fn-proy-cel">
                      <strong>{p.nombre}</strong>
                      {p.estado !== 'activo' && (
                        <span className={`fn-pill is-${estObj?.tono || 'gris'}`}>{estObj?.t || p.estado}</span>
                      )}
                    </div>
                    {p.cliente && <small className="fn-sub-txt">{p.cliente}</small>}
                    {p.nota_fiscal && <small className="fn-nota-tag">{p.nota_fiscal}</small>}
                    {p.saldo_condonado > 0 && <small className="fn-sub-txt">Saldo condonado / no cobrable: {formatearNumeroVe(p.saldo_condonado)}</small>}
                    {p.saldo_pausado > 0 && <small className="fn-sub-txt">Saldo pausado fuera de CxC: {formatearNumeroVe(p.saldo_pausado)}</small>}
                  </td>
                  <td><PillMoneda moneda={p.moneda} /></td>
                  <td>
                    <div className="fn-avance">
                      <span className="pn-mono">{p.cuotas_pagadas}/{p.cuotas_totales} · {p.avance_pct}%</span>
                      <div className="fn-barra"><i style={{ width: `${p.avance_pct}%` }} /></div>
                    </div>
                  </td>
                  <td className="r pn-mono">{p.monto_contratado > 0 ? formatearNumeroVe(p.monto_contratado) : '—'}</td>
                  <td className="r pn-mono">{p.cobrado > 0 ? formatearNumeroVe(p.cobrado) : '—'}</td>
                  <td className="r pn-mono">
                    {p.saldo_por_cobrar > 0 ? <strong>{formatearNumeroVe(p.saldo_por_cobrar)}</strong> : '0,00'}
                  </td>
                  <td className="r pn-mono">
                    {p.saldo_eq_usdt > 0 ? formatearNumeroVe(p.saldo_eq_usdt) : '—'}
                  </td>
                  <td className="r" onClick={(e) => e.stopPropagation()}>
                    {p.estado === 'activo' && p.saldo_por_cobrar > 0 ? (
                      <button type="button" className="ld-btn fn-btn-xs" onClick={() => alCobrar(p)}>
                        <FiPlus aria-hidden="true" /> Cobro
                      </button>
                    ) : (
                      <button type="button" className="pn-ico pn-ico--chico" title="Editar proyecto" aria-label="Editar"
                        onClick={() => alEditar(p)}><FiEdit2 aria-hidden="true" /></button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── 3. Pestaña Movimientos ──────────────────────────────────────────────────────────────────────────────────

function VistaMovimientos({
  resumen,
  movimientos,
  buscar,
  setBuscar,
  filtroPeriodo,
  setFiltroPeriodo,
  filtroMoneda,
  setFiltroMoneda,
  filtroSentido,
  setFiltroSentido,
  alNuevo,
  alEditar,
  alCsv,
}) {
  const totales = useMemo(() => {
    let usdt = 0;
    let bcv = 0;
    for (const m of movimientos) {
      const t = TIPOS_MOV.find((x) => x.k === m.tipo);
      const sg = t?.signo ?? 1;
      if (m.moneda === 'BCV') bcv = redondear2(bcv + sg * m.monto);
      else usdt = redondear2(usdt + sg * m.monto);
    }
    const eq = redondear2(usdt + resumen.bcvAUsdt(bcv));
    return { usdt, bcv, eq };
  }, [movimientos, resumen]);

  return (
    <div className="fn-vista">
      <div className="fn-toolbar">
        <label className="ld-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar concepto, proyecto, factura o referencia…"
            value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && <button type="button" className="ld-buscar__borrar" aria-label="Limpiar" onClick={() => setBuscar('')}><FiX aria-hidden="true" /></button>}
        </label>

        <div className="fn-filtros">
          {[['actual', 'Oct – Hoy'], ['historico', 'Histórico 29/09'], ['todos', 'Todos']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtroPeriodo === k ? ' is-on' : ''}`} onClick={() => setFiltroPeriodo(k)}>{t}</button>
          ))}
          {[['todas', 'Todas'], ['USDT', 'USDT'], ['BCV', 'US$ BCV']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtroMoneda === k ? ' is-on' : ''}`} onClick={() => setFiltroMoneda(k)}>{t}</button>
          ))}
          {[['todos', 'Ent./Sal.'], ['entrada', 'Entradas'], ['salida', 'Salidas']].map(([k, t]) => (
            <button key={k} type="button" className={`nt-pill${filtroSentido === k ? ' is-on' : ''}`} onClick={() => setFiltroSentido(k)}>{t}</button>
          ))}
        </div>

        <div className="fn-toolbar__acc">
          <button type="button" className="ld-btn fn-btn-sm" onClick={alCsv}>
            <FiDownload aria-hidden="true" /> Excel / CSV
          </button>
          <button type="button" className="ld-btn ld-btn--primario fn-btn-sm" onClick={() => alNuevo('cobro_proyecto')}>
            <FiPlus aria-hidden="true" /> Movimiento
          </button>
        </div>
      </div>

      <div className="nt-tabla-wrap">
        <table className="nt-tabla fn-tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Tipo</th>
              <th>Concepto / Referencia</th>
              <th>Moneda</th>
              <th className="r">Monto</th>
              <th className="r">Eq. Real USDT</th>
            </tr>
          </thead>
          <tbody>
            {movimientos.length === 0 ? (
              <tr>
                <td colSpan={6} className="nt-tabla__vacio">No hay movimientos registrados con este filtro.</td>
              </tr>
            ) : movimientos.map((m) => {
              const tObj = TIPOS_MOV.find((x) => x.k === m.tipo);
              const esEntrada = (tObj?.signo ?? 1) > 0;
              const eq = resumen.aEqUsdt(m.monto, m.moneda);
              return (
                <tr key={m.id} className={`fn-tr-click${m.es_historico ? ' is-hist' : ''}`} onClick={() => alEditar(m)}>
                  <td className="pn-mono">{fmtFechaVe(m.fecha)}</td>
                  <td>
                    <span className={`fn-pill ${esEntrada ? 'is-verde' : 'is-rojo'}`}>
                      {esEntrada ? <FiArrowDownLeft aria-hidden="true" /> : <FiArrowUpRight aria-hidden="true" />}
                      {' '}{tObj?.t || m.tipo}
                    </span>
                  </td>
                  <td>
                    <strong>{m.concepto}</strong>
                    <small className="fn-sub-txt">
                      {[m.proyecto_nombre || m.deuda_acreedor, m.referencia, m.es_historico ? 'Corte 29/09' : null].filter(Boolean).join(' · ') || '—'}
                    </small>
                  </td>
                  <td><PillMoneda moneda={m.moneda} /></td>
                  <td className={`r pn-mono ${esEntrada ? 'fn-val-pos' : 'fn-val-neg'}`}>
                    <strong>{esEntrada ? '+' : '−'}{formatearNumeroVe(m.monto)}</strong>
                  </td>
                  <td className="r pn-mono">{esEntrada ? '+' : '−'}{formatearNumeroVe(eq)}</td>
                </tr>
              );
            })}
          </tbody>
          {movimientos.length > 0 && (
            <tfoot>
              <tr className="fn-tfoot">
                <td colSpan={4}>
                  <strong>Neto filtrado ({movimientos.length} mov.)</strong> — USDT: <span className="pn-mono">{fmtSignoUsdt(totales.usdt)}</span> · BCV: <span className="pn-mono">{fmtSignoBcv(totales.bcv)}</span>
                </td>
                <td className="r">—</td>
                <td className="r pn-mono"><strong>{fmtSignoUsdt(totales.eq)}</strong></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// ── 4. Pestaña Cuentas por Pagar ────────────────────────────────────────────────────────────────────────────

function VistaDeudas({ resumen, alNueva, alEditar, alAbonar }) {
  const { cxp, deudas } = resumen;
  return (
    <div className="fn-vista">
      <div className="fn-toolbar">
        <div className="fn-strip-bolsillos fn-strip-bolsillos--inline">
          <span>USDT: <b className="pn-mono">{fmtUsdt(cxp.usdt)}</b></span>
          <span>US$ BCV: <b className="pn-mono">{fmtBcv(cxp.bcv)}</b> ({fmtEqUsdt(cxp.bcv_eq)})</span>
          <span>Total Real: <strong className="pn-mono">{fmtEqUsdt(cxp.eq_total)}</strong></span>
        </div>
        <div className="fn-toolbar__acc">
          <button type="button" className="ld-btn ld-btn--primario fn-btn-sm" onClick={alNueva}>
            <FiPlus aria-hidden="true" /> Nueva cuenta por pagar
          </button>
        </div>
      </div>

      <div className="fn-deudas-grid">
        {deudas.map((d) => {
          const prio = PRIORIDADES_DEUDA.find((p) => p.k === d.prioridad);
          const saldada = d.estado === 'saldada' || d.saldo_actual <= 0;
          return (
            <article key={d.id} className={`pn-bloque fn-deuda-card${saldada ? ' is-saldada' : d.prioridad === 'alta' ? ' is-alta' : ''}`}>
              <div className="fn-deuda-card__cab">
                <div>
                  <div className="fn-deuda-card__tags">
                    <PillMoneda moneda={d.moneda} />
                    {saldada ? (
                      <span className="fn-pill is-verde">Saldada</span>
                    ) : (
                      <span className={`fn-pill is-${prio?.tono || 'gris'}`}>Prioridad {prio?.t || d.prioridad}</span>
                    )}
                    {!saldada && d.tasa_interes_mensual > 0 && (
                      <span className="fn-pill is-rojo">{formatearNumeroVe(d.tasa_interes_mensual, 0)}% / mes</span>
                    )}
                  </div>
                  <h3>{d.acreedor}</h3>
                  <p className="fn-deuda-card__con">{d.concepto}</p>
                </div>

                <div className="fn-deuda-card__monto">
                  <strong className="pn-mono">{fmtMoneda(d.saldo_actual, d.moneda)}</strong>
                  {d.moneda === 'BCV' && !saldada && (
                    <small className="pn-mono">≈ {fmtEqUsdt(d.saldo_eq_usdt)}</small>
                  )}
                  {!saldada && d.interes_mensual > 0 && (
                    <small className="fn-val-neg">+{fmtMoneda(d.interes_mensual, d.moneda)}/mes</small>
                  )}
                </div>
              </div>

              {d.notas && <p className="fn-deuda-card__nota">{d.notas}</p>}

              <div className="fn-deuda-card__pie">
                <span className="fn-sub-txt">Capital inicial: <b className="pn-mono">{fmtMoneda(d.capital_inicial, d.moneda)}</b></span>
                <div className="fn-deuda-card__acc">
                  <button type="button" className="ld-btn fn-btn-xs" onClick={() => alEditar(d)}>
                    <FiEdit2 aria-hidden="true" /> Editar
                  </button>
                  {!saldada && (
                    <button type="button" className="ld-btn ld-btn--primario fn-btn-xs" onClick={() => alAbonar(d)}>
                      <FiDollarSign aria-hidden="true" /> Registrar abono
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

// ── 5. Pestaña Recurrentes y Estructura ─────────────────────────────────────────────────────────────────────

function VistaRecurrentes({ resumen, alEditarProyecto, alCobrarRec }) {
  const { recurrentes, estructura } = resumen;
  const pctActual = Math.min(100, recurrentes.cobertura_actual_pct);
  const pctPot = Math.min(100, recurrentes.cobertura_potencial_pct);

  return (
    <div className="fn-resumen">
      {/* Comparativa visual Recurrentes vs Estructura */}
      <section className="pn-bloque fn-card">
        <div className="pn-bloque__cab">
          <div>
            <h2>Cobertura de Estructura Mensual (USDT Real)</h2>
            <span className="fn-sub-tag">
              Estructura fija: {fmtUsdt(estructura.min)} – {fmtUsdt(estructura.max)}/mes (base {fmtUsdt(estructura.base)})
            </span>
          </div>
          <span className={`fn-pill ${recurrentes.potencial_min_eq >= estructura.base ? 'is-verde' : 'is-ambar'}`}>
            {recurrentes.potencial_min_eq >= estructura.base ? 'Al entregar cubre 100%+' : 'En construcción'}
          </span>
        </div>

        <div className="fn-cobertura-grid">
          <div className="fn-cob-item">
            <div className="fn-cob-item__top">
              <span>Recurrentes activos empresa hoy (100% USDT)</span>
              <strong className="pn-mono">{fmtUsdt(recurrentes.act_eq_total)} / mes ({formatearNumeroVe(recurrentes.cobertura_actual_pct, 1)}%)</strong>
            </div>
            <div className="fn-barra fn-barra--lg"><i className="is-usdt" style={{ width: `${pctActual}%` }} /></div>
            <small className="fn-sub-txt">
              Hueco mensual actual por cubrir con proyectos: <b className="fn-val-neg">{formatearNumeroVe(recurrentes.hueco_min)} a {formatearNumeroVe(recurrentes.hueco_max)} USDT/mes</b>.
            </small>
          </div>

          <div className="fn-cob-item">
            <div className="fn-cob-item__top">
              <span>Potencial al entregar proyectos en curso + Mi Ángel móvil</span>
              <strong className="pn-mono fn-val-pos">
                {formatearNumeroVe(recurrentes.potencial_min_eq)} – {formatearNumeroVe(recurrentes.potencial_max_eq)} eq. USDT/mes
              </strong>
            </div>
            <div className="fn-barra fn-barra--lg"><i className="is-ok" style={{ width: `${pctPot}%` }} /></div>
            <small className="fn-sub-txt">
              Superávit operativo mensual estimado sobre base {formatearNumeroVe(estructura.base, 0)} USDT:{' '}
              <b className="fn-val-pos">+{formatearNumeroVe(recurrentes.potencial_min_eq - estructura.base)} a +{formatearNumeroVe(recurrentes.potencial_max_eq - estructura.base)} USDT/mes</b>.
            </small>
          </div>
        </div>
      </section>

      <div className="fn-grid-2">
        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Activos Empresa ({fmtUsdt(recurrentes.act_eq_total)}/mes)</h2>
            <PillMoneda moneda="USDT" />
          </div>
          <div className="nt-tabla-wrap">
            <table className="nt-tabla fn-tabla">
              <thead>
                <tr><th>Cliente</th><th className="r">Mensual</th><th className="r">Potencial</th><th className="r">Cobrar</th></tr>
              </thead>
              <tbody>
                {recurrentes.activos_empresa.map((p) => (
                  <tr key={p.id} className="fn-tr-click" onClick={() => alEditarProyecto(p)}>
                    <td>
                      <strong>{p.nombre}</strong>
                      {p.cliente && <small className="fn-sub-txt">{p.cliente}</small>}
                    </td>
                    <td className="r pn-mono"><b>{fmtMoneda(p.recurrente_monto, p.recurrente_moneda)}</b></td>
                    <td className="r pn-mono">
                      {p.recurrente_potencial > p.recurrente_monto ? `→ ${formatearNumeroVe(p.recurrente_potencial)}` : 'Estable'}
                    </td>
                    <td className="r" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="ld-btn fn-btn-xs" onClick={() => alCobrarRec(p)}>+ Mes</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Personal Williams separado */}
          {recurrentes.personal_williams.length > 0 && (
            <div className="fn-personal-box">
              <div className="fn-personal-box__cab">
                <b>Aparte · Personal Williams (no entra a caja empresa)</b>
                <strong className="pn-mono">{fmtUsdt(recurrentes.personal_usdt)}/mes</strong>
              </div>
              {recurrentes.personal_williams.map((p) => (
                <div key={p.id} className="fn-personal-row" onClick={() => alEditarProyecto(p)} role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') alEditarProyecto(p); }}>
                  <span>{p.nombre} ({p.cliente || 'Personal'})</span>
                  <span className="pn-mono">{fmtMoneda(p.recurrente_monto, p.recurrente_moneda)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Por Activar al Entregar</h2>
            <span className="fn-sub-tag">
              {formatearNumeroVe(recurrentes.por_act_min_usdt)}–{formatearNumeroVe(recurrentes.por_act_max_usdt)} USDT + {formatearNumeroVe(recurrentes.por_act_bcv)} BCV
            </span>
          </div>
          <div className="nt-tabla-wrap">
            <table className="nt-tabla fn-tabla">
              <thead>
                <tr><th>Proyecto</th><th>Moneda</th><th className="r">Cuota/mes</th><th className="r">Eq. USDT</th></tr>
              </thead>
              <tbody>
                {recurrentes.por_activar.map((p) => (
                  <tr key={p.id} className="fn-tr-click" onClick={() => alEditarProyecto(p)}>
                    <td>
                      <strong>{p.nombre}</strong>
                      <small className="fn-sub-txt">{p.cuotas_pagadas}/{p.cuotas_totales} cuotas pagadas</small>
                    </td>
                    <td><PillMoneda moneda={p.recurrente_moneda} /></td>
                    <td className="r pn-mono">
                      {p.recurrente_monto_max > p.recurrente_monto
                        ? `${formatearNumeroVe(p.recurrente_monto)}–${formatearNumeroVe(p.recurrente_monto_max)}`
                        : formatearNumeroVe(p.recurrente_monto)}
                    </td>
                    <td className="r pn-mono"><b>{formatearNumeroVe(resumen.aEqUsdt(p.recurrente_monto, p.recurrente_moneda))}</b></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="fn-tfoot">
                  <td colSpan={3}><strong>Total por activar (equiv. real USDT)</strong></td>
                  <td className="r pn-mono">
                    <strong>{formatearNumeroVe(recurrentes.por_act_min_usdt + recurrentes.por_act_bcv_eq)} – {formatearNumeroVe(recurrentes.por_act_max_usdt + recurrentes.por_act_bcv_eq)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

// ── 6. Pestaña Histórico y Configuración ────────────────────────────────────────────────────────────────────

function VistaConfig({ resumen, trayendoTasas, alSincronizarTasas, alGuardar }) {
  const cfg = resumen.config;
  const [f, setF] = useState({
    tasa_bcv: cfg.tasa_bcv,
    tasa_usdt: cfg.tasa_usdt,
    estructura_min: cfg.estructura_min,
    estructura_max: cfg.estructura_max,
    estructura_base: cfg.estructura_base,
    estructura_meses_corte: cfg.estructura_meses_corte,
    corte_anterior_fecha: String(cfg.corte_anterior_fecha || '2026-09-29').slice(0, 10),
    corte_anterior_disponible_usdt: cfg.corte_anterior_disponible_usdt,
    corte_anterior_cobros: cfg.corte_anterior_cobros,
    corte_anterior_salidas: cfg.corte_anterior_salidas,
    notas_generales: cfg.notas_generales || '',
    gastos_previos: Array.isArray(cfg.gastos_previos) ? cfg.gastos_previos : [],
  });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setF({
      tasa_bcv: cfg.tasa_bcv,
      tasa_usdt: cfg.tasa_usdt,
      estructura_min: cfg.estructura_min,
      estructura_max: cfg.estructura_max,
      estructura_base: cfg.estructura_base,
      estructura_meses_corte: cfg.estructura_meses_corte,
      corte_anterior_fecha: String(cfg.corte_anterior_fecha || '2026-09-29').slice(0, 10),
      corte_anterior_disponible_usdt: cfg.corte_anterior_disponible_usdt,
      corte_anterior_cobros: cfg.corte_anterior_cobros,
      corte_anterior_salidas: cfg.corte_anterior_salidas,
      notas_generales: cfg.notas_generales || '',
      gastos_previos: Array.isArray(cfg.gastos_previos) ? cfg.gastos_previos : [],
    });
  }, [cfg]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const editarGastoPrevio = (idx, campo, val) => {
    setF((x) => ({
      ...x,
      gastos_previos: x.gastos_previos.map((g, i) => (i === idx ? { ...g, [campo]: val } : g)),
    }));
  };

  const agregarGastoPrevio = () => {
    setF((x) => ({
      ...x,
      gastos_previos: [...x.gastos_previos, { categoria: 'Otros', detalle: '', monto: 0 }],
    }));
  };

  const quitarGastoPrevio = (idx) => {
    setF((x) => ({
      ...x,
      gastos_previos: x.gastos_previos.filter((_, i) => i !== idx),
    }));
  };

  const enviar = async (e) => {
    e.preventDefault();
    setGuardando(true);
    try {
      await alGuardar({
        tasa_bcv: Number(f.tasa_bcv) || 937.3539,
        tasa_usdt: Number(f.tasa_usdt) || 1096.0,
        estructura_min: redondear2(f.estructura_min),
        estructura_max: redondear2(f.estructura_max),
        estructura_base: redondear2(f.estructura_base),
        estructura_meses_corte: Math.max(0, Number(f.estructura_meses_corte) || 0),
        corte_anterior_fecha: f.corte_anterior_fecha,
        corte_anterior_disponible_usdt: redondear2(f.corte_anterior_disponible_usdt),
        corte_anterior_cobros: redondear2(f.corte_anterior_cobros),
        corte_anterior_salidas: redondear2(f.corte_anterior_salidas),
        notas_generales: f.notas_generales.trim() || null,
        gastos_previos: f.gastos_previos.map((g) => ({
          categoria: String(g.categoria || '').trim() || 'Otro',
          detalle: String(g.detalle || '').trim(),
          monto: redondear2(g.monto),
        })),
      });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <form className="fn-resumen" onSubmit={enviar}>
      <div className="fn-grid-2">
        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Tasas de cambio y Estructura mensual</h2>
            <button type="button" className="fn-link-btn" onClick={alSincronizarTasas} disabled={trayendoTasas}>
              <FiRefreshCw aria-hidden="true" className={trayendoTasas ? 'ld-girando' : ''} /> Traer tasas hoy
            </button>
          </div>
          <div className="fn-cfg-grid">
            <label>
              <span className="fn-lbl">Tasa BCV (Bs. / US$)</span>
              <input className="ld-campo pn-mono" type="number" step="0.0001" min="1" required
                value={f.tasa_bcv} onChange={(e) => set('tasa_bcv', e.target.value)} />
            </label>
            <label>
              <span className="fn-lbl">Tasa USDT / Paralelo (Bs. / USDT)</span>
              <input className="ld-campo pn-mono" type="number" step="0.01" min="1" required
                value={f.tasa_usdt} onChange={(e) => set('tasa_usdt', e.target.value)} />
            </label>
            <div>
              <span className="fn-lbl">Estructura mínima mensual</span>
              <CampoDineroFin prefijo="USDT" valor={f.estructura_min} alCambiar={(v) => set('estructura_min', v)} />
            </div>
            <div>
              <span className="fn-lbl">Estructura máxima mensual</span>
              <CampoDineroFin prefijo="USDT" valor={f.estructura_max} alCambiar={(v) => set('estructura_max', v)} />
            </div>
            <div>
              <span className="fn-lbl">Estructura base de cálculo</span>
              <CampoDineroFin prefijo="USDT" valor={f.estructura_base} alCambiar={(v) => set('estructura_base', v)} />
            </div>
            <label>
              <span className="fn-lbl">Meses de estructura en este corte</span>
              <input className="ld-campo pn-mono" type="number" min={0} max={24}
                value={f.estructura_meses_corte} onChange={(e) => set('estructura_meses_corte', Number(e.target.value))} />
            </label>
          </div>
        </section>

        <section className="pn-bloque fn-card">
          <div className="pn-bloque__cab">
            <h2>Corte anterior de referencia</h2>
            <span className="fn-sub-tag">Saldo base</span>
          </div>
          <div className="fn-cfg-grid">
            <label>
              <span className="fn-lbl">Fecha del corte anterior</span>
              <input className="ld-campo pn-mono" type="date" value={f.corte_anterior_fecha}
                onChange={(e) => set('corte_anterior_fecha', e.target.value)} />
            </label>
            <div>
              <span className="fn-lbl">Disponible inicial (USDT)</span>
              <CampoDineroFin prefijo="USDT" valor={f.corte_anterior_disponible_usdt}
                alCambiar={(v) => set('corte_anterior_disponible_usdt', v)} />
            </div>
            <div>
              <span className="fn-lbl">Cobros históricos al corte</span>
              <CampoDineroFin prefijo="US$" valor={f.corte_anterior_cobros}
                alCambiar={(v) => set('corte_anterior_cobros', v)} />
            </div>
            <div>
              <span className="fn-lbl">Salidas históricas al corte</span>
              <CampoDineroFin prefijo="US$" valor={f.corte_anterior_salidas}
                alCambiar={(v) => set('corte_anterior_salidas', v)} />
            </div>
          </div>
          <label className="fn-campo-notas">
            <span className="fn-lbl">Notas generales del corte</span>
            <textarea className="ld-campo" rows={2} value={f.notas_generales}
              onChange={(e) => set('notas_generales', e.target.value)} />
          </label>
        </section>
      </div>

      {/* Gastos previos registrados (20/09/2025 – 20/03/2026) */}
      <section className="pn-bloque fn-card">
        <div className="pn-bloque__cab">
          <div>
            <h2><FiLayers aria-hidden="true" /> Gastos previos registrados (20/09/2025 – 20/03/2026)</h2>
            <span className="fn-sub-tag">
              Operativos previos: {formatearNumeroVe(resumen.gastos_previos_op)} · Con aporte socios: {formatearNumeroVe(resumen.gastos_previos_todos)}
            </span>
          </div>
          <button type="button" className="ld-btn fn-btn-xs" onClick={agregarGastoPrevio}>
            <FiPlus aria-hidden="true" /> Añadir partida
          </button>
        </div>

        <div className="fn-previos-list">
          {f.gastos_previos.map((g, i) => (
            <div key={i} className="fn-previo-row">
              <input className="ld-campo" placeholder="Categoría" value={g.categoria}
                onChange={(e) => editarGastoPrevio(i, 'categoria', e.target.value)} />
              <input className="ld-campo" placeholder="Detalle" value={g.detalle}
                onChange={(e) => editarGastoPrevio(i, 'detalle', e.target.value)} />
              <CampoDineroFin prefijo="US$" valor={g.monto} alCambiar={(v) => editarGastoPrevio(i, 'monto', v)} />
              <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" aria-label="Quitar partida"
                onClick={() => quitarGastoPrevio(i)}><FiTrash2 aria-hidden="true" /></button>
            </div>
          ))}
        </div>

        <div className="fn-cfg-pie">
          <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
            {guardando ? 'Guardando configuración…' : 'Guardar toda la configuración'}
          </button>
        </div>
      </section>
    </form>
  );
}
