// src/lib/metaPixel.js
// Integración centralizada de Meta Pixel (Facebook Pixel ID: 1642939460905896)
// para las landings de anuncios (/crea-tu-app y /usa). Evita doble init / doble PageView.
import { eleccionCookies } from './privacidad';

const PIXEL_ID_FIJO = '1642939460905896';

export const META_PIXEL_ID = (import.meta.env.VITE_META_PIXEL_ID || PIXEL_ID_FIJO || '').trim();

let ultimaRutaVista = null;

function permitido() {
  return eleccionCookies() !== 'rechazadas';
}

export function initMetaPixel(pixelId = META_PIXEL_ID) {
  const id = (pixelId || '').trim();
  if (!id || typeof window === 'undefined' || !permitido()) return false;

  if (!window.fbq) {
    const n = function (...args) {
      if (n.callMethod) n.callMethod.apply(n, args);
      else n.queue.push(args);
    };
    if (!window._fbq) window._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    window.fbq = n;

    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    const first = document.getElementsByTagName('script')[0];
    if (first && first.parentNode) first.parentNode.insertBefore(script, first);
    else document.head.appendChild(script);
  }

  if (!window.__wbPixelInit) {
    window.fbq('init', id);
    window.__wbPixelInit = id;
    window.__wbPixelFirstPath = window.location.pathname;
    window.fbq('track', 'PageView');
    ultimaRutaVista = window.location.pathname;
    return true;
  }

  // Si ya lo inicializó el <head>, evita duplicar el primer PageView y sí registra cambios de ruta SPA
  const ruta = window.location.pathname;
  if (ultimaRutaVista === null && window.__wbPixelFirstPath === ruta) {
    ultimaRutaVista = ruta;
    return true;
  }
  if (ultimaRutaVista !== ruta) {
    window.fbq('track', 'PageView');
    ultimaRutaVista = ruta;
  }
  return true;
}

export function trackMetaEvent(evento, params = {}, eventId = null) {
  if (!META_PIXEL_ID || typeof window === 'undefined' || !permitido()) return false;
  if (!window.__wbPixelInit) initMetaPixel(META_PIXEL_ID);
  if (typeof window.fbq !== 'function') return false;

  if (eventId) {
    window.fbq('track', evento, params, { eventID: eventId });
  } else {
    window.fbq('track', evento, params);
  }
  return true;
}

export function generarEventId(prefijo = 'wb') {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefijo}_${Date.now()}_${rand}`;
}
