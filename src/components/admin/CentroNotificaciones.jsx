/* eslint-disable react/prop-types */
// Centro de Notificaciones in-app (campana) + control de notificaciones Web Push reales (PWA / navegador).
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiBell, FiBellOff, FiCheck, FiCheckCircle, FiCheckSquare, FiSend, FiX } from 'react-icons/fi';
import {
  activarPush, desactivarPush, enviarPushPrueba, enviarResumenPendientesPush,
  listarNotificaciones, marcarNotificacionesLeidas, obtenerEstadoPush,
} from '../../lib/pwa';

const haceTexto = (iso) => {
  if (!iso) return '';
  const seg = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seg < 60) return 'Hace unos segundos';
  const min = Math.floor(seg / 60);
  if (min < 60) return `Hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `Hace ${d} ${d === 1 ? 'día' : 'días'}`;
  return new Date(iso).toLocaleDateString('es-VE', { day: 'numeric', month: 'short' });
};

export default function CentroNotificaciones({ abierto, cerrar, aqui, alActualizarConteo, alCambiarPush }) {
  const navegar = useNavigate();
  const [items, setItems] = useState([]);
  const [noLeidas, setNoLeidas] = useState(0);
  const [cargando, setCargando] = useState(false);
  const [push, setPush] = useState({ soportado: true, permiso: 'default', suscrito: false, necesitaInstalarIOS: false });
  const [ocupadoPush, setOcupadoPush] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    const [res, st] = await Promise.all([listarNotificaciones(40), obtenerEstadoPush()]);
    setItems(res.items ?? []);
    setNoLeidas(res.no_leidas ?? 0);
    setPush(st);
    if (alActualizarConteo) alActualizarConteo(res.no_leidas ?? 0);
    setCargando(false);
  }, [alActualizarConteo]);

  useEffect(() => {
    if (!abierto) return undefined;
    setMsg(''); setErr('');
    cargar();
    const esc = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [abierto, cargar, cerrar]);

  if (!abierto) return null;

  const togglePush = async () => {
    setOcupadoPush(true); setMsg(''); setErr('');
    try {
      if (push.suscrito) {
        await desactivarPush();
        setMsg('Notificaciones push desactivadas en este dispositivo.');
      } else {
        await activarPush();
        setMsg('¡Listo! Ya recibirás notificaciones push de tareas, cambios de estado, completadas, comentarios, leads y pagos.');
      }
      const st = await obtenerEstadoPush();
      setPush(st);
      if (alCambiarPush) alCambiarPush(st);
    } catch (e) {
      setErr(e.message || 'No se pudo cambiar el estado de notificaciones.');
    }
    setOcupadoPush(false);
  };

  const probar = async () => {
    setOcupadoPush(true); setMsg(''); setErr('');
    try {
      const r = await enviarPushPrueba();
      setMsg(r.enviados > 0
        ? `Push enviado a ${r.enviados} dispositivo${r.enviados === 1 ? '' : 's'}.`
        : 'Se guardó en la campana. Activa «Notificaciones push» arriba para que suene en este dispositivo.');
      await cargar();
    } catch (e) {
      setErr(e.message || 'No se pudo enviar la prueba.');
    }
    setOcupadoPush(false);
  };

  const recordarPendientesAhora = async () => {
    setOcupadoPush(true); setMsg(''); setErr('');
    try {
      const r = await enviarResumenPendientesPush();
      if (!r.notificaciones) {
        setMsg('¡Al día! No tienes tareas ni notas pendientes por recordar.');
      } else {
        setMsg(r.enviados > 0
          ? `Resumen de pendientes enviado (${r.notificaciones} aviso${r.notificaciones === 1 ? '' : 's'} · ${r.enviados} entrega${r.enviados === 1 ? '' : 's'} push).`
          : `Resumen guardado en la campana (${r.notificaciones} aviso${r.notificaciones === 1 ? '' : 's'}). Activa push arriba para recibirlo en el dispositivo.`);
      }
      await cargar();
    } catch (e) {
      setErr(e.message || 'No se pudo enviar el resumen de pendientes.');
    }
    setOcupadoPush(false);
  };

  const leerTodas = async () => {
    await marcarNotificacionesLeidas(null).catch(() => {});
    await cargar();
  };

  const abrirItem = async (n) => {
    if (!n.leida_en) {
      await marcarNotificacionesLeidas(n.id).catch(() => {});
      if (alActualizarConteo) alActualizarConteo(Math.max(0, noLeidas - 1));
    }
    cerrar();
    if (n.ruta) navegar(aqui(n.ruta));
  };

  return (
    <>
      <div className="nc-velo" onClick={cerrar} aria-hidden="true" />
      <aside className="nc-panel" aria-label="Centro de notificaciones">
        <header className="nc-cab">
          <h2><FiBell aria-hidden="true" /> Notificaciones {noLeidas > 0 && <span className="tb-prio is-rojo">{noLeidas}</span>}</h2>
          <div className="nc-cab__acc">
            {noLeidas > 0 && (
              <button type="button" className="pn-cambiar" onClick={leerTodas} title="Marcar todas como leídas">
                <FiCheckCircle aria-hidden="true" /> Leídas
              </button>
            )}
            <button type="button" className="pn-ico pn-ico--chico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
          </div>
        </header>

        <div className="nc-push">
          <div className="nc-push__fila">
            <div className="nc-push__txt">
              <b>{push.suscrito ? 'Notificaciones push activas' : 'Alertas en este dispositivo'}</b>
              <span>
                {push.necesitaInstalarIOS
                  ? 'En iPhone: toca Compartir → «Añadir a pantalla de inicio» y abre la app para activar push.'
                  : push.suscrito
                    ? 'Recibes avisos al instante por tareas, notas, comentarios, leads y pagos + recordatorio diario de pendientes (9:00 a.m. y 3:00 p.m.).'
                    : 'Actívalas para recibir avisos y recordatorios diarios de tareas pendientes incluso con la app cerrada.'}
              </span>
            </div>
          </div>
          <div className="nc-push__btns">
            <button type="button" className={`ld-btn${push.suscrito ? '' : ' ld-btn--primario'}`}
              disabled={ocupadoPush} onClick={togglePush}>
              {push.suscrito ? <><FiBellOff aria-hidden="true" /> Desactivar</> : <><FiBell aria-hidden="true" /> Activar push</>}
            </button>
            <button type="button" className="ld-btn" disabled={ocupadoPush} onClick={recordarPendientesAhora}
              title="Enviar ahora un push con tus tareas y notas pendientes">
              <FiCheckSquare aria-hidden="true" /> Pendientes
            </button>
            <button type="button" className="ld-btn" disabled={ocupadoPush} onClick={probar}>
              <FiSend aria-hidden="true" /> Probar
            </button>
          </div>
          {msg && <p className="nc-push__msg"><FiCheck aria-hidden="true" /> {msg}</p>}
          {err && <p className="nc-push__err">{err}</p>}
        </div>

        {cargando && !items.length ? (
          <p className="nc-vacio">Cargando notificaciones…</p>
        ) : !items.length ? (
          <p className="nc-vacio">Todo tranquilo por aquí. Cuando te asignen una tarea, comenten o llegue un lead nuevo, aparecerá aquí.</p>
        ) : (
          <ul className="nc-lista">
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={`nc-item${!n.leida_en ? ' is-nueva' : ''}`} onClick={() => abrirItem(n)}>
                  <span className={`nc-item__dot is-tipo-${n.tipo || 'sistema'}`} aria-hidden="true" />
                  <span className="nc-item__cuerpo">
                    <b>{n.titulo}</b>
                    {n.cuerpo && <p>{n.cuerpo}</p>}
                    <time>{haceTexto(n.created_at)}</time>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </>
  );
}
