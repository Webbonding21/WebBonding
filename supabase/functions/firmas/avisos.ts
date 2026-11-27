// Los avisos a los firmantes: correo (Resend o Brevo, según la clave que esté cargada) y WhatsApp (Cloud API de Meta, con
// una plantilla de autenticación aprobada). Cada correo que llega queda en el buzón del firmante, fuera de Web Bonding:
// es la copia que nadie de aquí puede cambiar. En pruebas locales (FIRMAS_LOCAL_DIR) los correos se escriben en disco.
import { env, base64, enlaceVerificar, SITIO } from './entorno.ts';

type Adjunto = { nombre: string; bytes: Uint8Array; tipo?: string };
type Correo = { para: string; nombre?: string; asunto: string; html: string; texto: string; adjuntos?: Adjunto[] };

const REMITENTE = () => env('FIRMAS_REMITENTE') ?? 'Web Bonding C.A. <firmas@webbonding.net>';
const RESPONDER_A = () => env('FIRMAS_RESPONDER_A') ?? 'webbonding21@gmail.com';

export const hayCorreo = () => Boolean(env('RESEND_API_KEY') || env('BREVO_API_KEY') || env('FIRMAS_LOCAL_DIR'));
export const hayWhatsApp = () => Boolean(env('WHATSAPP_TOKEN') && env('WHATSAPP_NUMERO_ID') && env('WHATSAPP_PLANTILLA'));
export const canales = () => [...(hayCorreo() ? ['correo'] : []), ...(hayWhatsApp() ? ['whatsapp'] : [])];

export async function enviarCorreo(c: Correo) {
  if (env('FIRMAS_LOCAL_DIR')) {
    const fs = await import('node:fs/promises');
    const dir = `${env('FIRMAS_LOCAL_DIR')}/correos`;
    await fs.mkdir(dir, { recursive: true });
    const n = `${Date.now()}-${c.para.replace(/[^a-z0-9]/gi, '_')}`;
    await fs.writeFile(`${dir}/${n}.html`, `<!-- Para: ${c.para} · Asunto: ${c.asunto} -->\n${c.html}`);
    await fs.writeFile(`${dir}/${n}.txt`, `Para: ${c.para}\nAsunto: ${c.asunto}\n\n${c.texto}`);
    for (const a of c.adjuntos ?? []) await fs.writeFile(`${dir}/${n}-${a.nombre}`, a.bytes);
    return { id: n };
  }
  const resend = env('RESEND_API_KEY');
  if (resend) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${resend}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: REMITENTE(), to: [c.para], reply_to: RESPONDER_A(), subject: c.asunto, html: c.html, text: c.texto,
        attachments: (c.adjuntos ?? []).map((a) => ({ filename: a.nombre, content: base64(a.bytes) })),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`El correo no salió (Resend ${r.status}): ${j.message ?? ''}`);
    return { id: j.id as string };
  }
  const brevo = env('BREVO_API_KEY');
  if (brevo) {
    const m = REMITENTE().match(/^(.*)<(.+)>$/);
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevo, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: m ? m[1].trim() : 'Web Bonding C.A.', email: m ? m[2] : REMITENTE() },
        to: [{ email: c.para, name: c.nombre }], replyTo: { email: RESPONDER_A() }, subject: c.asunto,
        htmlContent: c.html, textContent: c.texto,
        attachment: (c.adjuntos ?? []).length ? c.adjuntos!.map((a) => ({ name: a.nombre, content: base64(a.bytes) })) : undefined,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`El correo no salió (Brevo ${r.status}): ${j.message ?? ''}`);
    return { id: j.messageId as string };
  }
  throw new Error('Falta configurar el correo de las firmas (RESEND_API_KEY o BREVO_API_KEY)');
}

// el código por WhatsApp: plantilla de autenticación con el botón «Copiar código»
export async function enviarWhatsApp(telefono: string, codigo: string) {
  if (!hayWhatsApp()) throw new Error('El código por WhatsApp no está configurado');
  const para = telefono.replace(/\D/g, '').replace(/^0/, '58');
  const r = await fetch(`https://graph.facebook.com/v21.0/${env('WHATSAPP_NUMERO_ID')}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: para, type: 'template',
      template: {
        name: env('WHATSAPP_PLANTILLA'), language: { code: env('WHATSAPP_IDIOMA') ?? 'es' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: codigo }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: codigo }] },
        ],
      },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`El WhatsApp no salió (${r.status}): ${j.error?.message ?? ''}`);
  return { id: j.messages?.[0]?.id as string };
}

// ── Las plantillas ───────────────────────────────────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function marco(titulo: string, cuerpo: string, boton?: { texto: string; url: string }, pie?: string) {
  const pieFinal = pie ?? 'Este enlace es personal: no lo reenvíes. Si no esperabas este correo, respóndelo y lo revisamos.';
  return `<!doctype html><html lang="es"><body style="margin:0;background:#F3EFE6;font-family:Arial,Helvetica,sans-serif;color:#0E0E11">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EFE6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0E0E11;padding:18px 24px;color:#F3EFE6;font-size:15px;font-weight:bold;letter-spacing:.02em">Web Bonding C.A. · Firma electrónica</td></tr>
<tr><td style="padding:26px 24px 8px"><h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#0E0E11">${titulo}</h1>
<div style="font-size:15px;line-height:1.6;color:#2b2b30">${cuerpo}</div>
${boton ? `<p style="margin:26px 0 8px"><a href="${esc(boton.url)}" style="display:inline-block;background:#2E37FF;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:10px;font-size:15px">${esc(boton.texto)}</a></p>
<p style="margin:0 0 6px;font-size:12px;color:#6b6b73;word-break:break-all">Si el botón no abre, copia este enlace: ${esc(boton.url)}</p>` : ''}
</td></tr>
<tr><td style="padding:18px 24px 24px;font-size:12px;line-height:1.5;color:#6b6b73;border-top:1px solid #eee">
Web Bonding, C.A. · RIF J-50804362-6 · 0422-057-9731<br>${pieFinal}</td></tr>
</table></td></tr></table></body></html>`;
}

type Sobre = { codigo: string; titulo: string; mensaje?: string | null };
type Firmante = { nombre: string; correo: string };
const primer = (n: string) => { const p = n.trim().split(/\s+/)[0].toLowerCase(); return p.charAt(0).toUpperCase() + p.slice(1); };

export function correoInvitacion(s: Sobre, f: Firmante, url: string, documentos: string[], recordatorio = false) {
  const lista = documentos.map((d) => `<li>${esc(d)}</li>`).join('');
  const asunto = `${recordatorio ? 'Recordatorio: ' : ''}Para firmar: ${s.titulo}`;
  return {
    para: f.correo, nombre: f.nombre, asunto,
    html: marco(`${esc(primer(f.nombre))}, tienes ${documentos.length === 1 ? 'un documento' : `${documentos.length} documentos`} para firmar`,
      `<p>Web Bonding te envió <b>${esc(s.titulo)}</b> (${esc(s.codigo)}) para firmar de forma electrónica.</p>
${s.mensaje ? `<p style="background:#F3EFE6;border-radius:10px;padding:12px 14px">${esc(s.mensaje).replace(/\n/g, '<br>')}</p>` : ''}
<ul style="padding-left:20px">${lista}</ul>
<p>Desde el teléfono o la computadora: lees los documentos, escribes tu cédula, haces tu firma con el dedo o el ratón y confirmas con un código que te llega a este correo. Tarda unos tres minutos.</p>`,
      { texto: 'Revisar y firmar', url }),
    texto: `${primer(f.nombre)}, Web Bonding te envió «${s.titulo}» (${s.codigo}) para firmar de forma electrónica.\n\n${documentos.map((d) => `- ${d}`).join('\n')}\n\nRevisar y firmar: ${url}\n\nEste enlace es personal: no lo reenvíes.`,
  };
}

export function correoCodigo(s: Sobre, f: Firmante, codigo: string) {
  return {
    para: f.correo, nombre: f.nombre, asunto: `${codigo} es tu código para firmar`,
    html: marco('Tu código para firmar',
      `<p>Para firmar <b>${esc(s.titulo)}</b> escribe este código en la página de firma:</p>
<p style="font-size:34px;font-weight:bold;letter-spacing:.18em;margin:18px 0;color:#2E37FF">${codigo}</p>
<p>Vence en 10 minutos y sirve una sola vez. Nadie de Web Bonding te lo va a pedir: si no fuiste tú, no lo uses y respóndenos este correo.</p>`),
    texto: `Tu código para firmar «${s.titulo}»: ${codigo}\nVence en 10 minutos y sirve una sola vez. Si no fuiste tú, no lo uses.`,
  };
}

export function correoAcuse(s: Sobre, f: Firmante, hora: string, faltan: number, url: string) {
  return {
    para: f.correo, nombre: f.nombre, asunto: `Firmaste: ${s.titulo}`,
    html: marco('Tu firma quedó registrada',
      `<p>Firmaste <b>${esc(s.titulo)}</b> (${esc(s.codigo)}) el <b>${esc(hora)}</b>.</p>
<p>${faltan ? `Falta${faltan === 1 ? '' : 'n'} ${faltan} firma${faltan === 1 ? '' : 's'}. Cuando estén todas, te llega aquí el PDF firmado con su constancia.` : 'Ya firmaron todos: en unos minutos te llega aquí el PDF firmado con su constancia.'}</p>
<p>Guarda este correo: es tu comprobante de la firma.</p>`, { texto: 'Ver el sobre', url }),
    texto: `Firmaste «${s.titulo}» (${s.codigo}) el ${hora}. Guarda este correo: es tu comprobante.`,
  };
}

export function correoCompletado(s: Sobre, f: Firmante, final: { sha256: string; paginas: number; tsa: string; hora: string }, adjuntos: Adjunto[]) {
  return {
    para: f.correo, nombre: f.nombre, asunto: `Firmado por todos: ${s.titulo}`, adjuntos,
    html: marco('El documento quedó firmado por todos',
      `<p>Va adjunto <b>${esc(s.titulo)}</b> con las firmas de todos y la constancia de firma electrónica al final (${final.paginas} páginas). <b>Ese PDF es el original</b>: guárdalo.</p>
<p style="font-size:13px;background:#F3EFE6;border-radius:10px;padding:12px 14px;word-break:break-all">
<b>Código:</b> ${esc(s.codigo)}<br><b>Resumen SHA-256 del PDF:</b> ${final.sha256}<br>
<b>Sello de tiempo:</b> ${esc(final.tsa)}, ${esc(final.hora)} (archivo .tsr adjunto)</p>
<p>Si alguien cambia aunque sea una letra del PDF, su resumen ya no coincide. Cualquiera lo puede comprobar en ${esc(enlaceVerificar())}.</p>`,
      { texto: 'Comprobar el documento', url: enlaceVerificar() }),
    texto: `«${s.titulo}» quedó firmado por todos. El PDF adjunto es el original.\nCódigo: ${s.codigo}\nSHA-256: ${final.sha256}\nSello de tiempo: ${final.tsa}, ${final.hora}\nComprobar: ${enlaceVerificar()}`,
  };
}

export function correoAnulado(s: Sobre, f: Firmante, motivo: string) {
  return {
    para: f.correo, nombre: f.nombre, asunto: `Anulado: ${s.titulo}`,
    html: marco('Este sobre se anuló', `<p>Web Bonding anuló <b>${esc(s.titulo)}</b> (${esc(s.codigo)}). El enlace para firmar ya no sirve.</p>${motivo ? `<p>Motivo: ${esc(motivo)}</p>` : ''}`),
    texto: `Web Bonding anuló «${s.titulo}» (${s.codigo}). ${motivo ? `Motivo: ${motivo}` : ''}`,
  };
}

export function correoFactura(
  s: Sobre,
  f: Firmante,
  pago: { titulo: string; monto?: string | null; numero_factura?: string | null; pagado_en?: string | null; sha256: string; paginas: number },
  adjunto: Adjunto,
) {
  const num = pago.numero_factura ? ` (${pago.numero_factura})` : '';
  const detalle = [
    `<b>Sobre:</b> ${esc(s.codigo)} · ${esc(s.titulo)}`,
    `<b>Pago:</b> ${esc(pago.titulo)}${pago.monto ? ` · ${esc(pago.monto)}` : ''}`,
    pago.numero_factura ? `<b>Factura fiscal:</b> ${esc(pago.numero_factura)}` : '',
    pago.pagado_en ? `<b>Fecha de pago:</b> ${esc(pago.pagado_en)}` : '',
    `<b>Resumen SHA-256:</b> ${pago.sha256}`,
  ].filter(Boolean).join('<br>');
  return {
    para: f.correo,
    nombre: f.nombre,
    asunto: `Factura registrada · ${pago.titulo}${num} · ${s.titulo}`,
    adjuntos: [adjunto],
    html: marco(
      'Factura fiscal registrada en tu contrato',
      `<p>Se registró la factura fiscal firmada por ambas partes correspondiente a <b>${esc(pago.titulo)}</b> de <b>${esc(s.titulo)}</b> (${pago.paginas} ${pago.paginas === 1 ? 'página' : 'páginas'}), dejando constancia del pago y de la entrega de la factura.</p>
<p style="font-size:13px;background:#F3EFE6;border-radius:10px;padding:12px 14px;word-break:break-all">${detalle}</p>
<p>Va adjunto el PDF de la factura. Cualquiera puede comprobar que el archivo no ha sido alterado en ${esc(enlaceVerificar())}.</p>`,
      { texto: 'Comprobar el archivo', url: enlaceVerificar() },
    ),
    texto: `Se registró la factura fiscal firmada de «${pago.titulo}» (${s.codigo} · ${s.titulo}).\n${pago.monto ? `Monto: ${pago.monto}\n` : ''}${pago.numero_factura ? `Factura: ${pago.numero_factura}\n` : ''}SHA-256: ${pago.sha256}\nComprobar: ${enlaceVerificar()}`,
  };
}

export function correoAlEquipo(asunto: string, texto: string) {
  return { para: RESPONDER_A(), asunto, html: marco(esc(asunto), `<p>${esc(texto).replace(/\n/g, '<br>')}</p>`), texto };
}

export type ItemResumenPago = {
  codigo: string;
  sobre_titulo: string;
  pago_titulo: string;
  monto: string | null;
  fecha_vencimiento: string;
  dias: number;
  requiere_avance: boolean;
  avance_entregado: boolean;
  avance_entregado_en: string | null;
  nota: string | null;
};

function fechaDMY(ymd: string | null | undefined) {
  const m = String(ymd ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(ymd ?? '');
}

function etiquetaDias(dias: number) {
  if (dias < 0) return `Vencido hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`;
  if (dias === 0) return 'Vence hoy';
  if (dias === 1) return 'Mañana';
  return `En ${dias} días`;
}

export function correoResumenPagos(listos: ItemResumenPago[], faltaAvance: ItemResumenPago[], hoyIso: string) {
  const destino = RESPONDER_A();
  const vencidos = listos.filter((x) => x.dias < 0).length;
  const partesAsunto = [
    listos.length ? `${listos.length} por cobrar${vencidos ? ` (${vencidos} vencido${vencidos === 1 ? '' : 's'})` : ''}` : '',
    faltaAvance.length ? `${faltaAvance.length} avance${faltaAvance.length === 1 ? '' : 's'} por entregar` : '',
  ].filter(Boolean).join(' · ');
  const asunto = `Pagos de contratos (${fechaDMY(hoyIso)}): ${partesAsunto || 'al día'}`;

  const tarjeta = (x: ItemResumenPago, esFaltaAvance: boolean) => {
    const bg = esFaltaAvance ? '#FFFBEB' : (x.dias < 0 ? '#FEF2F2' : '#F4F5FF');
    const bd = esFaltaAvance ? '#F59E0B' : (x.dias < 0 ? '#DC2626' : '#2E37FF');
    const chipBg = esFaltaAvance ? '#FEF3C7' : (x.dias < 0 ? '#FEE2E2' : '#E0E7FF');
    const chipCol = esFaltaAvance ? '#92400E' : (x.dias < 0 ? '#991B1B' : '#1E3A8A');
    const badge = esFaltaAvance ? `Fecha estimada · ${etiquetaDias(x.dias)}` : etiquetaDias(x.dias);
    const extraAvance = x.requiere_avance
      ? (x.avance_entregado
        ? `<div style="margin-top:4px;font-size:12px;color:#15803D"><b>Avance entregado</b>${x.avance_entregado_en ? ` el ${esc(fechaDMY(x.avance_entregado_en))}` : ''} · listo para cobrar</div>`
        : `<div style="margin-top:4px;font-size:12px;color:#92400E"><b>Sin avance marcado aún</b> · entrega el avance y márcalo en el panel para habilitar el cobro.</div>`)
      : '';
    return `<div style="border-left:4px solid ${bd};background:${bg};border-radius:8px;padding:12px 14px;margin:0 0 10px">
      <div style="margin-bottom:4px">
        <span style="display:inline-block;background:${chipBg};color:${chipCol};font-size:11px;font-weight:bold;padding:2px 8px;border-radius:99px">${esc(badge)}</span>
        <span style="font-size:12px;color:#555;margin-left:6px;font-family:monospace">${esc(x.codigo)}</span>
      </div>
      <div style="font-size:15px;font-weight:bold;color:#0E0E11">${esc(x.sobre_titulo)}</div>
      <div style="font-size:14px;color:#2b2b30;margin-top:2px">${esc(x.pago_titulo)}${x.monto ? ` · <b>${esc(x.monto)}</b>` : ''}</div>
      <div style="font-size:12px;color:#555;margin-top:3px">Fecha prevista: <b>${esc(fechaDMY(x.fecha_vencimiento))}</b></div>
      ${extraAvance}
      ${x.nota ? `<div style="font-size:12px;color:#555;margin-top:4px">${esc(x.nota)}</div>` : ''}
    </div>`;
  };

  const bloquesHtml: string[] = [
    `<p style="margin-top:0">Resumen interno de cobros de contratos al <b>${esc(fechaDMY(hoyIso))}</b>. Este aviso solo te llega a ti (no se envía a clientes).</p>`,
  ];
  if (listos.length) {
    bloquesHtml.push(`<h2 style="font-size:16px;margin:18px 0 10px;color:#0E0E11">Listos para cobrar (${listos.length})</h2>`);
    bloquesHtml.push(...listos.map((x) => tarjeta(x, false)));
  }
  if (faltaAvance.length) {
    bloquesHtml.push(`<h2 style="font-size:16px;margin:18px 0 10px;color:#92400E">Avances por entregar antes de cobrar (${faltaAvance.length})</h2>`);
    bloquesHtml.push(...faltaAvance.map((x) => tarjeta(x, true)));
  }

  const lineasTxt: string[] = [`Resumen interno de pagos de contratos (${fechaDMY(hoyIso)}) — solo para Web Bonding:`, ''];
  if (listos.length) {
    lineasTxt.push(`LISTOS PARA COBRAR (${listos.length}):`);
    for (const x of listos) {
      lineasTxt.push(`- [${etiquetaDias(x.dias)}] ${x.codigo} · ${x.sobre_titulo} — ${x.pago_titulo} (${x.monto ?? 'sin monto'}) · Fecha: ${fechaDMY(x.fecha_vencimiento)}`);
    }
    lineasTxt.push('');
  }
  if (faltaAvance.length) {
    lineasTxt.push(`AVANCES POR ENTREGAR ANTES DE COBRAR (${faltaAvance.length}):`);
    for (const x of faltaAvance) {
      lineasTxt.push(`- [${etiquetaDias(x.dias)}] ${x.codigo} · ${x.sobre_titulo} — ${x.pago_titulo} (${x.monto ?? 'sin monto'}) · Fecha estimada: ${fechaDMY(x.fecha_vencimiento)} (marcar avance entregado en el panel)`);
    }
    lineasTxt.push('');
  }
  const panelUrl = `${SITIO()}/admin/contratos`;
  lineasTxt.push(`Panel de contratos: ${panelUrl}`);

  return {
    para: destino,
    asunto,
    html: marco(
      'Recordatorio de pagos de contratos',
      bloquesHtml.join('\n'),
      { texto: 'Abrir panel de contratos', url: panelUrl },
      'Recordatorio interno automático de Web Bonding, C.A. Solo se envía al equipo y nunca a clientes.',
    ),
    texto: lineasTxt.join('\n'),
  };
}

export function correoRecordatorioPago(
  s: Sobre,
  destinatario: { nombre: string; correo: string; esEquipo?: boolean },
  pago: { titulo: string; monto?: string | null; fecha_vencimiento?: string | null; dias?: number | null; nota?: string | null },
  mensajeExtra?: string | null,
  urlVer?: string | null,
) {
  const esEquipo = Boolean(destinatario.esEquipo);
  const dias = pago.dias ?? null;
  const vencido = dias !== null && dias < 0;
  const bd = vencido ? '#DC2626' : '#2E37FF';
  const bg = vencido ? '#FEF2F2' : '#F4F5FF';
  const chipBg = vencido ? '#FEE2E2' : '#E0E7FF';
  const chipCol = vencido ? '#991B1B' : '#1E3A8A';
  const etiqueta = dias !== null ? etiquetaDias(dias) : 'Pago pendiente';
  const prefijo = esEquipo ? '[Interno] ' : '';
  const asunto = `${prefijo}Recordatorio de pago · ${pago.titulo} · ${s.codigo}`;

  const saludo = esEquipo
    ? `<p style="margin-top:0">Recordatorio manual enviado a tu correo interno para el contrato <b>${esc(s.titulo)}</b> (${esc(s.codigo)}).</p>`
    : `<p style="margin-top:0">Hola ${esc(primer(destinatario.nombre))}, te compartimos un recordatorio cordial del pago correspondiente a <b>${esc(s.titulo)}</b> (${esc(s.codigo)}):</p>`;

  const tarjeta = `<div style="border-left:4px solid ${bd};background:${bg};border-radius:10px;padding:14px 16px;margin:14px 0">
    <div style="margin-bottom:6px">
      <span style="display:inline-block;background:${chipBg};color:${chipCol};font-size:11px;font-weight:bold;padding:2px 9px;border-radius:99px">${esc(etiqueta)}</span>
      <span style="font-size:12px;color:#555;margin-left:6px;font-family:monospace">${esc(s.codigo)}</span>
    </div>
    <div style="font-size:16px;font-weight:bold;color:#0E0E11">${esc(pago.titulo)}</div>
    ${pago.monto ? `<div style="font-size:18px;font-weight:bold;color:#2E37FF;margin-top:4px">${esc(pago.monto)}</div>` : ''}
    ${pago.fecha_vencimiento ? `<div style="font-size:13px;color:#444;margin-top:4px">Fecha prevista: <b>${esc(fechaDMY(pago.fecha_vencimiento))}</b></div>` : ''}
    ${pago.nota ? `<div style="font-size:12px;color:#555;margin-top:6px">${esc(pago.nota)}</div>` : ''}
  </div>`;

  const extra = mensajeExtra?.trim()
    ? `<p style="background:#F3EFE6;border-radius:10px;padding:12px 14px">${esc(mensajeExtra.trim()).replace(/\n/g, '<br>')}</p>`
    : '';
  const cierre = esEquipo
    ? '<p>Puedes gestionar este pago o marcarlo como pagado desde el panel de contratos.</p>'
    : '<p>Si ya realizaste este pago, por favor envíanos el comprobante respondiendo este correo o por WhatsApp al <b>0422-057-9731</b> para actualizar el registro y cargar tu respaldo.</p>';

  const boton = urlVer ? { texto: esEquipo ? 'Abrir panel de contratos' : 'Ver mi contrato y pagos', url: urlVer } : undefined;
  const pie = esEquipo
    ? 'Recordatorio interno manual enviado desde webbonding.net/admin/contratos.'
    : 'Web Bonding, C.A. · WhatsApp 0422-057-9731 · Si ya realizaste este pago, puedes ignorar este recordatorio o responder con tu comprobante.';

  const txt = [
    esEquipo ? `Recordatorio interno de pago (${s.codigo} · ${s.titulo})` : `Hola ${primer(destinatario.nombre)}, recordatorio cordial de pago de «${s.titulo}» (${s.codigo}):`,
    '',
    `Cuota: ${pago.titulo}`,
    pago.monto ? `Monto: ${pago.monto}` : '',
    pago.fecha_vencimiento ? `Fecha prevista: ${fechaDMY(pago.fecha_vencimiento)} (${etiqueta})` : '',
    mensajeExtra?.trim() ? `\n${mensajeExtra.trim()}` : '',
    '',
    esEquipo ? `Panel: ${urlVer ?? `${SITIO()}/admin/contratos`}` : 'Si ya realizaste el pago, respóndenos con el comprobante o escríbenos por WhatsApp al 0422-057-9731.',
  ].filter(Boolean).join('\n');

  return {
    para: destinatario.correo,
    nombre: destinatario.nombre,
    asunto,
    html: marco('Recordatorio de pago', `${saludo}${tarjeta}${extra}${cierre}`, boton, pie),
    texto: txt,
  };
}
