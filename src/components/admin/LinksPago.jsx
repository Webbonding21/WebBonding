/* eslint-disable react/prop-types */
// /admin/pagos: Módulo «Links de Pago» de Web Bonding — Doble Canal (Personal VPS 0% + Corporativo R4 Conecta / PayEngine)
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiCopy,
  FiDollarSign,
  FiExternalLink,
  FiLink2,
  FiMessageCircle,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiTrash2,
  FiUser,
  FiX,
  FiXCircle,
  FiZap,
} from 'react-icons/fi';
import {
  CANALES_PAGO,
  ESTADOS_LINK,
  METODOS_PAGADO,
  actualizarEstadoLink,
  copiarTexto,
  crearLinkPago,
  eliminarLinkPago,
  fmtBs,
  fmtDivisa,
  formatearMascaraDinero,
  formatearNumeroVe,
  listarLinksPago,
  marcarPagadoManual,
  mensajeWhatsappLink,
  montoDesdeDigitos,
  obtenerTasasPagos,
  redondear2,
  registrarLinkEnFinanzas,
  urlPublicaLink,
} from '../../lib/pagos';
import { fmtFechaVe } from '../../lib/fiscal';
import { mensajeDeError } from './datos';
import '../../assets/LinksPago.css';

const FILTROS_ESTADO = [
  { k: 'todos', t: 'Todos' },
  { k: 'pendiente', t: 'Pendientes' },
  { k: 'verificando', t: 'Verificando' },
  { k: 'pagado', t: 'Pagados' },
  { k: 'cancelado', t: 'Cancelados' },
];

export default function LinksPago({ alCambiar }) {
  const [datos, setDatos] = useState({ links: [], proyectos: [], stats: null });
  const [tasas, setTasas] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [cargandoTasas, setCargandoTasas] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // Filtros
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const [filtroCanal, setFiltroCanal] = useState('todos');
  const [buscar, setBuscar] = useState('');

  // Modales / acciones
  const [crearAbierto, setCrearAbierto] = useState(false);
  const [manualLink, setManualLink] = useState(null);
  const [recienCreado, setRecienCreado] = useState(null);
  const [copiadoId, setCopiadoId] = useState('');
  const [ocupadoId, setOcupadoId] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const r = await listarLinksPago();
      setDatos(r || { links: [], proyectos: [], stats: null });
      setError('');
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setCargando(false);
  }, []);

  const cargarTasas = useCallback(async (refresh = false) => {
    setCargandoTasas(true);
    try {
      const t = await obtenerTasasPagos(refresh);
      setTasas(t);
      if (refresh) {
        setAviso(`Tasas actualizadas: USDT Binance P2P Bs. ${formatearNumeroVe(t.usdt, 2)} · BCV Bs. ${formatearNumeroVe(t.usd, 4)}`);
      }
    } catch (e) {
      if (refresh) setError(mensajeDeError(e));
    }
    setCargandoTasas(false);
  }, []);

  useEffect(() => {
    cargar();
    cargarTasas(false);
  }, [cargar, cargarTasas]);

  const notificar = (msg) => {
    setAviso(msg);
    setError('');
  };

  const copiarUrl = async (link) => {
    const ok = await copiarTexto(urlPublicaLink(link.codigo));
    if (ok) {
      setCopiadoId(link.id);
      setTimeout(() => setCopiadoId((prev) => (prev === link.id ? '' : prev)), 1800);
      notificar(`Enlace copiado: ${urlPublicaLink(link.codigo)}`);
    }
  };

  const abrirWhatsapp = (link) => {
    const txt = encodeURIComponent(mensajeWhatsappLink(link));
    window.open(`https://wa.me/?text=${txt}`, '_blank', 'noopener,noreferrer');
  };

  const cambiarEstado = async (link, nuevoEstado) => {
    setOcupadoId(link.id);
    try {
      await actualizarEstadoLink(link.id, nuevoEstado);
      await cargar();
      alCambiar?.();
      notificar(nuevoEstado === 'cancelado' ? `Enlace #${link.codigo.toUpperCase()} cancelado.` : `Enlace #${link.codigo.toUpperCase()} reactivado.`);
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setOcupadoId('');
  };

  const borrar = async (link) => {
    if (!window.confirm(`¿Eliminar el enlace #${link.codigo.toUpperCase()} (${link.titulo})?`)) return;
    setOcupadoId(link.id);
    try {
      await eliminarLinkPago(link.id);
      await cargar();
      alCambiar?.();
      notificar(`Enlace #${link.codigo.toUpperCase()} eliminado.`);
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setOcupadoId('');
  };

  const registrarFinanzas = async (link) => {
    setOcupadoId(link.id);
    try {
      const r = await registrarLinkEnFinanzas(link.id, 'cobro_proyecto');
      await cargar();
      notificar(
        r?.ya_registrado
          ? 'Este cobro ya estaba registrado en Finanzas.'
          : `Registrado en Finanzas (${formatearNumeroVe(r.monto, 2)} ${r.moneda}).`,
      );
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setOcupadoId('');
  };

  const filtrados = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return (datos.links || []).filter((l) => {
      if (filtroEstado !== 'todos' && l.estado !== filtroEstado) return false;
      if (filtroCanal !== 'todos' && l.canal !== filtroCanal) return false;
      if (q) {
        const hay = [
          l.codigo,
          l.titulo,
          l.cliente_nombre,
          l.proyecto_nombre,
          l.referencia_pagada,
          l.notas_internas,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [datos.links, filtroEstado, filtroCanal, buscar]);

  const stats = datos.stats || {};
  const corpMotorActivo = Boolean(tasas?.canales?.corporativo?.motorConfigurado);

  return (
    <div className="lp">
      {/* Cabecera */}
      <div className="pn-cab">
        <div>
          <div className="lp-kicker">
            <span className="lp-badge lp-badge--pers"><FiZap aria-hidden="true" /> Canal Personal 0 %</span>
            <span className="lp-badge lp-badge--corp"><FiShield aria-hidden="true" /> Canal Corporativo R4</span>
          </div>
          <h1>Links de Pago</h1>
          <p className="pn-cab__sub">
            Crea enlaces minimalistas de cobro con marca Web Bonding, verificación automática en línea y seguimiento centralizado.
          </p>
        </div>
        <div className="lp-cab-acc">
          <button
            type="button"
            className="ld-btn"
            disabled={cargandoTasas}
            onClick={() => cargarTasas(true)}
            title="Refrescar tasas USDT Binance P2P y BCV oficial"
          >
            <FiRefreshCw aria-hidden="true" className={cargandoTasas ? 'lp-spin' : ''} />
            <span>{cargandoTasas ? 'Actualizando…' : 'Tasas en vivo'}</span>
          </button>
          <button
            type="button"
            className="ld-btn ld-btn--primario"
            onClick={() => { setRecienCreado(null); setCrearAbierto(true); }}
          >
            <FiPlus aria-hidden="true" />
            <span>Nuevo link de pago</span>
          </button>
        </div>
      </div>

      {/* Barra de tasas en vivo + estado de ambos canales */}
      <div className="lp-tasas-bar">
        <div className="lp-tasas-chips">
          <span className="lp-tasa-chip lp-tasa-chip--usdt">
            <span className="lp-dot is-usdt" />
            <span>USDT Binance P2P</span>
            <strong>{tasas?.usdt ? `Bs. ${formatearNumeroVe(tasas.usdt, 2)}` : 'Cargando…'}</strong>
          </span>
          <span className="lp-tasa-chip lp-tasa-chip--bcv">
            <span className="lp-dot is-bcv" />
            <span>US$ BCV Oficial</span>
            <strong>{tasas?.usd ? `Bs. ${formatearNumeroVe(tasas.usd, 4)}` : 'Cargando…'}</strong>
          </span>
        </div>
        <div className="lp-canales-estado">
          <span className="lp-status-pill is-ok" title="Bank Driver API VPS 24/7 activo">
            <span className="lp-dot is-ok" /> Personal VPS activo (2–5 s)
          </span>
          <span
            className={`lp-status-pill ${corpMotorActivo ? 'is-ok' : 'is-warn'}`}
            title={corpMotorActivo
              ? 'PayEngine / R4 Conecta conectado'
              : 'Agrega WB_PAY_API_KEY y WB_PAY_API_SECRET en Supabase Secrets para conciliación automática corporativa'}
          >
            <span className={`lp-dot ${corpMotorActivo ? 'is-ok' : 'is-warn'}`} />
            {corpMotorActivo ? 'Corporativo R4 Conecta activo' : 'Corporativo: modo reporte (sin API key)'}
          </span>
        </div>
      </div>

      {error && (
        <div className="ld-error" role="alert">
          <FiAlertTriangle aria-hidden="true" /> {error}
          <button type="button" className="lp-aviso-x" onClick={() => setError('')} aria-label="Cerrar error"><FiX /></button>
        </div>
      )}

      {aviso && (
        <div className="lp-aviso" role="status">
          <FiCheckCircle aria-hidden="true" /> <span>{aviso}</span>
          <button type="button" className="lp-aviso-x" onClick={() => setAviso('')} aria-label="Cerrar aviso"><FiX /></button>
        </div>
      )}

      {/* Tarjeta rápida tras crear un link nuevo */}
      {recienCreado && (
        <div className="lp-creado-card">
          <div className="lp-creado-card__izq">
            <span className="lp-pill is-verde">Link listo para compartir</span>
            <strong>{recienCreado.titulo} · {fmtBs(recienCreado.monto_bs)}</strong>
            <code>{urlPublicaLink(recienCreado.codigo)}</code>
          </div>
          <div className="lp-creado-card__acc">
            <button type="button" className="ld-btn ld-btn--primario" onClick={() => copiarUrl(recienCreado)}>
              <FiCopy aria-hidden="true" /> Copiar enlace
            </button>
            <button type="button" className="ld-btn" onClick={() => abrirWhatsapp(recienCreado)}>
              <FiMessageCircle aria-hidden="true" /> Enviar por WhatsApp
            </button>
            <a className="ld-btn" href={urlPublicaLink(recienCreado.codigo)} target="_blank" rel="noopener noreferrer">
              <FiExternalLink aria-hidden="true" /> Abrir
            </a>
            <button type="button" className="pn-ico pn-ico--chico" onClick={() => setRecienCreado(null)} aria-label="Cerrar">
              <FiX />
            </button>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="lp-kpis">
        <div className="lp-kpi is-hero">
          <div className="lp-kpi__top">
            <span>Total cobrado</span>
            <FiDollarSign aria-hidden="true" />
          </div>
          <b>{fmtBs(stats.cobrado_bs_total || 0)}</b>
          <div className="lp-kpi__sub">
            <span>{stats.pagados || 0} {stats.pagados === 1 ? 'pago confirmado' : 'pagos confirmados'}</span>
          </div>
        </div>

        <div className="lp-kpi">
          <div className="lp-kpi__top">
            <span>Pendiente por cobrar</span>
            <FiClock aria-hidden="true" />
          </div>
          <b>{fmtBs(stats.pendiente_bs_total || 0)}</b>
          <div className="lp-kpi__sub">
            <span>{stats.pendientes || 0} pendientes · {stats.verificando || 0} verificando</span>
          </div>
        </div>

        <div className="lp-kpi">
          <div className="lp-kpi__top">
            <span>Canal Personal (0 %)</span>
            <FiUser aria-hidden="true" />
          </div>
          <b>{fmtBs(stats.cobrado_bs_personal || 0)}</b>
          <div className="lp-kpi__sub">
            <span>Banco R4 · V-31491968 · 0424-8014588</span>
          </div>
        </div>

        <div className="lp-kpi">
          <div className="lp-kpi__top">
            <span>Canal Corporativo R4</span>
            <FiShield aria-hidden="true" />
          </div>
          <b>{fmtBs(stats.cobrado_bs_corporativo || 0)}</b>
          <div className="lp-kpi__sub">
            <span>Web Bonding, C.A. · J-50804362-6</span>
          </div>
        </div>
      </div>

      {/* Filtros y búsqueda */}
      <div className="lp-filtros">
        <div className="lp-tabs" role="tablist">
          {FILTROS_ESTADO.map((f) => (
            <button
              key={f.k}
              type="button"
              role="tab"
              aria-selected={filtroEstado === f.k}
              className={`lp-tab${filtroEstado === f.k ? ' is-activo' : ''}`}
              onClick={() => setFiltroEstado(f.k)}
            >
              {f.t}
            </button>
          ))}
        </div>

        <div className="lp-filtros__der">
          <select
            className="lp-select"
            value={filtroCanal}
            onChange={(e) => setFiltroCanal(e.target.value)}
            aria-label="Filtrar por canal"
          >
            <option value="todos">Todos los canales</option>
            <option value="personal">Solo Personal (0 %)</option>
            <option value="corporativo">Solo Corporativo (R4)</option>
          </select>

          <label className="lp-buscar">
            <FiSearch aria-hidden="true" />
            <input
              type="search"
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              placeholder="Buscar cliente, concepto, código o referencia…"
            />
          </label>
        </div>
      </div>

      {/* Lista de enlaces */}
      {cargando ? (
        <div className="lp-vacio">Cargando enlaces de pago…</div>
      ) : filtrados.length === 0 ? (
        <div className="lp-vacio">
          <FiLink2 aria-hidden="true" />
          <p>No hay enlaces de pago con este filtro.</p>
          <button type="button" className="ld-btn ld-btn--primario" onClick={() => setCrearAbierto(true)}>
            <FiPlus aria-hidden="true" /> Crear primer enlace
          </button>
        </div>
      ) : (
        <div className="lp-lista">
          {filtrados.map((link) => {
            const st = ESTADOS_LINK[link.estado] || { label: link.estado, tono: 'neutro' };
            const esCorp = link.canal === 'corporativo';
            const busy = ocupadoId === link.id;
            const url = urlPublicaLink(link.codigo);
            return (
              <article key={link.id} className={`lp-item is-${link.estado}`}>
                <div className="lp-item__head">
                  <div className="lp-item__meta">
                    <span className="lp-code">#{String(link.codigo).toUpperCase()}</span>
                    <span className={`lp-pill ${esCorp ? 'is-corp' : 'is-pers'}`}>
                      {esCorp ? 'Corporativo R4' : 'Personal 0 %'}
                    </span>
                    <span className={`lp-pill is-${st.tono}`}>{st.label}</span>
                    {link.aplica_iva && <span className="lp-pill is-bcv">IVA 16 %</span>}
                    {link.vps_code && <span className="lp-pill is-neutro" title="Sincronizado con VPS">VPS</span>}
                  </div>
                  <span className="lp-item__fecha">{fmtFechaVe(link.created_at)}</span>
                </div>

                <div className="lp-item__body">
                  <div className="lp-item__info">
                    <h3>{link.titulo}</h3>
                    <div className="lp-item__sub">
                      {link.cliente_nombre && <span>Cliente: <b>{link.cliente_nombre}</b></span>}
                      {link.proyecto_nombre && <span>Proyecto: <b>{link.proyecto_nombre}</b></span>}
                      <span>Marca: <b>{link.marca_nombre || 'Web Bonding'}</b></span>
                    </div>

                    {link.estado === 'pagado' && (
                      <div className="lp-pagado-strip">
                        <FiCheckCircle aria-hidden="true" />
                        <span>
                          Ref. <b>{link.referencia_pagada || '—'}</b> · Recibido <b>{fmtBs(link.monto_pagado_bs ?? link.monto_bs)}</b>
                          {link.metodo_pagado ? ` · ${METODOS_PAGADO[link.metodo_pagado] || link.metodo_pagado}` : ''}
                          {link.pagado_en ? ` · ${new Date(link.pagado_en).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                        </span>
                      </div>
                    )}

                    {link.estado === 'verificando' && link.referencia_pagada && (
                      <div className="lp-verif-strip">
                        <FiClock aria-hidden="true" />
                        <span>Referencia reportada por el cliente: <b>{link.referencia_pagada}</b> — pendiente de validación.</span>
                      </div>
                    )}

                    {link.notas_internas && (
                      <p className="lp-item__nota">{link.notas_internas}</p>
                    )}
                  </div>

                  <div className="lp-item__montos">
                    <div className="lp-monto-bs">{fmtBs(link.monto_bs)}</div>
                    {link.moneda !== 'VES' && link.monto_divisa ? (
                      <div className="lp-monto-div">
                        {fmtDivisa(link.monto_divisa, link.moneda)}
                        {link.tasa_cambio ? ` · Tasa ${formatearNumeroVe(link.tasa_cambio, link.moneda === 'USD_BCV' ? 4 : 2)}` : ''}
                      </div>
                    ) : (
                      <div className="lp-monto-div">Bolívares directos</div>
                    )}
                    {link.aplica_iva && link.iva_bs > 0 && (
                      <div className="lp-monto-iva">
                        Base {fmtBs(link.base_imponible_bs)} + IVA {fmtBs(link.iva_bs)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="lp-item__foot">
                  <div className="lp-item__url">
                    <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
                  </div>
                  <div className="lp-item__acc">
                    <button type="button" className="ld-btn lp-btn-xs" onClick={() => copiarUrl(link)}>
                      {copiadoId === link.id ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
                      <span>{copiadoId === link.id ? 'Copiado' : 'Copiar link'}</span>
                    </button>

                    {link.estado !== 'cancelado' && link.estado !== 'pagado' && (
                      <button type="button" className="ld-btn lp-btn-xs" onClick={() => abrirWhatsapp(link)}>
                        <FiMessageCircle aria-hidden="true" /> <span>WhatsApp</span>
                      </button>
                    )}

                    <a className="ld-btn lp-btn-xs" href={url} target="_blank" rel="noopener noreferrer">
                      <FiExternalLink aria-hidden="true" /> <span>Ver</span>
                    </a>

                    {(link.estado === 'pendiente' || link.estado === 'verificando') && (
                      <button
                        type="button"
                        className="ld-btn ld-btn--primario lp-btn-xs"
                        disabled={busy}
                        onClick={() => setManualLink(link)}
                      >
                        <FiCheckCircle aria-hidden="true" /> <span>Confirmar pago</span>
                      </button>
                    )}

                    {link.estado === 'pagado' && !link.movimiento_finanzas_id && (
                      <button
                        type="button"
                        className="ld-btn ld-btn--primario lp-btn-xs"
                        disabled={busy}
                        onClick={() => registrarFinanzas(link)}
                      >
                        <FiDollarSign aria-hidden="true" /> <span>Registrar en Finanzas</span>
                      </button>
                    )}

                    {link.movimiento_finanzas_id && (
                      <span className="lp-pill is-verde">En Finanzas ✓</span>
                    )}

                    {link.estado === 'pendiente' && (
                      <button
                        type="button"
                        className="ld-btn lp-btn-xs"
                        disabled={busy}
                        onClick={() => cambiarEstado(link, 'cancelado')}
                      >
                        <FiXCircle aria-hidden="true" /> <span>Cancelar</span>
                      </button>
                    )}

                    {link.estado === 'cancelado' && (
                      <button
                        type="button"
                        className="ld-btn lp-btn-xs"
                        disabled={busy}
                        onClick={() => cambiarEstado(link, 'pendiente')}
                      >
                        <FiRefreshCw aria-hidden="true" /> <span>Reactivar</span>
                      </button>
                    )}

                    {link.estado !== 'pagado' && (
                      <button
                        type="button"
                        className="pn-ico pn-ico--chico"
                        disabled={busy}
                        onClick={() => borrar(link)}
                        title="Eliminar enlace"
                        aria-label="Eliminar enlace"
                      >
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal crear nuevo enlace */}
      {crearAbierto && (
        <ModalCrearLink
          proyectos={datos.proyectos || []}
          tasas={tasas}
          corpMotorActivo={corpMotorActivo}
          cerrar={() => setCrearAbierto(false)}
          alCrear={async (creado) => {
            setCrearAbierto(false);
            setRecienCreado(creado);
            await cargar();
            alCambiar?.();
            notificar(`Enlace #${creado.codigo.toUpperCase()} creado por ${fmtBs(creado.monto_bs)}.`);
          }}
        />
      )}

      {/* Modal confirmar manualmente */}
      {manualLink && (
        <ModalConfirmarManual
          link={manualLink}
          cerrar={() => setManualLink(null)}
          alConfirmar={async () => {
            const cod = manualLink.codigo;
            setManualLink(null);
            await cargar();
            alCambiar?.();
            notificar(`Pago del enlace #${cod.toUpperCase()} confirmado.`);
          }}
        />
      )}
    </div>
  );
}

// ── Modal para crear un Link de Pago en segundos ──────────────────────────────────────────────────────────────

function ModalCrearLink({ proyectos, tasas, corpMotorActivo, cerrar, alCrear }) {
  const [canal, setCanal] = useState('personal');
  const [moneda, setMoneda] = useState('USDT');
  const [digitosMonto, setDigitosMonto] = useState('');
  const [tasaTexto, setTasaTexto] = useState(() => (tasas?.usdt ? String(redondear2(tasas.usdt)) : ''));
  const [titulo, setTitulo] = useState('Pago de servicios');
  const [clienteNombre, setClienteNombre] = useState('');
  const [proyectoId, setProyectoId] = useState('');
  const [marcaNombre, setMarcaNombre] = useState('Web Bonding');
  const [mostrarLogoWb, setMostrarLogoWb] = useState(true);
  const [aplicaIva, setAplicaIva] = useState(false);
  const [permitirDebito, setPermitirDebito] = useState(true);
  const [codigoOpcional, setCodigoOpcional] = useState('');
  const [notasInternas, setNotasInternas] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  // Cambiar moneda y tasa automáticamente al cambiar de canal
  const seleccionarCanal = (nuevoCanal) => {
    setCanal(nuevoCanal);
    if (nuevoCanal === 'corporativo') {
      if (moneda === 'USDT') {
        setMoneda('USD_BCV');
        if (tasas?.usd) setTasaTexto(String(Number(tasas.usd).toFixed(4)));
      }
    } else {
      setAplicaIva(false);
    }
  };

  const seleccionarMoneda = (nuevaMoneda) => {
    setMoneda(nuevaMoneda);
    if (nuevaMoneda === 'USDT' && tasas?.usdt) {
      setTasaTexto(String(redondear2(tasas.usdt)));
    } else if (nuevaMoneda === 'USD_BCV' && tasas?.usd) {
      setTasaTexto(String(Number(tasas.usd).toFixed(4)));
    }
  };

  const seleccionarProyecto = (id) => {
    setProyectoId(id);
    const p = proyectos.find((x) => x.id === id);
    if (p) {
      if (p.cliente && !clienteNombre) setClienteNombre(p.cliente);
      if (titulo === 'Pago de servicios') setTitulo(`Cuota · ${p.nombre}`);
    }
  };

  const montoEntrada = montoDesdeDigitos(digitosMonto);
  const tasaNum = Number(String(tasaTexto).replace(',', '.')) || 0;

  const baseBs = moneda === 'VES'
    ? redondear2(montoEntrada)
    : redondear2(montoEntrada * tasaNum);
  const ivaBs = canal === 'corporativo' && aplicaIva ? redondear2(baseBs * 0.16) : 0;
  const totalBs = redondear2(baseBs + ivaBs);

  const manejarMontoTecla = (e) => {
    const val = e.target.value.replace(/\D/g, '').slice(0, 11);
    setDigitosMonto(val);
  };

  const enviar = async (e) => {
    e.preventDefault();
    setErr('');
    if (!titulo.trim() || titulo.trim().length < 2) {
      setErr('Escribe el concepto o título del pago.');
      return;
    }
    if (montoEntrada <= 0) {
      setErr('Ingresa un monto mayor a cero.');
      return;
    }
    if (moneda !== 'VES' && tasaNum <= 0) {
      setErr('Indica una tasa de cambio válida.');
      return;
    }

    setGuardando(true);
    try {
      const creado = await crearLinkPago({
        canal,
        moneda,
        titulo: titulo.trim(),
        cliente_nombre: clienteNombre.trim() || null,
        proyecto_id: proyectoId || null,
        marca_nombre: marcaNombre.trim() || 'Web Bonding',
        mostrar_logo_wb: mostrarLogoWb,
        monto_divisa: moneda === 'VES' ? null : montoEntrada,
        tasa_cambio: moneda === 'VES' ? null : tasaNum,
        monto_bs: moneda === 'VES' ? montoEntrada : null,
        aplica_iva: canal === 'corporativo' && aplicaIva,
        permitir_debito: canal === 'corporativo' && permitirDebito,
        codigo: codigoOpcional.trim() || null,
        notas_internas: notasInternas.trim() || null,
      });
      await alCrear(creado);
    } catch (ex) {
      setErr(mensajeDeError(ex));
      setGuardando(false);
    }
  };

  const infoCanal = CANALES_PAGO[canal];

  return (
    <div className="lp-modal-velo" onClick={cerrar} role="presentation">
      <div className="lp-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Crear nuevo link de pago">
        <div className="lp-modal__cab">
          <div>
            <h2>Nuevo link de pago</h2>
            <p>El cliente verá la tarjeta minimalista en <b>webbonding.net/p/…</b></p>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX /></button>
        </div>

        <form className="lp-form" onSubmit={enviar}>
          {/* Selector de Canal */}
          <div className="lp-campo">
            <span className="lp-lbl">1. Canal de cobro</span>
            <div className="lp-canal-grid">
              <button
                type="button"
                className={`lp-canal-card${canal === 'personal' ? ' is-activo' : ''}`}
                onClick={() => seleccionarCanal('personal')}
              >
                <div className="lp-canal-card__top">
                  <FiUser aria-hidden="true" />
                  <strong>Personal · Williams</strong>
                  <span className="lp-pill is-verde">0 %</span>
                </div>
                <p>Banco R4 (0169) · V-31491968 · 0424-8014588</p>
                <small>USDT Binance P2P / BCV / Bs. · Verificación auto 2–5 s</small>
              </button>

              <button
                type="button"
                className={`lp-canal-card${canal === 'corporativo' ? ' is-activo' : ''}`}
                onClick={() => seleccionarCanal('corporativo')}
              >
                <div className="lp-canal-card__top">
                  <FiShield aria-hidden="true" />
                  <strong>Oficial · Web Bonding, C.A.</strong>
                  <span className="lp-pill is-corp">R4 Conecta</span>
                </div>
                <p>Banco R4 (0169) · J-50804362-6 · 0422-7198014</p>
                <small>Tasa oficial BCV · Opción IVA 16 % {corpMotorActivo ? '· Débito OTP activo' : '· Modo reporte'}</small>
              </button>
            </div>
          </div>

          {/* Moneda y Monto */}
          <div className="lp-campo">
            <span className="lp-lbl">2. Moneda y monto</span>
            <div className="lp-seg">
              {canal === 'personal' && (
                <button
                  type="button"
                  className={moneda === 'USDT' ? 'is-activo' : ''}
                  onClick={() => seleccionarMoneda('USDT')}
                >
                  USDT Binance P2P
                </button>
              )}
              <button
                type="button"
                className={moneda === 'USD_BCV' ? 'is-activo' : ''}
                onClick={() => seleccionarMoneda('USD_BCV')}
              >
                USD BCV
              </button>
              <button
                type="button"
                className={moneda === 'VES' ? 'is-activo' : ''}
                onClick={() => seleccionarMoneda('VES')}
              >
                Bs. directo
              </button>
            </div>

            <div className="lp-grid-2">
              <label className="lp-campo">
                <span className="lp-lbl-sm">
                  {moneda === 'USDT' ? 'Monto en USDT' : moneda === 'USD_BCV' ? 'Monto en US$ (BCV)' : 'Monto en Bolívares'}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="lp-input lp-input--dinero"
                  value={formatearMascaraDinero(digitosMonto)}
                  onChange={manejarMontoTecla}
                  placeholder="0,00"
                  required
                />
              </label>

              {moneda !== 'VES' && (
                <label className="lp-campo">
                  <span className="lp-lbl-sm">
                    Tasa de cambio (Bs.)
                    {((moneda === 'USDT' && tasas?.usdt) || (moneda === 'USD_BCV' && tasas?.usd)) && (
                      <button
                        type="button"
                        className="lp-reset-tasa"
                        onClick={() => seleccionarMoneda(moneda)}
                      >
                        Usar en vivo
                      </button>
                    )}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="lp-input"
                    value={tasaTexto}
                    onChange={(e) => setTasaTexto(e.target.value)}
                    placeholder={moneda === 'USDT' ? '1070.00' : '939.7554'}
                    required
                  />
                </label>
              )}
            </div>

            {/* Opciones fiscales en canal corporativo */}
            {canal === 'corporativo' && (
              <div className="lp-checks">
                <label className="lp-check">
                  <input type="checkbox" checked={aplicaIva} onChange={(e) => setAplicaIva(e.target.checked)} />
                  <span>Sumar IVA 16 % (facturación fiscal SENIAT)</span>
                </label>
                {corpMotorActivo && (
                  <label className="lp-check">
                    <input type="checkbox" checked={permitirDebito} onChange={(e) => setPermitirDebito(e.target.checked)} />
                    <span>Habilitar Débito Inmediato con OTP además de Pago Móvil oficial</span>
                  </label>
                )}
              </div>
            )}

            {/* Resumen del cálculo en vivo */}
            <div className="lp-preview-total">
              <div>
                <span>Total exacto que verá el cliente</span>
                {canal === 'corporativo' && aplicaIva && baseBs > 0 && (
                  <small>Base {fmtBs(baseBs)} + IVA 16 % ({fmtBs(ivaBs)})</small>
                )}
                {!(canal === 'corporativo' && aplicaIva) && (
                  <small>{infoCanal.banco} · {infoCanal.documento} · {infoCanal.telefono}</small>
                )}
              </div>
              <strong>{fmtBs(totalBs)}</strong>
            </div>
          </div>

          {/* Datos del cobro */}
          <div className="lp-grid-2">
            <label className="lp-campo">
              <span className="lp-lbl-sm">Concepto (visible al cliente)</span>
              <input
                type="text"
                className="lp-input"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                maxLength={180}
                placeholder="Ej. Cuota 2 · Desarrollo App"
                required
              />
            </label>

            <label className="lp-campo">
              <span className="lp-lbl-sm">Cliente (opcional)</span>
              <input
                type="text"
                className="lp-input"
                value={clienteNombre}
                onChange={(e) => setClienteNombre(e.target.value)}
                maxLength={160}
                placeholder="Ej. Set Point / Label C.A."
              />
            </label>
          </div>

          <div className="lp-grid-2">
            <label className="lp-campo">
              <span className="lp-lbl-sm">Vincular a proyecto de Finanzas (opcional)</span>
              <select
                className="lp-input"
                value={proyectoId}
                onChange={(e) => seleccionarProyecto(e.target.value)}
              >
                <option value="">Sin proyecto vinculado</option>
                {proyectos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}{p.cliente ? ` · ${p.cliente}` : ''} ({p.moneda})
                  </option>
                ))}
              </select>
            </label>

            <label className="lp-campo">
              <span className="lp-lbl-sm">Código personalizado (opcional)</span>
              <input
                type="text"
                className="lp-input"
                value={codigoOpcional}
                onChange={(e) => setCodigoOpcional(e.target.value)}
                maxLength={40}
                placeholder="Se genera automático (ej. wb-a4f9c2)"
              />
            </label>
          </div>

          <div className="lp-grid-2">
            <label className="lp-campo">
              <span className="lp-lbl-sm">Nombre de marca en la tarjeta</span>
              <input
                type="text"
                className="lp-input"
                value={marcaNombre}
                onChange={(e) => setMarcaNombre(e.target.value)}
                maxLength={100}
              />
            </label>

            <div className="lp-campo lp-campo--centro">
              <label className="lp-check">
                <input type="checkbox" checked={mostrarLogoWb} onChange={(e) => setMostrarLogoWb(e.target.checked)} />
                <span>Mostrar logo oficial de Web Bonding</span>
              </label>
            </div>
          </div>

          <label className="lp-campo">
            <span className="lp-lbl-sm">Notas internas (no las ve el cliente)</span>
            <input
              type="text"
              className="lp-input"
              value={notasInternas}
              onChange={(e) => setNotasInternas(e.target.value)}
              maxLength={240}
              placeholder="Ej. Segunda cuota acordada el 16/12"
            />
          </label>

          {err && <p className="ld-error" role="alert">{err}</p>}

          <div className="lp-modal__pie">
            <button type="button" className="ld-btn" onClick={cerrar}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando || totalBs <= 0}>
              <FiLink2 aria-hidden="true" /> {guardando ? 'Creando enlace…' : 'Crear enlace de pago'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Modal para confirmar manualmente un pago (respaldo / conciliación administrativa) ─────────────────────────

function ModalConfirmarManual({ link, cerrar, alConfirmar }) {
  const [referencia, setReferencia] = useState(link.referencia_pagada || '');
  const [digitosBs, setDigitosBs] = useState(String(Math.round((Number(link.monto_bs) || 0) * 100)));
  const [notas, setNotas] = useState(link.notas_internas || '');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  const enviar = async (e) => {
    e.preventDefault();
    if (referencia.trim().length < 3) {
      setErr('Escribe la referencia bancaria recibida.');
      return;
    }
    setGuardando(true);
    setErr('');
    try {
      await marcarPagadoManual(link.id, referencia.trim(), montoDesdeDigitos(digitosBs) || Number(link.monto_bs), notas.trim() || null);
      await alConfirmar();
    } catch (ex) {
      setErr(mensajeDeError(ex));
      setGuardando(false);
    }
  };

  return (
    <div className="lp-modal-velo" onClick={cerrar} role="presentation">
      <div className="lp-modal lp-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Confirmar pago manualmente">
        <div className="lp-modal__cab">
          <div>
            <h2>Confirmar pago #{String(link.codigo).toUpperCase()}</h2>
            <p>{link.titulo} · {fmtBs(link.monto_bs)}</p>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX /></button>
        </div>

        <form className="lp-form" onSubmit={enviar}>
          <label className="lp-campo">
            <span className="lp-lbl-sm">Referencia bancaria</span>
            <input
              type="text"
              className="lp-input"
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              placeholder="Ej. 95956728"
              required
              autoFocus
            />
          </label>

          <label className="lp-campo">
            <span className="lp-lbl-sm">Monto real recibido (Bs.)</span>
            <input
              type="text"
              inputMode="numeric"
              className="lp-input lp-input--dinero"
              value={formatearMascaraDinero(digitosBs)}
              onChange={(e) => setDigitosBs(e.target.value.replace(/\D/g, '').slice(0, 11))}
            />
          </label>

          <label className="lp-campo">
            <span className="lp-lbl-sm">Nota interna (opcional)</span>
            <input
              type="text"
              className="lp-input"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Verificado en estado de cuenta Banco R4"
            />
          </label>

          {err && <p className="ld-error" role="alert">{err}</p>}

          <div className="lp-modal__pie">
            <button type="button" className="ld-btn" onClick={cerrar}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              <FiCheckCircle aria-hidden="true" /> {guardando ? 'Guardando…' : 'Marcar como pagado'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
