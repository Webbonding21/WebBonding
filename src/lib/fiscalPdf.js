// Lector de PDFs y fotos fiscales en el navegador (pdfjs-dist cargado bajo demanda) + cliente de «fiscal-ia».
// Convierte cada página de PDF (digital o escaneado) o foto (JPG/PNG/WebP) a imagen JPEG nítida
// y extrae cualquier capa de texto digital del PDF como apoyo para máxima precisión en Groq Vision.
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

let _pdfjsPromesa = null;
async function cargarPdfJs() {
  if (!_pdfjsPromesa) {
    _pdfjsPromesa = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, workerMod]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      return pdfjs;
    });
  }
  return _pdfjsPromesa;
}

const FISCAL_IA_URL =
  import.meta.env.VITE_FISCAL_IA_URL
  || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/fiscal-ia`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

export const MAX_PAGINAS_LOTE = 6;
const MAX_DIM_PX = 1650;

function cargarImagenDesdeBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen seleccionada.'));
    };
    img.src = url;
  });
}

async function imagenArchivoADataUrl(archivo) {
  const img = await cargarImagenDesdeBlob(archivo);
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  const escala = Math.min(1, MAX_DIM_PX / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * escala));
  const h = Math.max(1, Math.round(h0 * escala));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.86);
}

async function pdfArchivoAPaginas(archivo, limiteRestante, alProgreso) {
  const { getDocument } = await cargarPdfJs();
  const buf = await archivo.arrayBuffer();
  const tarea = getDocument({ data: new Uint8Array(buf) });
  const pdf = await tarea.promise;
  const totalPags = Math.min(pdf.numPages, limiteRestante);
  const paginas = [];

  for (let num = 1; num <= totalPags; num += 1) {
    if (alProgreso) {
      alProgreso(`Leyendo ${archivo.name} (página ${num} de ${totalPags})…`);
    }
    const page = await pdf.getPage(num);

    // 1. Extraer texto digital si el PDF tiene capa de texto (comprobantes digitales, facturas electrónicas)
    let textoPdf = '';
    try {
      const tc = await page.getTextContent();
      textoPdf = tc.items
        .map((it) => (typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    } catch {
      textoPdf = '';
    }

    // 2. Renderizar página a JPEG nítido para visión + vista previa en pantalla
    const vpBase = page.getViewport({ scale: 1 });
    const escala = Math.min(2.2, Math.max(1.2, MAX_DIM_PX / Math.max(vpBase.width, vpBase.height)));
    const vp = page.getViewport({ scale: escala });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const imagen = canvas.toDataURL('image/jpeg', 0.85);

    paginas.push({
      nombre_archivo: archivo.name,
      pagina: num,
      total_paginas_archivo: pdf.numPages,
      imagen,
      texto_pdf: textoPdf,
    });
  }

  return { paginas, omitidas: Math.max(0, pdf.numPages - totalPags) };
}

/**
 * Convierte uno o varios archivos (PDF y/o imágenes) en páginas listas para enviar a fiscal-ia.
 */
export async function prepararArchivosFiscales(archivos, alProgreso) {
  const lista = Array.from(archivos ?? []);
  if (lista.length === 0) throw new Error('Selecciona al menos un archivo PDF o foto.');

  const paginas = [];
  let omitidas = 0;

  for (const archivo of lista) {
    const restante = MAX_PAGINAS_LOTE - paginas.length;
    if (restante <= 0) {
      omitidas += 1;
      continue;
    }

    const nombre = (archivo.name || '').toLowerCase();
    const tipo = (archivo.type || '').toLowerCase();
    const esPdf = tipo === 'application/pdf' || nombre.endsWith('.pdf');
    const esImg = tipo.startsWith('image/') || /\.(jpe?g|png|webp)$/.test(nombre);

    if (esPdf) {
      const r = await pdfArchivoAPaginas(archivo, restante, alProgreso);
      paginas.push(...r.paginas);
      omitidas += r.omitidas;
    } else if (esImg) {
      if (alProgreso) alProgreso(`Preparando imagen ${archivo.name}…`);
      const imagen = await imagenArchivoADataUrl(archivo);
      paginas.push({
        nombre_archivo: archivo.name,
        pagina: 1,
        total_paginas_archivo: 1,
        imagen,
        texto_pdf: '',
      });
    } else {
      throw new Error(`Formato no compatible (${archivo.name}). Sube archivos PDF o fotos JPG/PNG/WebP.`);
    }
  }

  if (paginas.length === 0) {
    throw new Error('No se encontraron páginas válidas en los archivos seleccionados.');
  }
  return { paginas, omitidas };
}

/**
 * Envía las páginas procesadas a la Edge Function «fiscal-ia» para clasificación y extracción SENIAT.
 */
export async function analizarDocumentosFiscalesConIA(paginas) {
  if (DEMO) {
    return {
      ok: true,
      modelo: 'demo-vision',
      empresa: { razon_social: 'WEB BONDING, C.A.', rif: 'J-50804362-6', alicuota_iva_general: 16, tasa_bcv_referencia: 948.46 },
      ventas_catalogo: [],
      documentos: paginas.map((p, idx) => ({
        ok: true,
        origen_archivo: p.nombre_archivo,
        origen_pagina: p.pagina,
        clasificacion: idx % 2 === 0 ? 'venta' : 'compra',
        confianza: 'alta',
        tipo_documento: 'factura',
        estado: 'activa',
        fecha_emision: new Date().toISOString().slice(0, 10),
        periodo_fiscal: new Date().toISOString().slice(0, 7),
        numero_documento: idx % 2 === 0 ? '000013' : '000918',
        numero_control: idx % 2 === 0 ? '00-000013' : '00-000918',
        documento_afectado: '',
        base_imponible: 100000,
        monto_exento: 0,
        porcentaje_iva: 16,
        monto_iva: 16000,
        total_con_iva: 116000,
        igtf_pagado: 0,
        numero_comprobante: '',
        fecha_comprobante: '',
        porcentaje_retencion: 0,
        monto_retenido: 0,
        categoria_gasto: 'Equipos y Tecnología',
        descripcion: 'Documento fiscal de prueba (modo demo)',
        contraparte: {
          tercero_id: null,
          existente: false,
          rif: 'J-50238792-7',
          nombre_razon_social: 'CLIENTE DEMO, C.A.',
          direccion_fiscal: '',
          telefono: '',
          es_contribuyente_especial: false,
          porcentaje_retencion_iva: 0,
          porcentaje_retencion_islr: 0,
        },
        venta_asociada: null,
        duplicado_existente: null,
        alertas: ['Modo demo activo: datos simulados.'],
      })),
    };
  }

  const { data } = await supabaseR4.auth.getSession();
  const jwt = data.session?.access_token ?? '';

  let r;
  try {
    r = await fetch(FISCAL_IA_URL, {
      method: 'POST',
      headers: {
        apikey: ANON,
        authorization: `Bearer ${jwt}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        paginas: paginas.map((p) => ({
          imagen: p.imagen,
          texto_pdf: p.texto_pdf || '',
          nombre_archivo: p.nombre_archivo,
          pagina: p.pagina,
        })),
      }),
    });
  } catch {
    throw new Error('No hay conexión con el servidor de IA fiscal. Revisa tu internet e intenta de nuevo.');
  }

  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(j.error || `Error al analizar el documento con IA (${r.status}).`);
  }
  return j;
}
