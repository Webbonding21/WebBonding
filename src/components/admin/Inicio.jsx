/* eslint-disable react/prop-types */
// El resumen del panel /admin: tareas pendientes del equipo, números del día (leads, clientes, contenido web) y accesos
// directos según las secciones permitidas para el tipo de usuario actual.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiAlertCircle, FiArrowRight, FiArrowUpRight } from 'react-icons/fi';
import { CLAVES, ESTADOS, INICIALES, consultar, contar, hace, tipoCorto } from '../leads/datos';
import { cargarPanelFinanzas, formatearNumeroVe } from '../../lib/finanzas';
import { SECCIONES } from './secciones';

const numero = (n) => (n ?? 0).toLocaleString('es-VE');
const ocultos = (n) => (n > 0 ? `${numero(n)} ${n === 1 ? 'oculto' : 'ocultos'}` : '');

export default function Inicio({ acceso, resumen, tareasResumen, aqui }) {
  const rol = acceso?.rol ?? 'lectura';
  const secs = acceso?.secciones ?? [];
  const puede = (id) => rol === 'admin' || secs.includes(id);
  const venta = puede('leads');
  const veTareas = puede('tareas');
  const vePortafolio = puede('portafolio');
  const veFinanzas = puede('finanzas');
  const web = SECCIONES.filter((s) => s.grupo === 'web' && puede(s.id));

  const [cuenta, setCuenta] = useState(null);
  const [ultimos, setUltimos] = useState(null);
  const [finRes, setFinRes] = useState(null);
  const [ahora] = useState(() => Date.now());

  useEffect(() => {
    if (!venta) return undefined;
    let vivo = true;
    contar(INICIALES).then((c) => vivo && setCuenta(c)).catch(() => vivo && setCuenta({}));
    consultar(INICIALES, 0).then((r) => vivo && setUltimos(r.filas.slice(0, 6))).catch(() => vivo && setUltimos([]));
    return () => { vivo = false; };
  }, [venta]);

  useEffect(() => {
    if (!veFinanzas) return undefined;
    let vivo = true;
    cargarPanelFinanzas().then((r) => vivo && setFinRes(r)).catch(() => vivo && setFinRes(false));
    return () => { vivo = false; };
  }, [veFinanzas]);

  const hoy = new Date().toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="pn-inicio">
      <div className="pn-cab">
        <div>
          <h1>Resumen</h1>
          <p>{hoy.charAt(0).toUpperCase() + hoy.slice(1)}. Lo que hay hoy en Web Bonding, y cada cosa lleva a donde se cambia.</p>
        </div>
      </div>

      {!venta && !veTareas && !web.length && (
        <p className="pn-nota">Tu usuario ({acceso?.rol_nombre ?? rol}) tiene acceso a las <a href="/r4apertura">Cuentas R4</a>. Para más secciones, pídele permiso a Williams.</p>
      )}

      {(venta || veTareas || vePortafolio || veFinanzas) && (
        <div className="pn-kpis">
          {veFinanzas && (
            <Link to={aqui('/admin/finanzas')} className="pn-kpi">
              <span>Caja teórica hoy</span>
              <b style={{ fontSize: '1.75rem' }}>
                {finRes === null ? '…' : finRes ? `${formatearNumeroVe(finRes.caja.hoy_eq_total, 0)} USDT` : 'Finanzas'}
              </b>
              <small>
                {finRes
                  ? `CxC ${formatearNumeroVe(finRes.cxc.eq_total, 0)} · Deudas ${formatearNumeroVe(finRes.cxp.eq_total, 0)}`
                  : 'USDT vs US$ BCV · Abrir'}
              </small>
            </Link>
          )}
          {veTareas && (
            <Link to={aqui('/admin/tareas')} className={`pn-kpi${(tareasResumen?.vencidas ?? 0) > 0 ? ' pn-kpi--coral' : ''}`}>
              <span>Tareas pendientes</span>
              <b>{tareasResumen ? numero(tareasResumen.pendientes) : '…'}</b>
              <small>
                {tareasResumen
                  ? (tareasResumen.vencidas > 0
                    ? <><FiAlertCircle aria-hidden="true" /> {numero(tareasResumen.vencidas)} vencida{tareasResumen.vencidas === 1 ? '' : 's'} · {numero(tareasResumen.mias)} tuyas</>
                    : `${numero(tareasResumen.mias)} asignadas a ti`)
                  : ''}
              </small>
            </Link>
          )}
          {venta && (
            <>
              <Link to={aqui('/admin/leads?estado=nuevo')} className={`pn-kpi${cuenta?.nuevo ? ' pn-kpi--coral' : ''}`}>
                <span>Leads nuevos</span>
                <b>{cuenta ? numero(cuenta.nuevo) : '…'}</b>
                <small>{cuenta?.urgentes ? <><FiAlertCircle aria-hidden="true" /> {numero(cuenta.urgentes)} sin contactar hace más de 1 h</> : 'Ninguno va tarde'}</small>
              </Link>
              <Link to={aqui('/admin/leads?estado=propuesta')} className="pn-kpi">
                <span>Con propuesta</span>
                <b>{cuenta ? numero(cuenta.propuesta) : '…'}</b>
                <small>{cuenta ? `${numero(cuenta.contactado)} contactados` : ''}</small>
              </Link>
              <Link to={aqui('/admin/leads?estado=cliente')} className="pn-kpi">
                <span>Clientes</span>
                <b>{cuenta ? numero(cuenta.cliente) : '…'}</b>
                <small>{cuenta ? `de ${numero(cuenta.todos)} leads` : ''}</small>
              </Link>
            </>
          )}
          {vePortafolio && (
            <Link to={aqui('/admin/portafolio')} className="pn-kpi">
              <span>Videos en el portafolio</span>
              <b>{resumen?.portafolio ? numero(resumen.portafolio.visibles) : '…'}</b>
              <small>{resumen?.portafolio ? ocultos(resumen.portafolio.total - resumen.portafolio.visibles) || 'Ninguno oculto' : ''}</small>
            </Link>
          )}
        </div>
      )}

      {venta && cuenta && (
        <div className="pn-embudo" aria-label="Leads por estado">
          {CLAVES.map((e) => (
            <Link key={e} to={aqui(`/admin/leads?estado=${e}`)} className={`ld-c--${e}`} style={{ flexGrow: Math.max(1, cuenta[e] ?? 0) }}
              title={`${ESTADOS[e]}: ${numero(cuenta[e])}`}>
              <i aria-hidden="true" /> {ESTADOS[e]} <b>{numero(cuenta[e])}</b>
            </Link>
          ))}
        </div>
      )}

      <div className="pn-inicio__grid">
        {veTareas && (
          <section className="pn-bloque">
            <div className="pn-bloque__cab">
              <h2>Tareas pendientes</h2>
              <Link to={aqui('/admin/tareas')}>Abrir tablero <FiArrowRight aria-hidden="true" /></Link>
            </div>
            {!tareasResumen ? <p className="pn-nota">Cargando…</p> : !(tareasResumen.proximas ?? []).length ? (
              <p className="pn-nota">No hay tareas pendientes. <Link to={aqui('/admin/tareas')}>Crea la primera en el tablero</Link>.</p>
            ) : (
              <ul className="pn-ultimos">
                {tareasResumen.proximas.map((t) => (
                  <li key={t.id}>
                    <Link to={aqui('/admin/tareas')}>
                      <span>
                        <b>{t.titulo}</b>
                        <em>{[t.proyecto, t.asignado_nombre ? `De ${t.asignado_nombre}` : 'Sin asignar', t.fecha_limite].filter(Boolean).join(' · ')}</em>
                      </span>
                      <i className="pn-rol-chip" style={{ borderLeft: `3px solid ${t.columna_color || '#2E37FF'}` }}>{t.columna}</i>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {venta && (
          <section className="pn-bloque">
            <div className="pn-bloque__cab">
              <h2>Últimos leads</h2>
              <Link to={aqui('/admin/leads')}>Ver todos <FiArrowRight aria-hidden="true" /></Link>
            </div>
            {ultimos === null ? <p className="pn-nota">Cargando…</p> : !ultimos.length ? <p className="pn-nota">Todavía no ha llegado ningún lead.</p> : (
              <ul className="pn-ultimos">
                {ultimos.map((l) => (
                  <li key={l.id}>
                    <Link to={aqui(`/admin/leads?q=${encodeURIComponent(l.telefono)}`)}>
                      <span><b>{l.nombre}</b><em>{tipoCorto(l.tipo)} · {hace(l.created_at, ahora)}</em></span>
                      <i className={`ld-pill ld-c--${l.estado}`}><i aria-hidden="true" />{ESTADOS[l.estado]}</i>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {web.length > 0 && (
          <section className="pn-bloque">
            <div className="pn-bloque__cab">
              <h2>La web</h2>
              <a href="/" target="_blank" rel="noopener noreferrer">Abrir webbonding.net <FiArrowUpRight aria-hidden="true" /></a>
            </div>
            <ul className="pn-secciones">
              {web.map(({ id, nombre, icono: Icono, donde }) => {
                const r = resumen?.[id];
                return (
                  <li key={id}>
                    <Link to={aqui(`/admin/${id}`)}>
                      <Icono aria-hidden="true" />
                      <b>{nombre}</b>
                      <span>{r ? `${numero(r.visibles)} en la web${r.total > r.visibles ? ` · ${ocultos(r.total - r.visibles)}` : ''}` : '…'}</span>
                    </Link>
                    {donde && <a href={donde} target="_blank" rel="noopener noreferrer" aria-label={`Ver ${nombre} en la web`}><FiArrowUpRight aria-hidden="true" /></a>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
