/* eslint-disable react/prop-types */
// src/components/admin/NotasPendientes.jsx
// Módulo «Notas Pendientes» (/admin/notas): bloc de notas infinito por cliente/proyecto con checklist en vivo.
// - Enter en cualquier línea crea automáticamente el siguiente cuadrito de checklist debajo (sin lag, con orden fraccional).
// - Backspace en línea vacía elimina la línea y vuelve a la anterior; ↑/↓ navegan; pegar múltiples líneas crea varios ítems.
// - Extracción automática desde notas de reunión con IA Groq (Edge Function notas-ia → openai/gpt-oss-120b).
// - Enlace público compartible de solo lectura (/notas/:token) para que el cliente vea el progreso en vivo.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiArchive, FiArrowLeft, FiCalendar, FiCheck, FiCheckSquare, FiCopy, FiEdit2, FiExternalLink, FiLink2, FiMic,
  FiPause, FiPlay, FiPlus, FiRefreshCw, FiSearch, FiShare2, FiSquare, FiTrash2, FiUpload, FiX, FiZap,
} from 'react-icons/fi';
import {
  actualizarItemNota, borrarHojaNota, borrarItemNota, conectarHojaEnVivo, conectarNotasGlobal,
  crearItemNota, crearItemsLoteNota, crearSesionNotasId, extraerChecklistConIA,
  extraerChecklistDeAudioConIA, guardarHojaNota, listarHojasNotas, obtenerHojaNota,
  regenerarTokenNota, urlPublicaNota,
} from '../../lib/notas';
import { crearGrabadorVoz, guardarMic, listarMicrofonos, micGuardado } from '../../lib/grabadorVoz';
import '../../assets/NotasPendientes.css';

const COLORES = ['#2E37FF', '#7B2FBE', '#16A34A', '#D97706', '#FF5A3C', '#0891B2', '#DB2777'];

const fmtFechaRegistro = (iso) => {
  if (!iso) return '';
  try {
    const fecha = new Date(iso);
    const dia = new Intl.DateTimeFormat('es-VE', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'America/Caracas',
    }).format(fecha);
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

function autoAltura(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

export default function NotasPendientes({ alCambiar, usuarioNombre = 'Equipo' }) {
  const [hojas, setHojas] = useState([]);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [activaId, setActivaId] = useState(null);
  const [hoja, setHoja] = useState(null);
  const [items, setItems] = useState([]);
  const [cargandoHoja, setCargandoHoja] = useState(false);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  // Colaboración en tiempo real (presencia + escritura en vivo tecla a tecla)
  const [estadoVivo, setEstadoVivo] = useState('conectando');
  const [conectados, setConectados] = useState([]);
  const [remotosEscribiendo, setRemotosEscribiendo] = useState({});
  const [tituloRemoto, setTituloRemoto] = useState(null);

  // Navegación / filtros
  const [movilDetalle, setMovilDetalle] = useState(false);
  const [busqLista, setBusqLista] = useState('');
  const [verArchivadas, setVerArchivadas] = useState(false);
  const [filtro, setFiltro] = useState('todos'); // todos | pendientes | listos
  const [busqHoja, setBusqHoja] = useState('');

  // Compartir & Modales
  const [compartirAbierto, setCompartirAbierto] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [modalHoja, setModalHoja] = useState(null); // null | { modo: 'crear' | 'editar', hoja? }
  const [modalIA, setModalIA] = useState(null); // null | { iniciarVoz: boolean }

  // Refs para experiencia instantánea estilo Apple Notes / Notion sin perder teclas
  const inputsRef = useRef(new Map());
  const focoPendienteRef = useRef(null); // { id, pos: 'inicio' | 'fin' }
  const focoItemIdRef = useRef(null); // id o _key del renglón con cursor activo localmente
  const focoTituloRef = useRef(false);
  const timersTextoRef = useRef(new Map());
  const promesasCreacionRef = useRef(new Map()); // tempId -> Promise<realId>
  const tempARealRef = useRef(new Map()); // tempId -> realId
  const tituloTimerRef = useRef(null);

  // Refs de canales Realtime y throttles de tecleo
  const sessionIdRef = useRef(crearSesionNotasId());
  const canalGlobalRef = useRef(null);
  const canalHojaRef = useRef(null);
  const hojaRef = useRef(null);
  const alCambiarRef = useRef(alCambiar);
  const typingThrottleRef = useRef(new Map()); // key -> { lastSent, timer, pendingPayload }
  const tituloThrottleRef = useRef({ lastSent: 0, timer: null, pending: null });
  const remotosTimersRef = useRef(new Map()); // itemId -> timeoutId
  const tituloRemotoTimerRef = useRef(null);
  const globalRefreshTimerRef = useRef(null);

  const nombreCorto = useMemo(
    () => (usuarioNombre || 'Equipo').trim().split(/\s+/)[0] || 'Equipo',
    [usuarioNombre],
  );

  useEffect(() => { hojaRef.current = hoja; }, [hoja]);
  useEffect(() => { alCambiarRef.current = alCambiar; }, [alCambiar]);

  const resolverIdReal = useCallback(async (id) => {
    if (!String(id).startsWith('tmp-')) return id;
    if (tempARealRef.current.has(id)) return tempARealRef.current.get(id);
    const p = promesasCreacionRef.current.get(id);
    if (!p) return null;
    try {
      return await p;
    } catch {
      return null;
    }
  }, []);

  const cargarLista = useCallback(async (mantenerSeleccion = true) => {
    try {
      const lista = await listarHojasNotas();
      setHojas(lista);
      setActivaId((prev) => {
        if (mantenerSeleccion && prev && lista.some((h) => h.id === prev)) return prev;
        const primera = lista.find((h) => !h.archivada) ?? lista[0];
        return primera?.id ?? null;
      });
    } catch (e) {
      setError(e.message || 'No se pudieron cargar las hojas de notas.');
    } finally {
      setCargandoLista(false);
    }
  }, []);

  const cargarHoja = useCallback(async (id) => {
    if (!id) {
      setHoja(null);
      setItems([]);
      return;
    }
    setCargandoHoja(true);
    setError('');
    try {
      const res = await obtenerHojaNota(id);
      setHoja(res.hoja);
      setItems(res.items ?? []);
    } catch (e) {
      setError(e.message || 'No se pudo abrir esa hoja.');
    } finally {
      setCargandoHoja(false);
    }
  }, []);

  useEffect(() => { cargarLista(false); }, [cargarLista]);
  useEffect(() => {
    if (activaId) {
      cargarHoja(activaId);
      setCompartirAbierto(false);
      setBusqHoja('');
    } else {
      setHoja(null);
      setItems([]);
    }
  }, [activaId, cargarHoja]);

  // Auto-foco al crear una nueva línea con Enter o borrar con Backspace
  useEffect(() => {
    const f = focoPendienteRef.current;
    if (!f) return;
    const el = inputsRef.current.get(f.id);
    if (!el) return;
    focoPendienteRef.current = null;
    el.focus();
    const len = el.value.length;
    const pos = f.pos === 'inicio' ? 0 : len;
    try { el.setSelectionRange(pos, pos); } catch { /* noop */ }
    autoAltura(el);
  }, [items]);

  // Ajustar altura de todos los textareas al cambiar de hoja, filtro o escritura remota
  useEffect(() => {
    inputsRef.current.forEach((el) => autoAltura(el));
  }, [items, filtro, busqHoja, activaId]);

  // Actualizar contadores de la hoja activa en el sidebar al vuelo
  const sincronizarConteosSidebar = useCallback((hojaId, listaItems) => {
    const validos = listaItems.filter((i) => i.texto.trim().length > 0);
    const hechos = validos.filter((i) => i.hecha).length;
    const pendientes = validos.length - hechos;
    setHojas((prev) => prev.map((h) => (
      h.id === hojaId
        ? { ...h, total_items: validos.length, pendientes, hechos, updated_at: new Date().toISOString() }
        : h
    )));
  }, []);

  // Re-sincronización silenciosa contra BD sin pisar ningún renglón que el usuario esté editando localmente
  const sincronizarHojaSilenciosa = useCallback(async (id) => {
    if (!id) return;
    try {
      const res = await obtenerHojaNota(id);
      if (hojaRef.current?.id !== id) return;
      if (!focoTituloRef.current && res.hoja) {
        setHoja((prev) => (prev ? { ...prev, ...res.hoja } : res.hoja));
      }
      const remotos = res.items ?? [];
      setItems((prev) => {
        const localesPorId = new Map();
        const temporalesLocales = [];
        prev.forEach((it) => {
          if (String(it.id).startsWith('tmp-') && !it._remotoTemp) {
            temporalesLocales.push(it);
          } else {
            localesPorId.set(it.id, it);
          }
        });
        const merged = remotos.map((srv) => {
          const loc = localesPorId.get(srv.id);
          if (!loc) return srv;
          const editandoAqui = focoItemIdRef.current === srv.id
            || focoItemIdRef.current === loc._key
            || timersTextoRef.current.has(srv.id)
            || timersTextoRef.current.has(loc._key);
          return editandoAqui
            ? { ...srv, _key: loc._key, texto: loc.texto }
            : { ...srv, _key: loc._key };
        });
        const todos = [...merged, ...temporalesLocales].sort((a, b) => Number(a.orden) - Number(b.orden));
        sincronizarConteosSidebar(id, todos);
        return todos;
      });
    } catch { /* noop */ }
  }, [sincronizarConteosSidebar]);

  // ── Canal Global del Panel (actualiza sidebar al vuelo si otra PC crea/borra/edita cualquier hoja) ─────────
  useEffect(() => {
    const conn = conectarNotasGlobal({
      sessionId: sessionIdRef.current,
      onEvento: (ev, payload) => {
        if (globalRefreshTimerRef.current) clearTimeout(globalRefreshTimerRef.current);
        globalRefreshTimerRef.current = setTimeout(() => {
          cargarLista(true);
          alCambiarRef.current?.();
          if (ev === 'hoja_borrada' && payload?.hojaId && hojaRef.current?.id === payload.hojaId) {
            setActivaId(null);
          }
        }, 220);
      },
    });
    canalGlobalRef.current = conn;
    return () => {
      if (globalRefreshTimerRef.current) clearTimeout(globalRefreshTimerRef.current);
      conn.desconectar();
      canalGlobalRef.current = null;
    };
  }, [cargarLista]);

  // ── Canal en Vivo de la Hoja Activa (Broadcast letra por letra + Presence) ─────────────────────────────────
  const tokenActivo = hoja?.token_publico || '';
  const hojaIdActiva = hoja?.id || '';

  useEffect(() => {
    const remotosTimers = remotosTimersRef.current;
    setRemotosEscribiendo({});
    setTituloRemoto(null);
    setConectados([]);
    remotosTimers.forEach((t) => clearTimeout(t));
    remotosTimers.clear();
    if (tituloRemotoTimerRef.current) {
      clearTimeout(tituloRemotoTimerRef.current);
      tituloRemotoTimerRef.current = null;
    }

    if (!tokenActivo || !hojaIdActiva) {
      setEstadoVivo('desconectado');
      return undefined;
    }

    const marcarEscribiendoRemoto = (claveId, info) => {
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

    const limpiarEscribiendoRemoto = (claveId) => {
      if (!claveId) return;
      const prevT = remotosTimersRef.current.get(claveId);
      if (prevT) {
        clearTimeout(prevT);
        remotosTimersRef.current.delete(claveId);
      }
      setRemotosEscribiendo((prev) => {
        if (!prev[claveId]) return prev;
        const next = { ...prev };
        delete next[claveId];
        return next;
      });
    };

    let reconectoAntes = false;
    const conn = conectarHojaEnVivo({
      tokenPublico: tokenActivo,
      sessionId: sessionIdRef.current,
      nombre: nombreCorto,
      rol: 'equipo',
      onEstado: (st) => {
        setEstadoVivo(st);
        if (st === 'conectado' && reconectoAntes) {
          sincronizarHojaSilenciosa(hojaIdActiva);
        }
        if (st === 'reconectando') reconectoAntes = true;
      },
      onPresencia: (lista) => setConectados(lista),
      onEvento: (ev, p) => {
        if (ev === 'typing_item') {
          const targetId = p.itemId || p.tempId;
          if (!targetId) return;
          marcarEscribiendoRemoto(targetId, { nombre: p.nombre || 'Equipo', color: p.color || '#2E37FF', senderId: p.senderId });

          setItems((prev) => {
            const idx = prev.findIndex((it) => it.id === p.itemId || (p.tempId && (it.id === p.tempId || it._key === p.tempId)));
            if (idx >= 0) {
              const cur = prev[idx];
              // No pisar el cursor si el usuario local está tecleando en esta misma línea
              if (focoItemIdRef.current === cur.id || focoItemIdRef.current === cur._key) {
                return prev;
              }
              const prox = prev.map((it, i) => (i === idx ? { ...it, texto: p.texto ?? it.texto } : it));
              sincronizarConteosSidebar(hojaIdActiva, prox);
              return prox;
            }
            // Nueva línea remota que el otro usuario empezó a teclear antes de terminar el INSERT
            const nuevoRemoto = {
              id: targetId,
              _key: p.tempId || targetId,
              _remotoTemp: String(targetId).startsWith('tmp-'),
              hoja_id: hojaIdActiva,
              orden: p.orden ?? (prev.reduce((m, x) => Math.max(m, Number(x.orden) || 0), 0) + 1000),
              texto: p.texto ?? '',
              hecha: false,
              origen: 'manual',
              hecha_en: null,
              hecha_por_nombre: null,
              created_at: p.created_at || new Date().toISOString(),
            };
            const prox = [...prev, nuevoRemoto].sort((a, b) => Number(a.orden) - Number(b.orden));
            sincronizarConteosSidebar(hojaIdActiva, prox);
            return prox;
          });
          return;
        }

        if (ev === 'typing_stop') {
          limpiarEscribiendoRemoto(p.itemId);
          if (p.tempId) limpiarEscribiendoRemoto(p.tempId);
          return;
        }

        if (ev === 'typing_titulo') {
          setTituloRemoto({ nombre: p.nombre || 'Equipo', color: p.color || '#2E37FF' });
          if (tituloRemotoTimerRef.current) clearTimeout(tituloRemotoTimerRef.current);
          tituloRemotoTimerRef.current = setTimeout(() => setTituloRemoto(null), 2200);
          if (!focoTituloRef.current && typeof p.titulo === 'string') {
            setHoja((prev) => (prev ? { ...prev, titulo: p.titulo } : prev));
            setHojas((prev) => prev.map((h) => (h.id === hojaIdActiva ? { ...h, titulo: p.titulo } : h)));
          }
          return;
        }

        if (ev === 'item_creado' && p.item) {
          const srv = p.item;
          if (p.tempId && p.tempId !== srv.id) {
            setRemotosEscribiendo((prev) => {
              if (!prev[p.tempId]) return prev;
              const next = { ...prev, [srv.id]: prev[p.tempId] };
              delete next[p.tempId];
              return next;
            });
          }
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.id === srv.id || (p.tempId && (it.id === p.tempId || it._key === p.tempId)));
            let prox;
            if (idx >= 0) {
              const cur = prev[idx];
              prox = prev.map((it, i) => (
                i === idx
                  ? { ...srv, _key: cur._key || p.tempId || srv.id, _remotoTemp: false, texto: cur._remotoTemp ? (srv.texto || cur.texto) : srv.texto }
                  : it
              ));
            } else {
              prox = [...prev, { ...srv, _key: p.tempId || srv.id }].sort((a, b) => Number(a.orden) - Number(b.orden));
            }
            sincronizarConteosSidebar(hojaIdActiva, prox);
            return prox;
          });
          alCambiarRef.current?.();
          return;
        }

        if (ev === 'items_lote' && Array.isArray(p.items) && p.items.length) {
          setItems((prev) => {
            const ids = new Set(prev.map((x) => x.id));
            const nuevos = p.items.filter((x) => x?.id && !ids.has(x.id));
            if (!nuevos.length) return prev;
            const prox = [...prev, ...nuevos].sort((a, b) => Number(a.orden) - Number(b.orden));
            sincronizarConteosSidebar(hojaIdActiva, prox);
            return prox;
          });
          alCambiarRef.current?.();
          return;
        }

        if (ev === 'item_actualizado' && p.item) {
          const srv = p.item;
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.id === srv.id);
            let prox;
            if (idx >= 0) {
              const cur = prev[idx];
              const editandoAqui = focoItemIdRef.current === cur.id || focoItemIdRef.current === cur._key;
              prox = prev.map((it, i) => (
                i === idx
                  ? { ...it, ...srv, _key: cur._key, texto: editandoAqui ? cur.texto : srv.texto }
                  : it
              ));
            } else {
              prox = [...prev, srv].sort((a, b) => Number(a.orden) - Number(b.orden));
            }
            sincronizarConteosSidebar(hojaIdActiva, prox);
            return prox;
          });
          alCambiarRef.current?.();
          return;
        }

        if (ev === 'item_borrado') {
          limpiarEscribiendoRemoto(p.itemId);
          if (p.tempId) limpiarEscribiendoRemoto(p.tempId);
          setItems((prev) => {
            const prox = prev.filter((it) => it.id !== p.itemId && (!p.tempId || (it.id !== p.tempId && it._key !== p.tempId)));
            sincronizarConteosSidebar(hojaIdActiva, prox);
            return prox;
          });
          alCambiarRef.current?.();
          return;
        }

        if (ev === 'hoja_actualizada' && p.hoja) {
          setHoja((prev) => (prev ? { ...prev, ...p.hoja } : p.hoja));
          setHojas((prev) => prev.map((h) => (h.id === hojaIdActiva ? { ...h, ...p.hoja } : h)));
        }
      },
    });

    canalHojaRef.current = conn;

    // Al volver a la pestaña / despertar el equipo, re-sincronizar silenciosamente
    const alVolverVisible = () => {
      if (document.visibilityState === 'visible') {
        cargarLista(true);
        sincronizarHojaSilenciosa(hojaIdActiva);
      }
    };
    document.addEventListener('visibilitychange', alVolverVisible);

    return () => {
      document.removeEventListener('visibilitychange', alVolverVisible);
      conn.desconectar();
      canalHojaRef.current = null;
      remotosTimers.forEach((t) => clearTimeout(t));
      remotosTimers.clear();
      if (tituloRemotoTimerRef.current) {
        clearTimeout(tituloRemotoTimerRef.current);
        tituloRemotoTimerRef.current = null;
      }
    };
  }, [tokenActivo, hojaIdActiva, nombreCorto, cargarLista, sincronizarConteosSidebar, sincronizarHojaSilenciosa]);

  // Helper con throttle de 65 ms (leading + trailing) para transmitir letra por letra sin saturar el socket
  const emitirTypingItem = useCallback((item, valor) => {
    const realId = tempARealRef.current.get(item.id) || item.id;
    const tempId = item._key && String(item._key).startsWith('tmp-') ? item._key : (String(item.id).startsWith('tmp-') ? item.id : null);
    const key = tempId || realId;
    const payload = {
      itemId: realId,
      tempId,
      texto: valor,
      orden: item.orden,
      created_at: item.created_at,
    };

    const st = typingThrottleRef.current.get(key) || { lastSent: 0, timer: null, pendingPayload: null };
    const ahora = Date.now();
    const transcurrido = ahora - st.lastSent;
    if (transcurrido >= 65) {
      if (st.timer) {
        clearTimeout(st.timer);
        st.timer = null;
      }
      st.lastSent = ahora;
      st.pendingPayload = null;
      canalHojaRef.current?.enviar('typing_item', payload);
    } else {
      st.pendingPayload = payload;
      if (!st.timer) {
        st.timer = setTimeout(() => {
          st.timer = null;
          st.lastSent = Date.now();
          if (st.pendingPayload) {
            canalHojaRef.current?.enviar('typing_item', st.pendingPayload);
            st.pendingPayload = null;
          }
        }, 65 - transcurrido);
      }
    }
    typingThrottleRef.current.set(key, st);
  }, []);

  const emitirTypingStop = useCallback((item) => {
    const realId = tempARealRef.current.get(item.id) || item.id;
    const tempId = item._key && String(item._key).startsWith('tmp-') ? item._key : (String(item.id).startsWith('tmp-') ? item.id : null);
    const key = tempId || realId;
    const st = typingThrottleRef.current.get(key);
    if (st?.timer) {
      clearTimeout(st.timer);
      st.timer = null;
      if (st.pendingPayload) {
        canalHojaRef.current?.enviar('typing_item', st.pendingPayload);
        st.pendingPayload = null;
      }
    }
    canalHojaRef.current?.enviar('typing_stop', { itemId: realId, tempId });
  }, []);

  const emitirTypingTitulo = useCallback((titulo) => {
    const st = tituloThrottleRef.current;
    const ahora = Date.now();
    if (ahora - st.lastSent >= 75) {
      if (st.timer) { clearTimeout(st.timer); st.timer = null; }
      st.lastSent = ahora;
      st.pending = null;
      canalHojaRef.current?.enviar('typing_titulo', { titulo });
    } else {
      st.pending = titulo;
      if (!st.timer) {
        st.timer = setTimeout(() => {
          st.timer = null;
          st.lastSent = Date.now();
          if (st.pending !== null) {
            canalHojaRef.current?.enviar('typing_titulo', { titulo: st.pending });
            st.pending = null;
          }
        }, 75 - (ahora - st.lastSent));
      }
    }
  }, []);

  // ── Acciones sobre ítems (Bloc de Notas interactivo) ───────────────────────────────────────────────────────

  const crearLinea = useCallback(async ({ despuesDeId = null, textoInicial = '', enfocar = true } = {}) => {
    if (!hoja) return null;
    const hojaId = hoja.id;
    let ordenNuevo = 1000;
    const pendientesOrd = items
      .filter((x) => !x.hecha)
      .sort((a, b) => Number(a.orden) - Number(b.orden));
    const todosOrd = [...items].sort((a, b) => Number(a.orden) - Number(b.orden));

    if (despuesDeId) {
      const idx = pendientesOrd.findIndex((x) => x.id === despuesDeId);
      if (idx >= 0) {
        const curOrd = Number(pendientesOrd[idx].orden);
        const sig = pendientesOrd[idx + 1];
        if (sig) {
          const sigOrd = Number(sig.orden);
          ordenNuevo = (sigOrd - curOrd) > 0.002 ? Number(((curOrd + sigOrd) / 2).toFixed(4)) : curOrd + 0.001;
        } else {
          ordenNuevo = Math.max(curOrd, todosOrd.length ? Number(todosOrd[todosOrd.length - 1].orden) : 0) + 1000;
        }
      } else if (pendientesOrd.length) {
        ordenNuevo = Math.max(
          Number(pendientesOrd[pendientesOrd.length - 1].orden),
          todosOrd.length ? Number(todosOrd[todosOrd.length - 1].orden) : 0,
        ) + 1000;
      }
    } else if (todosOrd.length) {
      ordenNuevo = Number(todosOrd[todosOrd.length - 1].orden) + 1000;
    }

    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const nuevoOpt = {
      id: tempId,
      _key: tempId,
      hoja_id: hojaId,
      orden: ordenNuevo,
      texto: textoInicial,
      hecha: false,
      origen: 'manual',
      hecha_en: null,
      hecha_por_nombre: null,
      created_at: new Date().toISOString(),
    };

    if (enfocar) focoPendienteRef.current = { id: tempId, pos: 'fin' };
    setItems((prev) => {
      const prox = [...prev, nuevoOpt].sort((a, b) => Number(a.orden) - Number(b.orden));
      sincronizarConteosSidebar(hojaId, prox);
      return prox;
    });
    // Anunciar inmediatamente en vivo que se abrió una nueva línea
    canalHojaRef.current?.enviar('typing_item', {
      itemId: tempId,
      tempId,
      texto: textoInicial,
      orden: ordenNuevo,
      created_at: nuevoOpt.created_at,
    });

    setGuardando(true);
    const promesa = crearItemNota({ hojaId, texto: textoInicial, orden: ordenNuevo, origen: 'manual' })
      .then((real) => {
        tempARealRef.current.set(tempId, real.id);
        const el = inputsRef.current.get(tempId);
        const textoVivo = el ? el.value : textoInicial;
        setItems((prev) => prev.map((it) => (
          it.id === tempId
            ? { ...real, _key: it._key ?? tempId, texto: it.texto, hecha: it.hecha }
            : it
        )));
        canalHojaRef.current?.enviar('item_creado', {
          tempId,
          item: { ...real, texto: textoVivo },
        });
        canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId });
        // Si el usuario ya escribió algo mientras se creaba el UUID, guardarlo de una vez sin desmontar el input
        if (el && el.value !== textoInicial) {
          actualizarItemNota(real.id, { texto: el.value }).catch(() => {});
        }
        alCambiar?.();
        return real.id;
      })
      .catch((e) => {
        setError(e.message || 'No se pudo guardar la nueva línea.');
        setItems((prev) => prev.filter((it) => it.id !== tempId));
        canalHojaRef.current?.enviar('item_borrado', { itemId: tempId, tempId });
        throw e;
      })
      .finally(() => {
        setGuardando(false);
      });

    promesasCreacionRef.current.set(tempId, promesa);
    return tempId;
  }, [hoja, items, sincronizarConteosSidebar, alCambiar]);

  const cambiarTexto = useCallback((item, valor) => {
    const hojaId = item.hoja_id;
    setItems((prev) => {
      const prox = prev.map((it) => (it.id === item.id ? { ...it, texto: valor } : it));
      sincronizarConteosSidebar(hojaId, prox);
      return prox;
    });
    // Retransmitir cada tecla en vivo (~65 ms) al resto de computadoras y al enlace público
    emitirTypingItem(item, valor);

    const prevTimer = timersTextoRef.current.get(item.id);
    if (prevTimer) clearTimeout(prevTimer);
    const t = setTimeout(async () => {
      timersTextoRef.current.delete(item.id);
      const realId = await resolverIdReal(item.id);
      if (!realId) return;
      setGuardando(true);
      try {
        const act = await actualizarItemNota(realId, { texto: valor });
        if (act) {
          canalHojaRef.current?.enviar('item_actualizado', { item: act });
          canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId });
        }
        alCambiar?.();
      } catch (e) {
        setError(e.message || 'No se pudo guardar el texto.');
      } finally {
        setGuardando(false);
      }
    }, 360);
    timersTextoRef.current.set(item.id, t);
  }, [resolverIdReal, sincronizarConteosSidebar, emitirTypingItem, alCambiar]);

  const guardarTextoInmediato = useCallback(async (item, valor) => {
    const prevTimer = timersTextoRef.current.get(item.id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      timersTextoRef.current.delete(item.id);
    }
    const realId = await resolverIdReal(item.id);
    if (!realId) return;
    try {
      const act = await actualizarItemNota(realId, { texto: valor });
      if (act) {
        canalHojaRef.current?.enviar('item_actualizado', { item: act });
        canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId: item.hoja_id });
      }
    } catch { /* se reintentará al editar */ }
  }, [resolverIdReal]);

  const alternarCheck = useCallback(async (item) => {
    const proxHecha = !item.hecha;
    const hojaId = item.hoja_id;
    const ahoraIso = new Date().toISOString();
    setItems((prev) => {
      const prox = prev.map((it) => (
        it.id === item.id
          ? { ...it, hecha: proxHecha, hecha_en: proxHecha ? ahoraIso : null }
          : it
      ));
      sincronizarConteosSidebar(hojaId, prox);
      return prox;
    });

    const realId = await resolverIdReal(item.id);
    if (!realId) return;
    // Aviso inmediato optimista antes de que vuelva el RPC
    canalHojaRef.current?.enviar('item_actualizado', {
      item: { ...item, id: realId, hecha: proxHecha, hecha_en: proxHecha ? ahoraIso : null },
    });
    setGuardando(true);
    try {
      const act = await actualizarItemNota(realId, { hecha: proxHecha });
      if (act) {
        setItems((prev) => prev.map((it) => (it.id === realId ? { ...it, ...act } : it)));
        canalHojaRef.current?.enviar('item_actualizado', { item: act });
        canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId });
      }
      alCambiar?.();
    } catch (e) {
      setError(e.message || 'No se pudo actualizar el check.');
      setItems((prev) => prev.map((it) => (it.id === item.id ? item : it)));
    } finally {
      setGuardando(false);
    }
  }, [resolverIdReal, sincronizarConteosSidebar, alCambiar]);

  const eliminarLinea = useCallback(async (item, enfocarAnteriorId = null) => {
    const hojaId = item.hoja_id;
    const tempId = item._key && String(item._key).startsWith('tmp-') ? item._key : (String(item.id).startsWith('tmp-') ? item.id : null);
    const prevTimer = timersTextoRef.current.get(item.id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      timersTextoRef.current.delete(item.id);
    }
    if (enfocarAnteriorId) {
      focoPendienteRef.current = { id: enfocarAnteriorId, pos: 'fin' };
    }
    setItems((prev) => {
      const prox = prev.filter((it) => it.id !== item.id);
      sincronizarConteosSidebar(hojaId, prox);
      return prox;
    });

    const realId = await resolverIdReal(item.id);
    canalHojaRef.current?.enviar('item_borrado', { itemId: realId || item.id, tempId });
    if (!realId) return;
    setGuardando(true);
    try {
      await borrarItemNota(realId);
      canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId });
      alCambiar?.();
    } catch (e) {
      setError(e.message || 'No se pudo borrar la línea.');
      cargarHoja(hojaId);
    } finally {
      setGuardando(false);
    }
  }, [resolverIdReal, sincronizarConteosSidebar, alCambiar, cargarHoja]);

  const itemsVisibles = useMemo(() => {
    const q = busqHoja.trim().toLowerCase();
    return [...items]
      .sort((a, b) => {
        const ha = a.hecha ? 1 : 0;
        const hb = b.hecha ? 1 : 0;
        if (ha !== hb) return ha - hb;
        if (ha === 1) {
          const tb = new Date(b.hecha_en || b.updated_at || b.created_at || 0).getTime();
          const ta = new Date(a.hecha_en || a.updated_at || a.created_at || 0).getTime();
          if (tb !== ta) return tb - ta;
        }
        return (Number(a.orden) - Number(b.orden))
          || (new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
      })
      .filter((it) => {
        if (filtro === 'pendientes' && it.hecha) return false;
        if (filtro === 'listos' && !it.hecha) return false;
        if (q && !it.texto.toLowerCase().includes(q)) return false;
        return true;
      });
  }, [items, filtro, busqHoja]);

  const primerHechoIdx = useMemo(() => itemsVisibles.findIndex((it) => it.hecha), [itemsVisibles]);
  const hechosVisiblesCount = useMemo(() => itemsVisibles.filter((it) => it.hecha).length, [itemsVisibles]);

  const alTeclaLinea = useCallback((e, item, idxVisible) => {
    // Enter sin Shift -> crea automáticamente un nuevo cuadrito de checklist debajo y enfoca
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const val = e.currentTarget.value;
      const start = e.currentTarget.selectionStart ?? val.length;
      const end = e.currentTarget.selectionEnd ?? val.length;
      const antes = val.slice(0, start);
      const despues = val.slice(end);
      if (despues.length > 0) {
        cambiarTexto(item, antes);
        guardarTextoInmediato(item, antes);
      } else {
        guardarTextoInmediato(item, val);
      }
      // Si el filtro estaba en «Listos», volver a «Todos» para que la nueva línea vacía se vea al instante
      if (filtro === 'listos') setFiltro('todos');
      crearLinea({ despuesDeId: item.id, textoInicial: despues, enfocar: true });
      return;
    }

    // Backspace en línea vacía -> elimina esta línea y vuelve a la anterior
    if (e.key === 'Backspace' && e.currentTarget.value === '' && items.length > 1) {
      e.preventDefault();
      const anterior = itemsVisibles[idxVisible - 1] ?? itemsVisibles[idxVisible + 1];
      eliminarLinea(item, anterior ? (anterior._key || anterior.id) : null);
      return;
    }

    // Flecha arriba / abajo para moverse como bloc de notas
    if (e.key === 'ArrowUp' && idxVisible > 0 && e.currentTarget.selectionStart === 0) {
      const ant = itemsVisibles[idxVisible - 1];
      const el = inputsRef.current.get(ant._key || ant.id);
      if (el) {
        e.preventDefault();
        el.focus();
        try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* noop */ }
      }
    } else if (e.key === 'ArrowDown' && idxVisible < itemsVisibles.length - 1
      && e.currentTarget.selectionStart === e.currentTarget.value.length) {
      const sig = itemsVisibles[idxVisible + 1];
      const el = inputsRef.current.get(sig._key || sig.id);
      if (el) {
        e.preventDefault();
        el.focus();
        try { el.setSelectionRange(0, 0); } catch { /* noop */ }
      }
    }
  }, [items.length, itemsVisibles, filtro, cambiarTexto, guardarTextoInmediato, crearLinea, eliminarLinea]);

  // Pegar múltiples líneas separadas por salto de línea -> convierte cada línea en su propio cuadrito de checklist
  const alPegarLinea = useCallback(async (e, item) => {
    const txt = e.clipboardData?.getData('text/plain') ?? '';
    if (!txt.includes('\n')) return;
    const lineas = txt
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:[-*•▪☐☑✅]\s*|\[\s*[xX ]?\s*\]\s*|\d+[.)]\s*)/, '').trim())
      .filter(Boolean);
    if (lineas.length <= 1) return;
    e.preventDefault();
    const primera = item.texto.trim() ? `${item.texto.trim()} ${lineas[0]}` : lineas[0];
    cambiarTexto(item, primera);
    guardarTextoInmediato(item, primera);
    setGuardando(true);
    try {
      const nuevos = await crearItemsLoteNota({ hojaId: item.hoja_id, textos: lineas.slice(1), origen: 'manual' });
      setItems((prev) => {
        const prox = [...prev, ...nuevos].sort((a, b) => Number(a.orden) - Number(b.orden));
        sincronizarConteosSidebar(item.hoja_id, prox);
        return prox;
      });
      if (nuevos?.length) {
        canalHojaRef.current?.enviar('items_lote', { items: nuevos });
        canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId: item.hoja_id });
      }
      alCambiar?.();
    } catch (err) {
      setError(err.message || 'No se pudieron pegar las líneas.');
    } finally {
      setGuardando(false);
    }
  }, [cambiarTexto, guardarTextoInmediato, sincronizarConteosSidebar, alCambiar]);

  // ── Edición inline del título de la hoja ───────────────────────────────────────────────────────────────────
  const editarTituloInline = (nuevoTitulo) => {
    if (!hoja) return;
    setHoja((h) => ({ ...h, titulo: nuevoTitulo }));
    setHojas((prev) => prev.map((h) => (h.id === hoja.id ? { ...h, titulo: nuevoTitulo } : h)));
    emitirTypingTitulo(nuevoTitulo);
    if (tituloTimerRef.current) clearTimeout(tituloTimerRef.current);
    tituloTimerRef.current = setTimeout(async () => {
      const limpio = nuevoTitulo.trim();
      if (!limpio) return;
      try {
        const act = await guardarHojaNota(hoja.id, { titulo: limpio });
        if (act) {
          canalHojaRef.current?.enviar('hoja_actualizada', { hoja: act });
          canalGlobalRef.current?.enviar('hoja_actualizada', { hojaId: hoja.id });
        }
      } catch { /* noop */ }
    }, 500);
  };

  // ── Compartir / Copiar enlace público ──────────────────────────────────────────────────────────────────────
  const copiarEnlace = async () => {
    if (!hoja?.token_publico) return;
    const url = urlPublicaNota(hoja.token_publico);
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2200);
    } catch {
      setCompartirAbierto(true);
    }
  };

  const alternarCompartida = async (valor) => {
    if (!hoja) return;
    setHoja((h) => ({ ...h, compartida: valor }));
    try {
      await guardarHojaNota(hoja.id, { titulo: hoja.titulo, compartida: valor });
      setHojas((prev) => prev.map((h) => (h.id === hoja.id ? { ...h, compartida: valor } : h)));
    } catch (e) {
      setError(e.message || 'No se pudo actualizar el enlace.');
    }
  };

  const regenerarEnlace = async () => {
    if (!hoja) return;
    if (!window.confirm('¿Generar un enlace nuevo? El enlace anterior dejará de funcionar para el cliente.')) return;
    try {
      const nuevoTok = await regenerarTokenNota(hoja.id);
      setHoja((h) => ({ ...h, token_publico: nuevoTok }));
      setHojas((prev) => prev.map((h) => (h.id === hoja.id ? { ...h, token_publico: nuevoTok } : h)));
    } catch (e) {
      setError(e.message || 'No se pudo regenerar el enlace.');
    }
  };

  // ── Crear / editar / archivar / borrar hoja ────────────────────────────────────────────────────────────────
  const guardarModalHoja = async (datos) => {
    const editando = modalHoja?.modo === 'editar' ? modalHoja.hoja : null;
    const res = await guardarHojaNota(editando?.id ?? null, datos);
    if (!editando) {
      // Crear primera línea vacía lista para escribir de una vez
      const primerItem = await crearItemNota({ hojaId: res.id, texto: '', orden: 1000, origen: 'manual' });
      await cargarLista(false);
      setActivaId(res.id);
      setHoja(res);
      setItems([primerItem]);
      setMovilDetalle(true);
      focoPendienteRef.current = { id: primerItem.id, pos: 'fin' };
      canalGlobalRef.current?.enviar('hoja_creada', { hojaId: res.id });
    } else {
      setHoja(res);
      await cargarLista(true);
      canalHojaRef.current?.enviar('hoja_actualizada', { hoja: res });
      canalGlobalRef.current?.enviar('hoja_actualizada', { hojaId: res.id });
    }
    setModalHoja(null);
    alCambiar?.();
  };

  const archivarOBorrarHoja = async (modo) => {
    if (!hoja) return;
    if (modo === 'archivar') {
      const prox = !hoja.archivada;
      await guardarHojaNota(hoja.id, { titulo: hoja.titulo, archivada: prox });
      await cargarLista(false);
      canalGlobalRef.current?.enviar('hoja_actualizada', { hojaId: hoja.id });
      setModalHoja(null);
      alCambiar?.();
      return;
    }
    if (!window.confirm(`¿Borrar definitivamente la hoja «${hoja.titulo}» y todos sus pendientes?`)) return;
    const borradaId = hoja.id;
    await borrarHojaNota(borradaId);
    canalGlobalRef.current?.enviar('hoja_borrada', { hojaId: borradaId });
    setModalHoja(null);
    setMovilDetalle(false);
    await cargarLista(false);
    alCambiar?.();
  };

  // ── Agregar ítems extraídos con IA Groq ────────────────────────────────────────────────────────────────────
  const agregarDesdeIA = async (textos) => {
    if (!hoja || !textos.length) return;
    setGuardando(true);
    try {
      const nuevos = await crearItemsLoteNota({ hojaId: hoja.id, textos, origen: 'ia' });
      let vaciaBorradaId = null;
      setItems((prev) => {
        // Quitar línea vacía solitaria si la hoja estaba recién creada
        const sinVacia = prev.length === 1 && !prev[0].texto.trim() ? [] : prev;
        if (prev.length === 1 && !prev[0].texto.trim() && !String(prev[0].id).startsWith('tmp-')) {
          vaciaBorradaId = prev[0].id;
          borrarItemNota(prev[0].id).catch(() => {});
        }
        const prox = [...sinVacia, ...nuevos].sort((a, b) => Number(a.orden) - Number(b.orden));
        sincronizarConteosSidebar(hoja.id, prox);
        return prox;
      });
      if (vaciaBorradaId) {
        canalHojaRef.current?.enviar('item_borrado', { itemId: vaciaBorradaId });
      }
      if (nuevos?.length) {
        canalHojaRef.current?.enviar('items_lote', { items: nuevos });
        canalGlobalRef.current?.enviar('hoja_items_cambiados', { hojaId: hoja.id });
      }
      setFiltro('todos');
      setModalIA(null);
      alCambiar?.();
    } finally {
      setGuardando(false);
    }
  };

  // ── Datos derivados ────────────────────────────────────────────────────────────────────────────────────────
  const hojasFiltradas = useMemo(() => {
    const q = busqLista.trim().toLowerCase();
    return hojas.filter((h) => {
      if (!verArchivadas && h.archivada) return false;
      if (!q) return true;
      return (h.titulo || '').toLowerCase().includes(q) || (h.cliente || '').toLowerCase().includes(q);
    });
  }, [hojas, busqLista, verArchivadas]);

  const archivadasCount = useMemo(() => hojas.filter((h) => h.archivada).length, [hojas]);

  const statsHoja = useMemo(() => {
    const validos = items.filter((i) => i.texto.trim().length > 0);
    const hechos = validos.filter((i) => i.hecha).length;
    const pendientes = validos.length - hechos;
    const pct = validos.length ? Math.round((hechos / validos.length) * 100) : 0;
    return { total: validos.length, hechos, pendientes, pct };
  }, [items]);

  const existentesPendientes = useMemo(
    () => items.filter((i) => !i.hecha && i.texto.trim().length > 0).map((i) => i.texto.trim()),
    [items],
  );

  const otrosConectados = useMemo(
    () => conectados.filter((c) => c.sessionId !== sessionIdRef.current),
    [conectados],
  );

  return (
    <section className="np-wrap">
      <header className="np-head">
        <div className="np-head__izq">
          <h1><FiCheckSquare aria-hidden="true" /> Notas Pendientes</h1>
          <p>Bloc de notas infinito por cliente: escribe y pulsa Enter para crear cada checklist, o extráelos de una reunión con IA Groq.</p>
        </div>
        <div className="np-head__acc">
          <button type="button" className="ld-btn ld-btn--primario" onClick={() => setModalHoja({ modo: 'crear' })}>
            <FiPlus aria-hidden="true" /> Nueva hoja de cliente
          </button>
        </div>
      </header>

      {error && (
        <p className="ld-error" role="alert">
          {error}
          <button type="button" className="pn-ico pn-ico--chico" style={{ marginLeft: 'auto' }} onClick={() => setError('')} aria-label="Cerrar error">
            <FiX aria-hidden="true" />
          </button>
        </p>
      )}

      <div className={`np-layout${movilDetalle ? ' is-detalle' : ''}`}>
        {/* ── Sidebar de hojas de clientes ── */}
        <aside className="np-lista-panel" aria-label="Hojas de clientes">
          <div className="np-buscar">
            <FiSearch aria-hidden="true" />
            <input
              type="search"
              placeholder="Buscar cliente u hoja…"
              value={busqLista}
              onChange={(e) => setBusqLista(e.target.value)}
            />
          </div>

          <div className="np-hojas">
            {cargandoLista ? (
              <p className="np-vacio">Cargando hojas…</p>
            ) : !hojasFiltradas.length ? (
              <div className="np-vacio">
                <b>Todavía no hay hojas</b>
                <span>Crea una hoja infinita para tu primer cliente y empieza a anotar pendientes.</span>
                <button type="button" className="ld-btn ld-btn--primario" onClick={() => setModalHoja({ modo: 'crear' })}>
                  <FiPlus aria-hidden="true" /> Crear primera hoja
                </button>
              </div>
            ) : hojasFiltradas.map((h) => {
              const pct = h.total_items ? Math.round((h.hechos / h.total_items) * 100) : 0;
              const todoListo = h.total_items > 0 && h.pendientes === 0;
              return (
                <button
                  key={h.id}
                  type="button"
                  className={`np-hoja-card${h.id === activaId ? ' is-activa' : ''}`}
                  onClick={() => { setActivaId(h.id); setMovilDetalle(true); }}
                >
                  <div className="np-hoja-card__top">
                    <span className="np-hoja-card__dot" style={{ background: h.color || '#2E37FF' }} aria-hidden="true" />
                    <span className="np-hoja-card__titulo">{h.titulo}</span>
                  </div>
                  {h.cliente && <span className="np-hoja-card__sub">{h.cliente}</span>}
                  <div className="np-hoja-card__meta">
                    <span className={`np-hoja-card__pill${todoListo ? ' is-todo-listo' : ''}`}>
                      {todoListo ? 'Todo listo' : `${h.pendientes ?? 0} pendientes`}
                    </span>
                    <span>{h.hechos ?? 0}/{h.total_items ?? 0}</span>
                  </div>
                  <div className="np-hoja-card__barra">
                    <i style={{ width: `${pct}%`, background: todoListo ? '#16a34a' : (h.color || '#2E37FF') }} />
                  </div>
                </button>
              );
            })}
          </div>

          {archivadasCount > 0 && (
            <button type="button" className="np-ver-arch" onClick={() => setVerArchivadas((v) => !v)}>
              {verArchivadas ? 'Ocultar archivadas' : `Ver archivadas (${archivadasCount})`}
            </button>
          )}
        </aside>

        {/* ── Hoja infinita activa ── */}
        <article className="np-hoja">
          {!hoja ? (
            <div className="np-vacio" style={{ margin: 'auto' }}>
              <b>Selecciona o crea una hoja de cliente</b>
              <span>Cada cliente tiene su propia hoja infinita con checklist automático y enlace para compartir.</span>
              <button type="button" className="ld-btn ld-btn--primario" onClick={() => setModalHoja({ modo: 'crear' })}>
                <FiPlus aria-hidden="true" /> Nueva hoja de cliente
              </button>
            </div>
          ) : (
            <>
              <div className="np-hoja__barra-color" style={{ background: hoja.color || '#2E37FF' }} />

              <header className="np-hoja__cab">
                <div className="np-hoja__top">
                  <div className="np-hoja__titulos">
                    <button type="button" className="np-hoja__volver" onClick={() => setMovilDetalle(false)}>
                      <FiArrowLeft aria-hidden="true" /> Todas las hojas
                    </button>
                    <input
                      type="text"
                      className="np-hoja__titulo-in"
                      value={hoja.titulo}
                      onFocus={() => { focoTituloRef.current = true; }}
                      onBlur={() => { focoTituloRef.current = false; }}
                      onChange={(e) => editarTituloInline(e.target.value)}
                      aria-label="Título de la hoja"
                    />
                    <div className="np-hoja__cliente-row">
                      {hoja.cliente && <span>{hoja.cliente}</span>}
                      {hoja.descripcion && <span>· {hoja.descripcion}</span>}
                      <span className={`np-hoja__estado-sync${guardando ? ' is-guardando' : ''}`}>
                        {guardando ? 'Guardando…' : 'Guardado en la nube'}
                      </span>
                      <span
                        className={`np-vivo-pill is-${estadoVivo}`}
                        title={
                          otrosConectados.length
                            ? `Viendo esta hoja ahora: ${otrosConectados.map((c) => c.nombre).join(', ')}`
                            : 'Sincronización automática en tiempo real'
                        }
                      >
                        <i aria-hidden="true" />
                        {estadoVivo === 'conectado'
                          ? (otrosConectados.length > 0
                              ? `En vivo · ${otrosConectados.length + 1} conectados`
                              : 'En vivo')
                          : estadoVivo === 'reconectando'
                            ? 'Reconectando…'
                            : 'Conectando…'}
                      </span>
                      {tituloRemoto && (
                        <span className="np-escribiendo-badge" style={{ '--np-who': tituloRemoto.color }}>
                          <i aria-hidden="true" /> {tituloRemoto.nombre} editando título…
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="np-hoja__acciones">
                    <button type="button" className="np-btn-voz" onClick={() => setModalIA({ iniciarVoz: true })}
                      title="Hablar por micrófono para que Groq IA transcriba y saque el checklist automáticamente">
                      <FiMic aria-hidden="true" /> Dictar con IA
                    </button>
                    <button type="button" className="np-btn-ia" onClick={() => setModalIA({ iniciarVoz: false })}
                      title="Pegar notas, subir audio o dictar y extraer checklist con Groq IA">
                      <FiZap aria-hidden="true" /> Extraer con IA
                    </button>
                    <button
                      type="button"
                      className={`np-btn-compartir${copiado ? ' is-ok' : ''}`}
                      onClick={() => setCompartirAbierto((v) => !v)}
                    >
                      {copiado ? <FiCheck aria-hidden="true" /> : <FiShare2 aria-hidden="true" />}
                      {copiado ? 'Enlace copiado' : 'Compartir'}
                    </button>
                    <button
                      type="button"
                      className="np-btn-compartir"
                      onClick={() => setModalHoja({ modo: 'editar', hoja })}
                      aria-label="Editar hoja"
                      title="Editar detalles o archivar hoja"
                    >
                      <FiEdit2 aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {compartirAbierto && (
                  <div className="np-share-bar">
                    <div className="np-share-bar__url">
                      <FiLink2 aria-hidden="true" />
                      <code>{urlPublicaNota(hoja.token_publico)}</code>
                    </div>
                    <div className="np-share-bar__ctrl">
                      <label className="np-toggle">
                        <input
                          type="checkbox"
                          checked={hoja.compartida !== false}
                          onChange={(e) => alternarCompartida(e.target.checked)}
                        />
                        Visible al cliente
                      </label>
                      <button type="button" className="ld-btn ld-btn--primario" onClick={copiarEnlace}>
                        <FiCopy aria-hidden="true" /> {copiado ? 'Copiado' : 'Copiar link'}
                      </button>
                      <a
                        className="ld-btn"
                        href={urlPublicaNota(hoja.token_publico)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <FiExternalLink aria-hidden="true" /> Ver
                      </a>
                      <button type="button" className="ld-btn" onClick={regenerarEnlace} title="Revocar link viejo y generar uno nuevo">
                        <FiRefreshCw aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="np-progreso-row">
                  <div className="np-progreso">
                    <div className="np-progreso__track">
                      <div className="np-progreso__fill" style={{ width: `${statsHoja.pct}%` }} />
                    </div>
                    <span className="np-progreso__txt">
                      <b>{statsHoja.pendientes}</b> pendientes · <b>{statsHoja.hechos}</b> listos ({statsHoja.pct} %)
                    </span>
                  </div>

                  <div className="np-filtros">
                    <button type="button" className={`np-chip${filtro === 'todos' ? ' is-activo' : ''}`} onClick={() => setFiltro('todos')}>
                      Todos ({statsHoja.total})
                    </button>
                    <button type="button" className={`np-chip${filtro === 'pendientes' ? ' is-activo' : ''}`} onClick={() => setFiltro('pendientes')}>
                      Pendientes ({statsHoja.pendientes})
                    </button>
                    <button type="button" className={`np-chip${filtro === 'listos' ? ' is-activo' : ''}`} onClick={() => setFiltro('listos')}>
                      Listos ({statsHoja.hechos})
                    </button>
                    <div className="np-buscar-hoja">
                      <FiSearch aria-hidden="true" />
                      <input
                        type="search"
                        placeholder="Filtrar…"
                        value={busqHoja}
                        onChange={(e) => setBusqHoja(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </header>

              {/* ── Bloc de Notas Infinito ── */}
              <div className="np-papel">
                <div className="np-pista-enter">
                  <span>Escribe cualquier pendiente y pulsa <kbd>Enter</kbd> para crear el siguiente cuadrito de checklist al instante.</span>
                </div>

                {cargandoHoja ? (
                  <p className="np-vacio">Abriendo hoja…</p>
                ) : (
                  <div className="np-lista-items">
                    {itemsVisibles.map((item, idx) => {
                      const rowKey = item._key || item.id;
                      const mostrarSeparadorHistorial = filtro === 'todos' && idx === primerHechoIdx;
                      const quienEscribe = remotosEscribiendo[item.id] || remotosEscribiendo[rowKey] || null;
                      return (
                        <div key={rowKey} className="np-fila-wrap">
                          {mostrarSeparadorHistorial && (
                            <>
                              <button
                                type="button"
                                className="np-agregar-fin np-agregar-fin--inline"
                                onClick={() => crearLinea({ enfocar: true })}
                              >
                                <FiPlus aria-hidden="true" /> Agregar nueva línea de checklist
                              </button>
                              <div className="np-historial-sep">
                                <span>Completadas · Historial ({hechosVisiblesCount})</span>
                              </div>
                            </>
                          )}
                          <div
                            className={`np-fila${item.hecha ? ' is-hecha' : ''}${quienEscribe ? ' is-remoto-escribiendo' : ''}`}
                            style={quienEscribe ? { '--np-who': quienEscribe.color } : undefined}
                          >
                            <button
                              type="button"
                              className={`np-check${item.hecha ? ' is-hecha' : ''}`}
                              onClick={() => alternarCheck(item)}
                              aria-label={item.hecha ? 'Marcar como pendiente' : 'Marcar como listo'}
                              aria-pressed={item.hecha}
                            >
                              {item.hecha && <FiCheck aria-hidden="true" />}
                            </button>

                            <div className="np-fila__cuerpo">
                              <textarea
                                ref={(el) => {
                                  if (el) {
                                    inputsRef.current.set(rowKey, el);
                                    autoAltura(el);
                                  } else {
                                    inputsRef.current.delete(rowKey);
                                  }
                                }}
                                rows={1}
                                className="np-linea-in"
                                value={item.texto}
                                placeholder="Ej. Cambiar el color del botón de pago…"
                                onFocus={() => { focoItemIdRef.current = item.id; }}
                                onBlur={() => {
                                  if (focoItemIdRef.current === item.id || focoItemIdRef.current === rowKey) {
                                    focoItemIdRef.current = null;
                                  }
                                  emitirTypingStop(item);
                                }}
                                onChange={(e) => {
                                  autoAltura(e.currentTarget);
                                  cambiarTexto(item, e.currentTarget.value);
                                }}
                                onKeyDown={(e) => alTeclaLinea(e, item, idx)}
                                onPaste={(e) => alPegarLinea(e, item)}
                              />
                              {(item.created_at || item.origen === 'ia' || item.hecha || quienEscribe) && (
                                <div className="np-fila__meta">
                                  {quienEscribe && (
                                    <span className="np-escribiendo-badge" style={{ '--np-who': quienEscribe.color }}>
                                      <i aria-hidden="true" /> {quienEscribe.nombre} escribiendo…
                                    </span>
                                  )}
                                  {item.origen === 'ia' && <span className="np-tag-ia"><FiZap aria-hidden="true" /> IA</span>}
                                  {item.created_at && (
                                    <span className="np-fila__fecha" title={`Registrada el ${fmtFechaRegistro(item.created_at)}`}>
                                      <FiCalendar aria-hidden="true" /> {fmtFechaRegistro(item.created_at)}
                                    </span>
                                  )}
                                  {item.hecha && (
                                    <span className="np-fila__hecha">
                                      · Listo{item.hecha_por_nombre ? ` (${item.hecha_por_nombre})` : ''}{item.hecha_en ? ` · ${fmtFechaRegistro(item.hecha_en)}` : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="np-fila__acc">
                              <button
                                type="button"
                                className="np-fila__del"
                                onClick={() => eliminarLinea(item)}
                                aria-label="Eliminar línea"
                                title="Eliminar línea"
                              >
                                <FiTrash2 aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {!itemsVisibles.length && (
                      <div className="np-vacio">
                        <b>{busqHoja || filtro !== 'todos' ? 'No hay pendientes con ese filtro.' : 'Esta hoja está lista para tu primera reunión.'}</b>
                        {filtro === 'todos' && !busqHoja && (
                          <span>Agrega una línea abajo o pega las notas de tu reunión con el botón «Extraer con IA».</span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!(filtro === 'todos' && primerHechoIdx !== -1) && (
                  <button
                    type="button"
                    className="np-agregar-fin"
                    onClick={() => {
                      if (filtro === 'listos') setFiltro('todos');
                      crearLinea({ enfocar: true });
                    }}
                  >
                    <FiPlus aria-hidden="true" /> Agregar nueva línea de checklist
                  </button>
                )}
              </div>
            </>
          )}
        </article>
      </div>

      {modalHoja && (
        <ModalHoja
          modo={modalHoja.modo}
          inicial={modalHoja.hoja}
          cerrar={() => setModalHoja(null)}
          alGuardar={guardarModalHoja}
          alArchivar={() => archivarOBorrarHoja('archivar')}
          alBorrar={() => archivarOBorrarHoja('borrar')}
        />
      )}

      {modalIA && hoja && (
        <ModalExtraerIA
          hoja={hoja}
          existentes={existentesPendientes}
          iniciarVoz={Boolean(modalIA.iniciarVoz)}
          cerrar={() => setModalIA(null)}
          alAgregar={agregarDesdeIA}
        />
      )}
    </section>
  );
}

// ── Modal Crear / Editar hoja de cliente ─────────────────────────────────────────────────────────────────────
function ModalHoja({ modo, inicial, cerrar, alGuardar, alArchivar, alBorrar }) {
  const [titulo, setTitulo] = useState(inicial?.titulo ?? '');
  const [cliente, setCliente] = useState(inicial?.cliente ?? '');
  const [descripcion, setDescripcion] = useState(inicial?.descripcion ?? '');
  const [color, setColor] = useState(inicial?.color ?? '#2E37FF');
  const [compartida, setCompartida] = useState(inicial?.compartida !== false);
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState('');

  const enviar = async (e) => {
    e.preventDefault();
    if (!titulo.trim()) { setErr('Escribe el nombre del cliente o proyecto.'); return; }
    setEnviando(true);
    setErr('');
    try {
      await alGuardar({
        titulo: titulo.trim(),
        cliente: cliente.trim(),
        descripcion: descripcion.trim(),
        color,
        compartida,
      });
    } catch (er) {
      setErr(er.message || 'No se pudo guardar.');
      setEnviando(false);
    }
  };

  return (
    <div className="np-velo" role="dialog" aria-modal="true" onClick={cerrar}>
      <form className="np-modal" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="np-modal__cab">
          <h2>{modo === 'crear' ? 'Nueva hoja infinita de cliente' : 'Editar hoja'}</h2>
          <button type="button" className="pn-ico pn-ico--chico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="np-modal__cuerpo">
          {err && <p className="ld-error">{err}</p>}
          <div className="np-campo">
            <label htmlFor="np-titulo">Proyecto o nombre de la hoja *</label>
            <input id="np-titulo" type="text" required autoFocus placeholder="Ej. Set Point Beach Club · App"
              value={titulo} onChange={(e) => setTitulo(e.target.value)} />
          </div>
          <div className="np-campo">
            <label htmlFor="np-cli">Cliente / Contacto (opcional)</label>
            <input id="np-cli" type="text" placeholder="Ej. Víctor Giraldo"
              value={cliente} onChange={(e) => setCliente(e.target.value)} />
          </div>
          <div className="np-campo">
            <label htmlFor="np-desc">Descripción corta (opcional, visible al cliente)</label>
            <textarea id="np-desc" rows={2} placeholder="Lista continua de ajustes, mejoras y entregables acordados en reuniones."
              value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
          </div>
          <div className="np-campo">
            <label>Color de etiqueta</label>
            <div className="np-colores">
              {COLORES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`np-color-dot${color === c ? ' is-sel' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
          </div>
          <label className="np-toggle">
            <input type="checkbox" checked={compartida} onChange={(e) => setCompartida(e.target.checked)} />
            Activar enlace compartible para el cliente (/notas/…)
          </label>
        </div>

        <div className="np-modal__pie">
          {modo === 'editar' && (
            <>
              <button type="button" className="ld-btn" onClick={alArchivar} style={{ marginRight: 'auto' }}>
                <FiArchive aria-hidden="true" /> {inicial?.archivada ? 'Restaurar' : 'Archivar'}
              </button>
              <button type="button" className="ld-btn" onClick={alBorrar} style={{ color: '#dc2626' }}>
                <FiTrash2 aria-hidden="true" /> Borrar
              </button>
            </>
          )}
          <button type="button" className="ld-btn" onClick={cerrar}>Cancelar</button>
          <button type="submit" className="ld-btn ld-btn--primario" disabled={enviando}>
            {enviando ? 'Guardando…' : modo === 'crear' ? 'Crear hoja' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </div>
  );
}

const fmtSegundos = (s) => {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

const BARRAS_VACIAS = new Array(18).fill(0.08);

// ── Modal Extraer Checklist desde Reunión o Voz con IA (WAV 16kHz + Groq Whisper Large v3 + gpt-oss-120b) ──
function ModalExtraerIA({ hoja, existentes, iniciarVoz = false, cerrar, alAgregar }) {
  const [texto, setTexto] = useState('');
  const [analizando, setAnalizando] = useState(false);
  const [estadoIA, setEstadoIA] = useState('');
  const [insertando, setInsertando] = useState(false);
  const [resumen, setResumen] = useState('');
  const [propuestos, setPropuestos] = useState([]); // [{ id, texto, incluir }]
  const [err, setErr] = useState('');

  // Estado del grabador WAV 16 kHz mono con ondas en vivo y selector de micrófono
  const [grabando, setGrabando] = useState(false);
  const [pausado, setPausado] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [barras, setBarras] = useState(BARRAS_VACIAS);
  const [sinSonido, setSinSonido] = useState(false);
  const [microfonos, setMicrofonos] = useState([]);
  const [micId, setMicId] = useState(() => micGuardado());
  const [micActivoNombre, setMicActivoNombre] = useState('');
  const [ultimoAudio, setUltimoAudio] = useState(null); // { blob, url, nombreArchivo, duracionSeg }

  const grabadorRef = useRef(null);
  const timerGrabRef = useRef(null);
  const pausadoRef = useRef(false);
  const inputAudioRef = useRef(null);
  const textoRef = useRef(texto);
  const ultimoUrlRef = useRef(null);

  useEffect(() => { textoRef.current = texto; }, [texto]);
  useEffect(() => { pausadoRef.current = pausado; }, [pausado]);

  const refrescarMicrofonos = useCallback(async () => {
    const lista = await listarMicrofonos();
    setMicrofonos(lista);
  }, []);

  useEffect(() => { refrescarMicrofonos(); }, [refrescarMicrofonos]);

  const limpiarTimer = useCallback(() => {
    if (timerGrabRef.current) {
      clearInterval(timerGrabRef.current);
      timerGrabRef.current = null;
    }
  }, []);

  // Limpiar micrófono y object URL al cerrar el modal
  useEffect(() => () => {
    limpiarTimer();
    try { grabadorRef.current?.cancelar(); } catch { /* noop */ }
    grabadorRef.current = null;
    if (ultimoUrlRef.current) {
      try { URL.revokeObjectURL(ultimoUrlRef.current); } catch { /* noop */ }
      ultimoUrlRef.current = null;
    }
  }, [limpiarTimer]);

  const guardarAudioLocal = useCallback((info) => {
    if (ultimoUrlRef.current && ultimoUrlRef.current !== info.url) {
      try { URL.revokeObjectURL(ultimoUrlRef.current); } catch { /* noop */ }
    }
    ultimoUrlRef.current = info.url;
    setUltimoAudio(info);
  }, []);

  const procesarAudio = useCallback(async (blob, nombreArchivo) => {
    setAnalizando(true);
    setEstadoIA('Transcribiendo con Whisper Large v3 y analizando tareas…');
    setErr('');
    try {
      const r = await extraerChecklistDeAudioConIA({
        audioBlob: blob,
        nombreArchivo,
        textoPrevio: textoRef.current,
        hojaTitulo: hoja.titulo,
        cliente: hoja.cliente || '',
        existentes,
      });
      if (r.transcripcion) {
        setTexto((prev) => (prev.trim() ? `${prev.trim()}\n\n${r.transcripcion}` : r.transcripcion));
      }
      setResumen(r.resumen || '');
      setPropuestos((r.items ?? []).map((t, idx) => ({ id: `ia-${idx}-${Date.now()}`, texto: t, incluir: true })));
    } catch (e) {
      setErr(e.message || 'No se pudo procesar el audio con IA. Tu grabación sigue guardada arriba: puedes pulsar «Reintentar».');
    } finally {
      setAnalizando(false);
      setEstadoIA('');
    }
  }, [hoja.titulo, hoja.cliente, existentes]);

  const iniciarGrabacion = useCallback(async (deviceIdOverride) => {
    setErr('');
    setSinSonido(false);
    const idUsar = deviceIdOverride !== undefined ? deviceIdOverride : micId;
    try {
      const grab = await crearGrabadorVoz({
        deviceId: idUsar,
        onNivel: ({ barras: b, picoGlobal }) => {
          setBarras(b);
          if (picoGlobal >= 0.012) setSinSonido(false);
        },
      });
      grabadorRef.current = grab;
      setMicActivoNombre(grab.etiquetaMicrofono);
      setSegundos(0);
      setPausado(false);
      setGrabando(true);
      refrescarMicrofonos();

      let ticks = 0;
      let vioSonido = false;
      timerGrabRef.current = setInterval(() => {
        if (pausadoRef.current) return;
        ticks += 1;
        setSegundos(ticks);
        if (ticks >= 3 && !vioSonido) {
          setBarras((actual) => {
            const maxB = Math.max(...actual);
            if (maxB > 0.14) vioSonido = true;
            else setSinSonido(true);
            return actual;
          });
        }
      }, 1000);
    } catch (e) {
      limpiarTimer();
      setGrabando(false);
      if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
        setErr('Permiso de micrófono denegado. Habilítalo en tu navegador o usa «Subir audio».');
      } else {
        setErr(e?.message || 'No se pudo abrir el micrófono. Revisa que no esté ocupado por otra app.');
      }
    }
  }, [micId, refrescarMicrofonos, limpiarTimer]);

  const alternarPausa = () => {
    const g = grabadorRef.current;
    if (!g) return;
    if (g.estaPausado()) {
      g.reanudar();
      setPausado(false);
    } else {
      g.pausar();
      setPausado(true);
    }
  };

  const detenerYExtraer = async () => {
    const g = grabadorRef.current;
    grabadorRef.current = null;
    limpiarTimer();
    setGrabando(false);
    setPausado(false);
    setBarras(BARRAS_VACIAS);
    setSinSonido(false);
    if (!g) return;
    try {
      const audio = await g.detener();
      guardarAudioLocal(audio);
      await procesarAudio(audio.blob, audio.nombreArchivo);
    } catch (e) {
      setErr(e?.message || 'No se pudo finalizar la grabación.');
    }
  };

  const cancelarGrabacion = async () => {
    const g = grabadorRef.current;
    grabadorRef.current = null;
    limpiarTimer();
    setGrabando(false);
    setPausado(false);
    setBarras(BARRAS_VACIAS);
    setSinSonido(false);
    if (g) await g.cancelar();
  };

  const cambiarMicrofono = async (nuevoId) => {
    setMicId(nuevoId);
    guardarMic(nuevoId);
    if (grabando) {
      await cancelarGrabacion();
      await iniciarGrabacion(nuevoId);
    }
  };

  // Si abrió desde el botón «Dictar con IA», arrancar micrófono automáticamente
  const autoInicioRef = useRef(false);
  useEffect(() => {
    if (iniciarVoz && !autoInicioRef.current) {
      autoInicioRef.current = true;
      iniciarGrabacion();
    }
  }, [iniciarVoz, iniciarGrabacion]);

  const alSubirArchivoAudio = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    guardarAudioLocal({ blob: file, url, nombreArchivo: file.name || 'nota-voz.ogg', duracionSeg: null });
    procesarAudio(file, file.name || 'nota-voz.ogg');
  };

  const analizar = async () => {
    if (texto.trim().length < 6) {
      setErr('Dicta un audio o pega las notas de la reunión primero.');
      return;
    }
    setAnalizando(true);
    setEstadoIA('Analizando a fondo con Groq IA…');
    setErr('');
    try {
      const r = await extraerChecklistConIA({
        texto: texto.trim(),
        hojaTitulo: hoja.titulo,
        cliente: hoja.cliente || '',
        existentes,
      });
      setResumen(r.resumen || '');
      setPropuestos((r.items ?? []).map((t, idx) => ({ id: `ia-${idx}-${Date.now()}`, texto: t, incluir: true })));
    } catch (e) {
      setErr(e.message || 'No se pudo analizar con IA.');
    } finally {
      setAnalizando(false);
      setEstadoIA('');
    }
  };

  const seleccionados = propuestos.filter((p) => p.incluir && p.texto.trim().length > 0);

  const confirmar = async () => {
    if (!seleccionados.length) return;
    setInsertando(true);
    setErr('');
    try {
      await alAgregar(seleccionados.map((s) => s.texto.trim()));
    } catch (e) {
      setErr(e.message || 'No se pudieron insertar los ítems.');
      setInsertando(false);
    }
  };

  const cerrarSeguro = () => {
    if (grabando) cancelarGrabacion();
    cerrar();
  };

  return (
    <div className="np-velo" role="dialog" aria-modal="true" onClick={cerrarSeguro}>
      <div className="np-modal" onClick={(e) => e.stopPropagation()}>
        <div className="np-modal__cab">
          <h2><FiZap aria-hidden="true" /> Extraer checklist con IA (Voz HD o Texto)</h2>
          <button type="button" className="pn-ico pn-ico--chico" onClick={cerrarSeguro} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="np-modal__cuerpo">
          {err && <p className="ld-error" role="alert">{err}</p>}

          {/* Barra profesional de dictado WAV 16 kHz + ondas en vivo + selector de micrófono + reproducción */}
          <div className={`np-voz-bar${grabando ? ' is-grabando' : ''}`}>
            <div className="np-voz-bar__top">
              <div className="np-voz-bar__info">
                {grabando ? (
                  <>
                    <span className={`np-voz-dot${pausado ? ' is-pausa' : ''}`} aria-hidden="true" />
                    <b>{pausado ? 'En pausa' : 'Escuchando en HD (16 kHz)…'}</b>
                    <span className="np-voz-tiempo">{fmtSegundos(segundos)}</span>
                  </>
                ) : (
                  <>
                    <FiMic aria-hidden="true" style={{ flex: 'none', fontSize: '1.05rem', color: 'var(--electric)' }} />
                    <span><b>Habla libremente</b> (aunque te corrijas a mitad de frase) o sube una nota de voz de WhatsApp.</span>
                  </>
                )}
              </div>

              <div className="np-voz-bar__btns">
                {grabando ? (
                  <>
                    <button type="button" className="ld-btn" onClick={alternarPausa}>
                      {pausado ? <><FiPlay aria-hidden="true" /> Seguir</> : <><FiPause aria-hidden="true" /> Pausar</>}
                    </button>
                    <button type="button" className="ld-btn" onClick={cancelarGrabacion}>Cancelar</button>
                    <button type="button" className="np-btn-voz is-grabando" onClick={detenerYExtraer}>
                      <FiSquare aria-hidden="true" /> Detener y analizar
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="np-btn-voz" disabled={analizando} onClick={() => iniciarGrabacion()}>
                      <FiMic aria-hidden="true" /> {ultimoAudio ? 'Dictar más' : 'Grabar con mi voz'}
                    </button>
                    <button type="button" className="np-btn-audio-up" disabled={analizando} onClick={() => inputAudioRef.current?.click()}>
                      <FiUpload aria-hidden="true" /> Subir audio
                    </button>
                    <input
                      ref={inputAudioRef}
                      type="file"
                      accept="audio/*,.ogg,.oga,.opus,.m4a,.mp3,.wav,.webm"
                      style={{ display: 'none' }}
                      onChange={alSubirArchivoAudio}
                    />
                  </>
                )}
              </div>
            </div>

            {grabando && (
              <>
                <div className="np-voz-ondas" aria-hidden="true">
                  {barras.map((h, i) => (
                    <i key={i} style={{ height: `${Math.round(h * 100)}%` }} />
                  ))}
                </div>
                {sinSonido && (
                  <p className="np-voz-aviso">
                    No detecto sonido todavía ({micActivoNombre}). Acércate al micrófono o cambia de entrada aquí abajo.
                  </p>
                )}
              </>
            )}

            {microfonos.length > 1 && (
              <div className="np-voz-mic-row">
                <span>Micrófono:</span>
                <select
                  className="np-voz-mic-sel"
                  value={micId}
                  onChange={(e) => cambiarMicrofono(e.target.value)}
                  disabled={analizando}
                >
                  <option value="">Predeterminado del sistema</option>
                  {microfonos.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>{m.label}</option>
                  ))}
                </select>
              </div>
            )}

            {!grabando && ultimoAudio && (
              <div className="np-voz-player">
                <audio controls src={ultimoAudio.url} preload="metadata" />
                <button
                  type="button"
                  className="ld-btn"
                  disabled={analizando}
                  onClick={() => procesarAudio(ultimoAudio.blob, ultimoAudio.nombreArchivo)}
                  title="Volver a transcribir y analizar este audio sin grabarlo de nuevo"
                >
                  <FiRefreshCw aria-hidden="true" /> Reintentar análisis
                </button>
              </div>
            )}
          </div>

          <div className="np-campo">
            <label htmlFor="np-ia-texto">Notas o transcripción de lo que dijiste ({hoja.titulo})</label>
            <textarea
              id="np-ia-texto"
              rows={propuestos.length ? 4 : 5}
              placeholder="Habla arriba con el micrófono o pega aquí el resumen / notas de la reunión…"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="np-btn-ia" disabled={analizando || grabando || texto.trim().length < 6} onClick={analizar}>
              <FiZap aria-hidden="true" /> {analizando ? (estadoIA || 'Analizando con Groq IA…') : propuestos.length ? 'Volver a analizar texto' : 'Sacar checklist del texto'}
            </button>
          </div>

          {propuestos.length > 0 && (
            <>
              {resumen && <div className="np-ia-resumen"><b>Resumen IA:</b> {resumen}</div>}
              <div className="np-campo">
                <label>Checklist detectado ({seleccionados.length} seleccionados · puedes editar o desmarcar cualquiera)</label>
                <div className="np-ia-lista">
                  {propuestos.map((p) => (
                    <div key={p.id} className="np-ia-item">
                      <input
                        type="checkbox"
                        checked={p.incluir}
                        onChange={(e) => setPropuestos((prev) => prev.map((x) => (x.id === p.id ? { ...x, incluir: e.target.checked } : x)))}
                      />
                      <textarea
                        rows={1}
                        ref={(el) => autoAltura(el)}
                        value={p.texto}
                        onChange={(e) => {
                          autoAltura(e.currentTarget);
                          const val = e.currentTarget.value;
                          setPropuestos((prev) => prev.map((x) => (x.id === p.id ? { ...x, texto: val } : x)));
                        }}
                      />
                      <button
                        type="button"
                        className="np-fila__del"
                        onClick={() => setPropuestos((prev) => prev.filter((x) => x.id !== p.id))}
                        aria-label="Quitar ítem"
                      >
                        <FiX aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="np-modal__pie">
          <button type="button" className="ld-btn" onClick={cerrarSeguro}>Cancelar</button>
          {propuestos.length > 0 && (
            <button
              type="button"
              className="ld-btn ld-btn--primario"
              disabled={insertando || !seleccionados.length}
              onClick={confirmar}
            >
              <FiPlus aria-hidden="true" /> {insertando ? 'Agregando…' : `Agregar ${seleccionados.length} pendientes a la hoja`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
