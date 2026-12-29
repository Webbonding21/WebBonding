/* eslint-disable react/prop-types */
// Panel del equipo (/admin): PWA instalable, modo oscuro oficial Web Bonding, notificaciones push + campana in-app,
// paleta de comandos (⌘K), menú lateral plegable (⌘\), tablero de tareas estilo Notion/Trello, leads, contratos y roles.
import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import {
  FiAlertTriangle, FiArrowLeft, FiArrowUpRight, FiBell, FiCpu, FiDownload, FiLogOut, FiMenu, FiMoon, FiSearch, FiSidebar, FiSun, FiX,
} from 'react-icons/fi';
import { supabaseR4 } from '../components/r4/r4Api';
import AccesoEquipo from '../components/AccesoEquipo';
import CambiarClave from '../components/CambiarClave';
import Inicio from '../components/admin/Inicio';
import Coleccion from '../components/admin/Coleccion';
import Equipo from '../components/admin/Equipo';
import Contratos from '../components/admin/Contratos';
import Cotizaciones from '../components/admin/Cotizaciones';
import Fiscal from '../components/admin/Fiscal';
import Finanzas from '../components/admin/Finanzas';
import LinksPago from '../components/admin/LinksPago';
import Tareas from '../components/admin/Tareas';
import NotasPendientes from '../components/admin/NotasPendientes';
import CentroNotificaciones from '../components/admin/CentroNotificaciones';
import PaletaComandos from '../components/admin/PaletaComandos';
import AgenteIA from '../components/admin/AgenteIA';
import PanelLeads from '../components/leads/PanelLeads';
import { GRUPOS, ROLES, SECCIONES, seccionDe } from '../components/admin/secciones';
import { DEMO, leadsNuevos, resumenContenido } from '../components/admin/datos';
import { resumenTareas } from '../lib/tareas';
import { resumenNotas } from '../lib/notas';
import { resumenPagos } from '../lib/pagos';
import { accesoDe } from '../lib/equipo';
import {
  activarPush, asegurarSuscripcionPush, esIOS, esStandalone, listarNotificaciones, obtenerEstadoPush, registrarSW,
} from '../lib/pwa';
import '../assets/Leads.css';
import '../assets/Admin.css';
import '../assets/AdminOscuro.css';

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
  const [tema, setTema] = useState(() => {
    try { return localStorage.getItem('wb_panel_tema') || 'oscuro'; } catch { return 'oscuro'; }
  });
  const usuario = sesion?.user?.id;

  // Aplicar tema Web Bonding en <html> mientras estamos en /admin (cubre portales/drawers) y configurar manifest PWA del panel
  useEffect(() => {
    document.documentElement.dataset.wbTema = tema;
    try { localStorage.setItem('wb_panel_tema', tema); } catch { /* sin storage */ }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', tema === 'oscuro' ? '#0E0E11' : '#F3EFE6');
    return () => { delete document.documentElement.dataset.wbTema; };
  }, [tema]);

  useEffect(() => {
    // Si en iOS Safari se llegó a /admin navegando desde la landing sin recarga completa,
    // recargar una sola vez para que Safari lea el HTML estático de /admin con /manifest-admin.webmanifest.
    if (import.meta.env.PROD && esIOS() && !esStandalone() && document.documentElement.dataset.wbAdminHtml !== '1') {
      try {
        if (!sessionStorage.getItem('wb_admin_shell_reload')) {
          sessionStorage.setItem('wb_admin_shell_reload', '1');
          window.location.replace(window.location.href);
          return undefined;
        }
      } catch { /* sin sessionStorage */ }
    }
    registrarSW();
    const linkMan = document.querySelector('link[rel="manifest"]');
    const prevHref = linkMan?.getAttribute('href');
    if (linkMan) linkMan.setAttribute('href', '/manifest-admin.webmanifest');
    return () => { if (linkMan && prevHref) linkMan.setAttribute('href', prevHref); };
  }, []);

  const alternarTema = useCallback(() => setTema((t) => (t === 'oscuro' ? 'claro' : 'oscuro')), []);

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
    <div className="ld ad" data-wb-tema={tema}>
      <Helmet>
        <title>Panel · Web Bonding</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      {sesion === undefined || (sesion && !acceso) ? <p className="ld-cargando">Cargando…</p>
        : !sesion ? (
          <AccesoEquipo titulo="Panel del equipo"
            texto="Entra con tu usuario del equipo de Web Bonding, el mismo del cotizador y R4."
            aviso={sinConexion ? 'No se pudo conectar con la base de datos. Revisa la conexión y vuelve a intentar.' : ''} />
        ) : <Panel sesion={sesion} acceso={acceso} recargarAcceso={cargarAcceso} tema={tema} alternarTema={alternarTema} />}
    </div>
  );
}

function Panel({ sesion, acceso, recargarAcceso, tema, alternarTema }) {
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
  const veNotas = puedeVer('notas') || veTareas;
  const vePagos = puedeVer('pagos') || puedeVer('finanzas');

  const [resumen, setResumen] = useState(null);
  const [nuevos, setNuevos] = useState(null);
  const [tareasRes, setTareasRes] = useState(null);
  const [notasRes, setNotasRes] = useState(null);
  const [pagosRes, setPagosRes] = useState(null);
  const [noLeidas, setNoLeidas] = useState(0);
  const [notisAbiertas, setNotisAbiertas] = useState(false);
  const [paletaAbierta, setPaletaAbierta] = useState(false);
  const [agenteModo, setAgenteModo] = useState('cerrado');
  const [eventoInstalar, setEventoInstalar] = useState(null);
  const [avisoIOS, setAvisoIOS] = useState(false);
  const [pushEstado, setPushEstado] = useState(null);
  const [bannerPushCerrado, setBannerPushCerrado] = useState(false);
  const [activandoPush, setActivandoPush] = useState(false);
  const [errPush, setErrPush] = useState('');
  const [menu, setMenu] = useState(false);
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

  // Capturar prompt de instalación PWA (Chrome, Edge, Android, Mac)
  useEffect(() => {
    const onPrompt = (e) => { e.preventDefault(); setEventoInstalar(e); };
    const onInstalled = () => setEventoInstalar(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // Pedir permiso de notificaciones Push siempre que falte activarlo (y renovar suscripción silenciosa si ya está concedido)
  useEffect(() => {
    let vivo = true;
    (async () => {
      const st = await obtenerEstadoPush();
      if (!vivo) return;
      if (st.soportado && st.permiso === 'granted') {
        await asegurarSuscripcionPush();
        const st2 = await obtenerEstadoPush();
        if (vivo) setPushEstado(st2);
        return;
      }
      if (st.soportado && st.permiso === 'default' && !esIOS()) {
        // En Chrome/Edge/PWA desktop pide permiso nativo al entrar; si el navegador exige clic, el banner queda visible arriba
        try {
          const perm = await Notification.requestPermission();
          if (perm === 'granted') await asegurarSuscripcionPush();
        } catch { /* navegadores que exigen gesto de usuario */ }
        const st2 = await obtenerEstadoPush();
        if (vivo) setPushEstado(st2);
        return;
      }
      setPushEstado(st);
    })();
    return () => { vivo = false; };
  }, []);

  const pedirPushDesdeBanner = async () => {
    setActivandoPush(true);
    setErrPush('');
    try {
      await activarPush();
      setPushEstado(await obtenerEstadoPush());
    } catch (e) {
      setErrPush(e.message || 'No se pudo activar el permiso de notificaciones.');
      setPushEstado(await obtenerEstadoPush());
    }
    setActivandoPush(false);
  };

  const mostrarInstalar = Boolean(eventoInstalar) || (esIOS() && !esStandalone());
  const instalarPwa = useCallback(async () => {
    if (eventoInstalar) {
      eventoInstalar.prompt();
      await eventoInstalar.userChoice.catch(() => {});
      setEventoInstalar(null);
      return;
    }
    if (esIOS() && !esStandalone()) setAvisoIOS((v) => !v);
  }, [eventoInstalar]);

  // Atajos globales estilo Notion: ⌘K / Ctrl+K (paleta), ⌘J / Ctrl+J (Agente IA) y ⌘\ / Ctrl+\ (sidebar)
  useEffect(() => {
    const atajo = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletaAbierta((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAgenteModo((m) => (m === 'cerrado' ? 'mini' : 'cerrado'));
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        alternarLado();
      }
    };
    document.addEventListener('keydown', atajo);
    return () => document.removeEventListener('keydown', atajo);
  }, [alternarLado]);

  // Los números del menú y notificaciones no leídas
  const refrescar = useCallback(() => {
    if (veWeb) resumenContenido().then(setResumen).catch(() => setResumen((r) => r ?? {}));
    if (venta) leadsNuevos().then(setNuevos).catch(() => {});
    if (veTareas) resumenTareas().then(setTareasRes).catch(() => {});
    if (veNotas) resumenNotas().then(setNotasRes).catch(() => {});
    if (vePagos) resumenPagos().then(setPagosRes).catch(() => {});
    listarNotificaciones(10).then((r) => setNoLeidas(r.no_leidas ?? 0)).catch(() => {});
  }, [veWeb, venta, veTareas, veNotas, vePagos]);

  useEffect(() => { refrescar(); }, [refrescar]);
  useEffect(() => {
    const idInt = setInterval(() => {
      listarNotificaciones(10).then((r) => setNoLeidas(r.no_leidas ?? 0)).catch(() => {});
    }, 60000);
    const alVolver = () => listarNotificaciones(10).then((r) => setNoLeidas(r.no_leidas ?? 0)).catch(() => {});
    window.addEventListener('focus', alVolver);
    return () => { clearInterval(idInt); window.removeEventListener('focus', alVolver); };
  }, []);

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

        {/* Barra rápida: Paleta ⌘K · Notificaciones · Modo oscuro/claro */}
        <div className="pn-tools">
          <button type="button" className="pn-tools__cmd" onClick={() => setPaletaAbierta(true)} title="Buscar rápido o ejecutar acción (⌘K)">
            <FiSearch aria-hidden="true" /> <span>Buscar…</span> <kbd>⌘K</kbd>
          </button>
          <button type="button" className="pn-tools__btn" onClick={() => setAgenteModo((m) => (m === 'cerrado' ? 'mini' : 'cerrado'))} aria-label="Agente IA Web Bonding" title="Agente IA Web Bonding (⌘J)">
            <FiCpu aria-hidden="true" />
          </button>
          <button type="button" className="pn-tools__btn" onClick={() => setNotisAbiertas(true)} aria-label="Notificaciones" title="Notificaciones y Push">
            <FiBell aria-hidden="true" />
            {noLeidas > 0 && <b className="pn-tools__badge">{noLeidas > 9 ? '9+' : noLeidas}</b>}
          </button>
          <button type="button" className="pn-tools__btn" onClick={alternarTema}
            aria-label={tema === 'oscuro' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            title={tema === 'oscuro' ? 'Modo claro' : 'Modo oscuro Web Bonding'}>
            {tema === 'oscuro' ? <FiSun aria-hidden="true" /> : <FiMoon aria-hidden="true" />}
          </button>
        </div>

        {mostrarInstalar && (
          <button type="button" className="pn-instalar" onClick={instalarPwa}>
            <FiDownload aria-hidden="true" />
            <span>{eventoInstalar ? 'Instalar app (PWA)' : 'Instalar en iPhone'}</span>
          </button>
        )}
        {avisoIOS && (
          <p className="pn-nota" style={{ margin: '0 4px 10px', fontSize: '.76rem', color: 'rgba(243,239,230,.8)' }}>
            En Safari toca <b>Compartir</b> y luego <b>«Añadir a pantalla de inicio»</b> para abrir como app y activar notificaciones push.
          </p>
        )}

        <nav className="pn-nav">
          {mias.filter((s) => !s.grupo).map((s) => (
            <ItemMenu key={s.id} s={s} activo={s.id === seccion.id}
              numero={s.id === 'tareas' ? tareasRes?.pendientes : s.id === 'notas' ? notasRes?.pendientes : null}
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
                    numero={s.id === 'leads' ? nuevos : s.id === 'pagos' ? ((pagosRes?.pendientes ?? 0) + (pagosRes?.verificando ?? 0)) : s.vista === 'coleccion' ? resumen?.[s.id]?.total : null}
                    urgente={(s.id === 'leads' && nuevos > 0) || (s.id === 'pagos' && (pagosRes?.verificando ?? 0) > 0)} />
                ))}
              </div>
            );
          })}
        </nav>

        <div className="pn-lado__pie">
          <a className="pn-nav__item pn-nav__web" href="/?sitio=1" target="_blank" rel="noopener noreferrer">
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
          <div className="pn-tope__acc">
            <button type="button" className="pn-tope__btn" onClick={() => setAgenteModo((m) => (m === 'cerrado' ? 'mini' : 'cerrado'))} aria-label="Agente IA Web Bonding" title="Agente IA">
              <FiCpu aria-hidden="true" />
            </button>
            <button type="button" className="pn-tope__btn" onClick={() => setPaletaAbierta(true)} aria-label="Buscar rápido">
              <FiSearch aria-hidden="true" />
            </button>
            <button type="button" className="pn-tope__btn" onClick={() => setNotisAbiertas(true)} aria-label="Notificaciones">
              <FiBell aria-hidden="true" />
              {noLeidas > 0 && <b className="pn-tools__badge">{noLeidas > 9 ? '9+' : noLeidas}</b>}
            </button>
            <button type="button" className="pn-tope__btn" onClick={alternarTema} aria-label="Cambiar tema">
              {tema === 'oscuro' ? <FiSun aria-hidden="true" /> : <FiMoon aria-hidden="true" />}
            </button>
          </div>
        </header>

        <main className={`pn-main${seccion.vista === 'tareas' || seccion.vista === 'notas' || seccion.vista === 'fiscal' || seccion.vista === 'finanzas' || seccion.vista === 'pagos' || seccion.vista === 'cotizaciones' ? ' pn-main--ancho' : ''}`} key={seccion.id}>
          {pushEstado && !pushEstado.suscrito && !bannerPushCerrado && (pushEstado.soportado || pushEstado.necesitaInstalarIOS) && (
            <div className={`pn-push-banner${pushEstado.permiso === 'denied' ? ' is-warn' : ''}`} role="region" aria-label="Activar notificaciones Push">
              <div className="pn-push-banner__izq">
                <FiBell aria-hidden="true" />
                <div>
                  {pushEstado.necesitaInstalarIOS ? (
                    <>
                      <b>Activa las notificaciones en tu iPhone</b>
                      <span>Toca Compartir → «Añadir a pantalla de inicio» y abre el panel desde el ícono para recibir alertas de tareas y pagos.</span>
                    </>
                  ) : pushEstado.permiso === 'denied' ? (
                    <>
                      <b>Notificaciones bloqueadas en este navegador</b>
                      <span>Habilita el permiso de notificaciones para <b>webbonding.net</b> en los ajustes del navegador para recibir avisos cuando se muevan o completen tareas.</span>
                    </>
                  ) : (
                    <>
                      <b>Activa las notificaciones Push de Web Bonding</b>
                      <span>Recibe alertas al instante cuando tú o tu equipo muevan una tarea (ej. a En revisión) o la completen, y cuando lleguen leads o pagos.</span>
                    </>
                  )}
                  {errPush && <em className="pn-push-banner__err">{errPush}</em>}
                </div>
              </div>
              <div className="pn-push-banner__acc">
                {!pushEstado.necesitaInstalarIOS && pushEstado.permiso !== 'denied' && (
                  <button type="button" className="ld-btn ld-btn--primario" disabled={activandoPush} onClick={pedirPushDesdeBanner}>
                    <FiBell aria-hidden="true" /> {activandoPush ? 'Activando…' : 'Activar notificaciones'}
                  </button>
                )}
                <button type="button" className="pn-ico pn-ico--chico" aria-label="Ocultar por ahora" title="Ocultar por ahora"
                  onClick={() => setBannerPushCerrado(true)}>
                  <FiX aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          {!puede ? (
            <div className="pn-sinpermiso">
              <p className="ld-error" role="alert">
                <FiAlertTriangle aria-hidden="true" /> Tu tipo de usuario ({acceso.rol_nombre}) no tiene acceso a {seccion.nombre}. Pídele permiso a Williams.
              </p>
              <p><Link className="ld-btn" to={aqui('/admin')}><FiArrowLeft aria-hidden="true" /> Volver al resumen</Link></p>
            </div>
          ) : seccion.vista === 'inicio' ? <Inicio acceso={acceso} resumen={resumen} tareasResumen={tareasRes} aqui={aqui} />
            : seccion.vista === 'tareas' ? <Tareas yo={sesion.user?.id} alCambiar={refrescar} />
              : seccion.vista === 'notas' ? (
                  <NotasPendientes
                    alCambiar={refrescar}
                    usuarioNombre={acceso.nombre || sesion.user?.email?.split('@')[0] || 'Equipo'}
                  />
                )
                : seccion.vista === 'leads' ? <PanelLeads rol={rol} alCambiar={refrescar} />
                : seccion.vista === 'equipo' ? <Equipo yo={sesion.user?.id} alCambiarRoles={recargarAcceso} />
                  : seccion.vista === 'contratos' ? <Contratos />
                    : seccion.vista === 'cotizaciones' ? <Cotizaciones />
                      : seccion.vista === 'fiscal' ? <Fiscal />
                      : seccion.vista === 'finanzas' ? <Finanzas />
                        : seccion.vista === 'pagos' ? <LinksPago alCambiar={refrescar} />
                          : <Coleccion seccion={seccion} alCambiar={refrescar} />}
        </main>
      </div>

      <CentroNotificaciones
        abierto={notisAbiertas}
        cerrar={() => setNotisAbiertas(false)}
        aqui={aqui}
        alActualizarConteo={setNoLeidas}
        alCambiarPush={setPushEstado}
      />
      <PaletaComandos
        abierta={paletaAbierta}
        cerrar={() => setPaletaAbierta(false)}
        secciones={mias}
        aqui={aqui}
        tema={tema}
        alternarTema={alternarTema}
        alternarLado={alternarLado}
        abrirNotis={() => setNotisAbiertas(true)}
        abrirAgente={(m = 'mini') => setAgenteModo(m)}
        puedeInstalar={mostrarInstalar}
        instalarPwa={instalarPwa}
        puedeTareas={veTareas}
      />
      <AgenteIA
        seccionActual={seccion.id}
        acceso={acceso}
        modo={agenteModo}
        setModo={setAgenteModo}
      />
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
