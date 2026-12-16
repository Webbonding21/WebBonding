// Función de Supabase «notas-ia» (webbonding.net/admin/notas):
// Transcripción de máxima precisión con Groq Whisper Large v3 (whisper-large-v3, fallback turbo)
// + análisis técnico profundo con Groq (openai/gpt-oss-120b, reasoning_effort: 'medium') para
// convertir dictados de voz largos, notas de voz de WhatsApp o minutas en checklists accionables.
//
// Se publica con:
//   supabase functions deploy notas-ia --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
import postgres from 'npm:postgres@3.4.5';

const GROQ_MODEL = 'openai/gpt-oss-120b';
const GROQ_WHISPER_PRIMARIO = 'whisper-large-v3';
const GROQ_WHISPER_RESPALDO = 'whisper-large-v3-turbo';
const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // 24 MB (Groq admite hasta 25 MB)

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const json = (datos: unknown, estado = 200) =>
  new Response(JSON.stringify(datos), {
    status: estado,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' },
  });

let _sql: ReturnType<typeof postgres> | null = null;
const db = () => (_sql ??= postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 }));

async function verificarAccesoNotas(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw { estado: 401, mensaje: 'Entra con tu usuario del equipo.' };
  const url = Deno.env.get('SUPABASE_URL')!;
  const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? sr },
  });
  if (!r.ok) throw { estado: 401, mensaje: 'Tu sesión venció: entra de nuevo.' };
  const u = await r.json();
  const [p] = await db()`
    select p.rol, r.secciones
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.id = ${u.id}`;
  const secs: string[] = Array.isArray(p?.secciones) ? p.secciones : [];
  const puede = p?.rol === 'admin' || secs.includes('notas') || secs.includes('tareas');
  if (!puede) throw { estado: 403, mensaje: 'No tienes permiso para usar Notas Pendientes.' };
  return { id: String(u.id), correo: String(u.email ?? '') };
}

function limpiarLinea(s: string): string {
  return String(s ?? '')
    .replace(/^\s*(?:[-*•▪▫✅☐☑]\s*|\[\s*[xX ]?\s*\]\s*|\d+[.)]\s*)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function limpiarAlucinacionesWhisper(texto: string): string {
  const t = String(texto ?? '').trim();
  if (!t) return '';
  // Artefactos clásicos de Whisper cuando hay silencio absoluto
  const basura = [
    /^gracias por ver( el v[ií]deo)?[.! ]*$/i,
    /^subt[ií]tulos (realizados|hechos|por).*$/i,
    /^amara\.org.*$/i,
    /^suscr[ií]bete.*$/i,
    /^\.+$/,
  ];
  if (basura.some((re) => re.test(t))) return '';
  return t;
}

function parsearRespuesta(crudo: string): { items: string[]; resumen: string; transcripcionLimpia: string } {
  const texto = String(crudo ?? '').trim();
  if (!texto) return { items: [], resumen: '', transcripcionLimpia: '' };

  const bloque = texto.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? texto;
  const inicio = bloque.indexOf('{');
  const fin = bloque.lastIndexOf('}');
  if (inicio >= 0 && fin > inicio) {
    try {
      const obj = JSON.parse(bloque.slice(inicio, fin + 1));
      const raw = Array.isArray(obj.items) ? obj.items : Array.isArray(obj.checklist) ? obj.checklist : [];
      const vistos = new Set<string>();
      const items = raw
        .map((x: unknown) => limpiarLinea(typeof x === 'string' ? x : String((x as { texto?: string })?.texto ?? '')))
        .filter((x: string) => {
          if (x.length < 3) return false;
          const k = x.toLowerCase();
          if (vistos.has(k)) return false;
          vistos.add(k);
          return true;
        })
        .slice(0, 80);
      if (items.length) {
        return {
          items,
          resumen: String(obj.resumen ?? '').trim().slice(0, 320),
          transcripcionLimpia: String(obj.transcripcion_limpia ?? '').trim(),
        };
      }
    } catch {
      // cae al respaldo por líneas
    }
  }

  const items = texto
    .split(/\r?\n/)
    .map(limpiarLinea)
    .filter((l) => l.length >= 4 && !/^[{}\[\]"']/.test(l))
    .slice(0, 80);
  return { items, resumen: '', transcripcionLimpia: '' };
}

function extensionDeAudio(archivo: File): string {
  const nom = (archivo.name || '').toLowerCase();
  const extMatch = nom.match(/\.(wav|webm|mp4|m4a|ogg|oga|opus|mp3|flac)$/);
  if (extMatch) return extMatch[1] === 'oga' || extMatch[1] === 'opus' ? 'ogg' : extMatch[1];
  const tipo = (archivo.type || '').toLowerCase();
  if (tipo.includes('wav')) return 'wav';
  if (tipo.includes('webm')) return 'webm';
  if (tipo.includes('mp4') || tipo.includes('m4a') || tipo.includes('aac')) return 'm4a';
  if (tipo.includes('ogg') || tipo.includes('opus')) return 'ogg';
  if (tipo.includes('mpeg') || tipo.includes('mp3')) return 'mp3';
  return 'wav';
}

async function llamarWhisper(bytes: Uint8Array, mime: string, ext: string, modelo: string, groqKey: string, prompt: string) {
  const form = new FormData();
  const blob = new Blob([bytes], { type: mime });
  form.append('file', blob, `audio.${ext}`);
  form.append('model', modelo);
  form.append('language', 'es');
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (prompt) form.append('prompt', prompt.slice(0, 500));

  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${groqKey}` },
    body: form,
  });
  const resp = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, resp };
}

async function transcribirConGroq(archivo: File, groqKey: string, contexto: string): Promise<{ texto: string; modelo: string }> {
  if (archivo.size <= 0) throw { estado: 400, mensaje: 'El audio llegó vacío. Graba al menos un segundo.' };
  if (archivo.size > MAX_AUDIO_BYTES) {
    throw { estado: 400, mensaje: 'El audio supera los 24 MB. Graba o sube un clip más corto (hasta ~10 minutos).' };
  }

  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const ext = extensionDeAudio(archivo);
  const mime = archivo.type || (ext === 'wav' ? 'audio/wav' : `audio/${ext}`);

  // Vocabulario técnico de Web Bonding para disparar precisión en español venezolano + términos de software
  const vocabulario = [
    'Web Bonding, desarrollo de software y apps móviles.',
    contexto ? `Proyecto/cliente: ${contexto}.` : '',
    'Términos frecuentes: pantalla, botón, login, dashboard, panel, rol, supervisor, técnico, operador, cliente, filtro, búsqueda, checklist, reporte PDF, Excel, Google Sheets, WhatsApp, Pago Móvil, BCV, USDT, notificaciones push, mapa, calendario, cuadrilla, especialidad, climatización, plomería, electricidad, materiales, inventario, factura, SENIAT, App Store, Play Store.',
  ].filter(Boolean).join(' ');

  let usado = GROQ_WHISPER_PRIMARIO;
  let res = await llamarWhisper(bytes, mime, ext, GROQ_WHISPER_PRIMARIO, groqKey, vocabulario);

  // Fallback automático a turbo si large-v3 está momentáneamente saturado o en rate-limit
  if (!res.ok && (res.status === 429 || res.status === 503 || res.status === 502)) {
    usado = GROQ_WHISPER_RESPALDO;
    res = await llamarWhisper(bytes, mime, ext, GROQ_WHISPER_RESPALDO, groqKey, vocabulario);
  }

  if (res.status === 429) {
    throw { estado: 429, mensaje: 'Groq Whisper recibió muchas peticiones seguidas. Espera 10 segundos y pulsa Reintentar.' };
  }
  if (!res.ok) {
    const detalle = String(res.resp?.error?.message ?? `Error al transcribir el audio (${res.status})`);
    console.error('Whisper error:', res.status, ext, mime, bytes.length, detalle);
    throw { estado: 502, mensaje: `No se pudo leer el archivo de audio (${ext}): ${detalle}` };
  }

  // Filtrar segmentos con probabilidad altísima de silencio (no_speech_prob > 0.85) si verbose_json los trae
  let textoCrudo = String(res.resp?.text ?? '').trim();
  if (Array.isArray(res.resp?.segments) && res.resp.segments.length > 0) {
    const utiles = res.resp.segments
      .filter((s: { no_speech_prob?: number; text?: string }) => (s.no_speech_prob ?? 0) < 0.88 && String(s.text ?? '').trim().length > 0)
      .map((s: { text?: string }) => String(s.text ?? '').trim());
    if (utiles.length > 0) textoCrudo = utiles.join(' ');
  }

  const limpio = limpiarAlucinacionesWhisper(textoCrudo);
  if (limpio.length < 3) {
    throw { estado: 422, mensaje: 'No se escuchó voz clara en la grabación. Verifica el micrófono seleccionado y habla un poco más cerca.' };
  }
  return { texto: limpio, modelo: usado };
}

async function llamarLLM(groqKey: string, mensajes: unknown[], effort: 'medium' | 'low', maxTokens: number) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${groqKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature: 0.15,
      reasoning_effort: effort,
      max_tokens: maxTokens,
      messages: mensajes,
    }),
  });
  const resp = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, resp };
}

async function extraerChecklist({
  notas,
  esVoz,
  hojaTitulo,
  cliente,
  existentes,
  groqKey,
}: {
  notas: string;
  esVoz: boolean;
  hojaTitulo: string;
  cliente: string;
  existentes: string[];
  groqKey: string;
}) {
  const contextoHoja = [
    hojaTitulo ? `Proyecto / Hoja: ${hojaTitulo}` : '',
    cliente ? `Cliente: ${cliente}` : '',
    existentes.length ? `Pendientes que YA están abiertos en la hoja (NO los repitas si ya existen exactamente igual):\n- ${existentes.join('\n- ')}` : '',
  ].filter(Boolean).join('\n');

  const sistema = [
    'Eres el analista técnico senior y product manager de Web Bonding, C.A. (estudio de desarrollo de apps móviles iOS/Android, sistemas web, ERP e IA).',
    'Tu misión es escuchar/leer con máxima atención las notas o dictado de voz de Williams o de un cliente, comprender EXACTAMENTE qué se pidió (incluso si habla informal, rápido o se corrige a mitad de frase) y extraer un checklist impecable, completo y accionable para el equipo de desarrollo.',
    '',
    'REGLAS ESTRICTAS DE CALIDAD:',
    '1. Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta:',
    '   {"resumen": "1-2 frases ejecutivas", "transcripcion_limpia": "texto corregido con buena puntuación sin inventar nada", "items": ["...", "..."]}',
    '2. EXHAUSTIVIDAD TOTAL: revisa el texto de principio a fin y NO omitas NINGÚN requerimiento, ajuste visual, regla de rol/permiso, corrección de error, cambio de texto, flujo o pregunta pendiente. Si el usuario mencionó 10 cosas, deben salir las 10.',
    '3. ATOMICIDAD: si en una frase se piden 2 o 3 cosas distintas (ej. "cambia el color del botón a azul, agrándalo y ponle el texto Pagar"), divídelas en ítems separados y claros para que el desarrollador pueda marcar cada uno al terminarlo.',
    '4. AUTOCORRECCIONES AL HABLAR: si el hablante se corrige a mitad de frase (ej. "ponlo verde... no, mejor azul oscuro" o "que entren todos, perdón solo los supervisores"), quédate ÚNICAMENTE con la decisión final.',
    '5. PRECISIÓN TÉCNICA Y FIDELIDAD: conserva todos los nombres propios, pantallas, colores, roles, montos, campos, excepciones y reglas exactas que mencionó el usuario. No generalices ni diluyas detalles concretos.',
    '6. REDACCIÓN CLARA PARA DESARROLLADORES: cada ítem en español directo, empezando con verbo en infinitivo cuando aplique ("Cambiar...", "Restringir...", "Agregar...", "Corregir...", "Hacer dinámico...", "Explicar/documentar..."), sin viñetas ni números al principio.',
    '7. CERO RELLENO Y CERO INVENCIÓN: descarta saludos, muletillas ("este", "o sea", "entonces", "bueno"), no dupliques ítems que ya estén en la lista de pendientes existentes, y jamás inventes tareas que no se pidieron.',
  ].join('\n');

  const etiquetaEntrada = esVoz ? 'DICTADO DE VOZ TRANSCRITO' : 'NOTAS DE LA REUNIÓN';
  const usuarioMsg = `${contextoHoja ? `${contextoHoja}\n\n` : ''}${etiquetaEntrada}:\n"""\n${notas}\n"""`;

  const mensajes = [
    { role: 'system', content: sistema },
    { role: 'user', content: usuarioMsg },
  ];

  // Primer intento: análisis profundo con reasoning_effort='medium' y holgado max_tokens=3600
  let res = await llamarLLM(groqKey, mensajes, 'medium', 3600);
  if (res.status === 429) {
    throw { estado: 429, mensaje: 'Groq alcanzó su límite momentáneo por minuto. Espera 10 segundos y pulsa Reintentar.' };
  }
  if (!res.ok) {
    throw { estado: 502, mensaje: String(res.resp?.error?.message ?? `Error de Groq (${res.status})`) };
  }

  let choice = res.resp?.choices?.[0];
  let contenido = String(choice?.message?.content ?? '').trim();
  let parsed = parsearRespuesta(contenido);

  // Guarda de seguridad: si el razonamiento agotó max_tokens o no devolvió ítems, reintentar con effort='low'
  if (!parsed.items.length || choice?.finish_reason === 'length') {
    const res2 = await llamarLLM(groqKey, mensajes, 'low', 3200);
    if (res2.ok) {
      const c2 = String(res2.resp?.choices?.[0]?.message?.content ?? '').trim();
      const p2 = parsearRespuesta(c2);
      if (p2.items.length >= parsed.items.length) parsed = p2;
    }
  }

  if (!parsed.items.length) {
    throw { estado: 422, mensaje: 'Se transcribió el audio pero no se detectaron tareas concretas. Puedes editar el texto y pulsar «Volver a extraer».' };
  }
  return parsed;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  try {
    await verificarAccesoNotas(req);

    const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
    if (!groqKey) return json({ error: 'Falta configurar GROQ_API_KEY en Supabase.' }, 500);

    const ct = (req.headers.get('content-type') ?? '').toLowerCase();
    let textoBase = '';
    let hojaTitulo = '';
    let cliente = '';
    let existentes: string[] = [];
    let audioArchivo: File | null = null;
    let soloTranscribir = false;

    if (ct.startsWith('multipart/form-data')) {
      const form = await req.formData();
      const rawAudio = form.get('audio');
      if (rawAudio && typeof rawAudio !== 'string') audioArchivo = rawAudio as File;
      textoBase = String(form.get('texto') ?? '').trim();
      hojaTitulo = String(form.get('hoja_titulo') ?? '').trim().slice(0, 120);
      cliente = String(form.get('cliente') ?? '').trim().slice(0, 120);
      soloTranscribir = String(form.get('solo_transcribir') ?? '') === '1';
      try {
        const parsed = JSON.parse(String(form.get('existentes') ?? '[]'));
        if (Array.isArray(parsed)) {
          existentes = parsed.map((x: unknown) => String(x ?? '').trim()).filter(Boolean).slice(0, 35);
        }
      } catch {
        existentes = [];
      }
    } else {
      const cuerpo = await req.json().catch(() => ({}));
      textoBase = String(cuerpo.texto ?? '').trim();
      hojaTitulo = String(cuerpo.hoja_titulo ?? '').trim().slice(0, 120);
      cliente = String(cuerpo.cliente ?? '').trim().slice(0, 120);
      existentes = Array.isArray(cuerpo.existentes)
        ? cuerpo.existentes.map((x: unknown) => String(x ?? '').trim()).filter(Boolean).slice(0, 35)
        : [];
    }

    let transcripcion = '';
    let modeloVoz = '';
    if (audioArchivo) {
      const pista = [hojaTitulo, cliente].filter(Boolean).join(' · ');
      const tr = await transcribirConGroq(audioArchivo, groqKey, pista);
      transcripcion = tr.texto;
      modeloVoz = tr.modelo;
      if (soloTranscribir) {
        return json({ ok: true, modelo_voz: modeloVoz, transcripcion });
      }
    }

    const notasCombinadas = [textoBase, transcripcion].filter(Boolean).join('\n\n').trim();
    if (notasCombinadas.length < 6) {
      return json({ error: 'Dicta un audio o pega al menos una línea de notas para extraer el checklist.' }, 400);
    }
    if (notasCombinadas.length > 18000) {
      return json({ error: 'El texto es demasiado largo (máximo 18.000 caracteres por vez). Divídelo en dos partes.' }, 400);
    }

    const { items, resumen, transcripcionLimpia } = await extraerChecklist({
      notas: notasCombinadas,
      esVoz: Boolean(audioArchivo),
      hojaTitulo,
      cliente,
      existentes,
      groqKey,
    });

    return json({
      ok: true,
      modelo: GROQ_MODEL,
      ...(transcripcion ? {
        modelo_voz: modeloVoz,
        transcripcion: transcripcionLimpia || transcripcion,
        transcripcion_cruda: transcripcion,
      } : {}),
      resumen,
      items,
    });
  } catch (e: unknown) {
    const err = e as { estado?: number; mensaje?: string };
    if (err?.estado) return json({ error: err.mensaje ?? 'Error' }, err.estado);
    console.error('notas-ia error:', e);
    return json({ error: 'No se pudo procesar con IA. Intenta de nuevo en un momento.' }, 500);
  }
});
