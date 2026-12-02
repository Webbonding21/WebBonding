// src/components/AvisoCookies.jsx
// Aviso de cookies: sale hasta que la persona elige, y vuelve si cambia la política o si lo pide desde /privacidad.
// «Solo las necesarias» pesa lo mismo que «Aceptar»: rechazar tiene que ser igual de fácil.
/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react';
import { eleccionCookies, guardarEleccionCookies } from '../lib/privacidad';
import '../assets/AvisoCookies.css';

function AvisoCookies({ idioma = 'es' }) {
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    setAbierto(!eleccionCookies());
    const abrir = () => setAbierto(true);
    window.addEventListener('wb:cookies-abrir', abrir);
    return () => window.removeEventListener('wb:cookies-abrir', abrir);
  }, []);

  if (!abierto) return null;

  const elegir = (eleccion) => {
    guardarEleccionCookies(eleccion);
    setAbierto(false);
  };

  const en = idioma === 'en';

  return (
    <section className="wb-cookies" aria-label={en ? 'Cookie notice' : 'Aviso de cookies'}>
      <p className="wb-cookies__t">
        {en ? (
          <>
            We use essential browser storage to run this page and optional analytics cookies to measure our ad campaigns.{' '}
            <a href="/privacidad">Privacy Policy</a>
          </>
        ) : (
          <>
            Este sitio guarda en tu navegador solo lo necesario para funcionar. Si aceptas, también usaremos cookies para
            medir las visitas y nuestros anuncios. <a href="/privacidad">Política de privacidad</a>
          </>
        )}
      </p>
      <div className="wb-cookies__botones">
        <button type="button" className="wb-cookies__btn" onClick={() => elegir('rechazadas')}>
          {en ? 'Essential only' : 'Solo las necesarias'}
        </button>
        <button type="button" className="wb-cookies__btn wb-cookies__btn--si" onClick={() => elegir('aceptadas')}>
          {en ? 'Accept' : 'Aceptar'}
        </button>
      </div>
    </section>
  );
}

export default AvisoCookies;
