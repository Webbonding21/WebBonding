// src/lib/grabadorVoz.js
// Grabador de voz profesional 100 % navegador → WAV PCM 16 kHz mono (la frecuencia nativa exacta de Whisper).
// Ventajas frente a MediaRecorder:
//   · Evita por completo el bug de Chrome macOS con audio/mp4 fragmentado y las diferencias de Safari iOS.
//   · Nunca corta la última palabra al pulsar Detener.
//   · Aplica normalización suave de ganancia (voz lejana suena nítida) y recorte de silencio inicial/final.
//   · Entrega nivel de audio y barras de onda en tiempo real para saber al instante que el micrófono escucha.

const TARGET_RATE = 16000;
const STORAGE_MIC_KEY = 'wb_notas_mic_id';

export async function listarMicrofonos() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const lista = await navigator.mediaDevices.enumerateDevices();
    return lista
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Micrófono ${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

export function micGuardado() {
  try { return localStorage.getItem(STORAGE_MIC_KEY) || ''; } catch { return ''; }
}

export function guardarMic(deviceId) {
  try {
    if (deviceId) localStorage.setItem(STORAGE_MIC_KEY, deviceId);
    else localStorage.removeItem(STORAGE_MIC_KEY);
  } catch { /* sin storage */ }
}

function unirChunks(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function remuestrearLineal(datos, rateOrigen, rateDestino) {
  if (!datos.length) return new Float32Array(0);
  if (rateOrigen === rateDestino) return datos;
  const ratio = rateOrigen / rateDestino;
  const largo = Math.max(1, Math.round(datos.length / ratio));
  const out = new Float32Array(largo);
  for (let i = 0; i < largo; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = datos[idx] ?? 0;
    const b = datos[Math.min(idx + 1, datos.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function recortarYNormalizar(muestras, sampleRate) {
  if (!muestras.length) return { datos: muestras, pico: 0 };

  let pico = 0;
  for (let i = 0; i < muestras.length; i++) {
    const v = Math.abs(muestras[i]);
    if (v > pico) pico = v;
  }
  if (pico < 0.002) return { datos: muestras, pico };

  // Recortar silencio muerto en los extremos (con 220 ms de respiro) para evitar alucinaciones de Whisper
  const umbral = Math.max(0.004, pico * 0.035);
  const pad = Math.round(sampleRate * 0.22);
  let ini = 0;
  while (ini < muestras.length && Math.abs(muestras[ini]) < umbral) ini++;
  let fin = muestras.length - 1;
  while (fin > ini && Math.abs(muestras[fin]) < umbral) fin--;

  const desde = Math.max(0, ini - pad);
  const hasta = Math.min(muestras.length, fin + pad);
  const recorte = muestras.subarray(desde, hasta);

  // Normalizar ganancia suavemente hacia -3 dBFS (~0.70) sin pasar de 10x para no levantar ruido de fondo
  const objetivo = 0.72;
  const ganancia = pico < objetivo ? Math.min(objetivo / pico, 10) : (pico > 0.98 ? 0.95 / pico : 1);
  if (Math.abs(ganancia - 1) < 0.04) return { datos: recorte, pico };

  const norm = new Float32Array(recorte.length);
  for (let i = 0; i < recorte.length; i++) {
    const s = recorte[i] * ganancia;
    norm[i] = s > 1 ? 1 : s < -1 ? -1 : s;
  }
  return { datos: norm, pico };
}

function codificarWav16Bit(muestras, sampleRate) {
  const bytesDatos = muestras.length * 2;
  const buf = new ArrayBuffer(44 + bytesDatos);
  const view = new DataView(buf);

  const escribirTxt = (off, txt) => {
    for (let i = 0; i < txt.length; i++) view.setUint8(off + i, txt.charCodeAt(i));
  };

  escribirTxt(0, 'RIFF');
  view.setUint32(4, 36 + bytesDatos, true);
  escribirTxt(8, 'WAVE');
  escribirTxt(12, 'fmt ');
  view.setUint32(16, 16, true); // tamaño subchunk PCM
  view.setUint16(20, 1, true); // formato 1 = PCM lineal
  view.setUint16(22, 1, true); // 1 canal (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byteRate = sampleRate * 1 * 16/8
  view.setUint16(32, 2, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample
  escribirTxt(36, 'data');
  view.setUint32(40, bytesDatos, true);

  let pos = 44;
  for (let i = 0; i < muestras.length; i++, pos += 2) {
    const s = Math.max(-1, Math.min(1, muestras[i]));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function crearGrabadorVoz({ deviceId = '', onNivel } = {}) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Tu navegador no permite usar el micrófono aquí. Puedes usar «Subir audio».');
  }

  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
  };

  const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Tu navegador no soporta captura de audio avanzada. Usa «Subir audio».');
  }

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;

  // ScriptProcessorNode (4096 muestras) funciona de forma idéntica en Chrome Mac, Safari iOS/macOS y Android PWA
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silencio = ctx.createGain();
  silencio.gain.value = 0;

  const chunks = [];
  let pausado = false;
  let activo = true;
  let picoGlobal = 0;

  processor.onaudioprocess = (ev) => {
    if (!activo || pausado) return;
    const canal = ev.inputBuffer.getChannelData(0);
    const copia = new Float32Array(canal.length);
    copia.set(canal);
    chunks.push(copia);
    for (let i = 0; i < copia.length; i += 16) {
      const a = Math.abs(copia[i]);
      if (a > picoGlobal) picoGlobal = a;
    }
  };

  source.connect(analyser);
  analyser.connect(processor);
  processor.connect(silencio);
  silencio.connect(ctx.destination);

  // Bucle suave de visualización de barras de voz (18 barras en tiempo real)
  const bins = new Uint8Array(analyser.frequencyBinCount);
  let rafId = null;
  let ultimoEmit = 0;
  const loop = (ts) => {
    if (!activo) return;
    if (onNivel && ts - ultimoEmit >= 55) {
      ultimoEmit = ts;
      if (pausado) {
        onNivel({ barras: new Array(18).fill(0.08), rms: 0, picoGlobal });
      } else {
        analyser.getByteFrequencyData(bins);
        const barras = [];
        let suma = 0;
        const paso = Math.max(1, Math.floor((bins.length * 0.65) / 18));
        for (let i = 0; i < 18; i++) {
          let v = 0;
          for (let j = 0; j < paso; j++) v += bins[i * paso + j] || 0;
          const norm = Math.min(1, (v / paso) / 170);
          barras.push(Math.max(0.08, norm));
          suma += norm;
        }
        onNivel({ barras, rms: suma / 18, picoGlobal });
      }
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);

  const cerrarRecursos = async () => {
    activo = false;
    if (rafId) cancelAnimationFrame(rafId);
    try { processor.disconnect(); } catch { /* noop */ }
    try { analyser.disconnect(); } catch { /* noop */ }
    try { source.disconnect(); } catch { /* noop */ }
    try { silencio.disconnect(); } catch { /* noop */ }
    stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
    try { await ctx.close(); } catch { /* noop */ }
  };

  return {
    etiquetaMicrofono: stream.getAudioTracks()[0]?.label || 'Micrófono del sistema',
    pausar() { pausado = true; },
    reanudar() { pausado = false; },
    estaPausado() { return pausado; },
    async cancelar() {
      await cerrarRecursos();
      chunks.length = 0;
    },
    async detener() {
      const sampleRateOrigen = ctx.sampleRate || 48000;
      await cerrarRecursos();
      const bruto = unirChunks(chunks);
      chunks.length = 0;

      const remuestreado = remuestrearLineal(bruto, sampleRateOrigen, TARGET_RATE);
      const { datos, pico } = recortarYNormalizar(remuestreado, TARGET_RATE);
      const duracionSeg = datos.length / TARGET_RATE;

      if (duracionSeg < 0.45) {
        throw new Error('La grabación fue demasiado corta. Habla al menos 1 segundo.');
      }
      if (pico < 0.003) {
        throw new Error('No se escuchó audio en el micrófono seleccionado. Cambia el micrófono arriba o sube su volumen.');
      }

      const blob = codificarWav16Bit(datos, TARGET_RATE);
      const url = URL.createObjectURL(blob);
      return {
        blob,
        url,
        nombreArchivo: `dictado-${Date.now()}.wav`,
        duracionSeg,
        nivelPico: pico,
      };
    },
  };
}
