/* eslint-disable react/prop-types */
// Paneles laterales del Módulo Fiscal (/admin/fiscal):
//   · CampoDinero: máscara entrando por la derecha (1 → 0,01) para montos en Bs. y US$.
//   · DrawerVenta: Libro de Ventas con validación estricta IVA = round(base * alícuota, 2), ANULADA en 0,00 y Retención 75%/100%.
//   · DrawerCompra: Libro de Compras con IVA crédito, IGTF 3% opcional (no crédito) y retención ISLR 2%/5% a terceros.
//   · DrawerTercero: alta/edición de RIF de clientes y proveedores con marca de Contribuyente Especial.
import { useEffect, useState } from 'react';
import {
  FiAlertTriangle, FiCheck, FiDollarSign, FiPlus, FiRefreshCw, FiShield, FiTrash2, FiX,
} from 'react-icons/fi';
import {
  CATEGORIAS_GASTO, TIPOS_DOC, calcularDocumento, fmtUsd, fmtVes, formatearNumeroVe,
  hoyYmdVe, normalizarRif, obtenerTasaBcvOficial, parsearMascaraDinero, redondear2, validarDocumentoFiscal,
} from '../../lib/fiscal';
import { mensajeDeError } from './datos';

// Input de dinero entrando por la derecha (1 → 0,01), nunca para tasas ni porcentajes
export function CampoDinero({ valor, alCambiar, prefijo = 'Bs.', disabled = false, id, ariaLabel }) {
  const texto = formatearNumeroVe(Number(valor) || 0, 2);
  return (
    <div className={`fs-dinero${disabled ? ' is-off' : ''}`}>
      <span className="fs-dinero__pre" aria-hidden="true">{prefijo}</span>
      <input
        id={id}
        className="ld-campo fs-dinero__inp"
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        disabled={disabled}
        value={texto}
        onChange={(e) => alCambiar(parsearMascaraDinero(e.target.value))}
        onFocus={(e) => {
          const el = e.target;
          requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
        }}
      />
    </div>
  );
}

// ── 1. Drawer de Tercero Fiscal (Cliente / Proveedor) ────────────────────────────────────────────────────────
export function DrawerTercero({ inicial, cerrar, alGuardar, alBorrar }) {
  const [f, setF] = useState({
    id: inicial?.id ?? null,
    rif: inicial?.rif ?? '',
    nombre_razon_social: inicial?.nombre_razon_social ?? '',
    tipo_tercero: inicial?.tipo_tercero ?? 'ambos',
    direccion_fiscal: inicial?.direccion_fiscal ?? '',
    telefono: inicial?.telefono ?? '',
    correo: inicial?.correo ?? '',
    es_contribuyente_especial: Boolean(inicial?.es_contribuyente_especial),
    porcentaje_retencion_iva: Number(inicial?.porcentaje_retencion_iva ?? 0) || (inicial?.es_contribuyente_especial ? 75 : 0),
    porcentaje_retencion_islr: Number(inicial?.porcentaje_retencion_islr ?? 0),
  });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const enviar = async (e) => {
    e.preventDefault();
    const rif = normalizarRif(f.rif);
    if (!/^[JVGECP]-[0-9]{7,9}(-[0-9])?$/.test(rif)) {
      setErr('RIF inválido. Usa formato J-50238792-7, V-31491968-4 o G-20000001-0.');
      return;
    }
    if (f.nombre_razon_social.trim().length < 2) {
      setErr('Indica el nombre o razón social.');
      return;
    }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        rif,
        nombre_razon_social: f.nombre_razon_social.trim(),
        tipo_tercero: f.tipo_tercero,
        direccion_fiscal: f.direccion_fiscal.trim(),
        telefono: f.telefono.trim(),
        correo: f.correo.trim(),
        es_contribuyente_especial: f.es_contribuyente_especial,
        porcentaje_retencion_iva: f.es_contribuyente_especial ? (Number(f.porcentaje_retencion_iva) || 75) : 0,
        porcentaje_retencion_islr: Number(f.porcentaje_retencion_islr) || 0,
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar a «${f.nombre_razon_social}» (${f.rif})?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar cliente / proveedor' : 'Nuevo RIF fiscal'}</span>
            <h2>{f.nombre_razon_social.trim() || 'Tercero fiscal'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">RIF</span>
              <input className="ld-campo pn-mono" required maxLength={20} placeholder="J-50238792-7"
                value={f.rif}
                onChange={(e) => set('rif', e.target.value.toUpperCase())}
                onBlur={() => set('rif', normalizarRif(f.rif))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Relación</span>
              <select className="ld-campo" value={f.tipo_tercero} onChange={(e) => set('tipo_tercero', e.target.value)}>
                <option value="cliente">Cliente</option>
                <option value="proveedor">Proveedor</option>
                <option value="ambos">Cliente y Proveedor</option>
              </select>
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Nombre o Razón Social</span>
              <input className="ld-campo" required maxLength={200} placeholder="Ej. INVERSIONES SET POINT, C.A."
                value={f.nombre_razon_social} onChange={(e) => set('nombre_razon_social', e.target.value)} />
            </label>

            <div className="pn-campo">
              <div className={`fs-especial-box${f.es_contribuyente_especial ? ' is-on' : ''}`}>
                <label className="fs-check-row">
                  <input type="checkbox" checked={f.es_contribuyente_especial}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setF((x) => ({
                        ...x,
                        es_contribuyente_especial: on,
                        porcentaje_retencion_iva: on ? (Number(x.porcentaje_retencion_iva) || 75) : 0,
                      }));
                    }} />
                  <span>
                    <b>Es Contribuyente Especial (Agente de Retención IVA)</b>
                    <small>Cuando le facturas, retiene 75% o 100% del IVA y entrega comprobante. Si le pagas compras en divisas en efectivo, cobra 3% de IGTF.</small>
                  </span>
                </label>

                {f.es_contribuyente_especial && (
                  <div className="fs-ret-chips">
                    <span>Porcentaje de retención de IVA:</span>
                    {[75, 100].map((pct) => (
                      <button key={pct} type="button"
                        className={`fs-chip-btn${Number(f.porcentaje_retencion_iva) === pct ? ' is-on' : ''}`}
                        onClick={() => set('porcentaje_retencion_iva', pct)}>
                        {pct}% del IVA
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Retención ISLR habitual (%) <span className="pn-opcional">(opcional)</span></span>
              <select className="ld-campo" value={String(f.porcentaje_retencion_islr)}
                onChange={(e) => set('porcentaje_retencion_islr', Number(e.target.value))}>
                <option value="0">0% (No aplica)</option>
                <option value="2">2% (Servicios jurídicos / empresas)</option>
                <option value="3">3% (Honorarios personas naturales)</option>
                <option value="5">5% (Honorarios / alquileres)</option>
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Teléfono <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo" maxLength={30} placeholder="0414-0000000"
                value={f.telefono} onChange={(e) => set('telefono', e.target.value)} />
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Dirección fiscal <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo" rows={2} maxLength={400} placeholder="Avenida, edificio, ciudad, estado…"
                value={f.direccion_fiscal} onChange={(e) => set('direccion_fiscal', e.target.value)} />
            </label>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar RIF" aria-label="Eliminar RIF"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Registrar RIF'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ── 2. Drawer de Venta (Libro de Ventas SENIAT) ──────────────────────────────────────────────────────────────
export function DrawerVenta({ inicial, periodo, config, terceros, cerrar, alGuardar, alBorrar, alCrearTerceroRapido }) {
  const alicDefault = Number(config?.alicuota_iva_general ?? 16);
  const bcvDefault = Number(config?.tasa_bcv_referencia ?? 0);

  const [f, setF] = useState(() => {
    const fecha = inicial?.fecha_emision ? String(inicial.fecha_emision).slice(0, 10) : hoyYmdVe();
    const base = Number(inicial?.base_imponible ?? 0);
    const exenta = Number(inicial?.ventas_exentas ?? 0);
    const pct = Number(inicial?.porcentaje_iva ?? alicDefault);
    const calc = calcularDocumento({ baseImponible: base, exento: exenta, alicuota: pct });
    return {
      id: inicial?.id ?? null,
      fecha_emision: fecha,
      periodo_fiscal: inicial?.periodo_fiscal ?? periodo ?? fecha.slice(0, 7),
      tercero_id: inicial?.tercero_id ?? '',
      tipo_documento: inicial?.tipo_documento ?? 'factura',
      numero_documento: inicial?.numero_documento ?? '',
      numero_control: inicial?.numero_control ?? '',
      documento_afectado: inicial?.documento_afectado ?? '',
      estado: inicial?.estado ?? 'activa',
      descripcion: inicial?.descripcion ?? '',
      tasa_bcv: inicial?.tasa_bcv ?? (bcvDefault > 0 ? bcvDefault : ''),
      monto_usd: Number(inicial?.monto_usd ?? 0),
      base_imponible: base,
      ventas_exentas: exenta,
      porcentaje_iva: pct,
      monto_iva: inicial ? Number(inicial.monto_iva ?? calc.iva) : calc.iva,
      total_ventas_con_iva: inicial ? Number(inicial.total_ventas_con_iva ?? calc.total) : calc.total,
      iva_retenido: Number(inicial?.iva_retenido ?? 0),
      numero_comprobante_retencion: inicial?.numero_comprobante_retencion ?? '',
      fecha_comprobante_retencion: inicial?.fecha_comprobante_retencion ? String(inicial.fecha_comprobante_retencion).slice(0, 10) : '',
      islr_retenido: Number(inicial?.islr_retenido ?? 0),
      numero_comprobante_islr: inicial?.numero_comprobante_islr ?? '',
    };
  });

  const [modoManualIva, setModoManualIva] = useState(false);
  const [trayendoBcv, setTrayendoBcv] = useState(false);
  const [nuevoCliAbierto, setNuevoCliAbierto] = useState(false);
  const [nuevoCli, setNuevoCli] = useState({ rif: '', nombre: '', especial: false, pct: 75 });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar]);

  const terceroSel = terceros.find((t) => t.id === f.tercero_id) ?? null;
  const esAnulada = f.estado === 'anulada';
  const esNota = f.tipo_documento === 'nota_debito' || f.tipo_documento === 'nota_credito';

  const recalcular = (patch) => {
    setF((prev) => {
      const next = { ...prev, ...patch };
      const calc = calcularDocumento({
        baseImponible: next.base_imponible,
        exento: next.ventas_exentas,
        alicuota: next.porcentaje_iva,
      });
      if (!modoManualIva) {
        next.monto_iva = calc.iva;
        next.total_ventas_con_iva = calc.total;
      }
      const cli = terceros.find((t) => t.id === next.tercero_id);
      if (cli?.es_contribuyente_especial && ('base_imponible' in patch || 'tercero_id' in patch || 'porcentaje_iva' in patch)) {
        const pctRet = Number(cli.porcentaje_retencion_iva || 75);
        next.iva_retenido = redondear2(next.monto_iva * (pctRet / 100));
      } else if ('tercero_id' in patch && !cli?.es_contribuyente_especial) {
        next.iva_retenido = 0;
      }
      if ('tercero_id' in patch && Number(cli?.porcentaje_retencion_islr) > 0 && next.base_imponible > 0) {
        next.islr_retenido = redondear2((next.base_imponible + next.ventas_exentas) * (Number(cli.porcentaje_retencion_islr) / 100));
      }
      return next;
    });
  };

  const aplicarUsdABase = () => {
    const usd = Number(f.monto_usd) || 0;
    const tasa = Number(f.tasa_bcv) || 0;
    if (usd <= 0 || tasa <= 0) return;
    recalcular({ base_imponible: redondear2(usd * tasa) });
  };

  const traerBcv = async () => {
    setTrayendoBcv(true);
    try {
      const r = await obtenerTasaBcvOficial();
      setF((x) => ({ ...x, tasa_bcv: r.tasa }));
    } catch (e) {
      setErr(`No se pudo leer BCV automático (${mensajeDeError(e)}). Escríbela manualmente.`);
    }
    setTrayendoBcv(false);
  };

  const crearClienteInline = async () => {
    const rif = normalizarRif(nuevoCli.rif);
    if (!/^[JVGECP]-[0-9]{7,9}(-[0-9])?$/.test(rif) || nuevoCli.nombre.trim().length < 2) {
      setErr('Para crear el cliente indica RIF válido (Ej. J-50238792-7) y Razón Social.');
      return;
    }
    setErr('');
    try {
      const id = await alCrearTerceroRapido({
        rif,
        nombre_razon_social: nuevoCli.nombre.trim(),
        tipo_tercero: 'cliente',
        es_contribuyente_especial: nuevoCli.especial,
        porcentaje_retencion_iva: nuevoCli.especial ? nuevoCli.pct : 0,
      });
      setNuevoCliAbierto(false);
      setNuevoCli({ rif: '', nombre: '', especial: false, pct: 75 });
      setF((prev) => {
        const next = { ...prev, tercero_id: id };
        if (nuevoCli.especial) next.iva_retenido = redondear2(prev.monto_iva * (nuevoCli.pct / 100));
        return next;
      });
    } catch (e) {
      setErr(mensajeDeError(e));
    }
  };

  const validacion = esAnulada
    ? { valido: true, errores: [] }
    : validarDocumentoFiscal({
      baseImponible: f.base_imponible,
      exento: f.ventas_exentas,
      alicuota: f.porcentaje_iva,
      ivaIngresado: f.monto_iva,
      totalIngresado: f.total_ventas_con_iva,
    });

  const netoACobrar = esAnulada ? 0 : redondear2(f.total_ventas_con_iva - f.iva_retenido - f.islr_retenido);

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.numero_documento.trim() || !f.numero_control.trim()) {
      setErr('Indica el N° de Documento y N° de Control del talonario.');
      return;
    }
    if (esNota && !f.documento_afectado.trim()) {
      setErr('Indica el N° de factura afectada por la Nota de Débito/Crédito.');
      return;
    }
    if (!esAnulada) {
      if (!f.tercero_id) { setErr('Selecciona el cliente (RIF).'); return; }
      if (!validacion.valido) { setErr(validacion.errores[0]); return; }
      if (f.iva_retenido > f.monto_iva) { setErr('El IVA retenido no puede superar el IVA facturado.'); return; }
    }

    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        fecha_emision: f.fecha_emision,
        periodo_fiscal: f.periodo_fiscal || f.fecha_emision.slice(0, 7),
        tercero_id: f.tercero_id || null,
        tipo_documento: f.tipo_documento,
        numero_documento: f.numero_documento.trim(),
        numero_control: f.numero_control.trim(),
        documento_afectado: esNota ? f.documento_afectado.trim() : null,
        estado: f.estado,
        descripcion: f.descripcion.trim(),
        tasa_bcv: Number(f.tasa_bcv) > 0 ? Number(f.tasa_bcv) : null,
        monto_usd: Number(f.monto_usd) > 0 ? Number(f.monto_usd) : null,
        ventas_exentas: esAnulada ? 0 : redondear2(f.ventas_exentas),
        base_imponible: esAnulada ? 0 : redondear2(f.base_imponible),
        porcentaje_iva: Number(f.porcentaje_iva) || 16,
        monto_iva: esAnulada ? 0 : redondear2(f.monto_iva),
        total_ventas_con_iva: esAnulada ? 0 : redondear2(f.total_ventas_con_iva),
        iva_retenido: esAnulada ? 0 : redondear2(f.iva_retenido),
        numero_comprobante_retencion: esAnulada ? null : f.numero_comprobante_retencion.trim(),
        fecha_comprobante_retencion: esAnulada ? null : (f.fecha_comprobante_retencion || null),
        islr_retenido: esAnulada ? 0 : redondear2(f.islr_retenido),
        numero_comprobante_islr: esAnulada ? null : f.numero_comprobante_islr.trim(),
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar el documento N° ${f.numero_documento}? (Si ya fue impreso en talonario, conviene marcarlo como ANULADA en vez de borrarlo.)`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>Libro de Ventas · {f.id ? 'Editar documento' : 'Registrar documento'}</span>
            <h2>{f.numero_documento ? `${TIPOS_DOC.find((x) => x.k === f.tipo_documento)?.t} #${f.numero_documento}` : 'Nueva venta fiscal'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <p className="fs-nota-ordinario">
            <FiShield aria-hidden="true" />
            <span><b>Web Bonding, C.A. (Contribuyente Ordinario):</b> IVA 16% = Base × 0,16. No retiene IVA ni cobra 3% de IGTF en facturas emitidas.</span>
          </p>

          <div className="pn-campos" style={{ marginTop: 12 }}>
            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Tipo de documento</span>
              <select className="ld-campo" value={f.tipo_documento} onChange={(e) => setF((x) => ({ ...x, tipo_documento: e.target.value }))}>
                {TIPOS_DOC.map((t) => <option key={t.k} value={t.k}>{t.t}</option>)}
              </select>
            </div>

            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Estado</span>
              <select className="ld-campo" value={f.estado} onChange={(e) => setF((x) => ({ ...x, estado: e.target.value }))}>
                <option value="activa">Activa</option>
                <option value="anulada">Anulada (aparece en 0,00 en el Libro)</option>
              </select>
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Fecha de emisión</span>
              <input className="ld-campo" type="date" required value={f.fecha_emision}
                onChange={(e) => setF((x) => ({ ...x, fecha_emision: e.target.value, periodo_fiscal: e.target.value.slice(0, 7) }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Período fiscal (Libro)</span>
              <input className="ld-campo" type="month" required value={f.periodo_fiscal}
                onChange={(e) => setF((x) => ({ ...x, periodo_fiscal: e.target.value }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">N° Documento</span>
              <input className="ld-campo pn-mono" required maxLength={20} placeholder="000003"
                value={f.numero_documento} onChange={(e) => setF((x) => ({ ...x, numero_documento: e.target.value }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">N° Control (Talonario)</span>
              <input className="ld-campo pn-mono" required maxLength={25} placeholder="00-000003"
                value={f.numero_control} onChange={(e) => setF((x) => ({ ...x, numero_control: e.target.value }))} />
            </label>

            {esNota && (
              <label className="pn-campo">
                <span className="pn-campo__nombre">N° Factura afectada</span>
                <input className="ld-campo pn-mono" required maxLength={20} placeholder="Ej. 000003"
                  value={f.documento_afectado} onChange={(e) => setF((x) => ({ ...x, documento_afectado: e.target.value }))} />
              </label>
            )}

            {/* Selector de cliente + alta rápida */}
            <div className="pn-campo">
              <div className="fs-label-bar">
                <span className="pn-campo__nombre">Cliente (RIF){esAnulada && <span className="pn-opcional"> (opcional si anulada)</span>}</span>
                <button type="button" className="fs-link-btn" onClick={() => setNuevoCliAbierto((v) => !v)}>
                  <FiPlus aria-hidden="true" /> {nuevoCliAbierto ? 'Cerrar' : 'Nuevo RIF'}
                </button>
              </div>
              <select className="ld-campo" value={f.tercero_id} required={!esAnulada}
                onChange={(e) => recalcular({ tercero_id: e.target.value })}>
                <option value="">Selecciona cliente…</option>
                {terceros.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.rif} · {t.nombre_razon_social}{t.es_contribuyente_especial ? ` ★ Esp. (${t.porcentaje_retencion_iva}%)` : ''}
                  </option>
                ))}
              </select>

              {nuevoCliAbierto && (
                <div className="fs-mini-form">
                  <div className="fs-mini-form__grid">
                    <input className="ld-campo pn-mono" placeholder="RIF (J-50238792-7)" value={nuevoCli.rif}
                      onChange={(e) => setNuevoCli((x) => ({ ...x, rif: e.target.value.toUpperCase() }))} />
                    <input className="ld-campo" placeholder="Nombre o Razón Social" value={nuevoCli.nombre}
                      onChange={(e) => setNuevoCli((x) => ({ ...x, nombre: e.target.value }))} />
                  </div>
                  <div className="fs-mini-form__pie">
                    <label className="fs-inline-chk">
                      <input type="checkbox" checked={nuevoCli.especial}
                        onChange={(e) => setNuevoCli((x) => ({ ...x, especial: e.target.checked }))} />
                      <span>Contribuyente Especial</span>
                    </label>
                    {nuevoCli.especial && (
                      <select className="ld-campo fs-mini-sel" value={nuevoCli.pct}
                        onChange={(e) => setNuevoCli((x) => ({ ...x, pct: Number(e.target.value) }))}>
                        <option value={75}>Retiene 75%</option>
                        <option value={100}>Retiene 100%</option>
                      </select>
                    )}
                    <button type="button" className="ld-btn ld-btn--primario" onClick={crearClienteInline}>
                      <FiCheck aria-hidden="true" /> Guardar RIF
                    </button>
                  </div>
                </div>
              )}
            </div>

            {!esAnulada && (
              <>
                {/* Conversor referencial USD × BCV */}
                <div className="pn-campo">
                  <div className="fs-bcv-box">
                    <div className="fs-bcv-box__cab">
                      <span><FiDollarSign aria-hidden="true" /> Referencia USD × Tasa BCV (opcional)</span>
                      <button type="button" className="fs-link-btn" onClick={traerBcv} disabled={trayendoBcv}>
                        <FiRefreshCw aria-hidden="true" className={trayendoBcv ? 'ld-girando' : ''} /> Traer BCV hoy
                      </button>
                    </div>
                    <div className="fs-bcv-box__grid">
                      <div>
                        <small>Base en US$</small>
                        <CampoDinero prefijo="US$" valor={f.monto_usd} ariaLabel="Base en dólares"
                          alCambiar={(v) => setF((x) => ({ ...x, monto_usd: v }))} />
                      </div>
                      <div>
                        <small>Tasa BCV (Bs./US$)</small>
                        <input className="ld-campo pn-mono" type="number" step="0.0001" min="0" placeholder="Ej. 48.5000"
                          value={f.tasa_bcv} onChange={(e) => setF((x) => ({ ...x, tasa_bcv: e.target.value }))} />
                      </div>
                      <button type="button" className="ld-btn" disabled={!Number(f.monto_usd) || !Number(f.tasa_bcv)}
                        onClick={aplicarUsdABase}>
                        Pasar a Bs.
                      </button>
                    </div>
                  </div>
                </div>

                {/* Montos fiscales VES */}
                <div className="pn-campo pn-campo--medio">
                  <span className="pn-campo__nombre">Base Imponible (Bs.)</span>
                  <CampoDinero valor={f.base_imponible} ariaLabel="Base imponible en bolívares"
                    alCambiar={(v) => recalcular({ base_imponible: v })} />
                </div>

                <div className="pn-campo pn-campo--medio">
                  <span className="pn-campo__nombre">Ventas Exentas / No sujetas (Bs.)</span>
                  <CampoDinero valor={f.ventas_exentas} ariaLabel="Ventas exentas en bolívares"
                    alCambiar={(v) => recalcular({ ventas_exentas: v })} />
                </div>

                <label className="pn-campo pn-campo--medio">
                  <span className="pn-campo__nombre">Alícuota IVA (%)</span>
                  <input className="ld-campo pn-mono" type="number" step="0.01" min="0" max="30"
                    value={f.porcentaje_iva} onChange={(e) => recalcular({ porcentaje_iva: Number(e.target.value) })} />
                </label>

                <div className="pn-campo pn-campo--medio">
                  <div className="fs-label-bar">
                    <span className="pn-campo__nombre">IVA ({f.porcentaje_iva}%) — Base × {(f.porcentaje_iva / 100).toFixed(2)}</span>
                    <button type="button" className="fs-link-btn" onClick={() => {
                      const next = !modoManualIva;
                      setModoManualIva(next);
                      if (!next) {
                        const calc = calcularDocumento({ baseImponible: f.base_imponible, exento: f.ventas_exentas, alicuota: f.porcentaje_iva });
                        setF((x) => ({ ...x, monto_iva: calc.iva, total_ventas_con_iva: calc.total }));
                      }
                    }}>
                      {modoManualIva ? 'Auto-calcular' : 'Editar manual'}
                    </button>
                  </div>
                  <CampoDinero valor={f.monto_iva} disabled={!modoManualIva} ariaLabel="Monto IVA"
                    alCambiar={(v) => setF((x) => ({ ...x, monto_iva: v, total_ventas_con_iva: redondear2(x.base_imponible + x.ventas_exentas + v) }))} />
                </div>

                <div className="pn-campo">
                  <div className={`fs-total-strip${!validacion.valido ? ' is-error' : ''}`}>
                    <div>
                      <span>Total Documento con IVA</span>
                      <strong>{fmtVes(f.total_ventas_con_iva)}</strong>
                      {Number(f.tasa_bcv) > 0 && <small>≈ {fmtUsd(f.total_ventas_con_iva / Number(f.tasa_bcv))} a tasa BCV</small>}
                    </div>
                    {(f.iva_retenido > 0 || f.islr_retenido > 0) && (
                      <div className="fs-total-strip__neto">
                        <span>Neto a cobrar en banco</span>
                        <b>{fmtVes(netoACobrar)}</b>
                      </div>
                    )}
                  </div>
                  {!validacion.valido && (
                    <p className="ld-error" role="alert" style={{ marginTop: 8 }}>
                      <FiAlertTriangle aria-hidden="true" /> {validacion.errores[0]}
                    </p>
                  )}
                </div>

                {/* Retención de IVA (Contribuyente Especial) */}
                <div className="pn-campo">
                  <div className={`fs-ret-panel${terceroSel?.es_contribuyente_especial ? ' is-especial' : ''}`}>
                    <div className="fs-ret-panel__cab">
                      <b>Retención de IVA recibida (Clientes Contribuyentes Especiales)</b>
                      <div className="fs-ret-chips">
                        {[0, 75, 100].map((pct) => (
                          <button key={pct} type="button"
                            className={`fs-chip-btn${Math.abs(f.iva_retenido - redondear2(f.monto_iva * (pct / 100))) < 0.01 && (pct > 0 ? f.monto_iva > 0 : true) ? ' is-on' : ''}`}
                            onClick={() => setF((x) => ({ ...x, iva_retenido: redondear2(x.monto_iva * (pct / 100)) }))}>
                            {pct === 0 ? 'Sin retención' : `${pct}%`}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="fs-ret-panel__grid">
                      <div>
                        <small>IVA Retenido (Bs.)</small>
                        <CampoDinero valor={f.iva_retenido} ariaLabel="IVA retenido"
                          alCambiar={(v) => setF((x) => ({ ...x, iva_retenido: v }))} />
                      </div>
                      <label>
                        <small>N° Comprobante (AAAAMM00000001)</small>
                        <input className="ld-campo pn-mono" maxLength={30} placeholder="20261100000001"
                          value={f.numero_comprobante_retencion}
                          onChange={(e) => setF((x) => ({ ...x, numero_comprobante_retencion: e.target.value }))} />
                      </label>
                      <label>
                        <small>Fecha Comprobante</small>
                        <input className="ld-campo" type="date" value={f.fecha_comprobante_retencion}
                          onChange={(e) => setF((x) => ({ ...x, fecha_comprobante_retencion: e.target.value }))} />
                      </label>
                    </div>
                  </div>
                </div>

                {/* Retención de ISLR recibida del cliente */}
                <div className="pn-campo">
                  <div className="fs-ret-panel">
                    <div className="fs-ret-panel__cab">
                      <b>Retención de ISLR recibida (descuenta del ISLR anual)</b>
                      <div className="fs-ret-chips">
                        {[0, 2, 5].map((pct) => (
                          <button key={pct} type="button" className="fs-chip-btn"
                            onClick={() => setF((x) => ({ ...x, islr_retenido: redondear2((x.base_imponible + x.ventas_exentas) * (pct / 100)) }))}>
                            {pct === 0 ? '0%' : `${pct}%`}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="fs-ret-panel__grid fs-ret-panel__grid--2">
                      <div>
                        <small>ISLR Retenido (Bs.)</small>
                        <CampoDinero valor={f.islr_retenido} ariaLabel="ISLR retenido por cliente"
                          alCambiar={(v) => setF((x) => ({ ...x, islr_retenido: v }))} />
                      </div>
                      <label>
                        <small>N° Comprobante ISLR (opcional)</small>
                        <input className="ld-campo pn-mono" maxLength={30} placeholder="Ej. AR-I / Comp. ISLR"
                          value={f.numero_comprobante_islr}
                          onChange={(e) => setF((x) => ({ ...x, numero_comprobante_islr: e.target.value }))} />
                      </label>
                    </div>
                  </div>
                </div>
              </>
            )}

            <label className="pn-campo">
              <span className="pn-campo__nombre">Concepto / Descripción <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo" rows={2} maxLength={500} placeholder="Ej. Desarrollo de app móvil — Cuota 1 (40%)"
                value={f.descripcion} onChange={(e) => setF((x) => ({ ...x, descripcion: e.target.value }))} />
            </label>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar registro" aria-label="Eliminar registro"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando || !validacion.valido}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Guardar en Libro de Ventas'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ── 3. Drawer de Compra / Gasto (Libro de Compras SENIAT) ────────────────────────────────────────────────────
export function DrawerCompra({ inicial, periodo, config, terceros, cerrar, alGuardar, alBorrar, alCrearTerceroRapido }) {
  const alicDefault = Number(config?.alicuota_iva_general ?? 16);
  const bcvDefault = Number(config?.tasa_bcv_referencia ?? 0);

  const [f, setF] = useState(() => {
    const fecha = inicial?.fecha_emision ? String(inicial.fecha_emision).slice(0, 10) : hoyYmdVe();
    const base = Number(inicial?.base_imponible ?? 0);
    const exenta = Number(inicial?.compras_exentas ?? 0);
    const pct = Number(inicial?.porcentaje_iva ?? alicDefault);
    const calc = calcularDocumento({ baseImponible: base, exento: exenta, alicuota: pct });
    return {
      id: inicial?.id ?? null,
      fecha_emision: fecha,
      periodo_fiscal: inicial?.periodo_fiscal ?? periodo ?? fecha.slice(0, 7),
      tercero_id: inicial?.tercero_id ?? '',
      tipo_documento: inicial?.tipo_documento ?? 'factura',
      numero_documento: inicial?.numero_documento ?? '',
      numero_control: inicial?.numero_control ?? '',
      documento_afectado: inicial?.documento_afectado ?? '',
      concepto_gasto: inicial?.concepto_gasto ?? '',
      categoria_gasto: inicial?.categoria_gasto ?? CATEGORIAS_GASTO[0],
      deducible_islr: inicial ? Boolean(inicial.deducible_islr) : true,
      tasa_bcv: inicial?.tasa_bcv ?? (bcvDefault > 0 ? bcvDefault : ''),
      monto_usd: Number(inicial?.monto_usd ?? 0),
      base_imponible: base,
      compras_exentas: exenta,
      porcentaje_iva: pct,
      monto_iva_credito: inicial ? Number(inicial.monto_iva_credito ?? calc.iva) : calc.iva,
      total_compras_con_iva: inicial ? Number(inicial.total_compras_con_iva ?? calc.total) : calc.total,
      igtf_pagado: Number(inicial?.igtf_pagado ?? 0),
      porcentaje_islr_retenido: Number(inicial?.porcentaje_islr_retenido ?? 0),
      islr_retenido_tercero: Number(inicial?.islr_retenido_tercero ?? 0),
      numero_comprobante_islr_emitido: inicial?.numero_comprobante_islr_emitido ?? '',
      islr_enterado: Boolean(inicial?.islr_enterado),
    };
  });

  const [modoManualIva, setModoManualIva] = useState(false);
  const [trayendoBcv, setTrayendoBcv] = useState(false);
  const [nuevoProvAbierto, setNuevoProvAbierto] = useState(false);
  const [nuevoProv, setNuevoProv] = useState({ rif: '', nombre: '', especial: false });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar]);

  const esNota = f.tipo_documento === 'nota_debito' || f.tipo_documento === 'nota_credito';

  const recalcular = (patch) => {
    setF((prev) => {
      const next = { ...prev, ...patch };
      const calc = calcularDocumento({
        baseImponible: next.base_imponible,
        exento: next.compras_exentas,
        alicuota: next.porcentaje_iva,
      });
      if (!modoManualIva) {
        next.monto_iva_credito = calc.iva;
        next.total_compras_con_iva = calc.total;
      }
      if (Number(next.porcentaje_islr_retenido) > 0 && ('base_imponible' in patch || 'compras_exentas' in patch || 'porcentaje_islr_retenido' in patch)) {
        next.islr_retenido_tercero = redondear2((next.base_imponible + next.compras_exentas) * (Number(next.porcentaje_islr_retenido) / 100));
      } else if ('porcentaje_islr_retenido' in patch && Number(next.porcentaje_islr_retenido) === 0) {
        next.islr_retenido_tercero = 0;
      }
      return next;
    });
  };

  const aplicarUsdABase = () => {
    const usd = Number(f.monto_usd) || 0;
    const tasa = Number(f.tasa_bcv) || 0;
    if (usd <= 0 || tasa <= 0) return;
    recalcular({ base_imponible: redondear2(usd * tasa) });
  };

  const traerBcv = async () => {
    setTrayendoBcv(true);
    try {
      const r = await obtenerTasaBcvOficial();
      setF((x) => ({ ...x, tasa_bcv: r.tasa }));
    } catch (e) {
      setErr(`No se pudo leer BCV (${mensajeDeError(e)}).`);
    }
    setTrayendoBcv(false);
  };

  const crearProvInline = async () => {
    const rif = normalizarRif(nuevoProv.rif);
    if (!/^[JVGECP]-[0-9]{7,9}(-[0-9])?$/.test(rif) || nuevoProv.nombre.trim().length < 2) {
      setErr('Indica un RIF válido y Razón Social del proveedor.');
      return;
    }
    setErr('');
    try {
      const id = await alCrearTerceroRapido({
        rif,
        nombre_razon_social: nuevoProv.nombre.trim(),
        tipo_tercero: 'proveedor',
        es_contribuyente_especial: nuevoProv.especial,
        porcentaje_retencion_iva: nuevoProv.especial ? 75 : 0,
      });
      setNuevoProvAbierto(false);
      setNuevoProv({ rif: '', nombre: '', especial: false });
      setF((x) => ({ ...x, tercero_id: id }));
    } catch (e) {
      setErr(mensajeDeError(e));
    }
  };

  const validacion = validarDocumentoFiscal({
    baseImponible: f.base_imponible,
    exento: f.compras_exentas,
    alicuota: f.porcentaje_iva,
    ivaIngresado: f.monto_iva_credito,
    totalIngresado: f.total_compras_con_iva,
  });

  const desembolsoReal = redondear2(f.total_compras_con_iva + f.igtf_pagado - f.islr_retenido_tercero);

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.tercero_id) { setErr('Selecciona el proveedor (RIF).'); return; }
    if (!f.numero_documento.trim() || !f.numero_control.trim()) {
      setErr('Indica N° de Documento y N° de Control de la factura del proveedor.');
      return;
    }
    if (esNota && !f.documento_afectado.trim()) {
      setErr('Indica la factura afectada por la Nota de Débito/Crédito.');
      return;
    }
    if (!validacion.valido) { setErr(validacion.errores[0]); return; }

    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        fecha_emision: f.fecha_emision,
        periodo_fiscal: f.periodo_fiscal || f.fecha_emision.slice(0, 7),
        tercero_id: f.tercero_id,
        tipo_documento: f.tipo_documento,
        numero_documento: f.numero_documento.trim(),
        numero_control: f.numero_control.trim(),
        documento_afectado: esNota ? f.documento_afectado.trim() : null,
        concepto_gasto: f.concepto_gasto.trim(),
        categoria_gasto: f.categoria_gasto,
        deducible_islr: f.deducible_islr,
        tasa_bcv: Number(f.tasa_bcv) > 0 ? Number(f.tasa_bcv) : null,
        monto_usd: Number(f.monto_usd) > 0 ? Number(f.monto_usd) : null,
        compras_exentas: redondear2(f.compras_exentas),
        base_imponible: redondear2(f.base_imponible),
        porcentaje_iva: Number(f.porcentaje_iva) || 16,
        monto_iva_credito: redondear2(f.monto_iva_credito),
        total_compras_con_iva: redondear2(f.total_compras_con_iva),
        igtf_pagado: redondear2(f.igtf_pagado),
        porcentaje_islr_retenido: Number(f.porcentaje_islr_retenido) || 0,
        islr_retenido_tercero: redondear2(f.islr_retenido_tercero),
        numero_comprobante_islr_emitido: f.numero_comprobante_islr_emitido.trim(),
        islr_enterado: f.islr_enterado,
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar la compra N° ${f.numero_documento}?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>Libro de Compras · {f.id ? 'Editar gasto' : 'Registrar compra o gasto'}</span>
            <h2>{f.numero_documento ? `${TIPOS_DOC.find((x) => x.k === f.tipo_documento)?.t} #${f.numero_documento}` : 'Nueva compra fiscal'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Tipo de documento</span>
              <select className="ld-campo" value={f.tipo_documento} onChange={(e) => setF((x) => ({ ...x, tipo_documento: e.target.value }))}>
                {TIPOS_DOC.map((t) => <option key={t.k} value={t.k}>{t.t}</option>)}
              </select>
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Categoría del gasto</span>
              <select className="ld-campo" value={f.categoria_gasto} onChange={(e) => setF((x) => ({ ...x, categoria_gasto: e.target.value }))}>
                {CATEGORIAS_GASTO.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Fecha de emisión</span>
              <input className="ld-campo" type="date" required value={f.fecha_emision}
                onChange={(e) => setF((x) => ({ ...x, fecha_emision: e.target.value, periodo_fiscal: e.target.value.slice(0, 7) }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Período fiscal (Libro)</span>
              <input className="ld-campo" type="month" required value={f.periodo_fiscal}
                onChange={(e) => setF((x) => ({ ...x, periodo_fiscal: e.target.value }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">N° Documento</span>
              <input className="ld-campo pn-mono" required maxLength={25} placeholder="000412"
                value={f.numero_documento} onChange={(e) => setF((x) => ({ ...x, numero_documento: e.target.value }))} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">N° Control</span>
              <input className="ld-campo pn-mono" required maxLength={25} placeholder="00-000412"
                value={f.numero_control} onChange={(e) => setF((x) => ({ ...x, numero_control: e.target.value }))} />
            </label>

            {esNota && (
              <label className="pn-campo">
                <span className="pn-campo__nombre">N° Factura afectada</span>
                <input className="ld-campo pn-mono" required maxLength={25} placeholder="Ej. 000412"
                  value={f.documento_afectado} onChange={(e) => setF((x) => ({ ...x, documento_afectado: e.target.value }))} />
              </label>
            )}

            {/* Proveedor */}
            <div className="pn-campo">
              <div className="fs-label-bar">
                <span className="pn-campo__nombre">Proveedor (RIF)</span>
                <button type="button" className="fs-link-btn" onClick={() => setNuevoProvAbierto((v) => !v)}>
                  <FiPlus aria-hidden="true" /> {nuevoProvAbierto ? 'Cerrar' : 'Nuevo RIF'}
                </button>
              </div>
              <select className="ld-campo" required value={f.tercero_id}
                onChange={(e) => setF((x) => ({ ...x, tercero_id: e.target.value }))}>
                <option value="">Selecciona proveedor…</option>
                {terceros.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.rif} · {t.nombre_razon_social}{t.es_contribuyente_especial ? ' ★ Cont. Especial' : ''}
                  </option>
                ))}
              </select>

              {nuevoProvAbierto && (
                <div className="fs-mini-form">
                  <div className="fs-mini-form__grid">
                    <input className="ld-campo pn-mono" placeholder="RIF (J-40123456-0)" value={nuevoProv.rif}
                      onChange={(e) => setNuevoProv((x) => ({ ...x, rif: e.target.value.toUpperCase() }))} />
                    <input className="ld-campo" placeholder="Nombre o Razón Social" value={nuevoProv.nombre}
                      onChange={(e) => setNuevoProv((x) => ({ ...x, nombre: e.target.value }))} />
                  </div>
                  <div className="fs-mini-form__pie">
                    <label className="fs-inline-chk">
                      <input type="checkbox" checked={nuevoProv.especial}
                        onChange={(e) => setNuevoProv((x) => ({ ...x, especial: e.target.checked }))} />
                      <span>Contribuyente Especial</span>
                    </label>
                    <button type="button" className="ld-btn ld-btn--primario" onClick={crearProvInline}>
                      <FiCheck aria-hidden="true" /> Guardar RIF
                    </button>
                  </div>
                </div>
              )}
            </div>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Concepto del gasto</span>
              <input className="ld-campo" maxLength={150} placeholder="Ej. Talonario fiscal, alquiler oficina, honorarios contables…"
                value={f.concepto_gasto} onChange={(e) => setF((x) => ({ ...x, concepto_gasto: e.target.value }))} />
            </label>

            {/* Conversor USD × BCV */}
            <div className="pn-campo">
              <div className="fs-bcv-box">
                <div className="fs-bcv-box__cab">
                  <span><FiDollarSign aria-hidden="true" /> Referencia USD × Tasa BCV (opcional)</span>
                  <button type="button" className="fs-link-btn" onClick={traerBcv} disabled={trayendoBcv}>
                    <FiRefreshCw aria-hidden="true" className={trayendoBcv ? 'ld-girando' : ''} /> Traer BCV hoy
                  </button>
                </div>
                <div className="fs-bcv-box__grid">
                  <div>
                    <small>Base en US$</small>
                    <CampoDinero prefijo="US$" valor={f.monto_usd} ariaLabel="Monto compra en dólares"
                      alCambiar={(v) => setF((x) => ({ ...x, monto_usd: v }))} />
                  </div>
                  <div>
                    <small>Tasa BCV (Bs./US$)</small>
                    <input className="ld-campo pn-mono" type="number" step="0.0001" min="0" placeholder="Ej. 48.5000"
                      value={f.tasa_bcv} onChange={(e) => setF((x) => ({ ...x, tasa_bcv: e.target.value }))} />
                  </div>
                  <button type="button" className="ld-btn" disabled={!Number(f.monto_usd) || !Number(f.tasa_bcv)}
                    onClick={aplicarUsdABase}>
                    Pasar a Bs.
                  </button>
                </div>
              </div>
            </div>

            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Base Imponible (Bs.)</span>
              <CampoDinero valor={f.base_imponible} ariaLabel="Base imponible compra"
                alCambiar={(v) => recalcular({ base_imponible: v })} />
            </div>

            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Compras Exentas / Sin crédito (Bs.)</span>
              <CampoDinero valor={f.compras_exentas} ariaLabel="Compras exentas"
                alCambiar={(v) => recalcular({ compras_exentas: v })} />
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Alícuota IVA (%)</span>
              <input className="ld-campo pn-mono" type="number" step="0.01" min="0" max="30"
                value={f.porcentaje_iva} onChange={(e) => recalcular({ porcentaje_iva: Number(e.target.value) })} />
            </label>

            <div className="pn-campo pn-campo--medio">
              <div className="fs-label-bar">
                <span className="pn-campo__nombre">IVA Crédito Fiscal ({f.porcentaje_iva}%)</span>
                <button type="button" className="fs-link-btn" onClick={() => {
                  const next = !modoManualIva;
                  setModoManualIva(next);
                  if (!next) {
                    const calc = calcularDocumento({ baseImponible: f.base_imponible, exento: f.compras_exentas, alicuota: f.porcentaje_iva });
                    setF((x) => ({ ...x, monto_iva_credito: calc.iva, total_compras_con_iva: calc.total }));
                  }
                }}>
                  {modoManualIva ? 'Auto-calcular' : 'Editar manual'}
                </button>
              </div>
              <CampoDinero valor={f.monto_iva_credito} disabled={!modoManualIva} ariaLabel="IVA crédito fiscal"
                alCambiar={(v) => setF((x) => ({ ...x, monto_iva_credito: v, total_compras_con_iva: redondear2(x.base_imponible + x.compras_exentas + v) }))} />
            </div>

            {/* IGTF 3% pagado en compras */}
            <div className="pn-campo">
              <div className="fs-ret-panel">
                <div className="fs-ret-panel__cab">
                  <b>IGTF 3% Pagado (solo pagos en divisas a Contribuyente Especial)</b>
                  <button type="button" className="fs-chip-btn"
                    onClick={() => setF((x) => ({ ...x, igtf_pagado: redondear2(x.total_compras_con_iva * 0.03) }))}>
                    Calcular 3%
                  </button>
                </div>
                <div className="fs-ret-panel__grid fs-ret-panel__grid--2">
                  <div>
                    <small>IGTF Pagado (Bs.)</small>
                    <CampoDinero valor={f.igtf_pagado} ariaLabel="IGTF pagado"
                      alCambiar={(v) => setF((x) => ({ ...x, igtf_pagado: v }))} />
                  </div>
                  <p className="fs-ayuda-inline">Gasto contable: <b>no suma</b> crédito fiscal de IVA ni es deducible de ISLR (Art. 18 Ley IGTF).</p>
                </div>
              </div>
            </div>

            {/* Retención de ISLR efectuada por Web Bonding a tercero */}
            <div className="pn-campo">
              <div className="fs-ret-panel">
                <div className="fs-ret-panel__cab">
                  <b>Retención ISLR a tercero (honorarios / alquileres — enterar antes del día 10)</b>
                  <div className="fs-ret-chips">
                    {[0, 2, 3, 5].map((pct) => (
                      <button key={pct} type="button"
                        className={`fs-chip-btn${Number(f.porcentaje_islr_retenido) === pct ? ' is-on' : ''}`}
                        onClick={() => recalcular({ porcentaje_islr_retenido: pct })}>
                        {pct === 0 ? '0%' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fs-ret-panel__grid">
                  <div>
                    <small>Monto ISLR retenido (Bs.)</small>
                    <CampoDinero valor={f.islr_retenido_tercero} ariaLabel="ISLR retenido a tercero"
                      alCambiar={(v) => setF((x) => ({ ...x, islr_retenido_tercero: v }))} />
                  </div>
                  <label>
                    <small>N° Comprobante emitido</small>
                    <input className="ld-campo pn-mono" maxLength={30} placeholder="Opcional"
                      value={f.numero_comprobante_islr_emitido}
                      onChange={(e) => setF((x) => ({ ...x, numero_comprobante_islr_emitido: e.target.value }))} />
                  </label>
                  <label className="fs-inline-chk" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                    <input type="checkbox" checked={f.islr_enterado}
                      onChange={(e) => setF((x) => ({ ...x, islr_enterado: e.target.checked }))} />
                    <span>Ya enterado al SENIAT</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="pn-campo">
              <label className="fs-check-row">
                <input type="checkbox" checked={f.deducible_islr}
                  onChange={(e) => setF((x) => ({ ...x, deducible_islr: e.target.checked }))} />
                <span>
                  <b>Gasto deducible del ISLR anual</b>
                  <small>Factura fiscal a nombre de WEB BONDING, C.A. con RIF J-50804362-6 y necesaria para producir la renta.</small>
                </span>
              </label>
            </div>

            <div className="pn-campo">
              <div className={`fs-total-strip${!validacion.valido ? ' is-error' : ''}`}>
                <div>
                  <span>Total Compra con IVA</span>
                  <strong>{fmtVes(f.total_compras_con_iva)}</strong>
                </div>
                <div className="fs-total-strip__neto">
                  <span>Salida real de caja</span>
                  <b>{fmtVes(desembolsoReal)}</b>
                </div>
              </div>
              {!validacion.valido && (
                <p className="ld-error" role="alert" style={{ marginTop: 8 }}>
                  <FiAlertTriangle aria-hidden="true" /> {validacion.errores[0]}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar compra" aria-label="Eliminar compra"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando || !validacion.valido}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Guardar en Libro de Compras'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
