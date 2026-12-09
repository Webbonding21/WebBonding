/* eslint-disable react/prop-types */
// Paneles laterales del Módulo Finanzas / Tesorería (/admin/finanzas):
//   · CampoDineroFin: máscara entrando por la derecha (1 → 0,01) para montos en USDT y US$ BCV.
//   · DrawerMovimiento: cobros de proyectos, cobros recurrentes, gastos, retiros y abonos de deuda.
//   · DrawerProyecto: alta/edición/pausa/cierre de proyectos y su mensualidad recurrente.
//   · DrawerDeuda: alta/edición de cuentas por pagar con moneda real e interés mensual.
import { useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiInfo, FiTrash2, FiX } from 'react-icons/fi';
import {
  ESTADOS_PROYECTO,
  ESTADOS_REC,
  MONEDAS,
  MONEDAS_PROYECTO,
  PRIORIDADES_DEUDA,
  TIPOS_MOV,
  fmtBcv,
  fmtEqUsdt,
  fmtMoneda,
  fmtUsdt,
  formatearNumeroVe,
  hoyYmdVe,
  redondear2,
} from '../../lib/finanzas';
import { parsearMascaraDinero } from '../../lib/fiscal';
import { mensajeDeError } from './datos';

// Input de dinero entrando por la derecha (1 → 0,01), nunca para tasas ni porcentajes
export function CampoDineroFin({ valor, alCambiar, prefijo = 'USDT', disabled = false, id, ariaLabel, permiteVacio = false }) {
  const vacio = permiteVacio && (valor === null || valor === undefined || valor === '');
  const texto = vacio ? '' : formatearNumeroVe(Number(valor) || 0, 2);
  const largo = String(prefijo || '').length;
  const claseAncho = largo >= 6 ? ' fn-dinero--largo' : largo >= 4 ? ' fn-dinero--medio' : '';

  return (
    <div className={`fn-dinero${claseAncho}${disabled ? ' is-off' : ''}`}>
      <span className="fn-dinero__pre" aria-hidden="true">{prefijo}</span>
      <input
        id={id}
        className="ld-campo fn-dinero__inp"
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        placeholder={vacio ? 'Sin registrar' : undefined}
        disabled={disabled}
        value={texto}
        onChange={(e) => {
          const raw = e.target.value;
          if (permiteVacio && !raw.replace(/\D/g, '')) {
            alCambiar(null);
            return;
          }
          alCambiar(parsearMascaraDinero(raw));
        }}
        onFocus={(e) => {
          const el = e.target;
          requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
        }}
      />
    </div>
  );
}

// ── 1. Drawer de Movimiento (Cobro / Gasto / Abono de Deuda / Retiro) ───────────────────────────────────────

export function DrawerMovimiento({ inicial, resumen, cerrar, alGuardar, alBorrar }) {
  const proyectos = useMemo(() => resumen?.proyectos || [], [resumen?.proyectos]);
  const deudas = useMemo(() => resumen?.deudas || [], [resumen?.deudas]);
  const tasas = resumen?.tasas || { bcv: 937.3539, usdt: 1096.0, factor_bcv_a_usdt: 0.85525 };

  const [f, setF] = useState(() => {
    const tipoIni = inicial?.tipo || 'cobro_proyecto';
    const proyIni = inicial?.proyecto_id ? proyectos.find((p) => p.id === inicial.proyecto_id) : null;
    const deudaIni = inicial?.deuda_id ? deudas.find((d) => d.id === inicial.deuda_id) : null;
    const monedaIni = inicial?.moneda
      || (proyIni && proyIni.moneda !== 'MIX' ? proyIni.moneda : null)
      || deudaIni?.moneda
      || 'USDT';
    const conceptoIni = inicial?.concepto
      || (proyIni && tipoIni === 'cobro_proyecto'
        ? `${proyIni.nombre} — Pago #${Math.min(proyIni.cuotas_totales, (proyIni.cuotas_pagadas || 0) + 1)}`
        : proyIni && tipoIni === 'cobro_recurrente'
          ? `${proyIni.nombre} — Mensualidad recurrente`
          : deudaIni && tipoIni === 'pago_deuda'
            ? `Abono a ${deudaIni.acreedor}`
            : '');
    const montoIni = inicial?.monto !== undefined && inicial?.monto !== null
      ? Number(inicial.monto)
      : proyIni && tipoIni === 'cobro_recurrente' && proyIni.recurrente_monto > 0
        ? proyIni.recurrente_monto
        : proyIni && tipoIni === 'cobro_proyecto' && proyIni.saldo_por_cobrar > 0
          ? (proyIni.cuotas_restantes > 1 ? redondear2(proyIni.saldo_por_cobrar / proyIni.cuotas_restantes) : proyIni.saldo_por_cobrar)
          : deudaIni && tipoIni === 'pago_deuda' && deudaIni.saldo_actual > 0
            ? deudaIni.saldo_actual
            : 0;
    return {
      id: inicial?.id ?? null,
      fecha: inicial?.fecha ? String(inicial.fecha).slice(0, 10) : hoyYmdVe(),
      tipo: tipoIni,
      moneda: monedaIni,
      monto: montoIni,
      proyecto_id: inicial?.proyecto_id ?? '',
      deuda_id: inicial?.deuda_id ?? '',
      concepto: conceptoIni,
      referencia: inicial?.referencia ?? '',
      es_historico: Boolean(inicial?.es_historico),
    };
  });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const proySel = useMemo(() => proyectos.find((p) => p.id === f.proyecto_id) || null, [proyectos, f.proyecto_id]);
  const deudaSel = useMemo(() => deudas.find((d) => d.id === f.deuda_id) || null, [deudas, f.deuda_id]);

  const muestraProyecto = f.tipo === 'cobro_proyecto' || f.tipo === 'cobro_recurrente';
  const muestraDeuda = f.tipo === 'pago_deuda';

  const eqUsdt = f.moneda === 'BCV' ? redondear2(f.monto * tasas.factor_bcv_a_usdt) : redondear2(f.monto);
  const eqBs = redondear2(f.monto * (f.moneda === 'BCV' ? tasas.bcv : tasas.usdt));

  const alCambiarProyecto = (pid) => {
    const p = proyectos.find((x) => x.id === pid);
    setF((prev) => {
      const sig = { ...prev, proyecto_id: pid };
      if (p) {
        if (prev.tipo === 'cobro_proyecto' && p.moneda !== 'MIX') sig.moneda = p.moneda;
        if (prev.tipo === 'cobro_recurrente') sig.moneda = p.recurrente_moneda || 'USDT';
        if (!prev.id && (!prev.concepto.trim() || prev.concepto.includes(' — '))) {
          sig.concepto = prev.tipo === 'cobro_recurrente'
            ? `${p.nombre} — Mensualidad recurrente`
            : `${p.nombre} — Pago #${Math.min(p.cuotas_totales, (p.cuotas_pagadas || 0) + 1)}`;
        }
        if (!prev.id && prev.monto === 0) {
          if (prev.tipo === 'cobro_recurrente' && p.recurrente_monto > 0) sig.monto = p.recurrente_monto;
          else if (prev.tipo === 'cobro_proyecto' && p.saldo_por_cobrar > 0) {
            sig.monto = p.cuotas_restantes > 1
              ? redondear2(p.saldo_por_cobrar / p.cuotas_restantes)
              : p.saldo_por_cobrar;
          }
        }
      }
      return sig;
    });
  };

  const alCambiarDeuda = (did) => {
    const d = deudas.find((x) => x.id === did);
    setF((prev) => {
      const sig = { ...prev, deuda_id: did };
      if (d) {
        sig.moneda = d.moneda;
        if (!prev.id && (!prev.concepto.trim() || prev.concepto.startsWith('Abono a '))) {
          sig.concepto = `Abono a ${d.acreedor}`;
        }
        if (!prev.id && prev.monto === 0 && d.saldo_actual > 0) {
          sig.monto = d.saldo_actual;
        }
      }
      return sig;
    });
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (Number(f.monto) <= 0) {
      setErr('Indica un monto mayor a cero.');
      return;
    }
    if (f.concepto.trim().length < 2) {
      setErr('Indica un concepto claro para el movimiento.');
      return;
    }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        fecha: f.fecha,
        tipo: f.tipo,
        moneda: f.moneda,
        monto: redondear2(f.monto),
        tasa_bcv_dia: tasas.bcv,
        tasa_usdt_dia: tasas.usdt,
        proyecto_id: muestraProyecto && f.proyecto_id ? f.proyecto_id : null,
        deuda_id: muestraDeuda && f.deuda_id ? f.deuda_id : null,
        concepto: f.concepto.trim(),
        referencia: f.referencia.trim() || null,
        es_historico: Boolean(f.es_historico),
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar el movimiento «${f.concepto}»?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const tipoObj = TIPOS_MOV.find((t) => t.k === f.tipo);

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar movimiento' : 'Registrar movimiento'}</span>
            <h2>{tipoObj?.t || 'Movimiento de caja'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Tipo de movimiento</span>
              <select className="ld-campo" value={f.tipo} onChange={(e) => set('tipo', e.target.value)}>
                <optgroup label="Entradas (+)">
                  {TIPOS_MOV.filter((t) => t.signo > 0).map((t) => (
                    <option key={t.k} value={t.k}>{t.t}</option>
                  ))}
                </optgroup>
                <optgroup label="Salidas (−)">
                  {TIPOS_MOV.filter((t) => t.signo < 0).map((t) => (
                    <option key={t.k} value={t.k}>{t.t}</option>
                  ))}
                </optgroup>
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Fecha</span>
              <input className="ld-campo pn-mono" type="date" required value={f.fecha}
                onChange={(e) => set('fecha', e.target.value)} />
            </label>

            {muestraProyecto && (
              <label className="pn-campo">
                <span className="pn-campo__nombre">Proyecto vinculado <span className="pn-opcional">(actualiza saldo y cuotas)</span></span>
                <select className="ld-campo" value={f.proyecto_id} onChange={(e) => alCambiarProyecto(e.target.value)}>
                  <option value="">— Selecciona un proyecto —</option>
                  {proyectos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre} ({p.moneda === 'BCV' ? 'US$ BCV' : p.moneda} · {p.estado}{p.saldo_por_cobrar > 0 ? ` · saldo ${formatearNumeroVe(p.saldo_por_cobrar)}` : ''})
                    </option>
                  ))}
                </select>
                {proySel && (
                  <small className="fn-ayuda">
                    Saldo actual: <b>{fmtMoneda(proySel.saldo_por_cobrar, proySel.moneda)}</b> ({proySel.cuotas_pagadas}/{proySel.cuotas_totales} cuotas).
                    {proySel.nota_fiscal ? ` Nota fiscal: ${proySel.nota_fiscal}` : ''}
                  </small>
                )}
              </label>
            )}

            {muestraDeuda && (
              <label className="pn-campo">
                <span className="pn-campo__nombre">Cuenta por pagar <span className="pn-opcional">(rebaja el saldo automáticamente)</span></span>
                <select className="ld-campo" value={f.deuda_id} onChange={(e) => alCambiarDeuda(e.target.value)}>
                  <option value="">— Selecciona el acreedor —</option>
                  {deudas.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.acreedor} ({d.moneda === 'BCV' ? 'US$ BCV' : 'USDT'} · saldo {formatearNumeroVe(d.saldo_actual)})
                    </option>
                  ))}
                </select>
                {deudaSel && (
                  <small className="fn-ayuda">
                    Saldo actual con {deudaSel.acreedor}: <b>{fmtMoneda(deudaSel.saldo_actual, deudaSel.moneda)}</b>
                    {deudaSel.tasa_interes_mensual > 0 ? ` · Interés ${deudaSel.tasa_interes_mensual}% mensual.` : '.'}
                  </small>
                )}
              </label>
            )}

            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Moneda real del dinero</span>
              <div className="fn-moneda-seg" role="group" aria-label="Elegir moneda">
                {MONEDAS.map((m) => (
                  <button
                    key={m.k}
                    type="button"
                    className={`fn-seg-btn${f.moneda === m.k ? ` is-on is-${m.k.toLowerCase()}` : ''}`}
                    onClick={() => set('moneda', m.k)}
                  >
                    {m.corto}
                  </button>
                ))}
              </div>
            </div>

            <div className="pn-campo pn-campo--medio">
              <label className="pn-campo__nombre" htmlFor="fn-mov-monto">Monto ({f.moneda === 'BCV' ? 'US$ BCV' : 'USDT'})</label>
              <CampoDineroFin
                id="fn-mov-monto"
                prefijo={f.moneda === 'BCV' ? 'US$ BCV' : 'USDT'}
                valor={f.monto}
                alCambiar={(v) => set('monto', v)}
              />
            </div>

            <div className="pn-campo">
              <div className={`fn-conv-strip is-${f.moneda.toLowerCase()}`}>
                <div>
                  <span>Equivalente real en USDT</span>
                  <strong>{fmtEqUsdt(eqUsdt)}</strong>
                </div>
                <div className="fn-conv-strip__der">
                  <span>Equivalente en Bolívares ({f.moneda === 'BCV' ? 'tasa BCV' : 'tasa USDT'})</span>
                  <b>Bs. {formatearNumeroVe(eqBs, 2)}</b>
                </div>
              </div>
            </div>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Concepto</span>
              <input className="ld-campo" required maxLength={240}
                placeholder="Ej. Set Point Beach Club — 3.º pago (20% final)"
                value={f.concepto} onChange={(e) => set('concepto', e.target.value)} />
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Referencia / Comprobante <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo pn-mono" maxLength={100}
                placeholder="Ej. Fact. 000010, Binance Pay, Pago Móvil R4"
                value={f.referencia} onChange={(e) => set('referencia', e.target.value)} />
            </label>

            <div className="pn-campo">
              <label className="fn-check-inline">
                <input type="checkbox" checked={f.es_historico} onChange={(e) => set('es_historico', e.target.checked)} />
                <span>
                  <b>Pertenece al corte histórico (cerrado el 29/09/2026)</b>
                  <small>Márcalo solo si estás ajustando cobros previos al 29/09 para no duplicarlos con el saldo inicial de 250,00 USDT.</small>
                </span>
              </label>
            </div>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar movimiento" aria-label="Eliminar movimiento"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Registrar movimiento'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ── 2. Drawer de Proyecto y Recurrente ──────────────────────────────────────────────────────────────────────

export function DrawerProyecto({ inicial, cerrar, alGuardar, alBorrar }) {
  const [f, setF] = useState({
    id: inicial?.id ?? null,
    nombre: inicial?.nombre ?? '',
    cliente: inicial?.cliente ?? '',
    moneda: inicial?.moneda ?? 'USDT',
    estado: inicial?.estado ?? 'activo',
    monto_contratado: Number(inicial?.monto_contratado ?? 0),
    cuotas_totales: Number(inicial?.cuotas_totales ?? 3),
    cuotas_pagadas: Number(inicial?.cuotas_pagadas ?? 0),
    saldo_condonado: Number(inicial?.saldo_condonado ?? 0),
    saldo_pausado: Number(inicial?.saldo_pausado ?? 0),
    recurrente_estado: inicial?.recurrente_estado ?? 'por_activar',
    recurrente_moneda: inicial?.recurrente_moneda ?? 'USDT',
    recurrente_monto: Number(inicial?.recurrente_monto ?? 0),
    recurrente_monto_max: Number(inicial?.recurrente_monto_max ?? 0),
    recurrente_potencial: Number(inicial?.recurrente_potencial ?? 0),
    nota_fiscal: inicial?.nota_fiscal ?? '',
    notas: inicial?.notas ?? '',
    orden: Number(inicial?.orden ?? 80),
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
    if (f.nombre.trim().length < 2) {
      setErr('Indica el nombre del proyecto.');
      return;
    }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        nombre: f.nombre.trim(),
        cliente: f.cliente.trim() || null,
        moneda: f.moneda,
        estado: f.estado,
        monto_contratado: redondear2(f.monto_contratado),
        cuotas_totales: Math.max(1, Number(f.cuotas_totales) || 1),
        cuotas_pagadas: Math.max(0, Number(f.cuotas_pagadas) || 0),
        saldo_condonado: redondear2(f.saldo_condonado),
        saldo_pausado: redondear2(f.saldo_pausado),
        recurrente_estado: f.recurrente_estado,
        recurrente_moneda: f.recurrente_moneda,
        recurrente_monto: redondear2(f.recurrente_monto),
        recurrente_monto_max: redondear2(Math.max(f.recurrente_monto, f.recurrente_monto_max)),
        recurrente_potencial: redondear2(Math.max(f.recurrente_monto, f.recurrente_potencial)),
        nota_fiscal: f.nota_fiscal.trim() || null,
        notas: f.notas.trim() || null,
        orden: Number(f.orden) || 100,
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar el proyecto «${f.nombre}»? Sus movimientos quedarán registrados sin vínculo.`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const prefProy = f.moneda === 'BCV' ? 'US$ BCV' : f.moneda === 'MIX' ? 'US$' : 'USDT';
  const prefRec = f.recurrente_moneda === 'BCV' ? 'US$ BCV' : 'USDT';

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar proyecto y recurrente' : 'Nuevo proyecto en cartera'}</span>
            <h2>{f.nombre.trim() || 'Proyecto Web Bonding'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Nombre del proyecto</span>
              <input className="ld-campo" required maxLength={140} placeholder="Ej. ViaGO"
                value={f.nombre} onChange={(e) => set('nombre', e.target.value)} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Cliente / Contacto</span>
              <input className="ld-campo" maxLength={160} placeholder="Nombre o razón social"
                value={f.cliente} onChange={(e) => set('cliente', e.target.value)} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Moneda del contrato</span>
              <select className="ld-campo" value={f.moneda} onChange={(e) => set('moneda', e.target.value)}>
                {MONEDAS_PROYECTO.map((m) => <option key={m.k} value={m.k}>{m.t}</option>)}
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Estado de cartera</span>
              <select className="ld-campo" value={f.estado} onChange={(e) => set('estado', e.target.value)}>
                {ESTADOS_PROYECTO.map((e) => <option key={e.k} value={e.k}>{e.t}</option>)}
              </select>
            </label>

            <div className="pn-campo pn-campo--medio">
              <label className="pn-campo__nombre" htmlFor="fn-pr-monto">Monto contratado</label>
              <CampoDineroFin id="fn-pr-monto" prefijo={prefProy} valor={f.monto_contratado}
                alCambiar={(v) => set('monto_contratado', v)} />
            </div>

            <div className="pn-campo pn-campo--medio fn-cuotas-pair">
              <label>
                <span className="pn-campo__nombre">Cuotas pagadas</span>
                <input className="ld-campo pn-mono" type="number" min={0} max={24}
                  value={f.cuotas_pagadas} onChange={(e) => set('cuotas_pagadas', Number(e.target.value))} />
              </label>
              <label>
                <span className="pn-campo__nombre">Cuotas totales</span>
                <input className="ld-campo pn-mono" type="number" min={1} max={24}
                  value={f.cuotas_totales} onChange={(e) => set('cuotas_totales', Number(e.target.value))} />
              </label>
            </div>

            {f.estado !== 'activo' && (
              <>
                <div className="pn-campo pn-campo--medio">
                  <label className="pn-campo__nombre" htmlFor="fn-pr-cond">Saldo condonado / no cobrable</label>
                  <CampoDineroFin id="fn-pr-cond" prefijo={prefProy} valor={f.saldo_condonado}
                    alCambiar={(v) => set('saldo_condonado', v)} />
                </div>
                <div className="pn-campo pn-campo--medio">
                  <label className="pn-campo__nombre" htmlFor="fn-pr-paus">Saldo pausado (fuera de CxC)</label>
                  <CampoDineroFin id="fn-pr-paus" prefijo={prefProy} valor={f.saldo_pausado}
                    alCambiar={(v) => set('saldo_pausado', v)} />
                </div>
              </>
            )}

            <div className="pn-campo">
              <div className="fn-subbox">
                <div className="fn-subbox__cab">
                  <b>Mensualidad recurrente (mantenimiento / soporte)</b>
                </div>
                <div className="fn-subbox__grid">
                  <label>
                    <small>Estado mensualidad</small>
                    <select className="ld-campo" value={f.recurrente_estado} onChange={(e) => set('recurrente_estado', e.target.value)}>
                      {ESTADOS_REC.map((r) => <option key={r.k} value={r.k}>{r.t}</option>)}
                    </select>
                  </label>
                  <label>
                    <small>Moneda recurrente</small>
                    <select className="ld-campo" value={f.recurrente_moneda} onChange={(e) => set('recurrente_moneda', e.target.value)}>
                      {MONEDAS.map((m) => <option key={m.k} value={m.k}>{m.corto}</option>)}
                    </select>
                  </label>
                  <div>
                    <small>Cuota mensual base</small>
                    <CampoDineroFin prefijo={prefRec} valor={f.recurrente_monto}
                      alCambiar={(v) => set('recurrente_monto', v)} />
                  </div>
                  <div>
                    <small>Potencial / techo (si aplica)</small>
                    <CampoDineroFin prefijo={prefRec} valor={f.recurrente_potencial}
                      alCambiar={(v) => setF((x) => ({ ...x, recurrente_potencial: v, recurrente_monto_max: Math.max(v, x.recurrente_monto) }))} />
                  </div>
                </div>
              </div>
            </div>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Nota fiscal / retenciones <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo" rows={2}
                placeholder="Ej. Retenciones Fact. 000009 acreditables a 2.ª cuota"
                value={f.nota_fiscal} onChange={(e) => set('nota_fiscal', e.target.value)} />
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Notas operativas <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo" rows={2}
                placeholder="Número de contrato, condiciones o fechas clave"
                value={f.notas} onChange={(e) => set('notas', e.target.value)} />
            </label>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar proyecto" aria-label="Eliminar proyecto"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar proyecto' : 'Crear proyecto'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ── 3. Drawer de Cuenta por Pagar (Deuda / Préstamo) ────────────────────────────────────────────────────────

export function DrawerDeuda({ inicial, tasas, cerrar, alGuardar, alBorrar }) {
  const [f, setF] = useState({
    id: inicial?.id ?? null,
    acreedor: inicial?.acreedor ?? '',
    concepto: inicial?.concepto ?? '',
    moneda: inicial?.moneda ?? 'USDT',
    capital_inicial: Number(inicial?.capital_inicial ?? 0),
    saldo_actual: Number(inicial?.saldo_actual ?? 0),
    tasa_interes_mensual: Number(inicial?.tasa_interes_mensual ?? 0),
    prioridad: inicial?.prioridad ?? 'media',
    estado: inicial?.estado ?? 'activa',
    notas: inicial?.notas ?? '',
  });
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [cerrar]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const factor = tasas?.factor_bcv_a_usdt || 0.85525;
  const saldoEq = f.moneda === 'BCV' ? redondear2(f.saldo_actual * factor) : redondear2(f.saldo_actual);
  const interesMes = f.tasa_interes_mensual > 0
    ? redondear2((f.capital_inicial > 0 ? f.capital_inicial : f.saldo_actual) * (f.tasa_interes_mensual / 100))
    : 0;
  const interesMesEq = f.moneda === 'BCV' ? redondear2(interesMes * factor) : interesMes;

  const enviar = async (e) => {
    e.preventDefault();
    if (f.acreedor.trim().length < 2) {
      setErr('Indica el nombre del acreedor.');
      return;
    }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id, {
        acreedor: f.acreedor.trim(),
        concepto: f.concepto.trim() || 'Préstamo / cuenta por pagar',
        moneda: f.moneda,
        capital_inicial: redondear2(f.capital_inicial || f.saldo_actual),
        saldo_actual: redondear2(f.saldo_actual),
        tasa_interes_mensual: redondear2(f.tasa_interes_mensual),
        prioridad: f.prioridad,
        estado: redondear2(f.saldo_actual) === 0 ? 'saldada' : f.estado,
        notas: f.notas.trim() || null,
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar la cuenta por pagar de «${f.acreedor}»?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const pref = f.moneda === 'BCV' ? 'US$ BCV' : 'USDT';

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar cuenta por pagar' : 'Nueva cuenta por pagar'}</span>
            <h2>{f.acreedor.trim() || 'Deuda / Préstamo'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Acreedor</span>
              <input className="ld-campo" required maxLength={140} placeholder="Ej. Alejandro Rodríguez"
                value={f.acreedor} onChange={(e) => set('acreedor', e.target.value)} />
            </label>

            <div className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Moneda pactada</span>
              <div className="fn-moneda-seg" role="group" aria-label="Moneda de la deuda">
                {MONEDAS.map((m) => (
                  <button
                    key={m.k}
                    type="button"
                    className={`fn-seg-btn${f.moneda === m.k ? ` is-on is-${m.k.toLowerCase()}` : ''}`}
                    onClick={() => set('moneda', m.k)}
                  >
                    {m.corto}
                  </button>
                ))}
              </div>
            </div>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Concepto</span>
              <input className="ld-campo" required maxLength={240}
                placeholder="Ej. Préstamo de 500 US$ BCV con interés del 20% mensual"
                value={f.concepto} onChange={(e) => set('concepto', e.target.value)} />
            </label>

            <div className="pn-campo pn-campo--medio">
              <label className="pn-campo__nombre" htmlFor="fn-d-cap">Capital inicial</label>
              <CampoDineroFin id="fn-d-cap" prefijo={pref} valor={f.capital_inicial}
                alCambiar={(v) => set('capital_inicial', v)} />
            </div>

            <div className="pn-campo pn-campo--medio">
              <label className="pn-campo__nombre" htmlFor="fn-d-saldo">Saldo actual pendiente</label>
              <CampoDineroFin id="fn-d-saldo" prefijo={pref} valor={f.saldo_actual}
                alCambiar={(v) => set('saldo_actual', v)} />
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Interés mensual (%)</span>
              <input className="ld-campo pn-mono" type="number" step="0.5" min={0} max={100}
                value={f.tasa_interes_mensual}
                onChange={(e) => set('tasa_interes_mensual', Number(e.target.value) || 0)} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Prioridad de pago</span>
              <select className="ld-campo" value={f.prioridad} onChange={(e) => set('prioridad', e.target.value)}>
                {PRIORIDADES_DEUDA.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}
              </select>
            </label>

            <div className="pn-campo">
              <div className={`fn-conv-strip is-${f.moneda.toLowerCase()}`}>
                <div>
                  <span>Equivalente actual en USDT</span>
                  <strong>{fmtEqUsdt(saldoEq)}</strong>
                </div>
                <div className="fn-conv-strip__der">
                  <span>{interesMes > 0 ? 'Costo de interés mensual' : 'Sin interés mensual'}</span>
                  <b>{interesMes > 0 ? `${f.moneda === 'BCV' ? fmtBcv(interesMes) : fmtUsdt(interesMes)} (≈ ${fmtEqUsdt(interesMesEq)})` : '0,00'}</b>
                </div>
              </div>
            </div>

            {f.moneda === 'BCV' && (
              <div className="pn-campo">
                <p className="fn-tip-inline">
                  <FiInfo aria-hidden="true" /> Al ser deuda en US$ BCV, págala directamente con ingresos en bolívares BCV para no perder la brecha cambiaria.
                </p>
              </div>
            )}

            <label className="pn-campo">
              <span className="pn-campo__nombre">Notas / estrategia de pago <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo" rows={2}
                value={f.notas} onChange={(e) => set('notas', e.target.value)} />
            </label>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar deuda" aria-label="Eliminar deuda"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Registrar deuda'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
