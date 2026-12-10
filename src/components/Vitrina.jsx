/* eslint-disable react/prop-types */
// src/components/Vitrina.jsx
// La vitrina completa de «Nuestras apps y sistemas»: filtros por categoría (App Store y Play, Sistemas y ERP,
// Apps y Tiendas Web, En desarrollo y Prototipos), etiquetas por app, botones con íconos reales de App Store
// y Google Play, y galería ampliable de pantallas reales.
// Lee de Supabase web_bonding.contenido (sección «apps») con respaldo inmediato en src/data/apps.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiDownload, FiArrowRight, FiArrowLeft, FiExternalLink, FiX } from 'react-icons/fi';
import { SiAppstore, SiGoogleplay } from 'react-icons/si';
import APPS, { CATEGORIAS_APPS } from '../data/apps';
import { useContenido } from '../lib/contenido';
import '../assets/CreaTuApp.css';

function inferirCategoria(app) {
  if (app?.categoria) return app.categoria;
  const urls = (app?.enlaces ?? []).map((e) => e.url || '').join(' ');
  if (/apps\.apple\.com|play\.google\.com/i.test(urls)) return 'tiendas';
  if (/domi|viago|tergonpro|bodegones|tony/i.test(app?.slug || '')) return 'prototipos';
  if (/sistemas|panel|crm|sigepp|formatos/i.test(app?.slug || '')) return 'sistemas';
  return 'web';
}

function IconoEnlace({ e }) {
  if (/apps\.apple\.com|app store/i.test(`${e.url} ${e.texto}`)) return <SiAppstore aria-hidden="true" />;
  if (/play\.google\.com|google play|\(play\)/i.test(`${e.url} ${e.texto}`)) return <SiGoogleplay aria-hidden="true" />;
  return e.tipo === 'descarga' ? <FiDownload aria-hidden="true" /> : <FiExternalLink aria-hidden="true" />;
}

export default function Vitrina() {
  const todas = useContenido('apps', APPS);
  const [cat, setCat] = useState('todas');
  const [elegida, setI] = useState(0);
  const [atras, setAtras] = useState(false);
  const [zoom, setZoom] = useState(-1);
  const fila = useRef(null);

  const conteos = useMemo(() => {
    const c = { todas: todas.length, tiendas: 0, sistemas: 0, web: 0, prototipos: 0 };
    for (const item of todas) {
      const k = inferirCategoria(item);
      if (k in c) c[k] += 1;
    }
    return c;
  }, [todas]);

  const apps = useMemo(() => {
    if (cat === 'todas') return todas;
    return todas.filter((item) => inferirCategoria(item) === cat);
  }, [todas, cat]);

  const i = Math.max(0, Math.min(elegida, apps.length - 1));
  const a = apps[i];
  const capturas = a?.capturas ?? [];
  const n = capturas.length;

  const cambiarCat = (nuevaCat) => {
    setCat(nuevaCat);
    setI(0);
    setAtras(false);
    setZoom(-1);
    if (fila.current) fila.current.scrollTo({ left: 0, behavior: 'smooth' });
  };

  const ver = (k) => {
    const m = (k + apps.length) % apps.length;
    setAtras(k < i);
    setZoom(-1);
    setI(m);
    const chip = fila.current?.children[m];
    if (chip) fila.current.scrollTo({ left: chip.offsetLeft - (fila.current.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
  };

  useEffect(() => {
    if (zoom < 0 || zoom >= n) return undefined;
    const tecla = (e) => {
      if (e.key === 'Escape') setZoom(-1);
      if (e.key === 'ArrowRight') setZoom((z) => (z + 1) % n);
      if (e.key === 'ArrowLeft') setZoom((z) => (z - 1 + n) % n);
    };
    document.addEventListener('keydown', tecla);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', tecla);
      document.body.style.overflow = '';
    };
  }, [zoom, n]);

  if (!a) return null;
  const z = capturas[zoom];
  return (
    <div className="lp-vitrina">
      {/* Filtros por categoría */}
      <div className="lp-vitrina__cats" role="tablist" aria-label="Filtrar por categoría">
        {CATEGORIAS_APPS.filter((c) => c.id === 'todas' || conteos[c.id] > 0).map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={cat === c.id}
            className={`lp-vitrina__cat ${cat === c.id ? 'is-on' : ''}`}
            onClick={() => cambiarCat(c.id)}
          >
            {c.nombre} <span>{conteos[c.id]}</span>
          </button>
        ))}
      </div>

      {/* Selector de app */}
      <div className="lp-vitrina__chips" ref={fila} role="group" aria-label="Elige un proyecto">
        {apps.map((x, k) => (
          <button type="button" key={x.slug || k} className={`lp-vitrina__chip ${k === i ? 'is-on' : ''}`} aria-pressed={k === i} onClick={() => ver(k)}>
            {x.chip || x.nombre}
          </button>
        ))}
      </div>

      <article key={`${cat}-${i}-${a.slug}`} className={`lp-app ${atras ? 'lp-app--atras' : ''}`}>
        <div className="lp-app__info">
          <div className="lp-app__meta">
            <span className="lp-app__tipo">{a.tipo}</span>
            {a.estado && <span className="lp-app__estado">{a.estado}</span>}
          </div>
          <h3>{a.nombre}</h3>
          <p>{a.descripcion}</p>
          {a.enlaces?.length > 0 && (
            <div className="lp-app__enlaces">
              {a.enlaces.map((e, k) => (
                <a key={k} className={`lp-app__enlace lp-app__enlace--${e.tipo}`} href={e.url} target="_blank" rel="noopener noreferrer">
                  <IconoEnlace e={e} /> {e.texto}
                </a>
              ))}
            </div>
          )}
          <div className="lp-app__pasar">
            <button type="button" onClick={() => ver(i - 1)} aria-label="Proyecto anterior"><FiArrowLeft aria-hidden="true" /></button>
            <span>{String(i + 1).padStart(2, '0')} / {String(apps.length).padStart(2, '0')}</span>
            <button type="button" onClick={() => ver(i + 1)} aria-label="Proyecto siguiente"><FiArrowRight aria-hidden="true" /></button>
          </div>
        </div>
        {n > 0 && (
          <div className="lp-app__capturas">
            {capturas.map((c, k) => (
              <figure className="lp-shot" key={k}>
                <button type="button" className="lp-shot__ampliar" onClick={() => setZoom(k)} aria-label={`Ampliar: ${c.t}`}>
                  <img className={`lp-cap lp-cap--${c.formato || 'movil'}`} src={c.src} alt={`${a.nombre}: ${c.t}`} loading="lazy" />
                </button>
                <figcaption>{c.t}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </article>

      {z && createPortal(
        <div className="lp-zoom" role="dialog" aria-modal="true" aria-label={`${a.nombre}: ${z.t}`} onClick={() => setZoom(-1)}>
          <figure className="lp-zoom__fig" onClick={(e) => e.stopPropagation()}>
            <img key={z.src} className={`lp-zoom__img lp-zoom__img--${z.formato || 'movil'}`} src={z.src} alt={`${a.nombre}: ${z.t}`} />
            <figcaption>{a.nombre} · {z.t} <span>{zoom + 1} / {n}</span></figcaption>
          </figure>
          <button type="button" className="lp-zoom__cerrar" onClick={() => setZoom(-1)} aria-label="Cerrar" autoFocus><FiX aria-hidden="true" /></button>
          {n > 1 && (
            <>
              <button type="button" className="lp-zoom__paso lp-zoom__paso--ant" aria-label="Anterior"
                onClick={(e) => { e.stopPropagation(); setZoom((zoom - 1 + n) % n); }}><FiArrowLeft aria-hidden="true" /></button>
              <button type="button" className="lp-zoom__paso lp-zoom__paso--sig" aria-label="Siguiente"
                onClick={(e) => { e.stopPropagation(); setZoom((zoom + 1) % n); }}><FiArrowRight aria-hidden="true" /></button>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
