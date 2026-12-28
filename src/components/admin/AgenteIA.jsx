/* eslint-disable react/prop-types */
// Agente Ejecutivo de Inteligencia Artificial de Web Bonding (/admin).
// Disponible desde cualquier pantalla del panel:
//   · Botón flotante discreto abajo a la derecha (atajo ⌘J / Ctrl+J)
//   · Mini ventana flotante que permite seguir viendo la pantalla actual
//   · Modo pantalla completa con historial persistente de conversaciones, fuentes citadas y dictado de voz (Whisper)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiCheck, FiCheckCircle, FiClock, FiCopy, FiCpu, FiDollarSign, FiEdit2, FiFileText, FiFolder,
  FiMail, FiMaximize2, FiMessageSquare, FiMic, FiMinimize2, FiPercent, FiPlus,
  FiSend, FiSquare, FiTrash2, FiX,
} from 'react-icons/fi';
import {
  borrarConversacionAgente,
  enviarCorreoAgente,
  listarConversacionesAgente,
  obtenerConversacionAgente,
  preguntarAgente,
  transcribirVozAgente,
} from '../../lib/agente';
import { crearGrabadorVoz, micGuardado } from '../../lib/grabadorVoz';
import '../../assets/AgenteIA.css';

const SUGERENCIAS_BASE = [
  {
    etiqueta: 'Contratos y mora',
    texto: 'Carlos Alzuru no me ha pagado la mensualidad de la farmacia y no va a pagar más la mensualidad de NobuFit. ¿Qué tengo que hacer según los contratos?',
  },
  {
    etiqueta: 'Impuestos SENIAT',
    texto: '¿Cuánto tengo que pagar de impuestos este mes (IVA, SEMAT, ISLR) y cuándo vence cada declaración?',
  },
  {
    etiqueta: 'Caja y cobranza',
    texto: 'Dame el panorama real de nuestra caja, deudas activas y qué cuotas están pendientes por cobrar.',
  },
  {
    etiqueta: 'Pendientes hoy',
    texto: '¿Qué tareas vencidas y notas pendientes urgentes de clientes tenemos en este momento?',
  },
];

const SUGERENCIAS_POR_SECCION = {
  fiscal: [
    {
      etiqueta: 'Liquidación del mes',
      texto: '¿Cuánto tengo que pagar de impuestos este mes (IVA, SEMAT, ISLR) y cuál es mi caja libre real?',
    },
    {
      etiqueta: 'Retenciones y vencimientos',
      texto: 'Revisa todas las facturas y retenciones cargadas este mes y dime qué fechas de vencimiento tengo pendientes.',
    },
  ],
  contratos: [
    {
      etiqueta: 'Incumplimiento mensualidad',
      texto: 'Carlos Alzuru no me ha pagado la mensualidad de la farmacia y no va a pagar más la mensualidad de NobuFit. ¿Qué hago según los contratos?',
    },
    {
      etiqueta: 'Sobres pendientes',
      texto: '¿Qué contratos siguen en borrador o pendientes por firma y cuáles cuotas están por vencer?',
    },
  ],
  finanzas: [
    {
      etiqueta: 'Caja y deudas',
      texto: '¿Cuánta caja real tenemos separada en USDT y BCV, qué deudas generan intereses y qué deberíamos cobrar primero?',
    },
    {
      etiqueta: 'Recurrentes activos',
      texto: 'Hazme el desglose de todas las mensualidades recurrentes activas y por activar, y cuánto cubren de nuestra estructura mensual.',
    },
  ],
  tareas: [
    {
      etiqueta: 'Prioridades hoy',
      texto: '¿Qué tareas vencidas o urgentes hay en el tablero y qué notas pendientes de clientes están abiertas?',
    },
  ],
  notas: [
    {
      etiqueta: 'Resumen por cliente',
      texto: 'Resúmeme qué ítems pendientes tenemos abiertos por cliente en Notas Pendientes y cuáles son los más urgentes.',
    },
  ],
};

function iconoFuente(tipo) {
  if (tipo === 'contrato') return FiFileText;
  if (tipo === 'fiscal') return FiPercent;
  if (tipo === 'finanzas') return FiDollarSign;
  return FiFolder;
}

function haceCorto(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - Date.parse(iso));
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'ayer';
  return `hace ${d} d`;
}

// ── Renderizador Markdown ligero, seguro y limpio (soporta encabezados, listas, tablas, citas y bloques copiables) ──

function inlineMd(texto) {
  if (!texto) return null;
  const partes = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(texto)) !== null) {
    if (m.index > last) partes.push(texto.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) partes.push(<strong key={k++}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) partes.push(<code key={k++} className="ag-code-inline">{tok.slice(1, -1)}</code>);
    else partes.push(<em key={k++}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < texto.length) partes.push(texto.slice(last));
  return partes;
}

function BloqueCopiable({ contenido, lenguaje }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(contenido);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch { /* sin clipboard */ }
  };
  return (
    <div className="ag-pre-wrap">
      <div className="ag-pre-top">
        <span>{lenguaje || 'Borrador / texto listo'}</span>
        <button type="button" className="ag-pre-copy" onClick={copiar}>
          {copiado ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar</>}
        </button>
      </div>
      <pre className="ag-pre"><code>{contenido}</code></pre>
    </div>
  );
}

function parsearPropuestaCorreo(texto) {
  const raw = String(texto ?? '').trim();
  if (!raw) return null;
  const candidatos = [raw];
  const ini = raw.indexOf('{');
  const fin = raw.lastIndexOf('}');
  if (ini !== -1 && fin > ini) candidatos.push(raw.slice(ini, fin + 1));
  for (const c of candidatos) {
    try {
      const obj = JSON.parse(c);
      if (obj && typeof obj === 'object' && !Array.isArray(obj) && (typeof obj.asunto === 'string' || typeof obj.cuerpo === 'string')) {
        return obj;
      }
    } catch { /* intentar siguiente candidato */ }
  }
  return null;
}

function esListaCorreosValida(valor, permitirVacio = false) {
  const s = String(valor ?? '').trim();
  if (!s) return permitirVacio;
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return s.split(/[,;]/).map((x) => x.trim()).filter(Boolean).every((e) => emailRe.test(e));
}

function formatoHoraCorta(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('es-VE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function TarjetaPropuestaCorreo({
  propuesta,
  mensajeId,
  conversacionId,
  envioPrevio,
  onEnviado,
}) {
  const [para, setPara] = useState(String(propuesta.para ?? '').trim());
  const [cc, setCc] = useState(
    propuesta.cc !== undefined && propuesta.cc !== null ? String(propuesta.cc).trim() : 'webbonding21@gmail.com',
  );
  const [asunto, setAsunto] = useState(String(propuesta.asunto ?? '').trim());
  const [cuerpo, setCuerpo] = useState(String(propuesta.cuerpo ?? '').trim());
  const [editandoCuerpo, setEditandoCuerpo] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [enviadoInfo, setEnviadoInfo] = useState(envioPrevio || null);

  const paraInputRef = useRef(null);

  useEffect(() => {
    if (envioPrevio) setEnviadoInfo(envioPrevio);
  }, [envioPrevio]);

  const etiqueta = String(propuesta.etiqueta ?? '').trim();
  const contratoCodigo = String(propuesta.contrato_codigo ?? '').trim();
  const nombreDestinatario = String(propuesta.nombre_destinatario ?? '').trim();
  const yaEnviado = Boolean(enviadoInfo);

  const copiar = async () => {
    try {
      const textoPlano = `Para: ${para}\n${cc ? `CC: ${cc}\n` : ''}Asunto: ${asunto}\n\n${cuerpo}`;
      await navigator.clipboard.writeText(textoPlano);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch { /* sin clipboard */ }
  };

  const pedirConfirmacion = () => {
    setErrorEnvio('');
    if (!esListaCorreosValida(para, false)) {
      setErrorEnvio('Ingresa un correo electrónico de destino válido antes de enviar.');
      paraInputRef.current?.focus();
      return;
    }
    if (!esListaCorreosValida(cc, true)) {
      setErrorEnvio('El correo en copia (CC) no tiene un formato válido.');
      return;
    }
    if (asunto.trim().length < 3) {
      setErrorEnvio('Escribe un asunto claro para el correo.');
      return;
    }
    if (cuerpo.trim().length < 10) {
      setErrorEnvio('El contenido del correo está demasiado corto.');
      return;
    }
    setConfirmando(true);
  };

  const confirmarEnvio = async () => {
    setErrorEnvio('');
    setEnviando(true);
    try {
      const r = await enviarCorreoAgente({
        para: para.trim(),
        cc: cc.trim(),
        asunto: asunto.trim(),
        cuerpo: cuerpo.trim(),
        contratoCodigo,
        conversacionId,
        mensajeId,
      });
      const registro = r?.correo || {
        id: `local-${Date.now()}`,
        mensaje_id: mensajeId,
        para: para.trim(),
        cc: cc.trim() || null,
        asunto: asunto.trim(),
        contrato_codigo: contratoCodigo || null,
        enviado_en: new Date().toISOString(),
      };
      setEnviadoInfo(registro);
      setConfirmando(false);
      setEditandoCuerpo(false);
      onEnviado?.(registro);
    } catch (e) {
      setErrorEnvio(e.message || 'No se pudo enviar el correo vía Resend.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className={`ag-mail${yaEnviado ? ' is-enviado' : ''}`}>
      <div className="ag-mail__top">
        <div className="ag-mail__tit">
          <span className="ag-mail__ico" aria-hidden="true">
            {yaEnviado ? <FiCheckCircle /> : <FiMail />}
          </span>
          <div className="ag-mail__tit-txt">
            <b>{etiqueta || 'Propuesta de correo formal'}</b>
            <span>
              {yaEnviado
                ? `Enviado vía Resend · ${formatoHoraCorta(enviadoInfo.enviado_en)}`
                : 'Listo para enviar desde firmas@webbonding.net · Resend'}
            </span>
          </div>
        </div>
        <div className="ag-mail__pills">
          {contratoCodigo && <span className="ag-mail__cod">{contratoCodigo}</span>}
          {yaEnviado ? (
            <span className="ag-mail__estado is-ok"><FiCheck aria-hidden="true" /> Enviado</span>
          ) : !para.trim() ? (
            <span className="ag-mail__estado is-alerta">Falta correo</span>
          ) : null}
        </div>
      </div>

      <div className="ag-mail__campos">
        <label className="ag-mail__fila">
          <span>Para</span>
          <input
            ref={paraInputRef}
            type="text"
            inputMode="email"
            value={para}
            disabled={yaEnviado || enviando}
            onChange={(e) => { setPara(e.target.value); setConfirmando(false); setErrorEnvio(''); }}
            placeholder={nombreDestinatario ? `Correo de ${nombreDestinatario}…` : 'cliente@correo.com'}
          />
        </label>
        <label className="ag-mail__fila">
          <span>CC</span>
          <input
            type="text"
            inputMode="email"
            value={cc}
            disabled={yaEnviado || enviando}
            onChange={(e) => { setCc(e.target.value); setConfirmando(false); setErrorEnvio(''); }}
            placeholder="Opcional (ej. webbonding21@gmail.com)"
          />
        </label>
        <label className="ag-mail__fila">
          <span>Asunto</span>
          <input
            type="text"
            value={asunto}
            disabled={yaEnviado || enviando}
            onChange={(e) => { setAsunto(e.target.value); setConfirmando(false); setErrorEnvio(''); }}
            placeholder="Asunto del correo"
          />
        </label>
      </div>

      <div className="ag-mail__cuerpo">
        {editandoCuerpo && !yaEnviado ? (
          <textarea
            className="ag-mail__textarea"
            rows={10}
            value={cuerpo}
            disabled={enviando}
            onChange={(e) => { setCuerpo(e.target.value); setConfirmando(false); setErrorEnvio(''); }}
          />
        ) : (
          <div className="ag-mail__preview">{cuerpo}</div>
        )}
      </div>

      {errorEnvio && (
        <div className="ag-mail__error" role="alert">{errorEnvio}</div>
      )}

      {confirmando && !yaEnviado && (
        <div className="ag-mail__confirm">
          <p>
            ¿Confirmas enviar este correo vía Resend a <b>{para.trim()}</b>
            {cc.trim() ? <> (con copia a <b>{cc.trim()}</b>)</> : null}?
          </p>
          <div className="ag-mail__confirm-acc">
            <button
              type="button"
              className="ag-mail__btn is-primario"
              onClick={confirmarEnvio}
              disabled={enviando}
            >
              <FiSend aria-hidden="true" /> {enviando ? 'Enviando…' : 'Sí, enviar con Resend'}
            </button>
            <button
              type="button"
              className="ag-mail__btn"
              onClick={() => setConfirmando(false)}
              disabled={enviando}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="ag-mail__pie">
        <div className="ag-mail__pie-izq">
          <button type="button" className="ag-mail__btn" onClick={copiar}>
            {copiado ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar</>}
          </button>
          {!yaEnviado && (
            <button
              type="button"
              className={`ag-mail__btn${editandoCuerpo ? ' is-activo' : ''}`}
              onClick={() => setEditandoCuerpo((v) => !v)}
              disabled={enviando}
            >
              <FiEdit2 aria-hidden="true" /> {editandoCuerpo ? 'Ver vista previa' : 'Editar texto'}
            </button>
          )}
        </div>

        {yaEnviado ? (
          <span className="ag-mail__sent-ok">
            <FiCheckCircle aria-hidden="true" /> Enviado a {enviadoInfo.para}
          </span>
        ) : !confirmando ? (
          <button
            type="button"
            className="ag-mail__btn is-primario"
            onClick={pedirConfirmacion}
            disabled={enviando}
          >
            <FiSend aria-hidden="true" /> Enviar correo
          </button>
        ) : null}
      </div>
    </div>
  );
}

function MarkdownMensaje({
  texto,
  mensajeId,
  conversacionId,
  correosEnviados = [],
  onCorreoEnviado,
}) {
  const bloques = useMemo(() => {
    const src = String(texto ?? '').replace(/\r\n/g, '\n');
    const out = [];
    const lines = src.split('\n');
    let i = 0;

    while (i < lines.length) {
      const l = lines[i];

      // Bloque de código / borrador ```...```
      if (l.trim().startsWith('```')) {
        const lang = l.trim().slice(3).trim();
        const buf = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push({ tipo: 'code', lang, texto: buf.join('\n').trim() });
        continue;
      }

      if (!l.trim()) { i += 1; continue; }
      if (/^---+$/.test(l.trim())) { out.push({ tipo: 'hr' }); i += 1; continue; }

      // Encabezados
      const h = l.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        out.push({ tipo: 'h', nivel: h[1].length, texto: h[2].trim() });
        i += 1;
        continue;
      }

      // Tabla Markdown
      if (l.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(l);
        const rows = [];
        i += 2;
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        out.push({ tipo: 'table', headers, rows });
        continue;
      }

      // Cita >
      if (l.trim().startsWith('>')) {
        const buf = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          buf.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push({ tipo: 'quote', texto: buf.join('\n') });
        continue;
      }

      // Lista sin orden (-, *, •)
      if (/^\s*[-*•]\s+/.test(l)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
          i += 1;
        }
        out.push({ tipo: 'ul', items });
        continue;
      }

      // Lista numerada (1. ...)
      if (/^\s*\d+[.)]\s+/.test(l)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '').trim());
          i += 1;
        }
        out.push({ tipo: 'ol', items });
        continue;
      }

      // Párrafo normal
      const p = [l.trim()];
      i += 1;
      while (
        i < lines.length
        && lines[i].trim()
        && !lines[i].trim().startsWith('```')
        && !lines[i].trim().startsWith('>')
        && !/^#{1,4}\s+/.test(lines[i])
        && !/^\s*[-*•]\s+/.test(lines[i])
        && !/^\s*\d+[.)]\s+/.test(lines[i])
        && !/^---+$/.test(lines[i].trim())
        && !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        p.push(lines[i].trim());
        i += 1;
      }
      out.push({ tipo: 'p', texto: p.join(' ') });
    }
    return out;
  }, [texto]);

  return (
    <div className="ag-md">
      {bloques.map((b, idx) => {
        if (b.tipo === 'hr') return <hr key={idx} className="ag-hr" />;
        if (b.tipo === 'code') {
          const langLow = String(b.lang || '').toLowerCase();
          if (langLow === 'correo' || langLow === 'email' || langLow === 'mail') {
            const propuesta = parsearPropuestaCorreo(b.texto);
            if (propuesta) {
              const codProp = String(propuesta.contrato_codigo ?? '').trim().toUpperCase();
              const asuProp = String(propuesta.asunto ?? '').trim().toLowerCase();
              const envioPrevio = correosEnviados.find((c) => {
                if (c.mensaje_id && mensajeId && c.mensaje_id !== mensajeId) return false;
                if (codProp && c.contrato_codigo && String(c.contrato_codigo).trim().toUpperCase() === codProp) return true;
                if (asuProp && c.asunto && String(c.asunto).trim().toLowerCase() === asuProp) return true;
                return false;
              }) || null;
              return (
                <TarjetaPropuestaCorreo
                  key={`${mensajeId || 'm'}-mail-${idx}`}
                  propuesta={propuesta}
                  mensajeId={mensajeId}
                  conversacionId={conversacionId}
                  envioPrevio={envioPrevio}
                  onEnviado={onCorreoEnviado}
                />
              );
            }
          }
          return <BloqueCopiable key={idx} contenido={b.texto} lenguaje={b.lang} />;
        }
        if (b.tipo === 'h') {
          const Tag = b.nivel <= 2 ? 'h3' : 'h4';
          return <Tag key={idx} className={`ag-h ag-h--${b.nivel}`}>{inlineMd(b.texto)}</Tag>;
        }
        if (b.tipo === 'quote') return <blockquote key={idx} className="ag-quote">{b.texto.split('\n').map((q, j) => <p key={j}>{inlineMd(q)}</p>)}</blockquote>;
        if (b.tipo === 'ul') return <ul key={idx} className="ag-ul">{b.items.map((it, j) => <li key={j}>{inlineMd(it)}</li>)}</ul>;
        if (b.tipo === 'ol') return <ol key={idx} className="ag-ol">{b.items.map((it, j) => <li key={j}>{inlineMd(it)}</li>)}</ol>;
        if (b.tipo === 'table') {
          return (
            <div key={idx} className="ag-table-scroll">
              <table className="ag-table">
                <thead><tr>{b.headers.map((h, j) => <th key={j}>{inlineMd(h)}</th>)}</tr></thead>
                <tbody>
                  {b.rows.map((r, ri) => (
                    <tr key={ri}>{r.map((c, ci) => <td key={ci}>{inlineMd(c)}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <p key={idx}>{inlineMd(b.texto)}</p>;
      })}
    </div>
  );
}

// ── Componente principal del Agente Flotante / Pantalla Completa ─────────────────────────────────────────────

export default function AgenteIA({ seccionActual = 'inicio', acceso, modo, setModo }) {
  const [conversaciones, setConversaciones] = useState([]);
  const [cargandoLista, setCargandoLista] = useState(false);
  const [historialMini, setHistorialMini] = useState(false);

  const [convActiva, setConvActiva] = useState(null);
  const [mensajes, setMensajes] = useState([]);
  const [correosEnviados, setCorreosEnviados] = useState([]);
  const [cargandoConv, setCargandoConv] = useState(false);

  const [entrada, setEntrada] = useState('');
  const [pensando, setPensando] = useState(false);
  const [error, setError] = useState('');
  const [ultimoFalloPregunta, setUltimoFalloPregunta] = useState('');
  const [copiadoId, setCopiadoId] = useState(null);

  // Dictado de voz con Whisper
  const [grabando, setGrabando] = useState(false);
  const [transcribiendo, setTranscribiendo] = useState(false);
  const [segVoz, setSegVoz] = useState(0);
  const grabRef = useRef(null);
  const timerVozRef = useRef(null);

  const finChatRef = useRef(null);
  const textareaRef = useRef(null);

  const abierto = modo === 'mini' || modo === 'completa';
  const esCompleta = modo === 'completa';

  const cargarLista = useCallback(async () => {
    setCargandoLista(true);
    try {
      const lista = await listarConversacionesAgente();
      setConversaciones(lista);
    } catch {
      /* silencioso si aún no hay conversaciones */
    } finally {
      setCargandoLista(false);
    }
  }, []);

  useEffect(() => {
    if (abierto) {
      cargarLista();
      setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [abierto, cargarLista]);

  useEffect(() => {
    if (!esCompleta) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [esCompleta]);

  useEffect(() => {
    if (!abierto) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (esCompleta) setModo('mini');
        else setModo('cerrado');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [abierto, esCompleta, setModo]);

  useEffect(() => {
    if (abierto) {
      finChatRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [mensajes, pensando, abierto]);

  // Limpiar grabadora si se desmonta
  useEffect(() => () => {
    if (timerVozRef.current) clearInterval(timerVozRef.current);
    grabRef.current?.cancelar?.().catch(() => {});
  }, []);

  const abrirConversacion = async (id) => {
    setError('');
    setCargandoConv(true);
    setHistorialMini(false);
    try {
      const r = await obtenerConversacionAgente(id);
      setConvActiva(r.conversacion);
      setMensajes(r.mensajes ?? []);
      setCorreosEnviados(r.correos_enviados ?? []);
    } catch (e) {
      setError(e.message || 'No se pudo cargar esa conversación.');
    } finally {
      setCargandoConv(false);
    }
  };

  const nuevaConversacion = () => {
    setConvActiva(null);
    setMensajes([]);
    setCorreosEnviados([]);
    setError('');
    setHistorialMini(false);
    setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const registrarCorreoEnviado = useCallback((correo) => {
    if (!correo) return;
    setCorreosEnviados((prev) => [...prev, correo]);
  }, []);

  const eliminarConversacion = async (e, id) => {
    e.stopPropagation();
    try {
      await borrarConversacionAgente(id);
      setConversaciones((cs) => cs.filter((c) => c.id !== id));
      if (convActiva?.id === id) nuevaConversacion();
    } catch (err) {
      setError(err.message || 'No se pudo eliminar.');
    }
  };

  const enviar = async (textoForzado) => {
    const q = String(textoForzado ?? entrada).trim();
    if (!q || pensando || transcribiendo) return;
    setEntrada('');
    setError('');
    setUltimoFalloPregunta('');
    setHistorialMini(false);

    const tempId = `u-${Date.now()}`;
    const tempMsg = { id: tempId, rol: 'usuario', contenido: q, creado_en: new Date().toISOString() };
    setMensajes((ms) => [...ms, tempMsg]);
    setPensando(true);

    try {
      const r = await preguntarAgente({
        pregunta: q,
        conversacionId: convActiva?.id ?? null,
        seccionActual,
      });
      setConvActiva(r.conversacion);
      setMensajes((ms) => [...ms, r.mensaje]);
      setConversaciones((cs) => {
        const sin = cs.filter((c) => c.id !== r.conversacion.id);
        return [{ ...r.conversacion, total_mensajes: (cs.find((c) => c.id === r.conversacion.id)?.total_mensajes ?? 0) + 2 }, ...sin];
      });
    } catch (e) {
      // Retirar burbuja temporal y ofrecer Reintentar en 1 clic
      setMensajes((ms) => ms.filter((m) => m.id !== tempId));
      setUltimoFalloPregunta(q);
      setError(e.message || 'No se pudo responder ahora. Intenta de nuevo.');
    } finally {
      setPensando(false);
      setTimeout(() => textareaRef.current?.focus(), 40);
    }
  };

  const alternarVoz = async () => {
    setError('');
    if (grabando) {
      if (timerVozRef.current) clearInterval(timerVozRef.current);
      setGrabando(false);
      setTranscribiendo(true);
      try {
        const res = await grabRef.current?.detener();
        grabRef.current = null;
        if (res?.url) URL.revokeObjectURL(res.url);
        if (res?.blob) {
          const tr = await transcribirVozAgente(res.blob, res.nombreArchivo);
          if (tr?.texto) {
            setEntrada((prev) => (prev.trim() ? `${prev.trim()} ${tr.texto}` : tr.texto));
            setTimeout(() => textareaRef.current?.focus(), 40);
          }
        }
      } catch (e) {
        setError(e.message || 'No se pudo transcribir la nota de voz.');
      } finally {
        setTranscribiendo(false);
        setSegVoz(0);
      }
      return;
    }

    try {
      const g = await crearGrabadorVoz({ deviceId: micGuardado() });
      grabRef.current = g;
      setGrabando(true);
      setSegVoz(0);
      const inicio = Date.now();
      timerVozRef.current = setInterval(() => {
        setSegVoz(Math.floor((Date.now() - inicio) / 1000));
      }, 250);
    } catch (e) {
      setError(e.message || 'No se pudo abrir el micrófono.');
    }
  };

  const copiarRespuesta = async (id, texto) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiadoId(id);
      setTimeout(() => setCopiadoId((prev) => (prev === id ? null : prev)), 1800);
    } catch { /* sin clipboard */ }
  };

  const alTecla = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      enviar();
    }
  };

  const sugerencias = useMemo(() => {
    const propias = SUGERENCIAS_POR_SECCION[seccionActual] ?? [];
    const textos = new Set(propias.map((s) => s.etiqueta));
    return [...propias, ...SUGERENCIAS_BASE.filter((s) => !textos.has(s.etiqueta))].slice(0, 4);
  }, [seccionActual]);

  const alcanceTexto = acceso?.rol === 'admin'
    ? 'Acceso total: contratos PDF · finanzas · fiscal SENIAT · tareas · notas · correos Resend'
    : `Acceso según tu rol (${acceso?.rol_nombre ?? 'Equipo'})`;

  return (
    <>
      {/* Botón flotante visible desde cualquier pantalla del panel */}
      {!abierto && (
        <button
          type="button"
          className="ag-fab"
          onClick={() => setModo('mini')}
          aria-label="Abrir Agente IA de Web Bonding"
          title="Agente IA Web Bonding (⌘J)"
        >
          <span className="ag-fab__ico" aria-hidden="true">
            <FiCpu />
            <i className="ag-fab__dot" />
          </span>
          <span className="ag-fab__txt">
            <b>Agente IA</b>
            <small>⌘J</small>
          </span>
        </button>
      )}

      {/* Velo solo en pantalla completa (en mini ventana puedes seguir viendo y tocando el panel) */}
      {esCompleta && (
        <div className="ag-velo" onClick={() => setModo('mini')} role="presentation" />
      )}

      {abierto && (
        <section
          className={`ag-shell ${esCompleta ? 'is-completa' : 'is-mini'}`}
          role="dialog"
          aria-modal={esCompleta || undefined}
          aria-label="Agente de Inteligencia Artificial Web Bonding"
        >
          {/* Barra lateral de conversaciones (siempre visible en pantalla completa, deslizable en mini) */}
          {(esCompleta || historialMini) && (
            <aside className={`ag-lado${historialMini ? ' is-drawer' : ''}`} aria-label="Historial de consultas">
              <div className="ag-lado__top">
                <button type="button" className="ag-btn-nueva" onClick={nuevaConversacion}>
                  <FiPlus aria-hidden="true" /> Nueva consulta
                </button>
                <button
                  type="button"
                  className={`ag-ico${esCompleta ? ' ag-solo-movil' : ''}`}
                  onClick={() => setHistorialMini(false)}
                  aria-label="Volver al chat"
                >
                  <FiX aria-hidden="true" />
                </button>
              </div>
              <div className="ag-lado__lista">
                {cargandoLista && !conversaciones.length && <p className="ag-lado__vacio">Cargando historial…</p>}
                {!cargandoLista && !conversaciones.length && (
                  <p className="ag-lado__vacio">Tus consultas guardadas aparecerán aquí.</p>
                )}
                {conversaciones.map((c) => (
                  <div
                    key={c.id}
                    className={`ag-conv-item${convActiva?.id === c.id ? ' is-activa' : ''}`}
                    onClick={() => abrirConversacion(c.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') abrirConversacion(c.id); }}
                  >
                    <FiMessageSquare aria-hidden="true" className="ag-conv-item__ico" />
                    <div className="ag-conv-item__txt">
                      <b>{c.titulo}</b>
                      <span>{haceCorto(c.actualizado_en)}</span>
                    </div>
                    <button
                      type="button"
                      className="ag-conv-item__del"
                      onClick={(e) => eliminarConversacion(e, c.id)}
                      aria-label="Borrar conversación"
                      title="Borrar conversación"
                    >
                      <FiTrash2 aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </aside>
          )}

          {/* Área principal del chat */}
          <div className="ag-main">
            <header className="ag-cab">
              <div className="ag-cab__id">
                <span className="ag-cab__ico" aria-hidden="true"><FiCpu /></span>
                <div className="ag-cab__tit">
                  <h2>Agente Web Bonding</h2>
                  <span>{alcanceTexto}</span>
                </div>
              </div>

              <div className="ag-cab__acc">
                <button
                  type="button"
                  className={`ag-ico${historialMini ? ' is-on' : ''}${esCompleta ? ' ag-solo-movil' : ''}`}
                  onClick={() => setHistorialMini((v) => !v)}
                  aria-label="Historial de consultas"
                  title="Historial de consultas"
                >
                  <FiClock aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ag-ico"
                  onClick={nuevaConversacion}
                  aria-label="Nueva consulta"
                  title="Nueva consulta"
                >
                  <FiPlus aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ag-ico"
                  onClick={() => setModo(esCompleta ? 'mini' : 'completa')}
                  aria-label={esCompleta ? 'Reducir a mini ventana' : 'Abrir en pantalla completa'}
                  title={esCompleta ? 'Reducir a mini ventana' : 'Pantalla completa'}
                >
                  {esCompleta ? <FiMinimize2 aria-hidden="true" /> : <FiMaximize2 aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="ag-ico"
                  onClick={() => setModo('cerrado')}
                  aria-label="Cerrar agente"
                  title="Cerrar (Esc)"
                >
                  <FiX aria-hidden="true" />
                </button>
              </div>
            </header>

            <div className="ag-cuerpo">
              <div className="ag-cuerpo__inner">
                {cargandoConv ? (
                  <div className="ag-vacio"><p>Cargando conversación…</p></div>
                ) : !mensajes.length ? (
                  <div className="ag-bienvenida">
                    <div className="ag-bienvenida__marca">
                      <FiCpu aria-hidden="true" />
                    </div>
                    <h3>Pregúntame cualquier cosa de Web Bonding</h3>
                    <p>
                      Leo en vivo tus <b>contratos firmados (cláusulas PDF incluidas)</b>, <b>finanzas en USDT y BCV</b>,
                      <b> impuestos SENIAT/SEMAT</b>, <b>facturas</b>, <b>compras</b>, <b>tareas</b> y <b>notas pendientes</b>
                      {' '}— y preparo <b>correos listos para enviar con Resend</b> cuando tú los confirmes.
                    </p>
                    <div className="ag-sugs">
                      {sugerencias.map((s) => (
                        <button
                          key={s.etiqueta}
                          type="button"
                          className="ag-sug"
                          onClick={() => enviar(s.texto)}
                        >
                          <b>{s.etiqueta}</b>
                          <span>{s.texto}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="ag-hilo">
                    {mensajes.map((m) => {
                      const esYo = m.rol === 'usuario';
                      const fuentes = Array.isArray(m.fuentes) ? m.fuentes : [];
                      return (
                        <article key={m.id} className={`ag-msg ${esYo ? 'is-yo' : 'is-ia'}`}>
                          {!esYo && (
                            <div className="ag-msg__meta">
                              <span className="ag-msg__autor"><FiCpu aria-hidden="true" /> Agente WB</span>
                              {m.modelo && <span className="ag-msg__mod">{String(m.modelo).split('/').pop()}</span>}
                              <button
                                type="button"
                                className="ag-msg__copy"
                                onClick={() => copiarRespuesta(m.id, m.contenido)}
                                title="Copiar respuesta"
                              >
                                {copiadoId === m.id ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar</>}
                              </button>
                            </div>
                          )}

                          {esYo ? (
                            <p className="ag-msg__yo-txt">{m.contenido}</p>
                          ) : (
                            <MarkdownMensaje
                              texto={m.contenido}
                              mensajeId={m.id}
                              conversacionId={convActiva?.id ?? null}
                              correosEnviados={correosEnviados}
                              onCorreoEnviado={registrarCorreoEnviado}
                            />
                          )}

                          {!esYo && fuentes.length > 0 && (
                            <div className="ag-fuentes" aria-label="Fuentes consultadas">
                              {fuentes.map((f, fi) => {
                                const Ico = iconoFuente(f.tipo);
                                return (
                                  <span key={fi} className={`ag-fuente is-${f.tipo}`} title={f.detalle || f.etiqueta}>
                                    <Ico aria-hidden="true" /> {f.etiqueta}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </article>
                      );
                    })}

                    {pensando && (
                      <article className="ag-msg is-ia is-pensando">
                        <div className="ag-pensando">
                          <span className="ag-pulso" aria-hidden="true" />
                          <span>Analizando contratos, finanzas, fiscal y datos en vivo de Web Bonding…</span>
                        </div>
                      </article>
                    )}
                    <div ref={finChatRef} />
                  </div>
                )}
              </div>
            </div>

            {error && (
              <div className="ag-error" role="alert">
                <span>{error}</span>
                {ultimoFalloPregunta && !pensando && (
                  <button type="button" className="ag-error__retry" onClick={() => enviar(ultimoFalloPregunta)}>
                    Reintentar
                  </button>
                )}
              </div>
            )}

            <footer className="ag-pie">
              <div className="ag-pie__inner">
                <div className={`ag-input-caja${grabando ? ' is-grabando' : ''}`}>
                  <button
                    type="button"
                    className={`ag-mic${grabando ? ' is-activo' : ''}`}
                    onClick={alternarVoz}
                    disabled={pensando || transcribiendo}
                    aria-label={grabando ? 'Detener dictado' : 'Dictar pregunta por voz'}
                    title={grabando ? 'Detener y transcribir' : 'Hablar con el agente (Whisper)'}
                  >
                    {grabando ? <FiSquare aria-hidden="true" /> : <FiMic aria-hidden="true" />}
                  </button>

                  {grabando ? (
                    <div className="ag-voz-estado">
                      <span className="ag-voz-dot" />
                      <span>Escuchando… {segVoz}s · Toca el cuadro rojo para transcribir</span>
                    </div>
                  ) : (
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={entrada}
                      disabled={pensando || transcribiendo}
                      onChange={(e) => setEntrada(e.target.value)}
                      onKeyDown={alTecla}
                      placeholder={transcribiendo ? 'Transcribiendo tu voz con Groq Whisper…' : 'Pregunta sobre contratos, impuestos, pagos, tareas o clientes…'}
                    />
                  )}

                  <button
                    type="button"
                    className="ag-enviar"
                    onClick={() => enviar()}
                    disabled={!entrada.trim() || pensando || grabando || transcribiendo}
                    aria-label="Enviar pregunta"
                  >
                    <FiSend aria-hidden="true" />
                  </button>
                </div>
                <p className="ag-nota-pie">
                  Los correos solo se envían si tú confirmas · Resend + Groq 120B · Enter envía, Shift+Enter salta línea
                </p>
              </div>
            </footer>
          </div>
        </section>
      )}
    </>
  );
}
