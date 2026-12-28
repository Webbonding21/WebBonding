// Cliente del Agente Ejecutivo de Inteligencia Artificial de Web Bonding (/admin).
// Conecta con la Edge Function `agente-ia` (Groq openai/gpt-oss-120b + Whisper Large v3) en nvzcfiexndqwdtwvzvph.
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

const AGENTE_IA_URL =
  import.meta.env.VITE_AGENTE_IA_URL
  || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/agente-ia`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

async function tokenSesion() {
  const { data } = await supabaseR4.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Tu sesión venció: vuelve a entrar al panel.');
  return token;
}

async function llamarAgente(body) {
  const token = await tokenSesion();
  const r = await fetch(AGENTE_IA_URL, {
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
    throw new Error(j?.error || `Error ${r.status} al consultar el agente IA.`);
  }
  return j;
}

// ── Respaldo demo local (?demo) ──
let DEMO_CONVS = [];
let DEMO_MSGS = {};

export async function listarConversacionesAgente() {
  if (DEMO) return DEMO_CONVS;
  const r = await llamarAgente({ accion: 'listar_conversaciones' });
  return r.conversaciones ?? [];
}

export async function obtenerConversacionAgente(conversacionId) {
  if (DEMO) {
    return {
      conversacion: DEMO_CONVS.find((c) => c.id === conversacionId) ?? null,
      mensajes: DEMO_MSGS[conversacionId] ?? [],
      correos_enviados: [],
    };
  }
  return llamarAgente({ accion: 'obtener_conversacion', conversacion_id: conversacionId });
}

export async function enviarCorreoAgente({
  para,
  cc = '',
  asunto,
  cuerpo,
  contratoCodigo = '',
  conversacionId = null,
  mensajeId = null,
}) {
  if (DEMO) {
    return {
      ok: true,
      remitente: 'Web Bonding, C.A. <firmas@webbonding.net>',
      correo: {
        id: `demo-mail-${Date.now()}`,
        mensaje_id: mensajeId,
        para,
        cc: cc || null,
        asunto,
        contrato_codigo: contratoCodigo || null,
        resend_id: 'demo_resend_ok',
        enviado_en: new Date().toISOString(),
      },
    };
  }
  return llamarAgente({
    accion: 'enviar_correo',
    para,
    cc: cc || undefined,
    asunto,
    cuerpo,
    contrato_codigo: contratoCodigo || undefined,
    conversacion_id: conversacionId || undefined,
    mensaje_id: mensajeId || undefined,
  });
}

export async function borrarConversacionAgente(conversacionId) {
  if (DEMO) {
    DEMO_CONVS = DEMO_CONVS.filter((c) => c.id !== conversacionId);
    delete DEMO_MSGS[conversacionId];
    return { ok: true };
  }
  return llamarAgente({ accion: 'borrar_conversacion', conversacion_id: conversacionId });
}

export async function preguntarAgente({ pregunta, conversacionId = null, seccionActual = 'inicio' }) {
  if (DEMO) {
    const id = conversacionId || `demo-c-${Date.now()}`;
    if (!DEMO_CONVS.some((c) => c.id === id)) {
      DEMO_CONVS = [{ id, titulo: pregunta.slice(0, 60), seccion_origen: seccionActual, actualizado_en: new Date().toISOString(), total_mensajes: 0 }, ...DEMO_CONVS];
    }
    const resp = {
      id: `demo-m-${Date.now()}`,
      rol: 'asistente',
      contenido: `**Modo demo activo.** En producción consulto en vivo tus contratos PDF, finanzas doble moneda, impuestos SENIAT/SEMAT, tareas y notas pendientes sobre: *«${pregunta}»*.`,
      fuentes: [{ tipo: 'finanzas', etiqueta: 'Demo Web Bonding' }],
      herramientas: [],
      modelo: 'demo',
      creado_en: new Date().toISOString(),
    };
    DEMO_MSGS[id] = [...(DEMO_MSGS[id] ?? []), { id: `u-${Date.now()}`, rol: 'usuario', contenido: pregunta, creado_en: new Date().toISOString() }, resp];
    return { ok: true, conversacion: DEMO_CONVS.find((c) => c.id === id), mensaje: resp };
  }
  return llamarAgente({
    accion: 'preguntar',
    pregunta,
    conversacion_id: conversacionId || undefined,
    seccion_actual: seccionActual,
  });
}

export async function transcribirVozAgente(blob, nombreArchivo = 'consulta.wav') {
  if (DEMO) return { ok: true, texto: '¿Cuánto tengo que pagar de impuestos este mes?', modelo: 'demo' };
  const token = await tokenSesion();
  const form = new FormData();
  form.append('audio', blob, nombreArchivo);
  const r = await fetch(AGENTE_IA_URL, {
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
