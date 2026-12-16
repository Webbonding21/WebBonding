// Consultas del tablero de tareas estilo Trello (/admin/tareas) y tipos de usuario dinámicos (/admin/equipo).
// Todo pasa por las RPCs de supabase/tareas_roles.sql y la Edge Function «equipo».
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

const EQUIPO_URL = import.meta.env.VITE_EQUIPO_URL || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/equipo`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

// ── Datos demo en memoria (?demo en desarrollo) ─────────────────────────────────────────────────────────────
const DEMO_ROLES = [
  { codigo: 'admin', nombre: 'Administrador', descripcion: 'Acceso total al panel.', color: '#2E37FF', sistema: true, usuarios: 1,
    secciones: ['inicio', 'tareas', 'notas', 'portafolio', 'apps', 'proyectos', 'planes', 'servicios', 'preguntas', 'cifras', 'palabras', 'pilares', 'pasos', 'leads', 'catalogo', 'contratos', 'fiscal', 'finanzas', 'cotizador', 'equipo', 'r4'] },
  { codigo: 'ventas', nombre: 'Ventas', descripcion: 'Tareas, notas, leads, cotizador y R4.', color: '#15803D', sistema: true, usuarios: 1,
    secciones: ['inicio', 'tareas', 'notas', 'leads', 'cotizador', 'r4'] },
  { codigo: 'lectura', nombre: 'Solo lectura', descripcion: 'Tareas, notas y cuentas R4.', color: '#6B7280', sistema: true, usuarios: 1,
    secciones: ['inicio', 'tareas', 'notas', 'r4'] },
];
const DEMO_MIEMBROS = [
  { id: 'demo', nombre: 'Williams Briceño', correo: 'demo@ejemplo.com', rol: 'admin', rol_nombre: 'Administrador', rol_color: '#2E37FF' },
  { id: 'u2', nombre: 'Ventas WB', correo: 'ventas@ejemplo.com', rol: 'ventas', rol_nombre: 'Ventas', rol_color: '#15803D' },
];
const DEMO_COLS = [
  { id: 'c1', nombre: 'Por hacer', color: '#6B7280', orden: 1, es_final: false },
  { id: 'c2', nombre: 'En progreso', color: '#2E37FF', orden: 2, es_final: false },
  { id: 'c3', nombre: 'En revisión', color: '#D97706', orden: 3, es_final: false },
  { id: 'c4', nombre: 'Listo', color: '#15803D', orden: 4, es_final: true },
];
let DEMO_TAREAS = [
  {
    id: 't1', columna_id: 'c1', orden: 1, titulo: 'Enviar sobre de firma a Carlos Sierra',
    descripcion: 'Revisar borrador WB-CSI-2026-001 (3 cuotas) y pulsar Enviar a firmar.',
    asignado_a: 'demo', proyecto: 'Carlos Sierra', prioridad: 'alta', fecha_limite: '2026-11-28',
    checklist: [{ id: 'k1', texto: 'Revisar 3 PDFs', hecha: true }, { id: 'k2', texto: 'Enviar sobre', hecha: false }],
    etiquetas: ['Contrato'], tiempo_seg: 2700, comentarios_count: 1,
  },
  {
    id: 't2', columna_id: 'c2', orden: 1, titulo: 'Entregar 1.º avance App Dueño y Chofer',
    descripcion: 'Marcar avance entregado en /admin/contratos al subir el build de prueba.',
    asignado_a: 'demo', proyecto: 'ViaGO', prioridad: 'urgente', fecha_limite: '2026-11-28',
    checklist: [], etiquetas: ['App'], tiempo_seg: 5400, comentarios_count: 0,
  },
];
let DEMO_COMENTARIOS = [
  {
    id: 'cm1', tarea_id: 't1', autor_id: 'demo', autor_nombre: 'Williams Briceño',
    autor_color: '#2E37FF', texto: 'Los 3 PDFs ya están ajustados a 3 cuotas (40/40/20).',
    created_at: new Date().toISOString(),
  },
];
let DEMO_VISTAS = [
  { id: 'v1', nombre: 'Por proyecto', tipo: 'board', config: { agrupar: 'proyecto', ordenar: 'prioridad', ocultarFinales: false }, orden: 1 },
  { id: 'v2', nombre: 'Por responsable', tipo: 'board', config: { agrupar: 'responsable', ordenar: 'prioridad', ocultarFinales: false }, orden: 2 },
];

// ── Roles / Tipos de usuario ────────────────────────────────────────────────────────────────────────────────
export async function listarRoles() {
  if (DEMO) return DEMO_ROLES.map((r) => ({ ...r, secciones: [...r.secciones] }));
  const { data, error } = await supabaseR4.rpc('listar_roles');
  if (error) throw error;
  return data ?? [];
}

export async function guardarRol({ codigo, nombre, descripcion = '', color = '#2E37FF', secciones = ['inicio', 'tareas'] }) {
  if (DEMO) {
    const idx = DEMO_ROLES.findIndex((r) => r.codigo === codigo);
    const obj = { codigo, nombre, descripcion, color, secciones: [...secciones], sistema: idx >= 0 ? DEMO_ROLES[idx].sistema : false, usuarios: idx >= 0 ? DEMO_ROLES[idx].usuarios : 0 };
    if (idx >= 0) DEMO_ROLES[idx] = obj; else DEMO_ROLES.push(obj);
    return codigo;
  }
  const { data, error } = await supabaseR4.rpc('guardar_rol', {
    p_codigo: codigo, p_nombre: nombre, p_descripcion: descripcion || null, p_color: color, p_secciones: secciones,
  });
  if (error) throw error;
  return data;
}

export async function borrarRol(codigo) {
  if (DEMO) {
    const idx = DEMO_ROLES.findIndex((r) => r.codigo === codigo);
    if (idx >= 0) DEMO_ROLES.splice(idx, 1);
    return;
  }
  const { error } = await supabaseR4.rpc('borrar_rol', { p_codigo: codigo });
  if (error) throw error;
}

export async function actualizarNombrePerfil(id, nombre) {
  if (DEMO) {
    const m = DEMO_MIEMBROS.find((x) => x.id === id);
    if (m) m.nombre = nombre;
    return;
  }
  const { error } = await supabaseR4.rpc('actualizar_perfil_nombre', { p_id: id, p_nombre: nombre });
  if (error) throw error;
}

export async function miembrosEquipo() {
  if (DEMO) return DEMO_MIEMBROS.map((m) => ({ ...m }));
  const { data, error } = await supabaseR4.rpc('miembros_equipo');
  if (error) throw error;
  return data ?? [];
}

async function llamarEquipoFn(cuerpo) {
  if (DEMO) return { ok: true, id: `u-${Date.now()}` };
  const { data } = await supabaseR4.auth.getSession();
  const token = data.session?.access_token ?? '';
  let r;
  try {
    r = await fetch(EQUIPO_URL, {
      method: 'POST',
      headers: { apikey: ANON, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    throw new Error('No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

export const crearUsuarioPanel = ({ correo, clave, nombre, rol }) =>
  llamarEquipoFn({ accion: 'crear_usuario', correo, clave, nombre, rol });

export const eliminarUsuarioPanel = (id) =>
  llamarEquipoFn({ accion: 'eliminar_usuario', id });

// ── Tablero de tareas (Trello / Notion) ─────────────────────────────────────────────────────────────────────
export async function cargarTableroTareas() {
  if (DEMO) {
    return {
      columnas: DEMO_COLS.map((c) => ({ ...c })),
      tareas: DEMO_TAREAS.map((t) => ({ ...t })),
      vistas: DEMO_VISTAS.map((v) => ({ ...v, config: { ...v.config } })),
    };
  }
  const { data, error } = await supabaseR4.rpc('tablero_tareas');
  if (error) throw error;
  return data ?? { columnas: [], tareas: [], vistas: [] };
}

export async function guardarVistaTarea({ id = null, nombre, tipo = 'board', config = {} }) {
  if (DEMO) {
    if (id) {
      const v = DEMO_VISTAS.find((x) => x.id === id);
      if (v) Object.assign(v, { nombre, tipo, config: { ...config } });
      return id;
    }
    const nid = `v-${Date.now()}`;
    DEMO_VISTAS.push({ id: nid, nombre, tipo, config: { ...config }, orden: DEMO_VISTAS.length + 1 });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('guardar_vista_tarea', {
    p_id: id, p_nombre: nombre, p_tipo: tipo, p_config: config,
  });
  if (error) throw error;
  return data;
}

export async function borrarVistaTarea(id) {
  if (DEMO) {
    DEMO_VISTAS = DEMO_VISTAS.filter((v) => v.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('borrar_vista_tarea', { p_id: id });
  if (error) throw error;
}

export async function guardarColumnaTarea({ id = null, nombre, color = '#2E37FF', es_final = false }) {
  if (DEMO) {
    if (id) {
      const c = DEMO_COLS.find((x) => x.id === id);
      if (c) Object.assign(c, { nombre, color, es_final });
      return id;
    }
    const nid = `c-${Date.now()}`;
    DEMO_COLS.push({ id: nid, nombre, color, orden: DEMO_COLS.length + 1, es_final });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('guardar_columna_tarea', {
    p_id: id, p_nombre: nombre, p_color: color, p_es_final: es_final,
  });
  if (error) throw error;
  return data;
}

export async function borrarColumnaTarea(id, moverA = null) {
  if (DEMO) {
    if (moverA) DEMO_TAREAS.forEach((t) => { if (t.columna_id === id) t.columna_id = moverA; });
    const i = DEMO_COLS.findIndex((c) => c.id === id);
    if (i >= 0) DEMO_COLS.splice(i, 1);
    return;
  }
  const { error } = await supabaseR4.rpc('borrar_columna_tarea', { p_id: id, p_mover_a: moverA });
  if (error) throw error;
}

export async function guardarTarea(id, datos) {
  if (DEMO) {
    if (id) {
      const t = DEMO_TAREAS.find((x) => x.id === id);
      if (t) Object.assign(t, datos);
      return id;
    }
    const nid = `t-${Date.now()}`;
    DEMO_TAREAS.push({ id: nid, orden: DEMO_TAREAS.length + 1, checklist: [], etiquetas: [], tiempo_seg: 0, comentarios_count: 0, ...datos });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('guardar_tarea', { p_id: id, p_datos: datos });
  if (error) throw error;
  return data;
}

export async function moverTarea(id, columnaId, orden = 0) {
  if (DEMO) {
    const t = DEMO_TAREAS.find((x) => x.id === id);
    if (t) { t.columna_id = columnaId; t.orden = orden; }
    return;
  }
  const { error } = await supabaseR4.rpc('mover_tarea', { p_id: id, p_columna_id: columnaId, p_orden: orden });
  if (error) throw error;
}

export async function borrarTarea(id) {
  if (DEMO) {
    DEMO_TAREAS = DEMO_TAREAS.filter((t) => t.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('borrar_tarea', { p_id: id });
  if (error) throw error;
}

export async function resumenTareas() {
  if (DEMO) {
    const fin = new Set(DEMO_COLS.filter((c) => c.es_final).map((c) => c.id));
    const pend = DEMO_TAREAS.filter((t) => !fin.has(t.columna_id));
    return { pendientes: pend.length, mias: pend.filter((t) => t.asignado_a === 'demo').length, urgentes: 1, vencidas: 0, proximas: pend.slice(0, 5) };
  }
  const { data, error } = await supabaseR4.rpc('resumen_tareas');
  if (error) return null;
  return data;
}

// ── Comentarios, cronómetro de tiempo y duplicado de tareas (supabase/panel_pro.sql) ────────────────────────
export async function listarComentariosTarea(tareaId) {
  if (DEMO) return DEMO_COMENTARIOS.filter((c) => c.tarea_id === tareaId);
  const { data, error } = await supabaseR4.rpc('comentarios_tarea', { p_tarea_id: tareaId });
  if (error) throw error;
  return data ?? [];
}

export async function agregarComentarioTarea(tareaId, texto) {
  if (DEMO) {
    const id = `cm-${Date.now()}`;
    DEMO_COMENTARIOS.push({
      id, tarea_id: tareaId, autor_id: 'demo', autor_nombre: 'Williams Briceño',
      autor_color: '#2E37FF', texto: String(texto || '').trim(), created_at: new Date().toISOString(),
    });
    const t = DEMO_TAREAS.find((x) => x.id === tareaId);
    if (t) t.comentarios_count = (t.comentarios_count ?? 0) + 1;
    return id;
  }
  const { data, error } = await supabaseR4.rpc('agregar_comentario_tarea', {
    p_tarea_id: tareaId,
    p_texto: texto,
  });
  if (error) throw error;
  return data;
}

export async function borrarComentarioTarea(id) {
  if (DEMO) {
    const c = DEMO_COMENTARIOS.find((x) => x.id === id);
    DEMO_COMENTARIOS = DEMO_COMENTARIOS.filter((x) => x.id !== id);
    if (c) {
      const t = DEMO_TAREAS.find((x) => x.id === c.tarea_id);
      if (t) t.comentarios_count = Math.max(0, (t.comentarios_count ?? 1) - 1);
    }
    return;
  }
  const { error } = await supabaseR4.rpc('borrar_comentario_tarea', { p_id: id });
  if (error) throw error;
}

export async function sumarTiempoTarea(tareaId, segundos) {
  const seg = Math.max(1, Math.min(86400, Math.round(Number(segundos) || 0)));
  if (DEMO) {
    const t = DEMO_TAREAS.find((x) => x.id === tareaId);
    if (t) t.tiempo_seg = (t.tiempo_seg ?? 0) + seg;
    return t?.tiempo_seg ?? seg;
  }
  const { data, error } = await supabaseR4.rpc('sumar_tiempo_tarea', {
    p_tarea_id: tareaId,
    p_segundos: seg,
  });
  if (error) throw error;
  return data;
}

export async function duplicarTarea(tareaId) {
  if (DEMO) {
    const orig = DEMO_TAREAS.find((x) => x.id === tareaId);
    if (!orig) throw new Error('Esa tarea ya no existe.');
    const nid = `t-${Date.now()}`;
    DEMO_TAREAS.push({
      ...orig,
      id: nid,
      titulo: `${orig.titulo} (copia)`.slice(0, 180),
      checklist: (orig.checklist ?? []).map((x) => ({ ...x, hecha: false })),
      etiquetas: [...(orig.etiquetas ?? [])],
      tiempo_seg: 0,
      comentarios_count: 0,
      orden: DEMO_TAREAS.length + 1,
    });
    return nid;
  }
  const { data, error } = await supabaseR4.rpc('duplicar_tarea', { p_tarea_id: tareaId });
  if (error) throw error;
  return data;
}
