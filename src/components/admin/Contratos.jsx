/* eslint-disable react/prop-types */
// /admin/contratos: los sobres de firma electrónica (webbonding.net/firmar). Un sobre lleva uno o varios PDF y sus
// firmantes; mientras es borrador se cambia todo, y al enviarlo queda fijo: cada documento con su resumen SHA-256 y la
// bitácora encadenada. Desde aquí se reenvía el enlace (o se copia para mandarlo por WhatsApp), se anula, y al final se
// baja el PDF firmado con su constancia y su sello de tiempo. Todo pasa por la función «firmas» (src/lib/firmas.js).
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle, FiArrowDown, FiArrowLeft, FiArrowUp, FiBell, FiCheck, FiCheckCircle, FiCopy, FiDollarSign, FiDownload, FiEdit2, FiFilePlus, FiFileText, FiPlus,
  FiRefreshCw, FiSend, FiSlash, FiTrash2, FiUpload, FiUserPlus, FiX,
} from 'react-icons/fi';
import {
  anularSobre, bajarArchivo, borrarPago, borrarSobre, cerrarSobre, detalleSobre, enviarResumenPagos, enviarSobre, fechaCorta, fechaHora,
  guardarPago, guardarSobre, listarSobres, quitarFacturaPago, recordarFirmante, recordarPago,
} from '../../lib/firmas';
import '../../assets/Contratos.css';

const ESTADOS = {
  borrador: { t: 'Borrador', tono: 'gris' },
  enviado: { t: 'Esperando firmas', tono: 'ambar' },
  completado: { t: 'Firmado por todos', tono: 'verde' },
  anulado: { t: 'Anulado', tono: 'rojo' },
};
const FIRMANTE = {
  pendiente: { t: 'Sin abrir', tono: 'gris' }, visto: { t: 'Lo abrió', tono: 'ambar' },
  firmado: { t: 'Firmó', tono: 'verde' }, rechazado: { t: 'No aceptó', tono: 'rojo' },
};
const ESTADO_PAGO = {
  pendiente: { t: 'Pendiente', tono: 'ambar' },
  pagado: { t: 'Pagado', tono: 'verde' },
};
// quien firma por Web Bonding (datos del documento constitutivo)
const WB = { nombre: 'WILLIAMS JESÚS BRICEÑO CÉSAR', cedula: 'V-31.491.968', correo: 'webbonding21@gmail.com', telefono: '', caracter: 'Director de Web Bonding, C.A.' };
const VACIO = { nombre: '', cedula: '', correo: '', telefono: '', caracter: '' };
const PAGO_VACIO = {
  id: null, titulo: '', porcentaje: '', monto: '', fecha_vencimiento: '', estado: 'pendiente', pagado_en: '',
  numero_factura: '', nota: '', requiere_avance: false, avance_entregado: false, avance_entregado_en: '', recordar_auto: true,
};
const PLANTILLA_40_40_20 = () => ([
  { ...PAGO_VACIO, titulo: '1.º pago · Inicial (40 %)', porcentaje: '40', estado: 'pagado', requiere_avance: false },
  { ...PAGO_VACIO, titulo: '2.º pago · Avance (40 %)', porcentaje: '40', estado: 'pendiente', requiere_avance: true },
  { ...PAGO_VACIO, titulo: '3.º pago · Entrega final (20 %)', porcentaje: '20', estado: 'pendiente', requiere_avance: true },
]);
const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const diasHasta = (ymd) => {
  if (!ymd) return null;
  const a = String(ymd).slice(0, 10).split('-').map(Number);
  const b = hoyLocal().split('-').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return null;
  return Math.round((Date.UTC(a[0], a[1] - 1, a[2]) - Date.UTC(b[0], b[1] - 1, b[2])) / 86400000);
};

export default function Contratos() {
  const [vista, setVista] = useState({ que: 'lista' }); // lista · ver {id} · editar {sobre|null}
  const [aviso, setAviso] = useState('');
  const volver = () => setVista({ que: 'lista' });
  return (
    <div className="ct">
      {aviso && <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {aviso}</p>}
      {vista.que === 'lista' && <Lista abrir={(id) => { setAviso(''); setVista({ que: 'ver', id }); }} nuevo={() => { setAviso(''); setVista({ que: 'editar', d: null }); }} avisar={setAviso} />}
      {vista.que === 'ver' && <Detalle id={vista.id} volver={volver} editar={(d) => setVista({ que: 'editar', d })} avisar={setAviso} />}
      {vista.que === 'editar' && (
        <Editor d={vista.d} volver={() => (vista.d ? setVista({ que: 'ver', id: vista.d.sobre.id }) : volver())}
          listo={(d) => { setAviso('Guardado. Revísalo y, cuando esté bien, envíalo a firmar.'); setVista({ que: 'ver', id: d.sobre.id }); }} />
      )}
    </div>
  );
}

function Chip({ e, mapa = ESTADOS }) {
  const x = mapa[e] ?? { t: e, tono: 'gris' };
  return <span className={`ct-chip is-${x.tono}`}>{x.t}</span>;
}

// ── La lista ─────────────────────────────────────────────────────────────────────────────────────────────────
function Lista({ abrir, nuevo, avisar }) {
  const [sobres, setSobres] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [enviandoResumen, setEnviandoResumen] = useState(false);
  const [filtro, setFiltro] = useState('todos');
  const [buscar, setBuscar] = useState('');
  const cargar = useCallback(async () => {
    setCargando(true);
    try { setSobres(await listarSobres()); setError(''); } catch (e) { setError(e.message); setSobres((s) => s ?? []); }
    setCargando(false);
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const mandarResumen = async () => {
    setEnviandoResumen(true); setError(''); avisar('');
    try {
      const r = await enviarResumenPagos(true);
      if (r.enviado) {
        const partes = [
          r.listos?.length ? `${r.listos.length} listo${r.listos.length === 1 ? '' : 's'} para cobrar` : '',
          r.falta_avance?.length ? `${r.falta_avance.length} avance${r.falta_avance.length === 1 ? '' : 's'} por entregar` : '',
        ].filter(Boolean).join(' · ');
        avisar(`Resumen enviado a ${r.destinatario} (${partes}).`);
      } else {
        avisar(r.motivo || 'No hay pagos vencidos ni próximos en los próximos 3 días.');
      }
    } catch (e) { setError(e.message); }
    setEnviandoResumen(false);
  };

  const visibles = useMemo(() => (sobres ?? []).filter((s) => (filtro === 'todos' || s.estado === filtro)
    && (!buscar || `${s.codigo} ${s.titulo} ${s.nombres ?? ''}`.toLowerCase().includes(buscar.toLowerCase()))), [sobres, filtro, buscar]);

  return (
    <>
      <div className="pn-cab">
        <div>
          <h1>Contratos</h1>
          <p>Sobres para firmar en webbonding.net/firmar: cada firmante entra con su enlace, escribe su cédula, dibuja su firma y
            confirma con un código. Al final llega a todos el PDF firmado con su constancia y su sello de tiempo.</p>
        </div>
        <div className="pn-cab__acc">
          <button type="button" className="pn-ico" onClick={cargar} aria-label="Actualizar" title="Actualizar" disabled={cargando}>
            <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
          </button>
          <button type="button" className="ld-btn" onClick={mandarResumen} disabled={enviandoResumen}
            title="Envía el resumen de pagos vencidos y próximos únicamente a tu correo (webbonding21@gmail.com)">
            <FiBell aria-hidden="true" /> {enviandoResumen ? 'Enviando…' : 'Resumen de pagos'}
          </button>
          <button type="button" className="ld-btn ld-btn--primario" onClick={nuevo}><FiPlus aria-hidden="true" /> Nuevo sobre</button>
        </div>
      </div>
      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      <div className="ct-filtros">
        <input className="ld-campo" type="search" placeholder="Buscar por código, título o firmante" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <select className="ld-campo" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Estado">
          <option value="todos">Todos</option>
          {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}
        </select>
      </div>
      {sobres === null ? <p className="pn-nota">Cargando…</p> : !visibles.length ? (
        <div className="ct-vacio">
          <FiFileText aria-hidden="true" />
          <p>{sobres.length ? 'Ningún sobre con ese filtro.' : 'Todavía no hay sobres. Arma el primero con los PDF del contrato y quiénes firman.'}</p>
          {!sobres.length && <button type="button" className="ld-btn ld-btn--primario" onClick={nuevo}><FiPlus aria-hidden="true" /> Nuevo sobre</button>}
        </div>
      ) : (
        <ul className="ct-lista">
          {visibles.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => abrir(s.id)}>
                <span className="ct-lista__cod">{s.codigo}</span>
                <span className="ct-lista__tit"><b>{s.titulo}</b><i>{s.nombres || 'Sin firmantes'}</i></span>
                <span className="ct-lista__prog" title={`${s.firmados} de ${s.firmantes} firmaron`}>
                  <span className="ct-barra"><span style={{ width: `${s.firmantes ? (100 * s.firmados) / s.firmantes : 0}%` }} /></span>
                  {s.firmados}/{s.firmantes}
                </span>
                <span className="ct-lista__est">
                  <Chip e={s.estado} />
                  {s.pagos > 0 && (
                    <span className={`ct-chip is-${s.pagos_pagados === s.pagos ? 'verde' : 'gris'}`} title={`${s.pagos_facturas ?? 0} factura(s) PDF cargadas`}>
                      Pagos {s.pagos_pagados ?? 0}/{s.pagos}
                    </span>
                  )}
                  {s.pagos_vencidos > 0 && <span className="ct-chip is-rojo">{s.pagos_vencidos} vencido{s.pagos_vencidos === 1 ? '' : 's'}</span>}
                  {s.pagos_proximos > 0 && <span className="ct-chip is-ambar">{s.pagos_proximos} por cobrar</span>}
                  {s.pagos_falta_avance > 0 && <span className="ct-chip is-ambar">{s.pagos_falta_avance} avance pend.</span>}
                  {s.rechazado && s.estado === 'enviado' && <span className="ct-chip is-rojo">Alguien no aceptó</span>}
                </span>
                <span className="ct-lista__fecha">{fechaHora(s.completado_en ?? s.enviado_en ?? s.creado_en)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ── Un sobre ─────────────────────────────────────────────────────────────────────────────────────────────────
function Detalle({ id, volver, editar, avisar }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [copiado, setCopiado] = useState('');

  const cargar = useCallback(async () => {
    try { setD(await detalleSobre(id)); setError(''); } catch (e) { setError(e.message); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);

  const hacer = async (que, fn, exito) => {
    setOcupado(que); setError(''); avisar('');
    try {
      const r = await fn();
      if (r?.sobre) setD(r);
      if (r?.errores?.length) setError(`Se envió, pero algunos correos no salieron: ${r.errores.join(' · ')}`);
      else if (exito) avisar(exito);
      return r;
    } catch (e) { setError(e.message); return null; } finally { setOcupado(''); }
  };

  if (!d) return error ? <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p> : <p className="pn-nota">Cargando…</p>;
  const { sobre: s, documentos, firmantes, pagos = [], eventos } = d;
  const faltan = firmantes.filter((f) => f.estado !== 'firmado').length;
  const copiar = async (f) => {
    try { await navigator.clipboard.writeText(f.enlace); setCopiado(f.id); setTimeout(() => setCopiado(''), 2000); } catch { window.prompt('Copia el enlace:', f.enlace); }
  };

  return (
    <>
      <button type="button" className="ld-btn ct-volver" onClick={volver}><FiArrowLeft aria-hidden="true" /> Todos los sobres</button>
      <div className="pn-cab">
        <div>
          <p className="ct-cod">{s.codigo} <Chip e={s.estado} /></p>
          <h1>{s.titulo}</h1>
          <p>{s.en_orden ? 'Firman en orden, uno detrás de otro.' : 'Firman todos a la vez.'} Creado el {fechaHora(s.creado_en)}
            {s.enviado_en && ` · enviado el ${fechaHora(s.enviado_en)}`}{s.completado_en && s.estado === 'completado' && ` · firmado por todos el ${fechaHora(s.completado_en)}`}.</p>
        </div>
        <div className="pn-cab__acc ct-acc">
          {s.estado === 'borrador' && (
            <>
              <button type="button" className="ld-btn" onClick={() => {
                if (window.confirm(`¿Borrar el borrador ${s.codigo}? Se borran también sus PDF.`)) hacer('borrar', () => borrarSobre(s.id)).then((r) => r && volver());
              }} disabled={Boolean(ocupado)}><FiTrash2 aria-hidden="true" /> Borrar</button>
              <button type="button" className="ld-btn" onClick={() => editar(d)}><FiEdit2 aria-hidden="true" /> Editar</button>
              <button type="button" className="ld-btn ld-btn--primario" disabled={Boolean(ocupado) || !documentos.length || !firmantes.length}
                onClick={() => window.confirm(`¿Enviar ${s.codigo} a firmar? ${s.en_orden ? `Le llega el enlace a ${firmantes[0]?.nombre}.` : 'Les llega el enlace a todos.'} Después ya no se cambia.`)
                  && hacer('enviar', () => enviarSobre(s.id), 'Enviado. El enlace salió por correo; también lo puedes copiar para mandarlo por WhatsApp.')}>
                <FiSend aria-hidden="true" /> {ocupado === 'enviar' ? 'Enviando…' : 'Enviar a firmar'}
              </button>
            </>
          )}
          {s.estado === 'enviado' && (
            <>
              {!faltan && (
                <button type="button" className="ld-btn ld-btn--primario" disabled={Boolean(ocupado)} onClick={() => hacer('cerrar', () => cerrarSobre(s.id), 'Listo: se cerró, se selló y les llegó a todos.')}>
                  <FiRefreshCw aria-hidden="true" /> {ocupado === 'cerrar' ? 'Cerrando…' : 'Cerrar de nuevo'}
                </button>
              )}
              <button type="button" className="ld-btn" disabled={Boolean(ocupado)} onClick={() => {
                const motivo = window.prompt(`¿Por qué se anula ${s.codigo}? Les llega a los firmantes que ya tenían el enlace.`);
                if (motivo !== null) hacer('anular', () => anularSobre(s.id, motivo), 'Anulado. Los enlaces ya no sirven.');
              }}><FiSlash aria-hidden="true" /> Anular</button>
            </>
          )}
          {s.estado === 'completado' && (
            <>
              <button type="button" className="ld-btn" onClick={() => bajarArchivo(s.id, 'sello').catch((e) => setError(e.message))}><FiDownload aria-hidden="true" /> Sello (.tsr)</button>
              <button type="button" className="ld-btn ld-btn--primario" onClick={() => bajarArchivo(s.id, 'final').catch((e) => setError(e.message))}><FiDownload aria-hidden="true" /> PDF firmado</button>
            </>
          )}
        </div>
      </div>
      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {s.estado === 'borrador' && !d.canales.includes('correo') && (
        <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> Falta configurar el correo de las firmas en Supabase: sin él no salen los enlaces ni los códigos.</p>
      )}
      {s.mensaje && <p className="ct-mensaje">{s.mensaje}</p>}

      {s.estado === 'completado' && (
        <section className="pn-bloque ct-final">
          <h2>El documento firmado</h2>
          <dl className="ct-dl">
            <div><dt>Resumen SHA-256</dt><dd className="ct-hash">{s.final_sha256}</dd></div>
            <div><dt>Páginas</dt><dd>{s.final_paginas} (con la constancia al final)</dd></div>
            <div><dt>Sello de tiempo</dt><dd>{s.sello_tsa}, {fechaHora(s.sello_en)}</dd></div>
          </dl>
        </section>
      )}

      <section className="pn-bloque">
        <h2>Firmantes</h2>
        <ol className="ct-firmantes">
          {firmantes.map((f) => (
            <li key={f.id}>
              <div className="ct-firmantes__quien">
                <b>{f.nombre}</b>
                <span>{f.cedula}{f.caracter ? ` · ${f.caracter}` : ''}</span>
                <span>{f.correo}{f.telefono ? ` · ${f.telefono}` : ''}</span>
                <span className="ct-firmantes__estado">
                  <Chip e={f.estado} mapa={FIRMANTE} />
                  {f.firmado_en ? `el ${fechaHora(f.firmado_en)}${f.firma_ip ? ` · IP ${f.firma_ip}` : ''}`
                    : f.rechazado_en ? `el ${fechaHora(f.rechazado_en)}${f.motivo ? `: «${f.motivo}»` : ''}`
                      : f.visto_en ? `abrió el ${fechaHora(f.visto_en)}` : f.invitado_en ? `enlace enviado el ${fechaHora(f.invitado_en)}` : s.estado === 'enviado' ? 'todavía no le toca' : ''}
                </span>
              </div>
              {f.trazo && <img className="ct-firmantes__trazo" src={f.trazo} alt={`Firma de ${f.nombre}`} />}
              {s.estado === 'enviado' && f.estado !== 'firmado' && f.estado !== 'rechazado' && (
                <div className="ct-firmantes__acc">
                  <button type="button" className="ld-btn" onClick={() => copiar(f)}>
                    {copiado === f.id ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar enlace</>}
                  </button>
                  {f.toca && (
                    <button type="button" className="ld-btn" disabled={Boolean(ocupado)}
                      onClick={() => hacer(`r${f.id}`, () => recordarFirmante(s.id, f.id), `Le llegó el enlace de nuevo a ${f.correo}.`)}>
                      <FiSend aria-hidden="true" /> {ocupado === `r${f.id}` ? 'Enviando…' : f.invitado_en ? 'Reenviar' : 'Enviar enlace'}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      <PagosSobre
        sobre={s}
        firmantes={firmantes}
        pagos={pagos}
        hayCorreo={d.canales.includes('correo')}
        ocupado={ocupado}
        hacer={hacer}
        alError={setError}
      />

      <section className="pn-bloque">
        <h2>Documentos</h2>
        <ul className="ct-docs">
          {documentos.map((doc) => (
            <li key={doc.id}>
              <FiFileText aria-hidden="true" />
              <span><b>{doc.nombre}</b><i>{doc.paginas} páginas · {(doc.bytes / 1024).toFixed(0)} KB</i><code className="ct-hash">{doc.sha256}</code></span>
              <button type="button" className="pn-ico" title="Descargar" aria-label={`Descargar ${doc.nombre}`} onClick={() => bajarArchivo(s.id, doc.id).catch((e) => setError(e.message))}>
                <FiDownload aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {eventos.length > 0 && (
        <section className="pn-bloque">
          <h2>Bitácora</h2>
          <p className="pn-nota">Cada evento lleva el resumen del anterior: no se cambia ni se borra. Va completa en la constancia del PDF firmado.</p>
          <div className="ct-bitacora">
            {eventos.slice().reverse().map((e) => (
              <div key={e.id} className={`ct-ev is-${e.tipo}`}>
                <span className="ct-ev__hora">{fechaHora(e.creado_en)}</span>
                <span className="ct-ev__texto"><b>{e.quien}</b> {e.texto}</span>
                <span className="ct-ev__ip">{e.ip ?? ''}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

// ── Plan de pagos y facturas fiscales firmadas ───────────────────────────────────────────────────────────────
function PagosSobre({ sobre, firmantes = [], pagos, hayCorreo, ocupado, hacer, alError }) {
  const [subiendo, setSubiendo] = useState(null); // { pagoId, archivo, numero_factura, pagado_en, nota, notificar }
  const [editando, setEditando] = useState(null); // null | { pago_id?, titulo, porcentaje, monto, fecha_vencimiento, estado, pagado_en, numero_factura, nota }
  const [recordando, setRecordando] = useState(null); // null | { pagoId, destino: 'cliente'|'equipo', mensaje_extra }
  const [waCopiado, setWaCopiado] = useState('');
  const puedeEditar = sobre.estado !== 'anulado';
  const pagados = pagos.filter((p) => p.estado === 'pagado').length;
  const conFactura = pagos.filter((p) => p.tiene_factura).length;
  const clientes = useMemo(
    () => firmantes.filter((f) => String(f.correo ?? '').trim().toLowerCase() !== WB.correo),
    [firmantes],
  );
  const correosCliente = clientes.map((f) => f.correo).join(', ');
  const puedeRecordarCliente = sobre.estado !== 'borrador' && clientes.length > 0;

  const abrirSubir = (p) => {
    setEditando(null);
    setRecordando(null);
    setSubiendo({
      pagoId: p.id,
      archivo: null,
      numero_factura: p.numero_factura ?? '',
      pagado_en: p.pagado_en || hoyLocal(),
      nota: p.nota ?? '',
      notificar: false,
    });
  };

  const elegirPdfFactura = (lista) => {
    const a = lista?.[0];
    if (!a) return;
    if (!/\.pdf$/i.test(a.name) && a.type !== 'application/pdf') {
      alError('La factura fiscal debe ser un archivo PDF.');
      return;
    }
    setSubiendo((x) => (x ? { ...x, archivo: a } : x));
  };

  const enviarFactura = async (e) => {
    e.preventDefault();
    if (!subiendo?.archivo) { alError('Elige el PDF de la factura fiscal firmada.'); return; }
    const r = await hacer(
      `fac-${subiendo.pagoId}`,
      () => guardarPago({
        sobre_id: sobre.id,
        pago_id: subiendo.pagoId,
        estado: 'pagado',
        pagado_en: subiendo.pagado_en || hoyLocal(),
        numero_factura: subiendo.numero_factura,
        nota: subiendo.nota,
        notificar: subiendo.notificar,
      }, subiendo.archivo),
      subiendo.notificar
        ? 'Factura fiscal cargada y enviada por correo a los firmantes.'
        : 'Factura fiscal cargada. Quedó registrada con su resumen SHA-256.',
    );
    if (r) setSubiendo(null);
  };

  const abrirEditar = (p = null) => {
    setSubiendo(null);
    setRecordando(null);
    setEditando(p ? {
      pago_id: p.id,
      titulo: p.titulo ?? '',
      porcentaje: p.porcentaje ?? '',
      monto: p.monto ?? '',
      fecha_vencimiento: p.fecha_vencimiento ?? '',
      estado: p.estado ?? 'pendiente',
      pagado_en: p.pagado_en ?? '',
      numero_factura: p.numero_factura ?? '',
      nota: p.nota ?? '',
      requiere_avance: Boolean(p.requiere_avance),
      avance_entregado: Boolean(p.avance_entregado),
      avance_entregado_en: p.avance_entregado_en ?? '',
      recordar_auto: p.recordar_auto !== false,
    } : { ...PAGO_VACIO, pago_id: null });
  };

  const abrirRecordar = (p) => {
    setSubiendo(null);
    setEditando(null);
    setRecordando((prev) => (prev?.pagoId === p.id ? null : {
      pagoId: p.id,
      destino: puedeRecordarCliente ? 'cliente' : 'equipo',
      mensaje_extra: '',
    }));
  };

  const textoWhatsAppPago = (p, extra = '') => {
    const saludo = clientes[0]?.nombre
      ? `Hola ${clientes[0].nombre.trim().split(/\s+/)[0].replace(/^./, (c) => c.toUpperCase()).toLowerCase().replace(/^./, (c) => c.toUpperCase())},`
      : 'Hola,';
    const lineas = [
      `${saludo} te escribo con un recordatorio cordial del pago de *${sobre.titulo}* (${sobre.codigo}):`,
      '',
      `• *Cuota:* ${p.titulo}`,
      p.monto ? `• *Monto:* ${p.monto}` : '',
      p.fecha_vencimiento ? `• *Fecha prevista:* ${fechaCorta(p.fecha_vencimiento)}` : '',
      extra.trim() ? `\n${extra.trim()}` : '',
      '',
      'Si ya realizaste el pago, por favor compárteme el comprobante por aquí para actualizar el registro. ¡Gracias!',
    ].filter(Boolean);
    return lineas.join('\n');
  };

  const copiarWaPago = async (p, extra = '') => {
    const txt = textoWhatsAppPago(p, extra);
    try {
      await navigator.clipboard.writeText(txt);
      setWaCopiado(p.id);
      setTimeout(() => setWaCopiado(''), 2200);
    } catch {
      window.prompt('Copia el mensaje para WhatsApp:', txt);
    }
  };

  const enviarRecordatorioManual = async (e, p) => {
    e.preventDefault();
    if (!recordando) return;
    const paraCliente = recordando.destino === 'cliente';
    if (paraCliente && !window.confirm(`¿Enviar recordatorio de «${p.titulo}» por correo a ${correosCliente}?`)) return;
    const r = await hacer(
      `rec-${p.id}`,
      () => recordarPago({
        sobre_id: sobre.id,
        pago_id: p.id,
        destino: recordando.destino,
        mensaje_extra: recordando.mensaje_extra,
      }),
      paraCliente
        ? `Recordatorio enviado por correo al cliente (${correosCliente}).`
        : 'Recordatorio enviado a tu correo (webbonding21@gmail.com).',
    );
    if (r) setRecordando(null);
  };

  const alternarAvance = (p) => {
    const entregado = !p.avance_entregado;
    const msg = entregado
      ? 'Avance marcado como entregado. Esta cuota ya queda habilitada para cobro y recordatorio.'
      : 'Se quitó la marca de avance entregado.';
    hacer(`av-${p.id}`, () => guardarPago({
      sobre_id: sobre.id,
      pago_id: p.id,
      avance_entregado: entregado,
      avance_entregado_en: entregado ? hoyLocal() : null,
    }), msg);
  };

  const marcarPagadoRapido = (p) => {
    if (!window.confirm(`¿Marcar «${p.titulo}»${p.monto ? ` (${p.monto})` : ''} como pagado hoy?`)) return;
    hacer(`pag-${p.id}`, () => guardarPago({
      sobre_id: sobre.id,
      pago_id: p.id,
      estado: 'pagado',
      pagado_en: hoyLocal(),
    }), 'Pago marcado como pagado.');
  };

  const guardarDatosPago = async (e) => {
    e.preventDefault();
    if (!editando) return;
    const r = await hacer(
      `pago-${editando.pago_id ?? 'nuevo'}`,
      () => guardarPago({ sobre_id: sobre.id, ...editando }),
      editando.pago_id ? 'Pago actualizado.' : 'Pago agregado al plan.',
    );
    if (r) setEditando(null);
  };

  return (
    <section className="pn-bloque">
      <div className="pn-bloque__cab ct-pagos-cab">
        <div>
          <h2>Pagos y facturas fiscales</h2>
          <p className="pn-nota pn-nota--arriba">
            {pagos.length
              ? `${pagados} de ${pagos.length} pagado${pagados === 1 ? '' : 's'} · ${conFactura} factura${conFactura === 1 ? '' : 's'} PDF cargada${conFactura === 1 ? '' : 's'}. Sube aquí el PDF de cada factura fiscal firmada por ambos.`
              : 'Lleva el control de cada cuota y adjunta el PDF de la factura fiscal firmada por ambos como constancia de pago y entrega.'}
          </p>
        </div>
        {puedeEditar && (
          <button type="button" className="ld-btn" onClick={() => abrirEditar(null)} disabled={Boolean(ocupado)}>
            <FiPlus aria-hidden="true" /> Agregar pago
          </button>
        )}
      </div>

      {editando && !editando.pago_id && (
        <FormPago
          valor={editando}
          cambiar={setEditando}
          ocupado={Boolean(ocupado)}
          alGuardar={guardarDatosPago}
          alCancelar={() => setEditando(null)}
        />
      )}

      {pagos.length > 0 && (
        <ol className="ct-pagos">
          {pagos.map((p, idx) => {
            const abiertoSubir = subiendo?.pagoId === p.id;
            const abiertoEditar = editando?.pago_id === p.id;
            const abiertoRecordar = recordando?.pagoId === p.id;
            const dias = p.estado === 'pendiente' ? diasHasta(p.fecha_vencimiento) : null;
            const listoParaCobrar = !p.requiere_avance || p.avance_entregado;
            const vencido = p.estado === 'pendiente' && listoParaCobrar && dias !== null && dias < 0;
            const etiquetaPrevia = dias === null
              ? 'Pago pendiente'
              : dias < 0
                ? `Vencido hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`
                : dias === 0 ? 'Vence hoy' : dias === 1 ? 'Mañana' : `En ${dias} días`;
            return (
              <li key={p.id} className={`ct-pago${p.estado === 'pagado' && p.tiene_factura ? ' is-listo' : ''}${vencido ? ' is-vencido' : ''}`}>
                <div className="ct-pago__cab">
                  <span className="ct-pago__num">{idx + 1}</span>
                  <div className="ct-pago__info">
                    <div className="ct-pago__tit">
                      <b>{p.titulo}</b>
                      {p.porcentaje !== null && p.porcentaje !== undefined && <span className="ct-chip is-gris">{p.porcentaje} %</span>}
                      {p.monto && <span className="ct-pago__monto">{p.monto}</span>}
                      <Chip e={p.estado} mapa={ESTADO_PAGO} />
                      {vencido && <span className="ct-chip is-rojo">Vencido ({Math.abs(dias)} d)</span>}
                      {p.estado === 'pendiente' && listoParaCobrar && dias === 0 && <span className="ct-chip is-ambar">Vence hoy</span>}
                      {p.estado === 'pendiente' && listoParaCobrar && dias !== null && dias > 0 && dias <= 3 && (
                        <span className="ct-chip is-ambar">En {dias} {dias === 1 ? 'día' : 'días'}</span>
                      )}
                      {p.requiere_avance && (
                        p.avance_entregado
                          ? <span className="ct-chip is-verde">Avance entregado{p.avance_entregado_en ? ` · ${fechaCorta(p.avance_entregado_en)}` : ''}</span>
                          : <span className={`ct-chip is-${dias !== null && dias <= 3 ? 'ambar' : 'gris'}`}>Falta entregar avance</span>
                      )}
                      {p.ultimo_recordatorio_cliente_en && <span className="ct-chip is-azul">Recordado al cliente</span>}
                      {p.estado === 'pendiente' && p.ultimo_recordatorio_en && <span className="ct-chip is-azul">Aviso enviado a tu correo</span>}
                      {p.estado === 'pendiente' && p.recordar_auto === false && <span className="ct-chip is-gris">Sin recordatorio auto</span>}
                    </div>
                    <p className="ct-pago__meta">
                      {[
                        p.fecha_vencimiento ? `Fecha prevista: ${fechaCorta(p.fecha_vencimiento)}` : '',
                        p.pagado_en ? `Pagado: ${fechaCorta(p.pagado_en)}` : '',
                        p.numero_factura ? `Factura: ${p.numero_factura}` : '',
                      ].filter(Boolean).join(' · ') || 'Sin fecha definida'}
                    </p>
                    {p.nota && <p className="ct-pago__nota">{p.nota}</p>}
                    {(p.ultimo_recordatorio_en || p.ultimo_recordatorio_cliente_en || (p.estado === 'pendiente' && p.recordar_auto !== false && p.fecha_vencimiento)) && (
                      <div className="ct-pago__rec-estado">
                        {p.ultimo_recordatorio_en && (
                          <span><FiCheck aria-hidden="true" /> Aviso interno enviado el <b>{fechaHora(p.ultimo_recordatorio_en)}</b> (webbonding21@gmail.com)</span>
                        )}
                        {p.ultimo_recordatorio_cliente_en && (
                          <span><FiSend aria-hidden="true" /> Recordatorio al cliente enviado el <b>{fechaHora(p.ultimo_recordatorio_cliente_en)}</b>{p.ultimo_recordatorio_destino ? ` (${p.ultimo_recordatorio_destino})` : ''}</span>
                        )}
                        {!p.ultimo_recordatorio_en && !p.ultimo_recordatorio_cliente_en && p.estado === 'pendiente' && p.recordar_auto !== false && p.fecha_vencimiento && (
                          <span><FiBell aria-hidden="true" /> Recordatorio automático activo (8:30 a. m. VET a tu correo, desde 3 días antes)</span>
                        )}
                      </div>
                    )}
                    {puedeEditar && p.estado === 'pendiente' && (
                      <div className="ct-pago__rapidas">
                        {p.requiere_avance && (
                          <button type="button" className={`ld-btn${!p.avance_entregado ? ' ld-btn--primario' : ''}`}
                            disabled={Boolean(ocupado)} onClick={() => alternarAvance(p)}>
                            <FiCheckCircle aria-hidden="true" />{' '}
                            {ocupado === `av-${p.id}` ? 'Guardando…' : p.avance_entregado ? 'Quitar marca de avance' : 'Marcar avance entregado'}
                          </button>
                        )}
                        {hayCorreo && (
                          <button type="button" className="ld-btn" disabled={Boolean(ocupado)} onClick={() => abrirRecordar(p)}>
                            <FiBell aria-hidden="true" /> {abiertoRecordar ? 'Cerrar recordatorio' : 'Recordar pago'}
                          </button>
                        )}
                        <button type="button" className="ld-btn" disabled={Boolean(ocupado)} onClick={() => marcarPagadoRapido(p)}>
                          <FiCheck aria-hidden="true" /> {ocupado === `pag-${p.id}` ? 'Guardando…' : 'Marcar pagado'}
                        </button>
                      </div>
                    )}
                  </div>
                  {puedeEditar && (
                    <div className="ct-pago__acc">
                      <button type="button" className="pn-ico pn-ico--chico" title="Editar pago" aria-label={`Editar ${p.titulo}`}
                        onClick={() => abrirEditar(p)} disabled={Boolean(ocupado)}><FiEdit2 aria-hidden="true" /></button>
                      <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" title="Quitar pago" aria-label={`Quitar ${p.titulo}`}
                        disabled={Boolean(ocupado)} onClick={() => {
                          if (window.confirm(`¿Quitar «${p.titulo}» del plan de pagos?${p.tiene_factura ? ' También se borra su PDF.' : ''}`)) {
                            hacer(`delp-${p.id}`, () => borrarPago(sobre.id, p.id), 'Pago eliminado.');
                          }
                        }}><FiTrash2 aria-hidden="true" /></button>
                    </div>
                  )}
                </div>

                {abiertoRecordar && (
                  <form className="ct-pago__form" onSubmit={(e) => enviarRecordatorioManual(e, p)}>
                    <div className="ct-grid">
                      <label className="ct-campo ct-campo--ancho">
                        <span>¿A quién enviar el recordatorio por correo?</span>
                        <select className="ld-campo" value={recordando.destino}
                          onChange={(e) => setRecordando((x) => (x ? { ...x, destino: e.target.value } : x))}>
                          {puedeRecordarCliente && (
                            <option value="cliente">Al cliente ({correosCliente})</option>
                          )}
                          <option value="equipo">Solo a mi correo (webbonding21@gmail.com)</option>
                        </select>
                        {!puedeRecordarCliente && (
                          <i>El sobre está en borrador: cuando lo envíes a firmar podrás mandar el recordatorio directo al cliente.</i>
                        )}
                      </label>
                      <label className="ct-campo ct-campo--ancho">
                        <span>Nota adicional en el correo <em>(opcional · ej. datos de pago Banco R4 o Binance)</em></span>
                        <textarea className="ld-campo" rows={2} maxLength={800} value={recordando.mensaje_extra}
                          placeholder="Puedes pagar por Pago Móvil Banco R4 (0422-7198014 · RIF J-50804362-6) o en divisas."
                          onChange={(e) => setRecordando((x) => (x ? { ...x, mensaje_extra: e.target.value } : x))} />
                      </label>
                    </div>
                    <div className="ct-rec-previa">
                      <span className="ct-rec-previa__tag">Vista previa del correo</span>
                      <p className="ct-rec-previa__asunto">
                        <b>Para:</b> {recordando.destino === 'cliente' ? correosCliente : 'webbonding21@gmail.com'}<br />
                        <b>Asunto:</b> {recordando.destino === 'equipo' ? '[Interno] ' : ''}Recordatorio de pago · {p.titulo} · {sobre.codigo}
                      </p>
                      <div className={`ct-rec-previa__card${vencido ? ' is-vencido' : ''}`}>
                        <span className={`ct-chip is-${vencido ? 'rojo' : 'azul'}`}>{etiquetaPrevia}</span>
                        <b>{p.titulo}</b>
                        {p.monto && <span className="ct-rec-previa__monto">{p.monto}</span>}
                        {p.fecha_vencimiento && <i>Fecha prevista: {fechaCorta(p.fecha_vencimiento)}</i>}
                        {recordando.mensaje_extra.trim() && <p>{recordando.mensaje_extra.trim()}</p>}
                      </div>
                    </div>
                    <div className="ct-pago__form-pie">
                      <button type="button" className="ld-btn" onClick={() => copiarWaPago(p, recordando.mensaje_extra)}>
                        {waCopiado === p.id ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar para WhatsApp</>}
                      </button>
                      <button type="button" className="ld-btn" onClick={() => setRecordando(null)} disabled={Boolean(ocupado)}>Cancelar</button>
                      <button type="submit" className="ld-btn ld-btn--primario" disabled={Boolean(ocupado)}>
                        <FiSend aria-hidden="true" /> {ocupado === `rec-${p.id}` ? 'Enviando…' : 'Enviar recordatorio'}
                      </button>
                    </div>
                  </form>
                )}

                {abiertoEditar && (
                  <FormPago
                    valor={editando}
                    cambiar={setEditando}
                    ocupado={Boolean(ocupado)}
                    alGuardar={guardarDatosPago}
                    alCancelar={() => setEditando(null)}
                  />
                )}

                <div className={`ct-pago__fac${p.tiene_factura ? ' is-cargada' : ''}`}>
                  {p.tiene_factura ? (
                    <div className="ct-pago__fac-fila">
                      <FiFileText aria-hidden="true" />
                      <div className="ct-pago__fac-txt">
                        <b>{p.factura_nombre || 'Factura fiscal firmada'}</b>
                        <i>
                          {p.factura_paginas ? `${p.factura_paginas} pág.` : ''}
                          {p.factura_bytes ? ` · ${(p.factura_bytes / 1024).toFixed(0)} KB` : ''}
                          {p.factura_subida_en ? ` · subida el ${fechaHora(p.factura_subida_en)}` : ''}
                        </i>
                        {p.factura_sha256 && <code className="ct-hash">{p.factura_sha256}</code>}
                      </div>
                      <div className="ct-pago__fac-acc">
                        <button type="button" className="ld-btn" onClick={() => bajarArchivo(sobre.id, `pago:${p.id}`).catch((e) => alError(e.message))}>
                          <FiDownload aria-hidden="true" /> Descargar PDF
                        </button>
                        {puedeEditar && (
                          <>
                            <button type="button" className="ld-btn" disabled={Boolean(ocupado)} onClick={() => abrirSubir(p)}>
                              <FiUpload aria-hidden="true" /> Reemplazar
                            </button>
                            <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" title="Quitar factura PDF" aria-label="Quitar factura PDF"
                              disabled={Boolean(ocupado)} onClick={() => {
                                if (window.confirm(`¿Quitar el PDF de factura de «${p.titulo}»? Queda registro en la bitácora.`)) {
                                  hacer(`qfac-${p.id}`, () => quitarFacturaPago(sobre.id, p.id), 'Factura PDF quitada.');
                                }
                              }}><FiX aria-hidden="true" /></button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="ct-pago__fac-vacio">
                      <span>Sin factura fiscal cargada en este pago.</span>
                      {puedeEditar && !abiertoSubir && (
                        <button type="button" className="ld-btn" disabled={Boolean(ocupado)} onClick={() => abrirSubir(p)}>
                          <FiUpload aria-hidden="true" /> Subir factura firmada (PDF)
                        </button>
                      )}
                    </div>
                  )}

                  {abiertoSubir && (
                    <form className="ct-pago__subir" onSubmit={enviarFactura}>
                      <div className="ct-grid">
                        <div className="ct-campo ct-campo--ancho">
                          <span>PDF de la factura fiscal firmada por ambos</span>
                          <label className="ct-subir ct-subir--lleno">
                            <FiFilePlus aria-hidden="true" />
                            <span>{subiendo.archivo ? `${subiendo.archivo.name} (${(subiendo.archivo.size / 1024).toFixed(0)} KB)` : 'Elegir PDF de la factura…'}</span>
                            <input type="file" accept="application/pdf,.pdf" onChange={(e) => { elegirPdfFactura(e.target.files); e.target.value = ''; }} />
                          </label>
                        </div>
                        <label className="ct-campo">
                          <span>N.º de factura <em>(opcional)</em></span>
                          <input className="ld-campo" value={subiendo.numero_factura} maxLength={60} placeholder="Factura N.º 000012"
                            onChange={(e) => setSubiendo((x) => ({ ...x, numero_factura: e.target.value }))} />
                        </label>
                        <label className="ct-campo">
                          <span>Fecha de pago</span>
                          <input className="ld-campo" type="date" value={subiendo.pagado_en}
                            onChange={(e) => setSubiendo((x) => ({ ...x, pagado_en: e.target.value }))} />
                        </label>
                        <label className="ct-campo ct-campo--ancho">
                          <span>Referencia / nota <em>(opcional)</em></span>
                          <input className="ld-campo" value={subiendo.nota} maxLength={400} placeholder="Pago móvil / transferencia · tasa BCV · recibido conforme"
                            onChange={(e) => setSubiendo((x) => ({ ...x, nota: e.target.value }))} />
                        </label>
                        {sobre.estado !== 'borrador' && hayCorreo && (
                          <label className="ct-switch ct-campo--ancho">
                            <input type="checkbox" checked={subiendo.notificar}
                              onChange={(e) => setSubiendo((x) => ({ ...x, notificar: e.target.checked }))} />
                            <span><b>Enviar copia por correo a los firmantes</b><i>Adjunta el PDF de la factura y su resumen SHA-256 verificable.</i></span>
                          </label>
                        )}
                      </div>
                      <div className="ct-pago__form-pie">
                        <button type="button" className="ld-btn" onClick={() => setSubiendo(null)} disabled={Boolean(ocupado)}>Cancelar</button>
                        <button type="submit" className="ld-btn ld-btn--primario" disabled={Boolean(ocupado) || !subiendo.archivo}>
                          <FiCheck aria-hidden="true" /> {ocupado === `fac-${p.id}` ? 'Subiendo…' : 'Guardar factura y marcar pagado'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function FormPago({ valor, cambiar, ocupado, alGuardar, alCancelar }) {
  const set = (k, v) => cambiar((x) => ({ ...x, [k]: v }));
  return (
    <form className="ct-pago__form" onSubmit={alGuardar}>
      <div className="ct-grid">
        <label className="ct-campo ct-campo--ancho">
          <span>Concepto del pago</span>
          <input className="ld-campo" required maxLength={120} value={valor.titulo} placeholder="1.º pago · Inicial (40 %)"
            onChange={(e) => set('titulo', e.target.value)} />
        </label>
        <label className="ct-campo">
          <span>Porcentaje (%)</span>
          <input className="ld-campo" type="number" min="0" max="100" step="0.01" value={valor.porcentaje} placeholder="40"
            onChange={(e) => set('porcentaje', e.target.value)} />
        </label>
        <label className="ct-campo">
          <span>Monto</span>
          <input className="ld-campo" maxLength={60} value={valor.monto} placeholder="US$ 480,00"
            onChange={(e) => set('monto', e.target.value)} />
        </label>
        <label className="ct-campo">
          <span>Fecha prevista</span>
          <input className="ld-campo" type="date" value={valor.fecha_vencimiento}
            onChange={(e) => set('fecha_vencimiento', e.target.value)} />
        </label>
        <label className="ct-campo">
          <span>Estado</span>
          <select className="ld-campo" value={valor.estado} onChange={(e) => set('estado', e.target.value)}>
            <option value="pendiente">Pendiente</option>
            <option value="pagado">Pagado</option>
          </select>
        </label>
        <label className="ct-campo">
          <span>Fecha en que pagó <em>(opcional)</em></span>
          <input className="ld-campo" type="date" value={valor.pagado_en}
            onChange={(e) => set('pagado_en', e.target.value)} />
        </label>
        <label className="ct-campo">
          <span>N.º de factura <em>(opcional)</em></span>
          <input className="ld-campo" maxLength={60} value={valor.numero_factura} placeholder="Factura N.º 000012"
            onChange={(e) => set('numero_factura', e.target.value)} />
        </label>
        <label className="ct-campo ct-campo--ancho">
          <span>Nota <em>(opcional)</em></span>
          <input className="ld-campo" maxLength={400} value={valor.nota} placeholder="Referencia, tasa BCV o detalle del pago"
            onChange={(e) => set('nota', e.target.value)} />
        </label>
        <label className="ct-switch ct-campo--ancho">
          <input type="checkbox" checked={Boolean(valor.requiere_avance)}
            onChange={(e) => set('requiere_avance', e.target.checked)} />
          <span><b>Condicionado a entregar avance</b><i>No sale como «listo para cobrar» hasta que marques el avance entregado.</i></span>
        </label>
        {valor.requiere_avance && (
          <>
            <label className="ct-switch">
              <input type="checkbox" checked={Boolean(valor.avance_entregado)}
                onChange={(e) => {
                  const ok = e.target.checked;
                  cambiar((x) => ({ ...x, avance_entregado: ok, avance_entregado_en: ok ? (x.avance_entregado_en || hoyLocal()) : '' }));
                }} />
              <span><b>Avance ya entregado</b><i>Habilita el cobro y recordatorio.</i></span>
            </label>
            <label className="ct-campo">
              <span>Fecha del avance entregado</span>
              <input className="ld-campo" type="date" value={valor.avance_entregado_en ?? ''} disabled={!valor.avance_entregado}
                onChange={(e) => set('avance_entregado_en', e.target.value)} />
            </label>
          </>
        )}
        <label className="ct-switch ct-campo--ancho">
          <input type="checkbox" checked={valor.recordar_auto !== false}
            onChange={(e) => set('recordar_auto', e.target.checked)} />
          <span><b>Recordatorio automático a mi correo</b><i>Incluye esta cuota en el aviso diario interno a webbonding21@gmail.com (nunca se envía al cliente).</i></span>
        </label>
      </div>
      <div className="ct-pago__form-pie">
        <button type="button" className="ld-btn" onClick={alCancelar} disabled={ocupado}>Cancelar</button>
        <button type="submit" className="ld-btn ld-btn--primario" disabled={ocupado}>
          {ocupado ? 'Guardando…' : valor.pago_id ? 'Guardar cambios' : 'Agregar pago'}
        </button>
      </div>
    </form>
  );
}

// ── Armar o cambiar un borrador ──────────────────────────────────────────────────────────────────────────────
function Editor({ d, volver, listo }) {
  const s = d?.sobre;
  const [codigo, setCodigo] = useState(s?.codigo ?? `WB-${new Date().getFullYear()}-`);
  const [titulo, setTitulo] = useState(s?.titulo ?? '');
  const [mensaje, setMensaje] = useState(s?.mensaje ?? '');
  const [enOrden, setEnOrden] = useState(s?.en_orden ?? true);
  const [firmantes, setFirmantes] = useState(d?.firmantes?.map(({ nombre, cedula, correo, telefono, caracter }) => ({ nombre, cedula, correo, telefono: telefono ?? '', caracter: caracter ?? '' })) ?? [{ ...VACIO }]);
  const [pagos, setPagos] = useState(d?.pagos?.map((p) => ({
    id: p.id, titulo: p.titulo ?? '', porcentaje: p.porcentaje ?? '', monto: p.monto ?? '',
    fecha_vencimiento: p.fecha_vencimiento ?? '', estado: p.estado ?? 'pendiente', pagado_en: p.pagado_en ?? '',
    numero_factura: p.numero_factura ?? '', nota: p.nota ?? '',
    requiere_avance: Boolean(p.requiere_avance), avance_entregado: Boolean(p.avance_entregado),
    avance_entregado_en: p.avance_entregado_en ?? '', recordar_auto: p.recordar_auto !== false,
  })) ?? []);
  const [existentes, setExistentes] = useState(d?.documentos ?? []);
  const [quitar, setQuitar] = useState([]);
  const [nuevos, setNuevos] = useState([]); // { archivo, nombre }
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cambiarF = (i, k, v) => setFirmantes((l) => l.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  const mover = (i, paso) => setFirmantes((l) => { const c = [...l]; const [x] = c.splice(i, 1); c.splice(i + paso, 0, x); return c; });
  const cambiarP = (i, k, v) => setPagos((l) => l.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const moverP = (i, paso) => setPagos((l) => { const c = [...l]; const [x] = c.splice(i, 1); c.splice(i + paso, 0, x); return c; });
  const agregarPdf = (lista) => {
    const pdfs = [...lista].filter((a) => /\.pdf$/i.test(a.name) || a.type === 'application/pdf');
    if (pdfs.length < lista.length) setError('Solo se suben PDF.');
    setNuevos((n) => [...n, ...pdfs.map((a) => ({ archivo: a, nombre: a.name.replace(/\.pdf$/i, '') }))]);
  };
  const tieneWB = firmantes.some((f) => f.correo.trim().toLowerCase() === WB.correo);

  const guardar = async (e) => {
    e.preventDefault();
    setError('');
    if (!existentes.length && !nuevos.length) { setError('Sube al menos un PDF.'); return; }
    setGuardando(true);
    try {
      const r = await guardarSobre({
        id: s?.id, codigo, titulo, mensaje, en_orden: enOrden,
        firmantes: firmantes.filter((f) => f.nombre || f.correo || f.cedula),
        pagos: pagos.filter((p) => p.titulo.trim() || p.monto.trim() || p.porcentaje !== ''),
        quitar,
      }, nuevos);
      listo(r);
    } catch (err) { setError(err.message); }
    setGuardando(false);
  };

  return (
    <form onSubmit={guardar} className="ct-editor">
      <button type="button" className="ld-btn ct-volver" onClick={volver}><FiArrowLeft aria-hidden="true" /> Volver</button>
      <div className="pn-cab"><div><h1>{s ? `Editar ${s.codigo}` : 'Nuevo sobre'}</h1>
        <p>Mientras sea borrador se cambia todo. Al enviarlo, los PDF del contrato y los firmantes quedan fijos; las facturas de los pagos sí se pueden subir después.</p></div></div>

      <section className="pn-bloque">
        <h2>El sobre</h2>
        <div className="ct-grid">
          <label className="ct-campo"><span>Código</span>
            <input className="ld-campo" required value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))} placeholder="WB-CLI-2026-001" maxLength={40} />
            <i>Mayúsculas, números y guiones. Sale en el correo, en cada página y en la constancia.</i></label>
          <label className="ct-campo"><span>Título</span>
            <input className="ld-campo" required value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Contratos de desarrollo y licencia" maxLength={140} /></label>
          <label className="ct-campo ct-campo--ancho"><span>Mensaje para los firmantes <em>(opcional)</em></span>
            <textarea className="ld-campo" rows={3} value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={1500}
              placeholder="Son los documentos que conversamos. Cualquier duda me escriben." /></label>
          <label className="ct-switch ct-campo--ancho">
            <input type="checkbox" checked={enOrden} onChange={(e) => setEnOrden(e.target.checked)} />
            <span><b>Firman en orden</b><i>{enOrden ? 'A cada uno le llega el enlace cuando firma el de antes (el orden de la lista de abajo).' : 'A todos les llega el enlace a la vez.'}</i></span>
          </label>
        </div>
      </section>

      <section className="pn-bloque">
        <h2>Documentos</h2>
        <ul className="ct-docs">
          {existentes.map((doc) => (
            <li key={doc.id}><FiFileText aria-hidden="true" /><span><b>{doc.nombre}</b><i>{doc.paginas} páginas · ya subido</i></span>
              <button type="button" className="pn-ico pn-ico--quitar" aria-label={`Quitar ${doc.nombre}`} title="Quitar"
                onClick={() => { setExistentes((l) => l.filter((x) => x.id !== doc.id)); setQuitar((q) => [...q, doc.id]); }}><FiX aria-hidden="true" /></button></li>
          ))}
          {nuevos.map((n, i) => (
            <li key={`${n.archivo.name}-${i}`}><FiFilePlus aria-hidden="true" />
              <span><input className="ld-campo" value={n.nombre} aria-label="Nombre del documento" maxLength={160}
                onChange={(e) => setNuevos((l) => l.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)))} />
                <i>{(n.archivo.size / 1024).toFixed(0)} KB · se sube al guardar</i></span>
              <button type="button" className="pn-ico pn-ico--quitar" aria-label="Quitar" title="Quitar" onClick={() => setNuevos((l) => l.filter((_, j) => j !== i))}><FiX aria-hidden="true" /></button></li>
          ))}
        </ul>
        <label className="ct-subir">
          <FiFilePlus aria-hidden="true" /> <span>Agregar PDF</span>
          <input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => { agregarPdf(e.target.files); e.target.value = ''; }} />
        </label>
        <p className="pn-nota">En el orden en que van en el PDF firmado. Hasta 15 MB cada uno, sin clave.</p>
      </section>

      <section className="pn-bloque">
        <h2>Firmantes</h2>
        <ol className="ct-ed-firmantes">
          {firmantes.map((f, i) => (
            <li key={i}>
              <div className="ct-ed-firmantes__n">
                <b>{i + 1}</b>
                <button type="button" className="pn-ico pn-ico--chico" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir"><FiArrowUp aria-hidden="true" /></button>
                <button type="button" className="pn-ico pn-ico--chico" disabled={i === firmantes.length - 1} onClick={() => mover(i, 1)} aria-label="Bajar"><FiArrowDown aria-hidden="true" /></button>
              </div>
              <div className="ct-grid">
                <label className="ct-campo ct-campo--ancho"><span>Nombre completo</span><input className="ld-campo" required value={f.nombre} onChange={(e) => cambiarF(i, 'nombre', e.target.value)} placeholder="Como sale en la cédula" /></label>
                <label className="ct-campo"><span>Cédula</span><input className="ld-campo" required value={f.cedula} onChange={(e) => cambiarF(i, 'cedula', e.target.value)} placeholder="V-12.345.678" /></label>
                <label className="ct-campo"><span>Correo</span><input className="ld-campo" type="email" required value={f.correo} onChange={(e) => cambiarF(i, 'correo', e.target.value)} placeholder="nombre@gmail.com" /></label>
                <label className="ct-campo"><span>Teléfono <em>(para el código por WhatsApp)</em></span><input className="ld-campo" value={f.telefono} onChange={(e) => cambiarF(i, 'telefono', e.target.value)} placeholder="+58 412 1234567" /></label>
                <label className="ct-campo"><span>Firma como</span><input className="ld-campo" value={f.caracter} onChange={(e) => cambiarF(i, 'caracter', e.target.value)} placeholder="EL CLIENTE" maxLength={160} /></label>
              </div>
              <button type="button" className="pn-ico pn-ico--quitar" aria-label="Quitar firmante" title="Quitar" disabled={firmantes.length === 1}
                onClick={() => setFirmantes((l) => l.filter((_, j) => j !== i))}><FiTrash2 aria-hidden="true" /></button>
            </li>
          ))}
        </ol>
        <div className="ct-ed-mas">
          <button type="button" className="ld-btn" onClick={() => setFirmantes((l) => [...l, { ...VACIO }])}><FiUserPlus aria-hidden="true" /> Otro firmante</button>
          {!tieneWB && <button type="button" className="ld-btn" onClick={() => setFirmantes((l) => [...l.filter((f) => f.nombre || f.correo), { ...WB }])}><FiUserPlus aria-hidden="true" /> Firma de Web Bonding (Williams)</button>}
        </div>
      </section>

      <section className="pn-bloque">
        <h2>Plan de pagos y facturas <em>(opcional)</em></h2>
        <p className="pn-nota pn-nota--arriba">Define las cuotas del contrato (por ejemplo 40 %, 40 % y 20 %). Después de guardar el borrador —y también cuando el sobre ya esté enviado o firmado— podrás subir el PDF de la factura fiscal firmada por ambos en cada pago.</p>
        {pagos.length > 0 && (
          <ol className="ct-ed-firmantes">
            {pagos.map((p, i) => (
              <li key={p.id ?? i}>
                <div className="ct-ed-firmantes__n">
                  <b>{i + 1}</b>
                  <button type="button" className="pn-ico pn-ico--chico" disabled={i === 0} onClick={() => moverP(i, -1)} aria-label="Subir pago"><FiArrowUp aria-hidden="true" /></button>
                  <button type="button" className="pn-ico pn-ico--chico" disabled={i === pagos.length - 1} onClick={() => moverP(i, 1)} aria-label="Bajar pago"><FiArrowDown aria-hidden="true" /></button>
                </div>
                <div className="ct-grid">
                  <label className="ct-campo ct-campo--ancho"><span>Concepto del pago</span>
                    <input className="ld-campo" required value={p.titulo} maxLength={120} placeholder="1.º pago · Inicial (40 %)" onChange={(e) => cambiarP(i, 'titulo', e.target.value)} /></label>
                  <label className="ct-campo"><span>Porcentaje (%)</span>
                    <input className="ld-campo" type="number" min="0" max="100" step="0.01" value={p.porcentaje} placeholder="40" onChange={(e) => cambiarP(i, 'porcentaje', e.target.value)} /></label>
                  <label className="ct-campo"><span>Monto</span>
                    <input className="ld-campo" value={p.monto} maxLength={60} placeholder="US$ 480,00" onChange={(e) => cambiarP(i, 'monto', e.target.value)} /></label>
                  <label className="ct-campo"><span>Fecha prevista</span>
                    <input className="ld-campo" type="date" value={p.fecha_vencimiento} onChange={(e) => cambiarP(i, 'fecha_vencimiento', e.target.value)} /></label>
                  <label className="ct-campo"><span>Estado</span>
                    <select className="ld-campo" value={p.estado} onChange={(e) => cambiarP(i, 'estado', e.target.value)}>
                      <option value="pendiente">Pendiente</option>
                      <option value="pagado">Pagado</option>
                    </select></label>
                  <label className="ct-campo"><span>Fecha en que pagó <em>(si ya pagó)</em></span>
                    <input className="ld-campo" type="date" value={p.pagado_en} onChange={(e) => cambiarP(i, 'pagado_en', e.target.value)} /></label>
                  <label className="ct-campo"><span>N.º de factura <em>(opcional)</em></span>
                    <input className="ld-campo" value={p.numero_factura} maxLength={60} placeholder="Factura N.º 000012" onChange={(e) => cambiarP(i, 'numero_factura', e.target.value)} /></label>
                  <label className="ct-campo ct-campo--ancho"><span>Nota <em>(opcional)</em></span>
                    <input className="ld-campo" value={p.nota} maxLength={400} placeholder="Quincenal · pago móvil / transferencia" onChange={(e) => cambiarP(i, 'nota', e.target.value)} /></label>
                  <label className="ct-switch">
                    <input type="checkbox" checked={Boolean(p.requiere_avance)} onChange={(e) => cambiarP(i, 'requiere_avance', e.target.checked)} />
                    <span><b>Requiere avance entregado</b><i>No se cobra hasta marcar el avance.</i></span>
                  </label>
                  <label className="ct-switch">
                    <input type="checkbox" checked={p.recordar_auto !== false} onChange={(e) => cambiarP(i, 'recordar_auto', e.target.checked)} />
                    <span><b>Recordatorio automático</b><i>Aviso interno a webbonding21@gmail.com.</i></span>
                  </label>
                </div>
                <button type="button" className="pn-ico pn-ico--quitar" aria-label="Quitar pago" title="Quitar"
                  onClick={() => setPagos((l) => l.filter((_, j) => j !== i))}><FiTrash2 aria-hidden="true" /></button>
              </li>
            ))}
          </ol>
        )}
        <div className="ct-ed-mas">
          <button type="button" className="ld-btn" onClick={() => setPagos((l) => [...l, { ...PAGO_VACIO }])}><FiDollarSign aria-hidden="true" /> Agregar pago</button>
          {!pagos.length && (
            <button type="button" className="ld-btn" onClick={() => setPagos(PLANTILLA_40_40_20())}><FiPlus aria-hidden="true" /> Plantilla 40 / 40 / 20</button>
          )}
        </div>
      </section>

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      <div className="ct-ed-pie">
        <button type="button" className="ld-btn" onClick={volver}>Cancelar</button>
        <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar borrador'}</button>
      </div>
    </form>
  );
}
