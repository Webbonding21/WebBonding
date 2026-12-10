// src/data/abiertas.js
// Agrupa todo el catálogo maestro de Web Bonding (src/data/apps.js) para la página /apps:
//   · SERIE: la serie «Haciendo una app por día» (Revísalo, Taquilla, Ojo al hueco, Acayork), ya con App Store y Google Play.
//   · EN_TIENDAS: apps nativas publicadas en App Store y/o Google Play para clientes y negocios reales.
//   · EN_WEB: apps web, tiendas en línea y portales públicos en producción.
//   · SISTEMAS_ERP: nuestro Panel Administrativo Web Bonding, CRM, ERP y sistemas privados a medida.
//   · EN_DESARROLLO: proyectos en curso, diseños finales y prototipos interactivos.
import APPS from './apps';

const REELS = {
  revisalo: 'DfUxMfRvkuR',
  taquilla: 'DfXb2i0JVxS',
  'ojo-al-hueco': 'Dfi5k92N3i6',
  riko: 'DZ5ZD3sAK6d',
  'nobu-fit': 'DfLZJolNyOa',
};

const preparar = (a) => {
  const esSistema = a.categoria === 'sistemas';
  const primeraMovil = a.capturas?.find((c) => (c.formato || 'movil') === 'movil');
  const capPrincipal = esSistema ? a.capturas?.[0] : primeraMovil || a.capturas?.[0];
  return {
    slug: a.slug,
    dia: a.dia || null,
    estado: a.estado || null,
    categoria: a.categoria,
    nombre: a.nombre,
    tipo: a.tipo,
    linea: a.descripcion,
    captura: capPrincipal?.src || '',
    formatoCaptura: capPrincipal?.formato || 'movil',
    capturas: a.capturas || [],
    enlaces: a.enlaces || [],
    reel: a.reel || REELS[a.slug] || null,
  };
};

export const SERIE = APPS.filter((a) => Boolean(a.dia))
  .sort((a, b) => a.dia - b.dia)
  .map(preparar);

export const EN_TIENDAS = APPS.filter((a) => a.categoria === 'tiendas' && !a.dia).map(preparar);

export const EN_WEB = APPS.filter((a) => a.categoria === 'web').map(preparar);

export const SISTEMAS_ERP = APPS.filter((a) => a.categoria === 'sistemas').map(preparar);

export const EN_DESARROLLO = APPS.filter((a) => a.categoria === 'prototipos').map(preparar);

// Compatibilidad con referencias anteriores
export const EN_LA_CALLE = [...EN_TIENDAS, ...EN_WEB];

export const reel = (codigo) => `https://www.instagram.com/reel/${codigo}/`;
