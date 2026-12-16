// Función de Supabase «notas-ia» (webbonding.net/admin/notas):
// Recibe notas de texto (JSON) O audio grabado / nota de voz (multipart/form-data),
// transcribe el audio con Groq Whisper (whisper-large-v3-turbo) y extrae automáticamente
// el checklist limpio y accionable con Groq (openai/gpt-oss-120b).
// Se publica con:
//   supabase functions deploy notas-ia --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
//
// Reglas reales de Groq en Web Bonding:
//   · La llamada SIEMPRE sale desde Supabase (desde Venezuela api.groq.com responde 403; desde aquí 200).
//   · openai/gpt-oss-120b consume max_tokens razonando: siempre usar reasoning_effort: 'low' y max_tokens >= 2200.
import postgres from 'npm:postgres@3.4.5';

const GROQ_MODEL = 'openai/gpt-oss-120b';
const GROQ_WHISPER = 'whisper-large-v3-turbo';
const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB (límite seguro Groq Whisper)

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

function parsearRespuesta(crudo: string): { items: string[]; resumen: string } {
  const texto = String(crudo ?? '').trim();
  if (!texto) return { items: [], resumen: '' };

  const bloque = texto.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? texto;
  const inicio = bloque.indexOf('{');
  const fin = bloque.lastIndexOf('}');
  if (inicio >= 0 && fin > inicio) {
    try {
      const obj = JSON.parse(bloque.slice(inicio, fin + 1));
      const raw = Array.isArray(obj.items) ? obj.items : Array.isArray(obj.checklist) ? obj.checklist : [];
      const items = raw
        .map((x: unknown) => limpiarLinea(typeof x === 'string' ? x : String((x as { texto?: string })?.texto ?? '')))
        .filter((x: string) => x.length >= 3)
        .slice(0, 60);
      if (items.length) {
        return { items, resumen: String(obj.resumen ?? '').trim().slice(0, 260) };
      }
    } catch {
      // cae al respaldo por líneas
    }
  }

  const items = texto
    .split(/\r?\n/)
    .map(limpiarLinea)
    .filter((l) => l.length >= 4 && !/^[{}\[\]"']/.test(l))
    .slice(0, 60);
  return { items, resumen: '' };
}

function extensionDeAudio(archivo: File): string {
  const nom = (archivo.name || '').toLowerCase();
  const extMatch = nom.match(/\.(webm|mp4|m4a|ogg|oga|opus|mp3|wav|flac)$/);
  if (extMatch) return extMatch[1] === 'oga' || extMatch[1] === 'opus' ? 'ogg' : extMatch[1];
  const tipo = (archivo.type || '').toLowerCase();
  if (tipo.includes('mp4') || tipo.includes('m4a') || tipo.includes('aac')) return 'm4a';
  if (tipo.includes('ogg') || tipo.includes('opus')) return 'ogg';
  if (tipo.includes('mpeg') || tipo.includes('mp3')) return 'mp3';
  if (tipo.includes('wav')) return 'wav';
  return 'webm';
}

async function transcribirConGroq(archivo: File, groqKey: string, contexto: string): Promise<string> {
  if (archivo.size <= 0) throw { estado: 400, mensaje: 'El audio llegó vacío. Graba al menos un segundo.' };
  if (archivo.size > MAX_AUDIO_BYTES) {
    throw { estado: 400, mensaje: 'El audio pesa más de 20 MB. Graba o sube un clip más corto.' };
  }
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const ext = extensionDeAudio(archivo);
  const blob = new Blob([bytes], { type: archivo.type || `audio/${ext}` });

  const form = new FormData();
  form.append('file', blob, `nota-voz.${ext}`);
  form.append('model', GROQ_WHISPER);
  form.append('language', 'es');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (contexto) {
    form.append('prompt', `Notas técnicas de reunión de software en español de Venezuela. ${contexto}`.slice(0, 420));
  }

  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${groqKey}` },
    body: form,
  });

  if (r.status === 429) {
    throw { estado: 429, mensaje: 'Groq Whisper recibió muchas peticiones. Espera unos segundos e intenta de nuevo.' };
  }
  const resp = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw { estado: 502, mensaje: String(resp?.error?.message ?? `Error al transcribir el audio (${r.status})`) };
  }
  const txt = String(resp?.text ?? '').trim();
  if (txt.length < 3) {
    throw { estado: 422, mensaje: 'No se escuchó voz clara en el audio. Acércate al micrófono e intenta de nuevo.' };
  }
  return txt;
}

async function extraerChecklist({
  notas,
  hojaTitulo,
  cliente,
  existentes,
  groqKey,
}: {
  notas: string;
  hojaTitulo: string;
  cliente: string;
  existentes: string[];
  groqKey: string;
}) {
  const contextoHoja = [
    hojaTitulo ? `Proyecto / Hoja: ${hojaTitulo}` : '',
    cliente ? `Cliente: ${cliente}` : '',
    existentes.length ? `Pendientes que YA están en la hoja (NO los repitas si ya existen igual):\n- ${existentes.join('\n- ')}` : '',
  ].filter(Boolean).join('\n');

  const sistema = [
    'Eres el asistente técnico de Web Bonding, C.A. (estudio de desarrollo de apps y software a medida).',
    'Tu trabajo es leer las notas crudas, dictado de voz o transcripción de una reunión con un cliente y convertirlas en un checklist limpio, concreto y accionable para el desarrollador.',
    '',
    'REGLAS ESTRICTAS:',
    '1. Responde ÚNICAMENTE con un objeto JSON válido con la forma: {"resumen": "1 frase corta", "items": ["...", "..."]}.',
    '2. Cada ítem debe ser una sola acción clara, directa y verificable en español (empezando con verbo en infinitivo si aplica: "Cambiar...", "Agregar...", "Corregir...", "Ajustar...", "Quitar...").',
    '3. Si una frase del cliente pide 2 o 3 cosas distintas, sepáralas en ítems independientes para que el desarrollador marque cada una por separado.',
    '4. Conserva los detalles concretos que dio el cliente: pantallas, colores, textos exactos, nombres de botones, reglas de negocio o montos.',
    '5. Descarta muletillas habladas, saludos, relleno y charla irrelevante.',
    '6. Sin viñetas, sin numeración al inicio de cada ítem y sin repetir los pendientes que ya están abiertos en la hoja.',
    '7. No inventes requisitos que no estén en el audio o notas.',
  ].join('\n');

  const usuarioMsg = `${contextoHoja ? `${contextoHoja}\n\n` : ''}NOTAS / TRANSCRIPCIÓN DE LA REUNIÓN:\n"""\n${notas}\n"""`;

  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${groqKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature: 0.2,
      reasoning_effort: 'low',
      max_tokens: 2400,
      messages: [
        { role: 'system', content: sistema },
        { role: 'user', content: usuarioMsg },
      ],
    }),
  });

  if (r.status === 429) {
    throw { estado: 429, mensaje: 'La IA (Groq) recibió muchas peticiones seguidas. Espera 10 segundos e intenta de nuevo.' };
  }
  const resp = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw { estado: 502, mensaje: String(resp?.error?.message ?? `Error de Groq (${r.status})`) };
  }

  const contenido = String(resp?.choices?.[0]?.message?.content ?? '');
  const { items, resumen } = parsearRespuesta(contenido);
  if (!items.length) {
    throw { estado: 422, mensaje: 'No se detectaron pendientes concretos. Prueba dar un poco más de detalle de lo acordado.' };
  }
  return { items, resumen };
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
    if (audioArchivo) {
      const pista = [hojaTitulo, cliente].filter(Boolean).join(' · ');
      transcripcion = await transcribirConGroq(audioArchivo, groqKey, pista);
      if (soloTranscribir) {
        return json({ ok: true, modelo_voz: GROQ_WHISPER, transcripcion });
      }
    }

    const notasCombinadas = [textoBase, transcripcion].filter(Boolean).join('\n\n').trim();
    if (notasCombinadas.length < 6) {
      return json({ error: 'Dicta un audio o pega al menos una línea de notas para extraer el checklist.' }, 400);
    }
    if (notasCombinadas.length > 18000) {
      return json({ error: 'El texto es demasiado largo (máximo 18.000 caracteres por vez). Divídelo en dos partes.' }, 400);
    }

    const { items, resumen } = await extraerChecklist({
      notas: notasCombinadas,
      hojaTitulo,
      cliente,
      existentes,
      groqKey,
    });

    return json({
      ok: true,
      modelo: GROQ_MODEL,
      ...(transcripcion ? { modelo_voz: GROQ_WHISPER, transcripcion } : {}),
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
