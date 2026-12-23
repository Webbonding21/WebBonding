// PWA, Service Worker y Notificaciones Web Push (VAPID) + Bandeja in-app para webbonding.net/admin.
import { supabaseR4 } from '../components/r4/r4Api';
import { DEMO } from '../data/portafolio';

const NOTI_URL = import.meta.env.VITE_NOTI_URL || `${import.meta.env.VITE_R4_SUPABASE_URL}/functions/v1/notificaciones`;
const ANON = import.meta.env.VITE_R4_SUPABASE_ANON_KEY;

export const esStandalone = () => typeof window !== 'undefined'
  && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone === true);

export const esIOS = () => typeof navigator !== 'undefined'
  && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export const soportaPush = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let _registroSW = null;
export async function registrarSW() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (_registroSW) return _registroSW;
  try {
    _registroSW = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return _registroSW;
  } catch {
    return null;
  }
}

function base64UrlAUint8(base64Url) {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const b64 = (base64Url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function arrayBufferABase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function obtenerEstadoPush() {
  if (!soportaPush()) {
    return { soportado: false, permiso: 'unsupported', suscrito: false, necesitaInstalarIOS: esIOS() && !esStandalone() };
  }
  const permiso = Notification.permission;
  const reg = await registrarSW();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  return { soportado: true, permiso, suscrito: Boolean(sub), necesitaInstalarIOS: false };
}

async function suscribirYGuardarPush() {
  const reg = await registrarSW();
  if (!reg) throw new Error('No se pudo registrar el Service Worker.');
  await navigator.serviceWorker.ready;

  // Pedir clave pública VAPID a la Edge Function
  const r = await fetch(`${NOTI_URL}?accion=clave_publica`, { headers: { apikey: ANON } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.clave_publica) throw new Error('Falta configurar la clave VAPID en Supabase.');

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlAUint8(j.clave_publica),
    });
  }

  const p256dh = arrayBufferABase64Url(sub.getKey('p256dh'));
  const auth = arrayBufferABase64Url(sub.getKey('auth'));
  const dispositivo = `${navigator.platform || 'Web'} · ${(navigator.userAgent || '').slice(0, 80)}`;
  if (!DEMO) {
    const { error } = await supabaseR4.rpc('guardar_push_suscripcion', {
      p_endpoint: sub.endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_dispositivo: dispositivo,
    });
    if (error) throw error;
  }
  return { ok: true };
}

export async function asegurarSuscripcionPush() {
  if (!soportaPush() || Notification.permission !== 'granted') return { ok: false };
  try {
    return await suscribirYGuardarPush();
  } catch {
    return { ok: false };
  }
}

export async function activarPush() {
  if (!soportaPush()) {
    if (esIOS() && !esStandalone()) {
      throw new Error('En iPhone primero instala el panel: toca Compartir → «Añadir a pantalla de inicio» y ábrelo desde el ícono.');
    }
    throw new Error('Este navegador no soporta notificaciones Push.');
  }
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') {
    throw new Error('Permiso de notificaciones denegado. Actívalo en los ajustes del navegador para webbonding.net.');
  }
  return suscribirYGuardarPush();
}

export async function desactivarPush() {
  const reg = await registrarSW();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  if (sub) {
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    if (!DEMO) {
      await supabaseR4.rpc('quitar_push_suscripcion', { p_endpoint: endpoint }).catch(() => {});
    }
  }
  return { ok: true };
}

export async function enviarPushPrueba() {
  if (DEMO) return { ok: true, enviados: 1 };
  const { data } = await supabaseR4.auth.getSession();
  const token = data.session?.access_token ?? '';
  const r = await fetch(NOTI_URL, {
    method: 'POST',
    headers: { apikey: ANON, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ accion: 'probar' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

export async function enviarResumenPendientesPush() {
  if (DEMO) return { ok: true, notificaciones: 1, enviados: 1 };
  const { data } = await supabaseR4.auth.getSession();
  const token = data.session?.access_token ?? '';
  const r = await fetch(NOTI_URL, {
    method: 'POST',
    headers: { apikey: ANON, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ accion: 'recordar_pendientes' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

// ── Bandeja in-app (campana) ────────────────────────────────────────────────────────────────────────────────
let DEMO_NOTIS = [
  { id: 'n1', tipo: 'tarea_asignada', titulo: 'Nueva tarea asignada', cuerpo: '[ViaGO] Entregar 1.º avance App Dueño y Chofer', ruta: '/admin/tareas', leida_en: null, created_at: new Date().toISOString() },
  { id: 'n2', tipo: 'pago_recordatorio', titulo: 'Recordatorio de pagos de contratos', cuerpo: '1 listo para cobrar · 1 avance por entregar', ruta: '/admin/contratos', leida_en: null, created_at: new Date(Date.now() - 3600000).toISOString() },
];

export async function listarNotificaciones(limite = 30) {
  if (DEMO) {
    return { no_leidas: DEMO_NOTIS.filter((n) => !n.leida_en).length, items: DEMO_NOTIS.slice(0, limite) };
  }
  const { data, error } = await supabaseR4.rpc('mis_notificaciones', { p_limite: limite });
  if (error) return { no_leidas: 0, items: [] };
  return data ?? { no_leidas: 0, items: [] };
}

export async function marcarNotificacionesLeidas(id = null) {
  if (DEMO) {
    const ahora = new Date().toISOString();
    DEMO_NOTIS = DEMO_NOTIS.map((n) => (!id || n.id === id ? { ...n, leida_en: n.leida_en ?? ahora } : n));
    return;
  }
  const { error } = await supabaseR4.rpc('marcar_notificaciones_leidas', { p_id: id });
  if (error) throw error;
}
