// src/pages/NotaPublica.jsx
// Hoja pública compartible de «Notas Pendientes» para clientes (/notas/:token).
// Solo lectura, acceso por token único, sin login, muestra el checklist y la escritura del equipo EN TIEMPO REAL.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useParams } from 'react-router-dom';
import { FiCalendar, FiCheck, FiCheckCircle, FiClock, FiRefreshCw } from 'react-icons/fi';
import { conectarHojaEnVivo, crearSesionNotasId, verNotaPublica } from '../lib/notas';
import '../assets/NotaPublica.css';

const fmtFecha = (iso) => {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('es-VE', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'America/Caracas',
    }).format(new Date(iso));
  } catch {
    return '';
  }
};

const fmtFechaRegistro = (iso) => {
  if (!iso) return '';
  try {
    const fecha = new Date(iso);
    const dia = fmtFecha(iso);
    const hora = new Intl.DateTimeFormat('es-VE', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Caracas',
    }).format(fecha);
    return `${dia} · ${hora}`;
  } catch {
    return '';
  }
};

export default function NotaPublica() {
  const { token = '' } = useParams();
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [error, setError] = useState('');
  const [filtro, setFiltro] = useState('todos'); // todos | pendientes | listos
  const [estadoVivo, setEstadoVivo] = useState('conectando');
  const [remotosEscribiendo, setRemotosEscribiendo] = useState({});

  const sessionIdRef = useRef(crearSesionNotasId());
  const remotosTimersRef = useRef(new Map());

  const cargar = useCallback(async (silencioso = false) => {
    if (silencioso) setRefrescando(true); else setCargando(true);
    setError('');
    try {
      const r = await verNotaPublica(token);
      setDatos(r);
    } catch {
      setError('No se pudo cargar esta hoja de seguimiento. Revisa tu conexión e intenta de nuevo.');
    } finally {
      setCargando(false);
      setRefrescando(false);
    }
  }, [token]);

  useEffect(() => { cargar(false); }, [cargar]);

  const encontrada = Boolean(datos?.encontrada && datos?.hoja);

  // Suscripción en vivo (Broadcast + Presence) usando el mismo token secreto de la hoja
  useEffect(() => {
    if (!encontrada || !token) return undefined;
    const remotosTimers = remotosTimersRef.current;

    const marcarEscribiendo = (claveId, info) => {
      if (!claveId) return;
      setRemotosEscribiendo((prev) => ({ ...prev, [claveId]: info }));
      const prevT = remotosTimersRef.current.get(claveId);
      if (prevT) clearTimeout(prevT);
      const t = setTimeout(() => {
        remotosTimersRef.current.delete(claveId);
        setRemotosEscribiendo((prev) => {
          if (!prev[claveId]) return prev;
          const next = { ...prev };
          delete next[claveId];
          return next;
        });
      }, 2400);
      remotosTimersRef.current.set(claveId, t);
    };

    const limpiarEscribiendo = (claveId) => {
      if (!claveId) return;
      const prevT = remotosTimersRef.current.get(claveId);
      if (prevT) { clearTimeout(prevT); remotosTimersRef.current.delete(claveId); }
      setRemotosEscribiendo((prev) => {
        if (!prev[claveId]) return prev;
        const next = { ...prev };
        delete next[claveId];
        return next;
      });
    };

    let reconectoAntes = false;
    const conn = conectarHojaEnVivo({
      tokenPublico: token,
      sessionId: sessionIdRef.current,
      nombre: 'Cliente',
      rol: 'cliente',
      onEstado: (st) => {
        setEstadoVivo(st);
        if (st === 'conectado' && reconectoAntes) cargar(true);
        if (st === 'reconectando') reconectoAntes = true;
      },
      onEvento: (ev, p) => {
        if (ev === 'typing_item') {
          const targetId = p.itemId || p.tempId;
          if (!targetId) return;
          marcarEscribiendo(targetId, { nombre: p.nombre || 'Equipo', color: p.color || '#C8F23A' });
          setDatos((prev) => {
            if (!prev?.encontrada) return prev;
            const lista = prev.items ?? [];
            const idx = lista.findIndex((it) => it.id === p.itemId || (p.tempId && (it.id === p.tempId || it._key === p.tempId)));
            if (idx >= 0) {
              const prox = lista.map((it, i) => (i === idx ? { ...it, texto: p.texto ?? it.texto } : it));
              return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: prox };
            }
            const nuevo = {
              id: targetId,
              _key: p.tempId || targetId,
              texto: p.texto ?? '',
              hecha: false,
              hecha_en: null,
              orden: p.orden ?? (lista.reduce((m, x) => Math.max(m, Number(x.orden) || 0), 0) + 1000),
              created_at: p.created_at || new Date().toISOString(),
            };
            return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: [...lista, nuevo] };
          });
          return;
        }

        if (ev === 'typing_stop') {
          limpiarEscribiendo(p.itemId);
          if (p.tempId) limpiarEscribiendo(p.tempId);
          return;
        }

        if (ev === 'typing_titulo' && typeof p.titulo === 'string') {
          setDatos((prev) => (prev?.hoja ? { ...prev, hoja: { ...prev.hoja, titulo: p.titulo } } : prev));
          return;
        }

        if (ev === 'item_creado' && p.item) {
          const srv = p.item;
          setDatos((prev) => {
            if (!prev?.encontrada) return prev;
            const lista = prev.items ?? [];
            const idx = lista.findIndex((it) => it.id === srv.id || (p.tempId && (it.id === p.tempId || it._key === p.tempId)));
            const prox = idx >= 0
              ? lista.map((it, i) => (i === idx ? { ...it, ...srv, _key: it._key || p.tempId || srv.id } : it))
              : [...lista, { ...srv, _key: p.tempId || srv.id }];
            return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: prox };
          });
          return;
        }

        if (ev === 'items_lote' && Array.isArray(p.items) && p.items.length) {
          setDatos((prev) => {
            if (!prev?.encontrada) return prev;
            const lista = prev.items ?? [];
            const ids = new Set(lista.map((x) => x.id));
            const nuevos = p.items.filter((x) => x?.id && !ids.has(x.id));
            if (!nuevos.length) return prev;
            return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: [...lista, ...nuevos] };
          });
          return;
        }

        if (ev === 'item_actualizado' && p.item) {
          const srv = p.item;
          setDatos((prev) => {
            if (!prev?.encontrada) return prev;
            const lista = prev.items ?? [];
            const idx = lista.findIndex((it) => it.id === srv.id);
            const prox = idx >= 0
              ? lista.map((it, i) => (i === idx ? { ...it, ...srv } : it))
              : [...lista, srv];
            return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: prox };
          });
          return;
        }

        if (ev === 'item_borrado') {
          limpiarEscribiendo(p.itemId);
          if (p.tempId) limpiarEscribiendo(p.tempId);
          setDatos((prev) => {
            if (!prev?.encontrada) return prev;
            const prox = (prev.items ?? []).filter((it) => it.id !== p.itemId && (!p.tempId || (it.id !== p.tempId && it._key !== p.tempId)));
            return { ...prev, hoja: { ...prev.hoja, updated_at: new Date().toISOString() }, items: prox };
          });
          return;
        }

        if (ev === 'hoja_actualizada' && p.hoja) {
          if (p.hoja.compartida === false || p.hoja.archivada === true) {
            cargar(true);
            return;
          }
          setDatos((prev) => (prev?.hoja ? { ...prev, hoja: { ...prev.hoja, ...p.hoja } } : prev));
        }
      },
    });

    const alVolverVisible = () => {
      if (document.visibilityState === 'visible') cargar(true);
    };
    document.addEventListener('visibilitychange', alVolverVisible);

    return () => {
      document.removeEventListener('visibilitychange', alVolverVisible);
      conn.desconectar();
      remotosTimers.forEach((t) => clearTimeout(t));
      remotosTimers.clear();
    };
  }, [encontrada, token, cargar]);

  const hoja = datos?.hoja ?? null;
  const items = useMemo(
    () => (datos?.items ?? []).filter((it) => {
      const clave = it._key || it.id;
      return (it.texto || '').trim().length > 0 || Boolean(remotosEscribiendo[it.id] || remotosEscribiendo[clave]);
    }),
    [datos, remotosEscribiendo],
  );

  const stats = useMemo(() => {
    const validos = items.filter((i) => (i.texto || '').trim().length > 0);
    const total = validos.length;
    const hechos = validos.filter((i) => i.hecha).length;
    const pendientes = total - hechos;
    const pct = total ? Math.round((hechos / total) * 100) : 0;
    return { total, hechos, pendientes, pct };
  }, [items]);

  const visibles = useMemo(() => [...items]
    .sort((a, b) => {
      const ha = a.hecha ? 1 : 0;
      const hb = b.hecha ? 1 : 0;
      if (ha !== hb) return ha - hb;
      if (ha === 1) {
        const tb = new Date(b.hecha_en || b.created_at || 0).getTime();
        const ta = new Date(a.hecha_en || a.created_at || 0).getTime();
        if (tb !== ta) return tb - ta;
      }
      return (Number(a.orden) - Number(b.orden))
        || (new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
    })
    .filter((i) => {
      if (filtro === 'pendientes') return !i.hecha;
      if (filtro === 'listos') return i.hecha;
      return true;
    }), [items, filtro]);

  const primerHechoIdx = useMemo(() => visibles.findIndex((i) => i.hecha), [visibles]);
  const hechosVisibles = useMemo(() => visibles.filter((i) => i.hecha).length, [visibles]);

  return (
    <div className="npp-pagina">
      <Helmet>
        <title>{hoja ? `${hoja.titulo} · Seguimiento Web Bonding` : 'Seguimiento de pendientes · Web Bonding'}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>

      <header className="npp-top">
        <a href="https://webbonding.net" className="npp-marca" target="_blank" rel="noopener noreferrer">
          <img src="/logoenblanco.png" alt="" />
          <span><b>Web Bonding</b> · Seguimiento en vivo</span>
        </a>
        {hoja && (
          <div className="npp-top__der">
            <span className={`npp-vivo-pill is-${estadoVivo}`}>
              <i aria-hidden="true" />
              {estadoVivo === 'conectado' ? 'En vivo' : estadoVivo === 'reconectando' ? 'Reconectando…' : 'Conectando…'}
            </span>
            <button type="button" className="npp-refresh" onClick={() => cargar(true)} disabled={refrescando}>
              <FiRefreshCw className={refrescando ? 'npp-girar' : ''} aria-hidden="true" />
              <span>{refrescando ? 'Actualizando…' : 'Actualizar'}</span>
            </button>
          </div>
        )}
      </header>

      <main className="npp-main">
        {cargando ? (
          <div className="npp-card npp-estado">Cargando hoja de pendientes…</div>
        ) : error ? (
          <div className="npp-card npp-estado">
            <p>{error}</p>
            <button type="button" className="npp-btn" onClick={() => cargar(false)}>Reintentar</button>
          </div>
        ) : !datos?.encontrada || !hoja ? (
          <div className="npp-card npp-estado">
            <h1>Enlace no disponible</h1>
            <p>Esta hoja de seguimiento no existe o fue desactivada por el equipo de Web Bonding.</p>
          </div>
        ) : (
          <article className="npp-card">
            <div className="npp-barra" style={{ background: hoja.color || '#2E37FF' }} />

            <div className="npp-cab">
              <div className="npp-cab__meta">
                <span className="npp-badge">Hoja viva de acuerdos y avances</span>
                {hoja.updated_at && <span className="npp-fecha">Actualizado: {fmtFecha(hoja.updated_at)}</span>}
              </div>
              <h1>{hoja.titulo}</h1>
              {hoja.cliente && <p className="npp-cli">{hoja.cliente}</p>}
              {hoja.descripcion && <p className="npp-desc">{hoja.descripcion}</p>}

              <div className="npp-prog">
                <div className="npp-prog__top">
                  <span>Progreso general</span>
                  <b>{stats.hechos} de {stats.total} listos ({stats.pct} %)</b>
                </div>
                <div className="npp-prog__track">
                  <div className="npp-prog__fill" style={{ width: `${stats.pct}%` }} />
                </div>
              </div>

              <div className="npp-filtros">
                <button type="button" className={`npp-chip${filtro === 'todos' ? ' is-activo' : ''}`} onClick={() => setFiltro('todos')}>
                  Todos ({stats.total})
                </button>
                <button type="button" className={`npp-chip${filtro === 'pendientes' ? ' is-activo' : ''}`} onClick={() => setFiltro('pendientes')}>
                  <FiClock aria-hidden="true" /> Pendientes ({stats.pendientes})
                </button>
                <button type="button" className={`npp-chip${filtro === 'listos' ? ' is-activo' : ''}`} onClick={() => setFiltro('listos')}>
                  <FiCheckCircle aria-hidden="true" /> Listos ({stats.hechos})
                </button>
              </div>
            </div>

            <div className="npp-lista">
              {!visibles.length ? (
                <p className="npp-vacio">
                  {filtro === 'pendientes' && stats.total > 0
                    ? '¡Todo está completado por ahora!'
                    : 'Aún no hay puntos registrados en esta vista.'}
                </p>
              ) : visibles.map((item, idx) => {
                const clave = item._key || item.id;
                const quienEscribe = remotosEscribiendo[item.id] || remotosEscribiendo[clave] || null;
                return (
                  <div key={clave}>
                    {filtro === 'todos' && idx === primerHechoIdx && (
                      <div className="npp-historial-sep">
                        <span>Completadas · Historial ({hechosVisibles})</span>
                      </div>
                    )}
                    <div className={`npp-item${item.hecha ? ' is-hecha' : ''}${quienEscribe ? ' is-remoto-escribiendo' : ''}`}>
                      <span className={`npp-box${item.hecha ? ' is-hecha' : ''}`} aria-hidden="true">
                        {item.hecha && <FiCheck />}
                      </span>
                      <div className="npp-item__txt">
                        <p>{item.texto || (quienEscribe ? '…' : '')}</p>
                        {(item.created_at || (item.hecha && item.hecha_en) || quienEscribe) && (
                          <div className="npp-item__meta">
                            {quienEscribe && (
                              <span className="npp-escribiendo-badge">
                                <i aria-hidden="true" /> {quienEscribe.nombre} escribiendo…
                              </span>
                            )}
                            {item.created_at && (
                              <span className="npp-item__fecha">
                                <FiCalendar aria-hidden="true" /> Registrada: {fmtFechaRegistro(item.created_at)}
                              </span>
                            )}
                            {item.hecha && item.hecha_en && (
                              <small>Completado el {fmtFecha(item.hecha_en)}</small>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </article>
        )}
      </main>

      <footer className="npp-pie">
        Web Bonding, C.A. · RIF J-50804362-6 · Hoja de seguimiento en tiempo real
      </footer>
    </div>
  );
}
