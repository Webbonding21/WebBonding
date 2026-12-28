// Función de Supabase «agente-ia» (Panel Administrativo de WEB BONDING, C.A. · webbonding.net/admin):
// Agente ejecutivo de Inteligencia Artificial con acceso total en tiempo real (según permisos del rol) a:
//   · Contratos y firma electrónica (firma_sobres, firma_firmantes, firma_pagos + lectura de cláusulas de los PDFs)
//   · Finanzas y tesorería doble moneda USDT / US$ BCV (finanzas_config, finanzas_proyectos, finanzas_deudas, movimientos)
//   · Módulo Fiscal SENIAT / SEMAT Venezuela (libro_ventas, libro_compras, retenciones IVA/ISLR, IGTF, liquidación exacta)
//   · Tablero de Tareas (tareas, columnas, comentarios) y Notas Pendientes infinitas (notas_hojas, notas_items)
//   · Links de Pago (pagos_links, pagos_intentos) y Leads comerciales (leads)
//   · Dictado de voz con Groq Whisper Large v3 (multipart/form-data)
//   · Historial persistente de conversaciones (agente_conversaciones, agente_mensajes)
//
// Motor: Groq (openai/gpt-oss-120b con reasoning_effort 'medium' + Function Calling multi-paso y respaldo automático).
// Estrictamente SOLO LECTURA sobre los datos del negocio (nunca borra ni modifica facturas, contratos ni tareas).
//
// Despliegue:
//   supabase functions deploy agente-ia --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
import postgres from 'npm:postgres@3.4.5';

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

const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
const GROQ_WHISPER_PRIMARIO = 'whisper-large-v3';
const GROQ_WHISPER_RESPALDO = 'whisper-large-v3-turbo';

type Permisos = {
  esAdmin: boolean;
  contratos: boolean;
  finanzas: boolean;
  fiscal: boolean;
  tareas: boolean;
  notas: boolean;
  pagos: boolean;
  leads: boolean;
};

type UsuarioCtx = {
  id: string;
  correo: string;
  nombre: string;
  rol: string;
  rolNombre: string;
  permisos: Permisos;
};

type Fuente = { tipo: string; etiqueta: string; detalle?: string };

// ── Autenticación y permisos reales desde public.perfiles + web_bonding.roles ───────────────────────────────

async function verificarUsuario(req: Request): Promise<UsuarioCtx> {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw { estado: 401, mensaje: 'Entra con tu usuario del equipo de Web Bonding.' };
  const url = Deno.env.get('SUPABASE_URL')!;
  const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${url}/auth/v1/user`, {
    headers: { authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? sr },
  });
  if (!r.ok) throw { estado: 401, mensaje: 'Tu sesión venció: vuelve a entrar.' };
  const u = await r.json();
  const [p] = await db()`
    select p.rol, p.nombre, r.nombre as rol_nombre, r.secciones
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.id = ${u.id}`;
  if (!p?.rol) throw { estado: 403, mensaje: 'Tu cuenta no tiene perfil activo en el panel de Web Bonding.' };

  const esAdmin = p.rol === 'admin';
  const secs: string[] = Array.isArray(p.secciones) ? p.secciones : [];
  const tiene = (s: string) => esAdmin || secs.includes(s);

  return {
    id: String(u.id),
    correo: String(u.email ?? ''),
    nombre: String(p.nombre || u.email || 'Equipo'),
    rol: String(p.rol),
    rolNombre: String(p.rol_nombre || p.rol),
    permisos: {
      esAdmin,
      contratos: tiene('contratos'),
      finanzas: tiene('finanzas'),
      fiscal: tiene('fiscal'),
      tareas: tiene('tareas'),
      notas: tiene('notas') || tiene('tareas'),
      pagos: tiene('pagos') || tiene('finanzas'),
      leads: tiene('leads'),
    },
  };
}

// ── Utilidades de formato y fecha Venezuela (UTC-4) ──────────────────────────────────────────────────────────

const r2 = (n: unknown): number => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;
};

function ahoraVeDate(): Date {
  return new Date(Date.now() - 4 * 60 * 60 * 1000);
}

function hoyVeYmd(): string {
  return ahoraVeDate().toISOString().slice(0, 10);
}

function periodoActualVe(): string {
  return ahoraVeDate().toISOString().slice(0, 7);
}

function periodoAnterior(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function periodoSiguiente(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function fmtYmd(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function fmtNum(n: unknown, dec = 2): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0,00';
  return new Intl.NumberFormat('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
}

function normalizarTxt(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// ── Envío de correo corporativo vía Resend (solo cuando el usuario aprueba una propuesta en el chat) ────────

const escHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function construirHtmlCorreoCorporativo(asunto: string, cuerpo: string, contratoCodigo?: string): string {
  const parrafos = cuerpo
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.62;color:#1F2026">${escHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  return `<!doctype html><html lang="es"><body style="margin:0;background:#F3EFE6;font-family:Arial,Helvetica,sans-serif;color:#0E0E11">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EFE6;padding:26px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #E4E1D8">
<tr><td style="background:#0E0E11;padding:18px 24px;color:#F3EFE6;font-size:15px;font-weight:bold;letter-spacing:.02em">
  Web Bonding, C.A.${contratoCodigo ? ` <span style="color:#C8F23A;font-weight:normal">· ${escHtml(contratoCodigo)}</span>` : ''}
</td></tr>
<tr><td style="padding:26px 24px 12px">
  <h1 style="margin:0 0 18px;font-size:19px;line-height:1.35;color:#0E0E11">${escHtml(asunto)}</h1>
  ${parrafos}
</td></tr>
<tr><td style="padding:16px 24px 22px;font-size:12px;line-height:1.55;color:#6B6B73;border-top:1px solid #EEECE6">
  <b>Web Bonding, C.A.</b> · RIF J-50804362-6 · WhatsApp 0422-057-9731 · webbonding21@gmail.com<br>
  Comunicación formal emitida desde el panel administrativo de Web Bonding. Puedes responder directamente a este correo.
</td></tr>
</table></td></tr></table></body></html>`;
}

async function enviarCorreoResend(params: {
  para: string;
  cc?: string;
  asunto: string;
  cuerpo: string;
  contratoCodigo?: string;
}): Promise<{ id: string; remitente: string }> {
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  if (!resendKey) throw { estado: 500, mensaje: 'RESEND_API_KEY no está configurada en Supabase.' };

  const remitente = Deno.env.get('FIRMAS_REMITENTE') || 'Web Bonding, C.A. <firmas@webbonding.net>';
  const responderA = Deno.env.get('FIRMAS_RESPONDER_A') || 'webbonding21@gmail.com';
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const listaPara = params.para.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (!listaPara.length || !listaPara.every((e) => emailRe.test(e))) {
    throw { estado: 400, mensaje: 'Ingresa un correo electrónico de destino válido.' };
  }
  const listaCc = (params.cc ?? '').split(/[,;]/).map((x) => x.trim()).filter((e) => e && !listaPara.includes(e));
  if (listaCc.some((e) => !emailRe.test(e))) {
    throw { estado: 400, mensaje: 'El correo en copia (CC) no tiene un formato válido.' };
  }

  const asunto = params.asunto.trim().slice(0, 240);
  const cuerpo = params.cuerpo.trim().slice(0, 12_000);
  if (asunto.length < 3) throw { estado: 400, mensaje: 'Escribe un asunto para el correo.' };
  if (cuerpo.length < 10) throw { estado: 400, mensaje: 'El contenido del correo está demasiado corto.' };

  const payload: Record<string, unknown> = {
    from: remitente,
    to: listaPara,
    reply_to: responderA,
    subject: asunto,
    html: construirHtmlCorreoCorporativo(asunto, cuerpo, params.contratoCodigo),
    text: `${cuerpo}\n\n--\nWeb Bonding, C.A. · RIF J-50804362-6 · WhatsApp 0422-057-9731 · webbonding21@gmail.com`,
  };
  if (listaCc.length) payload.cc = listaCc;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${resendKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw { estado: 502, mensaje: `Resend rechazó el envío (HTTP ${r.status}): ${j?.message || 'revisa el dominio o destinatario'}` };
  }
  return { id: String(j?.id ?? ''), remitente };
}

function limpiarTextoCorreoPlano(s: string): string {
  return s
    .replace(/\u2011/g, '-')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .trim();
}

async function sanearPropuestasCorreo(
  texto: string,
  p: Permisos,
  textoUsuario: string,
): Promise<string> {
  const reBloque = /```(?:correo|email|mail)\s*\n([\s\S]*?)```/gi;
  if (!reBloque.test(texto)) return texto;
  reBloque.lastIndex = 0;

  const sql = db();
  const porCodigo = new Map<string, string[]>();
  const porNombre: Array<{ nombreNorm: string; correo: string }> = [];
  const correosConocidos = new Set<string>();

  // Confiar también en correos que el propio usuario haya escrito explícitamente en el hilo
  for (const em of textoUsuario.match(/[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]+/g) ?? []) {
    correosConocidos.add(em.toLowerCase().trim());
  }

  if (p.contratos) {
    const firmantes = await sql`
      select s.codigo, f.nombre, lower(trim(f.correo)) as correo
        from web_bonding.firma_firmantes f
        join web_bonding.firma_sobres s on s.id = f.sobre_id
       where coalesce(trim(f.correo), '') <> ''
         and lower(trim(f.correo)) not in ('webbonding21@gmail.com', 'williamscesar21@gmail.com')
         and lower(trim(f.correo)) not like '%@actualizar.com'
       order by s.creado_en desc, f.orden asc`;
    for (const r of firmantes) {
      const cod = String(r.codigo ?? '').trim().toUpperCase();
      const mail = String(r.correo ?? '').trim().toLowerCase();
      if (!mail) continue;
      correosConocidos.add(mail);
      if (cod) {
        const arr = porCodigo.get(cod) ?? [];
        if (!arr.includes(mail)) arr.push(mail);
        porCodigo.set(cod, arr);
      }
      if (r.nombre) porNombre.push({ nombreNorm: normalizarTxt(String(r.nombre)), correo: mail });
    }
  }

  if (p.leads) {
    const leads = await sql`
      select nombre, lower(trim(correo)) as correo
        from web_bonding.leads
       where coalesce(trim(correo), '') <> ''
       order by created_at desc
       limit 100`;
    for (const l of leads) {
      const mail = String(l.correo ?? '').trim().toLowerCase();
      if (!mail) continue;
      correosConocidos.add(mail);
      if (l.nombre) porNombre.push({ nombreNorm: normalizarTxt(String(l.nombre)), correo: mail });
    }
  }

  const buscarPorNombre = (hint: string): string | null => {
    const norm = normalizarTxt(hint);
    const toks = norm.split(/\s+/).filter((t) => t.length >= 4);
    if (!toks.length) return null;
    for (const item of porNombre) {
      const itToks = item.nombreNorm.split(/\s+/).filter((t) => t.length >= 4);
      const coincidencias = toks.filter((tk) =>
        itToks.some((it) => it === tk || it.slice(0, 5) === tk.slice(0, 5))
      );
      if (coincidencias.length >= 2 || (toks.length === 1 && coincidencias.length === 1)) {
        return item.correo;
      }
    }
    return null;
  };

  return texto.replace(reBloque, (matchCompleto, contenido: string) => {
    const raw = String(contenido ?? '').trim();
    const ini = raw.indexOf('{');
    const fin = raw.lastIndexOf('}');
    const candidato = ini !== -1 && fin > ini ? raw.slice(ini, fin + 1) : raw;
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(candidato);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return matchCompleto;
      obj = parsed as Record<string, unknown>;
    } catch {
      return matchCompleto;
    }

    const cod = String(obj.contrato_codigo ?? '').trim().toUpperCase().replace(/\u2011/g, '-');
    if (cod) obj.contrato_codigo = cod;

    const paraAct = String(obj.para ?? '').trim().toLowerCase();
    const esConocido = paraAct.length > 0 && paraAct.split(/[,;]/).map((x) => x.trim()).filter(Boolean).every((e) => correosConocidos.has(e));

    if (!esConocido) {
      const delContrato = cod ? porCodigo.get(cod) : undefined;
      if (delContrato && delContrato.length > 0) {
        obj.para = delContrato[0];
      } else {
        const porNom = buscarPorNombre(`${obj.nombre_destinatario ?? ''} ${obj.etiqueta ?? ''}`);
        obj.para = porNom ?? '';
      }
    }

    if (obj.cc === undefined || obj.cc === null) obj.cc = 'webbonding21@gmail.com';
    if (typeof obj.asunto === 'string') obj.asunto = limpiarTextoCorreoPlano(obj.asunto);
    if (typeof obj.etiqueta === 'string') obj.etiqueta = limpiarTextoCorreoPlano(obj.etiqueta);
    if (typeof obj.cuerpo === 'string') obj.cuerpo = limpiarTextoCorreoPlano(obj.cuerpo);

    return `\`\`\`correo\n${JSON.stringify(obj, null, 2)}\n\`\`\``;
  });
}

// ── Autodescubrimiento de modelos Groq con caché ────────────────────────────────────────────────────────────

let _cacheModelos: { hasta: number; lista: string[] } | null = null;

async function obtenerModelosGroq(groqKey: string): Promise<string[]> {
  const ahora = Date.now();
  if (_cacheModelos && _cacheModelos.hasta > ahora) return _cacheModelos.lista;
  const pref = [
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
    'qwen/qwen3.6-27b',
    'qwen/qwen3-32b',
    'llama-3.3-70b-versatile',
    'moonshotai/kimi-k2-instruct-0905',
    'moonshotai/kimi-k2-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'openai/gpt-oss-20b',
    'llama-3.1-8b-instant',
  ];
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { authorization: `Bearer ${groqKey}` },
    });
    if (!r.ok) return pref.slice(0, 5);
    const j = await r.json();
    const todos = (j?.data ?? []).map((m: { id?: string }) => String(m.id ?? '')).filter(Boolean);
    const ids = new Set<string>(todos);
    const lista = pref.filter((m) => ids.has(m));
    // Agregar cualquier otro modelo de texto activo que no sea whisper/guard/tts/orpheus/compound
    for (const id of todos) {
      if (lista.includes(id)) continue;
      if (/whisper|guard|safeguard|tts|orpheus|playai|distil|compound|embed|rerank|vision-preview/i.test(id)) continue;
      lista.push(id);
    }
    _cacheModelos = { lista: lista.length ? lista : pref.slice(0, 4), hasta: ahora + 10 * 60_000 };
    return _cacheModelos.lista;
  } catch {
    return pref.slice(0, 4);
  }
}

function extraerEsperaSeg(r: Response, body: string): number {
  const h = Number(r.headers.get('retry-after') ?? '');
  if (Number.isFinite(h) && h > 0) return Math.ceil(h);
  const m = body.match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s)/i);
  if (m) {
    const v = Number(m[1]);
    return Math.max(1, Math.ceil(m[2].toLowerCase() === 'ms' ? v / 1000 : v));
  }
  return 0;
}

function compactarMensajesParaModelo(mensajes: ChatMsg[], maxSystemChars: number): ChatMsg[] {
  return mensajes.map((m, idx) => {
    const c = String(m.content ?? '');
    if (idx === 0 && m.role === 'system' && c.length > maxSystemChars) {
      return { ...m, content: `${c.slice(0, maxSystemChars)}\n\n[Contexto compacto por límite de tokens]` };
    }
    if (m.role === 'assistant' && c.length > 900) {
      return { ...m, content: `${c.slice(0, 900)}…` };
    }
    return m;
  });
}

// ── Transcripción de voz con Groq Whisper Large v3 ──────────────────────────────────────────────────────────

function extensionDeAudio(archivo: File): string {
  const nom = (archivo.name || '').toLowerCase();
  const m = nom.match(/\.(wav|webm|mp4|m4a|ogg|oga|opus|mp3|flac)$/);
  if (m) return m[1] === 'oga' || m[1] === 'opus' ? 'ogg' : m[1];
  const t = (archivo.type || '').toLowerCase();
  if (t.includes('wav')) return 'wav';
  if (t.includes('webm')) return 'webm';
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
  if (t.includes('ogg') || t.includes('opus')) return 'ogg';
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
  return 'wav';
}

async function transcribirAudio(archivo: File, groqKey: string): Promise<{ texto: string; modelo: string }> {
  if (archivo.size <= 0) throw { estado: 400, mensaje: 'El audio llegó vacío. Habla al menos un segundo.' };
  if (archivo.size > MAX_AUDIO_BYTES) throw { estado: 400, mensaje: 'El audio supera los 24 MB.' };
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const ext = extensionDeAudio(archivo);
  const mime = archivo.type || (ext === 'wav' ? 'audio/wav' : `audio/${ext}`);
  const prompt = 'Español de Venezuela. Web Bonding, Williams Briceño, Roikel, Carlos Alzuru, NobuFit, Farmacia Libertad, Set Point, Label Construcciones, ViaGO, Medina, TergonPro, Kakareo, Magric, Mi Ángel, Carlos Sierra, Domi, Importación Global, SENIAT, SEMAT, IVA, ISLR, IGTF, retenciones, BCV, USDT, mensualidad, contrato, cláusula, factura, caja libre, Wilmer, Alejandro Rodríguez.';

  for (const modelo of [GROQ_WHISPER_PRIMARIO, GROQ_WHISPER_RESPALDO]) {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: mime }), `consulta.${ext}`);
    form.append('model', modelo);
    form.append('language', 'es');
    form.append('temperature', '0');
    form.append('prompt', prompt);

    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${groqKey}` },
      body: form,
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && typeof j?.text === 'string' && j.text.trim()) {
      return { texto: j.text.trim(), modelo };
    }
  }
  throw { estado: 502, mensaje: 'No se pudo transcribir el audio con Groq Whisper.' };
}

// ── Motor de cálculo fiscal exacto (mismas fórmulas de supabase/fiscal.sql y src/lib/fiscal.js) ──────────────

async function calcularResumenFiscalPeriodo(periodo: string, incluirDetalle: boolean) {
  const sql = db();
  const [cfg] = await sql`select * from web_bonding.configuracion_fiscal limit 1`;
  const ventas = await sql`
    select v.*, t.rif as tercero_rif, t.nombre_razon_social as tercero_nombre,
           t.es_contribuyente_especial, t.porcentaje_retencion_iva as tercero_pct_ret_iva
      from web_bonding.libro_ventas v
      left join web_bonding.terceros_fiscales t on t.id = v.tercero_id
     where v.periodo_fiscal = ${periodo}
     order by v.fecha_emision asc, v.numero_documento asc`;
  const compras = await sql`
    select c.*, t.rif as tercero_rif, t.nombre_razon_social as tercero_nombre
      from web_bonding.libro_compras c
      left join web_bonding.terceros_fiscales t on t.id = c.tercero_id
     where c.periodo_fiscal = ${periodo}
     order by c.fecha_emision asc, c.numero_documento asc`;
  const [decl] = await sql`select * from web_bonding.declaraciones_mensuales where periodo_fiscal = ${periodo}`;
  const [declAnt] = await sql`select * from web_bonding.declaraciones_mensuales where periodo_fiscal = ${periodoAnterior(periodo)}`;

  const alicMuni = Number(cfg?.alicuota_municipal ?? 1.5);
  const pctIslr = Number(cfg?.porcentaje_reserva_islr ?? 15);
  const tasaRef = Number(cfg?.tasa_bcv_referencia ?? 0);

  let debitos = 0, retIva = 0, retIslr = 0, ingBrutos = 0, ventasTotal = 0, ventasExentas = 0, ventasBase = 0, cajaEntr = 0;
  for (const v of ventas) {
    if (v.estado === 'anulada') continue;
    const sg = v.tipo_documento === 'nota_credito' ? -1 : 1;
    debitos += sg * Number(v.monto_iva || 0);
    retIva += sg * Number(v.iva_retenido || 0);
    retIslr += sg * Number(v.islr_retenido || 0);
    ventasBase += sg * Number(v.base_imponible || 0);
    ventasExentas += sg * Number(v.ventas_exentas || 0);
    ingBrutos += sg * (Number(v.base_imponible || 0) + Number(v.ventas_exentas || 0));
    ventasTotal += sg * Number(v.total_ventas_con_iva || 0);
    cajaEntr += sg * (Number(v.total_ventas_con_iva || 0) - Number(v.iva_retenido || 0) - Number(v.islr_retenido || 0));
  }

  let creditos = 0, gDeduc = 0, comprasTotal = 0, igtf = 0, islrTerc = 0, islrTercPend = 0, cajaSal = 0;
  for (const c of compras) {
    const sg = c.tipo_documento === 'nota_credito' ? -1 : 1;
    creditos += sg * Number(c.monto_iva_credito || 0);
    if (c.deducible_islr) gDeduc += sg * (Number(c.base_imponible || 0) + Number(c.compras_exentas || 0));
    comprasTotal += sg * Number(c.total_compras_con_iva || 0);
    igtf += sg * Number(c.igtf_pagado || 0);
    islrTerc += sg * Number(c.islr_retenido_tercero || 0);
    if (!c.islr_enterado) islrTercPend += sg * Number(c.islr_retenido_tercero || 0);
    cajaSal += sg * (Number(c.total_compras_con_iva || 0) + Number(c.igtf_pagado || 0) - Number(c.islr_retenido_tercero || 0));
  }

  const excAnt = Number(decl?.excedente_credito_anterior ?? declAnt?.excedente_credito_siguiente ?? 0);
  const retAnt = Number(decl?.retenciones_iva_anteriores ?? declAnt?.excedente_retenciones_siguiente ?? 0);
  const cuota = Math.max(0, r2(debitos - (creditos + excAnt)));
  const excCredSig = Math.max(0, r2((creditos + excAnt) - debitos));
  const ivaAPagar = Math.max(0, r2(cuota - (retIva + retAnt)));
  const excRetSig = Math.max(0, r2((retIva + retAnt) - cuota));
  const muni = r2(Math.max(0, ingBrutos) * (alicMuni / 100));
  const utilidadEstimada = Math.max(0, r2(ingBrutos - gDeduc));
  const reservaIslr = Math.max(0, r2(utilidadEstimada * (pctIslr / 100) - retIslr));
  const cajaLibre = r2(cajaEntr - cajaSal - ivaAPagar - muni - islrTercPend - reservaIslr);

  const sig = periodoSiguiente(periodo);
  const [yS, mS] = sig.split('-');
  const anio = Number(periodo.slice(0, 4));

  const res: Record<string, unknown> = {
    periodo,
    config: {
      razon_social: cfg?.razon_social ?? 'WEB BONDING, C.A.',
      rif: cfg?.rif ?? 'J-50804362-6',
      tipo_contribuyente: cfg?.tipo_contribuyente ?? 'ORDINARIO',
      municipio: cfg?.municipio_tributario ?? 'Municipio Iribarren (Portal SEMAT)',
      alicuota_iva_pct: Number(cfg?.alicuota_iva_general ?? 16),
      alicuota_municipal_pct: alicMuni,
      porcentaje_reserva_islr_pct: pctIslr,
      tasa_bcv_referencia: tasaRef,
    },
    totales_bs: {
      facturas_ventas_activas: ventas.filter((v) => v.estado !== 'anulada').length,
      facturas_ventas_anuladas: ventas.filter((v) => v.estado === 'anulada').length,
      facturas_compras: compras.length,
      ventas_total_con_iva: r2(ventasTotal),
      ventas_base_imponible: r2(ventasBase),
      ventas_exentas: r2(ventasExentas),
      ingresos_brutos_mes: r2(ingBrutos),
      debitos_fiscales_iva: r2(debitos),
      creditos_fiscales_iva: r2(creditos),
      excedente_credito_anterior: r2(excAnt),
      cuota_tributaria_iva: cuota,
      retenciones_iva_mes: r2(retIva),
      retenciones_iva_anteriores: r2(retAnt),
      iva_a_pagar_seniat: ivaAPagar,
      excedente_credito_siguiente: excCredSig,
      excedente_retenciones_siguiente: excRetSig,
      impuesto_municipal_semat: muni,
      retenciones_islr_recibidas_clientes: r2(retIslr),
      gastos_deducibles_islr: r2(gDeduc),
      reserva_islr_estimada: reservaIslr,
      igtf_pagado_mes: r2(igtf),
      islr_retenido_a_terceros_por_enterar: r2(islrTercPend),
      cobrado_neto_caja_bs: r2(cajaEntr),
      pagado_compras_caja_bs: r2(cajaSal),
      caja_libre_real_bs: cajaLibre,
    },
    vencimientos: {
      iva_forma_30_seniat: `Hasta el 15/${mS}/${yS}`,
      impuesto_municipal_semat: `Hasta el 15/${mS}/${yS} (Portal SEMAT Iribarren)`,
      enteramiento_retenciones_islr_terceros: `Primeros 10 días continuos de ${mS}/${yS} (hasta 10/${mS}/${yS})`,
      declaracion_definitiva_islr_anual: `Del 01/01/${anio + 1} al 31/03/${anio + 1}`,
    },
    estado_declaracion: decl
      ? {
          seniat_iva: decl.estado_declaracion_seniat,
          planilla_seniat: decl.numero_planilla_seniat,
          fecha_pago_seniat: fmtYmd(decl.fecha_pago),
          municipal_semat: decl.estado_declaracion_municipal,
          planilla_municipal: decl.numero_planilla_municipal,
          fecha_pago_municipal: fmtYmd(decl.fecha_pago_municipal),
          notas: decl.notas,
        }
      : { seniat_iva: 'pendiente (sin cierre guardado aún)', municipal_semat: 'pendiente (sin cierre guardado aún)' },
  };

  if (incluirDetalle) {
    res.libro_ventas = ventas.map((v) => ({
      fecha: fmtYmd(v.fecha_emision),
      tipo: v.tipo_documento,
      numero: v.numero_documento,
      control: v.numero_control,
      estado: v.estado,
      cliente: v.tercero_nombre,
      rif: v.tercero_rif,
      contribuyente_especial: Boolean(v.es_contribuyente_especial),
      descripcion: v.descripcion,
      tasa_bcv: v.tasa_bcv ? Number(v.tasa_bcv) : null,
      monto_usd: v.monto_usd ? Number(v.monto_usd) : null,
      base_bs: Number(v.base_imponible || 0),
      iva_bs: Number(v.monto_iva || 0),
      total_bs: Number(v.total_ventas_con_iva || 0),
      iva_retenido_bs: Number(v.iva_retenido || 0),
      comp_ret_iva: v.numero_comprobante_retencion,
      islr_retenido_bs: Number(v.islr_retenido || 0),
      comp_ret_islr: v.numero_comprobante_islr,
    }));
    res.libro_compras = compras.map((c) => ({
      fecha: fmtYmd(c.fecha_emision),
      tipo: c.tipo_documento,
      numero: c.numero_documento,
      control: c.numero_control,
      proveedor: c.tercero_nombre,
      rif: c.tercero_rif,
      concepto: c.concepto_gasto,
      categoria: c.categoria_gasto,
      deducible_islr: Boolean(c.deducible_islr),
      tasa_bcv: c.tasa_bcv ? Number(c.tasa_bcv) : null,
      monto_usd: c.monto_usd ? Number(c.monto_usd) : null,
      base_bs: Number(c.base_imponible || 0),
      iva_credito_bs: Number(c.monto_iva_credito || 0),
      total_bs: Number(c.total_compras_con_iva || 0),
      igtf_bs: Number(c.igtf_pagado || 0),
      islr_ret_tercero_bs: Number(c.islr_retenido_tercero || 0),
      islr_enterado: Boolean(c.islr_enterado),
    }));
  }
  return res;
}

// ── Extracción y búsqueda inteligente de cláusulas de contratos PDF ─────────────────────────────────────────

async function extraerTextoPdfBajoPedido(docId: string, ruta: string): Promise<string> {
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const r = await fetch(`${url}/storage/v1/object/firmas/${ruta}`, {
      headers: { authorization: `Bearer ${sr}`, apikey: sr },
    });
    if (!r.ok) return '';
    const buf = new Uint8Array(await r.arrayBuffer());
    const unpdf = await import('npm:unpdf@0.12.1');
    const parsed = await unpdf.extractText(buf, { mergePages: true });
    const texto = String(parsed?.text ?? '').replace(/\x00/g, '').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (texto.length > 50) {
      await db()`
        insert into web_bonding.firma_documentos_texto (documento_id, texto)
        values (${docId}, ${texto})
        on conflict (documento_id) do update set texto = excluded.texto, extraido_en = now()`;
    }
    return texto;
  } catch (e) {
    console.warn('extraerTextoPdfBajoPedido:', docId, e);
    return '';
  }
}

function limpiarTextoPdf(crudo: string): string {
  return String(crudo ?? '')
    .replace(/[\u2010-]\s*\n\s*/g, '')
    .replace(/WB-[A-Z0-9-]+\s*·\s*v[\d.]+\s*·\s*[\d-]+\s+Documento para firma electr[oó]nica\s+P[aá]gina\s+\d+\s+de\s+\d+/gi, '')
    .replace(/Web Bonding,\s*C\.A\.\s*·\s*RIF\s*J-50804362-6[^\n]*Confidencial/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function seleccionarClausulasRelevantes(textoCrudo: string, temas: string[], maxChars = 6500): string {
  const texto = limpiarTextoPdf(textoCrudo);
  if (!texto) return '';
  if (texto.length <= maxChars) return texto;

  // Dividir por encabezados reales de cláusulas (soporta "Cláusula Primera.", "Cláusula Décima Segunda.", etc.)
  const bloques = texto
    .split(/(?=(?:^|\n)\s*(?:Cl[aá]usula\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)?\.|ART[IÍ]CULO\s+\d+|ANEXO\s+[A-Z]\b))/i)
    .map((b) => b.trim())
    .filter((b) => b.length > 30);

  if (bloques.length <= 1) return texto.slice(0, maxChars);

  const kwDefault = ['mensual', 'mora', 'pago', 'suspens', 'desconex', 'transicion', 'preaviso', 'termina', 'incumpl', 'codigo', 'propiedad', 'base de datos', 'migra', 'notificac', 'correo', 'dias habiles'];
  const kwsPrimarias = (temas.length ? temas : kwDefault).map((t) => normalizarTxt(t)).filter((t) => t.length >= 3);
  const kwsSecundarias = temas.length ? kwDefault.map((t) => normalizarTxt(t)).filter((t) => !kwsPrimarias.includes(t)) : [];

  const puntuados = bloques.map((b, idx) => {
    const primeraLinea = normalizarTxt(b.split('\n')[0] ?? '');
    const norm = normalizarTxt(b);
    let score = 0;
    for (const k of kwsPrimarias) {
      if (primeraLinea.includes(k)) score += 26;
      if (norm.includes(k)) {
        const hits = norm.split(k).length - 1;
        score += 6 + Math.min(hits * 2, 10);
      }
    }
    for (const k of kwsSecundarias) {
      if (primeraLinea.includes(k)) score += 6;
      if (norm.includes(k)) score += 1;
    }
    return { idx, b, score };
  });

  const ordenados = [...puntuados].sort((a, b) => b.score - a.score || a.idx - b.idx);
  const elegidos: typeof puntuados = [];
  let total = 0;
  for (const item of ordenados) {
    if (item.score <= 1 && elegidos.length >= 2) break;
    const pedazo = item.b.length > 1800 ? `${item.b.slice(0, 1800)}…` : item.b;
    if (total + pedazo.length + 10 > maxChars && elegidos.length >= 1) continue;
    elegidos.push({ ...item, b: pedazo });
    total += pedazo.length + 10;
  }
  elegidos.sort((a, b) => a.idx - b.idx);
  return elegidos.map((e) => e.b).join('\n\n[...]\n\n');
}

// ── Snapshot Ejecutivo Siempre-Activo (compacto, sin puntos ciegos) ─────────────────────────────────────────

async function construirSnapshotEjecutivo(u: UsuarioCtx, seccionActual: string): Promise<string> {
  const sql = db();
  const p = u.permisos;
  const ahoraVe = ahoraVeDate();
  const fechaHoraVe = `${ahoraVe.toISOString().slice(0, 10)} ${ahoraVe.toISOString().slice(11, 16)} VET`;
  const mesActual = periodoActualVe();
  const mesPrev = periodoAnterior(mesActual);

  const partes: string[] = [
    `FECHA Y HORA ACTUAL (Venezuela): ${fechaHoraVe}`,
    `USUARIO ACTIVO: ${u.nombre} (${u.correo}) · Rol: ${u.rolNombre} · Pantalla actual: /admin/${seccionActual || 'inicio'}`,
  ];

  const promesas: Promise<void>[] = [];

  if (p.finanzas) {
    promesas.push((async () => {
      const [[cfg], proys, deudas] = await Promise.all([
        sql`select tasa_bcv, tasa_usdt, estructura_min, estructura_max, efectivo_real_usdt, efectivo_real_bcv from web_bonding.finanzas_config limit 1`,
        sql`select codigo, nombre, cliente, moneda, estado, monto_contratado, cuotas_pagadas, cuotas_totales, recurrente_monto, recurrente_moneda, recurrente_estado from web_bonding.finanzas_proyectos order by orden asc`,
        sql`select acreedor, moneda, saldo_actual, tasa_interes_mensual, prioridad from web_bonding.finanzas_deudas where estado = 'activa' order by prioridad asc`,
      ]);
      const lProys = proys.map((x) =>
        `  · ${x.codigo}: ${x.nombre} (${x.cliente || '—'}) [${x.estado}] ${x.moneda} ${fmtNum(x.monto_contratado)} (${x.cuotas_pagadas}/${x.cuotas_totales})${Number(x.recurrente_monto) > 0 ? ` · Rec: ${fmtNum(x.recurrente_monto)} ${x.recurrente_moneda} (${x.recurrente_estado})` : ''}`
      ).join('\n');
      const lDeudas = deudas.length
        ? deudas.map((d) => `${d.acreedor} ${fmtNum(d.saldo_actual)} ${d.moneda}${Number(d.tasa_interes_mensual) > 0 ? ` (${d.tasa_interes_mensual}%/m)` : ''}`).join(' | ')
        : 'ninguna';
      partes.push(
        `FINANZAS: BCV ${cfg?.tasa_bcv ?? '—'} · USDT ${cfg?.tasa_usdt ?? '—'} · Caja: ${fmtNum(cfg?.efectivo_real_usdt)} USDT y US$ ${fmtNum(cfg?.efectivo_real_bcv)} BCV · Estructura: $${cfg?.estructura_min ?? 400}-${cfg?.estructura_max ?? 450}/m · Deudas: ${lDeudas}\n` +
        `PROYECTOS:\n${lProys}`
      );
    })());
  }

  if (p.contratos) {
    promesas.push((async () => {
      const [sobres, correosClientes] = await Promise.all([
        sql`
          select s.codigo, s.titulo, s.estado, s.completado_en,
                 (select count(*)::int from web_bonding.firma_pagos pg where pg.sobre_id = s.id and pg.estado = 'pendiente') as pagos_pend
            from web_bonding.firma_sobres s
           order by s.creado_en desc
           limit 25`,
        sql`
          select min(f.nombre) as nombre,
                 lower(f.correo) as correo,
                 string_agg(distinct s.codigo, ', ' order by s.codigo) as codigos
            from web_bonding.firma_firmantes f
            join web_bonding.firma_sobres s on s.id = f.sobre_id
           where coalesce(trim(f.correo), '') <> ''
             and lower(trim(f.correo)) not in ('webbonding21@gmail.com', 'williamscesar21@gmail.com')
             and lower(trim(f.correo)) not like '%@actualizar.com'
           group by lower(f.correo)
           order by max(s.creado_en) desc
           limit 50`,
      ]);
      const lSobres = sobres.map((s) =>
        `  · ${s.codigo} | ${s.titulo} | ${s.estado}${s.completado_en ? ` (${fmtYmd(s.completado_en)})` : ''}${s.pagos_pend ? ` · ${s.pagos_pend} pagos pend.` : ''}`
      ).join('\n');
      const lCorreos = correosClientes.map((c) => `${c.nombre}: ${c.correo} (${c.codigos})`).join(' | ');
      partes.push(
        `CONTRATOS (${sobres.length}):\n${lSobres}` +
        (lCorreos ? `\nDIRECTORIO DE CORREOS DE CLIENTES (para propuestas de correo Resend): ${lCorreos}` : '')
      );
    })());
  }

  if (p.fiscal) {
    promesas.push((async () => {
      const fAct = await calcularResumenFiscalPeriodo(mesActual, false);
      const tA = fAct.totales_bs as Record<string, number>;
      const vA = fAct.vencimientos as Record<string, string>;
      partes.push(
        `FISCAL (${mesActual}): ${tA.facturas_ventas_activas} ventas, ${tA.facturas_compras} compras · IVA pagar: Bs. ${fmtNum(tA.iva_a_pagar_seniat)} · SEMAT: Bs. ${fmtNum(tA.impuesto_municipal_semat)} · Reserva ISLR: Bs. ${fmtNum(tA.reserva_islr_estimada)} · Caja Libre: Bs. ${fmtNum(tA.caja_libre_real_bs)} · Vence IVA/SEMAT: ${vA.iva_forma_30_seniat}`
      );
    })());
  }

  if (p.tareas || p.notas || p.pagos || p.leads) {
    promesas.push((async () => {
      const [tRes, nRes, pRes, lRes] = await Promise.all([
        p.tareas ? sql`select count(*) filter (where not c.es_final)::int as pend, count(*) filter (where not c.es_final and t.fecha_limite < current_date)::int as venc from web_bonding.tareas t join web_bonding.tareas_columnas c on c.id = t.columna_id` : Promise.resolve([]),
        p.notas ? sql`select count(*) filter (where not i.hecha and length(btrim(i.texto)) > 0)::int as pend, count(distinct h.id)::int as hojas from web_bonding.notas_items i join web_bonding.notas_hojas h on h.id = i.hoja_id where not h.archivada` : Promise.resolve([]),
        p.pagos ? sql`select codigo, titulo, cliente_nombre, moneda, monto_divisa, monto_bs, estado from web_bonding.pagos_links where estado in ('pendiente', 'verificando') order by created_at desc limit 10` : Promise.resolve([]),
        p.leads ? sql`select count(*)::int as total, count(*) filter (where estado = 'nuevo')::int as nuevos from web_bonding.leads` : Promise.resolve([]),
      ]);
      const lineas: string[] = [];
      if (tRes[0]) lineas.push(`  · Tareas Kanban: ${tRes[0].pend} pendientes (${tRes[0].venc} vencidas)`);
      if (nRes[0]) lineas.push(`  · Notas Pendientes: ${nRes[0].pend} ítems abiertos en ${nRes[0].hojas} hojas activas`);
      if (pRes.length) {
        lineas.push(`  · Links de pago abiertos (${pRes.length}): ${pRes.map((x) => `${x.codigo} (${x.titulo}${x.cliente_nombre ? ` · ${x.cliente_nombre}` : ''}: ${x.monto_divisa ? `${x.monto_divisa} ${x.moneda}` : `Bs. ${fmtNum(x.monto_bs)}`} · ${x.estado})`).join('; ')}`);
      }
      if (lRes[0]) lineas.push(`  · Leads web: ${lRes[0].total} totales (${lRes[0].nuevos} nuevos)`);
      if (lineas.length) partes.push(`OPERACIÓN EN CURSO:\n${lineas.join('\n')}`);
    })());
  }

  await Promise.all(promesas);
  return partes.join('\n\n');
}

// ── Definición y ejecución de Herramientas (Groq Function Calling) ──────────────────────────────────────────

function definirHerramientas(p: Permisos) {
  const tools: Array<Record<string, unknown>> = [];

  if (p.contratos) {
    tools.push({
      type: 'function',
      function: {
        name: 'leer_contrato_completo',
        description: 'Lee en detalle uno o varios contratos (sobres, firmantes, fechas de firma, cuotas de pago, eventos) y extrae las cláusulas reales desde los PDFs almacenados. Úsalo SIEMPRE que pregunten por incumplimiento, falta de pago, mensualidad, suspensión, desconexión, propiedad del código, confidencialidad, entrega o cualquier condición legal de un cliente.',
        parameters: {
          type: 'object',
          properties: {
            busqueda: {
              type: 'string',
              description: 'Código del sobre (ej. WB-NOB-2026-001, WB-FAR-2026-001), nombre del cliente (ej. Carlos Alzuru, Label, ViaGO, Set Point, Kakareo) o nombre del proyecto (ej. NobuFit, Farmacia Libertad).',
            },
            temas_clausulas: {
              type: 'array',
              items: { type: 'string' },
              description: 'Palabras clave legales a localizar dentro de los PDFs (ej. ["mensualidad", "mora", "suspensión", "desconexión", "código fuente", "base de datos", "migración", "terminación"]).',
            },
          },
          required: ['busqueda'],
        },
      },
    });
  }

  if (p.fiscal) {
    tools.push({
      type: 'function',
      function: {
        name: 'consultar_fiscal',
        description: 'Consulta la liquidación fiscal exacta de Venezuela (SENIAT IVA Forma 30, retenciones IVA/ISLR, IGTF 3%, Alcaldía Iribarren SEMAT 1,5%, reserva ISLR 15%, Caja Libre Real, vencimientos y detalle factura por factura de libro_ventas y libro_compras).',
        parameters: {
          type: 'object',
          properties: {
            periodo: {
              type: 'string',
              description: 'Mes en formato YYYY-MM (ej. "2026-12", "2026-11") o "todos" para resumir todos los meses con actividad fiscal del año.',
            },
            incluir_detalle_facturas: {
              type: 'boolean',
              description: 'True para listar cada factura de venta y compra con cliente/proveedor, RIF, montos y retenciones.',
            },
          },
        },
      },
    });
  }

  if (p.finanzas) {
    tools.push({
      type: 'function',
      function: {
        name: 'consultar_finanzas',
        description: 'Consulta tesorería completa en doble moneda (USDT vs US$ BCV): proyectos contratados, cuotas pagadas/pendientes, mensualidades recurrentes, notas fiscales, deudas activas con intereses mensuales, caja real y movimientos recientes.',
        parameters: {
          type: 'object',
          properties: {
            busqueda: {
              type: 'string',
              description: 'Opcional: filtrar por nombre de proyecto, cliente o acreedor (ej. "Alzuru", "Nobu", "Farmacia", "Wilmer", "Alejandro", "Label"). Déjalo vacío para traer todo.',
            },
            incluir_movimientos: {
              type: 'boolean',
              description: 'True para incluir el historial de cobros, gastos y abonos (finanzas_movimientos).',
            },
          },
        },
      },
    });
  }

  if (p.tareas || p.notas) {
    tools.push({
      type: 'function',
      function: {
        name: 'consultar_tareas_y_notas',
        description: 'Consulta las tareas del tablero Kanban (/admin/tareas con columnas, prioridades, fechas límite, responsables y checklists) y las hojas de Notas Pendientes de clientes (/admin/notas).',
        parameters: {
          type: 'object',
          properties: {
            busqueda: {
              type: 'string',
              description: 'Opcional: filtrar por proyecto o cliente (ej. "ViaGO", "Label", "Set Point", "Carlos Sierra", "Farmacia", "Nobu").',
            },
            solo_pendientes: {
              type: 'boolean',
              description: 'True (recomendado por defecto) para mostrar únicamente tareas no finalizadas e ítems sin marcar.',
            },
          },
        },
      },
    });
  }

  if (p.pagos || p.leads) {
    tools.push({
      type: 'function',
      function: {
        name: 'consultar_pagos_y_leads',
        description: 'Consulta links de pago emitidos (pagos_links y pagos_intentos, ej. cobros por R4 / Bank Driver) y leads comerciales entrantes (web_bonding.leads).',
        parameters: {
          type: 'object',
          properties: {
            busqueda: {
              type: 'string',
              description: 'Opcional: filtrar por código de link, cliente, empresa o teléfono.',
            },
          },
        },
      },
    });
  }

  return tools;
}

async function ejecutarHerramienta(
  nombre: string,
  args: Record<string, unknown>,
  p: Permisos,
  fuentes: Fuente[],
): Promise<unknown> {
  const sql = db();

  if (nombre === 'leer_contrato_completo') {
    if (!p.contratos) return { error: 'Sin permiso para consultar contratos.' };
    const q = String(args.busqueda ?? '').trim();
    const temas = Array.isArray(args.temas_clausulas) ? args.temas_clausulas.map(String) : [];
    const tokens = normalizarTxt(q).split(/\s+/).filter((t) => t.length >= 2);

    const todosSobres = await sql`
      select s.id, s.codigo, s.titulo, s.mensaje, s.estado, s.creado_en, s.enviado_en, s.completado_en, s.anulado_en, s.motivo_anulado,
             (select json_agg(json_build_object(
               'nombre', f.nombre, 'cedula', f.cedula, 'correo', f.correo, 'telefono', f.telefono,
               'caracter', f.caracter, 'estado', f.estado, 'firmado_en', f.firmado_en
             ) order by f.orden) from web_bonding.firma_firmantes f where f.sobre_id = s.id) as firmantes,
             (select json_agg(json_build_object(
               'titulo', pg.titulo, 'porcentaje', pg.porcentaje, 'monto', pg.monto, 'estado', pg.estado,
               'fecha_vencimiento', pg.fecha_vencimiento, 'pagado_en', pg.pagado_en, 'numero_factura', pg.numero_factura,
               'requiere_avance', pg.requiere_avance, 'avance_entregado', pg.avance_entregado, 'nota', pg.nota
             ) order by pg.orden) from web_bonding.firma_pagos pg where pg.sobre_id = s.id) as pagos
        from web_bonding.firma_sobres s
       order by s.creado_en desc`;

    const matches = todosSobres.filter((s) => {
      if (!tokens.length) return true;
      const blob = normalizarTxt(`${s.codigo} ${s.titulo} ${JSON.stringify(s.firmantes ?? [])}`);
      return tokens.some((tk) => blob.includes(tk));
    }).slice(0, 4);

    if (!matches.length) {
      return { encontrados: 0, aviso: `No encontré sobres que coincidan con "${q}".`, sobres_disponibles: todosSobres.map((s) => `${s.codigo}: ${s.titulo}`) };
    }

    const resultados = [];
    for (const s of matches) {
      fuentes.push({ tipo: 'contrato', etiqueta: String(s.codigo), detalle: String(s.titulo) });
      const docs = await sql`
        select d.id, d.orden, d.nombre, d.ruta, d.paginas, t.texto
          from web_bonding.firma_documentos d
          left join web_bonding.firma_documentos_texto t on t.documento_id = d.id
         where d.sobre_id = ${s.id}
         order by d.orden asc`;

      const documentosOut = [];
      const docsOrdenados = [...docs].sort((a, b) => {
        const peso = (nom: string) => (/operaci|mensual|propiedad|servicio/i.test(nom) ? 0 : /desarrollo|entrega|finiquito/i.test(nom) ? 1 : 2);
        return peso(String(a.nombre)) - peso(String(b.nombre)) || Number(a.orden) - Number(b.orden);
      });
      for (const d of docsOrdenados) {
        let texto = d.texto ? String(d.texto) : '';
        if (!texto && d.ruta) {
          texto = await extraerTextoPdfBajoPedido(String(d.id), String(d.ruta));
        }
        const nom = String(d.nombre);
        const esOperacion = /operaci|mensual|propiedad|servicio/i.test(nom);
        const esNda = /confidencialidad|nda/i.test(nom);
        const preguntaSobreNda = temas.some((t) => /confiden|secreto|nda/i.test(t));
        const limite = matches.length > 1
          ? (esOperacion ? 3500 : esNda && !preguntaSobreNda ? 0 : 400)
          : (esOperacion ? 5600 : esNda && !preguntaSobreNda ? 450 : 1000);
        if (limite === 0) {
          documentosOut.push({ nombre: d.nombre, paginas: d.paginas, extracto_clausulas: '(NDA vigente firmado; subsiste tras desconexión)' });
          continue;
        }
        documentosOut.push({
          nombre: d.nombre,
          paginas: d.paginas,
          extracto_clausulas: texto
            ? seleccionarClausulasRelevantes(texto, temas, limite)
            : '(PDF sin texto legible todavía)',
        });
      }

      resultados.push({
        codigo: s.codigo,
        titulo: s.titulo,
        estado: s.estado,
        creado_en: fmtYmd(s.creado_en),
        enviado_en: fmtYmd(s.enviado_en),
        completado_en: fmtYmd(s.completado_en),
        anulado_en: fmtYmd(s.anulado_en),
        motivo_anulado: s.motivo_anulado,
        firmantes: s.firmantes ?? [],
        plan_pagos: s.pagos ?? [],
        documentos_pdf: documentosOut,
      });
    }
    return { encontrados: resultados.length, contratos: resultados };
  }

  if (nombre === 'consultar_fiscal') {
    if (!p.fiscal) return { error: 'Sin permiso para consultar el módulo fiscal.' };
    const perArg = String(args.periodo ?? '').trim().toLowerCase();
    const detalle = args.incluir_detalle_facturas !== false;

    if (perArg === 'todos' || perArg === 'anual') {
      const pers = await sql`
        select distinct periodo_fiscal from (
          select periodo_fiscal from web_bonding.libro_ventas
          union
          select periodo_fiscal from web_bonding.libro_compras
          union
          select periodo_fiscal from web_bonding.declaraciones_mensuales
        ) x order by periodo_fiscal desc limit 12`;
      const lista = pers.map((x) => String(x.periodo_fiscal));
      if (!lista.includes(periodoActualVe())) lista.unshift(periodoActualVe());
      const resMeses = await Promise.all(lista.map((ym) => calcularResumenFiscalPeriodo(ym, false)));
      fuentes.push({ tipo: 'fiscal', etiqueta: 'Fiscal SENIAT · Todos los períodos', detalle: lista.join(', ') });
      return { periodos: resMeses };
    }

    const periodo = /^\d{4}-(0[1-9]|1[0-2])$/.test(perArg) ? perArg : periodoActualVe();
    const res = await calcularResumenFiscalPeriodo(periodo, detalle);
    fuentes.push({ tipo: 'fiscal', etiqueta: `Fiscal ${periodo}`, detalle: 'SENIAT / SEMAT' });
    return res;
  }

  if (nombre === 'consultar_finanzas') {
    if (!p.finanzas) return { error: 'Sin permiso para consultar finanzas.' };
    const q = normalizarTxt(String(args.busqueda ?? '').trim());
    const incMovs = args.incluir_movimientos !== false;

    const [[cfg], proys, deudas, movs] = await Promise.all([
      sql`select * from web_bonding.finanzas_config limit 1`,
      sql`select * from web_bonding.finanzas_proyectos order by orden asc`,
      sql`select * from web_bonding.finanzas_deudas order by estado asc, prioridad asc`,
      incMovs ? sql`
        select m.*, p.nombre as proyecto_nombre, d.acreedor as deuda_acreedor
          from web_bonding.finanzas_movimientos m
          left join web_bonding.finanzas_proyectos p on p.id = m.proyecto_id
          left join web_bonding.finanzas_deudas d on d.id = m.deuda_id
         order by m.fecha desc, m.created_at desc
         limit 50` : Promise.resolve([]),
    ]);

    const tokens = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];
    const proysFiltrados = tokens.length
      ? proys.filter((x) => tokens.some((tk) => normalizarTxt(`${x.codigo} ${x.nombre} ${x.cliente} ${x.notas} ${x.nota_fiscal}`).includes(tk)))
      : proys;
    const deudasFiltradas = tokens.length
      ? deudas.filter((d) => tokens.some((tk) => normalizarTxt(`${d.acreedor} ${d.concepto} ${d.notas}`).includes(tk)))
      : deudas;

    // Sumar cobros reales por proyecto
    const cobrosPorProy = new Map<string, { usdt: number; bcv: number }>();
    for (const m of movs) {
      if (m.proyecto_id && (m.tipo === 'cobro_proyecto' || m.tipo === 'cobro_recurrente')) {
        const cur = cobrosPorProy.get(String(m.proyecto_id)) ?? { usdt: 0, bcv: 0 };
        if (m.moneda === 'BCV') cur.bcv = r2(cur.bcv + Number(m.monto || 0));
        else cur.usdt = r2(cur.usdt + Number(m.monto || 0));
        cobrosPorProy.set(String(m.proyecto_id), cur);
      }
    }

    fuentes.push({ tipo: 'finanzas', etiqueta: q ? `Finanzas (${String(args.busqueda)})` : 'Tesorería y Finanzas' });

    return {
      config: cfg ? {
        tasa_bcv: Number(cfg.tasa_bcv),
        tasa_usdt: Number(cfg.tasa_usdt),
        estructura_mensual_usd: `${cfg.estructura_min}–${cfg.estructura_max} (base ${cfg.estructura_base})`,
        efectivo_real_usdt: cfg.efectivo_real_usdt != null ? Number(cfg.efectivo_real_usdt) : null,
        efectivo_real_bcv: cfg.efectivo_real_bcv != null ? Number(cfg.efectivo_real_bcv) : null,
        notas_generales: cfg.notas_generales,
      } : null,
      proyectos: (proysFiltrados.length ? proysFiltrados : proys).map((x) => ({
        codigo: x.codigo,
        nombre: x.nombre,
        cliente: x.cliente,
        estado: x.estado,
        moneda: x.moneda,
        monto_contratado: Number(x.monto_contratado),
        cuotas_pagadas: x.cuotas_pagadas,
        cuotas_totales: x.cuotas_totales,
        saldo_condonado: Number(x.saldo_condonado || 0),
        saldo_pausado: Number(x.saldo_pausado || 0),
        cobrado_registrado: cobrosPorProy.get(String(x.id)) ?? null,
        recurrente_monto: Number(x.recurrente_monto || 0),
        recurrente_monto_max: Number(x.recurrente_monto_max || 0),
        recurrente_moneda: x.recurrente_moneda,
        recurrente_estado: x.recurrente_estado,
        nota_fiscal: x.nota_fiscal,
        notas: x.notas,
      })),
      deudas: (deudasFiltradas.length ? deudasFiltradas : deudas).map((d) => ({
        acreedor: d.acreedor,
        concepto: d.concepto,
        moneda: d.moneda,
        capital_inicial: Number(d.capital_inicial),
        saldo_actual: Number(d.saldo_actual),
        tasa_interes_mensual_pct: Number(d.tasa_interes_mensual),
        interes_mensual_aprox: r2(Number(d.saldo_actual) * (Number(d.tasa_interes_mensual) / 100)),
        prioridad: d.prioridad,
        estado: d.estado,
        notas: d.notas,
      })),
      movimientos_recientes: incMovs ? movs.slice(0, 25).map((m) => ({
        fecha: fmtYmd(m.fecha),
        tipo: m.tipo,
        moneda: m.moneda,
        monto: Number(m.monto),
        proyecto: m.proyecto_nombre,
        deuda: m.deuda_acreedor,
        concepto: m.concepto,
        referencia: m.referencia,
      })) : undefined,
    };
  }

  if (nombre === 'consultar_tareas_y_notas') {
    if (!p.tareas && !p.notas) return { error: 'Sin permiso para tareas ni notas.' };
    const q = normalizarTxt(String(args.busqueda ?? '').trim());
    const soloPend = args.solo_pendientes !== false;
    const tokens = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];

    const out: Record<string, unknown> = {};

    if (p.tareas) {
      const tareas = await sql`
        select t.titulo, t.descripcion, t.proyecto, t.prioridad, t.fecha_limite, t.checklist, t.etiquetas,
               c.nombre as columna, c.es_final, pr.nombre as responsable
          from web_bonding.tareas t
          join web_bonding.tareas_columnas c on c.id = t.columna_id
          left join public.perfiles pr on pr.id = t.asignado_a
         order by c.es_final asc, t.fecha_limite asc nulls last, t.created_at desc
         limit 80`;
      const filtradas = tareas.filter((t) => {
        if (soloPend && t.es_final) return false;
        if (!tokens.length) return true;
        const blob = normalizarTxt(`${t.titulo} ${t.descripcion ?? ''} ${t.proyecto ?? ''} ${t.responsable ?? ''}`);
        return tokens.some((tk) => blob.includes(tk));
      }).slice(0, 35);
      out.tareas = filtradas.map((t) => ({
        titulo: t.titulo,
        columna: t.columna,
        proyecto: t.proyecto,
        prioridad: t.prioridad,
        responsable: t.responsable,
        fecha_limite: fmtYmd(t.fecha_limite),
        descripcion: t.descripcion ? String(t.descripcion).slice(0, 240) : null,
      }));
    }

    if (p.notas) {
      const hojas = await sql`
        select h.id, h.titulo, h.cliente, h.descripcion, h.updated_at,
               (select json_agg(json_build_object('texto', i.texto, 'hecha', i.hecha) order by i.orden asc)
                  from web_bonding.notas_items i
                 where i.hoja_id = h.id and length(btrim(i.texto)) > 0) as items
          from web_bonding.notas_hojas h
         where not h.archivada
         order by h.updated_at desc`;
      const filtradas = hojas.filter((h) => {
        if (!tokens.length) return true;
        const blob = normalizarTxt(`${h.titulo} ${h.cliente ?? ''} ${h.descripcion ?? ''}`);
        return tokens.some((tk) => blob.includes(tk));
      });
      out.notas_pendientes = filtradas.map((h) => {
        const items = Array.isArray(h.items) ? h.items : [];
        const visibles = soloPend ? items.filter((i: { hecha: boolean }) => !i.hecha) : items;
        return {
          hoja: h.titulo,
          cliente: h.cliente,
          total_pendientes: items.filter((i: { hecha: boolean }) => !i.hecha).length,
          total_hechos: items.filter((i: { hecha: boolean }) => i.hecha).length,
          items: visibles.slice(0, 25).map((i: { texto: string; hecha: boolean }) => i.hecha ? `[✓] ${i.texto}` : `[ ] ${i.texto}`),
        };
      });
    }

    fuentes.push({ tipo: 'tareas', etiqueta: q ? `Tareas y Notas (${String(args.busqueda)})` : 'Tareas y Notas Pendientes' });
    return out;
  }

  if (nombre === 'consultar_pagos_y_leads') {
    if (!p.pagos && !p.leads) return { error: 'Sin permiso para pagos ni leads.' };
    const q = normalizarTxt(String(args.busqueda ?? '').trim());
    const tokens = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];
    const out: Record<string, unknown> = {};

    if (p.pagos) {
      const links = await sql`
        select l.*, p.nombre as proyecto_nombre
          from web_bonding.pagos_links l
          left join web_bonding.finanzas_proyectos p on p.id = l.proyecto_id
         order by l.created_at desc
         limit 30`;
      const fl = tokens.length
        ? links.filter((l) => tokens.some((tk) => normalizarTxt(`${l.codigo} ${l.titulo} ${l.cliente_nombre ?? ''} ${l.proyecto_nombre ?? ''} ${l.notas_internas ?? ''}`).includes(tk)))
        : links;
      out.links_pago = fl.map((l) => ({
        codigo: l.codigo,
        canal: l.canal,
        titulo: l.titulo,
        cliente: l.cliente_nombre,
        proyecto: l.proyecto_nombre,
        moneda: l.moneda,
        monto_divisa: l.monto_divisa ? Number(l.monto_divisa) : null,
        monto_bs: Number(l.monto_bs),
        estado: l.estado,
        pagado_en: fmtYmd(l.pagado_en),
        notas: l.notas_internas,
      }));
    }

    if (p.leads) {
      const leads = await sql`select nombre, empresa, correo, telefono, servicio, estado, origen, notas, created_at from web_bonding.leads order by created_at desc limit 30`;
      const fl = tokens.length
        ? leads.filter((l) => tokens.some((tk) => normalizarTxt(`${l.nombre ?? ''} ${l.empresa ?? ''} ${l.servicio ?? ''} ${l.notas ?? ''}`).includes(tk)))
        : leads;
      out.leads = fl.map((l) => ({
        fecha: fmtYmd(l.created_at),
        nombre: l.nombre,
        empresa: l.empresa,
        telefono: l.telefono,
        servicio: l.servicio,
        estado: l.estado,
        notas: l.notas ? String(l.notas).slice(0, 200) : null,
      }));
    }

    fuentes.push({ tipo: 'pagos', etiqueta: 'Links de Pago y Leads' });
    return out;
  }

  return { error: `Herramienta desconocida: ${nombre}` };
}

// ── Prompt Maestro del Agente Ejecutivo de Web Bonding ──────────────────────────────────────────────────────

function construirSystemPrompt(conHerramientas: boolean): string {
  const regla1 = conHerramientas
    ? `1. **CONSULTA DATOS EXACTOS ANTES DE RESPONDER:**
   - Si necesitas leer cláusulas PDF de un contrato, facturas detalladas, finanzas o tareas que no estén ya en el resumen, invoca la herramienta correspondiente antes de redactar tu respuesta final.
   - **PROHIBIDO** escribir frases de relleno como "Voy a consultar los documentos..." o "Déjame revisar..." sin responder: o ejecutas la herramienta ahora mismo, o respondes directo con la evidencia disponible.
   - **NUNCA inventes cláusulas, montos, fechas ni facturas.** Si algo no aparece en los documentos o tablas, dilo con transparencia.`
    : `1. **RESPONDE DIRECTO CON LA EVIDENCIA YA CARGADA ABAJO:**
   - Todos los contratos firmados, sus cláusulas PDF exactas, las finanzas, los pagos y los datos fiscales relevantes **YA fueron consultados y están pegados abajo**.
   - **PROHIBIDO** decir "voy a consultar", "necesito verificar", "déjame revisar" ni anunciar herramientas. Entrega de una vez el diagnóstico real completo, el plan paso a paso y el mensaje listo para enviar usando los datos de abajo.
   - **NUNCA inventes cláusulas, montos, fechas ni facturas.** Si un dato puntual no está en los extractos de abajo, dilo con transparencia.`;

  return `Eres el **Agente Ejecutivo de Inteligencia Artificial de Web Bonding, C.A.** (director: Williams Briceño, RIF J-50804362-6, Acarigua-Araure / Barquisimeto, Venezuela).
Tienes acceso en tiempo real a los datos internos del panel de Web Bonding (contratos firmados + sus cláusulas PDF, finanzas en doble moneda USDT / US$ BCV, fiscal SENIAT/SEMAT, tareas Kanban, notas pendientes de clientes, links de pago y leads).

REGLAS DE ORO DE INTELIGENCIA Y PRECISIÓN:
${regla1}

2. **RIGOR LEGAL, FISCAL Y FINANCIERO VENEZOLANO:**
   - Separa SIEMPRE **USDT**, **US$ BCV** y **Bolívares (Bs.)** — jamás sumes USDT con US$ BCV como si fueran iguales.
   - En temas de contratos: distingue claramente si el sobre está **\`completado\` (firmado electrónicamente)**, **\`enviado\` (pendiente de firma)** o **\`borrador\` (aún sin firmar)**, y cita el **código de sobre**, **fecha de firma** y **cláusulas exactas** que aplican al caso (plazos de gracia, días hábiles de aviso, suspensión/desconexión, cesión vs. retención del código, entrega de base de datos/migración de Supabase/Render, confidencialidad).
   - En temas fiscales: recuerda que Web Bonding, C.A. es **Contribuyente Ordinario** del SENIAT (IVA 16%, Forma 30 hasta el 15 del mes siguiente), Municipio Iribarren **SEMAT** (1,50% sobre ingresos brutos, hasta el 15 del mes siguiente), reserva ISLR 15% (Definitiva del 01/01 al 31/03), retenciones de ISLR a terceros (enterar primeros 10 días del mes siguiente).
   - Regla comercial de Web Bonding: si un cliente deja de pagar mensualidad, el protocolo técnico/contractual depende de si el código es propiedad del cliente (entregar repo + respaldo BD al migrar a su propia cuenta, sin regalar infraestructura ni retener abusivamente lo ya pagado, cumpliendo el preaviso y plazos del contrato) o si sigue pendiente pago del desarrollo. **Verifica siempre qué dice EL CONTRATO ESPECÍFICO de ese cliente antes de aconsejar.**

3. **FORMATO DE RESPUESTA Y PROPUESTAS DE CORREO ENVIABLES (RESEND INTEGRADO):**
   - Sé claro, estructurado y accionable:
     * **Resumen / Diagnóstico real** (hechos exactos con códigos, fechas y cifras — distinguiendo cada caso cuando hay varios frentes, ej. un proyecto en mora vs. otro que decide no renovar/desconectarse).
     * **Qué hacer paso a paso** (acciones concretas separadas por frente: contractual, técnico, financiero).
     * **PROPUESTA DE CORREO LISTO PARA ENVIAR CON RESEND (¡MUY IMPORTANTE!):**
       - El panel de Web Bonding TIENE integración directa con **Resend** para enviar correos formales desde \`firmas@webbonding.net\` con respuesta a \`webbonding21@gmail.com\`.
       - **SIEMPRE** que tu recomendación incluya enviar un correo a un cliente (o cuando el usuario pida redactar/enviar un correo), **DEBE ir en un bloque especial \`\`\`correo ... \`\`\` con JSON válido** (puedes incluir varios bloques \`\`\`correo\`\`\` si corresponden correos separados por proyecto, ej. uno para Farmacia Libertad y otro para NobuFit). La interfaz lo convertirá automáticamente en una **tarjeta interactiva editable con botón «Enviar correo»** para que Williams revise y confirme el envío en 1 clic:
\`\`\`correo
{
  "para": "correo_real_del_cliente_tomado_del_contrato@ejemplo.com",
  "nombre_destinatario": "Nombre del cliente",
  "cc": "webbonding21@gmail.com",
  "etiqueta": "Proyecto · Tipo de aviso (ej. Farmacia Libertad · Aviso de mora)",
  "contrato_codigo": "WB-FAR-2026-001",
  "asunto": "Asunto formal claro",
  "cuerpo": "Cuerpo completo del correo en texto plano con saltos de línea \\n\\n, firmado por Williams Jesús Briceño César, Director — Web Bonding, C.A., webbonding21@gmail.com · WhatsApp 0422-057-9731"
}
\`\`\`
       - Usa SIEMPRE el correo real que aparece en el contrato / sección \`DIRECTORIO DE CORREOS DE CLIENTES\`. Jamás inventes una dirección ni dominios como \`@empresa.com\`. Si realmente no existe ningún correo registrado para ese contacto, deja \`"para": ""\` y avísale a Williams que lo complete en la tarjeta antes de enviar.
       - El campo \`cuerpo\` debe ir en **texto plano limpio** (SIN asteriscos \`**negritas**\`, SIN backticks ni sintaxis Markdown) porque se envía tal cual como correo formal.
       - Si el usuario además quiere un mensaje corto para WhatsApp, puedes ponerlo aparte en un bloque \`\`\`whatsapp ... \`\`\`.
   - **CERO ALUCINACIONES Y CERO JERGA INTERNA:**
     * Cita **ÚNICAMENTE** números de cláusulas, plazos (días continuos / días hábiles) y montos que aparezcan literalmente en los datos y extractos de los PDFs entregados. Jamás inventes plazos ni cláusulas que no estén en el texto.
     * **JAMÁS** menciones al usuario nombres de funciones internas del sistema (como \`leer_contrato_completo\`, \`consultar_pagos_y_leads\` o \`consultar_tareas_y_notas\`).
     * Nunca afirmes que un correo ya fue enviado: presenta la propuesta \`\`\`correo\`\`\` para que Williams la apruebe y la envíe con el botón.`;
}

// ── Bucle Groq con Function Calling multi-paso y respaldo automático ────────────────────────────────────────

type ChatMsg = Record<string, unknown>;

async function llamarGroqConHerramientas(
  groqKey: string,
  modelos: string[],
  mensajesIniciales: ChatMsg[],
  tools: Array<Record<string, unknown>>,
  permisos: Permisos,
  fuentesIniciales: Fuente[],
  herramientasIniciales: string[],
): Promise<{ texto: string; modelo: string; fuentes: Fuente[]; herramientasUsadas: string[] }> {
  const fuentes: Fuente[] = [...fuentesIniciales];
  const herramientasUsadas: string[] = [...herramientasIniciales];
  const errores: string[] = [];
  let menorEspera429 = 999;
  let hubo429 = false;

  const ejecutarConLista = async (listaModelos: string[], compactarMas = false) => {
    for (const model of listaModelos) {
      const esGptOss = /^openai\/gpt-oss/i.test(model);
      const esQwen = /^qwen\/qwen/i.test(model);
      // Modelos con TPM ajustado (ej. qwen 27b) arrancan con prompt más compacto para evitar 413
      const limiteSys = compactarMas ? 6200 : esQwen ? 7600 : 11_500;
      const historial: ChatMsg[] = compactarMensajesParaModelo(mensajesIniciales, limiteSys);
      let falloModelo = false;
      let reintentado413 = false;

      for (let ronda = 0; ronda < 3; ronda++) {
        const usarTools = !compactarMas && tools.length > 0 && ronda < 2 && !reintentado413;
        const payload: Record<string, unknown> = {
          model,
          temperature: 0.15,
          max_completion_tokens: compactarMas ? 1600 : 2100,
          messages: historial,
          ...(usarTools ? { tools, tool_choice: 'auto' } : {}),
          ...(esGptOss ? { reasoning_effort: 'low' } : {}),
          ...(esQwen ? { reasoning_effort: 'none' } : {}),
        };

        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: `Bearer ${groqKey}`, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const rawTxt = await r.text().catch(() => '');

        if (!r.ok) {
          if (r.status === 413 && !reintentado413) {
            // Reintentar una vez en este mismo modelo sin tools y con contexto ultra-compacto
            reintentado413 = true;
            const comp = compactarMensajesParaModelo(mensajesIniciales, 5400);
            historial.splice(0, historial.length, ...comp);
            ronda -= 1;
            continue;
          }
          if (r.status === 429) {
            hubo429 = true;
            const esp = extraerEsperaSeg(r, rawTxt);
            if (esp > 0 && esp < menorEspera429) menorEspera429 = esp;
          }
          errores.push(`${model} HTTP ${r.status}`);
          falloModelo = true;
          break;
        }

        let j: Record<string, unknown>;
        try {
          j = JSON.parse(rawTxt);
        } catch {
          errores.push(`${model}: JSON inválido`);
          falloModelo = true;
          break;
        }

        const choice = (j.choices as Array<{ message?: ChatMsg }>)?.[0]?.message;
        if (!choice) {
          errores.push(`${model}: sin choice`);
          falloModelo = true;
          break;
        }

        const toolCalls = Array.isArray(choice.tool_calls) ? (choice.tool_calls as Array<{ id: string; function?: { name?: string; arguments?: string } }>) : [];
        if (toolCalls.length > 0 && usarTools) {
          historial.push({
            role: 'assistant',
            content: choice.content ?? null,
            tool_calls: toolCalls,
          });

          for (const tc of toolCalls) {
            const fnName = String(tc.function?.name ?? '');
            let fnArgs: Record<string, unknown> = {};
            try { fnArgs = JSON.parse(String(tc.function?.arguments ?? '{}')); } catch { fnArgs = {}; }
            herramientasUsadas.push(fnName);
            const resultado = await ejecutarHerramienta(fnName, fnArgs, permisos, fuentes);
            const serializado = JSON.stringify(resultado);
            historial.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: fnName,
              content: serializado.length > 5_200 ? `${serializado.slice(0, 5_200)}… (resumido)` : serializado,
            });
          }
          continue;
        }

        const contenido = String(choice.content ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        if (contenido) {
          const vistas = new Set<string>();
          const fuentesLimpias = fuentes.filter((f) => {
            const k = `${f.tipo}:${f.etiqueta}`;
            if (vistas.has(k)) return false;
            vistas.add(k);
            return true;
          });
          return {
            texto: contenido,
            modelo: model,
            fuentes: fuentesLimpias,
            herramientasUsadas: [...new Set(herramientasUsadas)],
          };
        }
        errores.push(`${model}: vacía`);
        falloModelo = true;
        break;
      }

      if (!falloModelo) break;
    }
    return null;
  };

  const primero = await ejecutarConLista(modelos, false);
  if (primero) return primero;

  // Si hubo 429 temporal con espera corta (<= 8 s), esperar y reintentar en modo compacto sobre el modelo principal
  if (hubo429) {
    const pausa = menorEspera429 <= 8 ? menorEspera429 : 5;
    await new Promise((res) => setTimeout(res, pausa * 1000));
    const segundo = await ejecutarConLista(modelos.slice(0, 3), true);
    if (segundo) return segundo;
    throw {
      estado: 429,
      mensaje: 'Groq alcanzó el límite de tokens por minuto por varias consultas seguidas. Espera unos 10 segundos y pulsa Reintentar.',
    };
  }

  throw {
    estado: 502,
    mensaje: `No pude obtener respuesta del motor IA en este momento (${errores.slice(0, 3).join(', ')}). Intenta de nuevo en unos segundos.`,
  };
}

// ── Pre-enrutador inteligente (precarga datos y cláusulas exactas en <60 ms ahorrando rondas y tokens) ─────

async function precargarContextoPregunta(
  pregunta: string,
  p: Permisos,
  contextoPrevio = '',
): Promise<{ bloqueExtra: string; fuentes: Fuente[]; herramientas: string[] }> {
  const esSeguimiento = contextoPrevio.length > 0;
  const norm = normalizarTxt(`${pregunta} ${contextoPrevio}`);
  const normActual = normalizarTxt(pregunta);
  const fuentes: Fuente[] = [];
  const herramientas: string[] = [];
  const bloques: string[] = [];
  const sql = db();

  // 1. Detectar contratos mencionados en la pregunta actual O en el hilo reciente
  if (p.contratos) {
    const sobres = await sql`
      select s.id, s.codigo, s.titulo,
             (select string_agg(f.nombre, ' ') from web_bonding.firma_firmantes f where f.sobre_id = s.id) as firmantes
        from web_bonding.firma_sobres s`;
    const sinonimos: Array<[RegExp, string]> = [
      [/nobu|nofit|fitapp/, 'nobu'],
      [/farmacia|farma|libertad/, 'farmacia'],
      [/alzuru|alzuro/, 'alzuro'],
      [/set\s*point|vigon|giraldo/, 'set point'],
      [/label|abelardo/, 'label'],
      [/viago|alexis|rena/, 'viago'],
      [/medina|ferreperiquito/, 'medina'],
      [/sierra|scdesigner/, 'sierra'],
      [/kakareo|magric/, 'kakareo'],
      [/mi\s*angel|younes/, 'angel'],
      [/raya|luillys/, 'raya'],
      [/importacion|ana\s*cesar/, 'importacion'],
      [/tergon|giovanny/, 'tergon'],
    ];
    const terminosDetectados: string[] = [];
    for (const [re, kw] of sinonimos) {
      if (re.test(norm)) terminosDetectados.push(kw);
    }
    const codigosMatch = norm.match(/wb-[a-z]{2,4}-\d{4}-\d{3}/gi) ?? [];
    terminosDetectados.push(...codigosMatch);

    const hayMatch = terminosDetectados.length > 0 && sobres.some((s) => {
      const b = normalizarTxt(`${s.codigo} ${s.titulo} ${s.firmantes ?? ''}`);
      return terminosDetectados.some((t) => b.includes(t));
    });

    if (hayMatch) {
      const temas: string[] = [];
      if (/mensual|mora|pag|deuda|cuota|atraso|dias/.test(norm)) temas.push('mensualidad', 'mora', 'pago', 'incumplimiento');
      if (/suspens|desconex|cortar|apagar|cancel|no va a pagar|deja de pagar|termin/.test(norm)) temas.push('suspensión', 'desconexión', 'terminación', 'preaviso', 'días hábiles');
      if (/codigo|propiedad|servidor|supabase|base de datos|migra|entreg/.test(norm)) temas.push('código fuente', 'propiedad', 'base de datos', 'migración', 'cuenta');
      if (/confidenc|nda|secreto|robar/.test(norm)) temas.push('confidencialidad', 'información');

      const dataC = await ejecutarHerramienta(
        'leer_contrato_completo',
        { busqueda: terminosDetectados.join(' '), temas_clausulas: temas },
        p,
        fuentes,
      ) as { contratos?: Array<Record<string, unknown>> };
      herramientas.push('leer_contrato_completo');
      // En turnos de seguimiento el presupuesto de contratos es más compacto para cuidar los TPM de Groq
      const presupuestoContratos = esSeguimiento ? 4_600 : 8_200;
      const contratosList = dataC.contratos ?? [];
      const maxPorContrato = Math.max(1800, Math.floor(presupuestoContratos / Math.max(1, contratosList.length)));
      const lineasC: string[] = [];
      for (const c of contratosList) {
        const firmResumen = ((c.firmantes as Array<{ nombre: string; correo: string; estado: string }>) ?? [])
          .map((f) => `${f.nombre} (${f.correo}, ${f.estado})`).join('; ');
        const chunk: string[] = [
          `### CONTRATO ${c.codigo} — ${c.titulo} | Estado: ${c.estado} | Firmado: ${c.completado_en || 'pendiente'} | Firmantes: ${firmResumen}`,
        ];
        for (const d of (c.documentos_pdf as Array<{ nombre: string; paginas: number; extracto_clausulas: string }> ?? [])) {
          chunk.push(`[PDF: ${d.nombre} (${d.paginas} págs)]\n${d.extracto_clausulas}`);
        }
        const joined = chunk.join('\n');
        lineasC.push(joined.length > maxPorContrato ? `${joined.slice(0, maxPorContrato)}…` : joined);
      }
      bloques.push(`EXPEDIENTE CONTRACTUAL REAL (CLÁUSULAS EXTRAÍDAS DE LOS PDFs):\n${lineasC.join('\n\n')}`);
    }
  }

  // 2. Detectar preguntas fiscales / impuestos / facturas / compras (sobre la pregunta actual)
  if (p.fiscal && /impuesto|seniat|semat|iva|islr|igtf|retencion|factura|compra|venta|declar|vence|tribut|caja libre/.test(normActual)) {
    const mesMatch = normActual.match(/\b(202\d-(?:0[1-9]|1[0-2]))\b/);
    let per = mesMatch?.[1] ?? periodoActualVe();
    if (/noviembre/.test(normActual)) per = `${ahoraVeDate().getUTCFullYear()}-11`;
    else if (/octubre/.test(normActual)) per = `${ahoraVeDate().getUTCFullYear()}-10`;
    else if (/diciembre/.test(normActual)) per = `${ahoraVeDate().getUTCFullYear()}-12`;
    else if (/enero/.test(normActual)) per = `${ahoraVeDate().getUTCFullYear()}-01`;
    else if (/mes pasado|mes anterior/.test(normActual)) per = periodoAnterior(periodoActualVe());
    else if (/todo el ano|anual|todos los meses|acumulado/.test(normActual)) per = 'todos';

    const dataF = await ejecutarHerramienta('consultar_fiscal', { periodo: per, incluir_detalle_facturas: true }, p, fuentes);
    herramientas.push('consultar_fiscal');
    const s = JSON.stringify(dataF);
    bloques.push(`LIQUIDACIÓN FISCAL EXACTA (${per}):\n${s.length > 5_800 ? s.slice(0, 5_800) + '…' : s}`);
  }

  // 3. Detectar preguntas de tareas / notas pendientes
  if ((p.tareas || p.notas) && /tarea|pendiente|nota|checklist|vencid|tablero|entrega|hacer hoy/.test(normActual)) {
    const dataT = await ejecutarHerramienta('consultar_tareas_y_notas', { solo_pendientes: true }, p, fuentes);
    herramientas.push('consultar_tareas_y_notas');
    const s = JSON.stringify(dataT);
    bloques.push(`TAREAS Y NOTAS PENDIENTES:\n${s.length > 3_800 ? s.slice(0, 3_800) + '…' : s}`);
  }

  // 4. Detectar preguntas de finanzas / deudas / caja / cobros
  if (p.finanzas && /caja|deuda|wilmer|alejandro|roikel|cobrar|cuota|finanza|dinero|usdt|bcv|presupuesto|gasto/.test(normActual)) {
    const filtroFin = bloques.length > 0 ? pregunta.slice(0, 60) : '';
    const dataFin = await ejecutarHerramienta('consultar_finanzas', { busqueda: filtroFin, incluir_movimientos: /movimiento|historial|cobro|pago|abono|gasto/.test(normActual) }, p, fuentes);
    herramientas.push('consultar_finanzas');
    const s = JSON.stringify(dataFin);
    const lim = bloques.length > 0 ? 1_800 : 4_200;
    bloques.push(`DETALLE FINANZAS:\n${s.length > lim ? s.slice(0, lim) + '…' : s}`);
  }

  const unido = bloques.join('\n\n');
  const techo = esSeguimiento ? 5_400 : 9_200;
  return {
    bloqueExtra: unido.length > techo ? `${unido.slice(0, techo)}…` : unido,
    fuentes,
    herramientas,
  };
}

// ── Entrada HTTP principal ──────────────────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Solo POST' }, 405);

  try {
    const u = await verificarUsuario(req);
    const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
    if (!groqKey) return json({ error: 'Falta configurar GROQ_API_KEY en Supabase.' }, 500);

    const ct = (req.headers.get('content-type') ?? '').toLowerCase();

    // ── Modo Voz: multipart/form-data con campo `audio` ──
    if (ct.includes('multipart/form-data')) {
      const form = await req.formData();
      const audio = form.get('audio');
      if (!(audio instanceof File)) return json({ error: 'Adjunta un archivo de audio.' }, 400);
      const res = await transcribirAudio(audio, groqKey);
      return json({ ok: true, ...res });
    }

    // ── Modo JSON ──
    let p: Record<string, unknown>;
    try { p = await req.json(); } catch { return json({ error: 'Cuerpo JSON inválido.' }, 400); }
    const accion = String(p.accion ?? 'preguntar');
    const sql = db();

    if (accion === 'listar_conversaciones') {
      const rows = await sql`
        select c.id, c.titulo, c.seccion_origen, c.creado_en, c.actualizado_en,
               (select count(*)::int from web_bonding.agente_mensajes m where m.conversacion_id = c.id) as total_mensajes
          from web_bonding.agente_conversaciones c
         where c.usuario_id = ${u.id}
         order by c.actualizado_en desc
         limit 30`;
      return json({ ok: true, conversaciones: rows });
    }

    if (accion === 'obtener_conversacion') {
      const convId = String(p.conversacion_id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(convId)) return json({ error: 'conversacion_id inválido.' }, 400);
      const [conv] = await sql`
        select id, titulo, seccion_origen, creado_en, actualizado_en
          from web_bonding.agente_conversaciones
         where id = ${convId} and usuario_id = ${u.id}`;
      if (!conv) return json({ error: 'Conversación no encontrada.' }, 404);
      const mensajes = await sql`
        select id, rol, contenido, fuentes, herramientas, modelo, creado_en
          from web_bonding.agente_mensajes
         where conversacion_id = ${convId}
         order by creado_en asc`;
      const correosEnviados = await sql`
        select id, mensaje_id, para, cc, asunto, contrato_codigo, resend_id, enviado_en
          from web_bonding.agente_correos_enviados
         where conversacion_id = ${convId}
         order by enviado_en asc`;
      return json({ ok: true, conversacion: conv, mensajes, correos_enviados: correosEnviados });
    }

    if (accion === 'enviar_correo') {
      if (!(u.permisos.esAdmin || u.permisos.contratos || u.permisos.leads)) {
        return json({ error: 'Tu rol no tiene permiso para enviar correos corporativos.' }, 403);
      }
      const para = String(p.para ?? '').trim();
      const cc = String(p.cc ?? '').trim();
      const asunto = String(p.asunto ?? '').trim();
      const cuerpo = String(p.cuerpo ?? '').trim();
      const contratoCodigo = String(p.contrato_codigo ?? '').trim().slice(0, 40) || undefined;
      const convIdRaw = typeof p.conversacion_id === 'string' && /^[0-9a-f-]{36}$/i.test(p.conversacion_id) ? p.conversacion_id : null;
      const msgIdRaw = typeof p.mensaje_id === 'string' && /^[0-9a-f-]{36}$/i.test(p.mensaje_id) ? p.mensaje_id : null;

      let convId: string | null = null;
      let msgId: string | null = null;
      if (convIdRaw) {
        const [okConv] = await sql`select id from web_bonding.agente_conversaciones where id = ${convIdRaw} and usuario_id = ${u.id}`;
        if (okConv) convId = okConv.id;
      }
      if (msgIdRaw && convId) {
        const [okMsg] = await sql`select id from web_bonding.agente_mensajes where id = ${msgIdRaw} and conversacion_id = ${convId}`;
        if (okMsg) msgId = okMsg.id;
      }

      const enviado = await enviarCorreoResend({ para, cc, asunto, cuerpo, contratoCodigo });

      const [reg] = await sql`
        insert into web_bonding.agente_correos_enviados (
          conversacion_id, mensaje_id, usuario_id, para, cc, asunto, cuerpo, contrato_codigo, resend_id
        )
        values (
          ${convId}, ${msgId}, ${u.id}, ${para}, ${cc || null}, ${asunto}, ${cuerpo}, ${contratoCodigo || null}, ${enviado.id || null}
        )
        returning id, mensaje_id, para, cc, asunto, contrato_codigo, resend_id, enviado_en`;

      return json({ ok: true, correo: reg, remitente: enviado.remitente });
    }

    if (accion === 'borrar_conversacion') {
      const convId = String(p.conversacion_id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(convId)) return json({ error: 'conversacion_id inválido.' }, 400);
      await sql`delete from web_bonding.agente_conversaciones where id = ${convId} and usuario_id = ${u.id}`;
      return json({ ok: true });
    }

    if (accion === 'preguntar') {
      const pregunta = String(p.pregunta ?? '').trim().slice(0, 4000);
      if (!pregunta) return json({ error: 'Escribe una pregunta para el agente.' }, 400);
      const seccionActual = String(p.seccion_actual ?? 'inicio').slice(0, 40);
      let convId = typeof p.conversacion_id === 'string' && /^[0-9a-f-]{36}$/i.test(p.conversacion_id)
        ? p.conversacion_id
        : '';

      let conv: Record<string, unknown> | null = null;
      if (convId) {
        const [ex] = await sql`
          select id, titulo, seccion_origen, creado_en, actualizado_en
            from web_bonding.agente_conversaciones
           where id = ${convId} and usuario_id = ${u.id}`;
        if (ex) conv = ex;
        else convId = '';
      }

      if (!convId) {
        const titulo = pregunta.replace(/\s+/g, ' ').slice(0, 72) + (pregunta.length > 72 ? '…' : '');
        const [nueva] = await sql`
          insert into web_bonding.agente_conversaciones (usuario_id, titulo, seccion_origen)
          values (${u.id}, ${titulo}, ${seccionActual})
          returning id, titulo, seccion_origen, creado_en, actualizado_en`;
        conv = nueva;
        convId = String(nueva.id);
      }

      // Cargar últimos 6 mensajes previos de la conversación
      const previos = await sql`
        select rol, contenido
          from web_bonding.agente_mensajes
         where conversacion_id = ${convId}
         order by creado_en desc
         limit 6`;
      previos.reverse();

      const contextoPrevio = previos
        .filter((m) => m.rol === 'usuario')
        .slice(-2)
        .map((m) => String(m.contenido).slice(0, 260))
        .join(' ');

      const [snapshot, precarga, modelos] = await Promise.all([
        construirSnapshotEjecutivo(u, seccionActual),
        precargarContextoPregunta(pregunta, u.permisos, contextoPrevio),
        obtenerModelosGroq(groqKey),
      ]);

      // Si el pre-enrutador ya cargó los datos exactos (o es un seguimiento corto con contexto ya cargado),
      // evitamos cargar 1.200 tokens extra de definiciones de herramientas que disparan 413/429.
      const tools = precarga.bloqueExtra || previos.length > 0 ? [] : definirHerramientas(u.permisos);
      const contextoSistema = [
        construirSystemPrompt(tools.length > 0),
        `\n=== ESTADO EN VIVO DEL PANEL DE WEB BONDING ===\n${snapshot}`,
        precarga.bloqueExtra ? `\n=== DATOS Y DOCUMENTOS EXACTOS CONSULTADOS PARA ESTA PREGUNTA ===\n${precarga.bloqueExtra}` : '',
      ].filter(Boolean).join('\n');

      const mensajesGroq: ChatMsg[] = [
        { role: 'system', content: contextoSistema },
        ...previos.slice(-4).map((m) => ({
          role: m.rol === 'usuario' ? 'user' : 'assistant',
          content: String(m.contenido).slice(0, 1100),
        })),
        { role: 'user', content: pregunta },
      ];

      const res = await llamarGroqConHerramientas(
        groqKey,
        modelos,
        mensajesGroq,
        tools,
        u.permisos,
        precarga.fuentes,
        precarga.herramientas,
      );

      const textoFinal = await sanearPropuestasCorreo(res.texto, u.permisos, `${pregunta} ${contextoPrevio}`);

      // Guardar ambos mensajes únicamente cuando Groq respondió con éxito (sin dejar burbujas huérfanas si falla)
      await sql`
        insert into web_bonding.agente_mensajes (conversacion_id, rol, contenido)
        values (${convId}, 'usuario', ${pregunta})`;

      const [msgGuardado] = await sql`
        insert into web_bonding.agente_mensajes (conversacion_id, rol, contenido, fuentes, herramientas, modelo)
        values (
          ${convId}, 'asistente', ${textoFinal},
          ${JSON.stringify(res.fuentes)}::jsonb,
          ${JSON.stringify(res.herramientasUsadas)}::jsonb,
          ${res.modelo}
        )
        returning id, rol, contenido, fuentes, herramientas, modelo, creado_en`;

      await sql`update web_bonding.agente_conversaciones set actualizado_en = now() where id = ${convId}`;

      return json({
        ok: true,
        conversacion: { ...conv, actualizado_en: new Date().toISOString() },
        mensaje: msgGuardado,
      });
    }

    return json({ error: `Acción desconocida: ${accion}` }, 400);
  } catch (e: unknown) {
    const err = e as { estado?: number; mensaje?: string; message?: string };
    const estado = typeof err?.estado === 'number' ? err.estado : 500;
    const mensaje = err?.mensaje || err?.message || 'Error interno en el agente IA de Web Bonding.';
    if (estado >= 500) console.error('agente-ia error:', e);
    return json({ error: mensaje }, estado);
  }
});
