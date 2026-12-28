// Motor de cálculo matemático y generador de PDF oficial de Cotizaciones de WEB BONDING, C.A.
// Replica exactamente el formato corporativo de 4 páginas US Letter (Quartz-safe: cero box-shadow blur,
// cero filter:blur, cero mask, cero background-clip:text; solo bordes nítidos y fondos planos).

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function fmtUsd(n) {
  const fixed = r2(n).toFixed(2);
  const [ent, dec] = fixed.split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${miles},${dec}`;
}

export function fmtFechaSlash(ymd) {
  if (!ymd) return '';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(ymd);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export function calcularCotizacion(raw) {
  const d = raw || {};
  const incluyeIva = d.incluye_iva !== false;
  const descPct = Math.min(70, Math.max(0, r2(d.descuento_pct ?? 0)));
  const tieneOp2 = Boolean(d.tiene_opcion_2);

  const op1Items = Array.isArray(d.op1_items) ? d.op1_items : [];
  const op2Items = tieneOp2 && Array.isArray(d.op2_items) ? d.op2_items : [];

  const op1Sub = r2(op1Items.reduce((a, it) => a + Math.max(0, r2(it?.precio_sin_iva)), 0));
  const op1Iva = incluyeIva ? r2(op1Sub * 0.16) : 0;
  const op1Reg = r2(op1Sub + op1Iva);
  const op1Dto = descPct > 0 ? r2(op1Reg * (descPct / 100)) : 0;
  const op1Fin = r2(op1Reg - op1Dto);
  const op1FinSinIva = incluyeIva ? r2(op1Fin / 1.16) : op1Fin;
  const op1FinIva = incluyeIva ? r2(op1Fin - op1FinSinIva) : 0;

  const op2Extra = r2(op2Items.reduce((a, it) => a + Math.max(0, r2(it?.precio_sin_iva)), 0));
  const op2Sub = tieneOp2 ? r2(op1Sub + op2Extra) : 0;
  const op2Iva = tieneOp2 && incluyeIva ? r2(op2Sub * 0.16) : 0;
  const op2Reg = tieneOp2 ? r2(op2Sub + op2Iva) : 0;
  const op2Dto = tieneOp2 && descPct > 0 ? r2(op2Reg * (descPct / 100)) : 0;
  const op2Fin = tieneOp2 ? r2(op2Reg - op2Dto) : 0;
  const op2FinSinIva = tieneOp2 ? (incluyeIva ? r2(op2Fin / 1.16) : op2Fin) : 0;
  const op2FinIva = tieneOp2 ? (incluyeIva ? r2(op2Fin - op2FinSinIva) : 0) : 0;

  const mant1 = Math.max(0, r2(d.mant_op1_mensual ?? 0));
  const mant2 = tieneOp2 ? Math.max(0, r2(d.mant_op2_mensual ?? 0)) : 0;

  const tablaMant = [
    { periodo: '1 mes', desc: 'Precio por mes', op1: mant1, op2: mant2 },
    { periodo: '3 meses', desc: '10 % de descuento', op1: r2(mant1 * 3 * 0.90), op2: r2(mant2 * 3 * 0.90) },
    { periodo: '6 meses', desc: '15 % de descuento', op1: r2(mant1 * 6 * 0.85), op2: r2(mant2 * 6 * 0.85) },
    { periodo: '12 meses', desc: '20 % de descuento', op1: r2(mant1 * 12 * 0.80), op2: r2(mant2 * 12 * 0.80) },
  ];

  return {
    incluyeIva,
    descPct,
    tieneOp2,
    op1Sub,
    op1Iva,
    op1Reg,
    op1Dto,
    op1Fin,
    op1FinSinIva,
    op1FinIva,
    op2Extra,
    op2Sub,
    op2Iva,
    op2Reg,
    op2Dto,
    op2Fin,
    op2FinSinIva,
    op2FinIva,
    mant1,
    mant2,
    tablaMant,
  };
}

/**
 * Re-escala proporcionalmente los ítems de Opción 1 (y Opción 2 manteniendo «Publicación en tiendas = 200,00» fija)
 * para adoptar en 1 clic el precio sugerido por la IA (con IVA y descuento respetados).
 */
export function aplicarPrecioSugeridoADatos(datos, sug) {
  if (!datos || !sug) return datos;
  const incluyeIva = datos.incluye_iva !== false;
  const descPct = Math.min(70, Math.max(0, r2(datos.descuento_pct ?? 0)));
  const factorIva = incluyeIva ? 1.16 : 1;
  const factorDesc = descPct > 0 ? (1 - descPct / 100) : 1;

  const aSubSinIva = (objetivoFinal) => {
    const obj = Number(objetivoFinal) || 0;
    const base = r2(obj / (factorIva * factorDesc));
    let mejor = base;
    let mejorErr = Infinity;
    for (let d = -5; d <= 5; d += 1) {
      const cand = r2(base + d * 0.01);
      if (cand <= 0) continue;
      const iva = incluyeIva ? r2(cand * 0.16) : 0;
      const reg = r2(cand + iva);
      const dto = descPct > 0 ? r2(reg * (descPct / 100)) : 0;
      const fin = r2(reg - dto);
      const err = Math.abs(r2(fin - obj));
      if (err < mejorErr) { mejorErr = err; mejor = cand; }
      if (err === 0) break;
    }
    return mejor;
  };

  const escalarLista = (items, objetivoSub, fijarPub200 = false) => {
    if (!Array.isArray(items) || !items.length || objetivoSub <= 0) return items || [];
    const copia = items.map((it) => ({ ...it }));
    const idxPub = fijarPub200
      ? copia.findIndex((it) => /publicaci[oó]n|tiendas|app store|google play/i.test(String(it.titulo ?? '')))
      : -1;
    let restanteObj = objetivoSub;
    if (idxPub !== -1) {
      copia[idxPub].precio_sin_iva = 200.0;
      restanteObj = Math.max(20, r2(objetivoSub - 200.0));
    }
    const indices = copia.map((_, i) => i).filter((i) => i !== idxPub);
    if (!indices.length) return copia;
    const sumaAct = indices.reduce((a, i) => a + Math.max(1, r2(copia[i].precio_sin_iva)), 0);
    let acumulado = 0;
    indices.forEach((i, pos) => {
      if (pos === indices.length - 1) {
        copia[i].precio_sin_iva = Math.max(5, r2(restanteObj - acumulado));
      } else {
        const peso = Math.max(1, r2(copia[i].precio_sin_iva)) / sumaAct;
        const nuevo = Math.max(5, r2(restanteObj * peso));
        copia[i].precio_sin_iva = nuevo;
        acumulado = r2(acumulado + nuevo);
      }
    });
    return copia;
  };

  const objOp1Fin = Number(sug.precio_sugerido_op1_con_iva) || 0;
  const objOp1Sub = objOp1Fin > 0 ? aSubSinIva(objOp1Fin) : 0;
  const nuevosOp1 = objOp1Sub > 0 ? escalarLista(datos.op1_items, objOp1Sub, false) : datos.op1_items;

  let nuevosOp2 = datos.op2_items || [];
  if (datos.tiene_opcion_2) {
    const objOp2Fin = Number(sug.precio_sugerido_op2_con_iva) || 0;
    if (objOp2Fin > 0) {
      const objOp2SubTotal = aSubSinIva(objOp2Fin);
      const sumaOp1Real = r2((nuevosOp1 || []).reduce((a, it) => a + r2(it.precio_sin_iva), 0));
      const objExtra2 = Math.max(250, r2(objOp2SubTotal - sumaOp1Real));
      nuevosOp2 = escalarLista(datos.op2_items, objExtra2, true);
    }
  }

  return {
    ...datos,
    op1_items: nuevosOp1,
    op2_items: nuevosOp2,
    mant_op1_mensual: Number(sug.mant_sugerido_op1) > 0 ? r2(sug.mant_sugerido_op1) : datos.mant_op1_mensual,
    mant_op2_mensual: datos.tiene_opcion_2 && Number(sug.mant_sugerido_op2) > 0
      ? r2(sug.mant_sugerido_op2)
      : datos.mant_op2_mensual,
  };
}

function repartirCuotas(total, hitos) {
  let acum = 0;
  return hitos.map((h, i) => {
    if (i === hitos.length - 1) return r2(total - acum);
    const val = r2(total * ((Number(h.pct) || 0) / 100));
    acum = r2(acum + val);
    return val;
  });
}

function cabeceraHtml(d, pagNum, totalPags, bandaTxt, subTxt, logoUrl) {
  const clienteLinea = [d.cliente_nombre, d.subtitulo_cliente || d.cliente_empresa].filter(Boolean).join(' · ');
  return `
    <div class="hd">
      <div class="hd-logo">
        <img src="${esc(logoUrl)}" alt="Web Bonding" />
      </div>
      <div class="hd-line-mag"></div>
      <div class="hd-line-teal"></div>
      <div class="hd-meta-1">
        <span class="hd-senor">SEÑOR (ES)</span>
        <span class="hd-rif">Web Bonding, C.A. - RIF: J-50804362-6</span>
        <span class="hd-pag">Pag. ${pagNum}/${totalPags}</span>
      </div>
      <div class="hd-meta-2">
        <span class="hd-cli">${esc(clienteLinea || 'Cliente')}</span>
        <span class="hd-fec">Fecha:&nbsp;&nbsp;${esc(fmtFechaSlash(d.fecha_emision))}</span>
      </div>
      <div class="hd-banda">${esc(bandaTxt)}</div>
      <div class="hd-sub">${esc(subTxt)}</div>
    </div>`;
}

function pieHtml() {
  return `
    <div class="ft">
      <div class="ft-1">WhatsApp: +58-422-057-9731 · E-mail: webbonding21@gmail.com; williamscesar21@gmail.com</div>
      <div class="ft-2">Web Bonding, C.A. - RIF: J-50804362-6 - Acarigua-Araure, estado Portuguesa, Venezuela</div>
    </div>`;
}

function tablaItemsHtml({ titulo, items, startNum, sumaTitulo, sumaSub, sumaVal, ivaVal, regTitulo, regSub, regVal, incluyeIva, compacta, colPrecioLabel }) {
  const filas = items.map((it, i) => `
    <tr class="${compacta ? 'is-compacta' : ''}">
      <td class="col-num">${startNum + i}</td>
      <td class="col-desc">
        <div class="it-tit">${esc(it.titulo)}</div>
        ${it.descripcion ? `<div class="it-sub">${esc(it.descripcion)}</div>` : ''}
      </td>
      <td class="col-val">${fmtUsd(it.precio_sin_iva)}</td>
    </tr>`).join('');

  return `
    <table class="tbl-items">
      <thead>
        <tr class="row-sec"><th colspan="3">${esc(titulo)}</th></tr>
        <tr class="row-head">
          <th class="col-num">ITEM</th>
          <th class="col-desc">DESCRIPCION</th>
          <th class="col-val">${esc(colPrecioLabel)}</th>
        </tr>
      </thead>
      <tbody>
        ${filas}
      </tbody>
      <tfoot>
        <tr class="row-sum">
          <td colspan="2">
            <div class="sum-tit">${esc(sumaTitulo)}</div>
            <div class="sum-sub">${esc(sumaSub)}</div>
          </td>
          <td class="sum-val">${fmtUsd(sumaVal)}</td>
        </tr>
        ${incluyeIva ? `
          <tr class="row-iva">
            <td colspan="2">
              <div class="sum-tit">IVA (16 %)</div>
              <div class="sum-sub">Impuesto al Valor Agregado sobre ${fmtUsd(sumaVal)}</div>
            </td>
            <td class="sum-val">+ ${fmtUsd(ivaVal)}</td>
          </tr>
          <tr class="row-reg">
            <td colspan="2">
              <div class="sum-tit">${esc(regTitulo)}</div>
              <div class="sum-sub">${esc(regSub)}</div>
            </td>
            <td class="sum-val">${fmtUsd(regVal)}</td>
          </tr>` : ''}
      </tfoot>
    </table>`;
}

export function generarHtmlCotizacion(datos, { baseUrl = '', autoPrint = false } = {}) {
  const d = datos || {};
  const c = calcularCotizacion(d);
  const origen = baseUrl || (typeof window !== 'undefined' ? window.location.origin : 'https://webbonding.net');
  const logoUrl = `${origen}/img/webbonding-cotizacion-logo.png`;
  const monedaTag = d.moneda === 'USDT' ? 'USDT' : 'US$';
  const colPrecio = c.incluyeIva ? `SIN IVA (${monedaTag})` : `MONTO (${monedaTag})`;
  const etiquetaIva = c.incluyeIva ? 'CON IVA' : 'SIN IVA';
  const etiquetaIvaProsa = c.incluyeIva ? 'con IVA' : 'sin IVA';
  const descPctFmt = fmtUsd(c.descPct).replace(',00', '');
  const op1Count = (d.op1_items || []).length;
  const op2Count = (d.op2_items || []).length;
  const compacta1 = op1Count >= 11;
  const totalPags = c.tieneOp2 ? 4 : 3;

  const tituloDoc = `Cotizacion_${String(d.cliente_nombre || 'WebBonding').replace(/[^a-zA-Z0-9_-]+/g, '_')}_Web_Bonding`;

  // ── Bloque de Oferta Especial o Resumen de Inversión ──
  const bloqueOfertaHtml = c.descPct > 0 ? `
    <div class="oferta-box">
      <div class="oferta-hd">2. ${esc((d.descuento_etiqueta || 'OFERTA ESPECIAL').toUpperCase())} · ${descPctFmt} % DE DESCUENTO${c.tieneOp2 ? ' EN AMBAS OPCIONES' : ''}</div>
      <div class="oferta-intro">
        Por ${esc(d.descuento_etiqueta || 'Oferta Especial')} de Web Bonding (válida por ${d.validez_dias || 15} días), aplicamos un ${descPctFmt} % de descuento directo sobre el Total Regular ${etiquetaIvaProsa}.
      </div>
      <table class="tbl-oferta">
        <thead>
          <tr>
            <th>OPCIÓN Y EQUIVALENTE EN OFERTA</th>
            <th class="r">PRECIO REGULAR</th>
            <th class="r">DTO. −${descPctFmt} %</th>
            <th class="r col-fin">${esc((d.descuento_etiqueta || 'OFERTA ESPECIAL').toUpperCase())}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <div class="of-nom">${esc(d.op1_nombre || 'Opción 1')} (ítems 1 al ${op1Count})</div>
              ${c.incluyeIva ? `<div class="of-sub">En oferta: ${fmtUsd(c.op1FinSinIva)} sin IVA + ${fmtUsd(c.op1FinIva)} de IVA</div>` : ''}
            </td>
            <td class="r">${monedaTag} ${fmtUsd(c.op1Reg)}</td>
            <td class="r of-dto">− ${fmtUsd(c.op1Dto)}</td>
            <td class="r of-tot">${monedaTag} ${fmtUsd(c.op1Fin)}</td>
          </tr>
          ${c.tieneOp2 ? `
          <tr>
            <td>
              <div class="of-nom">${esc(d.op2_nombre || 'Opción 2')} (ítems 1 al ${op1Count + op2Count})</div>
              ${c.incluyeIva ? `<div class="of-sub">En oferta: ${fmtUsd(c.op2FinSinIva)} sin IVA + ${fmtUsd(c.op2FinIva)} de IVA</div>` : ''}
            </td>
            <td class="r">${monedaTag} ${fmtUsd(c.op2Reg)}</td>
            <td class="r of-dto">− ${fmtUsd(c.op2Dto)}</td>
            <td class="r of-tot">${monedaTag} ${fmtUsd(c.op2Fin)}</td>
          </tr>` : ''}
        </tbody>
      </table>
      <div class="oferta-vig">VIGENCIA DE LA OFERTA: Plazo de ${d.validez_dias || 15} días continuos después de entregada esta cotización.</div>
    </div>` : (c.tieneOp2 ? `
    <div class="oferta-box">
      <div class="oferta-hd">2. RESUMEN DE INVERSIÓN · ${etiquetaIva}</div>
      <table class="tbl-oferta">
        <thead>
          <tr>
            <th>OPCIÓN</th>
            <th class="r">${c.incluyeIva ? 'SUBTOTAL SIN IVA' : 'SUBTOTAL'}</th>
            ${c.incluyeIva ? '<th class="r">IVA (16 %)</th>' : ''}
            <th class="r col-fin">TOTAL ${etiquetaIva}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><div class="of-nom">${esc(d.op1_nombre || 'Opción 1')} (ítems 1 al ${op1Count})</div></td>
            <td class="r">${monedaTag} ${fmtUsd(c.op1Sub)}</td>
            ${c.incluyeIva ? `<td class="r">+ ${fmtUsd(c.op1Iva)}</td>` : ''}
            <td class="r of-tot">${monedaTag} ${fmtUsd(c.op1Fin)}</td>
          </tr>
          <tr>
            <td><div class="of-nom">${esc(d.op2_nombre || 'Opción 2')} (ítems 1 al ${op1Count + op2Count})</div></td>
            <td class="r">${monedaTag} ${fmtUsd(c.op2Sub)}</td>
            ${c.incluyeIva ? `<td class="r">+ ${fmtUsd(c.op2Iva)}</td>` : ''}
            <td class="r of-tot">${monedaTag} ${fmtUsd(c.op2Fin)}</td>
          </tr>
        </tbody>
      </table>
      <div class="oferta-vig">VALIDEZ DE LA COTIZACIÓN: ${d.validez_dias || 15} días continuos desde su fecha de emisión.</div>
    </div>` : '');

  const bloqueComoYCondHtml = `
    ${(d.como_funciona || []).length ? `
      <div class="sec-box-title">3. Cómo funciona</div>
      <div class="sec-box-body">
        ${(d.como_funciona || []).map((l, i) => `<p>• ${esc(l)}${i === -1 ? '' : ''}</p>`).join('')}
      </div>` : ''}
    ${(d.condiciones_comerciales || []).length ? `
      <div class="sec-box-title">4. Condiciones Comerciales</div>
      <div class="sec-box-body">
        ${(d.condiciones_comerciales || []).map((l) => `<p>${esc(l)}</p>`).join('')}
      </div>` : ''}`;

  // ── Página 1 ──
  const subPag1 = c.incluyeIva
    ? `MONTOS EN DÓLARES (${d.moneda || 'BCV'}) · PRECIOS DE CADA ÍTEM SIN IVA · EL IVA SE SUMA AL FINAL`
    : `MONTOS EN ${monedaTag} · DESGLOSE DE ALCANCE DEL DESARROLLO`;

  const pagina1 = `
    <section class="page">
      ${cabeceraHtml(d, 1, totalPags, 'ESTIMACION DE PROYECTO', subPag1, logoUrl)}
      <div class="content">
        <div class="intro-tit">Tenemos el gusto de presentar nuestra mejor oferta para el desarrollo de:</div>
        <div class="intro-proy">${esc(d.titulo_proyecto || 'Proyecto de Software a Medida')}</div>
        ${tablaItemsHtml({
          titulo: `1. Alcance del Desarrollo · ${d.op1_nombre || 'Opción 1'}`,
          items: d.op1_items || [],
          startNum: 1,
          sumaTitulo: `SUMA DE LOS ÍTEMS 1 AL ${op1Count} · ${c.tieneOp2 ? 'OPCIÓN 1 ' : ''}${c.incluyeIva ? 'SIN IVA' : 'SUBTOTAL'}`,
          sumaSub: c.incluyeIva ? 'Subtotal del desarrollo antes del IVA' : `Total del desarrollo en ${monedaTag}`,
          sumaVal: c.op1Sub,
          ivaVal: c.op1Iva,
          regTitulo: `TOTAL REGULAR ${c.tieneOp2 ? 'OPCIÓN 1 · ' : ''}${etiquetaIva}`,
          regSub: `${fmtUsd(c.op1Sub)} sin IVA + ${fmtUsd(c.op1Iva)} de IVA`,
          regVal: c.op1Reg,
          incluyeIva: c.incluyeIva,
          compacta: compacta1,
          colPrecioLabel: colPrecio,
        })}
        ${!c.tieneOp2 ? `${bloqueOfertaHtml}${bloqueComoYCondHtml}` : ''}
      </div>
      ${pieHtml()}
    </section>`;

  // ── Página 2 (solo si hay Opción 2) ──
  const pagina2 = c.tieneOp2 ? `
    <section class="page">
      ${cabeceraHtml(
        d,
        2,
        totalPags,
        'ESTIMACION DE PROYECTO',
        `${(d.op2_corto || 'OPCIÓN 2 · APP NATIVA').toUpperCase()}${c.descPct > 0 ? ` · ${(d.descuento_etiqueta || 'OFERTA ESPECIAL').toUpperCase()}` : ' · RESUMEN DE INVERSIÓN'}`,
        logoUrl,
      )}
      <div class="content">
        ${tablaItemsHtml({
          titulo: `1. Alcance del Desarrollo · ${d.op2_nombre || 'Opción 2 · App Nativa'} (continuación)`,
          items: d.op2_items || [],
          startNum: op1Count + 1,
          sumaTitulo: `SUMA DE LOS ÍTEMS 1 AL ${op1Count + op2Count} · OPCIÓN 2 ${c.incluyeIva ? 'SIN IVA' : 'SUBTOTAL'}`,
          sumaSub: `Incluye toda la Opción 1 (${fmtUsd(c.op1Sub)}) + adicionales Opción 2 (${fmtUsd(c.op2Extra)})`,
          sumaVal: c.op2Sub,
          ivaVal: c.op2Iva,
          regTitulo: `TOTAL REGULAR OPCIÓN 2 · ${etiquetaIva}`,
          regSub: `${fmtUsd(c.op2Sub)} sin IVA + ${fmtUsd(c.op2Iva)} de IVA`,
          regVal: c.op2Reg,
          incluyeIva: c.incluyeIva,
          compacta: false,
          colPrecioLabel: colPrecio,
        })}
        ${bloqueOfertaHtml}
        ${bloqueComoYCondHtml}
      </div>
      ${pieHtml()}
    </section>` : '';

  // ── Página Modalidades de Pago (Pág 3 si 2 opciones, Pág 2 si 1 opción) ──
  const pagModNum = c.tieneOp2 ? 3 : 2;
  const subMod = c.tieneOp2
    ? `${c.descPct > 0 ? `${(d.descuento_etiqueta || 'OFERTA ESPECIAL').toUpperCase()} · ` : ''}${d.op1_corto || 'OPCIÓN 1'}: ${monedaTag} ${fmtUsd(c.op1Fin)} · ${d.op2_corto || 'OPCIÓN 2'}: ${monedaTag} ${fmtUsd(c.op2Fin)} · ${etiquetaIva}`
    : `${c.descPct > 0 ? `${(d.descuento_etiqueta || 'OFERTA ESPECIAL').toUpperCase()} · ` : ''}TOTAL: ${monedaTag} ${fmtUsd(c.op1Fin)} · ${etiquetaIva}`;

  const modsHtml = (d.modalidades_pago || []).map((mod) => {
    const hitos = mod.hitos || [];
    const montos1 = repartirCuotas(c.op1Fin, hitos);
    const montos2 = c.tieneOp2 ? repartirCuotas(c.op2Fin, hitos) : [];
    return `
      <div class="mod-box">
        <div class="mod-hd${mod.destacada ? ' is-dest' : ''}">
          <span>${esc(mod.titulo)}</span>
          ${mod.etiqueta ? `<span class="mod-tag">${esc(mod.etiqueta)}</span>` : ''}
        </div>
        ${mod.descripcion ? `<div class="mod-desc">${esc(mod.descripcion)}</div>` : ''}
        <table class="tbl-mod">
          <thead>
            <tr>
              <th class="m-pago">PAGO</th>
              <th>CUÁNDO SE PAGA</th>
              <th class="m-pct">%</th>
              <th class="m-val">${c.tieneOp2 ? 'OPCIÓN 1' : `MONTO (${monedaTag})`}</th>
              ${c.tieneOp2 ? '<th class="m-val m-val-2">OPCIÓN 2</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${hitos.map((h, hi) => `
              <tr>
                <td class="m-pago">${esc(h.pago)}</td>
                <td>${esc(h.cuando)}</td>
                <td class="m-pct">${h.pct}%</td>
                <td class="m-val">${fmtUsd(montos1[hi])}</td>
                ${c.tieneOp2 ? `<td class="m-val m-val-2">${fmtUsd(montos2[hi])}</td>` : ''}
              </tr>`).join('')}
          </tbody>
        </table>
        ${mod.tiempo_estimado ? `<div class="mod-foot">${esc(mod.tiempo_estimado)}</div>` : ''}
      </div>`;
  }).join('');

  const paginaModalidades = `
    <section class="page">
      ${cabeceraHtml(d, pagModNum, totalPags, 'MODALIDADES DE PAGO', subMod, logoUrl)}
      <div class="content">
        <div class="mod-intro">
          En Web Bonding trabajamos por etapas: usted paga a medida que prueba avances reales de su proyecto.
          Escoja la modalidad que mejor se adapte a su presupuesto; el desarrollo inicia con el primer pago y la publicación se realiza con el último.
        </div>
        ${modsHtml}
      </div>
      ${pieHtml()}
    </section>`;

  // ── Página Final: Mantenimiento + Condiciones + CTA ──
  const mantHeaderLine = c.tieneOp2
    ? `${d.mant_titulo || 'Servicio técnico y mantenimiento'} · ${monedaTag} ${fmtUsd(c.mant1)}/mes (Opción 1) | ${monedaTag} ${fmtUsd(c.mant2)}/mes (Opción 2) · ${etiquetaIvaProsa}`
    : `${d.mant_titulo || 'Servicio técnico y mantenimiento'} · ${monedaTag} ${fmtUsd(c.mant1)}/mes · ${etiquetaIvaProsa}`;

  const paginaFinal = `
    <section class="page">
      ${cabeceraHtml(
        d,
        totalPags,
        totalPags,
        'SERVICIO TÉCNICO Y MANTENIMIENTO',
        'Y CONDICIONES QUE APLICAN A TODAS LAS MODALIDADES',
        logoUrl,
      )}
      <div class="content">
        <table class="tbl-mant">
          <thead>
            <tr class="row-sec"><th colspan="${c.tieneOp2 ? 4 : 3}">${esc(mantHeaderLine)}</th></tr>
            <tr class="row-head">
              <th style="width:20%">PERÍODO</th>
              <th>PAGANDO POR ADELANTADO</th>
              <th class="r" style="width:18%">${c.tieneOp2 ? 'OPCIÓN 1' : `TOTAL (${monedaTag})`}</th>
              ${c.tieneOp2 ? '<th class="r m-val-2" style="width:18%">OPCIÓN 2</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${c.tablaMant.map((row, idx) => `
              <tr class="${idx % 2 === 0 ? 'is-alt' : ''}">
                <td><b>${esc(row.periodo)}</b></td>
                <td class="c">${esc(row.desc)}</td>
                <td class="r"><b>${fmtUsd(row.op1)}</b></td>
                ${c.tieneOp2 ? `<td class="r m-val-2"><b>${fmtUsd(row.op2)}</b></td>` : ''}
              </tr>`).join('')}
          </tbody>
        </table>
        ${d.mant_descripcion ? `<div class="mant-nota">${esc(d.mant_descripcion)}</div>` : ''}

        <table class="tbl-cond">
          <thead>
            <tr class="row-sec"><th colspan="2">Condiciones que aplican a todas las modalidades</th></tr>
            <tr class="row-head">
              <th style="width:25%">CONCEPTO</th>
              <th>DETALLE</th>
            </tr>
          </thead>
          <tbody>
            ${(d.condiciones_generales || []).map((cg, idx) => `
              <tr class="${idx % 2 === 0 ? 'is-alt' : ''}">
                <td><b>${esc(cg.concepto)}</b></td>
                <td>${esc(cg.detalle)}</td>
              </tr>`).join('')}
          </tbody>
        </table>

        <div class="cta-box">
          <div class="cta-tit">${esc(d.cta_titulo || '¿Con cuál opción activamos su proyecto?')}</div>
          <div class="cta-sub">${esc(d.cta_subtitulo || 'Escríbanos y arrancamos esta semana con su plataforma.')}</div>
        </div>
      </div>
      ${pieHtml()}
    </section>`;

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${esc(tituloDoc)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Poppins:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700&display=swap" rel="stylesheet" />
<style>
  @page { size: letter; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: #E7E7EB;
    font-family: 'Poppins', -apple-system, BlinkMacSystemFont, sans-serif;
    color: #000000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    position: relative;
    width: 8.5in;
    min-height: 11in;
    height: 11in;
    margin: 14px auto;
    padding: 0.42in 0.70in 0.85in 0.70in;
    background: #FFFFFF;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
  }
  .page:last-child { page-break-after: auto; break-after: auto; }
  @media print {
    html, body { background: #FFFFFF; }
    .page { margin: 0; border: 0; }
  }

  /* ── Cabecera idéntica al formato oficial Web Bonding ── */
  .hd-logo { margin-bottom: 10px; }
  .hd-logo img { height: 42px; width: auto; display: block; }
  .hd-line-mag { height: 1.4px; background: #D86ECC; margin-bottom: 3px; }
  .hd-line-teal { height: 1.4px; background: #156082; margin-bottom: 12px; }
  .hd-meta-1 {
    display: flex; justify-content: space-between; align-items: baseline;
    font-size: 8.4px; line-height: 1.3; margin-bottom: 4px;
  }
  .hd-senor { font-style: italic; color: #111; }
  .hd-rif { font-weight: 700; }
  .hd-pag { font-weight: 700; color: #2E37FF; }
  .hd-meta-2 {
    display: flex; justify-content: space-between; align-items: baseline;
    font-size: 9.2px; line-height: 1.3; margin-bottom: 8px;
  }
  .hd-cli { font-weight: 700; font-style: italic; }
  .hd-fec { font-weight: 400; white-space: nowrap; }
  .hd-banda {
    background: #ADADAD;
    color: #000000;
    text-align: center;
    font-size: 9.4px;
    font-weight: 700;
    font-style: italic;
    padding: 3.5px 8px;
    letter-spacing: 0.2px;
  }
  .hd-sub {
    text-align: center;
    font-size: 8.6px;
    font-weight: 700;
    padding: 4px 4px 6px;
    letter-spacing: 0.1px;
  }

  /* ── Contenido centrado al ancho exacto del marco de tablas ── */
  .content { width: 88%; margin: 0 auto; }
  .intro-tit, .intro-proy {
    text-align: center; font-size: 9.2px; font-weight: 700; line-height: 1.42;
  }
  .intro-proy { margin-bottom: 8px; }

  /* ── Tabla de ítems ── */
  table { width: 100%; border-collapse: collapse; }
  .tbl-items { border: 1.5px solid #000000; margin-bottom: 10px; }
  .tbl-items th, .tbl-items td { border: 0.6px solid #000000; vertical-align: middle; }
  .tbl-items .row-sec th {
    text-align: left; font-size: 9px; font-weight: 700; padding: 3.5px 6px;
    background: #FFFFFF; border-bottom: 1.4px solid #000000;
  }
  .tbl-items .row-head th {
    font-size: 8.8px; font-weight: 700; padding: 3.5px 6px;
    background: #FFFFFF; border-bottom: 1.4px solid #000000;
  }
  .tbl-items tbody tr { background: #F2F2F2; }
  .tbl-items tbody td { padding: 4px 6px; }
  .tbl-items tbody tr.is-compacta td { padding: 2.6px 5.5px; }
  .col-num { width: 10%; text-align: center; font-weight: 700; font-size: 8.8px; }
  .col-desc { text-align: left; }
  .col-val { width: 18%; text-align: right; font-weight: 700; font-size: 8.8px; white-space: nowrap; }
  .it-tit { font-weight: 700; font-size: 8.6px; line-height: 1.25; }
  .it-sub { font-weight: 400; font-size: 8px; line-height: 1.24; color: #1A1A1A; margin-top: 1px; }
  .is-compacta .it-tit { font-size: 8.2px; }
  .is-compacta .it-sub { font-size: 7.5px; }

  .tbl-items tfoot tr td { padding: 4.5px 6px; border-top: 1.3px solid #000000; }
  .row-sum { background: #E5E5E5; }
  .row-iva { background: #F5F5F5; }
  .row-reg { background: #E5E5E5; }
  .sum-tit { font-size: 8.8px; font-weight: 700; color: #2E37FF; line-height: 1.25; }
  .sum-sub { font-size: 7.6px; font-style: italic; color: #595959; line-height: 1.2; }
  .sum-val { text-align: right; font-size: 10px; font-weight: 700; color: #2E37FF; white-space: nowrap; }

  /* ── Oferta Especial / Resumen ── */
  .oferta-box { border: 1.5px solid #156082; margin: 10px 0; }
  .oferta-hd {
    background: #156082; color: #FFFFFF; font-size: 9px; font-weight: 700;
    padding: 4.5px 8px; letter-spacing: 0.2px;
  }
  .oferta-intro {
    padding: 5px 8px; font-size: 8px; line-height: 1.35; background: #FFFFFF;
    border-bottom: 0.7px solid #156082;
  }
  .tbl-oferta th, .tbl-oferta td {
    padding: 4.5px 6px; border: 0.6px solid #156082; font-size: 8.2px;
  }
  .tbl-oferta thead tr { background: #DCEBF2; }
  .tbl-oferta thead th { font-weight: 700; color: #156082; text-align: left; }
  .tbl-oferta tbody tr { background: #FFFFFF; }
  .tbl-oferta tbody td:last-child { background: #EBF4F8; }
  .of-nom { font-weight: 700; color: #156082; font-size: 8.4px; }
  .of-sub { font-size: 7.4px; font-style: italic; color: #595959; }
  .of-dto { font-weight: 700; color: #BF1919; white-space: nowrap; }
  .of-tot { font-weight: 700; color: #2E37FF; font-size: 9.6px; white-space: nowrap; }
  .oferta-vig {
    background: #EBF4F8; color: #156082; text-align: center;
    font-size: 8px; font-weight: 700; padding: 4px 8px; border-top: 1px solid #156082;
  }

  /* ── Secciones 3 y 4 ── */
  .sec-box-title {
    border: 1.4px solid #000000; padding: 3.5px 7px; font-size: 9px; font-weight: 700;
    margin-top: 9px; margin-bottom: 4px; background: #FFFFFF;
  }
  .sec-box-body { padding: 0 3px; font-size: 8px; line-height: 1.42; color: #111111; }
  .sec-box-body p { margin: 0 0 3.5px; }

  /* ── Página Modalidades ── */
  .mod-intro {
    text-align: center; font-size: 8.8px; line-height: 1.44; margin: 2px 0 11px; color: #111111;
  }
  .mod-box { border: 1.5px solid #000000; margin-bottom: 11px; }
  .mod-hd {
    display: flex; justify-content: space-between; align-items: center;
    padding: 3.5px 7px; font-size: 8.8px; font-weight: 700;
    border-bottom: 0.7px solid #000000; background: #FFFFFF;
  }
  .mod-hd.is-dest { background: #E5E5E5; color: #156082; }
  .mod-tag { font-size: 7.6px; font-weight: 700; letter-spacing: 0.4px; color: #156082; }
  .mod-desc {
    padding: 3.5px 7px; font-size: 8px; font-style: italic; color: #595959;
    border-bottom: 1px solid #000000; background: #FFFFFF;
  }
  .tbl-mod th, .tbl-mod td {
    padding: 3.5px 6px; font-size: 8.2px; border: 0.6px solid #000000;
  }
  .tbl-mod thead th { font-weight: 700; text-align: left; border-bottom: 1px solid #000000; }
  .tbl-mod .m-pago { width: 15%; text-align: center; font-weight: 700; white-space: nowrap; }
  .tbl-mod .m-pct { width: 9%; text-align: center; font-weight: 700; color: #156082; }
  .tbl-mod .m-val { width: 16%; text-align: right; font-weight: 700; white-space: nowrap; }
  .tbl-mod .m-val-2 { color: #156082; }
  .mod-foot {
    background: #F2F2F2; color: #156082; font-size: 8px; font-style: italic;
    padding: 3.5px 7px; border-top: 1px solid #000000;
  }

  /* ── Página Mantenimiento + Condiciones + CTA ── */
  .tbl-mant, .tbl-cond { border: 1.5px solid #000000; margin-bottom: 7px; }
  .tbl-mant th, .tbl-mant td, .tbl-cond th, .tbl-cond td {
    border: 0.6px solid #000000; padding: 4px 6px; font-size: 8.2px;
  }
  .tbl-mant .row-sec th, .tbl-cond .row-sec th {
    text-align: left; font-size: 8.6px; font-weight: 700; border-bottom: 1.3px solid #000000;
  }
  .tbl-mant .row-head th, .tbl-cond .row-head th {
    font-size: 8.2px; font-weight: 700; border-bottom: 1.3px solid #000000; text-align: left;
  }
  .tbl-mant tr.is-alt td, .tbl-cond tr.is-alt td { background: #F2F2F2; }
  .tbl-mant .m-val-2 { color: #156082; }
  .mant-nota {
    font-size: 7.9px; font-style: italic; color: #595959; line-height: 1.38; margin: 2px 0 12px;
  }
  .tbl-cond td { line-height: 1.34; }
  .cta-box {
    margin-top: 14px; background: #156082; color: #FFFFFF;
    text-align: center; padding: 13px 16px;
  }
  .cta-tit { font-size: 10.5px; font-weight: 700; margin-bottom: 3px; }
  .cta-sub { font-size: 8.8px; font-weight: 400; }

  .r { text-align: right !important; }
  .c { text-align: center !important; }

  /* ── Pie fijo en cada página ── */
  .ft {
    position: absolute; left: 0.70in; right: 0.70in; bottom: 0.34in;
    text-align: center; color: #595959;
  }
  .ft-1 { font-size: 8.6px; font-weight: 700; margin-bottom: 2px; }
  .ft-2 { font-size: 7.8px; font-weight: 700; }
</style>
</head>
<body>
  ${pagina1}
  ${pagina2}
  ${paginaModalidades}
  ${paginaFinal}
  ${autoPrint ? `<script>window.addEventListener('load', () => { setTimeout(() => { window.print(); }, 350); });</script>` : ''}
</body>
</html>`;
}

export function imprimirCotizacionPdf(datos) {
  const html = generarHtmlCotizacion(datos, { autoPrint: true });
  const win = window.open('', '_blank', 'width=940,height=1100');
  if (!win) {
    // Fallback si el navegador bloqueó ventanas emergentes: descarga archivo HTML imprimible
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Cotizacion_${String(datos?.cliente_nombre || 'WebBonding').replace(/[^a-zA-Z0-9_-]+/g, '_')}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}
