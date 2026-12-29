// src/pages/NotaPublica.jsx
// Hoja pública compartible de «Notas Pendientes» para clientes (/notas/:token).
// Solo lectura, acceso por token único, sin login, muestra el checklist vivo y progreso en tiempo real.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useParams } from 'react-router-dom';
import { FiCalendar, FiCheck, FiCheckCircle, FiClock, FiRefreshCw } from 'react-icons/fi';
import { verNotaPublica } from '../lib/notas';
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

  const hoja = datos?.hoja ?? null;
  const items = useMemo(() => datos?.items ?? [], [datos]);

  const stats = useMemo(() => {
    const total = items.length;
    const hechos = items.filter((i) => i.hecha).length;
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
          <button type="button" className="npp-refresh" onClick={() => cargar(true)} disabled={refrescando}>
            <FiRefreshCw className={refrescando ? 'npp-girar' : ''} aria-hidden="true" />
            <span>{refrescando ? 'Actualizando…' : 'Actualizar'}</span>
          </button>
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
              ) : visibles.map((item, idx) => (
                <div key={item.id}>
                  {filtro === 'todos' && idx === primerHechoIdx && (
                    <div className="npp-historial-sep">
                      <span>Completadas · Historial ({hechosVisibles})</span>
                    </div>
                  )}
                  <div className={`npp-item${item.hecha ? ' is-hecha' : ''}`}>
                    <span className={`npp-box${item.hecha ? ' is-hecha' : ''}`} aria-hidden="true">
                      {item.hecha && <FiCheck />}
                    </span>
                    <div className="npp-item__txt">
                      <p>{item.texto}</p>
                      {(item.created_at || (item.hecha && item.hecha_en)) && (
                        <div className="npp-item__meta">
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
              ))}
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
