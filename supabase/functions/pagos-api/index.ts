// Edge Function · pagos-api (webbonding.net/p/:code y /admin/pagos)
// Orquesta los DOS canales de cobro de Web Bonding:
//   Canal 1 (personal)    -> Bank Driver API VPS (https://2-25-221-45.sslip.io) · Banco R4 0169 · V-31491968 · 0424-8014588 · 0% comisión
//   Canal 2 (corporativo) -> RikoApi / PayEngine (https://api.rikoapp.com/api/PayEngine) · Web Bonding, C.A. · Banco R4 0169 · RIF J-50804362-6 · 0422-7198014
//
// Reglas de oro cumplidas al 100%:
//   - Escribe SIEMPRE el intento con idempotency_key único en web_bonding.pagos_intentos ANTES de llamar al motor/VPS.
//   - AC00 / pendiente / sin_veredicto NUNCA se trata como rechazo; consulta GET /cobros/estado/:id (solo libro Postgres del motor).
//   - Nunca envía user/pagoMovil en cobros corporativos de Web Bonding -> entra al pozo del proyecto sin dispersión doble.
//   - Notifica por Push real a todos los admins en web_bonding.notificaciones apenas confirma un cobro.
//
// Desplegar:
//   supabase functions deploy pagos-api --project-ref nvzcfiexndqwdtwvzvph --no-verify-jwt --use-api

import postgres from 'npm:postgres@3.4.5';

const VPS_BASE = (Deno.env.get('WB_BANK_DRIVER_URL') || 'https://2-25-221-45.sslip.io').replace(/\/+$/, '');
const PAYENGINE_BASE = (Deno.env.get('WB_PAY_API_BASE') || 'https://api.rikoapp.com/api/PayEngine').replace(/\/+$/, '');
const PAY_KEY = Deno.env.get('WB_PAY_API_KEY') ?? '';
const PAY_SECRET = Deno.env.get('WB_PAY_API_SECRET') ?? '';
const CORP_CONFIGURADO = Boolean(PAY_KEY && PAY_SECRET);

const CUENTA_PERSONAL = {
  bankCode: '0169',
  bankName: 'Banco R4',
  bankLabel: '0169 · Banco R4',
  document: 'V-31491968',
  documentRaw: '31491968',
  phone: '0424-8014588',
  phoneRaw: '04248014588',
  holderName: 'Williams Briceño',
};

const CUENTA_CORPORATIVA = {
  bankCode: '0169',
  bankName: 'Banco R4',
  bankLabel: '0169 · Banco R4',
  document: 'J-50804362-6',
  documentRaw: 'J508043626',
  phone: '0422-7198014',
  phoneRaw: '04227198014',
  holderName: 'Web Bonding, C.A.',
};

const BANCOS_R4 = [
  { code: '0102', name: 'Banco de Venezuela' },
  { code: '0104', name: 'Venezolano de Crédito' },
  { code: '0105', name: 'Mercantil' },
  { code: '0108', name: 'Provincial' },
  { code: '0114', name: 'Bancaribe' },
  { code: '0115', name: 'Exterior' },
  { code: '0128', name: 'Caroní' },
  { code: '0134', name: 'Banesco' },
  { code: '0137', name: 'Sofitasa' },
  { code: '0138', name: 'Plaza' },
  { code: '0151', name: 'BFC Fondo Común' },
  { code: '0156', name: '100% Banco' },
  { code: '0157', name: 'DELSUR' },
  { code: '0163', name: 'Banco del Tesoro' },
  { code: '0166', name: 'Agrícola de Venezuela' },
  { code: '0168', name: 'Bancrecer' },
  { code: '0169', name: 'Banco R4' },
  { code: '0171', name: 'Activo' },
  { code: '0172', name: 'Bancamiga' },
  { code: '0174', name: 'Banplus' },
  { code: '0175', name: 'Bicentenario' },
  { code: '0177', name: 'Banfanb' },
  { code: '0191', name: 'BNC Nacional de Crédito' },
];

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

const json = (datos: unknown, estado = 200) =>
  new Response(JSON.stringify(datos), {
    status: estado,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' },
  });

let _sql: ReturnType<typeof postgres> | null = null;
const db = () => (_sql ??= postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 }));

const r2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function fmtBs(v: number) {
  return 'Bs. ' + Number(v || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function limpiarCodigo(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
}

function limpiarRef(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/[^0-9]/g, '');
  return s.length >= 4 && s.length <= 24 ? s : null;
}

function limpiarCedula(raw: unknown): string | null {
  let c = String(raw ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (/^[0-9]+$/.test(c)) c = 'V' + c;
  c = c.replace(/^([VEJGP])0+/, '$1');
  return /^[VEJGP][0-9]{5,10}$/.test(c) ? c : null;
}

function limpiarTelefono(raw: unknown): string | null {
  let t = String(raw ?? '').replace(/\D/g, '');
  if (t.startsWith('58') && t.length === 12) t = '0' + t.slice(2);
  return /^04[0-9]{9}$/.test(t) ? t : null;
}

function limpiarOtp(raw: unknown): string | null {
  const o = String(raw ?? '').replace(/\s/g, '');
  return /^[0-9]{4,12}$/.test(o) ? o : null;
}

function limpiarAscii(raw: unknown, max = 40): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .,/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

async function notificarAdmins(titulo: string, cuerpo: string) {
  try {
    const sql = db();
    await sql`
      insert into web_bonding.notificaciones (usuario_id, tipo, titulo, cuerpo, ruta)
      select p.id, 'sistema', ${titulo.slice(0, 140)}, ${cuerpo.slice(0, 400)}, '/admin/pagos'
        from public.perfiles p
       where p.rol = 'admin'
    `;
  } catch (e) {
    console.error('[pagos-api] error notificando admins:', e);
  }
}

async function llamarPayEngine(metodo: 'GET' | 'POST', ruta: string, cuerpo?: Record<string, unknown>) {
  const resp = await fetch(PAYENGINE_BASE + ruta, {
    method: metodo,
    headers: {
      'x-pay-api-key': PAY_KEY,
      'x-pay-api-secret': PAY_SECRET,
      'content-type': 'application/json',
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(45_000),
  });
  const txt = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = txt ? JSON.parse(txt) : {};
  } catch {
    data = { error: txt.slice(0, 200) };
  }
  return { status: resp.status, data };
}

async function obtenerTasasEnVivo(refresh = false) {
  // 1. Fuente primaria: Bank Driver VPS (BCV oficial + Binance P2P Pago Móvil de comerciantes verificados)
  try {
    const r = await fetch(`${VPS_BASE}/checkout/rates${refresh ? '?refresh=1' : ''}`, {
      signal: AbortSignal.timeout(6500),
    });
    if (r.ok) {
      const d = await r.json();
      if (Number(d?.usd) > 0 && Number(d?.usdt) > 0) {
        return {
          usd: Number(d.usd),
          eur: d.eur ? Number(d.eur) : null,
          usdt: Number(d.usdt),
          source: d.source ?? { usd: 'bcv_vps', usdt: 'binance_p2p_vps' },
          updatedAt: d.updatedAt ?? new Date().toISOString(),
        };
      }
    }
  } catch (e) {
    console.warn('[pagos-api] fallback rates (VPS timeout):', e);
  }

  // 2. Respaldo DolarAPI si el VPS estuviera momentáneamente ocupado
  const [rOf, rPar] = await Promise.all([
    fetch('https://ve.dolarapi.com/v1/dolares/oficial', { signal: AbortSignal.timeout(6500) }),
    fetch('https://ve.dolarapi.com/v1/dolares/paralelo', { signal: AbortSignal.timeout(6500) }).catch(() => null),
  ]);
  const jOf = rOf.ok ? await rOf.json() : {};
  const jPar = rPar && rPar.ok ? await rPar.json() : {};
  const usd = Number(jOf?.promedio ?? jOf?.venta ?? 0);
  const usdt = Number(jPar?.promedio ?? jPar?.venta ?? 0);
  return {
    usd: usd || null,
    eur: null,
    usdt: usdt || null,
    source: { usd: 'dolarapi_oficial', usdt: 'dolarapi_paralelo' },
    updatedAt: jOf?.fechaActualizacion ?? new Date().toISOString(),
  };
}

function serializarLinkPublico(link: Record<string, unknown>) {
  return {
    id: link.id,
    code: link.codigo,
    canal: link.canal,
    title: link.titulo,
    clientName: link.cliente_nombre ?? null,
    brandName: link.marca_nombre || 'Web Bonding',
    showWbLogo: link.mostrar_logo_wb !== false,
    currencyMode: link.moneda,
    amountForeign: link.monto_divisa != null ? Number(link.monto_divisa) : null,
    exchangeRate: link.tasa_cambio != null ? Number(link.tasa_cambio) : null,
    aplicaIva: Boolean(link.aplica_iva),
    baseImponibleBs: link.base_imponible_bs != null ? Number(link.base_imponible_bs) : null,
    ivaBs: link.iva_bs != null ? Number(link.iva_bs) : null,
    amountBs: Number(link.monto_bs),
    permitirDebito: Boolean(link.permitir_debito) && link.canal === 'corporativo' && CORP_CONFIGURADO,
    status: link.estado,
    paidReference: link.referencia_pagada ?? null,
    paidAmount: link.monto_pagado_bs != null ? Number(link.monto_pagado_bs) : null,
    paidMethod: link.metodo_pagado ?? null,
    paidAt: link.pagado_en ?? null,
    createdAt: link.created_at,
  };
}

async function accionMeta(codeRaw: unknown) {
  const code = limpiarCodigo(codeRaw);
  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);

  const sql = db();
  const [link] = await sql`
    select *
      from web_bonding.pagos_links
     where codigo = ${code}
     limit 1
  `;
  if (!link) return json({ error: 'Este enlace de pago no existe o expiró.' }, 404);

  let linkActual = link;
  let sessionWarm = false;
  let expectedMinSeconds = 2;
  let expectedMaxSeconds = 5;

  if (link.canal === 'personal') {
    // Consultar estado caliente del VPS (y sincronizar automáticamente si wb-15606 ya se pagó allá)
    try {
      const qs = link.vps_code
        ? `?code=${encodeURIComponent(String(link.vps_code))}`
        : '?slug=williams';
      const r = await fetch(`${VPS_BASE}/checkout/meta${qs}`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const metaVps = await r.json();
        sessionWarm = Boolean(metaVps?.sessionWarm);
        if (metaVps?.expectedMinSeconds) expectedMinSeconds = Number(metaVps.expectedMinSeconds);
        if (metaVps?.expectedMaxSeconds) expectedMaxSeconds = Number(metaVps.expectedMaxSeconds);

        const plVps = metaVps?.paymentLink;
        if (plVps && plVps.status === 'paid' && link.estado !== 'pagado') {
          const [upd] = await sql`
            update web_bonding.pagos_links
               set estado = 'pagado',
                   referencia_pagada = ${String(plVps.paidReference ?? '')},
                   monto_pagado_bs = ${Number(plVps.paidAmount ?? link.monto_bs)},
                   metodo_pagado = 'pago_movil_personal',
                   pagado_en = ${plVps.paidAt ? new Date(plVps.paidAt).toISOString() : new Date().toISOString()}::timestamptz,
                   tx_detalle = ${sql.json(plVps)},
                   updated_at = now()
             where id = ${link.id}
            returning *
          `;
          if (upd) {
            linkActual = upd;
            await notificarAdmins(
              `Pago confirmado · ${fmtBs(Number(upd.monto_pagado_bs ?? upd.monto_bs))}`,
              `${upd.titulo} (#${String(upd.codigo).toUpperCase()}) · Ref. ${upd.referencia_pagada ?? '—'} (Canal Personal)`,
            );
          }
        }
      }
    } catch {
      // No bloquear la carga del checkout si el ping rápido del VPS tarda
    }
  }

  // Buscar intento corporativo activo si está esperando confirmación de débito inmediato
  let intentoVivo: Record<string, unknown> | null = null;
  if (linkActual.canal === 'corporativo' && linkActual.estado === 'verificando') {
    const [iv] = await sql`
      select id, metodo, estado, referencia, motor_movimiento_id, motor_uuid, mensaje, created_at
        from web_bonding.pagos_intentos
       where link_id = ${linkActual.id}
         and estado in ('en_vuelo', 'sin_veredicto')
       order by created_at desc
       limit 1
    `;
    if (iv) intentoVivo = iv;
  }

  return json({
    ok: true,
    canal: linkActual.canal,
    pagoMovil: linkActual.canal === 'corporativo' ? CUENTA_CORPORATIVA : CUENTA_PERSONAL,
    paymentLink: serializarLinkPublico(linkActual),
    sessionWarm: linkActual.canal === 'personal' ? sessionWarm : CORP_CONFIGURADO,
    corporativoMotorActivo: CORP_CONFIGURADO,
    expectedMinSeconds: linkActual.canal === 'personal' ? expectedMinSeconds : 3,
    expectedMaxSeconds: linkActual.canal === 'personal' ? expectedMaxSeconds : 15,
    bancos: linkActual.canal === 'corporativo' ? BANCOS_R4 : [],
    intentoVivo,
  });
}

async function accionVerificarPersonal(cuerpo: Record<string, unknown>) {
  const code = limpiarCodigo(cuerpo.code ?? cuerpo.paymentCode);
  const reference = limpiarRef(cuerpo.reference ?? cuerpo.referencia);
  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);
  if (!reference) return json({ error: 'Escribe al menos los últimos 4 dígitos de la referencia bancaria.' }, 400);

  const sql = db();
  const [link] = await sql`select * from web_bonding.pagos_links where codigo = ${code} limit 1`;
  if (!link) return json({ error: 'Enlace de pago no encontrado.' }, 404);
  if (link.canal !== 'personal') return json({ error: 'Este enlace corresponde al canal corporativo.' }, 400);
  if (link.estado === 'cancelado') return json({ error: 'Este enlace de pago fue cancelado.' }, 400);
  if (link.estado === 'pagado') {
    return json({
      matched: true,
      status: 'already_claimed_by_same_key',
      paymentLink: serializarLinkPublico(link),
      transaction: {
        reference: link.referencia_pagada,
        amount: Number(link.monto_pagado_bs ?? link.monto_bs),
        postedAt: link.pagado_en,
      },
    });
  }

  // Escribir intento ANTES de consultar el VPS
  const attemptId = crypto.randomUUID();
  const idemKey = `wb:pers:${link.id}:${attemptId}`;
  await sql`
    insert into web_bonding.pagos_intentos (
      id, link_id, canal, metodo, idempotency_key, estado, referencia, monto_bs
    ) values (
      ${attemptId}::uuid, ${link.id}::uuid, 'personal', 'pago_movil_personal',
      ${idemKey}, 'en_vuelo', ${reference}, ${Number(link.monto_bs)}
    )
  `;

  const payload = link.vps_code
    ? { paymentCode: String(link.vps_code), reference }
    : {
        slug: 'williams',
        orderId: `wb-link-${link.id}`,
        reference,
        amount: Number(link.monto_bs),
        amountTolerance: 0.50,
        sinceHours: 72,
        liveSync: true,
      };

  const t0 = Date.now();
  let vpsStatus = 500;
  let vpsData: Record<string, unknown> = {};
  try {
    const r = await fetch(`${VPS_BASE}/checkout/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(40_000),
    });
    vpsStatus = r.status;
    vpsData = await r.json().catch(() => ({}));
  } catch (e) {
    await sql`
      update web_bonding.pagos_intentos
         set estado = 'rechazado',
             mensaje = 'Tiempo de espera agotado conectando con verificación bancaria.',
             revisado_en = now(),
             updated_at = now()
       where id = ${attemptId}::uuid
    `;
    console.error('[pagos-api] error VPS verify:', e);
    return json({ error: 'No pudimos conectar con la verificación en línea. Intenta nuevamente en unos segundos.' }, 502);
  }

  const elapsedMs = Number(vpsData.elapsedMs ?? (Date.now() - t0));

  if (vpsStatus >= 400) {
    const errMsg = String(vpsData.error ?? 'Error consultando el Pago Móvil.');
    await sql`
      update web_bonding.pagos_intentos
         set estado = 'rechazado', mensaje = ${errMsg}, respuesta_cruda = ${sql.json(vpsData)}, revisado_en = now(), updated_at = now()
       where id = ${attemptId}::uuid
    `;
    return json({ error: errMsg }, vpsStatus);
  }

  const matched = Boolean(vpsData.matched);
  const tx = (vpsData.transaction ?? null) as Record<string, unknown> | null;

  if (matched && tx) {
    const refFinal = String(tx.reference ?? reference);
    const montoFinal = Number(tx.amount ?? link.monto_bs);
    const postedIso = tx.postedAt ? new Date(String(tx.postedAt)).toISOString() : new Date().toISOString();

    await sql`
      update web_bonding.pagos_intentos
         set estado = 'aprobado',
             referencia = ${refFinal},
             monto_bs = ${montoFinal},
             mensaje = 'Confirmado en línea',
             respuesta_cruda = ${sql.json(vpsData)},
             revisado_en = now(),
             updated_at = now()
       where id = ${attemptId}::uuid
    `;

    const [upd] = await sql`
      update web_bonding.pagos_links
         set estado = 'pagado',
             referencia_pagada = ${refFinal},
             monto_pagado_bs = ${montoFinal},
             metodo_pagado = 'pago_movil_personal',
             pagado_en = ${postedIso}::timestamptz,
             tx_detalle = ${sql.json(tx)},
             updated_at = now()
       where id = ${link.id}::uuid
      returning *
    `;

    await notificarAdmins(
      `Pago confirmado · ${fmtBs(montoFinal)}`,
      `${link.cliente_nombre ? `${link.cliente_nombre} · ` : ''}${link.titulo} (#${String(link.codigo).toUpperCase()}) · Ref. ${refFinal}`,
    );

    return json({
      matched: true,
      status: String(vpsData.status ?? 'matched'),
      elapsedMs,
      transaction: tx,
      paymentLink: serializarLinkPublico(upd ?? link),
    });
  }

  const st = String(vpsData.status ?? 'not_found');
  const msg = st === 'already_claimed_by_other'
    ? 'Esta referencia ya fue utilizada en otro pago confirmado.'
    : `No encontramos todavía ese Pago Móvil por ${fmtBs(Number(link.monto_bs))} con referencia "${reference}". Verifica los dígitos o intenta de nuevo en 10 segundos.`;

  await sql`
    update web_bonding.pagos_intentos
       set estado = 'rechazado',
           mensaje = ${msg},
           respuesta_cruda = ${sql.json(vpsData)},
           revisado_en = now(),
           updated_at = now()
     where id = ${attemptId}::uuid
  `;

  return json({
    matched: false,
    status: st,
    elapsedMs,
    message: msg,
    candidatesChecked: vpsData.candidatesChecked ?? 0,
  });
}

async function accionCorpPagoMovil(cuerpo: Record<string, unknown>) {
  const code = limpiarCodigo(cuerpo.code);
  const reference = limpiarRef(cuerpo.reference ?? cuerpo.referencia);
  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);
  if (!reference) return json({ error: 'Escribe al menos los últimos 4 a 8 dígitos de la referencia.' }, 400);

  const sql = db();
  const [link] = await sql`select * from web_bonding.pagos_links where codigo = ${code} limit 1`;
  if (!link) return json({ error: 'Enlace de pago no encontrado.' }, 404);
  if (link.canal !== 'corporativo') return json({ error: 'Este enlace corresponde al canal personal.' }, 400);
  if (link.estado === 'cancelado') return json({ error: 'Este enlace de pago fue cancelado.' }, 400);
  if (link.estado === 'pagado') {
    return json({
      matched: true,
      status: 'aprobado',
      paymentLink: serializarLinkPublico(link),
      transaction: { reference: link.referencia_pagada, amount: Number(link.monto_pagado_bs ?? link.monto_bs), postedAt: link.pagado_en },
    });
  }

  const attemptId = crypto.randomUUID();
  const idemKey = `wb:corp:pm:${link.id}:${attemptId}`;
  const montoBs = Number(link.monto_bs);

  // Regla de oro #1: guardar intento con idempotency_key ANTES de llamar al motor
  await sql`
    insert into web_bonding.pagos_intentos (
      id, link_id, canal, metodo, idempotency_key, estado, referencia, monto_bs
    ) values (
      ${attemptId}::uuid, ${link.id}::uuid, 'corporativo', 'pago_movil_oficial',
      ${idemKey}, 'en_vuelo', ${reference}, ${montoBs}
    )
  `;

  if (!CORP_CONFIGURADO) {
    // Modo respaldo ordenado: guarda referencia reportada y avisa a administración mientras se cargan WB_PAY_API_KEY/SECRET
    await sql`
      update web_bonding.pagos_intentos
         set estado = 'sin_veredicto',
             mensaje = 'Referencia reportada; pendiente de confirmación administrativa.',
             revisado_en = now(),
             updated_at = now()
       where id = ${attemptId}::uuid
    `;
    const [upd] = await sql`
      update web_bonding.pagos_links
         set estado = 'verificando',
             referencia_pagada = ${reference},
             updated_at = now()
       where id = ${link.id}::uuid
      returning *
    `;
    await notificarAdmins(
      `Pago reportado (Canal Corporativo) · ${fmtBs(montoBs)}`,
      `${link.cliente_nombre ? `${link.cliente_nombre} · ` : ''}${link.titulo} (#${String(link.codigo).toUpperCase()}) · Ref. ${reference}. Confirma en /admin/pagos.`,
    );
    return json({
      matched: false,
      status: 'reportado',
      message: 'Recibimos tu referencia de Pago Móvil. El equipo de Web Bonding la validará en minutos.',
      paymentLink: serializarLinkPublico(upd ?? link),
    });
  }

  const t0 = Date.now();
  // Sin user ni pagoMovil -> PayEngine acredita directo al pozo de Web Bonding (dispersa: false)
  const reqBody = {
    referencia: reference,
    montoBs: montoBs.toFixed(2),
    montoMinBs: Math.max(0.01, r2(montoBs - 1.0)).toFixed(2),
    montoMaxBs: r2(montoBs * 1.05).toFixed(2),
    baseBs: montoBs.toFixed(2),
    concepto: limpiarAscii(`WB ${String(link.codigo).toUpperCase()} ${String(link.titulo)}`, 40) || 'Pago Web Bonding',
  };

  let resMotor: { status: number; data: Record<string, unknown> };
  try {
    resMotor = await llamarPayEngine('POST', '/cobros/pago-movil/reportar', reqBody);
  } catch (e) {
    console.error('[pagos-api] error PayEngine pago-movil/reportar:', e);
    return json({
      matched: false,
      status: 'en_vuelo',
      message: 'Estamos verificando tu pago con Banco R4. Espera unos segundos y vuelve a consultar.',
    });
  }

  const elapsedMs = Date.now() - t0;
  const d = resMotor.data ?? {};

  if (resMotor.status === 200 && d.confirmado === true) {
    const refFinal = String(d.referencia ?? reference);
    const montoFinal = Number(d.montoBs ?? montoBs);
    const movId = d.movimientoId ? String(d.movimientoId) : null;

    await sql`
      update web_bonding.pagos_intentos
         set estado = 'aprobado',
             referencia = ${refFinal},
             monto_bs = ${montoFinal},
             motor_movimiento_id = ${movId},
             mensaje = 'Confirmado vía R4 Conecta (PayEngine)',
             respuesta_cruda = ${sql.json(d)},
             revisado_en = now(),
             updated_at = now()
       where id = ${attemptId}::uuid
    `;

    const [upd] = await sql`
      update web_bonding.pagos_links
         set estado = 'pagado',
             referencia_pagada = ${refFinal},
             monto_pagado_bs = ${montoFinal},
             metodo_pagado = 'pago_movil_oficial',
             pagado_en = now(),
             tx_detalle = ${sql.json(d)},
             updated_at = now()
       where id = ${link.id}::uuid
      returning *
    `;

    await notificarAdmins(
      `Pago corporativo confirmado · ${fmtBs(montoFinal)}`,
      `${link.cliente_nombre ? `${link.cliente_nombre} · ` : ''}${link.titulo} (#${String(link.codigo).toUpperCase()}) · Ref. ${refFinal} (R4 Conecta)`,
    );

    return json({
      matched: true,
      status: 'aprobado',
      elapsedMs,
      transaction: { reference: refFinal, amount: montoFinal, postedAt: new Date().toISOString() },
      paymentLink: serializarLinkPublico(upd ?? link),
    });
  }

  let msg = 'Todavía no vemos ese Pago Móvil en Banco R4. Si acabas de enviarlo, espera 20 segundos y vuelve a verificar.';
  let st = 'not_found';
  if (resMotor.status === 409) {
    st = 'already_claimed_by_other';
    msg = 'Esa referencia ya fue utilizada en otro pago.';
  } else if (d.ambiguo === true) {
    st = 'ambiguo';
    msg = 'Hay más de un pago con esos últimos dígitos. Escribe la referencia completa.';
  } else if (d.error || d.mensaje) {
    msg = String(d.mensaje ?? d.error);
  }

  await sql`
    update web_bonding.pagos_intentos
       set estado = 'rechazado',
           mensaje = ${msg},
           respuesta_cruda = ${sql.json(d)},
           revisado_en = now(),
           updated_at = now()
     where id = ${attemptId}::uuid
  `;

  return json({ matched: false, status: st, elapsedMs, message: msg });
}

async function accionCorpDebitoOtp(cuerpo: Record<string, unknown>) {
  if (!CORP_CONFIGURADO) {
    return json({ error: 'Débito Inmediato aún no está habilitado en este canal. Usa Pago Móvil oficial.' }, 503);
  }
  const code = limpiarCodigo(cuerpo.code);
  const banco = String(cuerpo.banco ?? '').trim();
  const cedula = limpiarCedula(cuerpo.cedula);
  const telefono = limpiarTelefono(cuerpo.telefono);
  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);
  if (!BANCOS_R4.some((b) => b.code === banco)) return json({ error: 'Selecciona tu banco.' }, 400);
  if (!cedula) return json({ error: 'Cédula o RIF inválido (ej. V12345678).' }, 400);
  if (!telefono) return json({ error: 'Teléfono celular inválido (ej. 04141234567).' }, 400);

  const sql = db();
  const [link] = await sql`select * from web_bonding.pagos_links where codigo = ${code} limit 1`;
  if (!link || link.canal !== 'corporativo') return json({ error: 'Enlace no disponible para débito inmediato.' }, 404);
  if (link.estado === 'pagado') return json({ error: 'Este enlace ya fue pagado.' }, 400);
  if (link.estado === 'cancelado') return json({ error: 'Este enlace fue cancelado.' }, 400);

  try {
    const r = await llamarPayEngine('POST', '/cobros/debito/iniciar', {
      banco,
      telefono,
      cedula,
      montoBs: Number(link.monto_bs).toFixed(2),
    });
    if (r.status < 300 && r.data.ok !== false) {
      return json({
        ok: true,
        mensaje: String(r.data.mensaje ?? 'Tu banco te envió un código SMS de confirmación.'),
        expira_en: Number(r.data.expiraEnSeg ?? 300),
      });
    }
    return json({ error: String(r.data.mensaje ?? r.data.error ?? 'El banco no pudo enviar el código OTP. Revisa tus datos.') }, 400);
  } catch (e) {
    console.error('[pagos-api] debito/iniciar error:', e);
    return json({ error: 'No pudimos conectar con tu banco. Intenta nuevamente en unos segundos.' }, 502);
  }
}

async function accionCorpDebitoConfirmar(cuerpo: Record<string, unknown>) {
  if (!CORP_CONFIGURADO) {
    return json({ error: 'Débito Inmediato aún no está habilitado.' }, 503);
  }
  const code = limpiarCodigo(cuerpo.code);
  const banco = String(cuerpo.banco ?? '').trim();
  const cedula = limpiarCedula(cuerpo.cedula);
  const telefono = limpiarTelefono(cuerpo.telefono);
  const otp = limpiarOtp(cuerpo.otp);
  const nombre = limpiarAscii(cuerpo.nombre, 60) || 'Cliente Web Bonding';

  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);
  if (!BANCOS_R4.some((b) => b.code === banco)) return json({ error: 'Selecciona tu banco.' }, 400);
  if (!cedula) return json({ error: 'Cédula o RIF inválido.' }, 400);
  if (!telefono) return json({ error: 'Teléfono celular inválido.' }, 400);
  if (!otp) return json({ error: 'Escribe el código SMS enviado por tu banco.' }, 400);

  const sql = db();
  const [link] = await sql`select * from web_bonding.pagos_links where codigo = ${code} limit 1`;
  if (!link || link.canal !== 'corporativo') return json({ error: 'Enlace no disponible.' }, 404);
  if (link.estado === 'cancelado') return json({ error: 'Este enlace fue cancelado.' }, 400);
  if (link.estado === 'pagado') {
    return json({
      ok: true,
      estado: 'aprobado',
      paymentLink: serializarLinkPublico(link),
    });
  }

  // Verificar que no exista un cobro de débito vivo en curso para no duplicar
  const [vivo] = await sql`
    select id, estado, motor_movimiento_id, motor_uuid
      from web_bonding.pagos_intentos
     where link_id = ${link.id}::uuid
       and metodo = 'debito_inmediato'
       and estado in ('en_vuelo', 'sin_veredicto')
       and created_at > now() - interval '15 minutes'
     order by created_at desc
     limit 1
  `;
  if (vivo) {
    return json({
      ok: true,
      estado: 'sin_veredicto',
      intentoId: vivo.id,
      mensaje: 'Ya hay un débito en proceso con tu banco. Estamos consultando la confirmación sin cobrar otra vez.',
      paymentLink: serializarLinkPublico(link),
    });
  }

  // Regla de oro #1: insertar intento con idempotency_key en BD ANTES de llamar al motor
  const attemptId = crypto.randomUUID();
  const idemKey = `wb:link:${link.id}:${attemptId}`;
  const montoBs = Number(link.monto_bs);

  await sql`
    insert into web_bonding.pagos_intentos (
      id, link_id, canal, metodo, idempotency_key, estado,
      banco_pagador, cedula_pagador, telefono_pagador, monto_bs
    ) values (
      ${attemptId}::uuid, ${link.id}::uuid, 'corporativo', 'debito_inmediato',
      ${idemKey}, 'en_vuelo', ${banco}, ${cedula}, ${telefono}, ${montoBs}
    )
  `;
  await sql`update web_bonding.pagos_links set estado = 'verificando', updated_at = now() where id = ${link.id}::uuid and estado = 'pendiente'`;

  let r: { status: number; data: Record<string, unknown> };
  try {
    r = await llamarPayEngine('POST', '/cobros/debito/confirmar', {
      banco,
      telefono,
      cedula,
      nombre,
      otp,
      montoBs: montoBs.toFixed(2),
      concepto: limpiarAscii(`WB ${String(link.codigo).toUpperCase()} ${String(link.titulo)}`, 40) || 'Pago Web Bonding',
      idempotencyKey: idemKey,
    });
  } catch (e) {
    // Regla de oro #2: timeout/red NUNCA es rechazo; queda en_vuelo
    console.error('[pagos-api] debito/confirmar timeout:', attemptId, e);
    return json({
      ok: true,
      estado: 'sin_veredicto',
      intentoId: attemptId,
      mensaje: 'Estamos confirmando con tu banco. No vuelvas a pagar.',
      paymentLink: serializarLinkPublico({ ...link, estado: 'verificando' }),
    });
  }

  const d = r.data ?? {};
  const movId = d.movimientoId ? String(d.movimientoId) : null;
  const uuidR4 = d.uuid ? String(d.uuid) : null;
  const ref = d.referencia ? String(d.referencia) : null;

  if (d.estado === 'aprobado' && r.status < 300) {
    await sql`
      update web_bonding.pagos_intentos
         set estado = 'aprobado', motor_movimiento_id = ${movId}, motor_uuid = ${uuidR4},
             referencia = ${ref}, respuesta_cruda = ${sql.json(d)}, revisado_en = now(), updated_at = now()
       where id = ${attemptId}::uuid
    `;
    const [upd] = await sql`
      update web_bonding.pagos_links
         set estado = 'pagado',
             referencia_pagada = ${ref ?? movId ?? 'DEBITO'},
             monto_pagado_bs = ${montoBs},
             metodo_pagado = 'debito_inmediato',
             pagado_en = now(),
             tx_detalle = ${sql.json(d)},
             updated_at = now()
       where id = ${link.id}::uuid
      returning *
    `;
    await notificarAdmins(
      `Débito Inmediato aprobado · ${fmtBs(montoBs)}`,
      `${link.cliente_nombre ? `${link.cliente_nombre} · ` : ''}${link.titulo} (#${String(link.codigo).toUpperCase()}) · Ref. ${ref ?? movId ?? '—'}`,
    );
    return json({
      ok: true,
      estado: 'aprobado',
      intentoId: attemptId,
      transaction: { reference: ref ?? movId, amount: montoBs, postedAt: new Date().toISOString() },
      paymentLink: serializarLinkPublico(upd ?? link),
    });
  }

  // AC00 / pendiente / sin_veredicto -> NUNCA es rechazo
  if (d.estado === 'pendiente' || d.pendiente === true || r.status >= 500 || r.status === 409) {
    await sql`
      update web_bonding.pagos_intentos
         set estado = 'sin_veredicto',
             motor_movimiento_id = ${movId},
             motor_uuid = ${uuidR4},
             mensaje = ${String(d.mensaje ?? 'En espera de confirmación del banco...')},
             respuesta_cruda = ${sql.json(d)},
             revisado_en = now(),
             updated_at = now()
       where id = ${attemptId}::uuid
    `;
    return json({
      ok: true,
      estado: 'sin_veredicto',
      intentoId: attemptId,
      mensaje: String(d.mensaje ?? 'Tu banco está procesando el débito (tarda ~40 s). Mantén esta pantalla abierta.'),
      paymentLink: serializarLinkPublico({ ...link, estado: 'verificando' }),
    });
  }

  // Rechazo definitivo reportado por el banco (402 / estado: rechazado / 400 validación)
  const msgRechazo = String(d.mensaje ?? d.error ?? 'El banco no aprobó el pago. No se cobró nada.');
  await sql`
    update web_bonding.pagos_intentos
       set estado = 'rechazado',
           motor_movimiento_id = ${movId},
           motor_uuid = ${uuidR4},
           mensaje = ${msgRechazo},
           respuesta_cruda = ${sql.json(d)},
           revisado_en = now(),
           updated_at = now()
     where id = ${attemptId}::uuid
  `;
  const [upd] = await sql`
    update web_bonding.pagos_links
       set estado = 'pendiente', updated_at = now()
     where id = ${link.id}::uuid and estado = 'verificando'
    returning *
  `;
  return json({
    ok: false,
    estado: 'rechazado',
    error: msgRechazo,
    paymentLink: serializarLinkPublico(upd ?? link),
  });
}

async function accionCorpEstado(cuerpo: Record<string, unknown>) {
  const code = limpiarCodigo(cuerpo.code);
  if (!code) return json({ error: 'Código de enlace inválido.' }, 400);

  const sql = db();
  const [link] = await sql`select * from web_bonding.pagos_links where codigo = ${code} limit 1`;
  if (!link) return json({ error: 'Enlace no encontrado.' }, 404);
  if (link.estado === 'pagado') {
    return json({
      ok: true,
      estado: 'aprobado',
      paymentLink: serializarLinkPublico(link),
      transaction: { reference: link.referencia_pagada, amount: Number(link.monto_pagado_bs ?? link.monto_bs), postedAt: link.pagado_en },
    });
  }

  const [vivo] = await sql`
    select *
      from web_bonding.pagos_intentos
     where link_id = ${link.id}::uuid
       and estado in ('en_vuelo', 'sin_veredicto')
     order by created_at desc
     limit 1
  `;

  if (!vivo) {
    return json({ ok: true, estado: link.estado, paymentLink: serializarLinkPublico(link) });
  }

  // Consultar GET /cobros/estado/:id (lee SOLO Postgres del motor, throttle >= 2.4s)
  const consultable = CORP_CONFIGURADO && (vivo.motor_movimiento_id || vivo.motor_uuid);
  const msDesdeUlt = vivo.revisado_en ? Date.now() - Date.parse(String(vivo.revisado_en)) : 9999;

  if (consultable && msDesdeUlt >= 2400) {
    const idMotor = encodeURIComponent(String(vivo.motor_movimiento_id ?? vivo.motor_uuid));
    try {
      const r = await llamarPayEngine('GET', `/cobros/estado/${idMotor}`);
      const d = r.data ?? {};
      if (d.estado === 'aprobado') {
        const refFinal = String(d.referencia ?? vivo.referencia ?? vivo.motor_movimiento_id ?? 'DEBITO');
        const montoFinal = Number(d.montoBs ?? link.monto_bs);
        await sql`
          update web_bonding.pagos_intentos
             set estado = 'aprobado', referencia = ${refFinal}, monto_bs = ${montoFinal},
                 respuesta_cruda = ${sql.json(d)}, revisado_en = now(), updated_at = now()
           where id = ${vivo.id}::uuid
        `;
        const [upd] = await sql`
          update web_bonding.pagos_links
             set estado = 'pagado',
                 referencia_pagada = ${refFinal},
                 monto_pagado_bs = ${montoFinal},
                 metodo_pagado = ${vivo.metodo},
                 pagado_en = now(),
                 tx_detalle = ${sql.json(d)},
                 updated_at = now()
           where id = ${link.id}::uuid
          returning *
        `;
        await notificarAdmins(
          `Débito Inmediato confirmado · ${fmtBs(montoFinal)}`,
          `${link.cliente_nombre ? `${link.cliente_nombre} · ` : ''}${link.titulo} (#${String(link.codigo).toUpperCase()}) · Ref. ${refFinal}`,
        );
        return json({
          ok: true,
          estado: 'aprobado',
          paymentLink: serializarLinkPublico(upd ?? link),
          transaction: { reference: refFinal, amount: montoFinal, postedAt: new Date().toISOString() },
        });
      }
      if (d.estado === 'rechazado') {
        const msgRech = String(d.mensaje ?? 'El banco no aprobó el pago. No se cobró nada.');
        await sql`
          update web_bonding.pagos_intentos
             set estado = 'rechazado', mensaje = ${msgRech}, respuesta_cruda = ${sql.json(d)}, revisado_en = now(), updated_at = now()
           where id = ${vivo.id}::uuid
        `;
        const [upd] = await sql`
          update web_bonding.pagos_links
             set estado = 'pendiente', updated_at = now()
           where id = ${link.id}::uuid and estado = 'verificando'
          returning *
        `;
        return json({ ok: false, estado: 'rechazado', error: msgRech, paymentLink: serializarLinkPublico(upd ?? link) });
      }
      const msgVivo = String(d.mensaje ?? 'Esperando confirmación del banco…');
      await sql`
        update web_bonding.pagos_intentos
           set mensaje = ${msgVivo}, revisado_en = now(), updated_at = now()
         where id = ${vivo.id}::uuid
      `;
      return json({
        ok: true,
        estado: 'sin_veredicto',
        mensaje: msgVivo,
        segundosEnVuelo: d.segundosEnVuelo != null ? Number(d.segundosEnVuelo) : null,
        reintentarEnMs: d.reintentarEnMs != null ? Number(d.reintentarEnMs) : 3000,
        paymentLink: serializarLinkPublico(link),
      });
    } catch (e) {
      console.warn('[pagos-api] poll estado error:', e);
    }
  }

  return json({
    ok: true,
    estado: 'sin_veredicto',
    mensaje: vivo.mensaje ?? 'Esperando confirmación bancaria…',
    reintentarEnMs: 3000,
    paymentLink: serializarLinkPublico(link),
  });
}

async function accionReconciliarPendientes(req: Request) {
  const cronSecret = Deno.env.get('FIRMAS_CRON_SECRET') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const hdrCron = req.headers.get('x-cron-secret') ?? '';
  const auth = req.headers.get('authorization') ?? '';
  const autorizado =
    (cronSecret && hdrCron === cronSecret) ||
    (serviceKey && auth === `Bearer ${serviceKey}`);
  if (!autorizado) return json({ error: 'No autorizado' }, 401);
  if (!CORP_CONFIGURADO) return json({ ok: true, revisados: 0, motivo: 'motor_no_configurado' });

  const sql = db();
  const pendientes = await sql`
    select distinct on (l.id) l.codigo
      from web_bonding.pagos_intentos i
      join web_bonding.pagos_links l on l.id = i.link_id
     where i.canal = 'corporativo'
       and i.estado in ('en_vuelo', 'sin_veredicto')
       and (i.motor_movimiento_id is not null or i.motor_uuid is not null)
       and i.created_at > now() - interval '24 hours'
       and l.estado <> 'pagado'
     order by l.id, i.created_at desc
     limit 15
  `;

  let confirmados = 0;
  let rechazados = 0;
  for (const row of pendientes) {
    const resp = await accionCorpEstado({ code: row.codigo });
    const d = await resp.json().catch(() => ({}));
    if (d?.estado === 'aprobado') confirmados++;
    else if (d?.estado === 'rechazado') rechazados++;
  }
  return json({ ok: true, revisados: pendientes.length, confirmados, rechazados });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    if (req.method === 'GET') {
      const u = new URL(req.url);
      const accion = u.searchParams.get('accion') ?? 'tasas';
      if (accion === 'tasas') {
        const tasas = await obtenerTasasEnVivo(u.searchParams.get('refresh') === '1');
        return json({
          ok: true,
          ...tasas,
          canales: {
            personal: { activo: true, cuenta: CUENTA_PERSONAL },
            corporativo: { activo: true, motorConfigurado: CORP_CONFIGURADO, cuenta: CUENTA_CORPORATIVA },
          },
        });
      }
      if (accion === 'meta') {
        return await accionMeta(u.searchParams.get('code'));
      }
      return json({ error: 'Acción GET no soportada' }, 400);
    }

    if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

    const cuerpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (String(cuerpo.accion ?? '')) {
      case 'tasas': {
        const tasas = await obtenerTasasEnVivo(Boolean(cuerpo.refresh));
        return json({
          ok: true,
          ...tasas,
          canales: {
            personal: { activo: true, cuenta: CUENTA_PERSONAL },
            corporativo: { activo: true, motorConfigurado: CORP_CONFIGURADO, cuenta: CUENTA_CORPORATIVA },
          },
        });
      }
      case 'meta':
        return await accionMeta(cuerpo.code);
      case 'verificar_personal':
        return await accionVerificarPersonal(cuerpo);
      case 'corp_pago_movil':
        return await accionCorpPagoMovil(cuerpo);
      case 'corp_debito_otp':
        return await accionCorpDebitoOtp(cuerpo);
      case 'corp_debito_confirmar':
        return await accionCorpDebitoConfirmar(cuerpo);
      case 'corp_estado':
        return await accionCorpEstado(cuerpo);
      case 'reconciliar_pendientes':
        return await accionReconciliarPendientes(req);
      default:
        return json({ error: 'Acción desconocida.' }, 400);
    }
  } catch (e) {
    console.error('[pagos-api] error inesperado:', e);
    return json({ error: 'Ocurrió un error procesando el pago. Intenta nuevamente.' }, 500);
  }
});
