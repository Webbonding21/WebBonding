// src/lib/equipo.js
// El equipo de Web Bonding entra con su usuario de Supabase (proyecto r4-cuentas), el mismo en /r4apertura, /leads
// y el cotizador del equipo. El rol está en public.perfiles: 'admin' y 'ventas' ven los leads, la guía de ventas y el
// cotizador del equipo; 'lectura' solo mira el panel de R4. Quien manda es la base (supabase/leads.sql): aquí el rol
// solo sirve para mostrar u ocultar.
import { supabaseR4 } from '../components/r4/r4Api';

export const ROLES_VENTAS = ['admin', 'ventas'];

const SECS_BASE = {
  admin: ['inicio', 'tareas', 'portafolio', 'apps', 'proyectos', 'planes', 'servicios', 'preguntas', 'cifras', 'palabras', 'pilares', 'pasos', 'leads', 'catalogo', 'contratos', 'cotizador', 'equipo', 'r4'],
  ventas: ['inicio', 'tareas', 'leads', 'cotizador', 'r4'],
  lectura: ['inicio', 'tareas', 'r4'],
};

export async function rolDe(sesion) {
  if (!sesion) return null;
  const { data } = await supabaseR4.from('perfiles').select('rol').eq('id', sesion.user.id).maybeSingle();
  return data?.rol ?? 'lectura';
}

// Trae el rol, nombre visible, color y lista exacta de secciones permitidas desde web_bonding.roles (public.mi_acceso)
export async function accesoDe(sesion) {
  if (!sesion) return null;
  const { data, error } = await supabaseR4.rpc('mi_acceso');
  if (!error && data?.rol) {
    return {
      rol: data.rol,
      rol_nombre: data.rol_nombre ?? data.rol,
      rol_color: data.rol_color ?? '#2E37FF',
      nombre: data.nombre ?? null,
      secciones: Array.isArray(data.secciones) ? data.secciones : (SECS_BASE[data.rol] ?? ['inicio', 'tareas']),
    };
  }
  const rol = await rolDe(sesion).catch(() => 'lectura');
  return {
    rol,
    rol_nombre: rol === 'admin' ? 'Administrador' : rol === 'ventas' ? 'Ventas' : 'Solo lectura',
    rol_color: rol === 'admin' ? '#2E37FF' : rol === 'ventas' ? '#15803D' : '#6B7280',
    nombre: null,
    secciones: SECS_BASE[rol] ?? ['inicio', 'tareas'],
  };
}

// los mensajes de Supabase, en palabras del equipo
export const traducir = (err) => ({
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'Signups not allowed for otp': 'Ese correo no tiene acceso.',
  'Email not confirmed': 'Ese correo todavía no está confirmado.',
  'New password should be different from the old password.': 'La nueva contraseña tiene que ser distinta de la anterior.',
}[err.message] ?? (/rate limit/i.test(err.message) ? 'Ya se enviaron varios enlaces. Espera unos minutos y vuelve a intentar.'
  : /fetch|network/i.test(err.message) ? 'No hay conexión con la base de datos.'
    : /password/i.test(err.message) ? 'Esa contraseña es muy débil: usa al menos 8 caracteres, con letras y números.'
      : err.message));
