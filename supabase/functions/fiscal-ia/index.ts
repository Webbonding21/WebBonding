// Función de Supabase «fiscal-ia» (webbonding.net/admin/fiscal):
// Analiza facturas (ventas emitidas, compras/gastos recibidos) y comprobantes de retención
// (IVA 75%/100% e ISLR 2%/3%/5%) desde PDFs (convertidos a imagen + texto digital) o fotos
// usando Groq Vision (Llama 4 Maverick / Scout con autodescubrimiento de modelos activos)
// y cruza automáticamente con web_bonding.configuracion_fiscal, terceros_fiscales, libro_ventas y libro_compras.
//
// Se publica con:
//   supabase functions deploy fiscal-ia --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api
import postgres from 'npm:postgres@3.4.5';

const MAX_PAGINAS = 6;
const MAX_IMG_CHARS = 5_500_000; // ~4 MB en base64

const CATEGORIAS_GASTO = [
  'Infraestructura / Nube',
  'Servicios Profesionales',
  'Alquiler / Oficina',
  'Equipos y Tecnología',
  'Imprenta / Papelería',
  'Transporte / Logística',
  'Servicios Públicos / Internet',
  'Marketing / Publicidad',
  'Otros Gastos Operativos',
];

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

async function verificarAccesoFiscal(req: Request) {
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
  const puede = p?.rol === 'admin' || secs.includes('fiscal');
  if (!puede) throw { estado: 403, mensaje: 'No tienes permiso para usar el Módulo Fiscal.' };
  return { id: String(u.id), correo: String(u.email ?? '') };
}

// ── Utilidades de normalización fiscal venezolana ───────────────────────────────────────────────────────────

function r2(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function parseMontoVe(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? r2(raw) : 0;
  if (!raw) return 0;
  let s = String(raw).trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;
  if (s.includes('.') && s.includes(',')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.')
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const p = s.split(',');
    s = p[p.length - 1].length <= 2 ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? r2(n) : 0;
}

function normalizarRif(raw: unknown): string {
  const v = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!v) return '';
  const limpio = v.replace(/-/g, '');
  if (/^[JVGECP][0-9]{9}$/.test(limpio)) {
    return `${limpio[0]}-${limpio.slice(1, 9)}-${limpio[9]}`;
  }
  if (/^[JVGECP][0-9]{7,8}$/.test(limpio)) {
    return `${limpio[0]}-${limpio.slice(1)}`;
  }
  return v;
}

function soloDigitosSinCeros(s: unknown): string {
  const d = String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return d || '0';
}

function normalizarFecha(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const anio = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${anio}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

function normalizarNombre(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\b(CA|C A|SA|S A|SRL|FP|CONSTRUCCIONES|MANTENIMIENTOS|INVERSIONES|COMERCIALIZADORA|DE|Y|LA|EL|LOS|LAS)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function limpiarNumDoc(raw: unknown): string {
  return String(raw ?? '').trim().replace(/^(?:N[°º.]?\s*|FAC\.?\s*)/i, '').trim().slice(0, 25);
}

// ── Autodescubrimiento de modelos de visión activos en Groq ─────────────────────────────────────────────────

async function obtenerModelosVisionGroq(groqKey: string): Promise<string[]> {
  const porDefecto = [
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'meta-llama/llama-4-scout-17b-16e-instruct',
  ];
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { authorization: `Bearer ${groqKey}` },
    });
    if (!r.ok) return porDefecto;
    const j = await r.json();
    const ids: string[] = (j?.data ?? []).map((m: { id?: string }) => String(m.id ?? ''));
    const set = new Set(ids);
    const ordenados: string[] = [];
    for (const pref of ['meta-llama/llama-4-maverick-17b-128e-instruct', 'meta-llama/llama-4-scout-17b-16e-instruct']) {
      if (set.has(pref)) ordenados.push(pref);
    }
    for (const id of ids) {
      if (/maverick|scout|vision|vl/i.test(id) && !ordenados.includes(id)) {
        ordenados.push(id);
      }
    }
    return ordenados.length > 0 ? ordenados : porDefecto;
  } catch {
    return porDefecto;
  }
}

function construirPromptSistema(empresa: { razon_social: string; rif: string; alicuota_iva_general: number }) {
  return `Eres un contador público y auditor tributario venezolano (SENIAT) especializado en lectura exacta de facturas de talonario de imprenta (incluso escaneadas o escritas a mano), facturas de máquina fiscal, facturas digitales y comprobantes de retención de IVA e ISLR.

EMPRESA PROPIA (NUESTRA EMPRESA):
- Razón social: ${empresa.razon_social}
- RIF propio: ${empresa.rif} (también puede aparecer sin guiones como ${empresa.rif.replace(/-/g, '')})
- Régimen: Contribuyente Ordinario de IVA (${empresa.alicuota_iva_general}%)

TU TRABAJO:
Analiza la imagen (y el texto digital del PDF si viene incluido) y clasifica el documento en UNA de estas 5 categorías exactas:
1. "venta": Factura, Nota de Débito o Nota de Crédito EMITIDA POR nuestra empresa (${empresa.razon_social} / ${empresa.rif} aparece en el membrete / encabezado como emisor/vendedor) hacia un cliente.
   - Si el documento tiene tachaduras, enmendaduras, está rayado o dice "ANULADA", marca "estado": "anulada".
2. "compra": Factura, Nota de Débito o Nota de Crédito EMITIDA POR OTRO PROVEEDOR hacia nuestra empresa (${empresa.razon_social} / ${empresa.rif} aparece como cliente/comprador, o es un recibo/factura de gasto operativo).
3. "retencion_iva": Comprobante de Retención del Impuesto al Valor Agregado (IVA, típicamente 75% o 100%). El "Agente de Retención" es nuestro cliente y el "Proveedor / Sujeto Retenido" es ${empresa.razon_social}.
4. "retencion_islr": Comprobante de Retención del Impuesto Sobre la Renta (ISLR / Decreto 1.808, típicamente 1%, 2%, 3% o 5%). El "Agente de Retención" es nuestro cliente y el "Beneficiario" es ${empresa.razon_social}.
   - ¡CUIDADO CRÍTICO!: NUNCA confíes en el nombre del archivo (a veces un archivo llamado "RET IVA" en realidad es un Comprobante de Retención de I.S.L.R.). Lee siempre el TÍTULO REAL impreso dentro del documento.
5. "otro": Si la imagen no es un documento fiscal venezolano (o está ilegible).

REGLAS CRÍTICAS DE LECTURA (VENEZUELA):
- NÚMEROS: En Venezuela el punto (.) es separador de miles y la coma (,) es separador decimal:
  * "306.382,84" -> 306382.84
  * "49.021,25" -> 49021.25
  * "5.299,59" -> 5299.59
  Devuelve TODOS los montos como números JSON puros con punto decimal (ej. 306382.84), nunca strings con puntos de miles.
- FECHAS: En Venezuela el formato es DD/MM/YYYY (ej. "18/12/2026" = 18 de diciembre de 2026 -> "2026-12-18"; "05/12/2026" -> "2026-12-05"). Jamás intercambies día y mes.
- RIF: Devuelve el RIF de la CONTRAPARTE (el cliente en ventas/retenciones, o el proveedor en compras) en formato "J-XXXXXXXX-X" o "V-XXXXXXXX-X". Si en una factura el RIF de la contraparte está parcialmente borroso, léelo con extremo cuidado desde el sello o encabezado.
- NÚMERO DE FACTURA Y CONTROL:
  * En facturas de talonario: "FACTURA N°" suele ser "000010", "000012", etc., y "N° DE CONTROL" suele ser "00-000010", "00-000012", etc. Conserva los ceros a la izquierda exactamente como aparecen.
  * En comprobantes de retención: distingue claramente el "N° DE COMPROBANTE" (ej. "20261200005841", "20261200000731", "0142", "0145") del "N° DE FACTURA" afectada (ej. "000012", "000005", "000011").
- MONTOS IMPRESOS: Copia EXACTAMENTE los montos impresos en el documento (base imponible, exento, alícuota IVA, IVA, total con IVA, IGTF 3% si existe, monto retenido). No inventes cifras.
- CATEGORÍA DE GASTO (solo para "compra"): elige una de: ${CATEGORIAS_GASTO.join(' | ')}.

Devuelve ÚNICAMENTE un JSON estricto (sin markdown ni texto adicional) con esta estructura exacta:
{
  "clasificacion": "venta" | "compra" | "retencion_iva" | "retencion_islr" | "otro",
  "confianza": "alta" | "media" | "baja",
  "tipo_documento": "factura" | "nota_debito" | "nota_credito",
  "estado": "activa" | "anulada",
  "emisor_rif": string,
  "emisor_nombre": string,
  "receptor_rif": string,
  "receptor_nombre": string,
  "contraparte_rif": string,
  "contraparte_nombre": string,
  "contraparte_direccion": string,
  "contraparte_telefono": string,
  "contraparte_es_especial": boolean,
  "fecha_emision": "YYYY-MM-DD",
  "numero_documento": string,
  "numero_control": string,
  "documento_afectado": string,
  "base_imponible": number,
  "monto_exento": number,
  "porcentaje_iva": number,
  "monto_iva": number,
  "total_con_iva": number,
  "igtf_pagado": number,
  "numero_comprobante": string,
  "fecha_comprobante": "YYYY-MM-DD",
  "porcentaje_retencion": number,
  "monto_retenido": number,
  "factura_fecha_en_comprobante": "YYYY-MM-DD",
  "categoria_gasto": string,
  "descripcion": string,
  "observaciones_ia": string
}`;
}

function extraerJsonDeTexto(crudo: string): Record<string, unknown> | null {
  const txt = String(crudo ?? '').trim();
  if (!txt) return null;
  const bloque = txt.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? txt;
  const i = bloque.indexOf('{');
  const f = bloque.lastIndexOf('}');
  if (i < 0 || f <= i) return null;
  try {
    return JSON.parse(bloque.slice(i, f + 1));
  } catch {
    return null;
  }
}

async function analizarPaginaConGroq(
  groqKey: string,
  modelos: string[],
  promptSistema: string,
  pagina: { imagen: string; texto_pdf?: string; nombre_archivo?: string; pagina?: number },
): Promise<{ ok: true; datos: Record<string, unknown>; modelo: string } | { ok: false; error: string }> {
  const pistaTexto = String(pagina.texto_pdf ?? '').trim().slice(0, 6000);
  const textoUsuario = [
    `Analiza este documento fiscal venezolano (archivo: ${pagina.nombre_archivo || 'documento'}, página ${pagina.pagina || 1}).`,
    pistaTexto
      ? `\nTexto digital extraído del PDF (úsalo como apoyo de lectura, pero valida siempre títulos, sellos y cifras contra la imagen):\n"""\n${pistaTexto}\n"""`
      : '\nEl PDF/archivo es una imagen escaneada sin texto seleccionable: lee cada campo directamente de la imagen con máxima precisión.',
  ].join('\n');

  let ultimoError = 'No hubo respuesta del modelo de visión.';

  for (const model of modelos) {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${groqKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.05,
        max_tokens: 1400,
        messages: [
          { role: 'system', content: promptSistema },
          {
            role: 'user',
            content: [
              { type: 'text', text: textoUsuario },
              { type: 'image_url', image_url: { url: pagina.imagen } },
            ],
          },
        ],
      }),
    });

    if (r.ok) {
      const resp = await r.json().catch(() => ({}));
      const contenido = String(resp?.choices?.[0]?.message?.content ?? '');
      const parsed = extraerJsonDeTexto(contenido);
      if (parsed) return { ok: true, datos: parsed, modelo: model };
      ultimoError = `El modelo ${model} devolvió una respuesta no estructurada.`;
    } else {
      const body = await r.text().catch(() => '');
      ultimoError = `Groq (${model}) HTTP ${r.status}: ${body.slice(0, 200)}`;
      if (r.status === 429) break;
    }
  }

  return { ok: false, error: ultimoError };
}

// ── Post-procesado y cruce determinista contra la BD fiscal ─────────────────────────────────────────────────

// deno-lint-ignore no-explicit-any
type Fila = Record<string, any>;

function buscarTercero(rif: string, nombre: string, terceros: Fila[]): Fila | null {
  if (rif) {
    const rifPlano = rif.replace(/-/g, '');
    const exacto = terceros.find((t) => normalizarRif(t.rif).replace(/-/g, '') === rifPlano);
    if (exacto) return exacto;
  }
  const nomNorm = normalizarNombre(nombre);
  if (nomNorm.length >= 4) {
    const tokens = nomNorm.split(' ').filter((w) => w.length >= 3);
    let mejor: Fila | null = null;
    let mejorScore = 0;
    for (const t of terceros) {
      const tn = normalizarNombre(t.nombre_razon_social);
      if (!tn) continue;
      if (tn === nomNorm || tn.includes(nomNorm) || nomNorm.includes(tn)) return t;
      const hits = tokens.filter((w) => tn.includes(w)).length;
      if (hits > mejorScore && hits >= Math.max(1, Math.ceil(tokens.length * 0.6))) {
        mejorScore = hits;
        mejor = t;
      }
    }
    return mejor;
  }
  return null;
}

function postProcesarDocumento(
  raw: Record<string, unknown>,
  meta: { nombre_archivo: string; pagina: number },
  empresa: { rif: string; razon_social: string; alicuota_iva_general: number; tasa_bcv_referencia: number },
  terceros: Fila[],
  ventas: Fila[],
  compras: Fila[],
) {
  const rifPropio = normalizarRif(empresa.rif).replace(/-/g, '');
  const emisorRif = normalizarRif(raw.emisor_rif);
  const receptorRif = normalizarRif(raw.receptor_rif);
  const emisorEsPropio = Boolean(emisorRif) && emisorRif.replace(/-/g, '') === rifPropio
    || /web\s*bonding/i.test(String(raw.emisor_nombre ?? ''));
  const receptorEsPropio = Boolean(receptorRif) && receptorRif.replace(/-/g, '') === rifPropio
    || /web\s*bonding/i.test(String(raw.receptor_nombre ?? ''));

  const validas = new Set(['venta', 'compra', 'retencion_iva', 'retencion_islr', 'otro']);
  let clasificacion = validas.has(String(raw.clasificacion)) ? String(raw.clasificacion) : 'otro';

  const alertas: string[] = [];

  // Doble verificación de dirección venta vs compra usando el RIF propio
  if (clasificacion === 'compra' && emisorEsPropio && !receptorEsPropio) {
    clasificacion = 'venta';
    alertas.push('Reclasificada automáticamente como Venta porque el emisor es WEB BONDING, C.A.');
  } else if (clasificacion === 'venta' && receptorEsPropio && !emisorEsPropio) {
    clasificacion = 'compra';
    alertas.push('Reclasificada automáticamente como Compra porque WEB BONDING, C.A. figura como comprador.');
  }

  // Determinar RIF y nombre de la contraparte (nunca Web Bonding)
  let contraparteRif = normalizarRif(raw.contraparte_rif);
  let contraparteNombre = String(raw.contraparte_nombre ?? '').trim();
  if (!contraparteRif || contraparteRif.replace(/-/g, '') === rifPropio) {
    if (clasificacion === 'venta' && !receptorEsPropio) {
      contraparteRif = receptorRif;
      contraparteNombre = contraparteNombre || String(raw.receptor_nombre ?? '').trim();
    } else if ((clasificacion === 'compra' || clasificacion === 'retencion_iva' || clasificacion === 'retencion_islr') && !emisorEsPropio) {
      contraparteRif = emisorRif;
      contraparteNombre = contraparteNombre || String(raw.emisor_nombre ?? '').trim();
    }
  }
  if (/web\s*bonding/i.test(contraparteNombre)) {
    contraparteNombre = clasificacion === 'venta'
      ? String(raw.receptor_nombre ?? '').trim()
      : String(raw.emisor_nombre ?? '').trim();
  }

  const tipoDoc = ['factura', 'nota_debito', 'nota_credito'].includes(String(raw.tipo_documento))
    ? String(raw.tipo_documento)
    : 'factura';
  const estado = raw.estado === 'anulada' ? 'anulada' : 'activa';
  const confianza = ['alta', 'media', 'baja'].includes(String(raw.confianza)) ? String(raw.confianza) : 'media';

  const fechaEmision = normalizarFecha(raw.fecha_emision);
  const fechaComprobante = normalizarFecha(raw.fecha_comprobante) || fechaEmision;
  const facturaFechaEnComp = normalizarFecha(raw.factura_fecha_en_comprobante);

  let numeroDocumento = limpiarNumDoc(raw.numero_documento);
  let numeroControl = limpiarNumDoc(raw.numero_control);
  const documentoAfectado = limpiarNumDoc(raw.documento_afectado);
  const numeroComprobante = limpiarNumDoc(raw.numero_comprobante);

  // En retenciones, la factura afectada puede venir en numero_documento o en documento_afectado
  const numFacturaRet = (clasificacion === 'retencion_iva' || clasificacion === 'retencion_islr')
    ? (documentoAfectado || numeroDocumento)
    : documentoAfectado;

  const alicuota = Number(raw.porcentaje_iva) > 0 && Number(raw.porcentaje_iva) <= 30
    ? r2(raw.porcentaje_iva)
    : Number(empresa.alicuota_iva_general || 16);

  let base = parseMontoVe(raw.base_imponible);
  const exento = parseMontoVe(raw.monto_exento);
  let iva = parseMontoVe(raw.monto_iva);
  let total = parseMontoVe(raw.total_con_iva);
  const igtf = parseMontoVe(raw.igtf_pagado);
  let pctRet = parseMontoVe(raw.porcentaje_retencion);
  let montoRetenido = parseMontoVe(raw.monto_retenido);

  const papelOriginal = { base_imponible: base, monto_exento: exento, monto_iva: iva, total_con_iva: total };

  // Validación y auto-corrección SENIAT para ventas y compras activas
  if ((clasificacion === 'venta' || clasificacion === 'compra') && estado !== 'anulada') {
    if (base === 0 && total > 0 && exento === 0 && alicuota > 0) {
      base = r2(total / (1 + alicuota / 100));
      iva = r2(base * (alicuota / 100));
      total = r2(base + exento + iva);
      alertas.push('Solo se detectó el total: se desglosó automáticamente Base = Total ÷ 1,16 e IVA = Base × 16%.');
    } else if (base > 0) {
      const ivaEsperado = r2(base * (alicuota / 100));
      const totalEsperado = r2(base + exento + ivaEsperado);
      const posibleError84 = alicuota === 16 && iva > 0 && Math.abs((base / 0.84 - base) - iva) <= 0.15;

      if (posibleError84 && total > 0) {
        const baseCorr = r2((total - exento) / 1.16);
        const ivaCorr = r2(baseCorr * 0.16);
        const totCorr = r2(baseCorr + exento + ivaCorr);
        alertas.push(
          `El papel tiene el error clásico ÷ 0,84 (Base Bs. ${base.toFixed(2)} / IVA Bs. ${iva.toFixed(2)}). Se recalculó a la fórmula legal SENIAT (Total ÷ 1,16): Base Bs. ${baseCorr.toFixed(2)} + IVA Bs. ${ivaCorr.toFixed(2)} = Bs. ${totCorr.toFixed(2)}.`,
        );
        base = baseCorr;
        iva = ivaCorr;
        total = totCorr;
      } else if (Math.abs(iva - ivaEsperado) > 0 || Math.abs(total - totalEsperado) > 0) {
        const diffTot = r2(Math.abs(total - totalEsperado));
        const diffIva = r2(Math.abs(iva - ivaEsperado));
        if (diffTot <= 0.05 && diffIva <= 0.05) {
          alertas.push(
            `Diferencia de redondeo de Bs. ${Math.max(diffTot, diffIva).toFixed(2)} respecto al papel (Bs. ${papelOriginal.total_con_iva.toFixed(2)}). Ajustado a Base × ${alicuota}% = Bs. ${ivaEsperado.toFixed(2)} / Total Bs. ${totalEsperado.toFixed(2)}.`,
          );
        } else {
          alertas.push(
            `Los montos leídos del papel (Base ${base.toFixed(2)}, IVA ${iva.toFixed(2)}, Total ${total.toFixed(2)}) no cuadraban exacto al ${alicuota}%. Verifica contra la imagen (se calculó IVA ${ivaEsperado.toFixed(2)} y Total ${totalEsperado.toFixed(2)}).`,
          );
        }
        iva = ivaEsperado;
        total = totalEsperado;
      }
    }
  } else if (estado === 'anulada') {
    base = 0;
    iva = 0;
    total = 0;
    alertas.push('Detectada como factura ANULADA / tachada: se registrará en Bs. 0,00 para conservar el correlativo SENIAT.');
  }

  // Match contra terceros existentes
  const terceroMatch = buscarTercero(contraparteRif, contraparteNombre, terceros);

  // Match contra ventas/compras existentes
  let ventaAsociada: Fila | null = null;
  let duplicadoExistente: Fila | null = null;

  if (clasificacion === 'retencion_iva' || clasificacion === 'retencion_islr') {
    const numObj = soloDigitosSinCeros(numFacturaRet);
    const ctrlObj = soloDigitosSinCeros(numeroControl);
    ventaAsociada = ventas.find((v) => {
      if (numFacturaRet && soloDigitosSinCeros(v.numero_documento) === numObj) return true;
      if (numeroControl && ctrlObj !== '0' && soloDigitosSinCeros(v.numero_control) === ctrlObj) return true;
      return false;
    }) ?? null;

    if (ventaAsociada) {
      if (facturaFechaEnComp && ventaAsociada.fecha_emision && String(ventaAsociada.fecha_emision).slice(0, 10) !== facturaFechaEnComp) {
        alertas.push(
          `El comprobante indica fecha de emisión ${facturaFechaEnComp}, pero la factura ${ventaAsociada.numero_documento} en el sistema tiene fecha ${String(ventaAsociada.fecha_emision).slice(0, 10)}.`,
        );
      }
      if (clasificacion === 'retencion_iva' && Number(ventaAsociada.iva_retenido) > 0) {
        alertas.push(`La factura ${ventaAsociada.numero_documento} ya tenía retención de IVA cargada (Bs. ${Number(ventaAsociada.iva_retenido).toFixed(2)}). Si confirmas, se actualizará.`);
      }
      if (clasificacion === 'retencion_islr' && Number(ventaAsociada.islr_retenido) > 0) {
        alertas.push(`La factura ${ventaAsociada.numero_documento} ya tenía retención de ISLR cargada (Bs. ${Number(ventaAsociada.islr_retenido).toFixed(2)}). Si confirmas, se actualizará.`);
      }
      if (montoRetenido === 0 && pctRet > 0) {
        montoRetenido = clasificacion === 'retencion_iva'
          ? r2(Number(ventaAsociada.monto_iva) * (pctRet / 100))
          : r2(Number(ventaAsociada.base_imponible) * (pctRet / 100));
      }
      if (pctRet === 0 && montoRetenido > 0) {
        if (clasificacion === 'retencion_iva' && Number(ventaAsociada.monto_iva) > 0) {
          pctRet = r2((montoRetenido / Number(ventaAsociada.monto_iva)) * 100);
        } else if (clasificacion === 'retencion_islr' && Number(ventaAsociada.base_imponible) > 0) {
          pctRet = r2((montoRetenido / Number(ventaAsociada.base_imponible)) * 100);
        }
      }
    } else {
      alertas.push(
        `No se encontró la factura N° ${numFacturaRet || '(sin número)'} en el Libro de Ventas. Selecciónala manualmente abajo o cárgala primero.`,
      );
    }
  } else if (clasificacion === 'venta' && numeroDocumento) {
    const numObj = soloDigitosSinCeros(numeroDocumento);
    duplicadoExistente = ventas.find((v) => soloDigitosSinCeros(v.numero_documento) === numObj) ?? null;
    if (duplicadoExistente) {
      alertas.push(
        `La factura de venta N° ${duplicadoExistente.numero_documento} ya existe en ${duplicadoExistente.periodo_fiscal}. Si confirmas en modo actualizar, reemplazará ese registro.`,
      );
    }
  } else if (clasificacion === 'compra' && numeroDocumento) {
    const numObj = soloDigitosSinCeros(numeroDocumento);
    duplicadoExistente = compras.find((c) => {
      if (soloDigitosSinCeros(c.numero_documento) !== numObj) return false;
      if (terceroMatch && c.tercero_id === terceroMatch.id) return true;
      return !terceroMatch;
    }) ?? null;
    if (duplicadoExistente) {
      alertas.push(
        `La factura de compra N° ${duplicadoExistente.numero_documento} ya existe en ${duplicadoExistente.periodo_fiscal}. Si confirmas, actualizará ese registro.`,
      );
    }
  }

  // Si es factura de venta sin N° de control leído pero formato talonario estándar
  if (clasificacion === 'venta' && numeroDocumento && !numeroControl && /^\d{5,8}$/.test(numeroDocumento)) {
    numeroControl = `00-${numeroDocumento}`;
  }

  const categoriaGasto = CATEGORIAS_GASTO.includes(String(raw.categoria_gasto))
    ? String(raw.categoria_gasto)
    : 'Otros Gastos Operativos';

  const obsIa = String(raw.observaciones_ia ?? '').trim();
  if (obsIa) alertas.push(obsIa);

  const periodoDetectado = (clasificacion === 'retencion_iva' || clasificacion === 'retencion_islr')
    ? (ventaAsociada?.periodo_fiscal || (fechaComprobante ? fechaComprobante.slice(0, 7) : ''))
    : (fechaEmision ? fechaEmision.slice(0, 7) : '');

  return {
    origen_archivo: meta.nombre_archivo,
    origen_pagina: meta.pagina,
    clasificacion,
    confianza,
    tipo_documento: tipoDoc,
    estado,
    fecha_emision: fechaEmision,
    periodo_fiscal: periodoDetectado,
    numero_documento: numeroDocumento,
    numero_control: numeroControl,
    documento_afectado: numFacturaRet,
    base_imponible: base,
    monto_exento: exento,
    porcentaje_iva: alicuota,
    monto_iva: iva,
    total_con_iva: total,
    igtf_pagado: igtf,
    numero_comprobante: numeroComprobante,
    fecha_comprobante: fechaComprobante,
    porcentaje_retencion: pctRet,
    monto_retenido: montoRetenido,
    categoria_gasto: categoriaGasto,
    descripcion: String(raw.descripcion ?? '').trim().slice(0, 500),
    papel_original: papelOriginal,
    contraparte: {
      tercero_id: terceroMatch?.id ?? null,
      existente: Boolean(terceroMatch),
      rif: terceroMatch?.rif ?? contraparteRif,
      nombre_razon_social: terceroMatch?.nombre_razon_social ?? contraparteNombre,
      direccion_fiscal: terceroMatch?.direccion_fiscal ?? String(raw.contraparte_direccion ?? '').trim(),
      telefono: terceroMatch?.telefono ?? String(raw.contraparte_telefono ?? '').trim(),
      es_contribuyente_especial: Boolean(
        terceroMatch?.es_contribuyente_especial
        ?? (clasificacion === 'retencion_iva' ? true : raw.contraparte_es_especial),
      ),
      porcentaje_retencion_iva: Number(
        terceroMatch?.porcentaje_retencion_iva
        ?? (clasificacion === 'retencion_iva' ? (pctRet === 100 ? 100 : 75) : 0),
      ),
      porcentaje_retencion_islr: Number(
        terceroMatch?.porcentaje_retencion_islr
        ?? (clasificacion === 'retencion_islr' && pctRet > 0 ? pctRet : 0),
      ),
    },
    venta_asociada: ventaAsociada
      ? {
          id: ventaAsociada.id,
          periodo_fiscal: ventaAsociada.periodo_fiscal,
          fecha_emision: String(ventaAsociada.fecha_emision ?? '').slice(0, 10),
          numero_documento: ventaAsociada.numero_documento,
          numero_control: ventaAsociada.numero_control,
          tercero_id: ventaAsociada.tercero_id,
          tercero_nombre: ventaAsociada.tercero_nombre ?? '',
          tercero_rif: ventaAsociada.tercero_rif ?? '',
          tipo_documento: ventaAsociada.tipo_documento,
          documento_afectado: ventaAsociada.documento_afectado,
          estado: ventaAsociada.estado,
          descripcion: ventaAsociada.descripcion ?? '',
          tasa_bcv: ventaAsociada.tasa_bcv,
          monto_usd: ventaAsociada.monto_usd,
          ventas_exentas: Number(ventaAsociada.ventas_exentas ?? 0),
          base_imponible: Number(ventaAsociada.base_imponible ?? 0),
          porcentaje_iva: Number(ventaAsociada.porcentaje_iva ?? 16),
          monto_iva: Number(ventaAsociada.monto_iva ?? 0),
          total_ventas_con_iva: Number(ventaAsociada.total_ventas_con_iva ?? 0),
          iva_retenido: Number(ventaAsociada.iva_retenido ?? 0),
          numero_comprobante_retencion: ventaAsociada.numero_comprobante_retencion ?? '',
          fecha_comprobante_retencion: ventaAsociada.fecha_comprobante_retencion
            ? String(ventaAsociada.fecha_comprobante_retencion).slice(0, 10)
            : '',
          islr_retenido: Number(ventaAsociada.islr_retenido ?? 0),
          numero_comprobante_islr: ventaAsociada.numero_comprobante_islr ?? '',
        }
      : null,
    duplicado_existente: duplicadoExistente
      ? {
          id: duplicadoExistente.id,
          periodo_fiscal: duplicadoExistente.periodo_fiscal,
          fecha_emision: String(duplicadoExistente.fecha_emision ?? '').slice(0, 10),
          numero_documento: duplicadoExistente.numero_documento,
        }
      : null,
    alertas,
  };
}

// ── Handler HTTP principal ──────────────────────────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  try {
    await verificarAccesoFiscal(req);

    const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
    if (!groqKey) return json({ error: 'Falta configurar GROQ_API_KEY en Supabase.' }, 500);

    const body = await req.json().catch(() => null);
    const paginasRaw = Array.isArray(body?.paginas) ? body.paginas : [];
    if (paginasRaw.length === 0) {
      return json({ error: 'Envía al menos una página de PDF o imagen para analizar.' }, 400);
    }
    if (paginasRaw.length > MAX_PAGINAS) {
      return json({ error: `Máximo ${MAX_PAGINAS} páginas por lote. Sube los archivos en grupos más pequeños.` }, 400);
    }

    for (const p of paginasRaw) {
      const img = String(p?.imagen ?? '');
      if (!img.startsWith('data:image/')) {
        return json({ error: 'Cada página debe incluir una imagen válida (JPEG/PNG en data URL).' }, 400);
      }
      if (img.length > MAX_IMG_CHARS) {
        return json({ error: 'Una de las páginas supera el tamaño máximo permitido (4 MB). Intenta con menor resolución.' }, 400);
      }
    }

    // Cargar contexto real desde PostgreSQL en paralelo con el descubrimiento de modelos Groq
    const [modelos, [cfgRow], terceros, ventas, compras] = await Promise.all([
      obtenerModelosVisionGroq(groqKey),
      db()`select razon_social, rif, alicuota_iva_general, tasa_bcv_referencia from web_bonding.configuracion_fiscal limit 1`,
      db()`select id, rif, nombre_razon_social, tipo_tercero, direccion_fiscal, telefono, es_contribuyente_especial, porcentaje_retencion_iva, porcentaje_retencion_islr from web_bonding.terceros_fiscales order by nombre_razon_social asc`,
      db()`select v.*, t.nombre_razon_social as tercero_nombre, t.rif as tercero_rif from web_bonding.libro_ventas v left join web_bonding.terceros_fiscales t on t.id = v.tercero_id order by v.fecha_emision desc, v.numero_documento desc limit 200`,
      db()`select id, periodo_fiscal, fecha_emision, numero_documento, numero_control, tercero_id, total_compras_con_iva from web_bonding.libro_compras order by fecha_emision desc limit 200`,
    ]);

    const empresa = {
      razon_social: String(cfgRow?.razon_social ?? 'WEB BONDING, C.A.'),
      rif: String(cfgRow?.rif ?? 'J-50804362-6'),
      alicuota_iva_general: Number(cfgRow?.alicuota_iva_general ?? 16),
      tasa_bcv_referencia: Number(cfgRow?.tasa_bcv_referencia ?? 0),
    };

    const promptSistema = construirPromptSistema(empresa);

    // Analizar las páginas en paralelo (máximo 6 por lote)
    const resultados = await Promise.all(
      paginasRaw.map(async (p: { imagen: string; texto_pdf?: string; nombre_archivo?: string; pagina?: number }, idx: number) => {
        const meta = {
          nombre_archivo: String(p.nombre_archivo ?? `documento-${idx + 1}`),
          pagina: Number(p.pagina ?? idx + 1),
        };
        const res = await analizarPaginaConGroq(groqKey, modelos, promptSistema, {
          imagen: String(p.imagen),
          texto_pdf: String(p.texto_pdf ?? ''),
          nombre_archivo: meta.nombre_archivo,
          pagina: meta.pagina,
        });
        if (!res.ok) {
          return {
            ok: false,
            origen_archivo: meta.nombre_archivo,
            origen_pagina: meta.pagina,
            error: res.error,
          };
        }
        return {
          ok: true,
          modelo: res.modelo,
          ...postProcesarDocumento(res.datos, meta, empresa, terceros, ventas, compras),
        };
      }),
    );

    const exitosos = resultados.filter((r) => r.ok);
    if (exitosos.length === 0) {
      const primerError = (resultados[0] as { error?: string })?.error ?? 'No se pudo analizar el documento.';
      return json({ error: primerError }, 502);
    }

    // Enviar también un catálogo compacto de ventas recientes para selector manual en retenciones
    const ventasCatalogo = ventas.slice(0, 80).map((v) => ({
      id: v.id,
      periodo_fiscal: v.periodo_fiscal,
      fecha_emision: String(v.fecha_emision ?? '').slice(0, 10),
      numero_documento: v.numero_documento,
      numero_control: v.numero_control,
      tercero_id: v.tercero_id,
      tercero_nombre: v.tercero_nombre ?? '',
      tercero_rif: v.tercero_rif ?? '',
      tipo_documento: v.tipo_documento,
      documento_afectado: v.documento_afectado,
      estado: v.estado,
      descripcion: v.descripcion ?? '',
      tasa_bcv: v.tasa_bcv,
      monto_usd: v.monto_usd,
      ventas_exentas: Number(v.ventas_exentas ?? 0),
      base_imponible: Number(v.base_imponible ?? 0),
      porcentaje_iva: Number(v.porcentaje_iva ?? 16),
      monto_iva: Number(v.monto_iva ?? 0),
      total_ventas_con_iva: Number(v.total_ventas_con_iva ?? 0),
      iva_retenido: Number(v.iva_retenido ?? 0),
      numero_comprobante_retencion: v.numero_comprobante_retencion ?? '',
      fecha_comprobante_retencion: v.fecha_comprobante_retencion
        ? String(v.fecha_comprobante_retencion).slice(0, 10)
        : '',
      islr_retenido: Number(v.islr_retenido ?? 0),
      numero_comprobante_islr: v.numero_comprobante_islr ?? '',
    }));

    return json({
      ok: true,
      modelo: (exitosos[0] as { modelo?: string })?.modelo ?? modelos[0],
      empresa,
      documentos: resultados,
      ventas_catalogo: ventasCatalogo,
    });
  } catch (e) {
    const err = e as { estado?: number; mensaje?: string; message?: string };
    if (err?.estado) return json({ error: err.mensaje || 'Error de solicitud' }, err.estado);
    console.error('fiscal-ia error:', e);
    return json({ error: err?.message || 'Error interno al analizar el documento fiscal.' }, 500);
  }
});
