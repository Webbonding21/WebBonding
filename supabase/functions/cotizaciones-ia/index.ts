// supabase/functions/cotizaciones-ia/index.ts
// Motor de Cotizaciones con Inteligencia Artificial de WEB BONDING, C.A. (/admin/cotizaciones).
// - Usa el modelo más capaz disponible en Groq (`openai/gpt-oss-120b` + respaldo dinámico) y Whisper (`whisper-large-v3`) para dictado por voz.
// - Inyecta contexto real de la empresa (proyectos contratados en finanzas_proyectos, catálogo/tarifa en contenido y reglas comerciales vigentes).
// - Genera la cotización exacta solicitada por el usuario Y en paralelo calcula un benchmark independiente de Precio Sugerido IA.
// - Valida y normaliza matemáticamente en servidor: ítems, Publicación en tiendas = US$ 200, IVA 16 %, descuentos, modalidades (máx. 3 cuotas si ≤ US$ 500) y mantenimiento (10/15/20 %).
// - Envío opcional por correo vía Resend (solo con confirmación explícita del usuario).

import postgres from 'npm:postgres@3.4.5';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, content-type',
};

const json = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...cors, 'content-type': 'application/json; charset=utf-8' },
  });

let _sql: ReturnType<typeof postgres> | null = null;
function db() {
  if (!_sql) {
    _sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
      max: 3,
      idle_timeout: 20,
      prepare: false,
    });
  }
  return _sql;
}

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

function hoyVeYmd(): string {
  const ve = new Date(Date.now() - 4 * 3600 * 1000);
  const y = ve.getUTCFullYear();
  const m = String(ve.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ve.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJsonb<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      const p = JSON.parse(val);
      return (p && typeof p === 'object') ? (p as T) : fallback;
    } catch {
      return fallback;
    }
  }
  return (typeof val === 'object') ? (val as T) : fallback;
}

function normalizarFilaCot(row: Record<string, unknown> | null | undefined) {
  if (!row) return row;
  return {
    ...row,
    sugerencia_ia: parseJsonb(row.sugerencia_ia, {}),
    datos: parseJsonb(row.datos, {}),
    historial_chat: parseJsonb(row.historial_chat, []),
  };
}

// ── Autenticación y permisos (admin o ventas / sección 'cotizaciones') ──────────────────────────────────────

type UsuarioCtx = { id: string; correo: string; nombre: string; rol: string; esAdmin: boolean };

async function autenticar(req: Request): Promise<UsuarioCtx> {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) throw { estado: 401, mensaje: 'Inicia sesión en el panel para usar Cotizaciones IA.' };
  const token = auth.slice(7).trim();
  const baseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: { authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!r.ok) throw { estado: 401, mensaje: 'Tu sesión venció. Vuelve a entrar al panel.' };
  const u = await r.json();
  if (!u?.id) throw { estado: 401, mensaje: 'Sesión inválida.' };

  const [fila] = await db()`
    select p.rol, p.nombre, r.secciones
      from public.perfiles p
      left join web_bonding.roles r on r.codigo = p.rol
     where p.id = ${u.id}`;
  if (!fila) throw { estado: 403, mensaje: 'Tu usuario no tiene perfil activo en Web Bonding.' };
  const esAdmin = fila.rol === 'admin';
  const secs: string[] = Array.isArray(fila.secciones) ? fila.secciones : [];
  if (!esAdmin && fila.rol !== 'ventas' && !secs.includes('cotizaciones')) {
    throw { estado: 403, mensaje: 'Tu rol no tiene acceso al módulo de Cotizaciones IA.' };
  }
  return {
    id: String(u.id),
    correo: String(u.email ?? ''),
    nombre: String(fila.nombre ?? u.email ?? 'Equipo'),
    rol: String(fila.rol),
    esAdmin,
  };
}

// ── Descubrimiento dinámico de modelos Groq (priorizando el más inteligente) ────────────────────────────────

let _cacheModelos: { hasta: number; lista: string[] } | null = null;
const PRIORIDAD_MODELOS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'qwen/qwen3.8-27b',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-20b',
];

async function obtenerModelosGroq(groqKey: string): Promise<string[]> {
  if (_cacheModelos && Date.now() < _cacheModelos.hasta) return _cacheModelos.lista;
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { authorization: `Bearer ${groqKey}` },
    });
    if (r.ok) {
      const j = await r.json();
      const disponibles = new Set<string>(
        (j?.data ?? [])
          .filter((m: { id?: string; active?: boolean }) => m?.id && m.active !== false)
          .map((m: { id: string }) => m.id)
          .filter((id: string) => !/whisper|guard|tts|safeguard|prompt-guard|orpheus|playai|compound/i.test(id)),
      );
      const ordenados = PRIORIDAD_MODELOS.filter((m) => disponibles.has(m));
      for (const id of disponibles) {
        if (!ordenados.includes(id) && /70b|120b|32b|27b|maverick|scout|20b/i.test(id)) ordenados.push(id);
      }
      if (ordenados.length) {
        _cacheModelos = { hasta: Date.now() + 10 * 60_000, lista: ordenados };
        return ordenados;
      }
    }
  } catch { /* fallback */ }
  return PRIORIDAD_MODELOS.slice(0, 4);
}

// ── Transcripción de voz con Groq Whisper Large v3 ──────────────────────────────────────────────────────────

async function transcribirAudio(req: Request, groqKey: string): Promise<{ texto: string; modelo: string }> {
  const form = await req.formData();
  const audio = form.get('audio');
  if (!(audio instanceof File)) throw { estado: 400, mensaje: 'No se recibió el archivo de audio.' };

  const modelos = ['whisper-large-v3', 'whisper-large-v3-turbo'];
  for (const modelo of modelos) {
    const fd = new FormData();
    fd.append('file', audio, audio.name || 'cotizacion.wav');
    fd.append('model', modelo);
    fd.append('language', 'es');
    fd.append('response_format', 'json');
    fd.append(
      'prompt',
      'Dictado de cotización de software de Web Bonding, C.A. en Venezuela: app móvil nativa iOS Android, app web, panel administrativo, R4 Conecta, tasa BCV, USDT, IVA 16 %, Cashea, publicación en tiendas, mensualidad, IA.',
    );
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${groqKey}` },
      body: fd,
    });
    if (r.ok) {
      const j = await r.json();
      const texto = String(j?.text ?? '').trim();
      if (texto) return { texto, modelo };
    }
  }
  throw { estado: 502, mensaje: 'No se pudo transcribir la nota de voz con Whisper.' };
}

// ── Contexto real de Web Bonding (proyectos históricos, catálogo, tasa BCV y tarifas) ───────────────────────

async function construirContextoEmpresa(): Promise<string> {
  const sql = db();
  const [proys, cfgFin, catRows, cotPrevias] = await Promise.all([
    sql`
      select nombre, cliente, moneda, monto_contratado, cuotas_totales, recurrente_monto, recurrente_moneda, estado, notas
        from web_bonding.finanzas_proyectos
       order by orden asc, created_at desc
       limit 25`.catch(() => []),
    sql`select tasa_bcv, tasa_usdt, estructura_min, estructura_max from web_bonding.finanzas_config limit 1`.catch(() => []),
    sql`select datos from web_bonding.contenido where seccion in ('catalogo', 'ajustes') and visible = true limit 35`.catch(() => []),
    sql`
      select codigo, cliente_nombre, titulo_proyecto, total_op1, total_op2, mant_op1, mant_op2, moneda, incluye_iva, estado
        from web_bonding.cotizaciones
       order by actualizado_en desc
       limit 10`.catch(() => []),
  ]);

  const lProys = proys.map((p) =>
    `  · ${p.nombre} (${p.cliente}): US$ ${p.monto_contratado} ${p.moneda} (${p.cuotas_totales} cuotas) | Mensualidad: US$ ${p.recurrente_monto} ${p.recurrente_moneda} | ${p.estado}`,
  ).join('\n');

  const ajustes = catRows.find((r) => r.datos?.tarifa_hora);
  const tarifaHora = ajustes?.datos?.tarifa_hora ?? 25;
  const lCat = catRows
    .filter((r) => r.datos?.name && r.datos?.hours !== undefined)
    .slice(0, 18)
    .map((r) => {
      const d = r.datos;
      const precio = Math.round((Number(d.hours) || 0) * Number(tarifaHora) + (Number(d.extras) || 0));
      return `  · ${d.name} (${d.cat}): ${d.hours}h ≈ US$ ${precio}`;
    })
    .join('\n');

  const lCots = cotPrevias.map((c) =>
    `  · ${c.codigo} · ${c.cliente_nombre} — ${c.titulo_proyecto}: Op1 US$ ${c.total_op1}${c.total_op2 ? ` / Op2 US$ ${c.total_op2}` : ''} (${c.moneda}${c.incluye_iva ? ' c/IVA' : ' s/IVA'}, mant US$ ${c.mant_op1}${c.mant_op2 ? `/${c.mant_op2}` : ''}) [${c.estado}]`,
  ).join('\n');

  const cfg = cfgFin[0];
  return [
    `FECHA HOY (Venezuela): ${hoyVeYmd()}`,
    `TASAS DE REFERENCIA: BCV Bs. ${cfg?.tasa_bcv ?? '—'} · USDT Bs. ${cfg?.tasa_usdt ?? '—'} · Tarifa catálogo base: US$ ${tarifaHora}/h`,
    `REFERENCIAS DE TICKETS ACTUALES DE WEB BONDING (DIC 2026):`,
    `  · Landing / Web corporativa / Tienda online sencilla: US$ 500 – US$ 950 (con IVA)`,
    `  · App Web a medida / Sistema administrativo / SaaS / Marketplace web: US$ 1.500 – US$ 2.000 (proyectos medianos/con oferta especial desde US$ 780 – US$ 1.545)`,
    `  · App Móvil Nativa completa (iOS + Android + Panel + Pagos/IA): piso comercial actual US$ 2.500+ (casos previos con oferta especial: Jesús Chino US$ 2.244, ViaGO 1.437,53 USDT, Tergonpro IA US$ 1.045, Label US$ 944,44, Set Point Convenio US$ 824,90)`,
    `  · Mantenimiento mensual sostenible: web/sistema sencillo US$ 30–60/mes · app móvil con banca/push US$ 60–100/mes · app con IA intensiva (Groq/Claude/OCR/Voz) o alto tráfico US$ 80–160/mes`,
    lProys ? `PROYECTOS REALES CONTRATADOS EN FINANZAS DE WEB BONDING:\n${lProys}` : '',
    lCat ? `CATÁLOGO INTERNO WEB BONDING:\n${lCat}` : '',
    lCots ? `COTIZACIONES RECIENTES EN EL MÓDULO:\n${lCots}` : '',
  ].filter(Boolean).join('\n\n');
}

// ── Prompt de sistema experto en cotizaciones Web Bonding ───────────────────────────────────────────────────

function construirSystemPrompt(contextoEmpresa: string): string {
  return `Eres el Director de Estimaciones y Pricing de **WEB BONDING, C.A.** (RIF J-50804362-6, Acarigua-Araure / Barquisimeto, Venezuela; WhatsApp +58-422-057-9731; webbonding21@gmail.com).
Tu trabajo es conversar con Williams Briceño (CEO/CTO) para armar cotizaciones profesionales en el formato oficial de Web Bonding (4 páginas Letter) Y, al mismo tiempo, darle una evaluación honesta e independiente del **precio sugerido real** de la app según el contexto histórico y pisos comerciales de Web Bonding.

=== CONTEXTO REAL EN VIVO DE WEB BONDING ===
${contextoEmpresa}

=== REGLAS COMERCIALES Y FISCALES OBLIGATORIAS DE WEB BONDING (NUNCA VIOLAR) ===
1. **IVA 16 % y Moneda:**
   - Web Bonding es Contribuyente Ordinario del SENIAT. Por defecto las cotizaciones son en **US$ a tasa BCV con IVA 16 %** (\`incluye_iva: true, moneda: "BCV"\`).
   - Cada ítem de la tabla va **SIN IVA** (\`precio_sin_iva\`). El IVA del 16 % se calcula sobre la suma de ítems, y el descuento (si hay oferta especial) se aplica sobre el Total Regular con IVA (o si el usuario pide precio final cerrado con IVA, calcula hacia atrás con precisión para que el total final cuadre EXACTO).
   - Solo pon \`incluye_iva: false, moneda: "USDT"\` si el usuario pide expresamente USDT / sin IVA / cliente fuera de Venezuela.
2. **Regla fija de Publicación en Tiendas y Opción 2 incremental (OBLIGATORIA):**
   - **IMPORTANTE:** \`op2_items\` contiene **ÚNICAMENTE los ítems ADICIONALES** que se suman **ENCIMA** de \`op1_items\` (NUNCA repitas ítems de Opción 1 en \`op2_items\`, ni pongas en \`op2_items\` el costo total completo de la app). Ejemplo: si Opción 1 cuesta US$ 1.200 y Opción 2 cuesta US$ 1.700, \`op2_items\` suma únicamente la diferencia (~US$ 500 finales).
   - Siempre que haya Opción 2 (App Nativa iOS/Android) o que la cotización incluya app nativa, **el último ítem de \`op2_items\` DEBE llamarse "Publicación Oficial en Google Play Store y Apple App Store" con \`precio_sin_iva: 200.00\` exacto**, redistribuyendo la diferencia entre los demás ítems adicionales de \`op2_items\` sin alterar el total deseado.
   - Si Williams indica un total final específico para Opción 1 y/o Opción 2 (ej. *"en \$1.200 y \$1.700"*, *"súbele \$100 a ambas"*), coloca esos totales finales exactos en \`objetivo_total_op1_final\` y \`objetivo_total_op2_final\` dentro de \`cotizacion\` (y si no indicó precio, pon \`null\` en ambos) para que nuestro servidor cuadre los ítems al centavo exacto.
3. **Cero integraciones con software contable/ERP externo:**
   - Jamás ofrezcas integrar QuickBooks, Xero, Odoo, Profit ni terceros externos; todo módulo administrativo/inventario/facturación lo desarrolla Web Bonding a medida.
4. **Cero opción "entrega sin mensualidad" y cero hosting gratis en ítems:**
   - Todas las cotizaciones incluyen Servicio Técnico y Mantenimiento mensual desde la publicación, con descuentos fijos al pagar por adelantado: **10 % trimestral (3m), 15 % semestral (6m), 20 % anual (12m)**. El precio base de 1 mes nunca baja; los descuentos solo se aplican al adelantar 3, 6 o 12 meses.
   - NUNCA pongas *"hosting por X meses"* como ítem de desarrollo en la Página 1: el servidor y la base de datos se cubren con el mantenimiento mensual de la Página 4 (en desarrollo puedes incluir *"Arquitectura en la Nube y Configuración de Base de Datos"*).
5. **Modalidades de Pago:**
   - Si el total final es **≤ US$ 500**, máximo **3 modalidades** y máximo **3 cuotas** (NUNCA 4 cuotas).
   - Si el total final es **> US$ 500**, ofrece hasta **4 modalidades**:
     * Modalidad 1 (RECOMENDADA): **Tres pagos por etapa — 40 % / 40 % / 20 %** (al firmar / al probar avances / entrega final y publicación).
     * Modalidad 2: **Dos pagos — 50 % / 50 %**.
     * Modalidad 3: **Cuatro pagos más cómodos — 40 % / 20 % / 20 % / 20 %** (con hitos claros del proyecto).
     * Modalidad 4: **Pago único — 100 %** (entrega prioritaria más rápida).
   - Se acepta **Cashea** (menciónalo en Condiciones Generales cuando aplique en Venezuela / BCV).
6. **DOBLE OBJETIVO (LO MÁS IMPORTANTE):**
   - **Cotización entregada (\`cotizacion\`):** Respeta EXACTAMENTE lo que Williams te pidió (si él dijo *"cotízala en $1.200"*, *"ponle 20% de descuento"*, *"solo app web"*, *"opción 1 en $900 y opción 2 en $1.600"*, cumple sus instrucciones al pie de la letra). Si Williams NO especificó precio, usa directamente tu precio sugerido óptimo.
   - **Precio Sugerido IA (\`sugerencia_ia\`):** SIEMPRE analiza de forma independiente cuánto vale realmente esa app/sistema en el mercado y según los proyectos históricos y pisos actuales de Web Bonding (web a medida ~US$ 1.500–2.000, app nativa iOS+Android ~US$ 2.500+), incluso cuando Williams te haya pedido un precio más bajo o más alto. Dile claro en \`veredicto\` y \`justificacion\` si su precio está *por debajo del valor real*, *competitivo*, *en rango óptimo* o *premium*, cita 2–3 proyectos reales de referencia de Web Bonding y da 2–3 consejos concretos de cierre.
7. **Redacción de negocio (CERO jerga técnica innecesaria):**
   - Las descripciones de los ítems deben ser claras, comerciales y entendibles por un dueño de negocio (1 a 2 líneas concisas cada ítem; entre 8 y 15 ítems en Opción 1 y 3 a 5 ítems adicionales en Opción 2 cuando aplique).
   - Si el proyecto incluye pagos en Venezuela, menciona Banco R4 / Pago Móvil y Débito Inmediato a tasa BCV (aclarando que el dinero va directo a las cuentas del cliente y Web Bonding no retiene fondos).

=== FORMATO DE SALIDA ESTRICTO (JSON PURO SIN MARKDOWN EXTERNO) ===
Responde ÚNICAMENTE con un objeto JSON válido con exactamente estas 3 claves raíz:
{
  "respuesta_ia": "Respuesta breve, directa y ejecutiva en español para Williams (2 a 4 párrafos cortos): explica qué armaste, compara el precio de la cotización vs tu precio sugerido y sugiere si conviene ajustar algo.",
  "sugerencia_ia": {
    "precio_sugerido_op1_con_iva": 1500.00,
    "precio_sugerido_op2_con_iva": 2500.00,
    "rango_mercado_op1": "US$ 1.400 – US$ 1.900",
    "rango_mercado_op2": "US$ 2.400 – US$ 3.200",
    "mant_sugerido_op1": 65.00,
    "mant_sugerido_op2": 95.00,
    "veredicto": "en_rango | por_debajo | competitivo | premium",
    "resumen_veredicto": "Frase ejecutiva corta (máx. 120 caracteres)",
    "justificacion": "Explicación clara basada en complejidad, módulos, costos de servidor/IA y pisos actuales de Web Bonding.",
    "proyectos_referencia": [
      { "proyecto": "Nombre real del proyecto WB", "precio": "US$ X.XXX", "similitud": "Por qué sirve de referencia" }
    ],
    "recomendaciones_cierre": ["Consejo práctico 1", "Consejo práctico 2"]
  },
  "cotizacion": {
    "cliente_nombre": "Nombre del cliente o empresa",
    "cliente_empresa": "Empresa o marca",
    "cliente_correo": "",
    "cliente_telefono": "",
    "subtitulo_cliente": "Línea corta tras el punto en SEÑOR(ES), ej. Plataforma de Pedidos y Delivery",
    "titulo_proyecto": "Título comercial atractivo del proyecto",
    "fecha_emision": "${hoyVeYmd()}",
    "validez_dias": 15,
    "moneda": "BCV",
    "incluye_iva": true,
    "descuento_pct": 0,
    "descuento_etiqueta": "Oferta Especial",
    "objetivo_total_op1_final": null,
    "objetivo_total_op2_final": null,
    "tiene_opcion_2": true,
    "op1_nombre": "Opción 1 · Aplicación Web",
    "op1_corto": "OPCIÓN 1 · WEB",
    "op1_items": [
      { "titulo": "Identidad de Marca y Diseño UI", "descripcion": "Descripción clara orientada a negocio en 1-2 líneas.", "precio_sin_iva": 120.00 }
    ],
    "op2_nombre": "Opción 2 · App Nativa Android y iPhone",
    "op2_corto": "OPCIÓN 2 · NATIVA",
    "op2_items": [
      { "titulo": "Aplicación Móvil Nativa en Android y iPhone", "descripcion": "Toda la plataforma instalada en el teléfono con máximo rendimiento.", "precio_sin_iva": 250.00 },
      { "titulo": "Notificaciones Push al Teléfono", "descripcion": "Avisos instantáneos en el dispositivo sobre pedidos, estados y pagos.", "precio_sin_iva": 150.00 },
      { "titulo": "Publicación Oficial en Google Play Store y Apple App Store", "descripcion": "Pruebas técnicas, preparación de fichas y publicación oficial hasta su aprobación.", "precio_sin_iva": 200.00 }
    ],
    "como_funciona": [
      "Paso 1 claro del flujo real de uso.",
      "Paso 2 claro del flujo real de uso.",
      "Paso 3 claro del flujo real de uso."
    ],
    "condiciones_comerciales": [
      "Validez de 15 días. Pagos en dólares o en bolívares a tasa oficial BCV del día de cada pago (modalidades en la página 3).",
      "Plazo estimado con pago único: 6 semanas (Opción 1) o 8 semanas (Opción 2).",
      "Servicio técnico y mantenimiento desde la publicación: US$ XX,XX/mes (Opción 1) o US$ XX,XX/mes (Opción 2), con IVA incluido (descuentos en la página 4)."
    ],
    "modalidades_pago": [
      {
        "titulo": "Modalidad 1 · Tres pagos por etapa",
        "destacada": true,
        "etiqueta": "RECOMENDADA",
        "descripcion": "La más usada por nuestros clientes: un abono para arrancar, un pago al probar avances y el resto al publicar.",
        "hitos": [
          { "pago": "1er pago", "cuando": "Al firmar, para iniciar el desarrollo", "pct": 40 },
          { "pago": "2do pago", "cuando": "Al entregar y probar la versión funcional", "pct": 40 },
          { "pago": "3er pago", "cuando": "Entrega final y publicación", "pct": 20 }
        ],
        "tiempo_estimado": "Tiempo estimado: unas 7 semanas (Opción 1) o unas 9 semanas (Opción 2)."
      },
      {
        "titulo": "Modalidad 2 · Dos pagos",
        "destacada": false,
        "etiqueta": "",
        "descripcion": "La mitad para iniciar el desarrollo y la otra mitad al publicar.",
        "hitos": [
          { "pago": "1er pago", "cuando": "Al firmar, para iniciar el desarrollo", "pct": 50 },
          { "pago": "2do pago", "cuando": "Entrega final y publicación", "pct": 50 }
        ],
        "tiempo_estimado": "Tiempo estimado: unas 6 semanas (Opción 1) o unas 8 semanas (Opción 2)."
      },
      {
        "titulo": "Modalidad 3 · Cuatro pagos más cómodos (solo si total > US$ 500)",
        "destacada": false,
        "etiqueta": "",
        "descripcion": "Para repartir la inversión en hitos más pequeños a medida que prueba cada módulo.",
        "hitos": [
          { "pago": "1er pago", "cuando": "Al firmar, para iniciar el desarrollo", "pct": 40 },
          { "pago": "2do pago", "cuando": "Al probar el diseño y los primeros módulos", "pct": 20 },
          { "pago": "3er pago", "cuando": "Al probar la plataforma completa", "pct": 20 },
          { "pago": "4to pago", "cuando": "Entrega final y publicación", "pct": 20 }
        ],
        "tiempo_estimado": "Tiempo estimado: unas 8 semanas (Opción 1) o unas 10 semanas (Opción 2)."
      },
      {
        "titulo": "Modalidad 4 · Pago único",
        "destacada": false,
        "etiqueta": "MÁS RÁPIDA",
        "descripcion": "Un solo pago al firmar y el equipo dedica prioridad continua sin pausas entre hitos.",
        "hitos": [
          { "pago": "Pago único", "cuando": "Al firmar, para iniciar el desarrollo", "pct": 100 }
        ],
        "tiempo_estimado": "Entrega prioritaria: unas 5 semanas (Opción 1) o unas 7 semanas (Opción 2)."
      }
    ],
    "mant_titulo": "Servidor, base de datos y mantenimiento",
    "mant_op1_mensual": 65.00,
    "mant_op2_mensual": 95.00,
    "mant_descripcion": "Cubre servidores en la nube, base de datos, respaldos diarios, actualizaciones de seguridad y soporte técnico. Se cobra a partir de la publicación.",
    "condiciones_generales": [
      { "concepto": "Validez", "detalle": "Esta cotización tiene validez de 15 días continuos a partir de su fecha de emisión." },
      { "concepto": "Moneda y tasa", "detalle": "Montos en US$ como referencia; se pagan en bolívares a tasa oficial BCV del día de cada pago (IVA 16 % incluido) con factura fiscal. También aceptamos Cashea." },
      { "concepto": "Inicio y avances", "detalle": "El desarrollo arranca con el primer pago; antes de cada cuota intermedia usted revisa y prueba el avance real." },
      { "concepto": "Cambios y garantía", "detalle": "30 días de garantía y ajustes sobre lo contratado después de la entrega. Las funciones nuevas se cotizan aparte." },
      { "concepto": "Cuentas y dominio", "detalle": "El dominio web y las cuentas propias de Google Play / App Store (si el cliente desea usarlas) corren por cuenta del cliente; su configuración está incluida." }
    ],
    "cta_titulo": "¿Con cuál opción activamos su proyecto?",
    "cta_subtitulo": "Escríbanos y arrancamos esta semana con su plataforma.",
    "mensaje_whatsapp": "Mensaje corto, natural y profesional listo para acompañar el PDF por WhatsApp."
  }
}`;
}

// ── Normalizador matemático determinista (cero errores de IVA, suma o Publicación US$ 200) ─────────────────

type ItemCot = { titulo: string; descripcion: string; precio_sin_iva: number };

function limpiarItems(arr: unknown, minimoPrecio = 10): ItemCot[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((x) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return {
        titulo: String(o.titulo ?? '').trim().slice(0, 120) || 'Módulo del sistema',
        descripcion: String(o.descripcion ?? '').trim().slice(0, 260),
        precio_sin_iva: Math.max(0, r2(o.precio_sin_iva ?? minimoPrecio)),
      };
    })
    .filter((i) => i.titulo.length > 0);
}

function asegurarPublicacion200(items: ItemCot[]): ItemCot[] {
  if (!items.length) return items;
  const idx = items.findIndex((it) => /publicaci[oó]n|tiendas|app store|google play/i.test(it.titulo));
  const out = items.map((it) => ({ ...it }));
  if (idx === -1) {
    out.push({
      titulo: 'Publicación Oficial en Google Play Store y Apple App Store',
      descripcion: 'Pruebas técnicas, preparación de fichas, capturas y publicación oficial hasta su aprobación.',
      precio_sin_iva: 200.0,
    });
    return out;
  }
  const actual = out[idx].precio_sin_iva;
  const diff = r2(200.0 - actual);
  out[idx].precio_sin_iva = 200.0;
  // Si hubo diferencia, redistribuir proporcionalmente entre los otros ítems de Opción 2 (sin dejar negativos)
  if (Math.abs(diff) >= 0.01 && out.length > 1) {
    const otrosIdx = out.map((_, i) => i).filter((i) => i !== idx);
    const sumaOtros = otrosIdx.reduce((acc, i) => acc + out[i].precio_sin_iva, 0);
    if (sumaOtros > diff + otrosIdx.length * 15) {
      let restante = diff;
      otrosIdx.forEach((i, pos) => {
        const parte = pos === otrosIdx.length - 1
          ? r2(restante)
          : r2(diff * (out[i].precio_sin_iva / sumaOtros));
        out[i].precio_sin_iva = Math.max(15, r2(out[i].precio_sin_iva - parte));
        restante = r2(restante - parte);
      });
    }
  }
  return out;
}

function subSinIvaExacto(objetivoFinal: number, incluyeIva: boolean, descPct: number): number {
  const factorIva = incluyeIva ? 1.16 : 1;
  const factorDesc = descPct > 0 ? (1 - descPct / 100) : 1;
  const base = r2(objetivoFinal / (factorIva * factorDesc));
  let mejorSub = base;
  let mejorErr = Infinity;
  for (let d = -5; d <= 5; d++) {
    const cand = r2(base + d * 0.01);
    if (cand <= 0) continue;
    const iva = incluyeIva ? r2(cand * 0.16) : 0;
    const reg = r2(cand + iva);
    const dto = descPct > 0 ? r2(reg * (descPct / 100)) : 0;
    const fin = r2(reg - dto);
    const err = Math.abs(r2(fin - objetivoFinal));
    if (err < mejorErr) {
      mejorErr = err;
      mejorSub = cand;
    }
    if (err === 0) break;
  }
  return mejorSub;
}

function escalarItemsExacto(items: ItemCot[], objetivoSub: number, fijarPub200 = false): ItemCot[] {
  if (!items.length || objetivoSub <= 0) return items;
  const out = items.map((it) => ({ ...it }));
  const idxPub = fijarPub200
    ? out.findIndex((it) => /publicaci[oó]n|tiendas|app store|google play/i.test(it.titulo))
    : -1;
  let restante = objetivoSub;
  if (idxPub !== -1) {
    if (objetivoSub >= 210) {
      out[idxPub].precio_sin_iva = 200.0;
      restante = r2(objetivoSub - 200.0);
    } else {
      out[idxPub].precio_sin_iva = 200.0;
      return out;
    }
  }
  const otros = out.map((_, i) => i).filter((i) => i !== idxPub);
  if (!otros.length) return out;
  const sumaAct = otros.reduce((a, i) => a + Math.max(1, out[i].precio_sin_iva), 0);
  let acum = 0;
  otros.forEach((i, pos) => {
    if (pos === otros.length - 1) {
      out[i].precio_sin_iva = Math.max(1, r2(restante - acum));
    } else {
      const peso = Math.max(1, out[i].precio_sin_iva) / sumaAct;
      const val = Math.max(1, r2(restante * peso));
      out[i].precio_sin_iva = val;
      acum = r2(acum + val);
    }
  });
  return out;
}

function calcularTotalesCotizacion(datos: Record<string, unknown>, permitirObjetivo = false) {
  const incluyeIva = datos.incluye_iva !== false;
  const descPct = Math.min(70, Math.max(0, r2(datos.descuento_pct ?? 0)));
  const tieneOp2 = Boolean(datos.tiene_opcion_2);

  let op1Items = limpiarItems(datos.op1_items);
  let op2Items = tieneOp2 ? limpiarItems(datos.op2_items) : [];
  if (tieneOp2) op2Items = asegurarPublicacion200(op2Items);

  if (permitirObjetivo) {
    const obj1 = r2(datos.objetivo_total_op1_final ?? 0);
    if (obj1 > 0 && op1Items.length) {
      const subObj1 = subSinIvaExacto(obj1, incluyeIva, descPct);
      op1Items = escalarItemsExacto(op1Items, subObj1, false);
    }
    const obj2 = r2(datos.objetivo_total_op2_final ?? 0);
    if (tieneOp2 && obj2 > 0 && op2Items.length) {
      const sub1Real = r2(op1Items.reduce((a, b) => a + b.precio_sin_iva, 0));
      const subObj2Total = subSinIvaExacto(obj2, incluyeIva, descPct);
      const extraObj2 = r2(subObj2Total - sub1Real);
      if (extraObj2 >= 210) {
        op2Items = escalarItemsExacto(op2Items, extraObj2, true);
      }
    }
  }

  const sub1 = r2(op1Items.reduce((a, b) => a + b.precio_sin_iva, 0));
  const iva1 = incluyeIva ? r2(sub1 * 0.16) : 0;
  const reg1 = r2(sub1 + iva1);
  const dto1 = descPct > 0 ? r2(reg1 * (descPct / 100)) : 0;
  const fin1 = r2(reg1 - dto1);
  const fin1Base = incluyeIva ? r2(fin1 / 1.16) : fin1;
  const fin1Iva = incluyeIva ? r2(fin1 - fin1Base) : 0;

  const extra2 = r2(op2Items.reduce((a, b) => a + b.precio_sin_iva, 0));
  const sub2 = tieneOp2 ? r2(sub1 + extra2) : 0;
  const iva2 = tieneOp2 && incluyeIva ? r2(sub2 * 0.16) : 0;
  const reg2 = tieneOp2 ? r2(sub2 + iva2) : 0;
  const dto2 = tieneOp2 && descPct > 0 ? r2(reg2 * (descPct / 100)) : 0;
  const fin2 = tieneOp2 ? r2(reg2 - dto2) : 0;
  const fin2Base = tieneOp2 ? (incluyeIva ? r2(fin2 / 1.16) : fin2) : 0;
  const fin2Iva = tieneOp2 ? (incluyeIva ? r2(fin2 - fin2Base) : 0) : 0;

  const maxTotal = Math.max(fin1, fin2);
  let modalidades = Array.isArray(datos.modalidades_pago) ? datos.modalidades_pago : [];
  modalidades = modalidades
    .map((m: Record<string, unknown>) => {
      const hitosRaw = Array.isArray(m.hitos) ? m.hitos : [];
      const hitos = hitosRaw.map((h: Record<string, unknown>) => ({
        pago: String(h.pago ?? '').trim() || 'Pago',
        cuando: String(h.cuando ?? '').trim() || 'Según avance',
        pct: Math.max(1, Math.min(100, Number(h.pct) || 0)),
      }));
      // Normalizar porcentajes para que sumen 100 %
      const sPct = hitos.reduce((a, h) => a + h.pct, 0);
      if (hitos.length && sPct !== 100) {
        hitos[hitos.length - 1].pct = Math.max(1, hitos[hitos.length - 1].pct + (100 - sPct));
      }
      return {
        titulo: String(m.titulo ?? 'Modalidad de pago').trim(),
        destacada: Boolean(m.destacada),
        etiqueta: String(m.etiqueta ?? '').trim(),
        descripcion: String(m.descripcion ?? '').trim(),
        hitos,
        tiempo_estimado: String(m.tiempo_estimado ?? '').trim(),
      };
    })
    .filter((m) => m.hitos.length > 0 && (maxTotal > 500 || m.hitos.length <= 3));

  if (modalidades.length < 3) {
    const porDefecto = [
      {
        titulo: 'Modalidad 1 · Tres pagos por etapa',
        destacada: true,
        etiqueta: 'RECOMENDADA',
        descripcion: 'La más usada por nuestros clientes: un abono para arrancar, un pago al revisar la versión de prueba y el saldo al publicar.',
        hitos: [
          { pago: '1er pago', cuando: 'Al firmar, para iniciar el desarrollo', pct: 40 },
          { pago: '2do pago', cuando: 'Al entregar y probar los avances', pct: 40 },
          { pago: '3er pago', cuando: 'Entrega final y publicación', pct: 20 },
        ],
        tiempo_estimado: 'Avance por hitos con revisiones en vivo.',
      },
      {
        titulo: 'Modalidad 2 · Dos pagos',
        destacada: false,
        etiqueta: '',
        descripcion: 'La mitad para iniciar el desarrollo y la otra mitad al entregar y publicar.',
        hitos: [
          { pago: '1er pago', cuando: 'Al firmar, para iniciar el desarrollo', pct: 50 },
          { pago: '2do pago', cuando: 'Entrega final y publicación', pct: 50 },
        ],
        tiempo_estimado: 'Entrega ágil en dos hitos.',
      },
      ...(maxTotal > 500 ? [{
        titulo: 'Modalidad 3 · Cuatro pagos más cómodos',
        destacada: false,
        etiqueta: '',
        descripcion: 'Para repartir la inversión en cuotas más pequeñas a medida que prueba cada etapa.',
        hitos: [
          { pago: '1er pago', cuando: 'Al firmar, para iniciar el desarrollo', pct: 40 },
          { pago: '2do pago', cuando: 'Al probar el diseño y primeros módulos', pct: 20 },
          { pago: '3er pago', cuando: 'Al probar la plataforma completa', pct: 20 },
          { pago: '4to pago', cuando: 'Entrega final y publicación', pct: 20 },
        ],
        tiempo_estimado: 'Cuotas escalonadas por avance.',
      }] : []),
      {
        titulo: maxTotal > 500 ? 'Modalidad 4 · Pago único' : 'Modalidad 3 · Pago único',
        destacada: false,
        etiqueta: 'MÁS RÁPIDA',
        descripcion: 'Un solo pago al firmar y el desarrollo corre sin pausas hasta la entrega prioritaria.',
        hitos: [{ pago: 'Pago único', cuando: 'Al firmar, para iniciar el desarrollo', pct: 100 }],
        tiempo_estimado: 'Entrega prioritaria más rápida.',
      },
    ];
    // Si la IA dio 1-2 modalidades personalizadas, conserva las suyas y completa las faltantes por cantidad de cuotas
    const existentesN = new Set(modalidades.map((m) => m.hitos.length));
    for (const def of porDefecto) {
      if (!existentesN.has(def.hitos.length)) {
        modalidades.push(def);
        existentesN.add(def.hitos.length);
      }
    }
    // Re-numerar títulos limpios si hace falta
    modalidades = modalidades.slice(0, maxTotal > 500 ? 4 : 3);
  }

  const mant1 = Math.max(0, r2(datos.mant_op1_mensual ?? 45));
  const mant2 = tieneOp2 ? Math.max(mant1, r2(datos.mant_op2_mensual ?? mant1 + 25)) : null;

  const moneda = ['BCV', 'USDT', 'USD'].includes(String(datos.moneda)) ? String(datos.moneda) : 'BCV';
  const fechaEmision = /^\d{4}-\d{2}-\d{2}$/.test(String(datos.fecha_emision ?? ''))
    ? String(datos.fecha_emision)
    : hoyVeYmd();

  const normalizada = {
    cliente_nombre: String(datos.cliente_nombre ?? '').trim() || 'Cliente',
    cliente_empresa: String(datos.cliente_empresa ?? '').trim(),
    cliente_correo: String(datos.cliente_correo ?? '').trim(),
    cliente_telefono: String(datos.cliente_telefono ?? '').trim(),
    subtitulo_cliente: String(datos.subtitulo_cliente ?? '').trim(),
    titulo_proyecto: String(datos.titulo_proyecto ?? '').trim() || 'Proyecto de Software a Medida',
    fecha_emision: fechaEmision,
    validez_dias: Math.max(1, Math.min(180, Number(datos.validez_dias) || 15)),
    moneda,
    incluye_iva: incluyeIva,
    descuento_pct: descPct,
    descuento_etiqueta: String(datos.descuento_etiqueta ?? 'Oferta Especial').trim() || 'Oferta Especial',
    tiene_opcion_2: tieneOp2,
    op1_nombre: String(datos.op1_nombre ?? 'Opción 1 · Aplicación Web').trim(),
    op1_corto: String(datos.op1_corto ?? 'OPCIÓN 1 · WEB').trim(),
    op1_items: op1Items,
    op2_nombre: String(datos.op2_nombre ?? 'Opción 2 · App Nativa Android y iPhone').trim(),
    op2_corto: String(datos.op2_corto ?? 'OPCIÓN 2 · NATIVA').trim(),
    op2_items: op2Items,
    como_funciona: Array.isArray(datos.como_funciona)
      ? datos.como_funciona.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
      : [],
    condiciones_comerciales: Array.isArray(datos.condiciones_comerciales)
      ? datos.condiciones_comerciales.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
      : [],
    modalidades_pago: modalidades,
    mant_titulo: String(datos.mant_titulo ?? 'Servidor, base de datos y mantenimiento').trim(),
    mant_op1_mensual: mant1,
    mant_op2_mensual: mant2,
    mant_descripcion: String(datos.mant_descripcion ?? '').trim(),
    condiciones_generales: Array.isArray(datos.condiciones_generales)
      ? datos.condiciones_generales
          .map((c: Record<string, unknown>) => ({
            concepto: String(c.concepto ?? '').trim(),
            detalle: String(c.detalle ?? '').trim(),
          }))
          .filter((c) => c.concepto && c.detalle)
          .slice(0, 10)
      : [],
    cta_titulo: String(datos.cta_titulo ?? '¿Con cuál opción activamos su proyecto?').trim(),
    cta_subtitulo: String(datos.cta_subtitulo ?? 'Escríbanos y comenzamos con el desarrollo.').trim(),
    mensaje_whatsapp: String(datos.mensaje_whatsapp ?? '').trim(),
    calculos: {
      op1_subtotal_sin_iva: sub1,
      op1_iva: iva1,
      op1_regular_con_iva: reg1,
      op1_descuento: dto1,
      op1_total_final: fin1,
      op1_final_sin_iva: fin1Base,
      op1_final_iva: fin1Iva,
      op2_extra_sin_iva: extra2,
      op2_subtotal_sin_iva: sub2,
      op2_iva: iva2,
      op2_regular_con_iva: reg2,
      op2_descuento: dto2,
      op2_total_final: fin2,
      op2_final_sin_iva: fin2Base,
      op2_final_iva: fin2Iva,
    },
  };

  return normalizada;
}

// ── Llamada a Groq con JSON estructurado + respaldo automático ──────────────────────────────────────────────

async function llamarGroqCotizacion(
  groqKey: string,
  systemPrompt: string,
  historial: Array<{ rol: string; contenido: string }>,
  cotizacionActual: Record<string, unknown> | null,
  instruccion: string,
): Promise<{ parsed: Record<string, unknown>; modelo: string }> {
  const modelos = await obtenerModelosGroq(groqKey);

  const msgs: Array<{ role: string; content: string }> = [
    { role: 'system', content: systemPrompt },
  ];

  // Agregar hasta 4 turnos previos resumidos
  for (const h of historial.slice(-4)) {
    msgs.push({
      role: h.rol === 'usuario' ? 'user' : 'assistant',
      content: String(h.contenido ?? '').slice(0, 700),
    });
  }

  const promptUsuario = cotizacionActual
    ? `COTIZACIÓN ACTUAL EN EDICIÓN (JSON):\n${JSON.stringify(cotizacionActual)}\n\nNUEVA INSTRUCCIÓN DE WILLIAMS PARA ACTUALIZARLA O AJUSTARLA:\n${instruccion}\n\nDevuelve el JSON completo actualizado (con respuesta_ia, sugerencia_ia y cotizacion).`
    : `SOLICITUD DE COTIZACIÓN DE WILLIAMS:\n${instruccion}\n\nDevuelve el JSON completo (con respuesta_ia, sugerencia_ia y cotizacion).`;

  msgs.push({ role: 'user', content: promptUsuario });

  const errores: string[] = [];
  for (const modelo of modelos.slice(0, 5)) {
    const body: Record<string, unknown> = {
      model: modelo,
      messages: msgs,
      temperature: 0.25,
      max_completion_tokens: 7500,
      response_format: { type: 'json_object' },
    };
    if (modelo.startsWith('openai/gpt-oss')) body.reasoning_effort = 'medium';

    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${groqKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!r.ok) {
      const txtErr = await r.text().catch(() => '');
      errores.push(`${modelo}:${r.status}`);
      if (r.status === 429) await new Promise((res) => setTimeout(res, 1500));
      if (r.status === 400 && /response_format/i.test(txtErr)) {
        delete body.response_format;
      }
      continue;
    }

    const j = await r.json();
    const raw = String(j?.choices?.[0]?.message?.content ?? '').trim();
    if (!raw) { errores.push(`${modelo}:vacio`); continue; }

    // Extraer JSON incluso si vino envuelto en ```json ... ```
    const limpio = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const ini = limpio.indexOf('{');
    const fin = limpio.lastIndexOf('}');
    const cand = ini !== -1 && fin > ini ? limpio.slice(ini, fin + 1) : limpio;
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object' && parsed.cotizacion) {
        return { parsed: parsed as Record<string, unknown>, modelo };
      }
      errores.push(`${modelo}:sin_cotizacion`);
    } catch {
      errores.push(`${modelo}:json_invalido`);
    }
  }

  throw {
    estado: 502,
    mensaje: `No se pudo generar la cotización con Groq en este momento (${errores.slice(0, 3).join(', ')}). Intenta de nuevo.`,
  };
}

// ── Envío opcional de resumen de cotización por correo vía Resend ───────────────────────────────────────────

const escHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function enviarCotizacionResend(params: {
  para: string;
  cc?: string;
  asunto: string;
  cuerpo: string;
  codigo?: string;
}) {
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  if (!resendKey) throw { estado: 500, mensaje: 'RESEND_API_KEY no está configurada.' };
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

  const parrafos = params.cuerpo
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.62;color:#1F2026">${escHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#F3EFE6;font-family:Arial,Helvetica,sans-serif;color:#0E0E11">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EFE6;padding:26px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #E4E1D8">
<tr><td style="background:#0E0E11;padding:18px 24px;color:#F3EFE6;font-size:15px;font-weight:bold">
  Web Bonding, C.A.${params.codigo ? ` <span style="color:#C8F23A;font-weight:normal">· ${escHtml(params.codigo)}</span>` : ''}
</td></tr>
<tr><td style="padding:26px 24px 12px">
  <h1 style="margin:0 0 18px;font-size:19px;line-height:1.35;color:#0E0E11">${escHtml(params.asunto)}</h1>
  ${parrafos}
</td></tr>
<tr><td style="padding:16px 24px 22px;font-size:12px;line-height:1.55;color:#6B6B73;border-top:1px solid #EEECE6">
  <b>Web Bonding, C.A.</b> · RIF J-50804362-6 · WhatsApp +58-422-057-9731 · webbonding21@gmail.com
</td></tr>
</table></td></tr></table></body></html>`;

  const payload: Record<string, unknown> = {
    from: remitente,
    to: listaPara,
    reply_to: responderA,
    subject: params.asunto.trim().slice(0, 240),
    html,
    text: `${params.cuerpo}\n\n--\nWeb Bonding, C.A. · RIF J-50804362-6 · WhatsApp +58-422-057-9731 · webbonding21@gmail.com`,
  };
  if (listaCc.length) payload.cc = listaCc;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${resendKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { estado: 502, mensaje: `Resend rechazó el envío (HTTP ${r.status}): ${j?.message || 'revisa el destinatario'}` };
  return { id: String(j?.id ?? ''), remitente };
}

// ── Generación de código correlativo WB-COT-YYYY-NNN ────────────────────────────────────────────────────────

async function siguienteCodigoCotizacion(): Promise<string> {
  const anio = hoyVeYmd().slice(0, 4);
  const [row] = await db()`select nextval('web_bonding.cotizaciones_seq')::int as n`;
  return `WB-COT-${anio}-${String(row.n).padStart(3, '0')}`;
}

// ── Handler HTTP principal ──────────────────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  try {
    const u = await autenticar(req);
    const groqKey = Deno.env.get('GROQ_API_KEY') ?? '';
    const ct = req.headers.get('content-type') ?? '';

    // Dictado por voz (multipart/form-data)
    if (ct.includes('multipart/form-data')) {
      if (!groqKey) return json({ error: 'GROQ_API_KEY no configurada en Supabase.' }, 500);
      const tr = await transcribirAudio(req, groqKey);
      return json({ ok: true, ...tr });
    }

    const p = await req.json().catch(() => ({}));
    const accion = String(p.accion ?? '').trim();
    const sql = db();

    if (accion === 'listar') {
      const lista = await sql`
        select id, codigo, estado, cliente_nombre, cliente_empresa, titulo_proyecto, fecha_emision,
               tiene_opcion_2, incluye_iva, moneda, descuento_pct, total_op1, total_op2, mant_op1, mant_op2,
               sugerencia_ia->>'veredicto' as veredicto_ia,
               creado_en, actualizado_en
          from web_bonding.cotizaciones
         order by actualizado_en desc
         limit 100`;
      return json({ ok: true, cotizaciones: lista });
    }

    if (accion === 'obtener') {
      const id = String(p.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'ID inválido.' }, 400);
      const [row] = await sql`select * from web_bonding.cotizaciones where id = ${id}`;
      if (!row) return json({ error: 'Esa cotización no existe.' }, 404);
      return json({ ok: true, cotizacion: normalizarFilaCot(row) });
    }

    if (accion === 'generar') {
      if (!groqKey) return json({ error: 'GROQ_API_KEY no configurada en Supabase.' }, 500);
      const instruccion = String(p.instruccion ?? '').trim();
      if (instruccion.length < 4) return json({ error: 'Cuéntame qué quieres cotizar para generar la propuesta.' }, 400);

      const idExistente = typeof p.id === 'string' && /^[0-9a-f-]{36}$/i.test(p.id) ? p.id : null;
      let registroPrevio: Record<string, unknown> | null = null;
      if (idExistente) {
        const [ex] = await sql`select * from web_bonding.cotizaciones where id = ${idExistente}`;
        if (ex) registroPrevio = normalizarFilaCot(ex) as Record<string, unknown>;
      }

      const histReg = parseJsonb<Array<{ rol: string; contenido: string }>>(registroPrevio?.historial_chat, []);
      const historialPrevio = histReg.length
        ? histReg
        : Array.isArray(p.historial_chat)
          ? p.historial_chat
          : [];
      const datosReg = parseJsonb<Record<string, unknown>>(registroPrevio?.datos, {});
      const datosPrevios = (p.datos_actuales && typeof p.datos_actuales === 'object')
        ? (p.datos_actuales as Record<string, unknown>)
        : Object.keys(datosReg).length > 0
          ? datosReg
          : null;

      const contexto = await construirContextoEmpresa();
      const systemPrompt = construirSystemPrompt(contexto);
      const { parsed, modelo } = await llamarGroqCotizacion(groqKey, systemPrompt, historialPrevio, datosPrevios, instruccion);

      const respuestaIa = String(parsed.respuesta_ia ?? 'Cotización generada y lista para revisar.').trim();
      const sugerenciaIa = (parsed.sugerencia_ia && typeof parsed.sugerencia_ia === 'object')
        ? (parsed.sugerencia_ia as Record<string, unknown>)
        : {};
      const datosLimpios = calcularTotalesCotizacion((parsed.cotizacion ?? {}) as Record<string, unknown>, true);
      const calc = datosLimpios.calculos;

      const nuevoHistorial = [
        ...historialPrevio,
        { id: `u-${Date.now()}`, rol: 'usuario', contenido: instruccion, creado_en: new Date().toISOString() },
        { id: `a-${Date.now() + 1}`, rol: 'asistente', contenido: respuestaIa, modelo, creado_en: new Date().toISOString() },
      ].slice(-24);

      let guardada;
      if (registroPrevio) {
        const [upd] = await sql`
          update web_bonding.cotizaciones
             set cliente_nombre     = ${datosLimpios.cliente_nombre},
                 cliente_empresa    = ${datosLimpios.cliente_empresa || null},
                 cliente_correo     = ${datosLimpios.cliente_correo || null},
                 cliente_telefono   = ${datosLimpios.cliente_telefono || null},
                 titulo_proyecto    = ${datosLimpios.titulo_proyecto},
                 fecha_emision      = ${datosLimpios.fecha_emision}::date,
                 validez_dias       = ${datosLimpios.validez_dias},
                 tiene_opcion_2     = ${datosLimpios.tiene_opcion_2},
                 incluye_iva        = ${datosLimpios.incluye_iva},
                 moneda             = ${datosLimpios.moneda},
                 descuento_pct      = ${datosLimpios.descuento_pct},
                 descuento_etiqueta = ${datosLimpios.descuento_etiqueta},
                 total_op1          = ${calc.op1_total_final},
                 total_op2          = ${datosLimpios.tiene_opcion_2 ? calc.op2_total_final : null},
                 mant_op1           = ${datosLimpios.mant_op1_mensual},
                 mant_op2           = ${datosLimpios.tiene_opcion_2 ? datosLimpios.mant_op2_mensual : null},
                 sugerencia_ia      = ${sql.json(sugerenciaIa as never)},
                 datos              = ${sql.json(datosLimpios as never)},
                 historial_chat     = ${sql.json(nuevoHistorial as never)},
                 actualizado_en     = now()
           where id = ${idExistente}
           returning *`;
        guardada = normalizarFilaCot(upd);
      } else {
        const codigo = await siguienteCodigoCotizacion();
        const [ins] = await sql`
          insert into web_bonding.cotizaciones (
            codigo, estado, cliente_nombre, cliente_empresa, cliente_correo, cliente_telefono,
            titulo_proyecto, fecha_emision, validez_dias, tiene_opcion_2, incluye_iva, moneda,
            descuento_pct, descuento_etiqueta, total_op1, total_op2, mant_op1, mant_op2,
            sugerencia_ia, datos, historial_chat, creado_por
          ) values (
            ${codigo}, 'borrador', ${datosLimpios.cliente_nombre}, ${datosLimpios.cliente_empresa || null},
            ${datosLimpios.cliente_correo || null}, ${datosLimpios.cliente_telefono || null},
            ${datosLimpios.titulo_proyecto}, ${datosLimpios.fecha_emision}::date, ${datosLimpios.validez_dias},
            ${datosLimpios.tiene_opcion_2}, ${datosLimpios.incluye_iva}, ${datosLimpios.moneda},
            ${datosLimpios.descuento_pct}, ${datosLimpios.descuento_etiqueta},
            ${calc.op1_total_final}, ${datosLimpios.tiene_opcion_2 ? calc.op2_total_final : null},
            ${datosLimpios.mant_op1_mensual}, ${datosLimpios.tiene_opcion_2 ? datosLimpios.mant_op2_mensual : null},
            ${sql.json(sugerenciaIa as never)}, ${sql.json(datosLimpios as never)},
            ${sql.json(nuevoHistorial as never)}, ${u.id}
          )
          returning *`;
        guardada = normalizarFilaCot(ins);
      }

      return json({ ok: true, cotizacion: guardada, modelo, respuesta_ia: respuestaIa });
    }

    if (accion === 'guardar') {
      const id = typeof p.id === 'string' && /^[0-9a-f-]{36}$/i.test(p.id) ? p.id : null;
      const estado = ['borrador', 'enviada', 'aprobada', 'rechazada', 'archivada'].includes(String(p.estado))
        ? String(p.estado)
        : 'borrador';
      const datosLimpios = calcularTotalesCotizacion((p.datos ?? {}) as Record<string, unknown>, false);
      const calc = datosLimpios.calculos;
      const sugerencia = (p.sugerencia_ia && typeof p.sugerencia_ia === 'object') ? p.sugerencia_ia : null;

      if (id) {
        const [upd] = sugerencia
          ? await sql`
              update web_bonding.cotizaciones
                 set estado             = ${estado},
                     cliente_nombre     = ${datosLimpios.cliente_nombre},
                     cliente_empresa    = ${datosLimpios.cliente_empresa || null},
                     cliente_correo     = ${datosLimpios.cliente_correo || null},
                     cliente_telefono   = ${datosLimpios.cliente_telefono || null},
                     titulo_proyecto    = ${datosLimpios.titulo_proyecto},
                     fecha_emision      = ${datosLimpios.fecha_emision}::date,
                     validez_dias       = ${datosLimpios.validez_dias},
                     tiene_opcion_2     = ${datosLimpios.tiene_opcion_2},
                     incluye_iva        = ${datosLimpios.incluye_iva},
                     moneda             = ${datosLimpios.moneda},
                     descuento_pct      = ${datosLimpios.descuento_pct},
                     descuento_etiqueta = ${datosLimpios.descuento_etiqueta},
                     total_op1          = ${calc.op1_total_final},
                     total_op2          = ${datosLimpios.tiene_opcion_2 ? calc.op2_total_final : null},
                     mant_op1           = ${datosLimpios.mant_op1_mensual},
                     mant_op2           = ${datosLimpios.tiene_opcion_2 ? datosLimpios.mant_op2_mensual : null},
                     sugerencia_ia      = ${sql.json(sugerencia as never)},
                     datos              = ${sql.json(datosLimpios as never)},
                     actualizado_en     = now()
               where id = ${id}
               returning *`
          : await sql`
              update web_bonding.cotizaciones
                 set estado             = ${estado},
                     cliente_nombre     = ${datosLimpios.cliente_nombre},
                     cliente_empresa    = ${datosLimpios.cliente_empresa || null},
                     cliente_correo     = ${datosLimpios.cliente_correo || null},
                     cliente_telefono   = ${datosLimpios.cliente_telefono || null},
                     titulo_proyecto    = ${datosLimpios.titulo_proyecto},
                     fecha_emision      = ${datosLimpios.fecha_emision}::date,
                     validez_dias       = ${datosLimpios.validez_dias},
                     tiene_opcion_2     = ${datosLimpios.tiene_opcion_2},
                     incluye_iva        = ${datosLimpios.incluye_iva},
                     moneda             = ${datosLimpios.moneda},
                     descuento_pct      = ${datosLimpios.descuento_pct},
                     descuento_etiqueta = ${datosLimpios.descuento_etiqueta},
                     total_op1          = ${calc.op1_total_final},
                     total_op2          = ${datosLimpios.tiene_opcion_2 ? calc.op2_total_final : null},
                     mant_op1           = ${datosLimpios.mant_op1_mensual},
                     mant_op2           = ${datosLimpios.tiene_opcion_2 ? datosLimpios.mant_op2_mensual : null},
                     datos              = ${sql.json(datosLimpios as never)},
                     actualizado_en     = now()
               where id = ${id}
               returning *`;
        if (!upd) return json({ error: 'Esa cotización no existe.' }, 404);
        return json({ ok: true, cotizacion: normalizarFilaCot(upd) });
      }

      const codigo = await siguienteCodigoCotizacion();
      const [ins] = await sql`
        insert into web_bonding.cotizaciones (
          codigo, estado, cliente_nombre, cliente_empresa, cliente_correo, cliente_telefono,
          titulo_proyecto, fecha_emision, validez_dias, tiene_opcion_2, incluye_iva, moneda,
          descuento_pct, descuento_etiqueta, total_op1, total_op2, mant_op1, mant_op2,
          sugerencia_ia, datos, historial_chat, creado_por
        ) values (
          ${codigo}, ${estado}, ${datosLimpios.cliente_nombre}, ${datosLimpios.cliente_empresa || null},
          ${datosLimpios.cliente_correo || null}, ${datosLimpios.cliente_telefono || null},
          ${datosLimpios.titulo_proyecto}, ${datosLimpios.fecha_emision}::date, ${datosLimpios.validez_dias},
          ${datosLimpios.tiene_opcion_2}, ${datosLimpios.incluye_iva}, ${datosLimpios.moneda},
          ${datosLimpios.descuento_pct}, ${datosLimpios.descuento_etiqueta},
          ${calc.op1_total_final}, ${datosLimpios.tiene_opcion_2 ? calc.op2_total_final : null},
          ${datosLimpios.mant_op1_mensual}, ${datosLimpios.tiene_opcion_2 ? datosLimpios.mant_op2_mensual : null},
          ${sql.json((sugerencia ?? {}) as never)}, ${sql.json(datosLimpios as never)},
          ${sql.json([] as never)}, ${u.id}
        )
        returning *`;
      return json({ ok: true, cotizacion: normalizarFilaCot(ins) });
    }

    if (accion === 'duplicar') {
      const id = String(p.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'ID inválido.' }, 400);
      const [origRaw] = await sql`select * from web_bonding.cotizaciones where id = ${id}`;
      if (!origRaw) return json({ error: 'No se encontró la cotización original.' }, 404);
      const orig = normalizarFilaCot(origRaw) as Record<string, unknown>;
      const codigo = await siguienteCodigoCotizacion();
      const datosCopia = { ...(orig.datos as Record<string, unknown>), fecha_emision: hoyVeYmd() };
      const [dup] = await sql`
        insert into web_bonding.cotizaciones (
          codigo, estado, cliente_nombre, cliente_empresa, cliente_correo, cliente_telefono,
          titulo_proyecto, fecha_emision, validez_dias, tiene_opcion_2, incluye_iva, moneda,
          descuento_pct, descuento_etiqueta, total_op1, total_op2, mant_op1, mant_op2,
          sugerencia_ia, datos, historial_chat, creado_por
        ) values (
          ${codigo}, 'borrador', ${orig.cliente_nombre as string}, ${orig.cliente_empresa as string | null}, ${orig.cliente_correo as string | null}, ${orig.cliente_telefono as string | null},
          ${`${orig.titulo_proyecto} (Copia)`}, ${hoyVeYmd()}::date, ${orig.validez_dias as number}, ${orig.tiene_opcion_2 as boolean}, ${orig.incluye_iva as boolean}, ${orig.moneda as string},
          ${orig.descuento_pct as number}, ${orig.descuento_etiqueta as string}, ${orig.total_op1 as number}, ${orig.total_op2 as number | null}, ${orig.mant_op1 as number}, ${orig.mant_op2 as number | null},
          ${sql.json((orig.sugerencia_ia ?? {}) as never)}, ${sql.json(datosCopia as never)}, ${sql.json([] as never)}, ${u.id}
        )
        returning *`;
      return json({ ok: true, cotizacion: normalizarFilaCot(dup) });
    }

    if (accion === 'borrar') {
      const id = String(p.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'ID inválido.' }, 400);
      await sql`delete from web_bonding.cotizaciones where id = ${id}`;
      return json({ ok: true });
    }

    if (accion === 'enviar_correo') {
      const id = typeof p.id === 'string' && /^[0-9a-f-]{36}$/i.test(p.id) ? p.id : null;
      const para = String(p.para ?? '').trim();
      const cc = String(p.cc ?? 'webbonding21@gmail.com').trim();
      const asunto = String(p.asunto ?? '').trim();
      const cuerpo = String(p.cuerpo ?? '').trim();
      const codigo = String(p.codigo ?? '').trim() || undefined;
      const res = await enviarCotizacionResend({ para, cc, asunto, cuerpo, codigo });
      if (id) {
        await sql`update web_bonding.cotizaciones set estado = case when estado = 'borrador' then 'enviada' else estado end, actualizado_en = now() where id = ${id}`;
      }
      return json({ ok: true, resend_id: res.id, remitente: res.remitente });
    }

    return json({ error: `Acción desconocida: ${accion}` }, 400);
  } catch (e: unknown) {
    const err = e as { estado?: number; mensaje?: string; message?: string };
    const estado = typeof err?.estado === 'number' ? err.estado : 500;
    const mensaje = err?.mensaje || err?.message || 'Error interno en el módulo de Cotizaciones IA.';
    if (estado >= 500) console.error('cotizaciones-ia error:', e);
    return json({ error: mensaje }, estado);
  }
});
