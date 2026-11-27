/* eslint-disable react/prop-types */
// /admin/tareas: base de tareas estilo Notion + Trello para el equipo de Web Bonding.
// Permite alternar entre vistas (Tablero, Tabla editable en línea, Lista agrupada y Calendario mensual), agrupar por
// Estado, Proyecto, Responsable, Prioridad o Etiqueta (Tag), filtrar combinando propiedades, ordenar y guardar pestañas
// personalizadas en Supabase (web_bonding.tareas_vistas).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FiAlertTriangle, FiArrowLeft, FiArrowRight, FiBookmark, FiCalendar, FiCheck, FiCheckSquare, FiChevronDown,
  FiChevronLeft, FiChevronRight, FiClock, FiColumns, FiCopy, FiEdit2, FiEyeOff, FiFolder, FiGrid, FiLayers, FiList,
  FiMessageSquare, FiPlay, FiPlus, FiRefreshCw, FiSearch, FiSend, FiSquare, FiTag, FiTrash2, FiUser, FiX,
} from 'react-icons/fi';
import {
  agregarComentarioTarea, borrarColumnaTarea, borrarComentarioTarea, borrarTarea, borrarVistaTarea,
  cargarTableroTareas, duplicarTarea, guardarColumnaTarea, guardarTarea, guardarVistaTarea, listarComentariosTarea,
  miembrosEquipo, moverTarea, sumarTiempoTarea,
} from '../../lib/tareas';
import { mensajeDeError } from './datos';
import '../../assets/Tareas.css';

const PRIORIDADES = [
  { k: 'urgente', t: 'Urgente', tono: 'rojo', color: '#DC2626', peso: 0 },
  { k: 'alta', t: 'Alta', tono: 'coral', color: '#EA580C', peso: 1 },
  { k: 'media', t: 'Media', tono: 'azul', color: '#2E37FF', peso: 2 },
  { k: 'baja', t: 'Baja', tono: 'gris', color: '#6B7280', peso: 3 },
];
const MAPA_PRIO = Object.fromEntries(PRIORIDADES.map((p) => [p.k, p]));

const VISTAS_BASE = [
  { id: '__board', nombre: 'Tablero', tipo: 'board', icono: FiColumns, agrupar: 'estado' },
  { id: '__table', nombre: 'Tabla', tipo: 'table', icono: FiGrid, agrupar: 'ninguno' },
  { id: '__list', nombre: 'Lista', tipo: 'list', icono: FiList, agrupar: 'estado' },
  { id: '__calendar', nombre: 'Calendario', tipo: 'calendar', icono: FiCalendar, agrupar: 'ninguno' },
];
const ICONO_TIPO = { board: FiColumns, table: FiGrid, list: FiList, calendar: FiCalendar };

const AGRUPAR_OPCIONES = [
  { k: 'estado', t: 'Estado' },
  { k: 'proyecto', t: 'Proyecto' },
  { k: 'responsable', t: 'Responsable' },
  { k: 'prioridad', t: 'Prioridad' },
  { k: 'etiqueta', t: 'Etiqueta (Tag)' },
  { k: 'ninguno', t: 'Sin agrupar' },
];

const ORDEN_OPCIONES = [
  { k: 'manual', t: 'Orden manual' },
  { k: 'prioridad', t: 'Prioridad' },
  { k: 'fecha', t: 'Fecha límite' },
  { k: 'proyecto', t: 'Proyecto (A–Z)' },
  { k: 'titulo', t: 'Título (A–Z)' },
  { k: 'recientes', t: 'Más recientes' },
];

const COLORES_COL = ['#6B7280', '#2E37FF', '#D97706', '#15803D', '#E11D48', '#7C3AED', '#0891B2'];
const COLORES_PALETA = ['#2E37FF', '#7C3AED', '#0891B2', '#15803D', '#D97706', '#E11D48', '#4F46E5', '#0D9488'];
const PROYECTOS_SUGERIDOS = [
  'Web Bonding', 'Set Point', 'ViaGO', 'LABEL', 'La Raya Express', 'Carlos Sierra',
  'Medina', 'Farmacia Libertad', 'Cantera', 'Mi Ángel', 'Nobu Fit', 'Riko',
];
const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const colorPorTexto = (txt) => {
  let h = 0;
  for (let i = 0; i < String(txt || '').length; i += 1) h = (h * 31 + String(txt).charCodeAt(i)) % COLORES_PALETA.length;
  return COLORES_PALETA[Math.abs(h) % COLORES_PALETA.length];
};

const iniciales = (nombre) => {
  const partes = String(nombre || '?').trim().split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
  return String(nombre || '?').slice(0, 2).toUpperCase();
};

const hoyYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const diasHasta = (ymd) => {
  if (!ymd) return null;
  const a = String(ymd).slice(0, 10).split('-').map(Number);
  const b = hoyYmd().split('-').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return null;
  return Math.round((Date.UTC(a[0], a[1] - 1, a[2]) - Date.UTC(b[0], b[1] - 1, b[2])) / 86400000);
};

const fechaCorta = (ymd) => {
  if (!ymd) return '';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).toLocaleDateString('es-VE', {
    day: 'numeric', month: 'short',
  });
};

const CLAVE_CRONO = 'wb_admin_crono';

const formatoTiempo = (seg, detallado = false) => {
  const n = Math.max(0, Math.floor(Number(seg) || 0));
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  if (detallado) {
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  if (n === 0) return '';
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return '<1m';
};

const fechaHoraCorta = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Ahora';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `Hace ${diffH} h`;
  return d.toLocaleDateString('es-VE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const leerCronoGuardado = () => {
  try {
    const raw = window.localStorage.getItem(CLAVE_CRONO);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj?.tareaId && typeof obj.inicioMs === 'number' && Date.now() - obj.inicioMs < 86400000) return obj;
  } catch { /* sin storage */ }
  return null;
};

export default function Tareas({ yo, alCambiar }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [columnas, setColumnas] = useState([]);
  const [tareas, setTareas] = useState([]);
  const [vistasGuardadas, setVistasGuardadas] = useState([]);
  const [miembros, setMiembros] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // estado de vista estilo Notion
  const [vistaActivaId, setVistaActivaId] = useState('__board');
  const [tipoVista, setTipoVista] = useState('board'); // board | table | list | calendar
  const [agrupar, setAgrupar] = useState('estado'); // estado | proyecto | responsable | prioridad | etiqueta | ninguno
  const [ordenar, setOrdenar] = useState('manual');
  const [ocultarFinales, setOcultarFinales] = useState(false);

  // filtros combinables
  const [buscar, setBuscar] = useState('');
  const [filtroDueno, setFiltroDueno] = useState('todos'); // todos | mias | sin_asignar | <uuid>
  const [filtroProyecto, setFiltroProyecto] = useState('todos'); // todos | __sin | <nombre>
  const [filtroEtiqueta, setFiltroEtiqueta] = useState('todas'); // todas | __sin | <tag>
  const [filtroPrio, setFiltroPrio] = useState('todas');

  // guardar vista personalizada
  const [guardandoVistaForm, setGuardandoVistaForm] = useState(false);
  const [nombreNuevaVista, setNombreNuevaVista] = useState('');

  // grupos colapsados (en Tabla / Lista)
  const [colapsados, setColapsados] = useState({});

  // calendario (año, mes 0..11)
  const [calMes, setCalMes] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  // creación rápida por grupo/columna
  const [rapidaGrupo, setRapidaGrupo] = useState(null);
  const [rapidaTit, setRapidaTit] = useState('');
  const [rapidaAsig, setRapidaAsig] = useState('');
  const [rapidaProy, setRapidaProy] = useState('');
  const [guardandoRapida, setGuardandoRapida] = useState(false);

  // nueva / editar columna (solo en agrupar === 'estado')
  const [colEdit, setColEdit] = useState(null);

  // panel lateral de tarjeta
  const [editando, setEditando] = useState(null);

  // drag & drop
  const [arrastrando, setArrastrando] = useState(null);
  const [sobreGrupo, setSobreGrupo] = useState(null);

  // cronómetro de tiempo en vivo (persiste en localStorage por si cambias de sección)
  const [crono, setCrono] = useState(leerCronoGuardado);
  const [ahoraMs, setAhoraMs] = useState(() => Date.now());

  useEffect(() => {
    try {
      if (crono) window.localStorage.setItem(CLAVE_CRONO, JSON.stringify(crono));
      else window.localStorage.removeItem(CLAVE_CRONO);
    } catch { /* sin storage */ }
  }, [crono]);

  useEffect(() => {
    if (!crono) return undefined;
    setAhoraMs(Date.now());
    const id = window.setInterval(() => setAhoraMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [crono]);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [tab, eq] = await Promise.all([cargarTableroTareas(), miembrosEquipo()]);
      setColumnas(tab.columnas ?? []);
      setTareas(tab.tareas ?? []);
      setVistasGuardadas(tab.vistas ?? []);
      setMiembros(eq ?? []);
      setError('');
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setCargando(false);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const mapaMiembros = useMemo(() => Object.fromEntries(miembros.map((m) => [m.id, m])), [miembros]);
  const mapaCols = useMemo(() => Object.fromEntries(columnas.map((c) => [c.id, c])), [columnas]);
  const colsFinales = useMemo(() => new Set(columnas.filter((c) => c.es_final).map((c) => c.id)), [columnas]);

  // proyectos y tags reales encontrados en las tareas
  const { proyectosReales, conteoProyectos, tagsReales, conteoTags, proyectosSugeridos } = useMemo(() => {
    const pMap = new Map();
    const tMap = new Map();
    const sug = new Set(PROYECTOS_SUGERIDOS);
    tareas.forEach((t) => {
      const pend = !colsFinales.has(t.columna_id);
      if (t.proyecto) {
        sug.add(t.proyecto);
        pMap.set(t.proyecto, (pMap.get(t.proyecto) ?? 0) + (pend ? 1 : 0));
      }
      (t.etiquetas ?? []).forEach((et) => {
        tMap.set(et, (tMap.get(et) ?? 0) + (pend ? 1 : 0));
      });
    });
    return {
      proyectosReales: [...pMap.keys()].sort((a, b) => a.localeCompare(b, 'es')),
      conteoProyectos: Object.fromEntries(pMap),
      tagsReales: [...tMap.keys()].sort((a, b) => a.localeCompare(b, 'es')),
      conteoTags: Object.fromEntries(tMap),
      proyectosSugeridos: [...sug].sort((a, b) => a.localeCompare(b, 'es')),
    };
  }, [tareas, colsFinales]);

  const conteos = useMemo(() => {
    const pendientes = tareas.filter((t) => !colsFinales.has(t.columna_id));
    const porMiembro = {};
    pendientes.forEach((t) => {
      if (t.asignado_a) porMiembro[t.asignado_a] = (porMiembro[t.asignado_a] ?? 0) + 1;
    });
    return {
      pendientes: pendientes.length,
      mias: pendientes.filter((t) => t.asignado_a === yo).length,
      sinAsignar: pendientes.filter((t) => !t.asignado_a).length,
      porMiembro,
    };
  }, [tareas, colsFinales, yo]);

  const hayFiltrosActivos = filtroDueno !== 'todos' || filtroProyecto !== 'todos' || filtroEtiqueta !== 'todas'
    || filtroPrio !== 'todas' || ocultarFinales || Boolean(buscar.trim());

  const limpiarFiltros = () => {
    setBuscar('');
    setFiltroDueno('todos');
    setFiltroProyecto('todos');
    setFiltroEtiqueta('todas');
    setFiltroPrio('todas');
    setOcultarFinales(false);
  };

  // cambiar pestaña de vista (base o guardada)
  const activarVistaBase = (v) => {
    setVistaActivaId(v.id);
    setTipoVista(v.tipo);
    setAgrupar(v.tipo === 'board' ? (agrupar === 'ninguno' ? 'estado' : agrupar) : v.agrupar);
    setRapidaGrupo(null);
  };

  const activarVistaGuardada = (v) => {
    const cfg = v.config ?? {};
    setVistaActivaId(v.id);
    setTipoVista(v.tipo || 'board');
    setAgrupar(cfg.agrupar ?? (v.tipo === 'board' ? 'estado' : 'ninguno'));
    setOrdenar(cfg.ordenar ?? 'manual');
    setOcultarFinales(Boolean(cfg.ocultarFinales));
    setFiltroDueno(cfg.dueno ?? 'todos');
    setFiltroProyecto(cfg.proyecto ?? 'todos');
    setFiltroEtiqueta(cfg.etiqueta ?? 'todas');
    setFiltroPrio(cfg.prioridad ?? 'todas');
    setRapidaGrupo(null);
  };

  const guardarVistaActual = async (e) => {
    e.preventDefault();
    const nom = nombreNuevaVista.trim();
    if (!nom) return;
    setError('');
    try {
      const cfg = {
        agrupar,
        ordenar,
        ocultarFinales,
        dueno: filtroDueno,
        proyecto: filtroProyecto,
        etiqueta: filtroEtiqueta,
        prioridad: filtroPrio,
      };
      const id = await guardarVistaTarea({ id: null, nombre: nom, tipo: tipoVista, config: cfg });
      setNombreNuevaVista('');
      setGuardandoVistaForm(false);
      setAviso(`Vista «${nom}» guardada en tus pestañas.`);
      await cargar();
      setVistaActivaId(id);
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  const eliminarVista = async (v, e) => {
    e.stopPropagation();
    if (!window.confirm(`¿Quitar la vista guardada «${v.nombre}»? (Las tareas no se borran.)`)) return;
    try {
      await borrarVistaTarea(v.id);
      if (vistaActivaId === v.id) activarVistaBase(VISTAS_BASE[0]);
      setAviso(`Vista «${v.nombre}» eliminada.`);
      await cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  // filtrar y ordenar tareas
  const tareasFiltradas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    const res = tareas.filter((t) => {
      if (ocultarFinales && colsFinales.has(t.columna_id)) return false;
      if (filtroDueno === 'mias' && t.asignado_a !== yo) return false;
      if (filtroDueno === 'sin_asignar' && t.asignado_a) return false;
      if (filtroDueno !== 'todos' && filtroDueno !== 'mias' && filtroDueno !== 'sin_asignar' && t.asignado_a !== filtroDueno) return false;
      if (filtroProyecto === '__sin' && t.proyecto) return false;
      if (filtroProyecto !== 'todos' && filtroProyecto !== '__sin' && (t.proyecto ?? '') !== filtroProyecto) return false;
      if (filtroEtiqueta === '__sin' && (t.etiquetas ?? []).length > 0) return false;
      if (filtroEtiqueta !== 'todas' && filtroEtiqueta !== '__sin' && !(t.etiquetas ?? []).includes(filtroEtiqueta)) return false;
      if (filtroPrio !== 'todas' && t.prioridad !== filtroPrio) return false;
      if (q) {
        const dueno = mapaMiembros[t.asignado_a];
        const blob = `${t.titulo} ${t.descripcion ?? ''} ${t.proyecto ?? ''} ${(t.etiquetas ?? []).join(' ')} ${dueno?.nombre ?? ''} ${dueno?.correo ?? ''}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });

    return res.slice().sort((a, b) => {
      if (ordenar === 'prioridad') {
        const d = (MAPA_PRIO[a.prioridad]?.peso ?? 2) - (MAPA_PRIO[b.prioridad]?.peso ?? 2);
        if (d !== 0) return d;
      } else if (ordenar === 'fecha') {
        const fa = a.fecha_limite || '9999-12-31';
        const fb = b.fecha_limite || '9999-12-31';
        if (fa !== fb) return fa.localeCompare(fb);
      } else if (ordenar === 'proyecto') {
        const pa = (a.proyecto || 'zzz').toLowerCase();
        const pb = (b.proyecto || 'zzz').toLowerCase();
        if (pa !== pb) return pa.localeCompare(pb, 'es');
      } else if (ordenar === 'titulo') {
        return a.titulo.localeCompare(b.titulo, 'es');
      } else if (ordenar === 'recientes') {
        return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
      }
      return (a.orden ?? 0) - (b.orden ?? 0);
    });
  }, [tareas, ocultarFinales, colsFinales, filtroDueno, filtroProyecto, filtroEtiqueta, filtroPrio, buscar, yo, mapaMiembros, ordenar]);

  // construir grupos dinámicos según `agrupar` (sirve para Tablero, Tabla y Lista)
  const agruparEfectivo = tipoVista === 'board' && agrupar === 'ninguno' ? 'estado' : agrupar;

  const grupos = useMemo(() => {
    if (agruparEfectivo === 'ninguno') {
      return [{ id: '__all', nombre: 'Todas las tareas', color: '#2E37FF', items: tareasFiltradas, meta: null }];
    }
    if (agruparEfectivo === 'estado') {
      return columnas.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        color: c.color,
        esFinal: c.es_final,
        columna: c,
        items: tareasFiltradas.filter((t) => t.columna_id === c.id),
      }));
    }
    if (agruparEfectivo === 'proyecto') {
      const lista = proyectosReales.map((p) => ({
        id: `proy:${p}`,
        valor: p,
        nombre: p,
        color: colorPorTexto(p),
        items: tareasFiltradas.filter((t) => t.proyecto === p),
      }));
      const sin = tareasFiltradas.filter((t) => !t.proyecto);
      if (sin.length || !lista.length) {
        lista.push({ id: 'proy:__sin', valor: null, nombre: 'Sin proyecto', color: '#6B7280', items: sin });
      }
      return lista;
    }
    if (agruparEfectivo === 'responsable') {
      const lista = miembros.map((m) => ({
        id: `resp:${m.id}`,
        valor: m.id,
        nombre: m.nombre,
        sub: m.rol_nombre,
        color: m.rol_color || '#2E37FF',
        avatar: iniciales(m.nombre),
        items: tareasFiltradas.filter((t) => t.asignado_a === m.id),
      }));
      lista.push({
        id: 'resp:__sin',
        valor: null,
        nombre: 'Sin asignar',
        color: '#6B7280',
        items: tareasFiltradas.filter((t) => !t.asignado_a),
      });
      return lista;
    }
    if (agruparEfectivo === 'prioridad') {
      return PRIORIDADES.map((p) => ({
        id: `prio:${p.k}`,
        valor: p.k,
        nombre: p.t,
        color: p.color,
        items: tareasFiltradas.filter((t) => t.prioridad === p.k),
      }));
    }
    if (agruparEfectivo === 'etiqueta') {
      const lista = tagsReales.map((tag) => ({
        id: `tag:${tag}`,
        valor: tag,
        nombre: `#${tag}`,
        color: colorPorTexto(tag),
        items: tareasFiltradas.filter((t) => (t.etiquetas ?? []).includes(tag)),
      }));
      const sin = tareasFiltradas.filter((t) => !(t.etiquetas ?? []).length);
      if (sin.length || !lista.length) {
        lista.push({ id: 'tag:__sin', valor: null, nombre: 'Sin etiqueta', color: '#6B7280', items: sin });
      }
      return lista;
    }
    return [];
  }, [agruparEfectivo, columnas, tareasFiltradas, proyectosReales, miembros, tagsReales]);

  const notificarCambio = useCallback(() => { if (alCambiar) alCambiar(); }, [alCambiar]);

  // actualización rápida en línea de cualquier campo (para Tabla, Drag & Drop en cualquier agrupación, etc.)
  const actualizarCampo = async (tarea, cambios) => {
    const previo = tareas;
    const mezclada = { ...tarea, ...cambios };
    setTareas((l) => l.map((x) => (x.id === tarea.id ? mezclada : x)));
    setError('');
    try {
      if (Object.keys(cambios).length === 1 && cambios.columna_id) {
        const destCount = tareas.filter((x) => x.columna_id === cambios.columna_id && x.id !== tarea.id).length;
        await moverTarea(tarea.id, cambios.columna_id, destCount);
      } else {
        await guardarTarea(tarea.id, {
          columna_id: mezclada.columna_id,
          titulo: mezclada.titulo,
          descripcion: mezclada.descripcion ?? '',
          asignado_a: mezclada.asignado_a || null,
          proyecto: mezclada.proyecto || null,
          prioridad: mezclada.prioridad,
          fecha_limite: mezclada.fecha_limite || null,
          checklist: mezclada.checklist ?? [],
          etiquetas: mezclada.etiquetas ?? [],
        });
      }
      notificarCambio();
    } catch (e) {
      setTareas(previo);
      setError(mensajeDeError(e));
    }
  };

  // mover tarjeta al soltarla en un grupo (adapta el cambio según `agruparEfectivo`!)
  const moverAGrupo = async (tareaId, grupo) => {
    const actual = tareas.find((t) => t.id === tareaId);
    if (!actual || !grupo) return;
    if (agruparEfectivo === 'estado') {
      if (actual.columna_id === grupo.id) return;
      await actualizarCampo(actual, { columna_id: grupo.id });
    } else if (agruparEfectivo === 'proyecto') {
      if ((actual.proyecto ?? null) === grupo.valor) return;
      await actualizarCampo(actual, { proyecto: grupo.valor });
    } else if (agruparEfectivo === 'responsable') {
      if ((actual.asignado_a ?? null) === grupo.valor) return;
      await actualizarCampo(actual, { asignado_a: grupo.valor });
    } else if (agruparEfectivo === 'prioridad') {
      if (actual.prioridad === grupo.valor) return;
      await actualizarCampo(actual, { prioridad: grupo.valor });
    } else if (agruparEfectivo === 'etiqueta') {
      const prevTags = actual.etiquetas ?? [];
      if (grupo.valor === null) {
        if (!prevTags.length) return;
        await actualizarCampo(actual, { etiquetas: [] });
      } else if (!prevTags.includes(grupo.valor)) {
        await actualizarCampo(actual, { etiquetas: [...prevTags, grupo.valor] });
      }
    }
  };

  const moverPaso = (tarea, paso) => {
    const idx = grupos.findIndex((g) => g.items.some((x) => x.id === tarea.id));
    const dest = grupos[idx + paso];
    if (dest) moverAGrupo(tarea.id, dest);
  };

  // abrir panel lateral para editar o crear tarea con prellenados inteligentes
  const abrirDrawer = useCallback((tarea = null, pre = {}) => {
    if (tarea) {
      setEditando({
        ...tarea,
        descripcion: tarea.descripcion ?? '',
        asignado_a: tarea.asignado_a ?? '',
        proyecto: tarea.proyecto ?? '',
        fecha_limite: tarea.fecha_limite ? String(tarea.fecha_limite).slice(0, 10) : '',
        checklist: Array.isArray(tarea.checklist) ? tarea.checklist : [],
        etiquetas: Array.isArray(tarea.etiquetas) ? tarea.etiquetas : [],
      });
      return;
    }
    setEditando({
      id: null,
      columna_id: pre.columna_id ?? columnas[0]?.id ?? '',
      titulo: '',
      descripcion: '',
      asignado_a: pre.asignado_a !== undefined ? pre.asignado_a : (miembros.some((m) => m.id === filtroDueno) ? filtroDueno : (yo ?? '')),
      proyecto: pre.proyecto !== undefined ? pre.proyecto : (filtroProyecto !== 'todos' && filtroProyecto !== '__sin' ? filtroProyecto : ''),
      prioridad: pre.prioridad ?? (filtroPrio !== 'todas' ? filtroPrio : 'media'),
      fecha_limite: pre.fecha_limite ?? '',
      checklist: [],
      etiquetas: pre.etiquetas ?? (filtroEtiqueta !== 'todas' && filtroEtiqueta !== '__sin' ? [filtroEtiqueta] : []),
    });
  }, [columnas, miembros, filtroDueno, yo, filtroProyecto, filtroPrio, filtroEtiqueta]);

  // abrir nueva tarea al venir desde ⌘K (/admin/tareas?nueva=1)
  useEffect(() => {
    if (searchParams.get('nueva') === '1' && columnas.length > 0) {
      abrirDrawer(null);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, columnas.length, abrirDrawer, setSearchParams]);

  // atajo de teclado N → Nueva tarea (cuando no se está escribiendo ni hay modales abiertos)
  useEffect(() => {
    const alTecla = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'n') return;
      if (editando || colEdit || guardandoVistaForm || rapidaGrupo || !columnas.length) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      abrirDrawer(null);
    };
    window.addEventListener('keydown', alTecla);
    return () => window.removeEventListener('keydown', alTecla);
  }, [editando, colEdit, guardandoVistaForm, rapidaGrupo, columnas.length, abrirDrawer]);

  // helpers de cronómetro (segundos totales = guardados + corrida activa)
  const tareaCrono = useMemo(
    () => (crono ? tareas.find((t) => t.id === crono.tareaId) ?? null : null),
    [crono, tareas],
  );

  // si la tarea del cronómetro ya no existe tras cargar, limpiar
  useEffect(() => {
    if (!cargando && crono && !tareas.some((t) => t.id === crono.tareaId)) {
      setCrono(null);
    }
  }, [cargando, crono, tareas]);

  const segundosDeTarea = (t) => (
    (Number(t?.tiempo_seg) || 0)
    + (crono?.tareaId === t?.id ? Math.max(0, Math.floor((ahoraMs - crono.inicioMs) / 1000)) : 0)
  );

  const sumarTiempo = async (tareaId, seg) => {
    const add = Math.max(1, Math.min(86400, Math.round(Number(seg) || 0)));
    setTareas((l) => l.map((x) => (x.id === tareaId ? { ...x, tiempo_seg: (Number(x.tiempo_seg) || 0) + add } : x)));
    setEditando((ed) => (ed?.id === tareaId ? { ...ed, tiempo_seg: (Number(ed.tiempo_seg) || 0) + add } : ed));
    try {
      const total = await sumarTiempoTarea(tareaId, add);
      if (typeof total === 'number') {
        setTareas((l) => l.map((x) => (x.id === tareaId ? { ...x, tiempo_seg: total } : x)));
        setEditando((ed) => (ed?.id === tareaId ? { ...ed, tiempo_seg: total } : ed));
      }
    } catch (e) {
      setError(mensajeDeError(e));
    }
  };

  const detenerCrono = async () => {
    if (!crono) return;
    const actual = crono;
    const elapsed = Math.max(1, Math.round((Date.now() - actual.inicioMs) / 1000));
    setCrono(null);
    await sumarTiempo(actual.tareaId, elapsed);
    setAviso(`Tiempo registrado: +${formatoTiempo(elapsed, true)}.`);
  };

  const alternarCrono = async (tarea, e) => {
    if (e) e.stopPropagation();
    if (!tarea?.id) return;
    if (crono?.tareaId === tarea.id) {
      await detenerCrono();
      return;
    }
    if (crono) {
      const prev = crono;
      const elapsed = Math.max(1, Math.round((Date.now() - prev.inicioMs) / 1000));
      setCrono({ tareaId: tarea.id, inicioMs: Date.now() });
      await sumarTiempo(prev.tareaId, elapsed);
      return;
    }
    setCrono({ tareaId: tarea.id, inicioMs: Date.now() });
    setAhoraMs(Date.now());
  };

  const ajustarConteoComentarios = (tareaId, delta) => {
    setTareas((l) => l.map((x) => (
      x.id === tareaId ? { ...x, comentarios_count: Math.max(0, (Number(x.comentarios_count) || 0) + delta) } : x
    )));
  };

  const esAdmin = mapaMiembros[yo]?.rol === 'admin';

  // creación rápida dentro de cualquier grupo
  const abrirRapida = (grupo) => {
    setRapidaGrupo(grupo.id);
    setRapidaTit('');
    if (agruparEfectivo === 'responsable') setRapidaAsig(grupo.valor ?? '');
    else setRapidaAsig(filtroDueno === 'mias' ? (yo ?? '') : (miembros.some((m) => m.id === filtroDueno) ? filtroDueno : (yo ?? '')));
    if (agruparEfectivo === 'proyecto') setRapidaProy(grupo.valor ?? '');
    else setRapidaProy(filtroProyecto !== 'todos' && filtroProyecto !== '__sin' ? filtroProyecto : '');
  };

  const crearRapida = async (e, grupo) => {
    e.preventDefault();
    const tit = rapidaTit.trim();
    if (!tit) return;
    setGuardandoRapida(true);
    setError('');
    try {
      const colDestino = agruparEfectivo === 'estado' ? grupo.id : (columnas[0]?.id ?? null);
      const prio = agruparEfectivo === 'prioridad' ? grupo.valor : (filtroPrio !== 'todas' ? filtroPrio : 'media');
      const tags = agruparEfectivo === 'etiqueta' && grupo.valor
        ? [grupo.valor]
        : (filtroEtiqueta !== 'todas' && filtroEtiqueta !== '__sin' ? [filtroEtiqueta] : []);
      await guardarTarea(null, {
        columna_id: colDestino,
        titulo: tit,
        asignado_a: rapidaAsig || null,
        proyecto: rapidaProy.trim() || null,
        prioridad: prio,
        etiquetas: tags,
      });
      setRapidaTit('');
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
    setGuardandoRapida(false);
  };

  // guardar / borrar columna
  const guardarCol = async (e) => {
    e.preventDefault();
    if (!colEdit?.nombre?.trim()) return;
    setError('');
    try {
      await guardarColumnaTarea({
        id: colEdit.id ?? null,
        nombre: colEdit.nombre.trim(),
        color: colEdit.color || '#2E37FF',
        es_final: Boolean(colEdit.es_final),
      });
      setColEdit(null);
      setAviso(colEdit.id ? 'Columna actualizada.' : 'Columna agregada.');
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  const eliminarCol = async (col) => {
    const enCol = tareas.filter((t) => t.columna_id === col.id);
    const otra = columnas.find((c) => c.id !== col.id);
    if (!otra) { setError('El tablero necesita al menos una columna.'); return; }
    const msg = enCol.length
      ? `La columna «${col.nombre}» tiene ${enCol.length} tarea(s). Si la eliminas, pasarán a «${otra.nombre}». ¿Continuar?`
      : `¿Eliminar la columna «${col.nombre}»?`;
    if (!window.confirm(msg)) return;
    setError('');
    try {
      await borrarColumnaTarea(col.id, enCol.length ? otra.id : null);
      setColEdit(null);
      setAviso(`Columna «${col.nombre}» eliminada.`);
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  const toggleColapsar = (gid) => setColapsados((c) => ({ ...c, [gid]: !c[gid] }));

  return (
    <div className="tb">
      <div className="pn-cab">
        <div>
          <h1>Tareas</h1>
          <p>Espacio de trabajo estilo Notion: cambia entre Tablero, Tabla, Lista o Calendario, agrupa por proyecto, responsable o tag y guarda tus vistas favoritas.</p>
        </div>
        <div className="pn-cab__acc tb-acc">
          <button type="button" className="pn-ico" onClick={cargar} aria-label="Actualizar" title="Actualizar" disabled={cargando}>
            <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
          </button>
          <button type="button" className="ld-btn" onClick={() => setColEdit({ id: null, nombre: '', color: '#2E37FF', es_final: false })}>
            <FiPlus aria-hidden="true" /> Estado
          </button>
          <button type="button" className="ld-btn ld-btn--primario" onClick={() => abrirDrawer(null)} disabled={!columnas.length} title="Crear tarea (tecla N)">
            <FiPlus aria-hidden="true" /> Nueva tarea <kbd className="tb-kbd">N</kbd>
          </button>
        </div>
      </div>

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {aviso && <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {aviso}</p>}

      {tareaCrono && (
        <div className="tb-crono-bar" role="status">
          <span className="tb-crono-bar__pulso" aria-hidden="true" />
          <button type="button" className="tb-crono-bar__tit" onClick={() => abrirDrawer(tareaCrono)}>
            <b>{tareaCrono.titulo}</b>
            {tareaCrono.proyecto && <span>· {tareaCrono.proyecto}</span>}
          </button>
          <strong className="tb-crono-bar__reloj">{formatoTiempo(segundosDeTarea(tareaCrono), true)}</strong>
          <button type="button" className="ld-btn ld-btn--primario tb-crono-bar__btn" onClick={detenerCrono}>
            <FiSquare aria-hidden="true" /> Detener y guardar
          </button>
        </div>
      )}

      {/* ── 1. Pestañas de vistas estilo Notion (Base + Vistas guardadas + Guardar vista) ── */}
      <div className="nt-tabs" role="tablist" aria-label="Vistas de tareas">
        {VISTAS_BASE.map((v) => {
          const Ico = v.icono;
          const activa = vistaActivaId === v.id;
          return (
            <button key={v.id} type="button" role="tab" aria-selected={activa}
              className={`nt-tab${activa ? ' is-activa' : ''}`} onClick={() => activarVistaBase(v)}>
              <Ico aria-hidden="true" /> <span>{v.nombre}</span>
            </button>
          );
        })}

        {vistasGuardadas.length > 0 && <span className="nt-tabs__sep" aria-hidden="true" />}

        {vistasGuardadas.map((v) => {
          const Ico = ICONO_TIPO[v.tipo] ?? FiBookmark;
          const activa = vistaActivaId === v.id;
          return (
            <div key={v.id} className={`nt-tab nt-tab--custom${activa ? ' is-activa' : ''}`}>
              <button type="button" role="tab" aria-selected={activa} className="nt-tab__btn" onClick={() => activarVistaGuardada(v)}>
                <Ico aria-hidden="true" /> <span>{v.nombre}</span>
              </button>
              <button type="button" className="nt-tab__x" title={`Quitar vista ${v.nombre}`} aria-label={`Quitar vista ${v.nombre}`}
                onClick={(e) => eliminarVista(v, e)}>
                <FiX aria-hidden="true" />
              </button>
            </div>
          );
        })}

        {guardandoVistaForm ? (
          <form className="nt-tab-form" onSubmit={guardarVistaActual}>
            <input className="ld-campo" autoFocus required maxLength={50} placeholder="Nombre de la vista…"
              value={nombreNuevaVista} onChange={(e) => setNombreNuevaVista(e.target.value)} />
            <button type="submit" className="ld-btn ld-btn--primario">Guardar</button>
            <button type="button" className="pn-ico pn-ico--chico" aria-label="Cancelar" onClick={() => setGuardandoVistaForm(false)}>
              <FiX aria-hidden="true" />
            </button>
          </form>
        ) : (
          <button type="button" className="nt-tab nt-tab--mas" onClick={() => { setGuardandoVistaForm(true); setNombreNuevaVista(''); }}
            title="Guarda el tipo de vista, agrupación y filtros actuales como una nueva pestaña">
            <FiPlus aria-hidden="true" /> <span>Guardar vista</span>
          </button>
        )}
      </div>

      {/* ── 2. Barra Notion: Agrupar por · Ordenar · Filtros por Proyecto / Tag / Prioridad · Ocultar terminadas ── */}
      <div className="nt-bar">
        {tipoVista !== 'calendar' && (
          <label className="nt-ctrl" title="Separar tareas por propiedad">
            <FiLayers aria-hidden="true" />
            <span>Agrupar:</span>
            <select value={agruparEfectivo} onChange={(e) => setAgrupar(e.target.value)} aria-label="Agrupar por">
              {AGRUPAR_OPCIONES.filter((o) => tipoVista !== 'board' || o.k !== 'ninguno').map((o) => (
                <option key={o.k} value={o.k}>{o.t}</option>
              ))}
            </select>
          </label>
        )}

        <label className="nt-ctrl" title="Orden de las tareas">
          <span>Orden:</span>
          <select value={ordenar} onChange={(e) => setOrdenar(e.target.value)} aria-label="Ordenar por">
            {ORDEN_OPCIONES.map((o) => <option key={o.k} value={o.k}>{o.t}</option>)}
          </select>
        </label>

        <label className={`nt-ctrl${filtroProyecto !== 'todos' ? ' is-on' : ''}`}>
          <FiFolder aria-hidden="true" />
          <select value={filtroProyecto} onChange={(e) => setFiltroProyecto(e.target.value)} aria-label="Filtrar por proyecto">
            <option value="todos">Todos los proyectos</option>
            {proyectosReales.map((p) => <option key={p} value={p}>{p}</option>)}
            <option value="__sin">Sin proyecto</option>
          </select>
        </label>

        <label className={`nt-ctrl${filtroEtiqueta !== 'todas' ? ' is-on' : ''}`}>
          <FiTag aria-hidden="true" />
          <select value={filtroEtiqueta} onChange={(e) => setFiltroEtiqueta(e.target.value)} aria-label="Filtrar por etiqueta">
            <option value="todas">Todas las etiquetas</option>
            {tagsReales.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
            <option value="__sin">Sin etiqueta</option>
          </select>
        </label>

        <label className={`nt-ctrl${filtroPrio !== 'todas' ? ' is-on' : ''}`}>
          <select value={filtroPrio} onChange={(e) => setFiltroPrio(e.target.value)} aria-label="Filtrar por prioridad">
            <option value="todas">Prioridad: todas</option>
            {PRIORIDADES.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}
          </select>
        </label>

        <button type="button" className={`nt-ctrl nt-ctrl--btn${ocultarFinales ? ' is-on' : ''}`}
          onClick={() => setOcultarFinales((x) => !x)}>
          <FiEyeOff aria-hidden="true" /> <span>{ocultarFinales ? 'Terminadas ocultas' : 'Ocultar terminadas'}</span>
        </button>

        <label className="ld-buscar nt-buscar">
          <FiSearch aria-hidden="true" />
          <input type="search" placeholder="Buscar tareas, proyectos, responsables…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          {buscar && (
            <button type="button" className="ld-buscar__borrar" aria-label="Limpiar búsqueda" onClick={() => setBuscar('')}>
              <FiX aria-hidden="true" />
            </button>
          )}
        </label>

        {hayFiltrosActivos && (
          <button type="button" className="nt-limpiar" onClick={limpiarFiltros}>
            <FiX aria-hidden="true" /> Limpiar
          </button>
        )}
      </div>

      {/* ── 3. Chips rápidos de Personas, Proyectos y Etiquetas (1 clic) ── */}
      <div className="nt-chips-bar">
        <div className="tb-miembros" aria-label="Filtrar por responsable">
          <span className="tb-miembros__etiq"><FiUser aria-hidden="true" /> Equipo:</span>
          <button type="button" className={`tb-persona${filtroDueno === 'todos' ? ' is-activa' : ''}`} onClick={() => setFiltroDueno('todos')}>
            <span>Todas</span><b>{conteos.pendientes}</b>
          </button>
          <button type="button" className={`tb-persona${filtroDueno === 'mias' ? ' is-activa' : ''}`} onClick={() => setFiltroDueno(filtroDueno === 'mias' ? 'todos' : 'mias')}>
            <span>Mías</span><b>{conteos.mias}</b>
          </button>
          {miembros.map((m) => {
            const activo = filtroDueno === m.id;
            const n = conteos.porMiembro[m.id] ?? 0;
            return (
              <button key={m.id} type="button" className={`tb-persona${activo ? ' is-activa' : ''}`}
                onClick={() => setFiltroDueno(activo ? 'todos' : m.id)}
                title={`${m.nombre} (${m.rol_nombre}) · ${n} pendiente${n === 1 ? '' : 's'}`}>
                <span className="tb-av" style={{ background: m.rol_color || '#2E37FF' }}>{iniciales(m.nombre)}</span>
                <span>{m.nombre}</span>
                <b>{n}</b>
              </button>
            );
          })}
          {conteos.sinAsignar > 0 && (
            <button type="button" className={`tb-persona${filtroDueno === 'sin_asignar' ? ' is-activa' : ''}`}
              onClick={() => setFiltroDueno(filtroDueno === 'sin_asignar' ? 'todos' : 'sin_asignar')}>
              <span>Sin asignar</span><b>{conteos.sinAsignar}</b>
            </button>
          )}
        </div>

        {(proyectosReales.length > 0 || tagsReales.length > 0) && (
          <div className="tb-miembros" aria-label="Filtrar por proyecto o etiqueta">
            {proyectosReales.length > 0 && (
              <>
                <span className="tb-miembros__etiq"><FiFolder aria-hidden="true" /> Proyectos:</span>
                {proyectosReales.map((p) => {
                  const act = filtroProyecto === p;
                  return (
                    <button key={p} type="button" className={`nt-pill${act ? ' is-on' : ''}`}
                      onClick={() => setFiltroProyecto(act ? 'todos' : p)}>
                      <i style={{ background: colorPorTexto(p) }} aria-hidden="true" /> {p}
                      {conteoProyectos[p] > 0 && <b>{conteoProyectos[p]}</b>}
                    </button>
                  );
                })}
              </>
            )}
            {tagsReales.length > 0 && (
              <>
                <span className="tb-miembros__etiq" style={{ marginLeft: proyectosReales.length ? 6 : 0 }}><FiTag aria-hidden="true" /> Tags:</span>
                {tagsReales.map((tag) => {
                  const act = filtroEtiqueta === tag;
                  return (
                    <button key={tag} type="button" className={`nt-pill nt-pill--tag${act ? ' is-on' : ''}`}
                      onClick={() => setFiltroEtiqueta(act ? 'todas' : tag)}>
                      #{tag}{conteoTags[tag] > 0 && <b>{conteoTags[tag]}</b>}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}
      </div>

      {/* Formulario para crear / editar columna de Estado */}
      {colEdit && (
        <form className="tb-col-form" onSubmit={guardarCol}>
          <div className="tb-col-form__fila">
            <label className="tb-campo">
              <span>{colEdit.id ? 'Nombre del estado' : 'Nuevo estado (columna)'}</span>
              <input className="ld-campo" required maxLength={60} autoFocus placeholder="Ej. Bloqueado, Esperando cliente…"
                value={colEdit.nombre} onChange={(e) => setColEdit((x) => ({ ...x, nombre: e.target.value }))} />
            </label>
            <div className="tb-campo">
              <span>Color</span>
              <div className="tb-colores">
                {COLORES_COL.map((c) => (
                  <button key={c} type="button" className={`tb-color${colEdit.color === c ? ' is-on' : ''}`}
                    style={{ background: c }} aria-label={`Color ${c}`} onClick={() => setColEdit((x) => ({ ...x, color: c }))} />
                ))}
              </div>
            </div>
            <label className="tb-check-final">
              <input type="checkbox" checked={Boolean(colEdit.es_final)}
                onChange={(e) => setColEdit((x) => ({ ...x, es_final: e.target.checked }))} />
              <span>Marca tareas como terminadas</span>
            </label>
          </div>
          <div className="tb-col-form__acc">
            {colEdit.id && (
              <button type="button" className="ld-btn tb-btn-peligro" onClick={() => eliminarCol(colEdit)}>
                <FiTrash2 aria-hidden="true" /> Eliminar estado
              </button>
            )}
            <span className="tb-espacio" />
            <button type="button" className="ld-btn" onClick={() => setColEdit(null)}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario">Guardar</button>
          </div>
        </form>
      )}

      {/* ── 4. Contenido según la vista seleccionada ── */}
      {cargando && !columnas.length ? (
        <p className="pn-nota">Cargando tareas…</p>
      ) : tipoVista === 'board' ? (
        <VistaTablero
          grupos={grupos}
          agrupar={agruparEfectivo}
          mapaCols={mapaCols}
          mapaMiembros={mapaMiembros}
          miembros={miembros}
          arrastrando={arrastrando}
          sobreGrupo={sobreGrupo}
          setArrastrando={setArrastrando}
          setSobreGrupo={setSobreGrupo}
          moverAGrupo={moverAGrupo}
          moverPaso={moverPaso}
          abrirDrawer={abrirDrawer}
          setColEdit={setColEdit}
          rapidaGrupo={rapidaGrupo}
          rapidaTit={rapidaTit}
          rapidaAsig={rapidaAsig}
          rapidaProy={rapidaProy}
          setRapidaTit={setRapidaTit}
          setRapidaAsig={setRapidaAsig}
          setRapidaProy={setRapidaProy}
          setRapidaGrupo={setRapidaGrupo}
          abrirRapida={abrirRapida}
          crearRapida={crearRapida}
          guardandoRapida={guardandoRapida}
          crono={crono}
          segundosDeTarea={segundosDeTarea}
          alternarCrono={alternarCrono}
        />
      ) : tipoVista === 'table' ? (
        <VistaTabla
          grupos={grupos}
          agrupar={agruparEfectivo}
          columnas={columnas}
          miembros={miembros}
          mapaCols={mapaCols}
          colapsados={colapsados}
          toggleColapsar={toggleColapsar}
          actualizarCampo={actualizarCampo}
          abrirDrawer={abrirDrawer}
          crono={crono}
          segundosDeTarea={segundosDeTarea}
          alternarCrono={alternarCrono}
        />
      ) : tipoVista === 'list' ? (
        <VistaLista
          grupos={grupos}
          agrupar={agruparEfectivo}
          mapaCols={mapaCols}
          mapaMiembros={mapaMiembros}
          colapsados={colapsados}
          toggleColapsar={toggleColapsar}
          abrirDrawer={abrirDrawer}
          crono={crono}
          segundosDeTarea={segundosDeTarea}
          alternarCrono={alternarCrono}
        />
      ) : (
        <VistaCalendario
          tareas={tareasFiltradas}
          mapaCols={mapaCols}
          mapaMiembros={mapaMiembros}
          calMes={calMes}
          setCalMes={setCalMes}
          abrirDrawer={abrirDrawer}
        />
      )}

      <datalist id="tb-proyectos-list">
        {proyectosSugeridos.map((p) => <option key={p} value={p} />)}
      </datalist>

      {editando && (
        <DrawerTarea
          inicial={editando}
          columnas={columnas}
          miembros={miembros}
          proyectos={proyectosSugeridos}
          tagsExistentes={tagsReales}
          yo={yo}
          esAdmin={esAdmin}
          cronoActivo={crono?.tareaId === editando.id}
          segundosTotales={segundosDeTarea(editando)}
          alAlternarCrono={() => alternarCrono(editando)}
          alSumarTiempo={(seg) => sumarTiempo(editando.id, seg)}
          alCambiarComentarios={(delta) => ajustarConteoComentarios(editando.id, delta)}
          cerrar={() => setEditando(null)}
          alGuardar={async (id, datos) => {
            await guardarTarea(id, datos);
            setEditando(null);
            setAviso(id ? 'Tarea actualizada.' : 'Tarea creada.');
            await cargar();
            notificarCambio();
          }}
          alDuplicar={async (id) => {
            await duplicarTarea(id);
            setEditando(null);
            setAviso('Tarea duplicada en la misma columna.');
            await cargar();
            notificarCambio();
          }}
          alBorrar={async (id) => {
            if (crono?.tareaId === id) setCrono(null);
            await borrarTarea(id);
            setEditando(null);
            setAviso('Tarea eliminada.');
            await cargar();
            notificarCambio();
          }}
        />
      )}
    </div>
  );
}

// ── VISTA 1: TABLERO (agrupable por Estado, Proyecto, Responsable, Prioridad o Etiqueta) ─────────────────────
function VistaTablero({
  grupos, agrupar, mapaCols, mapaMiembros, miembros, arrastrando, sobreGrupo, setArrastrando, setSobreGrupo,
  moverAGrupo, moverPaso, abrirDrawer, setColEdit, rapidaGrupo, rapidaTit, rapidaAsig, rapidaProy,
  setRapidaTit, setRapidaAsig, setRapidaProy, setRapidaGrupo, abrirRapida, crearRapida, guardandoRapida,
  crono, segundosDeTarea, alternarCrono,
}) {
  return (
    <div className="tb-tablero">
      {grupos.map((g, gIdx) => {
        const cayendo = sobreGrupo === g.id;
        return (
          <section
            key={g.id}
            className={`tb-col${cayendo ? ' is-sobre' : ''}${g.esFinal ? ' is-final' : ''}`}
            style={{ '--col-color': g.color }}
            onDragOver={(e) => { e.preventDefault(); if (sobreGrupo !== g.id) setSobreGrupo(g.id); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSobreGrupo(null); }}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData('text/plain') || arrastrando;
              setSobreGrupo(null);
              setArrastrando(null);
              if (id) moverAGrupo(id, g);
            }}
          >
            <header className="tb-col__cab">
              {g.avatar
                ? <span className="tb-av tb-av--sm" style={{ background: g.color }}>{g.avatar}</span>
                : <span className="tb-col__dot" aria-hidden="true" />}
              <h2>{g.nombre}</h2>
              <b className="tb-col__n">{g.items.length}</b>
              {agrupar === 'estado' && g.columna && (
                <button type="button" className="pn-ico pn-ico--chico tb-col__ed" title="Editar estado"
                  aria-label={`Editar ${g.nombre}`}
                  onClick={() => setColEdit({ id: g.columna.id, nombre: g.columna.nombre, color: g.columna.color, es_final: g.columna.es_final })}>
                  <FiEdit2 aria-hidden="true" />
                </button>
              )}
            </header>

            <div className="tb-col__lista">
              {g.items.map((t) => {
                const dueno = mapaMiembros[t.asignado_a];
                const colObj = mapaCols[t.columna_id];
                const prio = MAPA_PRIO[t.prioridad] ?? MAPA_PRIO.media;
                const dias = colObj?.es_final ? null : diasHasta(t.fecha_limite);
                const totalCheck = Array.isArray(t.checklist) ? t.checklist.length : 0;
                const hechasCheck = totalCheck ? t.checklist.filter((x) => x.hecha).length : 0;
                const comN = Number(t.comentarios_count) || 0;
                const segT = segundosDeTarea(t);
                const cronoOn = crono?.tareaId === t.id;
                return (
                  <article
                    key={t.id}
                    className={`tb-card${arrastrando === t.id ? ' is-arrastrando' : ''}${cronoOn ? ' is-crono' : ''}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', t.id);
                      setArrastrando(t.id);
                    }}
                    onDragEnd={() => { setArrastrando(null); setSobreGrupo(null); }}
                    onClick={() => abrirDrawer(t)}
                  >
                    <div className="tb-card__tags">
                      {agrupar !== 'estado' && colObj && (
                        <span className="nt-est-pill" style={{ '--est-c': colObj.color }}>
                          <i aria-hidden="true" /> {colObj.nombre}
                        </span>
                      )}
                      {agrupar !== 'prioridad' && <span className={`tb-prio is-${prio.tono}`}>{prio.t}</span>}
                      {agrupar !== 'proyecto' && t.proyecto && <span className="tb-proy"><FiFolder aria-hidden="true" /> {t.proyecto}</span>}
                      {(t.etiquetas ?? []).slice(0, 3).map((et) => <span key={et} className="tb-etq">#{et}</span>)}
                    </div>

                    <h3 className="tb-card__tit">{t.titulo}</h3>

                    {(t.fecha_limite || totalCheck > 0 || comN > 0 || segT > 0 || cronoOn) && (
                      <div className="tb-card__meta">
                        {t.fecha_limite && (
                          <span className={`tb-fecha${dias !== null && dias < 0 ? ' is-vencida' : dias !== null && dias <= 1 ? ' is-pronto' : ''}`}>
                            <FiCalendar aria-hidden="true" /> {fechaCorta(t.fecha_limite)}
                            {dias !== null && dias < 0 ? ` (${Math.abs(dias)}d atraso)` : dias === 0 ? ' · Hoy' : ''}
                          </span>
                        )}
                        {totalCheck > 0 && (
                          <span className={`tb-chk${hechasCheck === totalCheck ? ' is-ok' : ''}`}>
                            <FiCheckSquare aria-hidden="true" /> {hechasCheck}/{totalCheck}
                          </span>
                        )}
                        {comN > 0 && (
                          <span className="tb-com-badge" title={`${comN} comentario${comN === 1 ? '' : 's'}`}>
                            <FiMessageSquare aria-hidden="true" /> {comN}
                          </span>
                        )}
                        {(segT > 0 || cronoOn) && (
                          <span className={`tb-tiempo-pill${cronoOn ? ' is-activo' : ''}`}>
                            <FiClock aria-hidden="true" /> {formatoTiempo(segT, cronoOn)}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="tb-card__pie">
                      {dueno ? (
                        <span className="tb-dueno" title={`Asignada a ${dueno.nombre} (${dueno.correo})`}>
                          <span className="tb-av tb-av--sm" style={{ background: dueno.rol_color || '#2E37FF' }}>{iniciales(dueno.nombre)}</span>
                          <b>{dueno.nombre}</b>
                        </span>
                      ) : (
                        <span className="tb-dueno is-vacio">Sin asignar</span>
                      )}
                      <div className="tb-mover" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className={`tb-mover__btn tb-timer-btn${cronoOn ? ' is-activo' : ''}`}
                          title={cronoOn ? 'Detener y guardar tiempo' : 'Iniciar cronómetro'}
                          aria-label={cronoOn ? 'Detener cronómetro' : 'Iniciar cronómetro'}
                          onClick={(e) => alternarCrono(t, e)}>
                          {cronoOn ? <FiSquare aria-hidden="true" /> : <FiPlay aria-hidden="true" />}
                        </button>
                        {gIdx > 0 && (
                          <button type="button" className="tb-mover__btn" title={`Mover a ${grupos[gIdx - 1].nombre}`}
                            aria-label={`Mover a ${grupos[gIdx - 1].nombre}`} onClick={() => moverPaso(t, -1)}>
                            <FiArrowLeft aria-hidden="true" />
                          </button>
                        )}
                        {gIdx < grupos.length - 1 && (
                          <button type="button" className="tb-mover__btn" title={`Mover a ${grupos[gIdx + 1].nombre}`}
                            aria-label={`Mover a ${grupos[gIdx + 1].nombre}`} onClick={() => moverPaso(t, 1)}>
                            <FiArrowRight aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}

              {!g.items.length && rapidaGrupo !== g.id && (
                <p className="tb-col__vacio">Arrastra aquí o agrega una tarea.</p>
              )}
            </div>

            {rapidaGrupo === g.id ? (
              <form className="tb-rapida" onSubmit={(e) => crearRapida(e, g)}>
                <textarea className="ld-campo" rows={2} required autoFocus maxLength={180}
                  placeholder="¿Qué hay que hacer?" value={rapidaTit}
                  onChange={(e) => setRapidaTit(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); crearRapida(e, g); } }} />
                <div className="tb-rapida__campos">
                  <select className="ld-campo" value={rapidaAsig} onChange={(e) => setRapidaAsig(e.target.value)} aria-label="Asignar a">
                    <option value="">Sin asignar</option>
                    {miembros.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                  </select>
                  <input className="ld-campo" list="tb-proyectos-list" maxLength={80} placeholder="Proyecto (opc.)"
                    value={rapidaProy} onChange={(e) => setRapidaProy(e.target.value)} />
                </div>
                <div className="tb-rapida__acc">
                  <button type="submit" className="ld-btn ld-btn--primario" disabled={guardandoRapida || !rapidaTit.trim()}>
                    {guardandoRapida ? 'Agregando…' : 'Agregar'}
                  </button>
                  <button type="button" className="pn-ico pn-ico--chico" aria-label="Cancelar" onClick={() => setRapidaGrupo(null)}>
                    <FiX aria-hidden="true" />
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" className="tb-col__mas" onClick={() => abrirRapida(g)}>
                <FiPlus aria-hidden="true" /> Agregar tarea
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ── VISTA 2: TABLA ESTILO NOTION (edición rápida en línea + grupos colapsables) ──────────────────────────────
function VistaTabla({
  grupos, agrupar, columnas, miembros, mapaCols, colapsados, toggleColapsar, actualizarCampo, abrirDrawer,
  crono, segundosDeTarea, alternarCrono,
}) {
  const preDeGrupo = (g) => {
    if (agrupar === 'estado') return { columna_id: g.id };
    if (agrupar === 'proyecto') return { proyecto: g.valor ?? '' };
    if (agrupar === 'responsable') return { asignado_a: g.valor ?? '' };
    if (agrupar === 'prioridad') return { prioridad: g.valor };
    if (agrupar === 'etiqueta' && g.valor) return { etiquetas: [g.valor] };
    return {};
  };

  return (
    <div className="nt-grupos">
      {grupos.map((g) => {
        const cerrado = Boolean(colapsados[g.id]);
        return (
          <section key={g.id} className="nt-grupo">
            {agrupar !== 'ninguno' && (
              <header className="nt-grupo__cab">
                <button type="button" className="nt-grupo__toggle" onClick={() => toggleColapsar(g.id)} aria-expanded={!cerrado}>
                  {cerrado ? <FiChevronRight aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}
                  {g.avatar
                    ? <span className="tb-av tb-av--sm" style={{ background: g.color }}>{g.avatar}</span>
                    : <span className="tb-col__dot" style={{ background: g.color }} aria-hidden="true" />}
                  <b>{g.nombre}</b>
                  <span className="nt-grupo__n">{g.items.length}</span>
                </button>
                <button type="button" className="nt-grupo__mas" onClick={() => abrirDrawer(null, preDeGrupo(g))}>
                  <FiPlus aria-hidden="true" /> Nueva
                </button>
              </header>
            )}
            {!cerrado && (
              <div className="nt-tabla-wrap">
                <table className="nt-tabla">
                  <thead>
                    <tr>
                      <th>Tarea</th>
                      <th>Estado</th>
                      <th>Responsable</th>
                      <th>Proyecto</th>
                      <th>Prioridad</th>
                      <th>Etiquetas</th>
                      <th>Fecha límite</th>
                      <th>Tiempo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.length === 0 ? (
                      <tr><td colSpan={8} className="nt-tabla__vacio">Sin tareas en este grupo.</td></tr>
                    ) : g.items.map((t) => {
                      const colObj = mapaCols[t.columna_id];
                      const dias = colObj?.es_final ? null : diasHasta(t.fecha_limite);
                      const totalCheck = Array.isArray(t.checklist) ? t.checklist.length : 0;
                      const hechasCheck = totalCheck ? t.checklist.filter((x) => x.hecha).length : 0;
                      const comN = Number(t.comentarios_count) || 0;
                      const segT = segundosDeTarea(t);
                      const cronoOn = crono?.tareaId === t.id;
                      return (
                        <tr key={t.id}>
                          <td className="nt-td-tit">
                            <button type="button" className="nt-tit-btn" onClick={() => abrirDrawer(t)}>
                              <b>{t.titulo}</b>
                              {totalCheck > 0 && (
                                <span className={`tb-chk${hechasCheck === totalCheck ? ' is-ok' : ''}`}>
                                  <FiCheckSquare aria-hidden="true" /> {hechasCheck}/{totalCheck}
                                </span>
                              )}
                              {comN > 0 && (
                                <span className="tb-com-badge" title={`${comN} comentario${comN === 1 ? '' : 's'}`}>
                                  <FiMessageSquare aria-hidden="true" /> {comN}
                                </span>
                              )}
                            </button>
                          </td>
                          <td>
                            <select className="nt-inline-sel" value={t.columna_id} aria-label="Estado"
                              style={{ '--dot': colObj?.color ?? '#2E37FF' }}
                              onChange={(e) => actualizarCampo(t, { columna_id: e.target.value })}>
                              {columnas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                            </select>
                          </td>
                          <td>
                            <select className="nt-inline-sel" value={t.asignado_a ?? ''} aria-label="Responsable"
                              onChange={(e) => actualizarCampo(t, { asignado_a: e.target.value || null })}>
                              <option value="">Sin asignar</option>
                              {miembros.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                            </select>
                          </td>
                          <td>
                            {t.proyecto
                              ? <span className="tb-proy"><FiFolder aria-hidden="true" /> {t.proyecto}</span>
                              : <span className="nt-vacio">—</span>}
                          </td>
                          <td>
                            <select className={`nt-inline-sel is-prio-${MAPA_PRIO[t.prioridad]?.tono ?? 'azul'}`}
                              value={t.prioridad} aria-label="Prioridad"
                              onChange={(e) => actualizarCampo(t, { prioridad: e.target.value })}>
                              {PRIORIDADES.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}
                            </select>
                          </td>
                          <td>
                            <div className="nt-td-tags">
                              {(t.etiquetas ?? []).length
                                ? t.etiquetas.map((et) => <span key={et} className="tb-etq">#{et}</span>)
                                : <span className="nt-vacio">—</span>}
                            </div>
                          </td>
                          <td>
                            <input type="date" className={`nt-inline-date${dias !== null && dias < 0 ? ' is-vencida' : ''}`}
                              value={t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : ''}
                              aria-label="Fecha límite"
                              onChange={(e) => actualizarCampo(t, { fecha_limite: e.target.value || null })} />
                          </td>
                          <td>
                            <button type="button" className={`tb-tiempo-btn${cronoOn ? ' is-activo' : ''}`}
                              title={cronoOn ? 'Detener y guardar tiempo' : 'Iniciar cronómetro'}
                              onClick={(e) => alternarCrono(t, e)}>
                              {cronoOn ? <FiSquare aria-hidden="true" /> : <FiPlay aria-hidden="true" />}
                              <span>{segT > 0 || cronoOn ? formatoTiempo(segT, cronoOn) : 'Iniciar'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ── VISTA 3: LISTA COMPACTA ESTILO NOTION (agrupada y colapsable) ────────────────────────────────────────────
function VistaLista({
  grupos, agrupar, mapaCols, mapaMiembros, colapsados, toggleColapsar, abrirDrawer,
  crono, segundosDeTarea, alternarCrono,
}) {
  const preDeGrupo = (g) => {
    if (agrupar === 'estado') return { columna_id: g.id };
    if (agrupar === 'proyecto') return { proyecto: g.valor ?? '' };
    if (agrupar === 'responsable') return { asignado_a: g.valor ?? '' };
    if (agrupar === 'prioridad') return { prioridad: g.valor };
    if (agrupar === 'etiqueta' && g.valor) return { etiquetas: [g.valor] };
    return {};
  };

  return (
    <div className="nt-grupos">
      {grupos.map((g) => {
        const cerrado = Boolean(colapsados[g.id]);
        return (
          <section key={g.id} className="nt-grupo">
            {agrupar !== 'ninguno' && (
              <header className="nt-grupo__cab">
                <button type="button" className="nt-grupo__toggle" onClick={() => toggleColapsar(g.id)} aria-expanded={!cerrado}>
                  {cerrado ? <FiChevronRight aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}
                  {g.avatar
                    ? <span className="tb-av tb-av--sm" style={{ background: g.color }}>{g.avatar}</span>
                    : <span className="tb-col__dot" style={{ background: g.color }} aria-hidden="true" />}
                  <b>{g.nombre}</b>
                  <span className="nt-grupo__n">{g.items.length}</span>
                </button>
                <button type="button" className="nt-grupo__mas" onClick={() => abrirDrawer(null, preDeGrupo(g))}>
                  <FiPlus aria-hidden="true" /> Nueva
                </button>
              </header>
            )}
            {!cerrado && (
              <ul className="nt-lista">
                {g.items.length === 0 ? (
                  <li className="nt-lista__vacio">Sin tareas aquí.</li>
                ) : g.items.map((t) => {
                  const colObj = mapaCols[t.columna_id];
                  const dueno = mapaMiembros[t.asignado_a];
                  const prio = MAPA_PRIO[t.prioridad] ?? MAPA_PRIO.media;
                  const dias = colObj?.es_final ? null : diasHasta(t.fecha_limite);
                  const totalCheck = Array.isArray(t.checklist) ? t.checklist.length : 0;
                  const hechasCheck = totalCheck ? t.checklist.filter((x) => x.hecha).length : 0;
                  const comN = Number(t.comentarios_count) || 0;
                  const segT = segundosDeTarea(t);
                  const cronoOn = crono?.tareaId === t.id;
                  return (
                    <li key={t.id} className="nt-lista__li">
                      <button type="button" className="nt-lista__row" onClick={() => abrirDrawer(t)}>
                        <span className="nt-lista__tit">
                          <span className="tb-col__dot" style={{ background: colObj?.color ?? '#2E37FF' }} aria-hidden="true" />
                          <b>{t.titulo}</b>
                        </span>
                        <span className="nt-lista__props">
                          {agrupar !== 'estado' && colObj && (
                            <span className="nt-est-pill" style={{ '--est-c': colObj.color }}><i aria-hidden="true" /> {colObj.nombre}</span>
                          )}
                          {t.proyecto && <span className="tb-proy"><FiFolder aria-hidden="true" /> {t.proyecto}</span>}
                          {(t.etiquetas ?? []).map((et) => <span key={et} className="tb-etq">#{et}</span>)}
                          <span className={`tb-prio is-${prio.tono}`}>{prio.t}</span>
                          {totalCheck > 0 && (
                            <span className={`tb-chk${hechasCheck === totalCheck ? ' is-ok' : ''}`}>
                              <FiCheckSquare aria-hidden="true" /> {hechasCheck}/{totalCheck}
                            </span>
                          )}
                          {comN > 0 && (
                            <span className="tb-com-badge" title={`${comN} comentario${comN === 1 ? '' : 's'}`}>
                              <FiMessageSquare aria-hidden="true" /> {comN}
                            </span>
                          )}
                          {(segT > 0 || cronoOn) && (
                            <span className={`tb-tiempo-pill${cronoOn ? ' is-activo' : ''}`}>
                              <FiClock aria-hidden="true" /> {formatoTiempo(segT, cronoOn)}
                            </span>
                          )}
                          {t.fecha_limite && (
                            <span className={`tb-fecha${dias !== null && dias < 0 ? ' is-vencida' : dias !== null && dias <= 1 ? ' is-pronto' : ''}`}>
                              <FiCalendar aria-hidden="true" /> {fechaCorta(t.fecha_limite)}
                            </span>
                          )}
                          {dueno ? (
                            <span className="tb-dueno">
                              <span className="tb-av tb-av--sm" style={{ background: dueno.rol_color || '#2E37FF' }}>{iniciales(dueno.nombre)}</span>
                              <b>{dueno.nombre}</b>
                            </span>
                          ) : <span className="tb-dueno is-vacio">Sin asignar</span>}
                        </span>
                      </button>
                      <button type="button" className={`tb-mover__btn tb-timer-btn nt-lista__play${cronoOn ? ' is-activo' : ''}`}
                        title={cronoOn ? 'Detener y guardar tiempo' : 'Iniciar cronómetro'}
                        aria-label={cronoOn ? 'Detener cronómetro' : 'Iniciar cronómetro'}
                        onClick={(e) => alternarCrono(t, e)}>
                        {cronoOn ? <FiSquare aria-hidden="true" /> : <FiPlay aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ── VISTA 4: CALENDARIO MENSUAL ESTILO NOTION ────────────────────────────────────────────────────────────────
function VistaCalendario({ tareas, mapaCols, mapaMiembros, calMes, setCalMes, abrirDrawer }) {
  const { y, m } = calMes;
  const hoy = hoyYmd();
  const nombreMes = new Date(y, m, 1).toLocaleDateString('es-VE', { month: 'long', year: 'numeric' });

  const celdas = useMemo(() => {
    const primero = new Date(y, m, 1);
    const offset = (primero.getDay() + 6) % 7; // lunes = 0
    const diasMes = new Date(y, m + 1, 0).getDate();
    const total = Math.ceil((offset + diasMes) / 7) * 7;
    const out = [];
    for (let i = 0; i < total; i += 1) {
      const d = new Date(y, m, 1 - offset + i);
      const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({ ymd, dia: d.getDate(), delMes: d.getMonth() === m });
    }
    return out;
  }, [y, m]);

  const porDia = useMemo(() => {
    const map = {};
    tareas.forEach((t) => {
      if (!t.fecha_limite) return;
      const k = String(t.fecha_limite).slice(0, 10);
      (map[k] ??= []).push(t);
    });
    return map;
  }, [tareas]);

  const sinFecha = useMemo(() => tareas.filter((t) => !t.fecha_limite), [tareas]);

  const moverMes = (delta) => {
    const d = new Date(y, m + delta, 1);
    setCalMes({ y: d.getFullYear(), m: d.getMonth() });
  };

  return (
    <div className="nt-cal-wrap">
      <div className="nt-cal-cab">
        <h2>{nombreMes.charAt(0).toUpperCase() + nombreMes.slice(1)}</h2>
        <div className="nt-cal-nav">
          <button type="button" className="ld-btn" onClick={() => { const d = new Date(); setCalMes({ y: d.getFullYear(), m: d.getMonth() }); }}>Hoy</button>
          <button type="button" className="pn-ico pn-ico--chico" aria-label="Mes anterior" onClick={() => moverMes(-1)}><FiChevronLeft aria-hidden="true" /></button>
          <button type="button" className="pn-ico pn-ico--chico" aria-label="Mes siguiente" onClick={() => moverMes(1)}><FiChevronRight aria-hidden="true" /></button>
        </div>
      </div>

      <div className="nt-cal-grid">
        {DIAS_SEMANA.map((d) => <div key={d} className="nt-cal-dow">{d}</div>)}
        {celdas.map((c) => {
          const items = porDia[c.ymd] ?? [];
          const esHoy = c.ymd === hoy;
          return (
            <div key={c.ymd} className={`nt-cal-celda${c.delMes ? '' : ' is-fuera'}${esHoy ? ' is-hoy' : ''}`}>
              <div className="nt-cal-celda__top">
                <span className="nt-cal-num">{c.dia}</span>
                <button type="button" className="nt-cal-add" title={`Crear tarea para el ${fechaCorta(c.ymd)}`}
                  aria-label={`Crear tarea para ${c.ymd}`} onClick={() => abrirDrawer(null, { fecha_limite: c.ymd })}>
                  <FiPlus aria-hidden="true" />
                </button>
              </div>
              <div className="nt-cal-items">
                {items.map((t) => {
                  const colObj = mapaCols[t.columna_id];
                  const dueno = mapaMiembros[t.asignado_a];
                  return (
                    <button key={t.id} type="button" className="nt-cal-item"
                      style={{ borderLeftColor: colObj?.color ?? '#2E37FF' }}
                      onClick={() => abrirDrawer(t)}
                      title={`${t.titulo}${dueno ? ` · ${dueno.nombre}` : ''}${t.proyecto ? ` · ${t.proyecto}` : ''}`}>
                      {dueno && <span className="nt-cal-av" style={{ background: dueno.rol_color || '#2E37FF' }}>{iniciales(dueno.nombre)}</span>}
                      <span>{t.titulo}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {sinFecha.length > 0 && (
        <section className="nt-cal-sinfecha">
          <h3>Sin fecha límite ({sinFecha.length})</h3>
          <div className="nt-cal-sinfecha__lista">
            {sinFecha.map((t) => {
              const dueno = mapaMiembros[t.asignado_a];
              return (
                <button key={t.id} type="button" className="nt-pill" onClick={() => abrirDrawer(t)}>
                  <i style={{ background: mapaCols[t.columna_id]?.color ?? '#2E37FF' }} aria-hidden="true" />
                  <span>{t.titulo}</span>
                  {dueno && <b>{dueno.nombre}</b>}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ── Panel lateral para crear o editar una tarea ──────────────────────────────────────────────────────────────
function DrawerTarea({
  inicial, columnas, miembros, proyectos, tagsExistentes, yo, esAdmin,
  cronoActivo, segundosTotales, alAlternarCrono, alSumarTiempo, alCambiarComentarios,
  cerrar, alGuardar, alDuplicar, alBorrar,
}) {
  const [f, setF] = useState(inicial);
  const [nuevoItem, setNuevoItem] = useState('');
  const [nuevaEtq, setNuevaEtq] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  // comentarios de la tarea (solo cuando ya existe)
  const [comentarios, setComentarios] = useState([]);
  const [cargandoCom, setCargandoCom] = useState(Boolean(inicial?.id));
  const [nuevoCom, setNuevoCom] = useState('');
  const [enviandoCom, setEnviandoCom] = useState(false);
  const [errCom, setErrCom] = useState('');

  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [cerrar]);

  const cargarComentarios = useCallback(async () => {
    if (!inicial?.id) return;
    setCargandoCom(true);
    try {
      const lista = await listarComentariosTarea(inicial.id);
      setComentarios(lista);
      setErrCom('');
    } catch (e) {
      setErrCom(mensajeDeError(e));
    }
    setCargandoCom(false);
  }, [inicial?.id]);

  useEffect(() => { cargarComentarios(); }, [cargarComentarios]);

  const publicarComentario = async () => {
    const txt = nuevoCom.trim();
    if (!f.id || !txt || enviandoCom) return;
    setEnviandoCom(true);
    setErrCom('');
    try {
      await agregarComentarioTarea(f.id, txt);
      setNuevoCom('');
      if (alCambiarComentarios) alCambiarComentarios(1);
      await cargarComentarios();
    } catch (e) {
      setErrCom(mensajeDeError(e));
    }
    setEnviandoCom(false);
  };

  const eliminarComentario = async (c) => {
    if (!window.confirm('¿Eliminar este comentario?')) return;
    try {
      await borrarComentarioTarea(c.id);
      setComentarios((l) => l.filter((x) => x.id !== c.id));
      if (alCambiarComentarios) alCambiarComentarios(-1);
    } catch (e) {
      setErrCom(mensajeDeError(e));
    }
  };

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const agregarCheck = () => {
    const txt = nuevoItem.trim();
    if (!txt) return;
    set('checklist', [...(f.checklist ?? []), { id: `ck-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, texto: txt, hecha: false }]);
    setNuevoItem('');
  };

  const toggleCheck = (id) => {
    set('checklist', (f.checklist ?? []).map((x) => (x.id === id ? { ...x, hecha: !x.hecha } : x)));
  };

  const quitarCheck = (id) => {
    set('checklist', (f.checklist ?? []).filter((x) => x.id !== id));
  };

  const agregarEtq = (txtRaw) => {
    const txt = String(txtRaw ?? nuevaEtq).trim().replace(/^#/, '').slice(0, 30);
    if (!txt || (f.etiquetas ?? []).includes(txt)) { setNuevaEtq(''); return; }
    set('etiquetas', [...(f.etiquetas ?? []), txt]);
    setNuevaEtq('');
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.titulo.trim()) { setErr('Escribe el título de la tarea.'); return; }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id ?? null, {
        columna_id: f.columna_id,
        titulo: f.titulo.trim(),
        descripcion: f.descripcion.trim(),
        asignado_a: f.asignado_a || null,
        proyecto: f.proyecto.trim() || null,
        prioridad: f.prioridad,
        fecha_limite: f.fecha_limite || null,
        checklist: f.checklist ?? [],
        etiquetas: f.etiquetas ?? [],
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const duplicar = async () => {
    if (!f.id) return;
    setGuardando(true);
    setErr('');
    try { await alDuplicar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar la tarea «${f.titulo}»?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const hechas = (f.checklist ?? []).filter((x) => x.hecha).length;
  const totalCheck = (f.checklist ?? []).length;
  const sugerenciasTags = [...new Set([...tagsExistentes, 'App', 'Web', 'Diseño', 'Backend', 'Contrato', 'Pago', 'Marketing', 'Cliente'])]
    .filter((t) => !(f.etiquetas ?? []).includes(t));

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar tarea' : 'Nueva tarea'}</span>
            <h2>{f.titulo.trim() || 'Sin título'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          {f.id && (
            <div className={`tb-crono-caja${cronoActivo ? ' is-activo' : ''}`}>
              <div className="tb-crono-caja__info">
                <FiClock aria-hidden="true" />
                <div>
                  <span>Tiempo trabajado</span>
                  <strong>{segundosTotales > 0 || cronoActivo ? formatoTiempo(segundosTotales, cronoActivo) : '00:00'}</strong>
                </div>
              </div>
              <div className="tb-crono-caja__acc">
                <button type="button" className={`ld-btn${cronoActivo ? ' ld-btn--primario' : ''}`} onClick={alAlternarCrono}>
                  {cronoActivo ? <><FiSquare aria-hidden="true" /> Detener</> : <><FiPlay aria-hidden="true" /> Iniciar</>}
                </button>
                <button type="button" className="ld-btn" title="Sumar 15 minutos manualmente" onClick={() => alSumarTiempo(900)}>
                  +15m
                </button>
              </div>
            </div>
          )}

          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo">
              <span className="pn-campo__nombre">Título de la tarea</span>
              <input className="ld-campo pn-grande" required maxLength={180} value={f.titulo}
                placeholder="Ej. Publicar actualización OTA de Set Point"
                onChange={(e) => set('titulo', e.target.value)} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Estado (columna)</span>
              <select className="ld-campo" value={f.columna_id} onChange={(e) => set('columna_id', e.target.value)}>
                {columnas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">¿A quién le pertenece?</span>
              <select className="ld-campo" value={f.asignado_a} onChange={(e) => set('asignado_a', e.target.value)}>
                <option value="">Sin asignar</option>
                {miembros.map((m) => (
                  <option key={m.id} value={m.id}>{m.nombre} ({m.rol_nombre})</option>
                ))}
              </select>
            </label>

            <div className="pn-campo">
              <span className="pn-campo__nombre">Prioridad</span>
              <div className="pn-segmento">
                {PRIORIDADES.map((p) => (
                  <button key={p.k} type="button" className={f.prioridad === p.k ? 'is-elegida' : ''}
                    onClick={() => set('prioridad', p.k)}>
                    <b>{p.t}</b>
                  </button>
                ))}
              </div>
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Proyecto / Cliente <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo" list="tb-proyectos-drawer" maxLength={80} value={f.proyecto}
                placeholder="Ej. ViaGO, Set Point, Carlos Sierra"
                onChange={(e) => set('proyecto', e.target.value)} />
              <datalist id="tb-proyectos-drawer">
                {proyectos.map((p) => <option key={p} value={p} />)}
              </datalist>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Fecha límite <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo" type="date" value={f.fecha_limite} onChange={(e) => set('fecha_limite', e.target.value)} />
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Descripción <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo pn-texto" rows={4} maxLength={4000} value={f.descripcion}
                placeholder="Contexto, enlaces, accesos o detalle de lo que hay que entregar…"
                onChange={(e) => set('descripcion', e.target.value)} />
            </label>

            {/* Checklist */}
            <div className="pn-campo">
              <span className="pn-campo__nombre">
                Lista de pasos {totalCheck > 0 && <span className="pn-opcional">({hechas}/{totalCheck})</span>}
              </span>
              {totalCheck > 0 && (
                <div className="tb-barra-prog"><span style={{ width: `${(100 * hechas) / totalCheck}%` }} /></div>
              )}
              <div className="tb-checklist">
                {(f.checklist ?? []).map((item) => (
                  <div key={item.id} className={`tb-checklist__item${item.hecha ? ' is-hecha' : ''}`}>
                    <label>
                      <input type="checkbox" checked={Boolean(item.hecha)} onChange={() => toggleCheck(item.id)} />
                      <span>{item.texto}</span>
                    </label>
                    <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" aria-label="Quitar paso"
                      onClick={() => quitarCheck(item.id)}><FiX aria-hidden="true" /></button>
                  </div>
                ))}
                <div className="pn-item pn-item--nuevo">
                  <input className="ld-campo" maxLength={160} placeholder="Agregar paso y pulsar +"
                    value={nuevoItem} onChange={(e) => setNuevoItem(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarCheck(); } }} />
                  <button type="button" className="ld-btn" onClick={agregarCheck}><FiPlus aria-hidden="true" /></button>
                </div>
              </div>
            </div>

            {/* Etiquetas (Tags) */}
            <div className="pn-campo">
              <span className="pn-campo__nombre">Etiquetas / Tags <span className="pn-opcional">(opcional)</span></span>
              <div className="tb-etqs-ed">
                {(f.etiquetas ?? []).map((et) => (
                  <span key={et} className="tb-etq-rem">
                    #{et}
                    <button type="button" aria-label={`Quitar ${et}`}
                      onClick={() => set('etiquetas', (f.etiquetas ?? []).filter((x) => x !== et))}>
                      <FiX aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="pn-item pn-item--nuevo" style={{ marginTop: 6 }}>
                <input className="ld-campo" maxLength={30} placeholder="Escribe una etiqueta y pulsa Agregar"
                  value={nuevaEtq} onChange={(e) => setNuevaEtq(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarEtq(); } }} />
                <button type="button" className="ld-btn" onClick={() => agregarEtq()}>Agregar</button>
              </div>
              {sugerenciasTags.length > 0 && (
                <div className="nt-tag-sug">
                  {sugerenciasTags.slice(0, 8).map((s) => (
                    <button key={s} type="button" onClick={() => agregarEtq(s)}>+ #{s}</button>
                  ))}
                </div>
              )}
            </div>

            {/* Hilo de comentarios (notifica Push automáticamente al responsable y creador) */}
            {f.id && (
              <div className="pn-campo tb-comentarios">
                <span className="pn-campo__nombre">
                  <FiMessageSquare aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  Comentarios {comentarios.length > 0 && <span className="pn-opcional">({comentarios.length})</span>}
                </span>
                {errCom && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {errCom}</p>}
                {cargandoCom ? (
                  <p className="tb-com-vacio">Cargando comentarios…</p>
                ) : comentarios.length === 0 ? (
                  <p className="tb-com-vacio">Sin comentarios aún. Escribe un avance o aviso para el responsable.</p>
                ) : (
                  <ul className="tb-com-lista">
                    {comentarios.map((c) => {
                      const puedeBorrar = esAdmin || c.autor_id === yo;
                      return (
                        <li key={c.id} className="tb-com-item">
                          <span className="tb-av tb-av--sm" style={{ background: c.autor_color || '#2E37FF' }}>
                            {iniciales(c.autor_nombre)}
                          </span>
                          <div className="tb-com-item__body">
                            <div className="tb-com-item__cab">
                              <b>{c.autor_nombre}</b>
                              <time>{fechaHoraCorta(c.created_at)}</time>
                              {puedeBorrar && (
                                <button type="button" className="tb-com-del" title="Borrar comentario"
                                  aria-label="Borrar comentario" onClick={() => eliminarComentario(c)}>
                                  <FiTrash2 aria-hidden="true" />
                                </button>
                              )}
                            </div>
                            <p>{c.texto}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="tb-com-form">
                  <textarea className="ld-campo" rows={2} maxLength={2000}
                    placeholder="Escribe un comentario… (⌘+Enter para enviar)"
                    value={nuevoCom} onChange={(e) => setNuevoCom(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        publicarComentario();
                      }
                    }} />
                  <button type="button" className="ld-btn ld-btn--primario tb-com-enviar"
                    disabled={enviandoCom || !nuevoCom.trim()} onClick={publicarComentario}>
                    <FiSend aria-hidden="true" /> {enviandoCom ? 'Enviando…' : 'Comentar'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <>
                <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar tarea" aria-label="Eliminar tarea"
                  disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
                <button type="button" className="pn-ico" title="Duplicar tarea" aria-label="Duplicar tarea"
                  disabled={guardando} onClick={duplicar}><FiCopy aria-hidden="true" /></button>
              </>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Crear tarea'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
