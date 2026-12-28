// Módulo de Cotizaciones con Inteligencia Artificial (/admin/cotizaciones).
// Permite dictar o escribir lo que se quiere cotizar (igual que en el chat de Cotizar),
// obtener la cotización exacta + benchmark independiente de Precio Sugerido IA (Groq 120B + contexto real de Web Bonding),
// editar cualquier ítem/monto en vivo, ver la vista previa exacta del PDF oficial de 4 páginas y descargarlo/enviarlo.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiCheck, FiClock, FiCopy, FiCpu, FiEdit3, FiEye, FiFileText, FiMail,
  FiMessageSquare, FiMic, FiPlus, FiPrinter, FiSave, FiSend, FiSquare,
  FiTrash2, FiTrendingUp, FiX,
} from 'react-icons/fi';
import {
  borrarCotizacion,
  duplicarCotizacion,
  enviarCotizacionCorreo,
  generarCotizacionIA,
  guardarCotizacion,
  listarCotizaciones,
  obtenerCotizacion,
  transcribirVozCotizacion,
} from '../../lib/cotizaciones';
import {
  aplicarPrecioSugeridoADatos,
  calcularCotizacion,
  fmtFechaSlash,
  fmtUsd,
  generarHtmlCotizacion,
  imprimirCotizacionPdf,
  r2,
} from '../../lib/cotizacionPdf';
import { crearGrabadorVoz, micGuardado } from '../../lib/grabadorVoz';
import '../../assets/Cotizaciones.css';

const ESTADOS = [
  { id: 'borrador', label: 'Borrador' },
  { id: 'enviada', label: 'Enviada' },
  { id: 'aprobada', label: 'Aprobada' },
  { id: 'rechazada', label: 'Rechazada' },
];

const PLANTILLAS_RAPIDAS = [
  {
    etiqueta: 'App Nativa + Web',
    texto: 'Cotízale a un cliente una plataforma con Opción 1 App Web y Opción 2 App Nativa (iOS y Android) con panel administrativo, pagos automáticos en bolívares a tasa BCV (Banco R4) y notificaciones push. Dime también cuánto sugieres cobrarla.',
  },
  {
    etiqueta: 'Sistema ERP / Admin',
    texto: 'Cotízame un sistema administrativo web a medida para control de inventario, ventas multimoneda BCV/USD, compras, cuentas por cobrar, caja diaria y reportes gerenciales en PDF.',
  },
  {
    etiqueta: 'Tienda Online BCV',
    texto: 'Cotízale a un comercio una tienda online moderna con catálogo por categorías, carrito, pago móvil conciliado a tasa BCV, pedidos por WhatsApp y panel para administrar productos y precios.',
  },
  {
    etiqueta: 'App con IA integrada',
    texto: 'Cotízame una aplicación móvil y web con Inteligencia Artificial integrada (lectura de fotos/documentos, dictado por voz y generación automática de reportes PDF) en dos opciones: web y app nativa con tiendas.',
  },
];

function etiquetaVeredicto(v) {
  if (v === 'por_debajo') return { txt: 'Por debajo del valor real', cls: 'is-bajo' };
  if (v === 'premium') return { txt: 'Tarifa premium', cls: 'is-premium' };
  if (v === 'competitivo') return { txt: 'Precio competitivo', cls: 'is-comp' };
  return { txt: 'En rango óptimo', cls: 'is-ok' };
}

function haceCorto(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - Date.parse(iso));
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}

export default function Cotizaciones() {
  const [lista, setLista] = useState([]);
  const [cargandoLista, setCargandoLista] = useState(true);
  const [drawerHistorial, setDrawerHistorial] = useState(false);
  const [busqueda, setBusqueda] = useState('');

  const [cotId, setCotId] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [estado, setEstado] = useState('borrador');
  const [datos, setDatos] = useState(null);
  const [sugerencia, setSugerencia] = useState(null);
  const [historialChat, setHistorialChat] = useState([]);
  const [sinGuardar, setSinGuardar] = useState(false);

  const [vistaDer, setVistaDer] = useState('pdf'); // 'pdf' | 'editar' | 'whatsapp'
  const [vistaMovil, setVistaMovil] = useState('chat'); // 'chat' | 'doc'

  const [entrada, setEntrada] = useState('');
  const [generando, setGenerando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [copiadoWa, setCopiadoWa] = useState(false);

  // Modal de envío por correo (Resend)
  const [modalCorreo, setModalCorreo] = useState(false);
  const [correoForm, setCorreoForm] = useState({ para: '', cc: 'webbonding21@gmail.com', asunto: '', cuerpo: '' });
  const [enviandoCorreo, setEnviandoCorreo] = useState(false);

  // Dictado de voz con Groq Whisper
  const [grabando, setGrabando] = useState(false);
  const [transcribiendo, setTranscribiendo] = useState(false);
  const [segVoz, setSegVoz] = useState(0);
  const grabRef = useRef(null);
  const timerVozRef = useRef(null);
  const finChatRef = useRef(null);
  const inputRef = useRef(null);

  const cargarLista = useCallback(async () => {
    setCargandoLista(true);
    try {
      const items = await listarCotizaciones();
      setLista(items);
    } catch (e) {
      setError(e.message || 'No se pudo cargar el historial de cotizaciones.');
    } finally {
      setCargandoLista(false);
    }
  }, []);

  useEffect(() => { cargarLista(); }, [cargarLista]);

  useEffect(() => () => {
    if (timerVozRef.current) clearInterval(timerVozRef.current);
    grabRef.current?.cancelar?.().catch(() => {});
  }, []);

  useEffect(() => {
    finChatRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [historialChat, generando]);

  const mostrarAviso = (txt) => {
    setAviso(txt);
    setTimeout(() => setAviso((prev) => (prev === txt ? '' : prev)), 3200);
  };

  const abrirCotizacion = async (id) => {
    setError('');
    setDrawerHistorial(false);
    try {
      const c = await obtenerCotizacion(id);
      if (!c) return;
      setCotId(c.id);
      setCodigo(c.codigo);
      setEstado(c.estado || 'borrador');
      setDatos(c.datos || null);
      setSugerencia(c.sugerencia_ia && Object.keys(c.sugerencia_ia).length ? c.sugerencia_ia : null);
      setHistorialChat(Array.isArray(c.historial_chat) ? c.historial_chat : []);
      setSinGuardar(false);
      setVistaDer('pdf');
    } catch (e) {
      setError(e.message || 'No se pudo abrir esa cotización.');
    }
  };

  const nuevaCotizacion = () => {
    setCotId(null);
    setCodigo('');
    setEstado('borrador');
    setDatos(null);
    setSugerencia(null);
    setHistorialChat([]);
    setSinGuardar(false);
    setError('');
    setDrawerHistorial(false);
    setVistaMovil('chat');
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const enviarPrompt = async (textoForzado) => {
    const q = String(textoForzado ?? entrada).trim();
    if (!q || generando || transcribiendo) return;
    setEntrada('');
    setError('');
    const tempUser = { id: `tmp-${Date.now()}`, rol: 'usuario', contenido: q, creado_en: new Date().toISOString() };
    setHistorialChat((prev) => [...prev, tempUser]);
    setGenerando(true);
    try {
      const r = await generarCotizacionIA({
        instruccion: q,
        id: cotId,
        datosActuales: datos,
        historialChat,
      });
      const c = r.cotizacion;
      setCotId(c.id);
      setCodigo(c.codigo);
      setEstado(c.estado || 'borrador');
      setDatos(c.datos);
      setSugerencia(c.sugerencia_ia && Object.keys(c.sugerencia_ia).length ? c.sugerencia_ia : null);
      setHistorialChat(Array.isArray(c.historial_chat) ? c.historial_chat : []);
      setSinGuardar(false);
      cargarLista();
      mostrarAviso(`Cotización ${c.codigo} actualizada (${String(r.modelo || 'Groq').split('/').pop()})`);
    } catch (e) {
      setHistorialChat((prev) => prev.filter((m) => m.id !== tempUser.id));
      setEntrada(q);
      setError(e.message || 'No se pudo generar la cotización. Intenta de nuevo.');
    } finally {
      setGenerando(false);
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
          const tr = await transcribirVozCotizacion(res.blob, res.nombreArchivo);
          if (tr?.texto) {
            setEntrada((prev) => (prev.trim() ? `${prev.trim()} ${tr.texto}` : tr.texto));
            setTimeout(() => inputRef.current?.focus(), 40);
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
      const ini = Date.now();
      timerVozRef.current = setInterval(() => setSegVoz(Math.floor((Date.now() - ini) / 1000)), 250);
    } catch (e) {
      setError(e.message || 'No se pudo activar el micrófono.');
    }
  };

  const actualizarDatos = (parche) => {
    setDatos((prev) => (prev ? { ...prev, ...parche } : prev));
    setSinGuardar(true);
  };

  const guardarCambios = async (estadoForzado) => {
    if (!datos) return;
    setGuardando(true);
    setError('');
    try {
      const est = estadoForzado || estado;
      const c = await guardarCotizacion({
        id: cotId,
        estado: est,
        datos,
        sugerenciaIa: sugerencia,
      });
      setCotId(c.id);
      setCodigo(c.codigo);
      setEstado(c.estado);
      setDatos(c.datos);
      setSinGuardar(false);
      cargarLista();
      mostrarAviso(`Guardada ${c.codigo}`);
    } catch (e) {
      setError(e.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  const aplicarSugerido = () => {
    if (!datos || !sugerencia) return;
    const nuevos = aplicarPrecioSugeridoADatos(datos, sugerencia);
    setDatos(nuevos);
    setSinGuardar(true);
    mostrarAviso('Precio sugerido aplicado a todos los ítems (Publicación fija en US$ 200). Pulsa Guardar.');
  };

  const clonarActual = async (idTarget) => {
    const idUsar = idTarget || cotId;
    if (!idUsar) return;
    setError('');
    try {
      const dup = await duplicarCotizacion(idUsar);
      if (dup) {
        setCotId(dup.id);
        setCodigo(dup.codigo);
        setEstado(dup.estado);
        setDatos(dup.datos);
        setSugerencia(dup.sugerencia_ia || null);
        setHistorialChat([]);
        setSinGuardar(false);
        setDrawerHistorial(false);
        cargarLista();
        mostrarAviso(`Duplicada como ${dup.codigo}`);
      }
    } catch (e) {
      setError(e.message || 'No se pudo duplicar.');
    }
  };

  const eliminar = async (e, idTarget) => {
    e.stopPropagation();
    if (!window.confirm('¿Eliminar esta cotización definitivamente?')) return;
    try {
      await borrarCotizacion(idTarget);
      setLista((prev) => prev.filter((x) => x.id !== idTarget));
      if (cotId === idTarget) nuevaCotizacion();
    } catch (err) {
      setError(err.message || 'No se pudo borrar.');
    }
  };

  const calc = useMemo(() => (datos ? calcularCotizacion(datos) : null), [datos]);

  const htmlPreview = useMemo(() => {
    if (!datos) return '';
    return generarHtmlCotizacion(datos, { autoPrint: false });
  }, [datos]);

  const copiarWhatsapp = async () => {
    const txt = datos?.mensaje_whatsapp || '';
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopiadoWa(true);
      setTimeout(() => setCopiadoWa(false), 1800);
    } catch { /* sin clipboard */ }
  };

  const abrirModalCorreo = () => {
    if (!datos || !calc) return;
    const mon = datos.moneda === 'USDT' ? 'USDT' : 'US$';
    const resumenPrecios = calc.tieneOp2
      ? `- ${datos.op1_nombre}: ${mon} ${fmtUsd(calc.op1Fin)}\n- ${datos.op2_nombre}: ${mon} ${fmtUsd(calc.op2Fin)}`
      : `- ${datos.op1_nombre}: ${mon} ${fmtUsd(calc.op1Fin)}`;
    setCorreoForm({
      para: datos.cliente_correo || '',
      cc: 'webbonding21@gmail.com',
      asunto: `Cotización ${codigo || ''} — ${datos.titulo_proyecto} · Web Bonding, C.A.`.trim(),
      cuerpo: [
        `Estimado(a) ${datos.cliente_nombre || 'cliente'},`,
        '',
        datos.mensaje_whatsapp || `Adjunto y detallo nuestra propuesta formal para el desarrollo de ${datos.titulo_proyecto}.`,
        '',
        `Resumen de inversión (${calc.incluyeIva ? 'IVA 16 % incluido' : 'sin IVA'}):`,
        resumenPrecios,
        '',
        'Quedamos atentos para revisar cualquier detalle o modalidad de pago.',
        '',
        'Atentamente,',
        'Williams Jesús Briceño César',
        'Director — Web Bonding, C.A.',
        'WhatsApp +58-422-057-9731 · webbonding21@gmail.com',
      ].join('\n'),
    });
    setModalCorreo(true);
  };

  const confirmarEnvioCorreo = async (e) => {
    e.preventDefault();
    setEnviandoCorreo(true);
    setError('');
    try {
      await enviarCotizacionCorreo({
        id: cotId,
        codigo,
        para: correoForm.para,
        cc: correoForm.cc,
        asunto: correoForm.asunto,
        cuerpo: correoForm.cuerpo,
      });
      setModalCorreo(false);
      if (estado === 'borrador') setEstado('enviada');
      cargarLista();
      mostrarAviso(`Correo enviado vía Resend a ${correoForm.para}`);
    } catch (err) {
      setError(err.message || 'No se pudo enviar el correo.');
    } finally {
      setEnviandoCorreo(false);
    }
  };

  const listaFiltrada = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return lista;
    return lista.filter((c) => `${c.codigo} ${c.cliente_nombre} ${c.cliente_empresa ?? ''} ${c.titulo_proyecto}`.toLowerCase().includes(q));
  }, [lista, busqueda]);

  const alTecla = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      enviarPrompt();
    }
  };

  // Editores de ítems Op1 / Op2
  const editarItem = (clave, idx, campo, valor) => {
    const arr = [...(datos?.[clave] ?? [])];
    arr[idx] = { ...arr[idx], [campo]: campo === 'precio_sin_iva' ? (Number(valor) || 0) : valor };
    actualizarDatos({ [clave]: arr });
  };
  const agregarItem = (clave) => {
    const arr = [...(datos?.[clave] ?? []), { titulo: 'Nuevo módulo', descripcion: '', precio_sin_iva: 80 }];
    actualizarDatos({ [clave]: arr });
  };
  const quitarItem = (clave, idx) => {
    const arr = (datos?.[clave] ?? []).filter((_, i) => i !== idx);
    actualizarDatos({ [clave]: arr });
  };

  return (
    <div className="ct-wrap">
      {/* ── Barra superior del estudio de cotizaciones ── */}
      <header className="ct-top">
        <div className="ct-top__izq">
          <div className="ct-top__tit">
            <h1>Cotizaciones IA</h1>
            {codigo && <span className="ct-cod">{codigo}</span>}
            {datos && (
              <select
                className={`ct-est is-${estado}`}
                value={estado}
                aria-label="Estado de la cotización"
                onChange={(e) => {
                  setEstado(e.target.value);
                  guardarCambios(e.target.value);
                }}
              >
                {ESTADOS.map((es) => <option key={es.id} value={es.id}>{es.label}</option>)}
              </select>
            )}
          </div>
          <p className="ct-top__sub">
            Explícale a Groq 120B lo que quieres cotizar (por texto o voz) y obtén el PDF oficial de Web Bonding + precio sugerido real.
          </p>
        </div>

        <div className="ct-top__acc">
          <button type="button" className="ct-btn" onClick={() => setDrawerHistorial((v) => !v)}>
            <FiClock aria-hidden="true" /> Historial ({lista.length})
          </button>
          <button type="button" className="ct-btn" onClick={nuevaCotizacion}>
            <FiPlus aria-hidden="true" /> Nueva
          </button>
          {datos && (
            <>
              <button
                type="button"
                className={`ct-btn${sinGuardar ? ' is-alerta' : ''}`}
                onClick={() => guardarCambios()}
                disabled={guardando}
              >
                <FiSave aria-hidden="true" /> {guardando ? 'Guardando…' : sinGuardar ? 'Guardar *' : 'Guardar'}
              </button>
              <button type="button" className="ct-btn" onClick={abrirModalCorreo}>
                <FiMail aria-hidden="true" /> Correo
              </button>
              <button type="button" className="ct-btn is-primario" onClick={() => imprimirCotizacionPdf(datos)}>
                <FiPrinter aria-hidden="true" /> Descargar / Imprimir PDF
              </button>
            </>
          )}
        </div>
      </header>

      {error && <div className="ct-banner is-error" role="alert">{error}</div>}
      {aviso && <div className="ct-banner is-ok" role="status">{aviso}</div>}

      {/* Conmutador móvil entre Chat IA y Vista previa PDF */}
      <div className="ct-movil-tabs">
        <button type="button" className={vistaMovil === 'chat' ? 'is-on' : ''} onClick={() => setVistaMovil('chat')}>
          <FiCpu aria-hidden="true" /> Chat y Precio IA
        </button>
        <button type="button" className={vistaMovil === 'doc' ? 'is-on' : ''} onClick={() => setVistaMovil('doc')}>
          <FiFileText aria-hidden="true" /> PDF y Editor
        </button>
      </div>

      {/* ── Espacio de trabajo principal en 2 columnas ── */}
      <div className="ct-grid">
        {/* ── COLUMNA IZQUIERDA: Chat Cotizador IA + Benchmark de Precio Sugerido ── */}
        <section className={`ct-col-ia${vistaMovil === 'doc' ? ' is-oculto-movil' : ''}`}>
          {/* Tarjeta de Precio Sugerido IA */}
          {sugerencia && calc && (
            <div className="ct-sug-card">
              <div className="ct-sug-card__top">
                <span className="ct-sug-card__k">
                  <FiTrendingUp aria-hidden="true" /> Precio sugerido IA · Contexto Web Bonding
                </span>
                {(() => {
                  const v = etiquetaVeredicto(sugerencia.veredicto);
                  return <span className={`ct-veredicto ${v.cls}`}>{v.txt}</span>;
                })()}
              </div>

              {sugerencia.resumen_veredicto && (
                <p className="ct-sug-card__resumen">{sugerencia.resumen_veredicto}</p>
              )}

              <div className="ct-comp-grid">
                <div className="ct-comp-box">
                  <small>Tu cotización actual</small>
                  <b>US$ {fmtUsd(calc.op1Fin)}</b>
                  <span>{calc.tieneOp2 ? `Opción 2 Nativa: US$ ${fmtUsd(calc.op2Fin)}` : 'Opción única'}</span>
                  <i>Mant: US$ {fmtUsd(calc.mant1)}{calc.tieneOp2 ? ` / ${fmtUsd(calc.mant2)}` : ''}/mes</i>
                </div>
                <div className="ct-comp-box is-sug">
                  <small>Sugerido por IA</small>
                  <b>US$ {fmtUsd(sugerencia.precio_sugerido_op1_con_iva || calc.op1Fin)}</b>
                  <span>
                    {calc.tieneOp2 && sugerencia.precio_sugerido_op2_con_iva
                      ? `Opción 2 Nativa: US$ ${fmtUsd(sugerencia.precio_sugerido_op2_con_iva)}`
                      : (sugerencia.rango_mercado_op1 || 'Según complejidad')}
                  </span>
                  <i>
                    Mant: US$ {fmtUsd(sugerencia.mant_sugerido_op1 || calc.mant1)}
                    {calc.tieneOp2 && sugerencia.mant_sugerido_op2 ? ` / ${fmtUsd(sugerencia.mant_sugerido_op2)}` : ''}/mes
                  </i>
                </div>
              </div>

              {sugerencia.justificacion && (
                <p className="ct-sug-card__just">{sugerencia.justificacion}</p>
              )}

              {Array.isArray(sugerencia.proyectos_referencia) && sugerencia.proyectos_referencia.length > 0 && (
                <div className="ct-refs">
                  {sugerencia.proyectos_referencia.map((pr, idx) => (
                    <span key={idx} className="ct-ref-chip" title={pr.similitud}>
                      <b>{pr.proyecto}</b> · {pr.precio}
                    </span>
                  ))}
                </div>
              )}

              {Array.isArray(sugerencia.recomendaciones_cierre) && sugerencia.recomendaciones_cierre.length > 0 && (
                <ul className="ct-tips">
                  {sugerencia.recomendaciones_cierre.map((t, i) => <li key={i}>{t}</li>)}
                </ul>
              )}

              <div className="ct-sug-card__pie">
                <button type="button" className="ct-btn is-lima" onClick={aplicarSugerido}>
                  <FiCheck aria-hidden="true" /> Aplicar precio sugerido a esta cotización
                </button>
              </div>
            </div>
          )}

          {/* Hilo conversacional con la IA */}
          <div className="ct-chat-cuerpo">
            {!historialChat.length ? (
              <div className="ct-chat-vacio">
                <span className="ct-chat-vacio__ico"><FiCpu aria-hidden="true" /></span>
                <h3>¿Qué proyecto vamos a cotizar hoy?</h3>
                <p>
                  Cuéntame como me explicas en tu chat de Cotizar: nombre del cliente, qué necesita, si quiere web o app nativa,
                  si tienes un precio objetivo o descuento — y yo armo la cotización exacta <b>y además te sugiero cuánto cobraría Web Bonding</b>.
                </p>
                <div className="ct-plantillas">
                  {PLANTILLAS_RAPIDAS.map((pl) => (
                    <button key={pl.etiqueta} type="button" className="ct-plantilla" onClick={() => enviarPrompt(pl.texto)}>
                      <b>{pl.etiqueta}</b>
                      <span>{pl.texto}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="ct-hilo">
                {historialChat.map((m) => (
                  <article key={m.id} className={`ct-msg ${m.rol === 'usuario' ? 'is-yo' : 'is-ia'}`}>
                    {m.rol !== 'usuario' && (
                      <div className="ct-msg__meta">
                        <span><FiCpu aria-hidden="true" /> Cotizador IA</span>
                        {m.modelo && <em>{String(m.modelo).split('/').pop()}</em>}
                      </div>
                    )}
                    <p>{m.contenido}</p>
                  </article>
                ))}
                {generando && (
                  <article className="ct-msg is-ia is-pensando">
                    <span className="ct-pulso" aria-hidden="true" />
                    <span>Calculando alcance, benchmark de precios Web Bonding y PDF oficial con Groq 120B…</span>
                  </article>
                )}
                <div ref={finChatRef} />
              </div>
            )}
          </div>

          {/* Entrada de chat + dictado por voz */}
          <div className="ct-chat-pie">
            <div className={`ct-input-caja${grabando ? ' is-grabando' : ''}`}>
              <button
                type="button"
                className={`ct-mic${grabando ? ' is-activo' : ''}`}
                onClick={alternarVoz}
                disabled={generando || transcribiendo}
                title={grabando ? 'Detener y transcribir' : 'Dictar cotización por voz (Whisper)'}
              >
                {grabando ? <FiSquare aria-hidden="true" /> : <FiMic aria-hidden="true" />}
              </button>

              {grabando ? (
                <div className="ct-voz-estado">
                  <i className="ct-voz-dot" />
                  <span>Escuchando… {segVoz}s · Toca el cuadro rojo para transcribir</span>
                </div>
              ) : (
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={entrada}
                  disabled={generando || transcribiendo}
                  onChange={(e) => setEntrada(e.target.value)}
                  onKeyDown={alTecla}
                  placeholder={
                    transcribiendo
                      ? 'Transcribiendo tu voz con Groq Whisper…'
                      : datos
                        ? 'Pide cambios en vivo: «bájale a $1.200 con 15%», «pásala a USDT sin IVA», «agrega módulo de entregas»…'
                        : 'Ej.: Cotízale a Juan una app de pedidos para su restaurante, web y app nativa con pagos BCV R4, en $1.400…'
                  }
                />
              )}

              <button
                type="button"
                className="ct-send"
                onClick={() => enviarPrompt()}
                disabled={!entrada.trim() || generando || grabando || transcribiendo}
                aria-label="Generar o ajustar cotización"
              >
                <FiSend aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>

        {/* ── COLUMNA DERECHA: Vista Previa Real del PDF + Editor + WhatsApp ── */}
        <section className={`ct-col-doc${vistaMovil === 'chat' ? ' is-oculto-movil' : ''}`}>
          <div className="ct-doc-tabs">
            <button type="button" className={vistaDer === 'pdf' ? 'is-on' : ''} onClick={() => setVistaDer('pdf')}>
              <FiEye aria-hidden="true" /> Vista previa PDF
            </button>
            <button type="button" className={vistaDer === 'editar' ? 'is-on' : ''} onClick={() => setVistaDer('editar')} disabled={!datos}>
              <FiEdit3 aria-hidden="true" /> Editar datos e ítems
            </button>
            <button type="button" className={vistaDer === 'whatsapp' ? 'is-on' : ''} onClick={() => setVistaDer('whatsapp')} disabled={!datos}>
              <FiMessageSquare aria-hidden="true" /> Mensaje WhatsApp
            </button>
          </div>

          {!datos ? (
            <div className="ct-doc-vacio">
              <FiFileText aria-hidden="true" />
              <h4>Aquí verás el PDF oficial de Web Bonding en tiempo real</h4>
              <p>
                Describe el proyecto en el panel izquierdo (por texto o voz) o abre una cotización previa desde <b>Historial</b>.
                Incluye automáticamente cabecera corporativa, ítems sin IVA, IVA 16 %, ofertas, modalidades de pago y mantenimiento 10/15/20 %.
              </p>
            </div>
          ) : vistaDer === 'pdf' ? (
            <div className="ct-pdf-wrap">
              <iframe
                title="Vista previa PDF Cotización Web Bonding"
                className="ct-pdf-frame"
                srcDoc={htmlPreview}
              />
            </div>
          ) : vistaDer === 'whatsapp' ? (
            <div className="ct-wa-panel">
              <div className="ct-wa-panel__top">
                <b>Mensaje listo para enviar junto al PDF</b>
                <button type="button" className="ct-btn is-primario" onClick={copiarWhatsapp}>
                  {copiadoWa ? <><FiCheck aria-hidden="true" /> Copiado</> : <><FiCopy aria-hidden="true" /> Copiar mensaje</>}
                </button>
              </div>
              <textarea
                rows={14}
                value={datos.mensaje_whatsapp || ''}
                onChange={(e) => actualizarDatos({ mensaje_whatsapp: e.target.value })}
              />
              {datos.cliente_telefono && (
                <a
                  className="ct-btn"
                  href={`https://wa.me/${String(datos.cliente_telefono).replace(/\D/g, '')}?text=${encodeURIComponent(datos.mensaje_whatsapp || '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <FiSend aria-hidden="true" /> Abrir en WhatsApp con {datos.cliente_nombre}
                </a>
              )}
            </div>
          ) : (
            <div className="ct-editor">
              {/* Datos generales */}
              <fieldset className="ct-fs">
                <legend>Cliente y configuración</legend>
                <div className="ct-form-grid">
                  <label>
                    <span>Cliente</span>
                    <input value={datos.cliente_nombre || ''} onChange={(e) => actualizarDatos({ cliente_nombre: e.target.value })} />
                  </label>
                  <label>
                    <span>Subtítulo / Empresa</span>
                    <input value={datos.subtitulo_cliente || ''} onChange={(e) => actualizarDatos({ subtitulo_cliente: e.target.value })} />
                  </label>
                  <label className="is-full">
                    <span>Título del proyecto</span>
                    <input value={datos.titulo_proyecto || ''} onChange={(e) => actualizarDatos({ titulo_proyecto: e.target.value })} />
                  </label>
                  <label>
                    <span>Correo del cliente</span>
                    <input type="email" value={datos.cliente_correo || ''} onChange={(e) => actualizarDatos({ cliente_correo: e.target.value })} />
                  </label>
                  <label>
                    <span>Teléfono / WhatsApp</span>
                    <input value={datos.cliente_telefono || ''} onChange={(e) => actualizarDatos({ cliente_telefono: e.target.value })} />
                  </label>
                  <label>
                    <span>Fecha</span>
                    <input type="date" value={datos.fecha_emision || ''} onChange={(e) => actualizarDatos({ fecha_emision: e.target.value })} />
                  </label>
                  <label>
                    <span>Validez (días)</span>
                    <input type="number" min={1} max={180} value={datos.validez_dias || 15} onChange={(e) => actualizarDatos({ validez_dias: Number(e.target.value) || 15 })} />
                  </label>
                  <label>
                    <span>Moneda</span>
                    <select value={datos.moneda || 'BCV'} onChange={(e) => actualizarDatos({ moneda: e.target.value })}>
                      <option value="BCV">US$ a tasa BCV</option>
                      <option value="USDT">USDT (Binance)</option>
                      <option value="USD">US$ (Internacional)</option>
                    </select>
                  </label>
                  <label>
                    <span>Descuento (%)</span>
                    <input type="number" min={0} max={70} step={0.5} value={datos.descuento_pct ?? 0} onChange={(e) => actualizarDatos({ descuento_pct: Number(e.target.value) || 0 })} />
                  </label>
                  <label>
                    <span>Nombre de la oferta</span>
                    <input value={datos.descuento_etiqueta || 'Oferta Especial'} onChange={(e) => actualizarDatos({ descuento_etiqueta: e.target.value })} />
                  </label>
                  <div className="ct-checks">
                    <label className="ct-chk">
                      <input type="checkbox" checked={datos.incluye_iva !== false} onChange={(e) => actualizarDatos({ incluye_iva: e.target.checked })} />
                      <span>Incluir IVA 16 %</span>
                    </label>
                    <label className="ct-chk">
                      <input type="checkbox" checked={Boolean(datos.tiene_opcion_2)} onChange={(e) => actualizarDatos({ tiene_opcion_2: e.target.checked })} />
                      <span>Incluir Opción 2 (App Nativa)</span>
                    </label>
                  </div>
                </div>
              </fieldset>

              {/* Ítems Opción 1 */}
              <fieldset className="ct-fs">
                <legend>
                  <span>{datos.op1_nombre || 'Opción 1'} · Total: US$ {fmtUsd(calc.op1Fin)}</span>
                  <button type="button" className="ct-btn-mini" onClick={() => agregarItem('op1_items')}>
                    <FiPlus aria-hidden="true" /> Ítem
                  </button>
                </legend>
                <div className="ct-items-edit">
                  {(datos.op1_items || []).map((it, idx) => (
                    <div key={idx} className="ct-item-row">
                      <span className="ct-item-row__n">{idx + 1}</span>
                      <div className="ct-item-row__campos">
                        <input
                          className="is-bold"
                          value={it.titulo || ''}
                          placeholder="Nombre del módulo"
                          onChange={(e) => editarItem('op1_items', idx, 'titulo', e.target.value)}
                        />
                        <input
                          value={it.descripcion || ''}
                          placeholder="Descripción breve para el cliente"
                          onChange={(e) => editarItem('op1_items', idx, 'descripcion', e.target.value)}
                        />
                      </div>
                      <input
                        className="ct-item-row__precio"
                        type="number"
                        step="0.01"
                        min="0"
                        value={it.precio_sin_iva ?? 0}
                        onChange={(e) => editarItem('op1_items', idx, 'precio_sin_iva', e.target.value)}
                      />
                      <button type="button" className="ct-ico-del" onClick={() => quitarItem('op1_items', idx)} title="Quitar ítem">
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </fieldset>

              {/* Ítems Opción 2 */}
              {datos.tiene_opcion_2 && (
                <fieldset className="ct-fs">
                  <legend>
                    <span>{datos.op2_nombre || 'Opción 2'} · Total: US$ {fmtUsd(calc.op2Fin)}</span>
                    <button type="button" className="ct-btn-mini" onClick={() => agregarItem('op2_items')}>
                      <FiPlus aria-hidden="true" /> Ítem
                    </button>
                  </legend>
                  <div className="ct-items-edit">
                    {(datos.op2_items || []).map((it, idx) => (
                      <div key={idx} className="ct-item-row">
                        <span className="ct-item-row__n">{(datos.op1_items?.length || 0) + idx + 1}</span>
                        <div className="ct-item-row__campos">
                          <input
                            className="is-bold"
                            value={it.titulo || ''}
                            onChange={(e) => editarItem('op2_items', idx, 'titulo', e.target.value)}
                          />
                          <input
                            value={it.descripcion || ''}
                            onChange={(e) => editarItem('op2_items', idx, 'descripcion', e.target.value)}
                          />
                        </div>
                        <input
                          className="ct-item-row__precio"
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.precio_sin_iva ?? 0}
                          onChange={(e) => editarItem('op2_items', idx, 'precio_sin_iva', e.target.value)}
                        />
                        <button type="button" className="ct-ico-del" onClick={() => quitarItem('op2_items', idx)} title="Quitar ítem">
                          <FiTrash2 aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}

              {/* Mantenimiento mensual (10/15/20 % fijos) */}
              <fieldset className="ct-fs">
                <legend>Servicio Técnico y Mantenimiento (10 % · 15 % · 20 % fijos)</legend>
                <div className="ct-form-grid">
                  <label>
                    <span>Mensualidad Opción 1 (US$)</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={datos.mant_op1_mensual ?? 0}
                      onChange={(e) => actualizarDatos({ mant_op1_mensual: r2(e.target.value) })}
                    />
                  </label>
                  {datos.tiene_opcion_2 && (
                    <label>
                      <span>Mensualidad Opción 2 (US$)</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={datos.mant_op2_mensual ?? 0}
                        onChange={(e) => actualizarDatos({ mant_op2_mensual: r2(e.target.value) })}
                      />
                    </label>
                  )}
                  <label className="is-full">
                    <span>Qué cubre el mantenimiento</span>
                    <textarea
                      rows={2}
                      value={datos.mant_descripcion || ''}
                      onChange={(e) => actualizarDatos({ mant_descripcion: e.target.value })}
                    />
                  </label>
                </div>
                <div className="ct-mant-resumen">
                  {calc.tablaMant.map((m) => (
                    <span key={m.periodo}>
                      <b>{m.periodo}:</b> US$ {fmtUsd(m.op1)}{calc.tieneOp2 ? ` / US$ ${fmtUsd(m.op2)}` : ''}
                    </span>
                  ))}
                </div>
              </fieldset>
            </div>
          )}
        </section>
      </div>

      {/* ── Drawer lateral de Historial de cotizaciones guardadas ── */}
      {drawerHistorial && (
        <div className="ct-velo" onClick={() => setDrawerHistorial(false)} role="presentation">
          <aside className="ct-drawer" onClick={(e) => e.stopPropagation()} aria-label="Historial de cotizaciones">
            <div className="ct-drawer__top">
              <h3>Cotizaciones guardadas ({lista.length})</h3>
              <button type="button" className="ct-btn-mini" onClick={() => setDrawerHistorial(false)}>
                <FiX aria-hidden="true" />
              </button>
            </div>
            <input
              className="ct-drawer__buscar"
              type="search"
              placeholder="Buscar por cliente, proyecto o código…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
            <div className="ct-drawer__lista">
              {cargandoLista && !lista.length && <p className="ct-drawer__vacio">Cargando…</p>}
              {!cargandoLista && !listaFiltrada.length && <p className="ct-drawer__vacio">Sin cotizaciones aún.</p>}
              {listaFiltrada.map((c) => (
                <div
                  key={c.id}
                  className={`ct-hist-item${cotId === c.id ? ' is-activa' : ''}`}
                  onClick={() => abrirCotizacion(c.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') abrirCotizacion(c.id); }}
                >
                  <div className="ct-hist-item__top">
                    <span className="ct-hist-item__cod">{c.codigo}</span>
                    <span className={`ct-hist-item__est is-${c.estado}`}>{c.estado}</span>
                  </div>
                  <b>{c.cliente_nombre || 'Cliente'}</b>
                  <p>{c.titulo_proyecto}</p>
                  <div className="ct-hist-item__pie">
                    <span>
                      US$ {fmtUsd(c.total_op1)}{c.total_op2 ? ` / ${fmtUsd(c.total_op2)}` : ''} · {fmtFechaSlash(c.fecha_emision) || haceCorto(c.actualizado_en)}
                    </span>
                    <div className="ct-hist-item__acc">
                      <button type="button" title="Duplicar" onClick={(e) => { e.stopPropagation(); clonarActual(c.id); }}>
                        <FiCopy aria-hidden="true" />
                      </button>
                      <button type="button" title="Eliminar" onClick={(e) => eliminar(e, c.id)}>
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* ── Modal de envío por correo (Resend con confirmación explícita) ── */}
      {modalCorreo && (
        <div className="ct-velo" onClick={() => !enviandoCorreo && setModalCorreo(false)} role="presentation">
          <form className="ct-modal" onClick={(e) => e.stopPropagation()} onSubmit={confirmarEnvioCorreo}>
            <div className="ct-modal__top">
              <h3><FiMail aria-hidden="true" /> Enviar cotización por correo (Resend)</h3>
              <button type="button" className="ct-btn-mini" onClick={() => setModalCorreo(false)} disabled={enviandoCorreo}>
                <FiX aria-hidden="true" />
              </button>
            </div>
            <p className="ct-modal__nota">
              Se enviará desde <code>firmas@webbonding.net</code> (respuesta a <code>webbonding21@gmail.com</code>).
              Descarga el PDF primero si deseas adjuntarlo también por WhatsApp.
            </p>
            <label>
              <span>Para</span>
              <input
                type="email"
                required
                value={correoForm.para}
                onChange={(e) => setCorreoForm((f) => ({ ...f, para: e.target.value }))}
                placeholder="correo@cliente.com"
              />
            </label>
            <label>
              <span>CC</span>
              <input
                type="text"
                value={correoForm.cc}
                onChange={(e) => setCorreoForm((f) => ({ ...f, cc: e.target.value }))}
              />
            </label>
            <label>
              <span>Asunto</span>
              <input
                type="text"
                required
                value={correoForm.asunto}
                onChange={(e) => setCorreoForm((f) => ({ ...f, asunto: e.target.value }))}
              />
            </label>
            <label>
              <span>Mensaje</span>
              <textarea
                rows={8}
                required
                value={correoForm.cuerpo}
                onChange={(e) => setCorreoForm((f) => ({ ...f, cuerpo: e.target.value }))}
              />
            </label>
            <div className="ct-modal__pie">
              <button type="button" className="ct-btn" onClick={() => setModalCorreo(false)} disabled={enviandoCorreo}>
                Cancelar
              </button>
              <button type="submit" className="ct-btn is-primario" disabled={enviandoCorreo}>
                <FiSend aria-hidden="true" /> {enviandoCorreo ? 'Enviando…' : 'Confirmar y enviar vía Resend'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
