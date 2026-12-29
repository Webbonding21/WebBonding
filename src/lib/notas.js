// Cliente de «Notas Pendientes» (/admin/notas), vista pública compartible (/notas/:token)
// y extracción automática de checklists con IA (Edge Function notas-ia → Groq openai/gpt-oss-120b).
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

const NOTAS_IA_URL =
  import.meta.env.VITE_NOTAS_IA_URL
  || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/notas-ia`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

// ── Datos demo en memoria (?demo en desarrollo) ─────────────────────────────────────────────────────────────
let DEMO_HOJAS = [
  {
    id: 'demo-h1',
    titulo: 'Set Point Beach Club',
    cliente: 'Víctor Giraldo · Set Point',
    descripcion: 'Lista viva de ajustes y mejoras acordadas en reuniones con el club.',
    color: '#2E37FF',
    token_publico: 'demo-setpoint-token-0000000000000001',
    compartida: true,
    archivada: false,
    created_at: new Date(Date.now() - 86400000 * 5).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 'demo-h2',
    titulo: 'Tergonpro · App Nativa',
    cliente: 'Giovanny Martínez',
    descripcion: 'Notas de reuniones de seguimiento del MVP.',
    color: '#7B2FBE',
    token_publico: 'demo-tergon-token-0000000000000002',
    compartida: true,
    archivada: false,
    created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
    updated_at: new Date(Date.now() - 3600000 * 3).toISOString(),
  },
];

let DEMO_ITEMS = [
  {
    id: 'demo-i1', hoja_id: 'demo-h1', orden: 1000,
    texto: 'Cambiar el color del botón de reservar cancha a azul cobalto con texto más grande',
    hecha: false, origen: 'manual', hecha_en: null, hecha_por: null, hecha_por_nombre: null,
    created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: 'demo-i2', hoja_id: 'demo-h1', orden: 2000,
    texto: 'Agregar filtro por horario nocturno en la pantalla de disponibilidad',
    hecha: false, origen: 'ia', hecha_en: null, hecha_por: null, hecha_por_nombre: null,
    created_at: new Date(Date.now() - 86400000).toISOString(),
  },
  {
    id: 'demo-i3', hoja_id: 'demo-h1', orden: 3000,
    texto: 'Mostrar el monto en bolívares BCV junto al resumen del pago móvil',
    hecha: true, origen: 'manual', hecha_en: new Date(Date.now() - 3600000 * 6).toISOString(),
    hecha_por: 'demo', hecha_por_nombre: 'Williams Briceño',
    created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: 'demo-i4', hoja_id: 'demo-h2', orden: 1000,
    texto: 'Incluir foto de placa del motor en la calculadora IA',
    hecha: false, origen: 'ia', hecha_en: null, hecha_por: null, hecha_por_nombre: null,
    created_at: new Date(Date.now() - 3600000 * 3).toISOString(),
  },
];

const demoConteos = (hojaId) => {
  const validos = DEMO_ITEMS.filter((i) => i.hoja_id === hojaId && i.texto.trim().length > 0);
  const hechos = validos.filter((i) => i.hecha).length;
  return { total_items: validos.length, pendientes: validos.length - hechos, hechos };
};

export const urlPublicaNota = (token) => {
  if (!token) return '';
  const origen = typeof window !== 'undefined' && window.location.origin.startsWith('http')
    ? window.location.origin
    : 'https://webbonding.net';
  return `${origen}/notas/${token}`;
};

export async function resumenNotas() {
  if (DEMO) {
    const activas = DEMO_HOJAS.filter((h) => !h.archivada);
    const ids = new Set(activas.map((h) => h.id));
    const validos = DEMO_ITEMS.filter((i) => ids.has(i.hoja_id) && i.texto.trim().length > 0);
    const hechos = validos.filter((i) => i.hecha).length;
    return { hojas: activas.length, pendientes: validos.length - hechos, hechos };
  }
  const { data, error } = await supabaseR4.rpc('notas_resumen');
  if (error) throw error;
  return data ?? { hojas: 0, pendientes: 0, hechos: 0 };
}

export async function listarHojasNotas() {
  if (DEMO) {
    return DEMO_HOJAS.map((h) => ({ ...h, ...demoConteos(h.id) }))
      .sort((a, b) => Number(a.archivada) - Number(b.archivada) || new Date(b.updated_at) - new Date(a.updated_at));
  }
  const { data, error } = await supabaseR4.rpc('notas_listar_hojas');
  if (error) throw error;
  return data ?? [];
}

export async function obtenerHojaNota(hojaId) {
  if (DEMO) {
    const hoja = DEMO_HOJAS.find((h) => h.id === hojaId);
    if (!hoja) throw new Error('Esa hoja ya no existe.');
    const items = DEMO_ITEMS
      .filter((i) => i.hoja_id === hojaId)
      .sort((a, b) => Number(a.orden) - Number(b.orden) || new Date(a.created_at) - new Date(b.created_at));
    return { hoja: { ...hoja }, items: items.map((i) => ({ ...i })) };
  }
  const { data, error } = await supabaseR4.rpc('notas_obtener_hoja', { p_hoja_id: hojaId });
  if (error) throw error;
  return data;
}

export async function guardarHojaNota(id, datos) {
  if (DEMO) {
    const ahora = new Date().toISOString();
    if (!id) {
      const nueva = {
        id: `demo-h-${Date.now()}`,
        titulo: datos.titulo,
        cliente: datos.cliente || null,
        descripcion: datos.descripcion || null,
        color: datos.color || '#2E37FF',
        token_publico: `demo-tok-${Math.random().toString(36).slice(2)}-${Date.now()}`,
        compartida: datos.compartida !== false,
        archivada: false,
        created_at: ahora,
        updated_at: ahora,
      };
      DEMO_HOJAS = [nueva, ...DEMO_HOJAS];
      return { ...nueva };
    }
    DEMO_HOJAS = DEMO_HOJAS.map((h) => (h.id === id ? { ...h, ...datos, updated_at: ahora } : h));
    return { ...DEMO_HOJAS.find((h) => h.id === id) };
  }
  const { data, error } = await supabaseR4.rpc('notas_guardar_hoja', {
    p_id: id || null,
    p_datos: datos,
  });
  if (error) throw error;
  return data;
}

export async function regenerarTokenNota(hojaId) {
  if (DEMO) {
    const nuevo = `demo-tok-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    DEMO_HOJAS = DEMO_HOJAS.map((h) => (h.id === hojaId ? { ...h, token_publico: nuevo } : h));
    return nuevo;
  }
  const { data, error } = await supabaseR4.rpc('notas_regenerar_token', { p_hoja_id: hojaId });
  if (error) throw error;
  return data;
}

export async function borrarHojaNota(hojaId) {
  if (DEMO) {
    DEMO_HOJAS = DEMO_HOJAS.filter((h) => h.id !== hojaId);
    DEMO_ITEMS = DEMO_ITEMS.filter((i) => i.hoja_id !== hojaId);
    return;
  }
  const { error } = await supabaseR4.rpc('notas_borrar_hoja', { p_hoja_id: hojaId });
  if (error) throw error;
}

export async function crearItemNota({ hojaId, texto = '', orden = null, origen = 'manual' }) {
  if (DEMO) {
    const maxOrd = DEMO_ITEMS.filter((i) => i.hoja_id === hojaId).reduce((m, i) => Math.max(m, Number(i.orden)), 0);
    const ahora = new Date().toISOString();
    const item = {
      id: `demo-i-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      hoja_id: hojaId,
      orden: orden ?? maxOrd + 1000,
      texto,
      hecha: false,
      origen,
      hecha_en: null,
      hecha_por: null,
      hecha_por_nombre: null,
      created_at: ahora,
      updated_at: ahora,
    };
    DEMO_ITEMS = [...DEMO_ITEMS, item];
    DEMO_HOJAS = DEMO_HOJAS.map((h) => (h.id === hojaId ? { ...h, updated_at: ahora } : h));
    return { ...item };
  }
  const { data, error } = await supabaseR4.rpc('notas_crear_item', {
    p_hoja_id: hojaId,
    p_texto: texto,
    p_orden: orden,
    p_origen: origen,
  });
  if (error) throw error;
  return data;
}

export async function crearItemsLoteNota({ hojaId, textos, origen = 'ia' }) {
  const limpios = (textos ?? []).map((t) => String(t ?? '').trim()).filter(Boolean);
  if (!limpios.length) return [];
  if (DEMO) {
    let maxOrd = DEMO_ITEMS.filter((i) => i.hoja_id === hojaId).reduce((m, i) => Math.max(m, Number(i.orden)), 0);
    const ahora = new Date().toISOString();
    const nuevos = limpios.map((texto, idx) => {
      maxOrd += 1000;
      return {
        id: `demo-lote-${Date.now()}-${idx}`,
        hoja_id: hojaId,
        orden: maxOrd,
        texto,
        hecha: false,
        origen,
        hecha_en: null,
        hecha_por: null,
        hecha_por_nombre: null,
        created_at: ahora,
        updated_at: ahora,
      };
    });
    DEMO_ITEMS = [...DEMO_ITEMS, ...nuevos];
    DEMO_HOJAS = DEMO_HOJAS.map((h) => (h.id === hojaId ? { ...h, updated_at: ahora } : h));
    return nuevos;
  }
  const { data, error } = await supabaseR4.rpc('notas_crear_items_lote', {
    p_hoja_id: hojaId,
    p_textos: limpios,
    p_origen: origen,
  });
  if (error) throw error;
  return data ?? [];
}

export async function actualizarItemNota(id, { texto = null, hecha = null, orden = null }) {
  if (DEMO) {
    const ahora = new Date().toISOString();
    let actualizado = null;
    DEMO_ITEMS = DEMO_ITEMS.map((i) => {
      if (i.id !== id) return i;
      const proxHecha = hecha === null ? i.hecha : hecha;
      actualizado = {
        ...i,
        texto: texto === null ? i.texto : texto,
        orden: orden === null ? i.orden : orden,
        hecha: proxHecha,
        hecha_en: hecha === null ? i.hecha_en : proxHecha ? ahora : null,
        hecha_por_nombre: hecha === null ? i.hecha_por_nombre : proxHecha ? 'Williams Briceño' : null,
        updated_at: ahora,
      };
      return actualizado;
    });
    if (actualizado) {
      DEMO_HOJAS = DEMO_HOJAS.map((h) => (h.id === actualizado.hoja_id ? { ...h, updated_at: ahora } : h));
    }
    return actualizado;
  }
  const { data, error } = await supabaseR4.rpc('notas_actualizar_item', {
    p_id: id,
    p_texto: texto,
    p_hecha: hecha,
    p_orden: orden,
  });
  if (error) throw error;
  return data;
}

export async function borrarItemNota(id) {
  if (DEMO) {
    DEMO_ITEMS = DEMO_ITEMS.filter((i) => i.id !== id);
    return;
  }
  const { error } = await supabaseR4.rpc('notas_borrar_item', { p_id: id });
  if (error) throw error;
}

export async function verNotaPublica(token) {
  if (DEMO) {
    const h = DEMO_HOJAS.find((x) => x.token_publico === token && x.compartida && !x.archivada) ?? DEMO_HOJAS[0];
    if (!h) return { encontrada: false };
    return {
      encontrada: true,
      hoja: { titulo: h.titulo, cliente: h.cliente, descripcion: h.descripcion, color: h.color, updated_at: h.updated_at },
      items: DEMO_ITEMS
        .filter((i) => i.hoja_id === h.id && i.texto.trim().length > 0)
        .sort((a, b) => Number(a.orden) - Number(b.orden)),
    };
  }
  const { data, error } = await supabaseR4.rpc('nota_publica_ver', { p_token: token });
  if (error) throw error;
  return data ?? { encontrada: false };
}

export async function extraerChecklistConIA({ texto, hojaTitulo = '', cliente = '', existentes = [] }) {
  if (DEMO) {
    const lineas = String(texto ?? '')
      .split(/\r?\n|[.;]+/)
      .map((s) => s.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
      .filter((s) => s.length >= 6)
      .slice(0, 12);
    return {
      ok: true,
      modelo: 'demo',
      resumen: 'Checklist simulado en modo demo.',
      items: lineas.length ? lineas : ['Cambiar el color del botón principal', 'Ajustar textos de bienvenida'],
    };
  }
  const { data } = await supabaseR4.auth.getSession();
  const jwt = data.session?.access_token ?? '';
  let r;
  try {
    r = await fetch(NOTAS_IA_URL, {
      method: 'POST',
      headers: {
        apikey: ANON,
        authorization: `Bearer ${jwt}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        texto,
        hoja_titulo: hojaTitulo,
        cliente,
        existentes,
      }),
    });
  } catch {
    throw new Error('No hay conexión con el servidor de IA. Revisa tu internet e intenta de nuevo.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error de IA (${r.status})`);
  return j;
}

export async function extraerChecklistDeAudioConIA({
  audioBlob,
  nombreArchivo = 'nota-voz.webm',
  textoPrevio = '',
  hojaTitulo = '',
  cliente = '',
  existentes = [],
}) {
  if (DEMO) {
    return {
      ok: true,
      modelo: 'demo',
      modelo_voz: 'whisper-large-v3-turbo',
      transcripcion: 'Acordamos con el cliente restringir el acceso a supervisores, dejar a los técnicos en modo informativo y hacer dinámica la especialidad.',
      resumen: 'Ajustes de permisos y especialidades dictados por voz (modo demo).',
      items: [
        'Restringir el acceso completo de la aplicación únicamente a supervisores',
        'Configurar la vista de técnicos en modo solo informativo',
        'Hacer dinámica la lista de especialidades en lugar de dejarla fija en climatización',
      ],
    };
  }
  const { data } = await supabaseR4.auth.getSession();
  const jwt = data.session?.access_token ?? '';
  const form = new FormData();
  form.append('audio', audioBlob, nombreArchivo);
  if (textoPrevio.trim()) form.append('texto', textoPrevio.trim());
  if (hojaTitulo) form.append('hoja_titulo', hojaTitulo);
  if (cliente) form.append('cliente', cliente);
  if (existentes.length) form.append('existentes', JSON.stringify(existentes));

  let r;
  try {
    r = await fetch(NOTAS_IA_URL, {
      method: 'POST',
      headers: {
        apikey: ANON,
        authorization: `Bearer ${jwt}`,
      },
      body: form,
    });
  } catch {
    throw new Error('No hay conexión con el servidor de IA. Revisa tu internet e intenta de nuevo.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error de IA de voz (${r.status})`);
  return j;
}

// ── Tiempo real (Supabase Realtime Broadcast + Presence) ─────────────────────────────────────────────────────
// Funciona sin relajar RLS (las tablas siguen 100 % privadas vía RPCs) y entrega pulsaciones de tecla,
// altas, checks y ediciones en ~30-60 ms entre computadoras del equipo y el enlace compartido (/notas/:token).

const COLORES_PRESENCIA = ['#2E37FF', '#7B2FBE', '#0891B2', '#16A34A', '#D97706', '#DB2777', '#FF5A3C'];

export function crearSesionNotasId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fallback */ }
  return `ses-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function colorDeSesion(seed = '') {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return COLORES_PRESENCIA[Math.abs(h) % COLORES_PRESENCIA.length];
}

const EVENTOS_HOJA = [
  'typing_item',
  'typing_stop',
  'typing_titulo',
  'item_creado',
  'items_lote',
  'item_actualizado',
  'item_borrado',
  'hoja_actualizada',
];

const EVENTOS_GLOBALES = [
  'hoja_creada',
  'hoja_actualizada',
  'hoja_borrada',
  'hoja_items_cambiados',
];

export function conectarNotasGlobal({ sessionId, onEvento }) {
  if (DEMO) {
    return { enviar: () => {}, desconectar: () => {} };
  }
  const ch = supabaseR4.channel('notas:panel-global', {
    config: { broadcast: { self: false } },
  });

  let listo = false;
  EVENTOS_GLOBALES.forEach((ev) => {
    ch.on('broadcast', { event: ev }, ({ payload }) => {
      if (!payload || payload.senderId === sessionId) return;
      onEvento?.(ev, payload);
    });
  });

  ch.subscribe((status) => {
    listo = status === 'SUBSCRIBED';
  });

  return {
    enviar(event, payload = {}) {
      if (!listo) return;
      ch.send({
        type: 'broadcast',
        event,
        payload: { ...payload, senderId: sessionId, ts: Date.now() },
      }).catch(() => {});
    },
    desconectar() {
      listo = false;
      supabaseR4.removeChannel(ch);
    },
  };
}

export function conectarHojaEnVivo({
  tokenPublico,
  sessionId,
  nombre = 'Equipo',
  rol = 'equipo',
  onEstado,
  onPresencia,
  onEvento,
}) {
  if (DEMO || !tokenPublico) {
    onEstado?.('desconectado');
    return { enviar: () => {}, desconectar: () => {} };
  }

  const color = colorDeSesion(nombre || sessionId);
  const ch = supabaseR4.channel(`notas:hoja:${tokenPublico}`, {
    config: {
      broadcast: { self: false },
      presence: { key: sessionId },
    },
  });

  let listo = false;

  const emitirPresencia = () => {
    const state = ch.presenceState() || {};
    const lista = [];
    Object.entries(state).forEach(([k, metas]) => {
      const m = Array.isArray(metas) && metas.length ? metas[metas.length - 1] : null;
      if (!m) return;
      lista.push({
        sessionId: m.sessionId || k,
        nombre: m.nombre || 'Equipo',
        rol: m.rol || 'equipo',
        color: m.color || colorDeSesion(m.nombre || k),
      });
    });
    onPresencia?.(lista);
  };

  ch.on('presence', { event: 'sync' }, emitirPresencia);
  ch.on('presence', { event: 'join' }, emitirPresencia);
  ch.on('presence', { event: 'leave' }, emitirPresencia);

  EVENTOS_HOJA.forEach((ev) => {
    ch.on('broadcast', { event: ev }, ({ payload }) => {
      if (!payload || payload.senderId === sessionId) return;
      onEvento?.(ev, payload);
    });
  });

  onEstado?.('conectando');
  ch.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      listo = true;
      onEstado?.('conectado');
      ch.track({
        sessionId,
        nombre,
        rol,
        color,
        joinedAt: Date.now(),
      }).catch(() => {});
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      listo = false;
      onEstado?.('reconectando');
    } else if (status === 'CLOSED') {
      listo = false;
      onEstado?.('desconectado');
    }
  });

  return {
    enviar(event, payload = {}) {
      if (!listo) return;
      ch.send({
        type: 'broadcast',
        event,
        payload: {
          ...payload,
          senderId: sessionId,
          nombre,
          color,
          ts: Date.now(),
        },
      }).catch(() => {});
    },
    desconectar() {
      listo = false;
      supabaseR4.removeChannel(ch);
    },
  };
}
