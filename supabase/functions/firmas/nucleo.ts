// Función de Supabase «firmas»: todo lo de webbonding.net/firmar pasa por aquí, con la conexión del servidor a la base
// (supabase/firmas.sql) y el bucket privado «firmas».
//
// Para el firmante (con su enlace /firmar/<token>, sin usuario):
//   ver · documento (GET, el PDF) · codigo (pide el código de un solo uso) · firmar · rechazar
// Para cualquiera: verificar (¿este resumen SHA-256 es de un documento firmado aquí?)
// Para el panel (usuario del equipo con rol 'admin'): listar · detalle · guardar (multipart) · borrar · enviar · recordar ·
//   anular · archivo · cerrar
import postgres from 'npm:postgres@3.4.5';
import { armarFinal, contarPaginas } from './pdf.ts';
import { sellar } from './sello.ts';
import * as avisos from './avisos.ts';
import * as almacen from './almacen.ts';
import {
  env, sha256, base64, horaVE, enlaceFirma, SITIO, ocultarCorreo, ocultarCedula, ocultarTelefono, soloDigitos,
} from './entorno.ts';

// deno-lint-ignore no-explicit-any
type Fila = Record<string, any>;

let _sql: ReturnType<typeof postgres> | null = null;
const db = () => (_sql ??= postgres(env('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 }));

export const CONSENTIMIENTO_VERSION = '2026-11-14';
export const CONSENTIMIENTO = 'Leí los documentos de este sobre y acepto firmarlos con firma electrónica. Reconozco que esta firma me identifica, que la hago yo con un código que solo yo recibí y que tiene el mismo valor que mi firma autógrafa, según el Decreto-Ley sobre Mensajes de Datos y Firmas Electrónicas.';
const VIDA_CODIGO_MIN = 10;
const MAX_FALLOS = 5;
const MAX_CODIGOS_HORA = 3;

class Fallo extends Error {
  estado: number;
  constructor(estado: number, mensaje: string) { super(mensaje); this.estado = estado; }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-cron-secret',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': 'content-disposition',
};
const json = (datos: unknown, estado = 200) =>
  new Response(JSON.stringify(datos), { status: estado, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });
const archivoPdf = (bytes: Uint8Array, nombre: string, tipo = 'application/pdf', descargar = false) => new Response(bytes, {
  headers: {
    ...CORS, 'content-type': tipo, 'cache-control': 'private, no-store',
    'content-disposition': `${descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nombre)}`,
  },
});

type Ctx = { ip: string | null; agente: string | null };
function contexto(req: Request): Ctx {
  const h = req.headers;
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('cf-connecting-ip') || h.get('x-real-ip') || null;
  return { ip, agente: (h.get('user-agent') ?? '').slice(0, 400) || null };
}

// ── Entrada ──────────────────────────────────────────────────────────────────────────────────────────────────
export async function manejar(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const ctx = contexto(req);
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const accion = url.searchParams.get('accion');
      if (accion === 'documento') return await documento(url.searchParams.get('token') ?? '', url.searchParams.get('doc') ?? '', ctx);
      return json({ ok: true, servicio: 'firmas' });
    }
    const multipart = (req.headers.get('content-type') ?? '').startsWith('multipart/form-data');
    let cuerpo: Fila; let formulario: FormData | null = null;
    if (multipart) { formulario = await req.formData(); cuerpo = JSON.parse(String(formulario.get('datos') ?? '{}')); } else { cuerpo = await req.json().catch(() => ({})); }
    const accion = String(cuerpo.accion ?? '');

    const publicas: Record<string, (c: Fila, x: Ctx) => Promise<unknown>> = { ver, codigo, firmar, rechazar, verificar };
    if (publicas[accion]) return json(await publicas[accion](cuerpo, ctx));

    if (accion === 'cron_recordatorios_pagos') {
      verificarCron(req);
      return json(await ejecutarRecordatoriosPagos({
        forzar: cuerpo.forzar === true,
        soloConsultar: cuerpo.solo_consultar === true,
      }));
    }

    const admin = await quienAdmin(req);
    const privadas: Record<string, (c: Fila, x: Ctx & { admin: Fila }, f: FormData | null) => Promise<unknown>> = {
      listar, detalle, guardar, borrar, enviar, recordar, anular, cerrar: cerrarAdmin,
      guardar_pago: guardarPago, quitar_factura: quitarFactura, borrar_pago: borrarPago,
      recordar_pago: recordarPago, resumen_pagos: resumenPagosAdmin,
    };
    if (accion === 'archivo') return await archivo(cuerpo, admin);
    if (privadas[accion]) return json(await privadas[accion](cuerpo, { ...ctx, admin }, formulario));
    throw new Fallo(400, 'Acción desconocida');
  } catch (e) {
    if (e instanceof Fallo) return json({ error: e.message }, e.estado);
    console.error(e);
    const m = (e as Error).message ?? '';
    if (/firma_sobres_codigo_key/.test(m)) return json({ error: 'Ya hay un sobre con ese código.' }, 409);
    if (/cedula_check/.test(m)) return json({ error: 'Revisa las cédulas: van como V-12.345.678.' }, 400);
    if (/correo_check/.test(m)) return json({ error: 'Revisa los correos de los firmantes.' }, 400);
    if (/telefono_check/.test(m)) return json({ error: 'Revisa los teléfonos: van como +58 412 1234567.' }, 400);
    if (/codigo_check/.test(m)) return json({ error: 'El código va en mayúsculas, números y guiones (WB-VGO-001).' }, 400);
    if (/42501/.test((e as Fila).code ?? '') || /no se cambia|no se borra|no se quitan/.test(m)) return json({ error: m }, 409);
    return json({ error: 'Algo falló en el servidor. Intenta de nuevo en un momento.' }, 500);
  }
}

// ── Quién es del equipo ──────────────────────────────────────────────────────────────────────────────────────
function verificarCron(req: Request) {
  const cronSecret = env('FIRMAS_CRON_SECRET');
  const hdrSecret = req.headers.get('x-cron-secret') ?? '';
  if (cronSecret && hdrSecret && hdrSecret === cronSecret) return;
  const sr = env('SUPABASE_SERVICE_ROLE_KEY');
  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (sr && bearer && bearer === sr) return;
  throw new Fallo(401, 'No autorizado para ejecutar recordatorios.');
}

async function quienAdmin(req: Request): Promise<Fila> {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw new Fallo(401, 'Entra con tu usuario del equipo.');
  if (env('FIRMAS_LOCAL_DIR') && jwt === 'demo-admin') return { id: null, correo: 'demo@ejemplo.com' };
  const r = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, {
    headers: { authorization: `Bearer ${jwt}`, apikey: env('SUPABASE_ANON_KEY') ?? env('SUPABASE_SERVICE_ROLE_KEY')! },
  });
  if (!r.ok) throw new Fallo(401, 'Tu sesión venció: entra de nuevo.');
  const u = await r.json();
  const [p] = await db()`
    select p.rol, r.secciones
    from public.perfiles p
    left join web_bonding.roles r on r.codigo = p.rol
    where p.id = ${u.id}`;
  const puede = p?.rol === 'admin' || (Array.isArray(p?.secciones) && p.secciones.includes('contratos'));
  if (!puede) throw new Fallo(403, 'No tienes permiso para manejar los contratos.');
  return { id: u.id, correo: u.email };
}

// ── La bitácora ──────────────────────────────────────────────────────────────────────────────────────────────
// deno-lint-ignore no-explicit-any
async function registrar(sql: any, sobre: string, firmante: string | null, tipo: string, detalle: Fila, ctx: Partial<Ctx> = {}) {
  const [e] = await sql`
    insert into web_bonding.firma_eventos (sobre_id, firmante_id, tipo, detalle, ip, agente)
    values (${sobre}, ${firmante}, ${tipo}, ${sql.json(detalle)}, ${ctx.ip ?? null}, ${ctx.agente ?? null})
    returning id, hash, creado_en`;
  return e as { id: string; hash: string; creado_en: Date };
}

export function describir(e: Fila, nombres: Record<string, string>) {
  const d = e.detalle ?? {};
  const quien = e.firmante_id ? (nombres[e.firmante_id] ?? 'Firmante') : `Web Bonding${d.usuario ? ` (${d.usuario})` : ''}`;
  const textos: Record<string, string> = {
    enviado: `Se envió el sobre a firmar (${d.documentos?.length ?? 0} documentos, ${d.firmantes?.length ?? 0} firmantes)`,
    invitado: `Se envió el enlace de firma a ${d.correo ?? 'su correo'}`,
    recordatorio: `Se reenvió el enlace de firma a ${d.correo ?? 'su correo'}`,
    abierto: 'Abrió su enlace de firma',
    documento: `Abrió «${d.nombre ?? 'un documento'}»`,
    cedula_incorrecta: 'Escribió una cédula que no coincide',
    codigo_enviado: `Pidió un código de un solo uso (${d.canal === 'whatsapp' ? 'WhatsApp' : 'correo'} ${d.destino ?? ''})`.trim(),
    codigo_fallido: 'Escribió un código incorrecto',
    firmado: 'Firmó los documentos del sobre',
    sello_firma: `Sello de tiempo RFC 3161 de su firma (${d.tsa ?? ''}${d.hora ? `, ${horaVE(d.hora)}` : ''})`,
    rechazado: `No aceptó firmar${d.motivo ? `: ${d.motivo}` : ''}`,
    anulado: `Se anuló el sobre${d.motivo ? `: ${d.motivo}` : ''}`,
    cierre_fallido: 'No se pudo cerrar el documento: se reintenta',
    completado: 'Firmaron todos: se cerró el documento y se selló',
    pago_factura: `Cargó factura fiscal firmada en «${d.titulo ?? 'un pago'}»${d.numero_factura ? ` (${d.numero_factura})` : ''}${d.nombre ? ` · ${d.nombre}` : ''}`,
    pago_actualizado: d.eliminado
      ? `Quitó el pago «${d.titulo ?? 'un pago'}» del plan`
      : d.avance_marcado === true
        ? `Marcó avance entregado en «${d.titulo ?? 'un pago'}»${d.avance_entregado_en ? ` (${d.avance_entregado_en})` : ''}`
        : d.avance_marcado === false
          ? `Quitó marca de avance entregado en «${d.titulo ?? 'un pago'}»`
          : `Actualizó «${d.titulo ?? 'un pago'}» (${d.estado === 'pagado' ? 'pagado' : 'pendiente'}${d.numero_factura ? ` · ${d.numero_factura}` : ''})`,
    pago_factura_quitada: `Quitó la factura PDF de «${d.titulo ?? 'un pago'}»`,
    pago_recordatorio: `Envió recordatorio de pago de «${d.titulo ?? 'un pago'}» (${d.destino === 'equipo' ? 'interno' : 'al cliente'}: ${d.destinatarios ?? ''})`,
  };
  return { texto: textos[e.tipo] ?? e.tipo, quien };
}

// ── El firmante con su enlace ────────────────────────────────────────────────────────────────────────────────
async function porToken(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token ?? '')) throw new Fallo(404, 'Este enlace no existe o ya no sirve.');
  const [f] = await db()`
    select f.*, s.codigo as s_codigo, s.titulo as s_titulo, s.mensaje as s_mensaje, s.estado as s_estado,
           s.en_orden as s_en_orden, s.completado_en as s_completado_en, s.final_ruta as s_final_ruta, s.id as s_id
    from web_bonding.firma_firmantes f join web_bonding.firma_sobres s on s.id = f.sobre_id
    where f.token = ${token}`;
  if (!f || f.s_estado === 'borrador') throw new Fallo(404, 'Este enlace no existe o ya no sirve.');
  return f;
}

async function firmantesDe(sobre: string) {
  return await db()`select * from web_bonding.firma_firmantes where sobre_id = ${sobre} order by orden, nombre`;
}
async function documentosDe(sobre: string) {
  return await db()`select * from web_bonding.firma_documentos where sobre_id = ${sobre} order by orden, subido_en`;
}
async function pagosDe(sobre: string) {
  return await db()`select * from web_bonding.firma_pagos where sobre_id = ${sobre} order by orden, creado_en`;
}

function soloFecha(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function hoyVE(): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

function fechaVE(iso: unknown): string | null {
  if (!iso) return null;
  const d = new Date(iso as string | Date);
  if (Number.isNaN(d.getTime())) return null;
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

function diferenciaDias(fechaYmd: string, hoyYmd: string): number {
  const a = fechaYmd.split('-').map(Number);
  const b = hoyYmd.split('-').map(Number);
  return Math.round((Date.UTC(a[0], a[1] - 1, a[2]) - Date.UTC(b[0], b[1] - 1, b[2])) / 86400000);
}

function pagoAdmin(p: Fila) {
  return {
    id: p.id, orden: p.orden, titulo: p.titulo,
    porcentaje: p.porcentaje === null || p.porcentaje === undefined ? null : Number(p.porcentaje),
    monto: p.monto ?? null, fecha_vencimiento: soloFecha(p.fecha_vencimiento),
    estado: p.estado, pagado_en: soloFecha(p.pagado_en),
    numero_factura: p.numero_factura ?? null, nota: p.nota ?? null,
    requiere_avance: Boolean(p.requiere_avance),
    avance_entregado: Boolean(p.avance_entregado),
    avance_entregado_en: soloFecha(p.avance_entregado_en),
    recordar_auto: p.recordar_auto !== false,
    ultimo_recordatorio_en: p.ultimo_recordatorio_en ?? null,
    ultimo_recordatorio_cliente_en: p.ultimo_recordatorio_cliente_en ?? null,
    ultimo_recordatorio_destino: p.ultimo_recordatorio_destino ?? null,
    tiene_factura: Boolean(p.factura_ruta), factura_nombre: p.factura_nombre ?? null,
    factura_sha256: p.factura_sha256 ?? null, factura_bytes: p.factura_bytes ?? null,
    factura_paginas: p.factura_paginas ?? null, factura_subida_en: p.factura_subida_en ?? null,
  };
}

function pagoPublico(p: Fila) {
  return {
    id: p.id, orden: p.orden, titulo: p.titulo,
    porcentaje: p.porcentaje === null || p.porcentaje === undefined ? null : Number(p.porcentaje),
    monto: p.monto ?? null, fecha_vencimiento: soloFecha(p.fecha_vencimiento),
    estado: p.estado, pagado_en: soloFecha(p.pagado_en),
    numero_factura: p.numero_factura ?? null, nota: p.nota ?? null,
    factura: p.factura_ruta ? {
      nombre: p.factura_nombre, paginas: p.factura_paginas, sha256: p.factura_sha256, subida_en: p.factura_subida_en,
    } : null,
  };
}

// le toca si el sobre está abierto, no firmó ni rechazó y (si van en orden) firmaron todos los de antes
function turno(f: Fila, todos: Fila[]) {
  if (f.s_estado !== 'enviado' || f.estado === 'firmado' || f.estado === 'rechazado') return { toca: false, antes: null };
  if (!f.s_en_orden) return { toca: true, antes: null };
  const antes = todos.find((x) => x.orden < f.orden && x.estado !== 'firmado');
  return { toca: !antes, antes: antes?.nombre ?? null };
}

async function ver(c: Fila, ctx: Ctx) {
  const f = await porToken(c.token);
  const [todos, docs, pagos] = await Promise.all([firmantesDe(f.sobre_id), documentosDe(f.sobre_id), pagosDe(f.sobre_id)]);
  const { toca, antes } = turno(f, todos);
  if (f.s_estado === 'enviado' && f.estado === 'pendiente') {
    await db().begin(async (tx) => {
      await tx`update web_bonding.firma_firmantes set estado = 'visto', visto_en = now() where id = ${f.id} and estado = 'pendiente'`;
      await registrar(tx, f.sobre_id, f.id, 'abierto', {}, ctx);
    });
  }
  return {
    sobre: { codigo: f.s_codigo, titulo: f.s_titulo, mensaje: f.s_mensaje, estado: f.s_estado, en_orden: f.s_en_orden, completado_en: f.s_completado_en, final: Boolean(f.s_final_ruta) },
    yo: {
      nombre: f.nombre, caracter: f.caracter, estado: f.estado === 'pendiente' && f.s_estado === 'enviado' ? 'visto' : f.estado,
      cedula: ocultarCedula(f.cedula), correo: ocultarCorreo(f.correo), telefono: f.telefono ? ocultarTelefono(f.telefono) : null,
      firmado_en: f.firmado_en, toca, antes,
    },
    firmantes: todos.map((x) => ({ nombre: x.nombre, caracter: x.caracter, estado: x.estado, firmado_en: x.firmado_en, yo: x.id === f.id })),
    documentos: docs.map((d) => ({ id: d.id, nombre: d.nombre, paginas: d.paginas, sha256: d.sha256 })),
    pagos: pagos.map(pagoPublico),
    canales: avisos.canales().filter((k) => k !== 'whatsapp' || f.telefono),
    consentimiento: CONSENTIMIENTO,
  };
}

async function documento(token: string, doc: string, ctx: Ctx) {
  const f = await porToken(token);
  if (doc === 'final') {
    if (!f.s_final_ruta) throw new Fallo(404, 'El documento firmado todavía no está listo.');
    return archivoPdf(await almacen.leer(f.s_final_ruta), `${f.s_codigo} - ${f.s_titulo} (firmado).pdf`);
  }
  if (doc.startsWith('pago:')) {
    const pid = doc.slice(5);
    const [p] = await db()`select * from web_bonding.firma_pagos where id = ${/^[0-9a-f-]{36}$/.test(pid) ? pid : null} and sobre_id = ${f.sobre_id}`;
    if (!p?.factura_ruta) throw new Fallo(404, 'Ese pago todavía no tiene factura cargada.');
    return archivoPdf(await almacen.leer(p.factura_ruta), `${p.factura_nombre || `${f.s_codigo} - ${p.titulo}`}.pdf`);
  }
  const [d] = await db()`select * from web_bonding.firma_documentos where id = ${/^[0-9a-f-]{36}$/.test(doc) ? doc : null} and sobre_id = ${f.sobre_id}`;
  if (!d) throw new Fallo(404, 'Ese documento no está en el sobre.');
  if (f.s_estado === 'enviado') {
    const [ya] = await db()`select 1 from web_bonding.firma_eventos where firmante_id = ${f.id} and tipo = 'documento' and detalle->>'documento' = ${d.id}`;
    if (!ya) await registrar(db(), f.sobre_id, f.id, 'documento', { documento: d.id, nombre: d.nombre }, ctx);
  }
  return archivoPdf(await almacen.leer(d.ruta), `${d.nombre}.pdf`);
}

async function revisarCedula(f: Fila, cedula: string, ctx: Ctx) {
  const [{ n }] = await db()`select count(*)::int as n from web_bonding.firma_eventos
    where firmante_id = ${f.id} and tipo = 'cedula_incorrecta' and creado_en > now() - interval '1 hour'`;
  if (n >= 5) throw new Fallo(429, 'Escribiste varias cédulas que no coinciden. Espera una hora o escríbele a Web Bonding.');
  if (soloDigitos(cedula) !== soloDigitos(f.cedula)) {
    await registrar(db(), f.sobre_id, f.id, 'cedula_incorrecta', {}, ctx);
    throw new Fallo(400, 'Esa cédula no coincide con la del firmante. Escríbela como está en tu cédula.');
  }
}

async function codigo(c: Fila, ctx: Ctx) {
  const f = await porToken(c.token);
  const todos = await firmantesDe(f.sobre_id);
  if (!turno(f, todos).toca) throw new Fallo(409, 'Ahora no te toca firmar este sobre.');
  await revisarCedula(f, c.cedula, ctx);
  const canal = c.canal === 'whatsapp' ? 'whatsapp' : 'correo';
  if (!avisos.canales().includes(canal) || (canal === 'whatsapp' && !f.telefono)) throw new Fallo(400, 'Ese medio no está disponible.');
  const recientes = (f.codigos_hora ?? []).filter((t: Date) => Date.now() - new Date(t).getTime() < 3600e3);
  if (recientes.length >= MAX_CODIGOS_HORA) throw new Fallo(429, 'Ya pediste 3 códigos en la última hora. Usa el último que te llegó o espera un rato.');

  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const cod = String(n).padStart(6, '0');
  const destino = canal === 'correo' ? ocultarCorreo(f.correo) : ocultarTelefono(f.telefono);
  await db()`update web_bonding.firma_firmantes set
      codigo_hash = ${await sha256(`${f.id}:${cod}`)}, codigo_canal = ${canal},
      codigo_vence = now() + make_interval(mins => ${VIDA_CODIGO_MIN}), codigo_fallos = 0,
      codigos_hora = array(select t from unnest(codigos_hora) t where t > now() - interval '1 hour') || now()
    where id = ${f.id}`;
  if (canal === 'correo') await avisos.enviarCorreo(avisos.correoCodigo({ codigo: f.s_codigo, titulo: f.s_titulo }, f, cod));
  else await avisos.enviarWhatsApp(f.telefono, cod);
  await registrar(db(), f.sobre_id, f.id, 'codigo_enviado', { canal, destino }, ctx);
  return { ok: true, canal, destino, vence_min: VIDA_CODIGO_MIN };
}

async function firmar(c: Fila, ctx: Ctx) {
  const f = await porToken(c.token);
  const todos = await firmantesDe(f.sobre_id);
  if (!turno(f, todos).toca) throw new Fallo(409, 'Ahora no te toca firmar este sobre.');
  if (c.acepto !== true) throw new Fallo(400, 'Falta que marques que aceptas firmar.');
  await revisarCedula(f, c.cedula, ctx);
  const docs = await documentosDe(f.sobre_id);
  const leidos = new Set(Array.isArray(c.leidos) ? c.leidos : []);
  if (docs.some((d) => !leidos.has(d.id))) throw new Fallo(400, 'Falta que abras y leas todos los documentos.');
  const trazo = String(c.trazo ?? '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]{200,}$/.test(trazo) || trazo.length > 300000) throw new Fallo(400, 'Falta tu firma dibujada.');

  // el código
  if (!f.codigo_hash || !f.codigo_vence) throw new Fallo(400, 'Primero pide tu código.');
  if (new Date(f.codigo_vence).getTime() < Date.now()) throw new Fallo(400, 'Ese código venció. Pide uno nuevo.');
  if (f.codigo_fallos >= MAX_FALLOS) throw new Fallo(400, 'Ese código ya no sirve. Pide uno nuevo.');
  const cod = soloDigitos(c.codigo);
  if (cod.length !== 6 || await sha256(`${f.id}:${cod}`) !== f.codigo_hash) {
    await db()`update web_bonding.firma_firmantes set codigo_fallos = codigo_fallos + 1 where id = ${f.id}`;
    await registrar(db(), f.sobre_id, f.id, 'codigo_fallido', {}, ctx);
    const quedan = MAX_FALLOS - f.codigo_fallos - 1;
    throw new Fallo(400, quedan > 0 ? `Ese código no es. Te quedan ${quedan} intento${quedan === 1 ? '' : 's'}.` : 'Ese código ya no sirve. Pide uno nuevo.');
  }

  const destino = f.codigo_canal === 'whatsapp' ? `su WhatsApp ${ocultarTelefono(f.telefono)}` : `su correo ${f.correo}`;
  const metodo = `Enlace personal enviado a ${f.correo}, cédula escrita por el firmante y código de un solo uso enviado a ${destino}`;
  const evento = await db().begin(async (tx) => {
    const e = await registrar(tx, f.sobre_id, f.id, 'firmado', {
      metodo, canal: f.codigo_canal,
      documentos: docs.map((d) => ({ nombre: d.nombre, sha256: d.sha256, paginas: d.paginas })),
      consentimiento: CONSENTIMIENTO, consentimiento_version: CONSENTIMIENTO_VERSION, trazo_sha256: await sha256(trazo),
    }, ctx);
    const r = await tx`update web_bonding.firma_firmantes set estado = 'firmado', firmado_en = ${e.creado_en}, firma_ip = ${ctx.ip},
        firma_agente = ${ctx.agente}, firma_metodo = ${metodo}, firma_trazo = ${trazo}, firma_evento = ${e.id},
        codigo_hash = null, codigo_vence = null
      where id = ${f.id} and estado <> 'firmado' returning id`;
    if (!r.length) throw new Fallo(409, 'Esta firma ya estaba hecha.');
    return e;
  });

  // el sello de tiempo de esta firma: un tercero da fe de la hora del evento (si no responde, la firma vale igual)
  try {
    const s = await sellar(evento.hash);
    await registrar(db(), f.sobre_id, f.id, 'sello_firma', { evento: Number(evento.id), resumen: evento.hash, tsa: s.tsa, hora: s.hora, tsr: base64(s.tsr) });
  } catch (e) { console.error('sello de la firma', e); }

  const ahora = await firmantesDe(f.sobre_id);
  const faltan = ahora.filter((x) => x.estado !== 'firmado').length;
  const sobre = { codigo: f.s_codigo, titulo: f.s_titulo, mensaje: f.s_mensaje };
  await avisos.enviarCorreo(avisos.correoAcuse(sobre, f, horaVE(evento.creado_en), faltan, enlaceFirma(f.token))).catch((e) => console.error('acuse', e));
  if (faltan === 0) {
    await cerrar(f.sobre_id).catch((e) => console.error('cierre', e));
  } else if (f.s_en_orden) {
    const siguiente = ahora.find((x) => x.estado !== 'firmado' && x.estado !== 'rechazado');
    if (siguiente && !siguiente.invitado_en) await invitar(f.sobre_id, siguiente, sobre, false, {}).catch((e) => console.error('invitar', e));
  }
  return { ok: true, firmado_en: evento.creado_en, faltan };
}

async function rechazar(c: Fila, ctx: Ctx) {
  const f = await porToken(c.token);
  if (f.s_estado !== 'enviado' || f.estado === 'firmado' || f.estado === 'rechazado') throw new Fallo(409, 'Este sobre ya no se puede rechazar.');
  const motivo = String(c.motivo ?? '').trim().slice(0, 500);
  await db().begin(async (tx) => {
    await tx`update web_bonding.firma_firmantes set estado = 'rechazado', rechazado_en = now(), motivo = ${motivo || null} where id = ${f.id}`;
    await registrar(tx, f.sobre_id, f.id, 'rechazado', { motivo }, ctx);
  });
  await avisos.enviarCorreo(avisos.correoAlEquipo(`${f.nombre} no aceptó firmar ${f.s_codigo}`,
    `${f.nombre} (${f.correo}) no aceptó firmar «${f.s_titulo}».\nMotivo: ${motivo || 'no lo dijo'}\n\nEl sobre sigue abierto: anúlalo en el panel y envía uno corregido.`)).catch(() => {});
  return { ok: true };
}

async function verificar(c: Fila) {
  const h = String(c.sha256 ?? '').toLowerCase().trim();
  if (!/^[0-9a-f]{64}$/.test(h)) throw new Fallo(400, 'Eso no es un resumen SHA-256.');
  const [porFinal] = await db()`select * from web_bonding.firma_sobres where final_sha256 = ${h}`;
  const [porDoc] = porFinal ? [null] : await db()`select d.nombre, s.* from web_bonding.firma_documentos d
    join web_bonding.firma_sobres s on s.id = d.sobre_id where d.sha256 = ${h} and s.estado <> 'borrador' order by s.creado_en desc limit 1`;
  const [porFactura] = (porFinal || porDoc) ? [null] : await db()`select p.titulo as p_titulo, p.numero_factura, p.pagado_en,
      p.factura_nombre, p.factura_subida_en, s.*
    from web_bonding.firma_pagos p join web_bonding.firma_sobres s on s.id = p.sobre_id
    where p.factura_sha256 = ${h} and s.estado <> 'borrador' order by p.factura_subida_en desc limit 1`;
  const s = porFinal ?? porDoc ?? porFactura;
  if (!s) return { encontrado: false };
  const firmantes = await firmantesDe(s.id);
  const tipo = porFinal ? 'final' : porDoc ? 'original' : 'factura';
  return {
    encontrado: true, tipo,
    documento: porDoc?.nombre ?? (porFactura ? `${porFactura.p_titulo}${porFactura.numero_factura ? ` · ${porFactura.numero_factura}` : ''}` : null),
    factura: porFactura ? {
      pago: porFactura.p_titulo, numero: porFactura.numero_factura ?? null,
      pagado_en: soloFecha(porFactura.pagado_en), subida_en: porFactura.factura_subida_en,
    } : null,
    sobre: { codigo: s.codigo, titulo: s.titulo, estado: s.estado, enviado_en: s.enviado_en, completado_en: s.completado_en },
    firmantes: firmantes.map((f) => ({ nombre: f.nombre, caracter: f.caracter, estado: f.estado, firmado_en: f.firmado_en })),
    sello: s.sello_tsa ? { tsa: s.sello_tsa, hora: s.sello_en } : null,
  };
}

// ── El cierre: PDF firmado, constancia, sello y correo a todos ───────────────────────────────────────────────
async function cerrar(sobreId: string) {
  // solo uno cierra: el que marca completado_en
  const [s] = await db()`update web_bonding.firma_sobres set completado_en = clock_timestamp()
    where id = ${sobreId} and estado = 'enviado' and completado_en is null
      and not exists (select 1 from web_bonding.firma_firmantes f where f.sobre_id = ${sobreId} and f.estado <> 'firmado')
    returning *`;
  if (!s) return null;
  try {
    const [docs, firmantes, eventos] = await Promise.all([
      documentosDe(sobreId), firmantesDe(sobreId),
      db()`select * from web_bonding.firma_eventos where sobre_id = ${sobreId} order by id`,
    ]);
    const nombres = Object.fromEntries(firmantes.map((f) => [f.id, f.nombre]));
    const sellos = Object.fromEntries(eventos.filter((e) => e.tipo === 'sello_firma').map((e) => [String(e.detalle.evento), `${e.detalle.tsa}, ${horaVE(e.detalle.hora)}`]));
    const conBytes = await Promise.all(docs.map(async (d) => ({ ...d, bytes: await almacen.leer(d.ruta) })));
    for (const d of conBytes) if (await sha256(d.bytes) !== d.sha256) throw new Error(`El archivo de «${d.nombre}» no coincide con su resumen`);
    const final = await armarFinal({
      sobre: { codigo: s.codigo, titulo: s.titulo, enviado_en: s.enviado_en, completado_en: s.completado_en },
      documentos: conBytes,
      firmantes: firmantes.map((f) => {
        const ev = eventos.find((e) => String(e.id) === String(f.firma_evento));
        return {
          nombre: f.nombre, cedula: f.cedula, correo: f.correo, caracter: f.caracter, metodo: f.firma_metodo, firmado_en: f.firmado_en,
          ip: f.firma_ip, agente: f.firma_agente, trazo: f.firma_trazo, evento: f.firma_evento ? Number(f.firma_evento) : null,
          evento_hash: ev?.hash ?? null, sello: sellos[String(f.firma_evento)] ?? null,
        };
      }),
      eventos: eventos.map((e) => ({ id: Number(e.id), creado_en: e.creado_en, ip: e.ip, ...describir(e, nombres) })),
      ultimoHash: eventos[eventos.length - 1]?.hash ?? '',
    });
    const h = await sha256(final.bytes);
    const sello = await sellar(h);
    const base = `${sobreId}/final/${h.slice(0, 16)}`;
    await almacen.guardar(`${base}.pdf`, final.bytes);
    await almacen.guardar(`${base}.tsr`, sello.tsr, 'application/timestamp-reply');
    await db().begin(async (tx) => {
      await tx`update web_bonding.firma_sobres set estado = 'completado', final_ruta = ${`${base}.pdf`}, final_sha256 = ${h},
          final_paginas = ${final.paginas}, sello_ruta = ${`${base}.tsr`}, sello_tsa = ${sello.tsa}, sello_en = ${sello.hora}
        where id = ${sobreId}`;
      await registrar(tx, sobreId, null, 'completado', { sha256: h, paginas: final.paginas, tsa: sello.tsa, hora: sello.hora, tsr: base64(sello.tsr) });
    });
    const nombreArchivo = `${s.codigo} - ${s.titulo} (firmado)`.replace(/[\\/:*?"<>|]/g, '-');
    const adjuntos = [
      { nombre: `${nombreArchivo}.pdf`, bytes: final.bytes },
      { nombre: `${nombreArchivo}.tsr`, bytes: sello.tsr, tipo: 'application/timestamp-reply' },
    ];
    const datos = { sha256: h, paginas: final.paginas, tsa: sello.tsa, hora: horaVE(sello.hora) };
    for (const f of firmantes) {
      await avisos.enviarCorreo(avisos.correoCompletado(s, f, datos, adjuntos)).catch((e) => console.error('correo final', f.correo, e));
    }
    return { sha256: h };
  } catch (e) {
    await db()`update web_bonding.firma_sobres set completado_en = null where id = ${sobreId} and estado = 'enviado'`;
    await registrar(db(), sobreId, null, 'cierre_fallido', { error: String((e as Error).message).slice(0, 300) }).catch(() => {});
    await avisos.enviarCorreo(avisos.correoAlEquipo(`No se pudo cerrar ${s.codigo}`,
      `Firmaron todos «${s.titulo}», pero el cierre falló: ${(e as Error).message}\nEntra al panel, abre el sobre y toca «Cerrar de nuevo».`)).catch(() => {});
    throw e;
  }
}

// ── El panel ─────────────────────────────────────────────────────────────────────────────────────────────────
type CtxAdmin = Ctx & { admin: Fila };

async function sobreAdmin(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw new Fallo(404, 'Ese sobre no existe.');
  const [s] = await db()`select * from web_bonding.firma_sobres where id = ${id}`;
  if (!s) throw new Fallo(404, 'Ese sobre no existe.');
  return s;
}

async function listar() {
  const hoy = hoyVE();
  return await db()`
    select s.id, s.codigo, s.titulo, s.estado, s.creado_en, s.enviado_en, s.completado_en, s.en_orden,
      (select count(*)::int from web_bonding.firma_documentos d where d.sobre_id = s.id) as documentos,
      (select count(*)::int from web_bonding.firma_firmantes f where f.sobre_id = s.id) as firmantes,
      (select count(*)::int from web_bonding.firma_firmantes f where f.sobre_id = s.id and f.estado = 'firmado') as firmados,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id) as pagos,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id and p.estado = 'pagado') as pagos_pagados,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id and p.factura_ruta is not null) as pagos_facturas,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id and p.estado = 'pendiente'
        and p.fecha_vencimiento is not null and p.fecha_vencimiento < ${hoy}::date
        and (not p.requiere_avance or p.avance_entregado)) as pagos_vencidos,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id and p.estado = 'pendiente'
        and p.fecha_vencimiento is not null and p.fecha_vencimiento between ${hoy}::date and (${hoy}::date + 3)
        and (not p.requiere_avance or p.avance_entregado)) as pagos_proximos,
      (select count(*)::int from web_bonding.firma_pagos p where p.sobre_id = s.id and p.estado = 'pendiente'
        and p.requiere_avance and not p.avance_entregado
        and p.fecha_vencimiento is not null and p.fecha_vencimiento <= (${hoy}::date + 3)) as pagos_falta_avance,
      (select string_agg(f.nombre, ', ' order by f.orden) from web_bonding.firma_firmantes f where f.sobre_id = s.id) as nombres,
      exists (select 1 from web_bonding.firma_firmantes f where f.sobre_id = s.id and f.estado = 'rechazado') as rechazado
    from web_bonding.firma_sobres s order by s.creado_en desc`;
}

async function detalle(c: Fila) {
  const s = await sobreAdmin(c.id);
  const [docs, firmantes, pagos, eventos] = await Promise.all([
    documentosDe(s.id), firmantesDe(s.id), pagosDe(s.id),
    db()`select * from web_bonding.firma_eventos where sobre_id = ${s.id} order by id`,
  ]);
  const nombres = Object.fromEntries(firmantes.map((f) => [f.id, f.nombre]));
  const todos = firmantes.map((f) => ({ ...f, s_estado: s.estado, s_en_orden: s.en_orden }));
  return {
    sobre: s,
    documentos: docs.map(({ ruta: _r, ...d }) => d),
    firmantes: todos.map((f) => ({
      id: f.id, orden: f.orden, nombre: f.nombre, cedula: f.cedula, correo: f.correo, telefono: f.telefono, caracter: f.caracter,
      estado: f.estado, invitado_en: f.invitado_en, visto_en: f.visto_en, firmado_en: f.firmado_en, firma_ip: f.firma_ip,
      firma_metodo: f.firma_metodo, rechazado_en: f.rechazado_en, motivo: f.motivo, trazo: f.firma_trazo,
      enlace: s.estado === 'borrador' ? null : enlaceFirma(f.token), toca: turno(f, todos).toca,
    })),
    pagos: pagos.map(pagoAdmin),
    eventos: eventos.map((e) => ({ id: Number(e.id), creado_en: e.creado_en, tipo: e.tipo, ip: e.ip, hash: e.hash, ...describir(e, nombres) })),
    canales: avisos.canales(),
  };
}

const CODIGO = /^[A-Z0-9-]{4,40}$/;
const UUID = /^[0-9a-f-]{36}$/;

function limpiarFirmantes(lista: unknown) {
  if (!Array.isArray(lista) || !lista.length) throw new Fallo(400, 'Agrega al menos un firmante.');
  if (lista.length > 12) throw new Fallo(400, 'Un sobre lleva hasta 12 firmantes.');
  const correos = new Set<string>();
  return lista.map((f: Fila, i: number) => {
    const nombre = String(f.nombre ?? '').trim().replace(/\s+/g, ' ');
    const correo = String(f.correo ?? '').trim().toLowerCase();
    const cedula = String(f.cedula ?? '').trim().toUpperCase().replace(/\s/g, '');
    const telefono = String(f.telefono ?? '').trim() || null;
    if (nombre.length < 3) throw new Fallo(400, `Falta el nombre del firmante ${i + 1}.`);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Fallo(400, `Revisa el correo de ${nombre}.`);
    if (!/^[VEJPG]-?[0-9.]{5,12}(-[0-9])?$/.test(cedula)) throw new Fallo(400, `Revisa la cédula de ${nombre}: va como V-12.345.678.`);
    if (correos.has(correo)) throw new Fallo(400, `El correo ${correo} está dos veces: cada firmante necesita el suyo.`);
    correos.add(correo);
    return { orden: i, nombre, correo, cedula, telefono, caracter: String(f.caracter ?? '').trim().slice(0, 160) || null };
  });
}

function limpiarUnPago(p: Fila, i: number) {
  const titulo = String(p.titulo ?? '').trim().slice(0, 120);
  if (!titulo) throw new Fallo(400, `Falta el nombre del pago ${i + 1}.`);
  const pctRaw = p.porcentaje === '' || p.porcentaje === null || p.porcentaje === undefined ? null : Number(String(p.porcentaje).replace(',', '.'));
  if (pctRaw !== null && (Number.isNaN(pctRaw) || pctRaw < 0 || pctRaw > 100)) {
    throw new Fallo(400, `El porcentaje de «${titulo}» debe estar entre 0 y 100.`);
  }
  const fechaVenc = soloFecha(p.fecha_vencimiento);
  const estado = p.estado === 'pagado' ? 'pagado' : 'pendiente';
  const pagadoEn = soloFecha(p.pagado_en);
  const requiereAvance = Boolean(p.requiere_avance);
  const avanceEntregado = Boolean(p.avance_entregado);
  const avanceEntregadoEn = avanceEntregado ? (soloFecha(p.avance_entregado_en) ?? hoyVE()) : null;
  const recordarAuto = p.recordar_auto !== false;
  return {
    id: UUID.test(String(p.id ?? '')) ? String(p.id) : null,
    orden: i,
    titulo,
    porcentaje: pctRaw === null ? null : Math.round(pctRaw * 100) / 100,
    monto: String(p.monto ?? '').trim().slice(0, 60) || null,
    fecha_vencimiento: fechaVenc,
    estado,
    pagado_en: pagadoEn,
    numero_factura: String(p.numero_factura ?? '').trim().slice(0, 60) || null,
    nota: String(p.nota ?? '').trim().slice(0, 400) || null,
    requiere_avance: requiereAvance,
    avance_entregado: avanceEntregado,
    avance_entregado_en: avanceEntregadoEn,
    recordar_auto: recordarAuto,
  };
}

function limpiarPagos(lista: unknown) {
  if (!Array.isArray(lista)) return null;
  if (lista.length > 24) throw new Fallo(400, 'Un sobre admite hasta 24 pagos.');
  return lista.map((p: Fila, i: number) => limpiarUnPago(p, i));
}

async function validarPdf(a: File, nombrePersonalizado?: string) {
  const bytes = new Uint8Array(await a.arrayBuffer());
  if (bytes.length > 15 * 1024 * 1024) throw new Fallo(400, `«${a.name}» pesa más de 15 MB.`);
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Fallo(400, `«${a.name}» no es un PDF.`);
  let paginas = 0;
  try { paginas = await contarPaginas(bytes); } catch { throw new Fallo(400, `«${a.name}» está dañado o tiene clave: expórtalo de nuevo.`); }
  return {
    nombre: (nombrePersonalizado || a.name.replace(/\.pdf$/i, '')).trim().slice(0, 160),
    bytes: bytes.length,
    paginas,
    sha256: await sha256(bytes),
    datos: bytes,
  };
}

async function guardar(c: Fila, ctx: CtxAdmin, form: FormData | null) {
  const codigo = String(c.codigo ?? '').trim().toUpperCase();
  const titulo = String(c.titulo ?? '').trim();
  if (!CODIGO.test(codigo)) throw new Fallo(400, 'El código va en mayúsculas, números y guiones (WB-VGO-001).');
  if (titulo.length < 3) throw new Fallo(400, 'Falta el título del sobre.');
  const firmantes = limpiarFirmantes(c.firmantes);
  const pagos = c.pagos === undefined ? null : limpiarPagos(c.pagos);

  // los PDF nuevos: se revisan y se guardan antes de tocar la base
  const archivos = (form?.getAll('archivo') ?? []).filter((a) => typeof a !== 'string') as File[];
  const nombres: string[] = Array.isArray(c.nombres) ? c.nombres : [];
  const previo = c.id ? await sobreAdmin(c.id) : null;
  if (previo && previo.estado !== 'borrador') throw new Fallo(409, 'Este sobre ya se envió: no se cambia. Anúlalo y arma otro.');
  const id: string = previo?.id ?? crypto.randomUUID();
  const nuevos: Fila[] = [];
  for (const [i, a] of archivos.entries()) {
    const pdf = await validarPdf(a, nombres[i]);
    const ruta = `${id}/original/${crypto.randomUUID()}.pdf`;
    nuevos.push({ ...pdf, ruta });
  }
  for (const n of nuevos) await almacen.guardar(n.ruta, n.datos);

  const quitar: string[] = Array.isArray(c.quitar) ? c.quitar.filter((x: string) => UUID.test(x)) : [];
  const borrarRutas: string[] = [];
  try {
    await db().begin(async (tx) => {
      if (c.id) {
        await tx`update web_bonding.firma_sobres set codigo = ${codigo}, titulo = ${titulo}, mensaje = ${c.mensaje?.trim() || null},
          en_orden = ${c.en_orden !== false} where id = ${id} and estado = 'borrador'`;
        await tx`delete from web_bonding.firma_firmantes where sobre_id = ${id}`;
        for (const docId of quitar) {
          const [r] = await tx`delete from web_bonding.firma_documentos where sobre_id = ${id} and id = ${docId} returning ruta`;
          if (r?.ruta) borrarRutas.push(r.ruta);
        }
      } else {
        await tx`insert into web_bonding.firma_sobres (id, codigo, titulo, mensaje, en_orden, creado_por)
          values (${id}, ${codigo}, ${titulo}, ${c.mensaje?.trim() || null}, ${c.en_orden !== false}, ${ctx.admin.id})`;
      }
      for (const f of firmantes) {
        await tx`insert into web_bonding.firma_firmantes (sobre_id, orden, nombre, cedula, correo, telefono, caracter)
          values (${id}, ${f.orden}, ${f.nombre}, ${f.cedula}, ${f.correo}, ${f.telefono}, ${f.caracter})`;
      }
      const [{ max }] = await tx`select coalesce(max(orden), -1)::int as max from web_bonding.firma_documentos where sobre_id = ${id}`;
      for (const [i, n] of nuevos.entries()) {
        await tx`insert into web_bonding.firma_documentos (sobre_id, orden, nombre, ruta, sha256, bytes, paginas)
          values (${id}, ${max + 1 + i}, ${n.nombre}, ${n.ruta}, ${n.sha256}, ${n.bytes}, ${n.paginas})`;
      }
      if (pagos !== null) {
        const existentes = await tx`select id, factura_ruta from web_bonding.firma_pagos where sobre_id = ${id}`;
        const existentesIds = new Set(existentes.map((x) => x.id));
        const conservar = new Set<string>();
        for (const p of pagos) {
          if (p.id && existentesIds.has(p.id)) {
            conservar.add(p.id);
            await tx`update web_bonding.firma_pagos set orden = ${p.orden}, titulo = ${p.titulo}, porcentaje = ${p.porcentaje},
                monto = ${p.monto}, fecha_vencimiento = ${p.fecha_vencimiento}, estado = ${p.estado}, pagado_en = ${p.pagado_en},
                numero_factura = ${p.numero_factura}, nota = ${p.nota},
                requiere_avance = ${p.requiere_avance}, avance_entregado = ${p.avance_entregado},
                avance_entregado_en = ${p.avance_entregado_en}, recordar_auto = ${p.recordar_auto}
              where id = ${p.id} and sobre_id = ${id}`;
          } else {
            await tx`insert into web_bonding.firma_pagos (
                sobre_id, orden, titulo, porcentaje, monto, fecha_vencimiento, estado, pagado_en, numero_factura, nota,
                requiere_avance, avance_entregado, avance_entregado_en, recordar_auto
              ) values (
                ${id}, ${p.orden}, ${p.titulo}, ${p.porcentaje}, ${p.monto}, ${p.fecha_vencimiento}, ${p.estado}, ${p.pagado_en},
                ${p.numero_factura}, ${p.nota}, ${p.requiere_avance}, ${p.avance_entregado}, ${p.avance_entregado_en}, ${p.recordar_auto}
              )`;
          }
        }
        for (const ex of existentes) {
          if (!conservar.has(ex.id)) {
            await tx`delete from web_bonding.firma_pagos where id = ${ex.id} and sobre_id = ${id}`;
            if (ex.factura_ruta) borrarRutas.push(ex.factura_ruta);
          }
        }
      }
    });
  } catch (e) {
    await almacen.borrar(nuevos.map((n) => n.ruta)).catch(() => {});
    throw e;
  }
  if (borrarRutas.length) await almacen.borrar(borrarRutas).catch(() => {});
  return await detalle({ id });
}

async function guardarPago(c: Fila, ctx: CtxAdmin, form: FormData | null) {
  const s = await sobreAdmin(c.sobre_id);
  if (s.estado === 'anulado') throw new Fallo(409, 'Este sobre está anulado: ya no se cambian sus pagos.');

  const pagoId = UUID.test(String(c.pago_id ?? '')) ? String(c.pago_id) : null;
  let previo: Fila | null = null;
  if (pagoId) {
    const [p] = await db()`select * from web_bonding.firma_pagos where id = ${pagoId} and sobre_id = ${s.id}`;
    if (!p) throw new Fallo(404, 'Ese pago no está en el sobre.');
    previo = p;
  }

  const archivoSubido = (form?.getAll('archivo') ?? []).find((a) => typeof a !== 'string') as File | undefined;
  const pdf = archivoSubido ? await validarPdf(archivoSubido, typeof c.factura_nombre === 'string' ? c.factura_nombre : undefined) : null;

  // si solo viene un archivo o un cambio de avance para un pago existente, conserva el resto del pago
  const combinado: Fila = previo ? {
    titulo: c.titulo ?? previo.titulo,
    porcentaje: c.porcentaje !== undefined ? c.porcentaje : previo.porcentaje,
    monto: c.monto !== undefined ? c.monto : previo.monto,
    fecha_vencimiento: c.fecha_vencimiento !== undefined ? c.fecha_vencimiento : previo.fecha_vencimiento,
    estado: c.estado ?? (pdf ? 'pagado' : previo.estado),
    pagado_en: c.pagado_en !== undefined ? c.pagado_en : (pdf ? (previo.pagado_en ?? hoyVE()) : previo.pagado_en),
    numero_factura: c.numero_factura !== undefined ? c.numero_factura : previo.numero_factura,
    nota: c.nota !== undefined ? c.nota : previo.nota,
    requiere_avance: c.requiere_avance !== undefined ? c.requiere_avance : previo.requiere_avance,
    avance_entregado: c.avance_entregado !== undefined ? c.avance_entregado : previo.avance_entregado,
    avance_entregado_en: c.avance_entregado_en !== undefined ? c.avance_entregado_en : previo.avance_entregado_en,
    recordar_auto: c.recordar_auto !== undefined ? c.recordar_auto : previo.recordar_auto,
  } : {
    ...c,
    estado: c.estado ?? (pdf ? 'pagado' : 'pendiente'),
    pagado_en: c.pagado_en ?? (pdf ? hoyVE() : null),
  };

  const limpio = limpiarUnPago(combinado, previo?.orden ?? 0);
  // Si se acaba de marcar «avance entregado» en un pago por hito sin fecha fija, toma hoy como fecha de cobro prevista
  if (previo && !previo.avance_entregado && limpio.avance_entregado && !limpio.fecha_vencimiento && c.fecha_vencimiento === undefined) {
    limpio.fecha_vencimiento = limpio.avance_entregado_en ?? hoyVE();
  }
  const cambioAvance = previo && Boolean(previo.avance_entregado) !== limpio.avance_entregado
    ? limpio.avance_entregado
    : undefined;
  const idDestino = previo?.id ?? crypto.randomUUID();
  const nuevaRuta = pdf ? `${s.id}/pagos/${idDestino}/${crypto.randomUUID()}.pdf` : null;
  if (pdf && nuevaRuta) await almacen.guardar(nuevaRuta, pdf.datos);

  const rutaAnterior = pdf && previo?.factura_ruta ? String(previo.factura_ruta) : null;
  try {
    await db().begin(async (tx) => {
      if (previo) {
        await tx`update web_bonding.firma_pagos set
            titulo = ${limpio.titulo}, porcentaje = ${limpio.porcentaje}, monto = ${limpio.monto},
            fecha_vencimiento = ${limpio.fecha_vencimiento}, estado = ${limpio.estado}, pagado_en = ${limpio.pagado_en},
            numero_factura = ${limpio.numero_factura}, nota = ${limpio.nota},
            requiere_avance = ${limpio.requiere_avance}, avance_entregado = ${limpio.avance_entregado},
            avance_entregado_en = ${limpio.avance_entregado_en}, recordar_auto = ${limpio.recordar_auto},
            factura_nombre = ${pdf ? pdf.nombre : previo.factura_nombre},
            factura_ruta = ${nuevaRuta ?? previo.factura_ruta},
            factura_sha256 = ${pdf ? pdf.sha256 : previo.factura_sha256},
            factura_bytes = ${pdf ? pdf.bytes : previo.factura_bytes},
            factura_paginas = ${pdf ? pdf.paginas : previo.factura_paginas},
            factura_subida_en = ${pdf ? new Date() : previo.factura_subida_en}
          where id = ${idDestino} and sobre_id = ${s.id}`;
      } else {
        const [{ max }] = await tx`select coalesce(max(orden), -1)::int as max from web_bonding.firma_pagos where sobre_id = ${s.id}`;
        await tx`insert into web_bonding.firma_pagos (
            id, sobre_id, orden, titulo, porcentaje, monto, fecha_vencimiento, estado, pagado_en, numero_factura, nota,
            requiere_avance, avance_entregado, avance_entregado_en, recordar_auto,
            factura_nombre, factura_ruta, factura_sha256, factura_bytes, factura_paginas, factura_subida_en
          ) values (
            ${idDestino}, ${s.id}, ${max + 1}, ${limpio.titulo}, ${limpio.porcentaje}, ${limpio.monto},
            ${limpio.fecha_vencimiento}, ${limpio.estado}, ${limpio.pagado_en}, ${limpio.numero_factura}, ${limpio.nota},
            ${limpio.requiere_avance}, ${limpio.avance_entregado}, ${limpio.avance_entregado_en}, ${limpio.recordar_auto},
            ${pdf?.nombre ?? null}, ${nuevaRuta}, ${pdf?.sha256 ?? null}, ${pdf?.bytes ?? null}, ${pdf?.paginas ?? null},
            ${pdf ? new Date() : null}
          )`;
      }
      if (s.estado !== 'borrador') {
        if (pdf) {
          await registrar(tx, s.id, null, 'pago_factura', {
            usuario: ctx.admin.correo, pago_id: idDestino, titulo: limpio.titulo, monto: limpio.monto,
            numero_factura: limpio.numero_factura, pagado_en: limpio.pagado_en,
            nombre: pdf.nombre, sha256: pdf.sha256, paginas: pdf.paginas, bytes: pdf.bytes,
          }, ctx);
        } else {
          await registrar(tx, s.id, null, 'pago_actualizado', {
            usuario: ctx.admin.correo, pago_id: idDestino, titulo: limpio.titulo, estado: limpio.estado,
            pagado_en: limpio.pagado_en, numero_factura: limpio.numero_factura,
            ...(cambioAvance !== undefined ? { avance_marcado: cambioAvance, avance_entregado_en: limpio.avance_entregado_en } : {}),
          }, ctx);
        }
      }
    });
  } catch (e) {
    if (nuevaRuta) await almacen.borrar([nuevaRuta]).catch(() => {});
    throw e;
  }
  if (rutaAnterior) await almacen.borrar([rutaAnterior]).catch(() => {});

  const errores: string[] = [];
  if (pdf && c.notificar === true && s.estado !== 'borrador' && avisos.hayCorreo()) {
    const firmantes = await firmantesDe(s.id);
    const nombreAdj = `${s.codigo} - ${limpio.titulo}${limpio.numero_factura ? ` - ${limpio.numero_factura}` : ''}.pdf`.replace(/[\\/:*?"<>|]/g, '-');
    const adjunto = { nombre: nombreAdj, bytes: pdf.datos };
    for (const f of firmantes) {
      await avisos.enviarCorreo(avisos.correoFactura(s, f, {
        titulo: limpio.titulo, monto: limpio.monto, numero_factura: limpio.numero_factura,
        pagado_en: limpio.pagado_en, sha256: pdf.sha256, paginas: pdf.paginas,
      }, adjunto)).catch((e) => errores.push(`${f.correo}: ${(e as Error).message}`));
    }
  }
  return { ...(await detalle({ id: s.id })), errores };
}

async function quitarFactura(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.sobre_id);
  if (s.estado === 'anulado') throw new Fallo(409, 'Este sobre está anulado.');
  const pagoId = UUID.test(String(c.pago_id ?? '')) ? String(c.pago_id) : null;
  if (!pagoId) throw new Fallo(404, 'Ese pago no está en el sobre.');
  const [p] = await db()`select * from web_bonding.firma_pagos where id = ${pagoId} and sobre_id = ${s.id}`;
  if (!p) throw new Fallo(404, 'Ese pago no está en el sobre.');
  if (!p.factura_ruta) return await detalle({ id: s.id });

  await db().begin(async (tx) => {
    await tx`update web_bonding.firma_pagos set
        factura_nombre = null, factura_ruta = null, factura_sha256 = null,
        factura_bytes = null, factura_paginas = null, factura_subida_en = null
      where id = ${p.id} and sobre_id = ${s.id}`;
    if (s.estado !== 'borrador') {
      await registrar(tx, s.id, null, 'pago_factura_quitada', {
        usuario: ctx.admin.correo, pago_id: p.id, titulo: p.titulo, sha256_anterior: p.factura_sha256,
      }, ctx);
    }
  });
  await almacen.borrar([p.factura_ruta]).catch(() => {});
  return await detalle({ id: s.id });
}

async function borrarPago(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.sobre_id);
  if (s.estado === 'anulado') throw new Fallo(409, 'Este sobre está anulado.');
  const pagoId = UUID.test(String(c.pago_id ?? '')) ? String(c.pago_id) : null;
  if (!pagoId) throw new Fallo(404, 'Ese pago no está en el sobre.');
  const [p] = await db()`select * from web_bonding.firma_pagos where id = ${pagoId} and sobre_id = ${s.id}`;
  if (!p) throw new Fallo(404, 'Ese pago no está en el sobre.');

  await db().begin(async (tx) => {
    await tx`delete from web_bonding.firma_pagos where id = ${p.id} and sobre_id = ${s.id}`;
    if (s.estado !== 'borrador') {
      await registrar(tx, s.id, null, 'pago_actualizado', {
        usuario: ctx.admin.correo, pago_id: p.id, titulo: p.titulo, eliminado: true,
      }, ctx);
    }
  });
  if (p.factura_ruta) await almacen.borrar([p.factura_ruta]).catch(() => {});
  return await detalle({ id: s.id });
}

async function borrar(c: Fila) {
  const s = await sobreAdmin(c.id);
  if (s.estado !== 'borrador') throw new Fallo(409, 'Un sobre enviado no se borra: queda su registro. Anúlalo.');
  const [docs, pagos] = await Promise.all([documentosDe(s.id), pagosDe(s.id)]);
  await db()`delete from web_bonding.firma_sobres where id = ${s.id} and estado = 'borrador'`;
  const rutas = [...docs.map((d) => d.ruta), ...pagos.map((p) => p.factura_ruta).filter(Boolean)];
  if (rutas.length) await almacen.borrar(rutas).catch(() => {});
  return { ok: true };
}

async function invitar(sobreId: string, f: Fila, sobre: Fila, recordatorio: boolean, ctx: Partial<CtxAdmin>) {
  const docs = await documentosDe(sobreId);
  await avisos.enviarCorreo(avisos.correoInvitacion(sobre as never, f, enlaceFirma(f.token), docs.map((d) => d.nombre), recordatorio));
  await db().begin(async (tx) => {
    await tx`update web_bonding.firma_firmantes set invitado_en = coalesce(invitado_en, now()) where id = ${f.id} and estado <> 'firmado'`;
    await registrar(tx, sobreId, f.id, recordatorio ? 'recordatorio' : 'invitado', { correo: f.correo, ...(ctx.admin ? { usuario: ctx.admin.correo } : {}) }, ctx);
  });
}

async function enviar(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.id);
  if (s.estado !== 'borrador') throw new Fallo(409, 'Este sobre ya se envió.');
  if (!avisos.hayCorreo()) throw new Fallo(400, 'Falta configurar el correo de las firmas: sin él no llegan los enlaces ni los códigos.');
  const [docs, firmantes, pagos] = await Promise.all([documentosDe(s.id), firmantesDe(s.id), pagosDe(s.id)]);
  if (!docs.length) throw new Fallo(400, 'El sobre no tiene documentos.');
  if (!firmantes.length) throw new Fallo(400, 'El sobre no tiene firmantes.');
  await db().begin(async (tx) => {
    const r = await tx`update web_bonding.firma_sobres set estado = 'enviado', enviado_en = now() where id = ${s.id} and estado = 'borrador' returning id`;
    if (!r.length) throw new Fallo(409, 'Este sobre ya se envió.');
    await registrar(tx, s.id, null, 'enviado', {
      usuario: ctx.admin.correo, en_orden: s.en_orden,
      documentos: docs.map((d) => ({ id: d.id, nombre: d.nombre, sha256: d.sha256, paginas: d.paginas, bytes: d.bytes })),
      firmantes: firmantes.map((f) => ({ id: f.id, orden: f.orden, nombre: f.nombre, cedula: f.cedula, correo: f.correo, telefono: f.telefono, caracter: f.caracter })),
      ...(pagos.length ? {
        pagos: pagos.map((p) => ({
          id: p.id, titulo: p.titulo, porcentaje: p.porcentaje === null ? null : Number(p.porcentaje), monto: p.monto,
          fecha_vencimiento: soloFecha(p.fecha_vencimiento), estado: p.estado, pagado_en: soloFecha(p.pagado_en),
          numero_factura: p.numero_factura, factura_sha256: p.factura_sha256,
        })),
      } : {}),
    }, ctx);
  });
  const aInvitar = s.en_orden ? firmantes.slice(0, 1) : firmantes;
  const errores: string[] = [];
  for (const f of aInvitar) await invitar(s.id, f, s, false, ctx).catch((e) => errores.push(`${f.correo}: ${(e as Error).message}`));
  return { ...(await detalle({ id: s.id })), errores };
}

async function recordar(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.id);
  if (s.estado !== 'enviado') throw new Fallo(409, 'Este sobre no está esperando firmas.');
  const todos = (await firmantesDe(s.id)).map((f) => ({ ...f, s_estado: s.estado, s_en_orden: s.en_orden }));
  const f = todos.find((x) => x.id === c.firmante_id);
  if (!f) throw new Fallo(404, 'Ese firmante no está en el sobre.');
  if (!turno(f, todos).toca) throw new Fallo(409, f.estado === 'firmado' ? 'Ya firmó.' : 'Todavía no le toca: primero firman los de antes.');
  await invitar(s.id, f, s, Boolean(f.invitado_en), ctx);
  return await detalle({ id: s.id });
}

async function anular(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.id);
  if (s.estado !== 'enviado') throw new Fallo(409, 'Solo se anula un sobre que espera firmas.');
  const motivo = String(c.motivo ?? '').trim().slice(0, 500);
  await db().begin(async (tx) => {
    await tx`update web_bonding.firma_sobres set estado = 'anulado', anulado_en = now(), motivo_anulado = ${motivo || null} where id = ${s.id}`;
    await registrar(tx, s.id, null, 'anulado', { usuario: ctx.admin.correo, motivo }, ctx);
  });
  for (const f of await firmantesDe(s.id)) {
    if (f.invitado_en) await avisos.enviarCorreo(avisos.correoAnulado(s, f, motivo)).catch(() => {});
  }
  return await detalle({ id: s.id });
}

async function cerrarAdmin(c: Fila) {
  const s = await sobreAdmin(c.id);
  if (s.estado !== 'enviado') throw new Fallo(409, 'Este sobre no está esperando el cierre.');
  const r = await cerrar(s.id);
  if (!r) throw new Fallo(409, 'Todavía faltan firmas.');
  return await detalle({ id: s.id });
}

async function archivo(c: Fila, _admin: Fila) {
  const s = await sobreAdmin(c.id);
  const limpio = (t: string) => t.replace(/[\\/:*?"<>|]/g, '-');
  if (c.cual === 'final' || c.cual === 'sello') {
    const ruta = c.cual === 'final' ? s.final_ruta : s.sello_ruta;
    if (!ruta) throw new Fallo(404, 'El documento firmado todavía no está listo.');
    return archivoPdf(await almacen.leer(ruta), limpio(`${s.codigo} - ${s.titulo} (firmado).${c.cual === 'final' ? 'pdf' : 'tsr'}`),
      c.cual === 'final' ? 'application/pdf' : 'application/timestamp-reply', true);
  }
  if (String(c.cual ?? '').startsWith('pago:')) {
    const pid = String(c.cual).slice(5);
    const [p] = await db()`select * from web_bonding.firma_pagos where id = ${UUID.test(pid) ? pid : null} and sobre_id = ${s.id}`;
    if (!p?.factura_ruta) throw new Fallo(404, 'Ese pago todavía no tiene factura cargada.');
    const nombre = p.factura_nombre || `${s.codigo} - ${p.titulo}${p.numero_factura ? ` - ${p.numero_factura}` : ''}`;
    return archivoPdf(await almacen.leer(p.factura_ruta), limpio(`${nombre}.pdf`), 'application/pdf', true);
  }
  const [d] = await db()`select * from web_bonding.firma_documentos where id = ${UUID.test(c.cual) ? c.cual : null} and sobre_id = ${s.id}`;
  if (!d) throw new Fallo(404, 'Ese documento no está en el sobre.');
  return archivoPdf(await almacen.leer(d.ruta), limpio(`${d.nombre}.pdf`), 'application/pdf', true);
}

// ── Recordatorios automáticos de pagos (solo al correo interno de Web Bonding, nunca a clientes) ─────────────
async function ejecutarRecordatoriosPagos(opts: { forzar?: boolean; soloConsultar?: boolean; ventanaDias?: number } = {}) {
  const hoy = hoyVE();
  const ventana = opts.ventanaDias ?? 3;
  const filas = await db()`
    select p.id, p.titulo as pago_titulo, p.monto, p.fecha_vencimiento, p.requiere_avance, p.avance_entregado,
           p.avance_entregado_en, p.nota, p.ultimo_recordatorio_en,
           s.codigo, s.titulo as sobre_titulo, s.estado as sobre_estado
    from web_bonding.firma_pagos p
    join web_bonding.firma_sobres s on s.id = p.sobre_id
    where s.estado in ('enviado', 'completado')
      and p.estado = 'pendiente'
      and p.recordar_auto = true
      and p.fecha_vencimiento is not null
    order by p.fecha_vencimiento asc, s.codigo asc, p.orden asc`;

  const listos: avisos.ItemResumenPago[] = [];
  const faltaAvance: avisos.ItemResumenPago[] = [];
  const idsIncluidos: string[] = [];
  let hayAlgunoSinAvisarHoy = false;

  for (const r of filas) {
    const fv = soloFecha(r.fecha_vencimiento);
    if (!fv) continue;
    const dias = diferenciaDias(fv, hoy);
    if (dias > ventana) continue;

    const item: avisos.ItemResumenPago = {
      codigo: r.codigo,
      sobre_titulo: r.sobre_titulo,
      pago_titulo: r.pago_titulo,
      monto: r.monto ?? null,
      fecha_vencimiento: fv,
      dias,
      requiere_avance: Boolean(r.requiere_avance),
      avance_entregado: Boolean(r.avance_entregado),
      avance_entregado_en: soloFecha(r.avance_entregado_en),
      nota: r.nota ?? null,
    };
    if (!item.requiere_avance || item.avance_entregado) listos.push(item);
    else faltaAvance.push(item);

    idsIncluidos.push(r.id);
    if (fechaVE(r.ultimo_recordatorio_en) !== hoy) hayAlgunoSinAvisarHoy = true;
  }

  if (!idsIncluidos.length) {
    return {
      ok: true,
      hoy,
      enviado: false,
      motivo: 'No hay pagos vencidos ni próximos en los próximos 3 días.',
      listos: [],
      falta_avance: [],
    };
  }

  if (opts.soloConsultar) {
    return { ok: true, hoy, enviado: false, solo_consultar: true, listos, falta_avance: faltaAvance };
  }

  if (!opts.forzar && !hayAlgunoSinAvisarHoy) {
    return {
      ok: true,
      hoy,
      enviado: false,
      motivo: 'El resumen de hoy ya se envió.',
      listos,
      falta_avance: faltaAvance,
    };
  }

  if (!avisos.hayCorreo()) {
    throw new Fallo(400, 'Falta configurar el correo (RESEND_API_KEY o BREVO_API_KEY) para enviar el resumen.');
  }

  const correo = avisos.correoResumenPagos(listos, faltaAvance, hoy);
  await avisos.enviarCorreo(correo);

  await db()`update web_bonding.firma_pagos set ultimo_recordatorio_en = now() where id = any(${idsIncluidos}::uuid[])`;

  // También registra notificación in-app + Web Push para los administradores (el trigger pg_net envía el push)
  const resumenPush = [
    listos.length ? `${listos.length} listo${listos.length === 1 ? '' : 's'} para cobrar` : '',
    faltaAvance.length ? `${faltaAvance.length} avance${faltaAvance.length === 1 ? '' : 's'} por entregar` : '',
  ].filter(Boolean).join(' · ');
  await db()`
    insert into web_bonding.notificaciones (usuario_id, tipo, titulo, cuerpo, ruta)
    select p.id, 'pago_recordatorio', 'Recordatorio de pagos de contratos', ${resumenPush || 'Revisa los vencimientos de hoy.'}, '/admin/contratos'
      from public.perfiles p
     where p.rol = 'admin'`.catch(() => {});

  return {
    ok: true,
    hoy,
    enviado: true,
    destinatario: correo.para,
    total: idsIncluidos.length,
    listos,
    falta_avance: faltaAvance,
  };
}

async function resumenPagosAdmin(c: Fila) {
  return await ejecutarRecordatoriosPagos({
    forzar: c.forzar !== false,
    soloConsultar: c.solo_consultar === true,
  });
}

async function recordarPago(c: Fila, ctx: CtxAdmin) {
  const s = await sobreAdmin(c.sobre_id);
  if (s.estado === 'anulado') throw new Fallo(409, 'Este sobre está anulado.');
  const pagoId = UUID.test(String(c.pago_id ?? '')) ? String(c.pago_id) : null;
  if (!pagoId) throw new Fallo(404, 'Ese pago no está en el sobre.');
  const [p] = await db()`select * from web_bonding.firma_pagos where id = ${pagoId} and sobre_id = ${s.id}`;
  if (!p) throw new Fallo(404, 'Ese pago no está en el sobre.');
  if (p.estado === 'pagado') throw new Fallo(409, 'Este pago ya está marcado como pagado.');
  if (!avisos.hayCorreo()) throw new Fallo(400, 'Falta configurar el correo en Supabase para enviar recordatorios.');

  const destino = c.destino === 'cliente' ? 'cliente' : 'equipo';
  const mensajeExtra = String(c.mensaje_extra ?? '').trim().slice(0, 800) || null;
  const hoy = hoyVE();
  const fv = soloFecha(p.fecha_vencimiento);
  const dias = fv ? diferenciaDias(fv, hoy) : null;
  const datosPago = { titulo: p.titulo, monto: p.monto ?? null, fecha_vencimiento: fv, dias, nota: p.nota ?? null };

  const enviados: string[] = [];
  const errores: string[] = [];

  if (destino === 'equipo') {
    const correoEquipo = env('FIRMAS_RESPONDER_A') ?? 'webbonding21@gmail.com';
    await avisos.enviarCorreo(
      avisos.correoRecordatorioPago(
        s,
        { nombre: 'Web Bonding', correo: correoEquipo, esEquipo: true },
        datosPago,
        mensajeExtra,
        `${SITIO()}/admin/contratos`,
      ),
    );
    enviados.push(correoEquipo);
    await db().begin(async (tx) => {
      await tx`update web_bonding.firma_pagos set ultimo_recordatorio_en = now() where id = ${p.id} and sobre_id = ${s.id}`;
      if (s.estado !== 'borrador') {
        await registrar(tx, s.id, null, 'pago_recordatorio', {
          usuario: ctx.admin.correo, pago_id: p.id, titulo: p.titulo, monto: p.monto,
          destino: 'equipo', destinatarios: correoEquipo,
        }, ctx);
      }
    });
  } else {
    if (s.estado === 'borrador') {
      throw new Fallo(409, 'Este sobre todavía es borrador: envíalo a firmar antes de mandar recordatorios de pago al cliente.');
    }
    const correoWb = (env('FIRMAS_RESPONDER_A') ?? 'webbonding21@gmail.com').toLowerCase();
    const clientes = (await firmantesDe(s.id)).filter((f) => String(f.correo ?? '').toLowerCase() !== correoWb);
    if (!clientes.length) throw new Fallo(400, 'No hay correos de cliente registrados en los firmantes de este sobre.');
    for (const f of clientes) {
      await avisos.enviarCorreo(
        avisos.correoRecordatorioPago(s, { nombre: f.nombre, correo: f.correo, esEquipo: false }, datosPago, mensajeExtra, enlaceFirma(f.token)),
      ).then(() => enviados.push(f.correo))
        .catch((e) => errores.push(`${f.correo}: ${(e as Error).message}`));
    }
    if (!enviados.length) throw new Fallo(500, `No se pudo enviar el recordatorio: ${errores.join(' · ')}`);
    const destTexto = enviados.join(', ').slice(0, 240);
    await db().begin(async (tx) => {
      await tx`update web_bonding.firma_pagos
          set ultimo_recordatorio_cliente_en = now(), ultimo_recordatorio_destino = ${destTexto}
        where id = ${p.id} and sobre_id = ${s.id}`;
      await registrar(tx, s.id, null, 'pago_recordatorio', {
        usuario: ctx.admin.correo, pago_id: p.id, titulo: p.titulo, monto: p.monto,
        destino: 'cliente', destinatarios: destTexto,
      }, ctx);
    });
  }

  return { ...(await detalle({ id: s.id })), destinatarios: enviados, errores };
}
