/* eslint-disable react/prop-types */
// src/pages/Apps.jsx
// /apps: portafolio completo de TODAS nuestras apps, nuestro sistema administrativo (Panel Web Bonding),
// plataformas web, CRM/ERP y prototipos en desarrollo. Cada app publicada lleva sus botones directos de
// App Store y Google Play comprobados en vivo, y todas abren su galería completa de capturas al tocarla.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Helmet } from 'react-helmet-async';
import { FiArrowDown, FiArrowLeft, FiArrowRight, FiArrowUpRight, FiLayers, FiPlay, FiX } from 'react-icons/fi';
import { SiAppstore, SiGoogleplay, SiInstagram, SiWhatsapp } from 'react-icons/si';
import { HiOutlineMail } from 'react-icons/hi';
import Reveal from '../components/Reveal';
import { EN_DESARROLLO, EN_TIENDAS, EN_WEB, SERIE, SISTEMAS_ERP, reel } from '../data/abiertas';
import '../assets/CreaTuApp.css';
import '../assets/Apps.css';

const WA = '584220579731';
const wa = (texto) => `https://wa.me/${WA}?text=${encodeURIComponent(texto)}`;
const fuera = { target: '_blank', rel: 'noopener noreferrer' };

function Icono({ e }) {
  if (/apps\.apple\.com|app store/i.test(`${e.url} ${e.texto}`)) return <SiAppstore aria-hidden="true" />;
  if (/play\.google\.com|google play|\(play\)/i.test(`${e.url} ${e.texto}`)) return <SiGoogleplay aria-hidden="true" />;
  return null;
}

function Tarjeta({ app, k, oscura = false, onGaleria }) {
  const [principal, ...otros] = app.enlaces;
  const esWeb = app.formatoCaptura === 'web';
  const totalCaps = app.capturas?.length || 0;

  return (
    <Reveal as="article" className={`ap-app${oscura ? ' ap-app--oscura' : ''}${esWeb ? ' ap-app--web' : ''}`} delay={`d${(k % 3) + 1}`}>
      <button
        type="button"
        className={`ap-app__pantalla${esWeb ? ' ap-app__pantalla--web' : ''}`}
        onClick={() => onGaleria(app, 0)}
        aria-label={`Ver capturas de ${app.nombre}`}
      >
        <img src={app.captura} alt={`${app.nombre}`} loading="lazy" decoding="async" />
        {app.dia && <span className="ap-app__dia">Día {app.dia}</span>}
        {!app.dia && app.estado && <span className="ap-app__dia ap-app__dia--est">{app.estado}</span>}
      </button>

      <div className="ap-app__info">
        <span className="ap-app__tipo">{app.tipo}</span>
        <h3 className="ap-app__nombre">{app.nombre}</h3>
        <p className="ap-app__linea">{app.linea}</p>
      </div>

      <div className="ap-app__botones">
        {principal ? (
          <>
            <a className="ap-btn ap-btn--abrir" href={principal.url} {...fuera} aria-label={`${principal.texto}: ${app.nombre}`}>
              <Icono e={principal} /> {principal.texto} {principal.tipo === 'web' && <FiArrowUpRight aria-hidden="true" />}
            </a>
            {otros.map((e) => (
              <a className="ap-btn ap-btn--otro" key={e.url} href={e.url} {...fuera}>
                <Icono e={e} /> {e.texto} {e.tipo === 'web' && <FiArrowUpRight aria-hidden="true" />}
              </a>
            ))}
          </>
        ) : (
          <button type="button" className="ap-btn ap-btn--abrir" onClick={() => onGaleria(app, 0)}>
            <FiLayers aria-hidden="true" /> Ver pantallas ({totalCaps})
          </button>
        )}

        {principal && totalCaps > 1 && (
          <button type="button" className="ap-btn ap-btn--otro" onClick={() => onGaleria(app, 0)}>
            <FiLayers aria-hidden="true" /> {totalCaps} pantallas
          </button>
        )}

        {app.reel && (
          <a className="ap-btn ap-btn--reel" href={reel(app.reel)} {...fuera} aria-label={`Ver el reel de ${app.nombre} en Instagram`}>
            <FiPlay aria-hidden="true" /> Ver el reel
          </a>
        )}
      </div>
    </Reveal>
  );
}

function GaleriaModal({ galeria, setGaleria }) {
  const { app, idx } = galeria;
  const caps = app.capturas || [];
  const n = caps.length;
  const z = caps[idx];

  useEffect(() => {
    const tecla = (e) => {
      if (e.key === 'Escape') setGaleria(null);
      if (e.key === 'ArrowRight' && n > 1) setGaleria((g) => ({ ...g, idx: (g.idx + 1) % n }));
      if (e.key === 'ArrowLeft' && n > 1) setGaleria((g) => ({ ...g, idx: (g.idx - 1 + n) % n }));
    };
    document.addEventListener('keydown', tecla);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', tecla);
      document.body.style.overflow = '';
    };
  }, [n, setGaleria]);

  if (!z) return null;
  return createPortal(
    <div className="lp-zoom" role="dialog" aria-modal="true" aria-label={`${app.nombre}: ${z.t}`} onClick={() => setGaleria(null)}>
      <figure className="lp-zoom__fig" onClick={(e) => e.stopPropagation()}>
        <img key={z.src} className={`lp-zoom__img lp-zoom__img--${z.formato || 'movil'}`} src={z.src} alt={`${app.nombre}: ${z.t}`} />
        <figcaption>{app.nombre} · {z.t} <span>{idx + 1} / {n}</span></figcaption>
      </figure>
      <button type="button" className="lp-zoom__cerrar" onClick={() => setGaleria(null)} aria-label="Cerrar" autoFocus><FiX aria-hidden="true" /></button>
      {n > 1 && (
        <>
          <button type="button" className="lp-zoom__paso lp-zoom__paso--ant" aria-label="Anterior"
            onClick={(e) => { e.stopPropagation(); setGaleria((g) => ({ ...g, idx: (g.idx - 1 + n) % n })); }}>
            <FiArrowLeft aria-hidden="true" />
          </button>
          <button type="button" className="lp-zoom__paso lp-zoom__paso--sig" aria-label="Siguiente"
            onClick={(e) => { e.stopPropagation(); setGaleria((g) => ({ ...g, idx: (g.idx + 1) % n })); }}>
            <FiArrowRight aria-hidden="true" />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}

function Apps() {
  const [galeria, setGaleria] = useState(null);
  const total = SERIE.length + EN_TIENDAS.length + EN_WEB.length + SISTEMAS_ERP.length + EN_DESARROLLO.length;
  const totalTiendas = SERIE.length + EN_TIENDAS.length;
  const abrirGaleria = (app, idx = 0) => setGaleria({ app, idx });

  return (
    <>
      <Helmet>
        <html lang="es-VE" />
        <title>Nuestras apps y sistemas | Web Bonding · Portafolio completo</title>
        <meta
          name="description"
          content={`Portafolio completo de Web Bonding: ${total} proyectos reales entre apps en App Store y Google Play, nuestro sistema administrativo ERP/Fiscal/Finanzas, tiendas online y prototipos.`}
        />
        <link rel="canonical" href="https://webbonding.net/apps" />
        <meta property="og:title" content="Nuestras apps y sistemas · Web Bonding" />
        <meta property="og:description" content={`${total} proyectos de Web Bonding: apps en App Store y Google Play, ERP, CRM, tiendas online y prototipos interactivos.`} />
        <meta property="og:url" content="https://webbonding.net/apps" />
      </Helmet>

      <main className="lp ap">
        <header className="lp-top">
          <a href="/" className="lp-top__logo"><img src="/logoenblanco.png" alt="" /> Web Bonding</a>
          <a href={wa('Hola Web Bonding! Vi sus apps y quiero construir una para mi negocio.')} className="lp-top__cta" {...fuera}>Quiero mi app</a>
        </header>

        {/* Portada */}
        <section className="ap-hero wb-grain">
          <div className="wb-container ap-hero__in">
            <div>
              <Reveal as="span" className="wb-eyebrow ap-hero__k">Web Bonding · {total} proyectos · {totalTiendas} en tiendas</Reveal>
              <Reveal as="h1" className="ap-hero__t" delay="d1">Todas nuestras <em>apps y sistemas</em>.</Reveal>
              <Reveal as="p" className="ap-hero__p" delay="d2">
                Desde apps publicadas en App Store y Google Play hasta nuestro propio sistema administrativo (ERP, fiscal y finanzas), plataformas web y prototipos en curso. Toca cualquier pantalla para verla a detalle.
              </Reveal>
              <Reveal as="nav" className="ap-saltos" delay="d3" aria-label="Secciones">
                <a href="#tiendas">App Store y Play ({totalTiendas}) <FiArrowDown aria-hidden="true" /></a>
                <a href="#sistemas">Sistemas y ERP ({SISTEMAS_ERP.length}) <FiArrowDown aria-hidden="true" /></a>
                <a href="#web">Apps Web ({EN_WEB.length}) <FiArrowDown aria-hidden="true" /></a>
                <a href="#prototipos">En desarrollo ({EN_DESARROLLO.length}) <FiArrowDown aria-hidden="true" /></a>
              </Reveal>
            </div>
            <Reveal className="ap-abanico" variant="zoom" delay="d2" aria-hidden="true">
              {[EN_TIENDAS[0], SERIE[3] || SERIE[1], EN_TIENDAS[2]].filter(Boolean).map((a) => (
                <img key={a.slug} src={a.captura} alt="" width="600" height="1298" />
              ))}
            </Reveal>
          </div>
        </section>

        {/* 1 · Apps publicadas para clientes y negocios en App Store y Google Play */}
        <section className="ap-sec wb-section--paper" id="tiendas">
          <div className="wb-container">
            <Reveal as="span" className="wb-eyebrow ap-k">App Store &amp; Google Play · En producción</Reveal>
            <Reveal as="h2" className="lp-h2" delay="d1">Apps nativas que ya <em>usa la gente</em>.</Reveal>
            <Reveal as="p" className="ap-p" delay="d2">
              Descárgalas directo en iPhone o Android desde sus tiendas oficiales o explora todas sus pantallas reales.
            </Reveal>
            <div className="ap-lista">
              {EN_TIENDAS.map((a, k) => <Tarjeta app={a} k={k} key={a.slug} onGaleria={abrirGaleria} />)}
            </div>
          </div>
        </section>

        {/* 2 · La serie: Haciendo una app por día (ya en App Store y Google Play) */}
        <section className="ap-sec ap-calle wb-grain" id="serie">
          <div className="wb-container">
            <Reveal as="span" className="wb-eyebrow ap-k ap-k--claro">La serie · Haciendo una app por día</Reveal>
            <Reveal as="h2" className="lp-h2 lp-h2--claro" delay="d1">Una app nueva, <em>en tiendas reales</em>.</Reveal>
            <Reveal as="p" className="ap-p ap-p--claro" delay="d2">
              Las construimos, las publicamos en App Store, Google Play y web, y contamos cada una en un reel.
            </Reveal>
            <div className="ap-lista">
              {SERIE.map((a, k) => <Tarjeta app={a} k={k} key={a.slug} oscura onGaleria={abrirGaleria} />)}
              <Reveal className="ap-sigue ap-sigue--claro" delay="d4">
                <span className="ap-sigue__k">Día {SERIE.length + 1}</span>
                <b>La serie sigue.</b>
                <p>La próxima app sale en nuestro Instagram. Síguenos para verla primero.</p>
                <a className="ap-btn ap-btn--ig" href="https://www.instagram.com/web.bonding/" {...fuera}>
                  <SiInstagram aria-hidden="true" /> @web.bonding
                </a>
              </Reveal>
            </div>
          </div>
        </section>

        {/* 3 · Nuestro Sistema Administrativo, ERP y CRM a medida */}
        <section className="ap-sec wb-section--paper" id="sistemas">
          <div className="wb-container">
            <Reveal as="span" className="wb-eyebrow ap-k">Software empresarial a medida</Reveal>
            <Reveal as="h2" className="lp-h2" delay="d1">Nuestro ERP y <em>sistemas internos</em>.</Reveal>
            <Reveal as="p" className="ap-p" delay="d2">
              Incluido nuestro propio Panel Web Bonding (tareas, CRM, contratos con firma electrónica, fiscal SENIAT y tesorería USDT/BCV) y sistemas privados hechos a medida para industrias y comercios.
            </Reveal>
            <div className="ap-lista">
              {SISTEMAS_ERP.map((a, k) => <Tarjeta app={a} k={k} key={a.slug} onGaleria={abrirGaleria} />)}
            </div>
          </div>
        </section>

        {/* 4 · Apps Web, Tiendas Online y Portales en producción */}
        <section className="ap-sec ap-calle wb-grain" id="web">
          <div className="wb-container">
            <Reveal as="span" className="wb-eyebrow ap-k ap-k--claro">Web, E-commerce y Portales</Reveal>
            <Reveal as="h2" className="lp-h2 lp-h2--claro" delay="d1">Tiendas y apps web <em>en línea</em>.</Reveal>
            <Reveal as="p" className="ap-p ap-p--claro" delay="d2">
              Tiendas editoriales, plataformas de fidelización, marketplaces, educación y portales conectados a cobros automáticos BCV.
            </Reveal>
            <div className="ap-lista">
              {EN_WEB.map((a, k) => <Tarjeta app={a} k={k} key={a.slug} oscura onGaleria={abrirGaleria} />)}
            </div>
          </div>
        </section>

        {/* 5 · En desarrollo, diseño final y prototipos interactivos */}
        <section className="ap-sec wb-section--paper" id="prototipos">
          <div className="wb-container">
            <Reveal as="span" className="wb-eyebrow ap-k">Lo que viene · Diseño e ingeniería</Reveal>
            <Reveal as="h2" className="lp-h2" delay="d1">En desarrollo y <em>prototipos</em>.</Reveal>
            <Reveal as="p" className="ap-p" delay="d2">
              Antes de programar diseñamos cada pantalla. Aquí ves los ecosistemas que estamos construyendo ahora mismo y conceptos interactivos creados por el estudio.
            </Reveal>
            <div className="ap-lista">
              {EN_DESARROLLO.map((a, k) => <Tarjeta app={a} k={k} key={a.slug} onGaleria={abrirGaleria} />)}
            </div>
          </div>
        </section>

        {/* Cierre */}
        <section className="ap-sec ap-tuya" id="contacto">
          <div className="wb-container ap-tuya__in">
            <Reveal as="h2" className="lp-h2 ap-tuya__t">¿Y la app de <em>tu negocio</em>?</Reveal>
            <Reveal as="p" className="ap-tuya__p" delay="d1">
              Cuéntanos tu idea por WhatsApp. Te mostramos cómo quedaría pantalla por pantalla antes de programar una sola línea.
            </Reveal>
            <Reveal className="ap-tuya__botones" delay="d2">
              <a className="lp-btn ap-tuya__wa" href={wa('Hola Web Bonding! Vi el portafolio completo de apps y quiero una para mi negocio.')} {...fuera}>
                <SiWhatsapp aria-hidden="true" /> Quiero mi app
              </a>
              <a className="ap-tuya__mas" href="/portafolio">Ver paquetes y videos <FiArrowRight aria-hidden="true" /></a>
            </Reveal>
            <Reveal className="ap-datos" delay="d3">
              <a href={`https://wa.me/${WA}`} {...fuera}><SiWhatsapp aria-hidden="true" /> +58 422 057 9731</a>
              <a href="https://www.instagram.com/web.bonding/" {...fuera}><SiInstagram aria-hidden="true" /> @web.bonding</a>
              <a href="mailto:webbonding21@gmail.com"><HiOutlineMail aria-hidden="true" /> webbonding21@gmail.com</a>
            </Reveal>
          </div>
        </section>

        <footer className="lp-pie">Web Bonding, C.A. · RIF J-50804362-6 · <a href="/privacidad">Política de privacidad</a></footer>
      </main>

      {galeria && <GaleriaModal galeria={galeria} setGaleria={setGaleria} />}
    </>
  );
}

export default Apps;
