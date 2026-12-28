// Cliente del Módulo de Cotizaciones con IA de Web Bonding (/admin/cotizaciones).
// Conecta con la Edge Function `cotizaciones-ia` (Groq openai/gpt-oss-120b + Whisper Large v3) en nvzcfiexndqwdtwvzvph.
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

const COT_IA_URL =
  import.meta.env.VITE_COTIZACIONES_IA_URL
  || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/cotizaciones-ia`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

async function tokenSesion() {
  const { data } = await supabaseR4.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Tu sesión venció: vuelve a entrar al panel.');
  return token;
}

async function llamarCotizaciones(body) {
  const token = await tokenSesion();
  const r = await fetch(COT_IA_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      apikey: ANON,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(j?.error || `Error ${r.status} en Cotizaciones IA.`);
  }
  return j;
}

let DEMO_LISTA = [];

export async function listarCotizaciones() {
  if (DEMO) return DEMO_LISTA;
  const r = await llamarCotizaciones({ accion: 'listar' });
  return r.cotizaciones ?? [];
}

export async function obtenerCotizacion(id) {
  if (DEMO) return DEMO_LISTA.find((c) => c.id === id) ?? null;
  const r = await llamarCotizaciones({ accion: 'obtener', id });
  return r.cotizacion ?? null;
}

export async function generarCotizacionIA({ instruccion, id = null, datosActuales = null, historialChat = [] }) {
  if (DEMO) {
    throw new Error('En modo demo local (?demo) la generación con Groq está desactivada.');
  }
  return llamarCotizaciones({
    accion: 'generar',
    instruccion,
    id: id || undefined,
    datos_actuales: datosActuales || undefined,
    historial_chat: historialChat,
  });
}

export async function guardarCotizacion({ id = null, estado = 'borrador', datos, sugerenciaIa = null }) {
  if (DEMO) {
    const item = {
      id: id || `demo-cot-${Date.now()}`,
      codigo: 'WB-COT-DEMO-001',
      estado,
      cliente_nombre: datos?.cliente_nombre || 'Cliente Demo',
      titulo_proyecto: datos?.titulo_proyecto || 'Cotización Demo',
      datos,
      sugerencia_ia: sugerenciaIa || {},
      actualizado_en: new Date().toISOString(),
    };
    DEMO_LISTA = [item, ...DEMO_LISTA.filter((x) => x.id !== item.id)];
    return item;
  }
  const r = await llamarCotizaciones({
    accion: 'guardar',
    id: id || undefined,
    estado,
    datos,
    sugerencia_ia: sugerenciaIa || undefined,
  });
  return r.cotizacion;
}

export async function duplicarCotizacion(id) {
  if (DEMO) return null;
  const r = await llamarCotizaciones({ accion: 'duplicar', id });
  return r.cotizacion;
}

export async function borrarCotizacion(id) {
  if (DEMO) {
    DEMO_LISTA = DEMO_LISTA.filter((c) => c.id !== id);
    return { ok: true };
  }
  return llamarCotizaciones({ accion: 'borrar', id });
}

export async function enviarCotizacionCorreo({ id, para, cc = 'webbonding21@gmail.com', asunto, cuerpo, codigo }) {
  if (DEMO) return { ok: true, resend_id: 'demo' };
  return llamarCotizaciones({
    accion: 'enviar_correo',
    id: id || undefined,
    para,
    cc,
    asunto,
    cuerpo,
    codigo,
  });
}

export async function transcribirVozCotizacion(blob, nombreArchivo = 'cotizacion.wav') {
  if (DEMO) return { ok: true, texto: 'Cotízame una app de pedidos con opción web y nativa.' };
  const token = await tokenSesion();
  const form = new FormData();
  form.append('audio', blob, nombreArchivo);
  const r = await fetch(COT_IA_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      apikey: ANON,
    },
    body: form,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || 'No se pudo transcribir el audio.');
  return j;
}
