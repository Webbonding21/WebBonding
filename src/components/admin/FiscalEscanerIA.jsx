/* eslint-disable react/prop-types */
// Escáner IA para el Módulo Fiscal (/admin/fiscal):
// Sube PDFs (1 o varias páginas, digitales o escaneados) o fotos de facturas y comprobantes de retención,
// los analiza con la Edge Function «fiscal-ia» (Groq Vision) y muestra una pantalla de revisión y
// confirmación con vista previa del documento antes de cargar nada en los libros SENIAT.
import { useEffect, useRef, useState } from 'react';
import {
  FiAlertTriangle, FiBookOpen, FiCheck, FiCheckCircle, FiCpu, FiFileText, FiPercent,
  FiRefreshCw, FiShoppingBag, FiUploadCloud, FiX, FiZoomIn, FiZoomOut,
} from 'react-icons/fi';
import {
  CATEGORIAS_GASTO, TIPOS_DOC, calcularDocumento, fmtFechaVe, fmtVes,
  guardarCompraFiscal, guardarTerceroFiscal, guardarVentaFiscal, hoyYmdVe,
  normalizarRif, redondear2, validarDocumentoFiscal,
} from '../../lib/fiscal';
import {
  MAX_PAGINAS_LOTE, analizarDocumentosFiscalesConIA, prepararArchivosFiscales,
} from '../../lib/fiscalPdf';
import { CampoDinero } from './FiscalDrawers';
import { mensajeDeError } from './datos';

const TIPOS_OP = [
  { k: 'venta', t: 'Venta emitida', sub: 'Libro de Ventas', ico: FiBookOpen, tono: 'azul' },
  { k: 'compra', t: 'Compra / Gasto', sub: 'Libro de Compras', ico: FiShoppingBag, tono: 'verde' },
  { k: 'retencion_iva', t: 'Retención IVA', sub: 'Actualiza factura', ico: FiPercent, tono: 'ambar' },
  { k: 'retencion_islr', t: 'Retención ISLR', sub: 'Actualiza factura', ico: FiFileText, tono: 'morado' },
];

const ETIQ_TIPO = Object.fromEntries(TIPOS_OP.map((x) => [x.k, x]));

function construirBorrador(doc, pagina, periodoActual, config) {
  const alic = Number(doc.porcentaje_iva || config?.alicuota_iva_general || 16);
  const fecha = doc.fecha_emision || hoyYmdVe();
  const base = redondear2(doc.base_imponible || 0);
  const exento = redondear2(doc.monto_exento || 0);
  const calc = calcularDocumento({ baseImponible: base, exento, alicuota: alic });
  const clas = ETIQ_TIPO[doc.clasificacion] ? doc.clasificacion : 'venta';

  return {
    uid: `${pagina.nombre_archivo}-${pagina.pagina}-${Math.random().toString(36).slice(2, 7)}`,
    archivo: pagina.nombre_archivo,
    pagina: pagina.pagina,
    imagen: pagina.imagen,
    modelo: doc.modelo || '',
    confianza: doc.confianza || 'media',
    alertas: Array.isArray(doc.alertas) ? doc.alertas : [],
    guardado: false,
    descartado: false,
    resumenGuardado: '',
    errorGuardar: '',

    // Campos editables
    clasificacion: clas,
    tipo_documento: doc.tipo_documento || 'factura',
    estado: doc.estado === 'anulada' ? 'anulada' : 'activa',
    fecha_emision: fecha,
    periodo_fiscal: doc.periodo_fiscal || (fecha ? fecha.slice(0, 7) : periodoActual),
    numero_documento: doc.numero_documento || '',
    numero_control: doc.numero_control || '',
    documento_afectado: doc.documento_afectado || '',

    base_imponible: doc.estado === 'anulada' ? 0 : base,
    monto_exento: doc.estado === 'anulada' ? 0 : exento,
    porcentaje_iva: alic,
    monto_iva: doc.estado === 'anulada' ? 0 : calc.iva,
    total_con_iva: doc.estado === 'anulada' ? 0 : calc.total,
    igtf_pagado: redondear2(doc.igtf_pagado || 0),
    deducible_islr: true,
    categoria_gasto: CATEGORIAS_GASTO.includes(doc.categoria_gasto) ? doc.categoria_gasto : CATEGORIAS_GASTO[0],
    descripcion: doc.descripcion || '',

    // Contraparte (existente o nuevo RIF)
    tercero_id: doc.contraparte?.tercero_id || '',
    crear_tercero: !doc.contraparte?.existente,
    nuevo_rif: doc.contraparte?.rif || '',
    nuevo_nombre: doc.contraparte?.nombre_razon_social || '',
    nuevo_direccion: doc.contraparte?.direccion_fiscal || '',
    nuevo_telefono: doc.contraparte?.telefono || '',
    nuevo_especial: Boolean(doc.contraparte?.es_contribuyente_especial),
    nuevo_pct_iva: Number(doc.contraparte?.porcentaje_retencion_iva || 75),
    nuevo_pct_islr: Number(doc.contraparte?.porcentaje_retencion_islr || 0),

    // Retenciones (cuando clasificacion es retencion_iva o retencion_islr)
    venta_asociada_id: doc.venta_asociada?.id || '',
    numero_comprobante: doc.numero_comprobante || '',
    fecha_comprobante: doc.fecha_comprobante || fecha,
    porcentaje_retencion: Number(doc.porcentaje_retencion || 0),
    monto_retenido: redondear2(doc.monto_retenido || 0),

    // Duplicado detectado
    duplicado_id: doc.duplicado_existente?.id || '',
    duplicado_info: doc.duplicado_existente || null,
    actualizar_duplicado: Boolean(doc.duplicado_existente?.id),
  };
}

export default function FiscalEscanerIA({
  periodo,
  config,
  terceros,
  cerrar,
  alConfirmarAlguno,
}) {
  const inputRef = useRef(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [fase, setFase] = useState('subir'); // subir | procesando | revisar
  const [estadoProceso, setEstadoProceso] = useState('');
  const [errorGlobal, setErrorGlobal] = useState('');
  const [omitidasAviso, setOmitidasAviso] = useState('');

  const [borradores, setBorradores] = useState([]);
  const [idxActivo, setIdxActivo] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [tercerosLocal, setTercerosLocal] = useState(terceros);
  const [ventasCatalogo, setVentasCatalogo] = useState([]);
  const [guardadosCount, setGuardadosCount] = useState(0);
  const [ultimoPeriodoGuardado, setUltimoPeriodoGuardado] = useState(null);

  useEffect(() => { setTercerosLocal(terceros); }, [terceros]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !guardando) cerrar(guardadosCount > 0 ? ultimoPeriodoGuardado : null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cerrar, guardando, guardadosCount, ultimoPeriodoGuardado]);

  const procesarArchivos = async (fileList) => {
    if (!fileList || fileList.length === 0) return;
    setErrorGlobal('');
    setOmitidasAviso('');
    setFase('procesando');
    setEstadoProceso('Preparando archivos…');

    try {
      const { paginas, omitidas } = await prepararArchivosFiscales(fileList, setEstadoProceso);
      if (omitidas > 0) {
        setOmitidasAviso(`Se procesaron las primeras ${paginas.length} páginas (límite ${MAX_PAGINAS_LOTE} por lote). Las ${omitidas} restantes puedes subirlas en otro lote.`);
      }

      setEstadoProceso(
        paginas.length === 1
          ? 'Analizando el documento con IA fiscal SENIAT…'
          : `Analizando ${paginas.length} páginas con IA fiscal SENIAT…`,
      );

      const resp = await analizarDocumentosFiscalesConIA(paginas);
      const docs = Array.isArray(resp.documentos) ? resp.documentos : [];
      const creados = [];
      const fallidos = [];

      docs.forEach((d, i) => {
        const pag = paginas[i] || paginas[0];
        if (!d.ok) {
          fallidos.push(`${pag.nombre_archivo} (pág. ${pag.pagina}): ${d.error || 'No se pudo leer'}`);
          return;
        }
        creados.push(construirBorrador(d, pag, periodo, config));
      });

      if (creados.length === 0) {
        throw new Error(fallidos[0] || 'La IA no pudo leer el contenido de los archivos subidos.');
      }

      if (fallidos.length > 0) {
        setErrorGlobal(`Algunas páginas no se pudieron leer: ${fallidos.join(' · ')}`);
      }
      setVentasCatalogo(Array.isArray(resp.ventas_catalogo) ? resp.ventas_catalogo : []);
      setBorradores(creados);
      setIdxActivo(0);
      setZoom(false);
      setFase('revisar');
    } catch (e) {
      setErrorGlobal(mensajeDeError(e));
      setFase('subir');
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const actual = borradores[idxActivo] ?? null;

  const actualizarActual = (patch) => {
    setBorradores((prev) => prev.map((b, i) => {
      if (i !== idxActivo) return b;
      const next = { ...b, ...patch, errorGuardar: '' };
      if ('base_imponible' in patch || 'monto_exento' in patch || 'porcentaje_iva' in patch) {
        const calc = calcularDocumento({
          baseImponible: next.base_imponible,
          exento: next.monto_exento,
          alicuota: next.porcentaje_iva,
        });
        next.monto_iva = calc.iva;
        next.total_con_iva = calc.total;
      }
      if ('fecha_emision' in patch && next.fecha_emision && next.fecha_emision.length >= 7) {
        next.periodo_fiscal = next.fecha_emision.slice(0, 7);
      }
      return next;
    }));
  };

  const resolverTerceroId = async (b) => {
    if (!b.crear_tercero && b.tercero_id) return b.tercero_id;

    const rifNorm = normalizarRif(b.nuevo_rif);
    if (!/^[JVGECP]-[0-9]{7,9}(-[0-9])?$/.test(rifNorm)) {
      throw new Error('Indica un RIF válido para el cliente/proveedor (Ej. J-50238792-7) o selecciona uno existente.');
    }
    if (b.nuevo_nombre.trim().length < 2) {
      throw new Error('Indica el nombre o razón social del cliente/proveedor.');
    }

    // Evitar duplicar si el RIF ya existe en tercerosLocal
    const yaExiste = tercerosLocal.find((t) => normalizarRif(t.rif) === rifNorm);
    if (yaExiste) return yaExiste.id;

    const payloadTercero = {
      rif: rifNorm,
      nombre_razon_social: b.nuevo_nombre.trim(),
      tipo_tercero: b.clasificacion === 'venta' ? 'cliente' : 'proveedor',
      direccion_fiscal: b.nuevo_direccion.trim(),
      telefono: b.nuevo_telefono.trim(),
      es_contribuyente_especial: Boolean(b.nuevo_especial),
      porcentaje_retencion_iva: b.nuevo_especial ? (Number(b.nuevo_pct_iva) || 75) : 0,
      porcentaje_retencion_islr: Number(b.nuevo_pct_islr) || 0,
    };
    const nuevoId = await guardarTerceroFiscal(null, payloadTercero);
    setTercerosLocal((prev) => [...prev, { id: nuevoId, ...payloadTercero }]);
    return nuevoId;
  };

  const confirmarUno = async (indice) => {
    const b = borradores[indice];
    if (!b || b.guardado || b.descartado) return;

    setGuardando(true);
    setBorradores((prev) => prev.map((x, i) => (i === indice ? { ...x, errorGuardar: '' } : x)));

    try {
      let periodoAfectado = b.periodo_fiscal || periodo;
      let resumen = '';

      if (b.clasificacion === 'venta') {
        const esAnulada = b.estado === 'anulada';
        if (!b.numero_documento.trim() || !b.numero_control.trim()) {
          throw new Error('Indica el N° de Documento y el N° de Control.');
        }
        if (!esAnulada) {
          const val = validarDocumentoFiscal({
            baseImponible: b.base_imponible,
            exento: b.monto_exento,
            alicuota: b.porcentaje_iva,
            ivaIngresado: b.monto_iva,
            totalIngresado: b.total_con_iva,
          });
          if (!val.valido) throw new Error(val.errores[0]);
        }

        const terceroId = esAnulada && !b.tercero_id && !b.nuevo_rif.trim()
          ? null
          : await resolverTerceroId(b);
        const editId = b.duplicado_id && b.actualizar_duplicado ? b.duplicado_id : null;
        periodoAfectado = b.periodo_fiscal || b.fecha_emision.slice(0, 7);

        const ventaPayload = {
          fecha_emision: b.fecha_emision,
          periodo_fiscal: periodoAfectado,
          tercero_id: terceroId,
          tipo_documento: b.tipo_documento,
          numero_documento: b.numero_documento.trim(),
          numero_control: b.numero_control.trim(),
          documento_afectado: (b.tipo_documento === 'nota_debito' || b.tipo_documento === 'nota_credito')
            ? b.documento_afectado.trim()
            : null,
          estado: b.estado,
          descripcion: b.descripcion.trim(),
          tasa_bcv: Number(config?.tasa_bcv_referencia) > 0 ? Number(config.tasa_bcv_referencia) : null,
          monto_usd: null,
          ventas_exentas: esAnulada ? 0 : redondear2(b.monto_exento),
          base_imponible: esAnulada ? 0 : redondear2(b.base_imponible),
          porcentaje_iva: Number(b.porcentaje_iva) || 16,
          monto_iva: esAnulada ? 0 : redondear2(b.monto_iva),
          total_ventas_con_iva: esAnulada ? 0 : redondear2(b.total_con_iva),
          iva_retenido: 0,
          numero_comprobante_retencion: null,
          fecha_comprobante_retencion: null,
          islr_retenido: 0,
          numero_comprobante_islr: null,
        };

        const ventaId = await guardarVentaFiscal(editId, ventaPayload);
        // Agregar/actualizar en ventasCatalogo local por si otra página del mismo lote es su retención
        const terceroObj = tercerosLocal.find((t) => t.id === terceroId);
        const ventaLocal = {
          id: ventaId,
          ...ventaPayload,
          tercero_nombre: terceroObj?.nombre_razon_social || b.nuevo_nombre || '',
          tercero_rif: terceroObj?.rif || normalizarRif(b.nuevo_rif) || '',
        };
        setVentasCatalogo((prev) => [ventaLocal, ...prev.filter((v) => v.id !== ventaId)]);
        resumen = editId
          ? `Factura de venta ${b.numero_documento} actualizada en ${periodoAfectado}.`
          : `Factura de venta ${b.numero_documento} cargada en Libro de Ventas (${periodoAfectado}).`;
      } else if (b.clasificacion === 'compra') {
        if (!b.numero_documento.trim() || !b.numero_control.trim()) {
          throw new Error('Indica el N° de Documento y el N° de Control de la factura de compra.');
        }
        const val = validarDocumentoFiscal({
          baseImponible: b.base_imponible,
          exento: b.monto_exento,
          alicuota: b.porcentaje_iva,
          ivaIngresado: b.monto_iva,
          totalIngresado: b.total_con_iva,
        });
        if (!val.valido) throw new Error(val.errores[0]);

        const terceroId = await resolverTerceroId(b);
        const editId = b.duplicado_id && b.actualizar_duplicado ? b.duplicado_id : null;
        periodoAfectado = b.periodo_fiscal || b.fecha_emision.slice(0, 7);

        await guardarCompraFiscal(editId, {
          fecha_emision: b.fecha_emision,
          periodo_fiscal: periodoAfectado,
          tercero_id: terceroId,
          tipo_documento: b.tipo_documento,
          numero_documento: b.numero_documento.trim(),
          numero_control: b.numero_control.trim(),
          documento_afectado: (b.tipo_documento === 'nota_debito' || b.tipo_documento === 'nota_credito')
            ? b.documento_afectado.trim()
            : null,
          concepto_gasto: b.descripcion.trim() || 'Compra / Gasto operativo',
          categoria_gasto: b.categoria_gasto,
          deducible_islr: Boolean(b.deducible_islr),
          tasa_bcv: Number(config?.tasa_bcv_referencia) > 0 ? Number(config.tasa_bcv_referencia) : null,
          monto_usd: null,
          compras_exentas: redondear2(b.monto_exento),
          base_imponible: redondear2(b.base_imponible),
          porcentaje_iva: Number(b.porcentaje_iva) || 16,
          monto_iva_credito: redondear2(b.monto_iva),
          total_compras_con_iva: redondear2(b.total_con_iva),
          igtf_pagado: redondear2(b.igtf_pagado),
          porcentaje_islr_retenido: 0,
          islr_retenido_tercero: 0,
          numero_comprobante_islr_emitido: null,
          islr_enterado: false,
        });
        resumen = editId
          ? `Factura de compra ${b.numero_documento} actualizada en ${periodoAfectado}.`
          : `Compra ${b.numero_documento} cargada en Libro de Compras (${periodoAfectado}).`;
      } else if (b.clasificacion === 'retencion_iva' || b.clasificacion === 'retencion_islr') {
        const venta = ventasCatalogo.find((v) => v.id === b.venta_asociada_id);
        if (!venta) {
          throw new Error('Selecciona la factura del Libro de Ventas a la que corresponde esta retención.');
        }
        if (b.monto_retenido <= 0) {
          throw new Error('El monto retenido debe ser mayor a Bs. 0,00.');
        }
        if (b.clasificacion === 'retencion_iva' && b.monto_retenido > Number(venta.monto_iva)) {
          throw new Error(`El IVA retenido (${fmtVes(b.monto_retenido)}) supera el IVA facturado (${fmtVes(venta.monto_iva)}).`);
        }

        const esIva = b.clasificacion === 'retencion_iva';
        const payloadAct = {
          fecha_emision: venta.fecha_emision,
          periodo_fiscal: venta.periodo_fiscal,
          tercero_id: venta.tercero_id,
          tipo_documento: venta.tipo_documento,
          numero_documento: venta.numero_documento,
          numero_control: venta.numero_control,
          documento_afectado: venta.documento_afectado || null,
          estado: venta.estado,
          descripcion: venta.descripcion || '',
          tasa_bcv: venta.tasa_bcv ?? null,
          monto_usd: venta.monto_usd ?? null,
          ventas_exentas: Number(venta.ventas_exentas ?? 0),
          base_imponible: Number(venta.base_imponible ?? 0),
          porcentaje_iva: Number(venta.porcentaje_iva ?? 16),
          monto_iva: Number(venta.monto_iva ?? 0),
          total_ventas_con_iva: Number(venta.total_ventas_con_iva ?? 0),
          iva_retenido: esIva ? redondear2(b.monto_retenido) : Number(venta.iva_retenido ?? 0),
          numero_comprobante_retencion: esIva
            ? (b.numero_comprobante.trim() || null)
            : (venta.numero_comprobante_retencion || null),
          fecha_comprobante_retencion: esIva
            ? (b.fecha_comprobante || null)
            : (venta.fecha_comprobante_retencion || null),
          islr_retenido: !esIva ? redondear2(b.monto_retenido) : Number(venta.islr_retenido ?? 0),
          numero_comprobante_islr: !esIva
            ? (b.numero_comprobante.trim() || null)
            : (venta.numero_comprobante_islr || null),
        };

        await guardarVentaFiscal(venta.id, payloadAct);
        // Preservar los nuevos valores en ventasCatalogo por si otra página del lote trae la otra retención
        setVentasCatalogo((prev) => prev.map((v) => (v.id === venta.id ? { ...v, ...payloadAct } : v)));
        periodoAfectado = venta.periodo_fiscal;
        resumen = esIva
          ? `Retención IVA (${fmtVes(b.monto_retenido)}) aplicada a Factura ${venta.numero_documento}.`
          : `Retención ISLR (${fmtVes(b.monto_retenido)}) aplicada a Factura ${venta.numero_documento}.`;
      }

      const nuevos = borradores.map((x, i) => (
        i === indice ? { ...x, guardado: true, resumenGuardado: resumen, errorGuardar: '' } : x
      ));
      setBorradores(nuevos);
      setGuardadosCount((c) => c + 1);
      setUltimoPeriodoGuardado(periodoAfectado);
      if (alConfirmarAlguno) await alConfirmarAlguno(periodoAfectado, resumen);

      // Avanzar automáticamente al siguiente documento pendiente si existe
      const sigIdx = nuevos.findIndex((x) => !x.guardado && !x.descartado);
      if (sigIdx >= 0) {
        setIdxActivo(sigIdx);
        setZoom(false);
      }
    } catch (e) {
      setBorradores((prev) => prev.map((x, i) => (
        i === indice ? { ...x, errorGuardar: mensajeDeError(e) } : x
      )));
    } finally {
      setGuardando(false);
    }
  };

  const descartarActual = () => {
    const nuevos = borradores.map((x, i) => (i === idxActivo ? { ...x, descartado: true } : x));
    setBorradores(nuevos);
    const sigIdx = nuevos.findIndex((x) => !x.guardado && !x.descartado);
    if (sigIdx >= 0) {
      setIdxActivo(sigIdx);
      setZoom(false);
    }
  };

  const pendientes = borradores.filter((b) => !b.guardado && !b.descartado).length;
  const ventaSel = actual && (actual.clasificacion === 'retencion_iva' || actual.clasificacion === 'retencion_islr')
    ? ventasCatalogo.find((v) => v.id === actual.venta_asociada_id) ?? null
    : null;
  const esAnulada = actual?.clasificacion === 'venta' && actual?.estado === 'anulada';
  const validacionDoc = actual && (actual.clasificacion === 'venta' || actual.clasificacion === 'compra') && !esAnulada
    ? validarDocumentoFiscal({
      baseImponible: actual.base_imponible,
      exento: actual.monto_exento,
      alicuota: actual.porcentaje_iva,
      ivaIngresado: actual.monto_iva,
      totalIngresado: actual.total_con_iva,
    })
    : { valido: true, errores: [] };

  const reiniciar = () => {
    setFase('subir');
    setBorradores([]);
    setIdxActivo(0);
    setErrorGlobal('');
    setOmitidasAviso('');
    setZoom(false);
  };

  const cerrarModal = () => cerrar(guardadosCount > 0 ? ultimoPeriodoGuardado : null);

  return (
    <div className="pn-panel-fondo fs-ia-fondo" onClick={() => { if (!guardando) cerrarModal(); }} role="presentation">
      <div
        className={`fs-ia-modal${fase !== 'revisar' ? ' fs-ia-modal--compacto' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Leer documento fiscal con IA"
      >
        {/* Cabecera */}
        <div className="pn-panel__cab fs-ia-cab">
          <div>
            <span className="fs-ia-kicker"><FiCpu aria-hidden="true" /> Escáner IA SENIAT · Revisión previa obligatoria</span>
            <h2>Importar factura o retención desde PDF / foto</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrarModal} disabled={guardando} aria-label="Cerrar">
            <FiX aria-hidden="true" />
          </button>
        </div>

        {/* Cuerpo */}
        <div className="fs-ia-cuerpo">
          {errorGlobal && (
            <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {errorGlobal}</p>
          )}
          {omitidasAviso && (
            <p className="fs-alerta" role="status"><FiAlertTriangle aria-hidden="true" /> <span>{omitidasAviso}</span></p>
          )}

          {/* FASE 1: SUBIR ARCHIVOS */}
          {fase === 'subir' && (
            <div className="fs-ia-subir">
              <div
                className={`fs-ia-drop${arrastrando ? ' is-over' : ''}`}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
                onDragLeave={() => setArrastrando(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setArrastrando(false);
                  procesarArchivos(e.dataTransfer.files);
                }}
              >
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => procesarArchivos(e.target.files)}
                  hidden
                />
                <div className="fs-ia-drop__ico"><FiUploadCloud aria-hidden="true" /></div>
                <h3>Arrastra aquí tus PDFs o fotos de facturas</h3>
                <p>o haz clic para elegir archivos (PDF multipágina, JPG, PNG o WebP · hasta {MAX_PAGINAS_LOTE} páginas por lote)</p>
                <span className="ld-btn ld-btn--primario fs-btn-sm">Seleccionar PDF o foto</span>
              </div>

              <div className="fs-ia-tipos-info">
                <div>
                  <b>Detecta automáticamente:</b>
                  <ul>
                    <li><b>Ventas emitidas</b> (talonario de Web Bonding, incluye anuladas y corrige error ÷ 0,84).</li>
                    <li><b>Compras y gastos</b> (crédito fiscal IVA, IGTF 3% y categoría de gasto).</li>
                    <li><b>Retenciones IVA e ISLR</b> (lee el título real y vincula con tu factura del Libro de Ventas).</li>
                    <li><b>PDFs con varias páginas</b> (separa cada página para confirmar una por una).</li>
                  </ul>
                </div>
                <p className="fs-ia-aviso-seg">
                  <FiCheckCircle aria-hidden="true" /> Nada se guarda solo: primero te mostramos la imagen junto a todos los campos editables para que revises y pulses <b>Confirmar y cargar</b>.
                </p>
              </div>
            </div>
          )}

          {/* FASE 2: PROCESANDO */}
          {fase === 'procesando' && (
            <div className="fs-ia-cargando">
              <FiRefreshCw aria-hidden="true" className="ld-girando fs-ia-cargando__ico" />
              <h3>Analizando con Inteligencia Artificial…</h3>
              <p>{estadoProceso || 'Leyendo campos fiscales, RIFs y montos…'}</p>
            </div>
          )}

          {/* FASE 3: REVISIÓN Y CONFIRMACIÓN */}
          {fase === 'revisar' && actual && (
            <div className="fs-ia-revisar">
              {/* Pestañas si hay varias páginas/archivos en el lote */}
              {borradores.length > 1 && (
                <div className="fs-ia-lote-tabs" role="tablist">
                  {borradores.map((b, i) => {
                    const meta = ETIQ_TIPO[b.clasificacion] || ETIQ_TIPO.venta;
                    return (
                      <button
                        key={b.uid}
                        type="button"
                        role="tab"
                        aria-selected={i === idxActivo}
                        className={`fs-ia-lote-tab${i === idxActivo ? ' is-activa' : ''}${b.guardado ? ' is-ok' : ''}${b.descartado ? ' is-off' : ''}`}
                        onClick={() => { setIdxActivo(i); setZoom(false); }}
                      >
                        <span className="fs-ia-lote-tab__n">#{i + 1}</span>
                        <span className="fs-ia-lote-tab__t">
                          {meta.t} {b.numero_documento || b.documento_afectado ? `· ${b.numero_documento || b.documento_afectado}` : ''}
                        </span>
                        {b.guardado && <FiCheck aria-hidden="true" className="fs-ia-lote-tab__chk" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Banner cuando todo el lote ya se procesó */}
              {pendientes === 0 && (
                <div className="fs-ia-listo">
                  <FiCheckCircle aria-hidden="true" />
                  <div>
                    <b>¡Listo! Se procesaron todos los documentos del lote.</b>
                    <span>{guardadosCount} {guardadosCount === 1 ? 'registro cargado' : 'registros cargados'} en el Módulo Fiscal.</span>
                  </div>
                  <div className="fs-ia-listo__acc">
                    <button type="button" className="ld-btn fs-btn-sm" onClick={reiniciar}>Subir otro PDF</button>
                    <button type="button" className="ld-btn ld-btn--primario fs-btn-sm" onClick={cerrarModal}>Ver en el panel</button>
                  </div>
                </div>
              )}

              <div className="fs-ia-split">
                {/* IZQUIERDA: VISTA PREVIA REAL DEL PDF / FOTO */}
                <div className="fs-ia-preview">
                  <div className="fs-ia-preview__cab">
                    <span title={actual.archivo}>
                      {actual.archivo} · Pág. {actual.pagina}
                    </span>
                    <button type="button" className="fs-link-btn" onClick={() => setZoom((z) => !z)}>
                      {zoom ? <><FiZoomOut aria-hidden="true" /> Ajustar</> : <><FiZoomIn aria-hidden="true" /> Acercar</>}
                    </button>
                  </div>
                  <div className={`fs-ia-preview__marco${zoom ? ' is-zoom' : ''}`} onClick={() => setZoom((z) => !z)}>
                    <img src={actual.imagen} alt={`Vista previa ${actual.archivo} página ${actual.pagina}`} />
                  </div>
                  <div className="fs-ia-preview__pie">
                    <span>Confianza IA: <b>{actual.confianza}</b></span>
                    {actual.modelo && <span className="pn-mono">{actual.modelo.split('/').pop()}</span>}
                  </div>
                </div>

                {/* DERECHA: FORMULARIO EDITABLE DE CONFIRMACIÓN */}
                <div className="fs-ia-form">
                  {actual.guardado && (
                    <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {actual.resumenGuardado}</p>
                  )}
                  {actual.descartado && (
                    <p className="fs-alerta"><FiAlertTriangle aria-hidden="true" /> <span>Esta página fue descartada.</span></p>
                  )}

                  {actual.alertas.length > 0 && !actual.guardado && (
                    <div className="fs-ia-alertas">
                      {actual.alertas.map((a, i) => (
                        <p key={i} className="fs-alerta"><FiAlertTriangle aria-hidden="true" /> <span>{a}</span></p>
                      ))}
                    </div>
                  )}

                  {/* Selector de clasificación */}
                  <div className="fs-ia-bloque">
                    <span className="fs-lbl">¿Qué tipo de documento detectó la IA?</span>
                    <div className="fs-ia-tipo-grid">
                      {TIPOS_OP.map((op) => {
                        const Ico = op.ico;
                        const on = actual.clasificacion === op.k;
                        return (
                          <button
                            key={op.k}
                            type="button"
                            disabled={actual.guardado || actual.descartado}
                            className={`fs-ia-tipo-btn${on ? ' is-on' : ''}`}
                            onClick={() => actualizarActual({ clasificacion: op.k })}
                          >
                            <Ico aria-hidden="true" />
                            <span>
                              <b>{op.t}</b>
                              <small>{op.sub}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* ── CAMPOS PARA VENTA O COMPRA ── */}
                  {(actual.clasificacion === 'venta' || actual.clasificacion === 'compra') && (
                    <>
                      {actual.duplicado_id && !actual.guardado && (
                        <label className="fs-ia-dup">
                          <input
                            type="checkbox"
                            checked={actual.actualizar_duplicado}
                            onChange={(e) => actualizarActual({ actualizar_duplicado: e.target.checked })}
                          />
                          <span>
                            <b>Actualizar factura existente N° {actual.duplicado_info?.numero_documento} ({actual.duplicado_info?.periodo_fiscal})</b>
                            <small>Desmarca solo si quieres insertarla como un registro nuevo aparte.</small>
                          </span>
                        </label>
                      )}

                      {/* Contraparte (Cliente / Proveedor) */}
                      <div className="fs-ia-bloque">
                        <div className="fs-label-bar">
                          <span className="fs-lbl">{actual.clasificacion === 'venta' ? 'Cliente (RIF)' : 'Proveedor (RIF)'}</span>
                          <button
                            type="button"
                            className="fs-link-btn"
                            disabled={actual.guardado || actual.descartado}
                            onClick={() => actualizarActual({ crear_tercero: !actual.crear_tercero })}
                          >
                            {actual.crear_tercero ? 'Elegir de mis RIFs guardados' : '+ Registrar como RIF nuevo'}
                          </button>
                        </div>

                        {!actual.crear_tercero ? (
                          <select
                            className="ld-campo"
                            disabled={actual.guardado || actual.descartado}
                            value={actual.tercero_id}
                            onChange={(e) => actualizarActual({ tercero_id: e.target.value })}
                          >
                            <option value="">— Selecciona un RIF registrado —</option>
                            {tercerosLocal.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.rif} · {t.nombre_razon_social}{t.es_contribuyente_especial ? ' (Especial)' : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="fs-mini-form" style={{ marginTop: 4 }}>
                            <small className="fs-ia-nuevo-tag">RIF nuevo — se creará automáticamente en Clientes y Proveedores al confirmar:</small>
                            <div className="fs-mini-form__grid">
                              <input
                                className="ld-campo pn-mono"
                                placeholder="RIF (Ej. J-50238792-7)"
                                disabled={actual.guardado || actual.descartado}
                                value={actual.nuevo_rif}
                                onChange={(e) => actualizarActual({ nuevo_rif: e.target.value.toUpperCase() })}
                                onBlur={() => actualizarActual({ nuevo_rif: normalizarRif(actual.nuevo_rif) })}
                              />
                              <input
                                className="ld-campo"
                                placeholder="Razón Social"
                                disabled={actual.guardado || actual.descartado}
                                value={actual.nuevo_nombre}
                                onChange={(e) => actualizarActual({ nuevo_nombre: e.target.value })}
                              />
                            </div>
                            <div className="fs-mini-form__pie">
                              <label className="fs-inline-chk">
                                <input
                                  type="checkbox"
                                  disabled={actual.guardado || actual.descartado}
                                  checked={actual.nuevo_especial}
                                  onChange={(e) => actualizarActual({ nuevo_especial: e.target.checked })}
                                />
                                <span>Contribuyente Especial</span>
                              </label>
                              {actual.nuevo_especial && (
                                <select
                                  className="ld-campo fs-mini-sel"
                                  disabled={actual.guardado || actual.descartado}
                                  value={String(actual.nuevo_pct_iva)}
                                  onChange={(e) => actualizarActual({ nuevo_pct_iva: Number(e.target.value) })}
                                >
                                  <option value="75">Retiene 75% IVA</option>
                                  <option value="100">Retiene 100% IVA</option>
                                </select>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Datos de cabecera de factura */}
                      <div className="fs-ia-grid-3">
                        <label>
                          <span className="fs-lbl">Tipo doc.</span>
                          <select
                            className="ld-campo"
                            disabled={actual.guardado || actual.descartado}
                            value={actual.tipo_documento}
                            onChange={(e) => actualizarActual({ tipo_documento: e.target.value })}
                          >
                            {TIPOS_DOC.map((t) => <option key={t.k} value={t.k}>{t.t}</option>)}
                          </select>
                        </label>
                        <label>
                          <span className="fs-lbl">Fecha emisión</span>
                          <input
                            className="ld-campo"
                            type="date"
                            disabled={actual.guardado || actual.descartado}
                            value={actual.fecha_emision}
                            onChange={(e) => actualizarActual({ fecha_emision: e.target.value })}
                          />
                        </label>
                        <label>
                          <span className="fs-lbl">Período fiscal</span>
                          <input
                            className="ld-campo pn-mono"
                            type="month"
                            disabled={actual.guardado || actual.descartado}
                            value={actual.periodo_fiscal}
                            onChange={(e) => actualizarActual({ periodo_fiscal: e.target.value })}
                          />
                        </label>
                      </div>

                      <div className="fs-ia-grid-3">
                        <label>
                          <span className="fs-lbl">N° Documento</span>
                          <input
                            className="ld-campo pn-mono"
                            disabled={actual.guardado || actual.descartado}
                            placeholder="000013"
                            value={actual.numero_documento}
                            onChange={(e) => actualizarActual({ numero_documento: e.target.value })}
                          />
                        </label>
                        <label>
                          <span className="fs-lbl">N° Control</span>
                          <input
                            className="ld-campo pn-mono"
                            disabled={actual.guardado || actual.descartado}
                            placeholder="00-000013"
                            value={actual.numero_control}
                            onChange={(e) => actualizarActual({ numero_control: e.target.value })}
                          />
                        </label>
                        {actual.clasificacion === 'venta' ? (
                          <label>
                            <span className="fs-lbl">Estado</span>
                            <select
                              className="ld-campo"
                              disabled={actual.guardado || actual.descartado}
                              value={actual.estado}
                              onChange={(e) => actualizarActual({ estado: e.target.value })}
                            >
                              <option value="activa">Activa</option>
                              <option value="anulada">ANULADA (Bs. 0,00)</option>
                            </select>
                          </label>
                        ) : (
                          <label>
                            <span className="fs-lbl">Categoría gasto</span>
                            <select
                              className="ld-campo"
                              disabled={actual.guardado || actual.descartado}
                              value={actual.categoria_gasto}
                              onChange={(e) => actualizarActual({ categoria_gasto: e.target.value })}
                            >
                              {CATEGORIAS_GASTO.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </label>
                        )}
                      </div>

                      {(actual.tipo_documento === 'nota_debito' || actual.tipo_documento === 'nota_credito') && (
                        <label className="fs-ia-bloque">
                          <span className="fs-lbl">N° Factura afectada</span>
                          <input
                            className="ld-campo pn-mono"
                            disabled={actual.guardado || actual.descartado}
                            placeholder="Ej. 000012"
                            value={actual.documento_afectado}
                            onChange={(e) => actualizarActual({ documento_afectado: e.target.value })}
                          />
                        </label>
                      )}

                      {/* Montos con máscara Web Bonding */}
                      {!esAnulada && (
                        <>
                          <div className="fs-ia-grid-3">
                            <div>
                              <span className="fs-lbl">Base imponible</span>
                              <CampoDinero
                                valor={actual.base_imponible}
                                disabled={actual.guardado || actual.descartado}
                                ariaLabel="Base imponible"
                                alCambiar={(v) => actualizarActual({ base_imponible: v })}
                              />
                            </div>
                            <div>
                              <span className="fs-lbl">Monto exento</span>
                              <CampoDinero
                                valor={actual.monto_exento}
                                disabled={actual.guardado || actual.descartado}
                                ariaLabel="Monto exento"
                                alCambiar={(v) => actualizarActual({ monto_exento: v })}
                              />
                            </div>
                            <label>
                              <span className="fs-lbl">% IVA</span>
                              <input
                                className="ld-campo pn-mono"
                                type="number"
                                step="0.01"
                                min="0"
                                max="30"
                                disabled={actual.guardado || actual.descartado}
                                value={actual.porcentaje_iva}
                                onChange={(e) => actualizarActual({ porcentaje_iva: Number(e.target.value) })}
                              />
                            </label>
                          </div>

                          <div className={`fs-total-strip${validacionDoc.valido ? '' : ' is-error'}`}>
                            <div>
                              <span>Total con IVA ({actual.porcentaje_iva}%)</span>
                              <strong>{fmtVes(actual.total_con_iva)}</strong>
                              <small>Base {fmtVes(actual.base_imponible)} + IVA {fmtVes(actual.monto_iva)}{actual.monto_exento > 0 ? ` + Exento ${fmtVes(actual.monto_exento)}` : ''}</small>
                            </div>
                            {actual.clasificacion === 'compra' && (
                              <div className="fs-total-strip__neto">
                                <span>IGTF 3% (opcional)</span>
                                <CampoDinero
                                  valor={actual.igtf_pagado}
                                  disabled={actual.guardado || actual.descartado}
                                  ariaLabel="IGTF pagado"
                                  alCambiar={(v) => actualizarActual({ igtf_pagado: v })}
                                />
                              </div>
                            )}
                          </div>
                        </>
                      )}

                      {actual.clasificacion === 'compra' && (
                        <label className="fs-inline-chk">
                          <input
                            type="checkbox"
                            disabled={actual.guardado || actual.descartado}
                            checked={actual.deducible_islr}
                            onChange={(e) => actualizarActual({ deducible_islr: e.target.checked })}
                          />
                          <span>Gasto deducible de ISLR (rebaja utilidad gravable)</span>
                        </label>
                      )}

                      <label className="fs-ia-bloque">
                        <span className="fs-lbl">{actual.clasificacion === 'venta' ? 'Descripción / Concepto' : 'Concepto del gasto'}</span>
                        <input
                          className="ld-campo"
                          disabled={actual.guardado || actual.descartado}
                          placeholder="Ej. Desarrollo de app móvil · Cuota 2"
                          value={actual.descripcion}
                          onChange={(e) => actualizarActual({ descripcion: e.target.value })}
                        />
                      </label>
                    </>
                  )}

                  {/* ── CAMPOS PARA RETENCIÓN IVA O RETENCIÓN ISLR ── */}
                  {(actual.clasificacion === 'retencion_iva' || actual.clasificacion === 'retencion_islr') && (
                    <>
                      <label className="fs-ia-bloque">
                        <span className="fs-lbl">Factura del Libro de Ventas a la que aplica</span>
                        <select
                          className="ld-campo"
                          disabled={actual.guardado || actual.descartado}
                          value={actual.venta_asociada_id}
                          onChange={(e) => actualizarActual({ venta_asociada_id: e.target.value })}
                        >
                          <option value="">— Selecciona la factura de venta —</option>
                          {ventasCatalogo
                            .filter((v) => v.estado !== 'anulada')
                            .map((v) => (
                              <option key={v.id} value={v.id}>
                                Fac. {v.numero_documento} ({fmtFechaVe(v.fecha_emision)}) · {v.tercero_nombre || v.tercero_rif} · Total {fmtVes(v.total_ventas_con_iva)}
                              </option>
                            ))}
                        </select>
                      </label>

                      {ventaSel && (
                        <div className="fs-ia-venta-match">
                          <div>
                            <small>Factura vinculada ({ventaSel.periodo_fiscal})</small>
                            <b>Fac. {ventaSel.numero_documento} · {ventaSel.tercero_nombre}</b>
                          </div>
                          <div className="fs-ia-venta-match__nums">
                            <span>Base: <b>{fmtVes(ventaSel.base_imponible)}</b></span>
                            <span>IVA 16%: <b>{fmtVes(ventaSel.monto_iva)}</b></span>
                            <span>
                              {actual.clasificacion === 'retencion_iva'
                                ? `IVA ret. actual: ${fmtVes(ventaSel.iva_retenido)}`
                                : `ISLR ret. actual: ${fmtVes(ventaSel.islr_retenido)}`}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="fs-ia-grid-2">
                        <div>
                          <div className="fs-label-bar">
                            <span className="fs-lbl">
                              {actual.clasificacion === 'retencion_iva' ? 'IVA Retenido (Bs.)' : 'ISLR Retenido (Bs.)'}
                            </span>
                            {ventaSel && (
                              <div className="fs-ret-chips">
                                {(actual.clasificacion === 'retencion_iva' ? [75, 100] : [2, 3, 5]).map((pct) => (
                                  <button
                                    key={pct}
                                    type="button"
                                    className="fs-chip-btn"
                                    disabled={actual.guardado || actual.descartado}
                                    onClick={() => {
                                      const baseRef = actual.clasificacion === 'retencion_iva'
                                        ? Number(ventaSel.monto_iva)
                                        : Number(ventaSel.base_imponible);
                                      actualizarActual({ monto_retenido: redondear2(baseRef * (pct / 100)), porcentaje_retencion: pct });
                                    }}
                                  >
                                    {pct}%
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <CampoDinero
                            valor={actual.monto_retenido}
                            disabled={actual.guardado || actual.descartado}
                            ariaLabel="Monto retenido"
                            alCambiar={(v) => actualizarActual({ monto_retenido: v })}
                          />
                        </div>

                        <label>
                          <span className="fs-lbl">
                            {actual.clasificacion === 'retencion_iva' ? 'N° Comprobante Retención IVA' : 'N° Comprobante Retención ISLR'}
                          </span>
                          <input
                            className="ld-campo pn-mono"
                            disabled={actual.guardado || actual.descartado}
                            placeholder={actual.clasificacion === 'retencion_iva' ? '20261200005841' : '0145 / 20261200000731'}
                            value={actual.numero_comprobante}
                            onChange={(e) => actualizarActual({ numero_comprobante: e.target.value })}
                          />
                        </label>
                      </div>

                      {actual.clasificacion === 'retencion_iva' && (
                        <label className="fs-ia-bloque">
                          <span className="fs-lbl">Fecha del comprobante de retención</span>
                          <input
                            className="ld-campo"
                            type="date"
                            disabled={actual.guardado || actual.descartado}
                            value={actual.fecha_comprobante}
                            onChange={(e) => actualizarActual({ fecha_comprobante: e.target.value })}
                          />
                        </label>
                      )}
                    </>
                  )}

                  {actual.errorGuardar && (
                    <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {actual.errorGuardar}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pie del modal */}
        <div className="pn-panel__pie fs-ia-pie">
          <div className="pn-panel__botones">
            {fase === 'revisar' && (
              <button type="button" className="ld-btn" onClick={reiniciar} disabled={guardando}>
                <FiUploadCloud aria-hidden="true" /> Subir otro archivo
              </button>
            )}
            <span className="pn-panel__espacio" />
            {fase === 'revisar' && actual && !actual.guardado && !actual.descartado && (
              <>
                {borradores.length > 1 && (
                  <button type="button" className="ld-btn" onClick={descartarActual} disabled={guardando}>
                    Omitir página
                  </button>
                )}
                <button
                  type="button"
                  className="ld-btn ld-btn--primario"
                  disabled={guardando || !validacionDoc.valido}
                  onClick={() => confirmarUno(idxActivo)}
                >
                  {guardando ? (
                    <><FiRefreshCw aria-hidden="true" className="ld-girando" /> Guardando…</>
                  ) : (
                    <><FiCheck aria-hidden="true" /> Confirmar y cargar</>
                  )}
                </button>
              </>
            )}
            {(fase !== 'revisar' || !actual || actual.guardado || actual.descartado) && (
              <button type="button" className="ld-btn ld-btn--primario" onClick={cerrarModal} disabled={guardando}>
                {guardadosCount > 0 ? 'Listo' : 'Cerrar'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
