// /p/:code — Pantalla minimalista pública de Pago Móvil y Débito Inmediato · Web Bonding
// Diseño editorial aprobado: degradado cálido durazno-lavanda + base carbón + tarjeta blanca flotante.
// Soporta Canal 1 (Personal · Bank Driver API 2–5 s) y Canal 2 (Corporativo · R4 Conecta / PayEngine).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useParams } from 'react-router-dom';
import {
  confirmarDebitoCorp,
  consultarEstadoCorp,
  copiarTexto,
  fmtBs,
  formatearNumeroVe,
  obtenerMetaCheckout,
  pedirOtpDebitoCorp,
  reportarPagoMovilCorp,
  verificarPagoPersonal,
} from '../lib/pagos';
import '../assets/PagoPublico.css';

function fechaHoyEyebrow() {
  return new Date()
    .toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'short' })
    .toUpperCase();
}

export default function PagoPublico() {
  const { code = '' } = useParams();

  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [meta, setMeta] = useState(null);

  // Navegación interna de la tarjeta: 'datos' | 'verify' | 'debito'
  const [tab, setTab] = useState('datos');
  const [toast, setToast] = useState('');
  const [campoCopiado, setCampoCopiado] = useState('');
  const [todoCopiado, setTodoCopiado] = useState(false);

  // Verificación de referencia (Pago Móvil Personal u Oficial)
  const [referencia, setReferencia] = useState('');
  const [verificando, setVerificando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [banner, setBanner] = useState(null); // { tipo: 'error' | 'info', texto: string }
  const [comprobante, setComprobante] = useState(null); // { tx, elapsedMs, link }

  // Débito Inmediato (Canal Corporativo cuando permitirDebito está activo)
  const [debBanco, setDebBanco] = useState('0102');
  const [debDocTipo, setDebDocTipo] = useState('V');
  const [debCedulaNum, setDebCedulaNum] = useState('');
  const [debTelefono, setDebTelefono] = useState('');
  const [debNombre, setDebNombre] = useState('');
  const [debOtp, setDebOtp] = useState('');
  const [otpEnviado, setOtpEnviado] = useState(false);
  const [debOcupado, setDebOcupado] = useState(false);
  const [debEsperando, setDebEsperando] = useState(false);
  const [debMensajeEspera, setDebMensajeEspera] = useState('Confirmando con tu banco… Suele tardar entre 25 y 50 segundos.');
  const [debSegundos, setDebSegundos] = useState(0);

  const refInput = useRef(null);
  const toastTimer = useRef(null);
  const cronoTimer = useRef(null);
  const pollTimer = useRef(null);

  const mostrarToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 1900);
  }, []);

  const detenerCrono = useCallback(() => {
    if (cronoTimer.current) {
      clearInterval(cronoTimer.current);
      cronoTimer.current = null;
    }
  }, []);

  const iniciarCrono = useCallback(() => {
    detenerCrono();
    const t0 = performance.now();
    setSegundos(0);
    cronoTimer.current = setInterval(() => {
      setSegundos((performance.now() - t0) / 1000);
    }, 100);
    return t0;
  }, [detenerCrono]);

  useEffect(() => () => {
    detenerCrono();
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (pollTimer.current) clearInterval(pollTimer.current);
  }, [detenerCrono]);

  const cargarMeta = useCallback(async () => {
    setCargando(true);
    setErrorCarga('');
    try {
      const d = await obtenerMetaCheckout(code);
      setMeta(d);
      if (d?.paymentLink?.status === 'pagado') {
        setComprobante({
          tx: {
            reference: d.paymentLink.paidReference,
            amount: d.paymentLink.paidAmount ?? d.paymentLink.amountBs,
            postedAt: d.paymentLink.paidAt,
          },
          elapsedMs: 0,
          link: d.paymentLink,
        });
      } else if (d?.paymentLink?.status === 'verificando' && d?.intentoVivo?.metodo === 'debito_inmediato') {
        setTab('debito');
        setDebEsperando(true);
      } else if (d?.paymentLink?.status === 'verificando' && d?.paymentLink?.paidReference) {
        setTab('verify');
        setBanner({
          tipo: 'info',
          texto: `Ya recibimos tu referencia (${d.paymentLink.paidReference}). Estamos validándola en línea.`,
        });
      }
    } catch (e) {
      setErrorCarga(e.message || 'No se pudo cargar este enlace de pago.');
    }
    setCargando(false);
  }, [code]);

  useEffect(() => {
    if (code) cargarMeta();
  }, [code, cargarMeta]);

  // Polling silencioso para Débito Inmediato corporativo en estado sin_veredicto (lee solo Postgres del motor)
  const consultarDebitoAhora = useCallback(async () => {
    if (!code) return;
    try {
      const r = await consultarEstadoCorp(code);
      if (r.estado === 'aprobado' && r.paymentLink) {
        setDebEsperando(false);
        setComprobante({ tx: r.transaction, elapsedMs: 0, link: r.paymentLink });
        setMeta((prev) => (prev ? { ...prev, paymentLink: r.paymentLink } : prev));
      } else if (r.estado === 'rechazado') {
        setDebEsperando(false);
        setOtpEnviado(false);
        setDebOtp('');
        setBanner({ tipo: 'error', texto: r.error || 'El banco no aprobó el pago. No se cobró nada.' });
        if (r.paymentLink) setMeta((prev) => (prev ? { ...prev, paymentLink: r.paymentLink } : prev));
      } else if (r.mensaje) {
        setDebMensajeEspera(r.mensaje);
        if (r.segundosEnVuelo != null) setDebSegundos(Number(r.segundosEnVuelo));
      }
    } catch {
      // Seguir intentando suavemente
    }
  }, [code]);

  useEffect(() => {
    if (!debEsperando || !code) return undefined;
    const t0 = Date.now();
    const tick = setInterval(() => {
      setDebSegundos((prev) => Math.max(prev + 1, Math.round((Date.now() - t0) / 1000)));
    }, 1000);
    pollTimer.current = setInterval(consultarDebitoAhora, 3000);
    return () => {
      clearInterval(tick);
      if (pollTimer.current) {
        clearInterval(pollTimer.current);
        pollTimer.current = null;
      }
    };
  }, [debEsperando, code, consultarDebitoAhora]);

  const link = meta?.paymentLink || null;
  const pm = meta?.pagoMovil || {};
  const esCorp = meta?.canal === 'corporativo';
  const permitirDebito = Boolean(link?.permitirDebito);
  const brandName = link?.brandName || 'Web Bonding';
  const showLogo = link ? link.showWbLogo !== false : true;
  const warm = Boolean(meta?.sessionWarm);
  const expectedMax = Math.max(Number(meta?.expectedMaxSeconds || 5), 4);
  const pctProgreso = Math.min(94, 8 + (segundos / expectedMax) * 86);

  const cambiarTab = (nuevo, enfocarInput = false) => {
    if (comprobante) return;
    setTab(nuevo);
    setBanner(null);
    if (nuevo === 'verify' && enfocarInput) {
      setTimeout(() => refInput.current?.focus(), 120);
    }
  };

  const copiarCampo = async (cual) => {
    let val = '';
    let etiqueta = '';
    if (cual === 'bank') {
      val = pm.bankCode || '0169';
      etiqueta = `Código de banco copiado (${val})`;
    } else if (cual === 'doc') {
      val = pm.documentRaw || String(pm.document || '').replace(/[^0-9A-Za-z]/g, '');
      etiqueta = 'Cédula / RIF copiada';
    } else if (cual === 'phone') {
      val = pm.phoneRaw || String(pm.phone || '').replace(/\D/g, '');
      etiqueta = 'Teléfono copiado';
    } else if (cual === 'amount' && link) {
      val = Number(link.amountBs).toFixed(2).replace('.', ',');
      etiqueta = `Monto exacto copiado (${val})`;
    }
    if (!val) return;
    if (await copiarTexto(val)) {
      mostrarToast(`✓ ${etiqueta}`);
      setCampoCopiado(cual);
      setTimeout(() => setCampoCopiado((prev) => (prev === cual ? '' : prev)), 1400);
    }
  };

  const copiarTodos = async () => {
    const lineas = [
      'Datos de Pago Móvil:',
      `Banco: ${pm.bankLabel || '0169 · Banco R4'}`,
      `Cédula/RIF: ${pm.document || ''}`,
      `Teléfono: ${pm.phone || ''}`,
    ];
    if (link?.amountBs) lineas.push(`Monto exacto: ${fmtBs(link.amountBs)}`);
    if (await copiarTexto(lineas.join('\n'))) {
      mostrarToast('✓ Todos los datos de Pago Móvil copiados');
      setTodoCopiado(true);
      setTimeout(() => setTodoCopiado(false), 1600);
    }
  };

  const enviarVerificacion = async (e) => {
    e.preventDefault();
    const refLimpia = referencia.trim();
    if (refLimpia.replace(/\D/g, '').length < 4) {
      refInput.current?.focus();
      return;
    }

    setBanner(null);
    setVerificando(true);
    const t0 = iniciarCrono();

    try {
      const r = esCorp
        ? await reportarPagoMovilCorp(link.code, refLimpia)
        : await verificarPagoPersonal(link.code, refLimpia);

      detenerCrono();
      const elapsedMs = Number(r.elapsedMs ?? Math.round(performance.now() - t0));

      if (r.matched && r.transaction) {
        const plFinal = r.paymentLink || link;
        setMeta((prev) => (prev ? { ...prev, paymentLink: plFinal } : prev));
        setComprobante({ tx: r.transaction, elapsedMs, link: plFinal });
        return;
      }

      if (r.status === 'reportado' || r.status === 'en_vuelo') {
        if (r.paymentLink) setMeta((prev) => (prev ? { ...prev, paymentLink: r.paymentLink } : prev));
        setBanner({ tipo: 'info', texto: r.message || 'Referencia recibida. Estamos validándola.' });
        return;
      }

      setBanner({
        tipo: 'error',
        texto: r.message || `No encontramos todavía ese Pago Móvil por ${fmtBs(link.amountBs)} con referencia "${refLimpia}". Verifica los dígitos o intenta de nuevo en 10 segundos.`,
      });
    } catch (err) {
      detenerCrono();
      setBanner({ tipo: 'error', texto: err.message || 'Error consultando el pago. Intenta de nuevo en unos segundos.' });
    } finally {
      setVerificando(false);
    }
  };

  const cedulaCompleta = `${debDocTipo}${debCedulaNum.replace(/\D/g, '')}`;

  const solicitarOtp = async (e) => {
    e.preventDefault();
    setBanner(null);
    if (debCedulaNum.replace(/\D/g, '').length < 5) {
      setBanner({ tipo: 'error', texto: 'Escribe un número de cédula o RIF válido.' });
      return;
    }
    setDebOcupado(true);
    try {
      const r = await pedirOtpDebitoCorp(link.code, {
        banco: debBanco,
        cedula: cedulaCompleta,
        telefono: debTelefono.replace(/\D/g, ''),
      });
      setOtpEnviado(true);
      setBanner({ tipo: 'info', texto: r.mensaje || 'Tu banco te envió un código SMS. Escríbelo abajo para confirmar.' });
    } catch (err) {
      setBanner({ tipo: 'error', texto: err.message || 'No se pudo enviar el código SMS.' });
    }
    setDebOcupado(false);
  };

  const ejecutarDebito = async (e) => {
    e.preventDefault();
    setBanner(null);
    setDebOcupado(true);
    try {
      const r = await confirmarDebitoCorp(link.code, {
        banco: debBanco,
        cedula: cedulaCompleta,
        telefono: debTelefono.replace(/\D/g, ''),
        otp: debOtp.replace(/\s/g, ''),
        nombre: debNombre || link?.clientName || 'Cliente Web Bonding',
      });
      if (r.estado === 'aprobado') {
        const plFinal = r.paymentLink || link;
        setMeta((prev) => (prev ? { ...prev, paymentLink: plFinal } : prev));
        setComprobante({ tx: r.transaction, elapsedMs: 0, link: plFinal });
      } else if (r.estado === 'sin_veredicto') {
        setDebSegundos(0);
        setDebMensajeEspera(r.mensaje || 'Confirmando con tu banco… Suele tardar entre 25 y 50 segundos.');
        setDebEsperando(true);
        setBanner(null);
      } else {
        setBanner({ tipo: 'error', texto: r.error || 'El banco no aprobó el pago. No se cobró nada.' });
      }
    } catch (err) {
      setBanner({ tipo: 'error', texto: err.message || 'No pudimos confirmar el débito. Espera un momento.' });
    }
    setDebOcupado(false);
  };

  const compartirComprobante = async () => {
    if (!comprobante) return;
    const amt = Number(comprobante.tx?.amount ?? comprobante.link?.paidAmount ?? comprobante.link?.amountBs ?? 0);
    const ref = comprobante.tx?.reference || comprobante.link?.paidReference || '—';
    const texto = [
      `Comprobante de Pago Confirmado · ${brandName}`,
      `Concepto: ${comprobante.link?.title || 'Pago Móvil'}`,
      `Monto: ${fmtBs(amt)}`,
      `Referencia: ${ref}`,
      'Estado: Confirmado ✓',
    ].join('\n');

    if (navigator.share) {
      try {
        await navigator.share({ title: 'Comprobante de pago', text: texto });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    if (await copiarTexto(texto)) mostrarToast('✓ Comprobante copiado');
  };

  const tituloPagina = link ? `${fmtBs(link.amountBs)} · ${brandName}` : `Pago Móvil · ${brandName}`;
  const subTasa = link?.currencyMode && link.currencyMode !== 'VES' && link.amountForeign
    ? (link.exchangeRate
        ? `Tasa Bs. ${formatearNumeroVe(link.exchangeRate, link.currencyMode === 'USD_BCV' ? 4 : 2)}`
        : `${formatearNumeroVe(link.amountForeign, 2)} ${link.currencyMode === 'USDT' ? 'USDT' : 'USD BCV'}`)
    : 'Monto exacto en Bolívares';

  const pagado = Boolean(comprobante);
  const cancelado = link?.status === 'cancelado';

  return (
    <div className="ck-stage">
      <Helmet>
        <title>{tituloPagina}</title>
        <meta name="robots" content="noindex, nofollow" />
        <meta name="theme-color" content="#f3ece7" />
      </Helmet>

      <div className="ck-shell">
        {/* Cabecera flotante limpia */}
        <header className="ck-brand-bar">
          <div className="ck-brand-left">
            {showLogo && (
              <span className="ck-brand-logo-wrap">
                <img src="/logoennegro.png" alt={brandName} />
              </span>
            )}
            <span className="ck-brand-name">{brandName}</span>
          </div>
          <div className={`ck-brand-status${pagado ? ' is-paid' : ''}`}>
            <span className={`ck-status-dot${pagado ? ' is-paid' : warm ? ' is-warm' : ''}`} />
            <span>{pagado ? 'Pagado' : esCorp ? 'R4 Oficial' : 'Pago Móvil'}</span>
          </div>
        </header>

        <main className="ck-card">
          {cargando ? (
            <div className="ck-loading">
              <span className="ck-spinner" />
              <p>Cargando enlace de pago…</p>
            </div>
          ) : errorCarga || !link ? (
            <div className="ck-status-banner is-error">
              {errorCarga || 'Este enlace de pago no está disponible.'}
            </div>
          ) : cancelado ? (
            <div className="ck-status-banner is-error">
              Este enlace de pago fue cancelado por {brandName}.
            </div>
          ) : pagado ? (
            /* ===== COMPROBANTE CONFIRMADO ===== */
            <section className="ck-receipt">
              <div className="ck-check-orb" aria-hidden="true">
                <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
              </div>
              <div>
                <h1 className="ck-receipt-title">Pago confirmado</h1>
                <p className="ck-receipt-sub">
                  {comprobante.elapsedMs
                    ? `Verificado en línea en ${(comprobante.elapsedMs / 1000).toFixed(1)} s`
                    : 'Recibido y confirmado al instante'}
                </p>
              </div>
              <div className="ck-receipt-amount">
                {fmtBs(comprobante.tx?.amount ?? link.paidAmount ?? link.amountBs)}
              </div>
              <div className="ck-receipt-rows">
                <div className="ck-receipt-kv"><span>Comercio</span><span>{brandName}</span></div>
                <div className="ck-receipt-kv"><span>Concepto</span><span>{link.title}</span></div>
                <div className="ck-receipt-kv"><span>Referencia</span><span>{comprobante.tx?.reference || link.paidReference || '—'}</span></div>
                <div className="ck-receipt-kv"><span>Monto</span><span>{fmtBs(comprobante.tx?.amount ?? link.paidAmount ?? link.amountBs)}</span></div>
                {link.amountForeign && link.currencyMode !== 'VES' && (
                  <div className="ck-receipt-kv">
                    <span>Equivalente</span>
                    <span>{formatearNumeroVe(link.amountForeign, 2)} {link.currencyMode === 'USDT' ? 'USDT' : 'USD (BCV)'}</span>
                  </div>
                )}
                <div className="ck-receipt-kv">
                  <span>Fecha</span>
                  <span>
                    {new Date(comprobante.tx?.postedAt || link.paidAt || Date.now())
                      .toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                </div>
              </div>
              <button type="button" className="ck-cta-pill" onClick={compartirComprobante}>
                Compartir comprobante
              </button>
            </section>
          ) : (
            <>
              {/* Switch segmentado */}
              <div className={`ck-seg-control${permitirDebito ? ' is-3' : ''}`} role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'datos'}
                  className={`ck-seg-btn${tab === 'datos' ? ' is-active' : ''}`}
                  onClick={() => cambiarTab('datos')}
                >
                  {permitirDebito ? 'Pago Móvil' : 'Datos de pago'}
                </button>
                {permitirDebito && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'debito'}
                    className={`ck-seg-btn${tab === 'debito' ? ' is-active' : ''}`}
                    onClick={() => cambiarTab('debito')}
                  >
                    Débito Inmediato
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'verify'}
                  className={`ck-seg-btn${tab === 'verify' ? ' is-active' : ''}`}
                  onClick={() => cambiarTab('verify')}
                >
                  Confirmar pago
                </button>
              </div>

              {/* ===== PESTAÑA 1: DATOS DE PAGO MÓVIL ===== */}
              {tab === 'datos' && (
                <section className="ck-pane">
                  <div className="ck-eyebrow">
                    <span>{fechaHoyEyebrow()}</span>
                    <span>#{String(link.code).toUpperCase()}</span>
                  </div>

                  <div className="ck-rows-list">
                    <div
                      className={`ck-pay-row${campoCopiado === 'bank' ? ' is-copied' : ''}`}
                      onClick={() => copiarCampo('bank')}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && copiarCampo('bank')}
                    >
                      <div className="ck-pay-row-left">
                        <div className="ck-row-ico is-r4">R4</div>
                        <div className="ck-row-meta">
                          <div className="ck-row-title">{pm.bankName || 'Banco R4'}</div>
                          <div className="ck-row-sub">Banco destino</div>
                        </div>
                      </div>
                      <div className="ck-pay-row-right">
                        <div className="ck-row-val">{pm.bankCode || '0169'}</div>
                        <div className="ck-row-hint">{campoCopiado === 'bank' ? '✓ Copiado' : 'Tocar para copiar'}</div>
                      </div>
                    </div>

                    <div
                      className={`ck-pay-row${campoCopiado === 'doc' ? ' is-copied' : ''}`}
                      onClick={() => copiarCampo('doc')}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && copiarCampo('doc')}
                    >
                      <div className="ck-pay-row-left">
                        <div className="ck-row-ico">
                          <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M14 10h4" /><path d="M14 14h4" /></svg>
                        </div>
                        <div className="ck-row-meta">
                          <div className="ck-row-title">Cédula / RIF</div>
                          <div className="ck-row-sub">{pm.holderName || brandName}</div>
                        </div>
                      </div>
                      <div className="ck-pay-row-right">
                        <div className="ck-row-val">{pm.document || '—'}</div>
                        <div className="ck-row-hint">{campoCopiado === 'doc' ? '✓ Copiado' : 'Tocar para copiar'}</div>
                      </div>
                    </div>

                    <div
                      className={`ck-pay-row${campoCopiado === 'phone' ? ' is-copied' : ''}`}
                      onClick={() => copiarCampo('phone')}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && copiarCampo('phone')}
                    >
                      <div className="ck-pay-row-left">
                        <div className="ck-row-ico">
                          <svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2.5" /><line x1="12" y1="18" x2="12.01" y2="18" /></svg>
                        </div>
                        <div className="ck-row-meta">
                          <div className="ck-row-title">Teléfono</div>
                          <div className="ck-row-sub">Pago Móvil</div>
                        </div>
                      </div>
                      <div className="ck-pay-row-right">
                        <div className="ck-row-val">{pm.phone || '—'}</div>
                        <div className="ck-row-hint">{campoCopiado === 'phone' ? '✓ Copiado' : 'Tocar para copiar'}</div>
                      </div>
                    </div>

                    <div
                      className={`ck-pay-row${campoCopiado === 'amount' ? ' is-copied' : ''}`}
                      onClick={() => copiarCampo('amount')}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && copiarCampo('amount')}
                    >
                      <div className="ck-pay-row-left">
                        <div className="ck-row-ico is-dark">Bs</div>
                        <div className="ck-row-meta">
                          <div className="ck-row-title">Monto exacto</div>
                          <div className="ck-row-sub">{subTasa}</div>
                        </div>
                      </div>
                      <div className="ck-pay-row-right">
                        <div className="ck-row-val">{formatearNumeroVe(link.amountBs, 2)}</div>
                        <div className="ck-row-hint">{campoCopiado === 'amount' ? '✓ Copiado' : 'Tocar para copiar'}</div>
                      </div>
                    </div>
                  </div>

                  <button type="button" className="ck-copy-all" onClick={copiarTodos}>
                    <svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
                    <span>{todoCopiado ? '✓ Datos copiados' : 'Copiar todos los datos'}</span>
                  </button>

                  <div className="ck-total-block">
                    <div className="ck-total-left">
                      <div className="ck-total-caption">{link.title}</div>
                      <div className="ck-total-pills">
                        {link.amountForeign && link.currencyMode !== 'VES' && (
                          <span className="ck-foreign-pill">
                            {formatearNumeroVe(link.amountForeign, 2)} {link.currencyMode === 'USDT' ? 'USDT' : 'USD BCV'}
                          </span>
                        )}
                        {link.aplicaIva && (
                          <span className="ck-foreign-pill">IVA 16 % incl.</span>
                        )}
                      </div>
                    </div>
                    <div className="ck-total-amount">{fmtBs(link.amountBs)}</div>
                  </div>

                  <button type="button" className="ck-cta-pill" onClick={() => cambiarTab('verify', true)}>
                    Ya pagué · Confirmar ahora
                  </button>

                  {permitirDebito && (
                    <button type="button" className="ck-debito-shortcut" onClick={() => cambiarTab('debito')}>
                      <span>¿Prefieres pagar directo sin copiar datos?</span>
                      <strong>Usar Débito Inmediato →</strong>
                    </button>
                  )}
                </section>
              )}

              {/* ===== PESTAÑA 2: CONFIRMAR REFERENCIA ===== */}
              {tab === 'verify' && (
                <section className="ck-pane">
                  <div className="ck-summary-strip">
                    <div>
                      <div className="ck-summary-sub">{link.title}</div>
                      <strong>{fmtBs(link.amountBs)}</strong>
                    </div>
                    <button type="button" className="ck-link-inline" onClick={() => cambiarTab('datos')}>
                      Ver datos
                    </button>
                  </div>

                  <form className="ck-form" onSubmit={enviarVerificacion}>
                    <div className="ck-field-group">
                      <label htmlFor="ck-ref">Número de referencia del Pago Móvil</label>
                      <input
                        id="ck-ref"
                        ref={refInput}
                        className="ck-ref-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={referencia}
                        onChange={(e) => setReferencia(e.target.value)}
                        placeholder="Ej. últimos 4 a 8 dígitos o completa"
                        required
                      />
                      <div className="ck-field-hint">
                        {esCorp
                          ? 'Validaremos tu pago contra la cuenta oficial de Web Bonding, C.A. en Banco R4.'
                          : 'Confirmaremos tu pago directamente en línea en pocos segundos.'}
                      </div>
                    </div>

                    <button type="submit" className="ck-cta-pill" disabled={verificando}>
                      {verificando ? 'Verificando…' : 'Verificar pago'}
                    </button>
                  </form>

                  {verificando && (
                    <div className="ck-timer-card">
                      <div className="ck-timer-top">
                        <span className="ck-timer-title">Verificando tu pago…</span>
                        <span className="ck-timer-clock">{segundos.toFixed(1)} s</span>
                      </div>
                      <div className="ck-progress-track">
                        <div className="ck-progress-bar" style={{ width: `${pctProgreso}%` }} />
                      </div>
                      <div className="ck-timer-sub">
                        {esCorp ? 'Consultando confirmación en Banco R4…' : 'Tiempo habitual: 2 a 5 segundos.'}
                      </div>
                    </div>
                  )}

                  {banner && (
                    <div className={`ck-status-banner is-${banner.tipo}`}>
                      {banner.texto}
                    </div>
                  )}
                </section>
              )}

              {/* ===== PESTAÑA 3 (SOLO CORPORATIVO ACTIVO): DÉBITO INMEDIATO OTP ===== */}
              {tab === 'debito' && permitirDebito && (
                <section className="ck-pane">
                  <div className="ck-summary-strip">
                    <div>
                      <div className="ck-summary-sub">Débito Inmediato · Web Bonding, C.A.</div>
                      <strong>{fmtBs(link.amountBs)}</strong>
                    </div>
                    <button type="button" className="ck-link-inline" onClick={() => cambiarTab('datos')}>
                      Pago Móvil
                    </button>
                  </div>

                  {debEsperando ? (
                    <div className="ck-timer-card">
                      <div className="ck-timer-top">
                        <span className="ck-timer-title">Confirmando con tu banco…</span>
                        <span className="ck-timer-clock">{debSegundos} s</span>
                      </div>
                      <div className="ck-progress-track">
                        <div className="ck-progress-bar" style={{ width: `${Math.min(95, 12 + (debSegundos / 50) * 83)}%` }} />
                      </div>
                      <div className="ck-timer-sub">
                        {debMensajeEspera} Mantén esta pantalla abierta; no vuelvas a pagar.
                      </div>
                      <button type="button" className="ck-ghost-pill" onClick={consultarDebitoAhora}>
                        Consultar estado ahora
                      </button>
                    </div>
                  ) : !otpEnviado ? (
                    <form className="ck-form" onSubmit={solicitarOtp}>
                      <div className="ck-field-group">
                        <label htmlFor="ck-banco">Tu banco</label>
                        <select id="ck-banco" className="ck-input-std" value={debBanco} onChange={(e) => setDebBanco(e.target.value)}>
                          {(meta?.bancos || []).map((b) => (
                            <option key={b.code} value={b.code}>{b.code} · {b.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="ck-field-group">
                        <label htmlFor="ck-ci">Cédula o RIF</label>
                        <div className="ck-doc-row">
                          <select
                            aria-label="Tipo de documento"
                            className="ck-input-std ck-doc-prefix"
                            value={debDocTipo}
                            onChange={(e) => setDebDocTipo(e.target.value)}
                          >
                            <option value="V">V</option>
                            <option value="E">E</option>
                            <option value="J">J</option>
                            <option value="G">G</option>
                            <option value="P">P</option>
                          </select>
                          <input
                            id="ck-ci"
                            className="ck-input-std"
                            type="text"
                            inputMode="numeric"
                            value={debCedulaNum}
                            onChange={(e) => setDebCedulaNum(e.target.value.replace(/\D/g, '').slice(0, 10))}
                            placeholder="Ej. 12345678"
                            required
                          />
                        </div>
                      </div>
                      <div className="ck-field-group">
                        <label htmlFor="ck-tel">Teléfono afiliado al banco</label>
                        <input
                          id="ck-tel"
                          className="ck-input-std"
                          type="tel"
                          inputMode="numeric"
                          value={debTelefono}
                          onChange={(e) => setDebTelefono(e.target.value.replace(/\D/g, '').slice(0, 11))}
                          placeholder="Ej. 04141234567"
                          required
                        />
                      </div>
                      <div className="ck-field-hint">
                        Tu banco enviará una clave temporal por SMS para autorizar el cobro exacto de <b>{fmtBs(link.amountBs)}</b>.
                      </div>
                      <button type="submit" className="ck-cta-pill" disabled={debOcupado}>
                        {debOcupado ? 'Solicitando código…' : 'Solicitar código SMS'}
                      </button>
                    </form>
                  ) : (
                    <form className="ck-form" onSubmit={ejecutarDebito}>
                      <div className="ck-field-group">
                        <label htmlFor="ck-nom">Nombre del titular</label>
                        <input id="ck-nom" className="ck-input-std" type="text" value={debNombre} onChange={(e) => setDebNombre(e.target.value)} placeholder={link.clientName || 'Nombre y apellido'} />
                      </div>
                      <div className="ck-field-group">
                        <label htmlFor="ck-otp">Código SMS del banco (OTP)</label>
                        <input
                          id="ck-otp"
                          className="ck-ref-input"
                          type="text"
                          inputMode="numeric"
                          value={debOtp}
                          onChange={(e) => setDebOtp(e.target.value.replace(/\D/g, '').slice(0, 12))}
                          placeholder="Escribe el código recibido"
                          required
                          autoFocus
                        />
                      </div>
                      <button type="submit" className="ck-cta-pill" disabled={debOcupado}>
                        {debOcupado ? 'Procesando cobro…' : `Pagar ${fmtBs(link.amountBs)}`}
                      </button>
                      <button type="button" className="ck-ghost-pill" onClick={() => { setOtpEnviado(false); setDebOtp(''); setBanner(null); }}>
                        Cambiar datos / Pedir otro código
                      </button>
                    </form>
                  )}

                  {banner && (
                    <div className={`ck-status-banner is-${banner.tipo}`}>
                      {banner.texto}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {/* Pie oscuro minimalista */}
      <footer className="ck-bottom-dock">
        <div className="ck-dock-left">
          <span className={`ck-status-dot${pagado ? ' is-paid' : warm ? ' is-warm' : ''}`} />
          <span>
            {pagado
              ? 'Pago verificado y registrado'
              : permitirDebito
                ? 'Pago Móvil y Débito Inmediato · Banco R4'
                : esCorp
                  ? 'Cobro oficial · Banco R4'
                  : warm
                    ? 'Verificación instantánea (2–5 s)'
                    : 'Verificación automática activa'}
          </span>
        </div>
        <span className="ck-dock-brand">{brandName}</span>
      </footer>

      <div className={`ck-toast${toast ? ' is-show' : ''}`} role="status" aria-live="polite">
        {toast || '✓ Copiado'}
      </div>
    </div>
  );
}
