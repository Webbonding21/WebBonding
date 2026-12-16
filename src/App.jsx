// src/App.jsx
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { esStandalone } from './lib/pwa';

import Navbar from './components/Navbar';
import Footer from './components/Footer';
import FloatingWhatsAppButton from './components/FloatingWhatsAppButton';
import AvisoCookies from './components/AvisoCookies';
import Home from './pages/Home';
import Cotizador from './pages/Cotizador';
import CotizadorGate from './components/CotizadorGate';
import R4Apertura from './pages/R4Apertura';
import CreaTuApp from './pages/CreaTuApp';
import LandingUsa from './pages/LandingUsa';
import Portafolio from './pages/Portafolio';
import Apps from './pages/Apps';
import Privacidad from './pages/Privacidad';
import Leads from './pages/Leads';
import Admin from './pages/Admin';
import Firmar from './pages/Firmar';
import NotaPublica from './pages/NotaPublica';
import PagoPublico from './pages/PagoPublico';

import './App.css';

function App() {
  return (
    <Router>
      <Contenido />
    </Router>
  );
}

function Contenido() {
  const { pathname, search } = useLocation();
  // Si se abre desde el ícono instalado en la pantalla de inicio (PWA standalone) en la raíz «/»,
  // entrar directo al panel administrativo (salvo que se pida explícitamente /?sitio=1).
  if (pathname === '/' && esStandalone() && !new URLSearchParams(search).has('sitio')) {
    return <Navigate to="/admin/tareas" replace />;
  }
  // /admin (el panel del equipo, con los leads en /admin/leads), /panel, /r4apertura, /leads, /firmar, /notas y /p son herramientas:
  // se muestran solas, sin las capas del sitio.
  const herramienta = ['/admin', '/panel', '/r4apertura', '/leads', '/firmar', '/notas', '/p/'].some((r) => pathname.startsWith(r));
  // /crea-tu-app (la landing de anuncios), /usa (landing en inglés), /portafolio y /apps van sin menú ni pie del sitio
  const landing = ['/crea-tu-app', '/usa', '/us', '/portafolio', '/apps'].some((r) => pathname === r || pathname.startsWith(`${r}/`));
  const esUsa = pathname === '/usa' || pathname.startsWith('/usa/') || pathname === '/us' || pathname.startsWith('/us/');

  return (
    <div className="App">
      {!herramienta && !landing && <Navbar />}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/panel" element={<Navigate to="/admin/tareas" replace />} />
        <Route path="/cotizador" element={<CotizadorGate><Cotizador /></CotizadorGate>} />
        <Route path="/r4apertura" element={<R4Apertura />} />
        <Route path="/crea-tu-app" element={<CreaTuApp />} />
        <Route path="/usa" element={<LandingUsa />} />
        <Route path="/us" element={<Navigate to="/usa" replace />} />
        <Route path="/portafolio" element={<Portafolio />} />
        <Route path="/apps" element={<Apps />} />
        <Route path="/privacidad" element={<Privacidad />} />
        <Route path="/leads" element={<Leads />} />
        {/* una sola ruta para todo el panel: al cambiar de sección no se vuelve a pedir la sesión */}
        <Route path="/admin/:seccion?" element={<Admin />} />
        <Route path="/firmar/:token?" element={<Firmar />} />
        <Route path="/notas/:token" element={<NotaPublica />} />
        <Route path="/p/:code" element={<PagoPublico />} />
      </Routes>
      {!herramienta && (
        <>
          {!landing && <Footer />}
          {!esUsa && <FloatingWhatsAppButton />}
          <AvisoCookies idioma={esUsa ? 'en' : 'es'} />
        </>
      )}
    </div>
  );
}

export default App;
