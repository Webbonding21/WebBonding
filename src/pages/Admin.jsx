/* eslint-disable react/prop-types */
// Panel del equipo (/admin): todo lo de Web Bonding en un solo lugar, con el menú a la izquierda (en el teléfono, detrás
// del botón de menú). Cada sección de components/admin/secciones.js es una ruta, /admin/<sección>: el resumen, el tablero
// de tareas estilo Trello, los datos de la web, los leads, el catálogo del cotizador, los contratos para firma electrónica
// y los usuarios / tipos de acceso; el cotizador y R4 se abren aparte.
// Cada usuario entra con Supabase Auth y su tipo en public.perfiles → web_bonding.roles define exactamente qué secciones ve
// y qué datos autoriza la base de datos.
import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { FiAlertTriangle, FiArrowLeft, FiArrowUpRight, FiLogOut, FiMenu, FiSidebar, FiX } from 'react-icons/fi';
import { supabaseR4 } from '../components/r4/r4Api';
import AccesoEquipo from '../components/AccesoEquipo';
import CambiarClave from '../components/CambiarClave';
import Inicio from '../components/admin/Inicio';
import Coleccion from '../components/admin/Coleccion';
import Equipo from '../components/admin/Equipo';
import Contratos from '../components/admin/Contratos';
import Tareas from '../components/admin/Tareas';
import PanelLeads from '../components/leads/PanelLeads';
import { GRUPOS, ROLES, SECCIONES, seccionDe } from '../components/admin/secciones';
import { DEMO, leadsNuevos, resumenContenido } from '../components/admin/datos';
import { resumenTareas } from '../lib/tareas';
import { accesoDe } from '../lib/equipo';
import '../assets/Leads.css';
import '../assets/Admin.css';

// en el modo demo, los enlaces del panel se quedan en el demo
const aqui = (ruta) => (DEMO && ruta.startsWith('/admin') ? `${ruta}${ruta.includes('?') ? '&' : '?'}demo` : ruta);
const rutaDe = (s) => (s.vista === 'enlace' ? s.ruta : s.id === 'inicio' ? '/admin' : `/admin/${s.id}`);
const ACCESO_DEMO = {
  rol: 'admin',
  rol_nombre: 'Administrador',
  rol_color: '#2E37FF',
  nombre: 'Williams Briceño',
  secciones: SECCIONES.map((s) => s.id),
};

export default function Admin() {
  const [sesion, setSesion] = useState(DEMO ? { user: { id: 'demo', email: 'demo@ejemplo.com' } } : undefined);
  const [sinConexion, setSinConexion] = useState(false);
  const [acceso, setAcceso] = useState(DEMO ? ACCESO_DEMO : null);
  const usuario = sesion?.user?.id;

  useEffect(() => {
    if (DEMO) return undefined;
    let supo = false;
    const saber = (s) => { supo = true; setSesion(s); };
    // una sesión vieja que no se puede renovar deja getSession() esperando: a los 6 s se muestra el acceso igual
    const espera = setTimeout(() => { if (!supo) { setSinConexion(true); setSesion(null); } }, 6000);
    supabaseR4.auth.getSession()
      .then(({ data }) => saber(data.session))
      .catch(() => { setSinConexion(true); saber(null); });
    const { data: sub } = supabaseR4.auth.onAuthStateChange((_e, s) => saber(s));
    return () => { clearTimeout(espera); sub.subscription.unsubscribe(); };
  }, []);

  const cargarAcceso = useCallback(() => {
    if (DEMO || !usuario) return;
    accesoDe({ user: { id: usuario } })
      .then((a) => setAcceso(a))
      .catch(() => setAcceso({ rol: 'lectura', rol_nombre: 'Solo lectura', rol_color: '#6B7280', nombre: null, secciones: ['inicio', 'tareas', 'r4'] }));
  }, [usuario]);

  useEffect(() => {
    if (DEMO) return;
    setAcceso(null);
    if (usuario) cargarAcceso();
  }, [usuario, cargarAcceso]);

  return (
    <div className="ld ad">
      <Helmet>
        <title>Panel · Web Bonding</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      {sesion === undefined || (sesion && !acceso) ? <p className="ld-cargando">Cargando…</p>
        : !sesion ? (
          <AccesoEquipo titulo="Panel del equipo"
            texto="Entra con tu usuario del equipo de Web Bonding, el mismo del cotizador y R4."
            aviso={sinConexion ? 'No se pudo conectar con la base de datos. Revisa la conexión y vuelve a intentar.' : ''} />
        ) : <Panel sesion={sesion} acceso={acceso} recargarAcceso={cargarAcceso} />}
    </div>
  );
}

function Panel({ sesion, acceso, recargarAcceso }) {
  const { seccion: id = 'inicio' } = useParams();
  const { pathname } = useLocation();
  const seccion = seccionDe(id);
  const rol = acceso.rol;
  const esAdmin = rol === 'admin';
  const puedeVer = useCallback(
    (secId) => esAdmin || secId === 'inicio' || (acceso.secciones ?? []).includes(secId),
    [esAdmin, acceso.secciones],
  );
  const venta = puedeVer('leads');
  const veWeb = SECCIONES.some((s) => s.grupo === 'web' && puedeVer(s.id));
  const veTareas = puedeVer('tareas');

  const [resumen, setResumen] = useState(null); // { seccion: { total, visibles } }
  const [nuevos, setNuevos] = useState(null); // leads sin contactar
  const [tareasRes, setTareasRes] = useState(null); // { pendientes, mias, urgentes, vencidas, proximas }
  const [menu, setMenu] = useState(false); // el menú en el teléfono
  const [plegado, setPlegado] = useState(() => {
    try { return localStorage.getItem('wb_panel_lado_cerrado') === '1'; } catch { return false; }
  });

  const alternarLado = useCallback(() => {
    setPlegado((v) => {
      const sig = !v;
      try { localStorage.setItem('wb_panel_lado_cerrado', sig ? '1' : '0'); } catch { /* sin storage */ }
      return sig;
    });
  }, []);

  // atajo estilo Notion (⌘\ o Ctrl+\) para abrir/cerrar el menú lateral
  useEffect(() => {
    const atajo = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        alternarLado();
      }
    };
    document.addEventListener('keydown', atajo);
    return () => document.removeEventListener('keydown', atajo);
  }, [alternarLado]);

  // los números del menú: se piden al entrar y después de cada cambio
  const refrescar = useCallback(() => {
    if (veWeb) resumenContenido().then(setResumen).catch(() => setResumen((r) => r ?? {}));
    if (venta) leadsNuevos().then(setNuevos).catch(() => {});
    if (veTareas) resumenTareas().then(setTareasRes).catch(() => {});
  }, [veWeb, venta, veTareas]);
  useEffect(() => { refrescar(); }, [refrescar]);

  useEffect(() => { setMenu(false); window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    if (!menu) return undefined;
    const previo = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const tecla = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = previo; document.removeEventListener('keydown', tecla); };
  }, [menu]);

  if (!seccion) return <Navigate to={aqui('/admin')} replace />;
  if (seccion.vista === 'enlace') return <Navigate to={seccion.ruta} replace />;

  const mias = SECCIONES.filter((s) => puedeVer(s.id));
  const puede = puedeVer(seccion.id);
  const salir = () => (DEMO ? null : supabaseR4.auth.signOut());
  const nombreMostrar = acceso.nombre || sesion.user?.email;

  return (
    <div className={`pn-shell${menu ? ' is-menu' : ''}${plegado ? ' is-plegado' : ''}`}>
      <Helmet><title>{seccion.id === 'inicio' ? 'Panel · Web Bonding' : `${seccion.nombre} · Panel · Web Bonding`}</title></Helmet>

      <aside className="pn-lado" aria-label="Menú del panel" aria-hidden={plegado || undefined}>
        <div className="pn-lado__cab">
          <Link to={aqui('/admin')} className="pn-lado__marca"><img src="/logoenblanco.png" alt="" /> <span><b>Panel</b> Web Bonding</span></Link>
          <button type="button" className="pn-lado__plegar" onClick={alternarLado} aria-label="Ocultar menú lateral" title="Ocultar menú (⌘\)">
            <FiSidebar aria-hidden="true" />
          </button>
          <button type="button" className="pn-lado__cerrar" onClick={() => setMenu(false)} aria-label="Cerrar el menú"><FiX aria-hidden="true" /></button>
        </div>

        <nav className="pn-nav">
          {mias.filter((s) => !s.grupo).map((s) => (
            <ItemMenu key={s.id} s={s} activo={s.id === seccion.id}
              numero={s.id === 'tareas' ? tareasRes?.pendientes : null}
              urgente={s.id === 'tareas' && (tareasRes?.vencidas ?? 0) > 0} />
          ))}
          {GRUPOS.map((g) => {
            const items = mias.filter((s) => s.grupo === g.id);
            if (!items.length) return null;
            return (
              <div key={g.id} className="pn-nav__grupo">
                <p className="pn-nav__titulo">{g.nombre}</p>
                {items.map((s) => (
                  <ItemMenu key={s.id} s={s} activo={s.id === seccion.id}
                    numero={s.id === 'leads' ? nuevos : s.vista === 'coleccion' ? resumen?.[s.id]?.total : null}
                    urgente={s.id === 'leads' && nuevos > 0} />
                ))}
              </div>
            );
          })}
        </nav>

        <div className="pn-lado__pie">
          <a className="pn-nav__item pn-nav__web" href="/" target="_blank" rel="noopener noreferrer">
            <span>Abrir webbonding.net</span> <FiArrowUpRight aria-hidden="true" className="pn-nav__ext" />
          </a>
          <div className="pn-yo">
            <span className="pn-yo__ini" aria-hidden="true" style={acceso.rol_color ? { background: acceso.rol_color, color: '#fff' } : undefined}>
              {(nombreMostrar ?? '?').charAt(0).toUpperCase()}
            </span>
            <span className="pn-yo__txt"><b>{nombreMostrar}</b><i>{acceso.rol_nombre ?? ROLES[rol]?.t ?? rol}</i></span>
          </div>
          <div className="pn-yo__acc">
            {!DEMO && <CambiarClave />}
            <button type="button" className="ld-btn ld-btn--plano" onClick={salir}>
              <FiLogOut aria-hidden="true" /> <span className="ld-btn__txt">Salir</span>
            </button>
          </div>
        </div>
      </aside>
      <div className="pn-velo" onClick={() => setMenu(false)} aria-hidden="true" />

      <div className="pn-cuerpo">
        {plegado && (
          <button type="button" className="pn-abrir-lado" onClick={alternarLado} aria-label="Abrir menú lateral" title="Abrir menú (⌘\)">
            <FiSidebar aria-hidden="true" /> <span>Menú</span>
          </button>
        )}
        <header className="pn-tope">
          <button type="button" className="pn-tope__menu" onClick={() => setMenu(true)} aria-label="Abrir el menú" aria-expanded={menu}>
            <FiMenu aria-hidden="true" />
          </button>
          <span className="pn-tope__titulo">{seccion.id === 'inicio' ? 'Panel' : seccion.nombre}</span>
          {nuevos > 0 && seccion.id !== 'leads' && venta && (
            <Link to={aqui('/admin/leads?estado=nuevo')} className="pn-tope__nuevos">{nuevos} {nuevos === 1 ? 'lead nuevo' : 'leads nuevos'}</Link>
          )}
        </header>

        <main className={`pn-main${seccion.vista === 'tareas' ? ' pn-main--ancho' : ''}`} key={seccion.id}>
          {!puede ? (
            <div className="pn-sinpermiso">
              <p className="ld-error" role="alert">
                <FiAlertTriangle aria-hidden="true" /> Tu tipo de usuario ({acceso.rol_nombre}) no tiene acceso a {seccion.nombre}. Pídele permiso a Williams.
              </p>
              <p><Link className="ld-btn" to={aqui('/admin')}><FiArrowLeft aria-hidden="true" /> Volver al resumen</Link></p>
            </div>
          ) : seccion.vista === 'inicio' ? <Inicio acceso={acceso} resumen={resumen} tareasResumen={tareasRes} aqui={aqui} />
            : seccion.vista === 'tareas' ? <Tareas yo={sesion.user?.id} alCambiar={refrescar} />
              : seccion.vista === 'leads' ? <PanelLeads rol={rol} alCambiar={refrescar} />
                : seccion.vista === 'equipo' ? <Equipo yo={sesion.user?.id} alCambiarRoles={recargarAcceso} />
                  : seccion.vista === 'contratos' ? <Contratos />
                    : <Coleccion seccion={seccion} alCambiar={refrescar} />}
        </main>
      </div>
    </div>
  );
}

// una línea del menú: las herramientas aparte (cotizador, R4) se abren en otra pestaña
function ItemMenu({ s, activo, numero = null, urgente = false }) {
  const Icono = s.icono;
  if (s.vista === 'enlace') {
    return (
      <a className="pn-nav__item" href={s.ruta} target="_blank" rel="noopener noreferrer">
        <Icono aria-hidden="true" /> <span>{s.nombre}</span> <FiArrowUpRight aria-hidden="true" className="pn-nav__ext" />
      </a>
    );
  }
  return (
    <Link to={aqui(rutaDe(s))} className={`pn-nav__item${activo ? ' is-activo' : ''}`} aria-current={activo ? 'page' : undefined}>
      <Icono aria-hidden="true" /> <span>{s.nombre}</span>
      {numero !== null && numero !== undefined && (urgente || numero > 0) && (
        <b className={`pn-nav__num${urgente ? ' is-urgente' : ''}`} title={urgente ? 'Requiere atención' : undefined}>{numero.toLocaleString('es-VE')}</b>
      )}
    </Link>
  );
}
