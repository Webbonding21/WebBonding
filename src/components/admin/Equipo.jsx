/* eslint-disable react/prop-types */
// /admin/equipo: gestión completa de usuarios del panel y tipos de usuario (roles dinámicos con permisos por sección).
// El administrador puede crear tipos de usuario nuevos (ej. Desarrollo, Diseño, Marketing), elegir exactamente qué
// secciones de /admin puede usar cada tipo, crear nuevos usuarios directamente desde aquí y asignarles nombre y tipo.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle, FiCheck, FiEdit2, FiPlus, FiRefreshCw, FiShield, FiTrash2, FiUserPlus, FiX,
} from 'react-icons/fi';
import { cambiarRol, listarEquipo, mensajeDeError } from './datos';
import { GRUPOS, SECCIONES } from './secciones';
import {
  actualizarNombrePerfil, borrarRol, crearUsuarioPanel, eliminarUsuarioPanel, guardarRol, listarRoles,
} from '../../lib/tareas';

const fecha = (iso) => (iso ? new Date(iso).toLocaleDateString('es-VE', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Nunca');
const COLORES_ROL = ['#2E37FF', '#15803D', '#D97706', '#E11D48', '#7C3AED', '#0891B2', '#6B7280'];
const slugCodigo = (txt) => String(txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32);
const iniciales = (nombre, correo) => {
  const base = String(nombre || correo || '?').trim();
  const partes = base.split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
  return base.slice(0, 2).toUpperCase();
};

const TODAS_SECS = SECCIONES.map((s) => s.id);
const MAPA_SECS = Object.fromEntries(SECCIONES.map((s) => [s.id, s]));

export default function Equipo({ yo, alCambiarRoles }) {
  const [usuarios, setUsuarios] = useState(null);
  const [roles, setRoles] = useState([]);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [cargando, setCargando] = useState(false);

  // crear usuario nuevo
  const [nuevoUsr, setNuevoUsr] = useState(null); // null | { nombre, correo, clave, rol }
  const [creandoUsr, setCreandoUsr] = useState(false);

  // editar nombre de un usuario
  const [editNombre, setEditNombre] = useState(null); // null | { id, nombre }

  // crear / editar tipo de usuario (rol)
  const [editRol, setEditRol] = useState(null); // null | { nuevo, codigo, nombre, descripcion, color, secciones, sistema }
  const [guardandoRol, setGuardandoRol] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [u, r] = await Promise.all([listarEquipo(), listarRoles()]);
      setUsuarios(u);
      setRoles(r);
      setError('');
    } catch (err) {
      setError(mensajeDeError(err));
      setUsuarios((prev) => prev ?? []);
    }
    setCargando(false);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const mapaRoles = useMemo(() => Object.fromEntries(roles.map((r) => [r.codigo, r])), [roles]);

  const gruposPermisos = useMemo(() => ([
    { id: 'operacion', nombre: 'Operación', items: SECCIONES.filter((s) => s.id === 'inicio' || s.id === 'tareas') },
    ...GRUPOS.map((g) => ({
      id: g.id,
      nombre: g.nombre,
      items: SECCIONES.filter((s) => s.grupo === g.id && s.id !== 'tareas'),
    })).filter((g) => g.items.length > 0),
  ]), []);

  // ── Acciones sobre usuarios ───────────────────────────────────────────────────────────────────────────────
  const cambiarTipoUsuario = async (u, rol) => {
    setAviso(''); setError('');
    setUsuarios((l) => l.map((x) => (x.id === u.id ? { ...x, rol, rol_nombre: mapaRoles[rol]?.nombre ?? rol, rol_color: mapaRoles[rol]?.color ?? '#6B7280' } : x)));
    try {
      await cambiarRol(u.id, rol);
      setAviso(`${u.nombre || u.correo} ahora tiene el tipo «${mapaRoles[rol]?.nombre ?? rol}».`);
      await cargar();
    } catch (err) { setError(mensajeDeError(err)); cargar(); }
  };

  const guardarNombre = async (e) => {
    e.preventDefault();
    if (!editNombre) return;
    setError(''); setAviso('');
    try {
      await actualizarNombrePerfil(editNombre.id, editNombre.nombre);
      setEditNombre(null);
      setAviso('Nombre actualizado.');
      await cargar();
    } catch (err) { setError(mensajeDeError(err)); }
  };

  const submitNuevoUsuario = async (e) => {
    e.preventDefault();
    if (!nuevoUsr) return;
    setCreandoUsr(true); setError(''); setAviso('');
    try {
      await crearUsuarioPanel(nuevoUsr);
      setNuevoUsr(null);
      setAviso(`Usuario ${nuevoUsr.correo} creado con tipo «${mapaRoles[nuevoUsr.rol]?.nombre ?? nuevoUsr.rol}». Ya puede entrar en webbonding.net/admin.`);
      await cargar();
    } catch (err) { setError(mensajeDeError(err)); }
    setCreandoUsr(false);
  };

  const borrarUsuario = async (u) => {
    if (!window.confirm(`¿Eliminar el acceso de ${u.nombre ? `${u.nombre} (${u.correo})` : u.correo}? Ya no podrá entrar al panel.`)) return;
    setError(''); setAviso('');
    try {
      await eliminarUsuarioPanel(u.id);
      setAviso(`Se eliminó el acceso de ${u.correo}.`);
      await cargar();
    } catch (err) { setError(mensajeDeError(err)); }
  };

  // ── Acciones sobre tipos de usuario (roles) ───────────────────────────────────────────────────────────────
  const abrirNuevoRol = () => {
    setError('');
    setEditRol({
      nuevo: true,
      codigo: '',
      nombre: '',
      descripcion: '',
      color: '#7C3AED',
      secciones: ['inicio', 'tareas'],
      sistema: false,
    });
  };

  const abrirEditarRol = (r) => {
    setError('');
    setEditRol({
      nuevo: false,
      codigo: r.codigo,
      nombre: r.nombre,
      descripcion: r.descripcion ?? '',
      color: r.color || '#2E37FF',
      secciones: [...(r.secciones ?? ['inicio'])],
      sistema: Boolean(r.sistema),
    });
  };

  const toggleSec = (secId) => {
    if (secId === 'inicio' || editRol?.codigo === 'admin') return;
    setEditRol((r) => {
      if (!r) return r;
      const tiene = r.secciones.includes(secId);
      return { ...r, secciones: tiene ? r.secciones.filter((x) => x !== secId) : [...r.secciones, secId] };
    });
  };

  const submitRol = async (e) => {
    e.preventDefault();
    if (!editRol) return;
    const cod = editRol.nuevo ? slugCodigo(editRol.codigo || editRol.nombre) : editRol.codigo;
    if (!cod || cod.length < 2) { setError('Escribe un nombre válido para el tipo de usuario.'); return; }
    setGuardandoRol(true); setError(''); setAviso('');
    try {
      await guardarRol({
        codigo: cod,
        nombre: editRol.nombre.trim(),
        descripcion: editRol.descripcion.trim(),
        color: editRol.color,
        secciones: editRol.secciones,
      });
      setEditRol(null);
      setAviso(editRol.nuevo ? `Tipo de usuario «${editRol.nombre.trim()}» creado.` : `Tipo de usuario «${editRol.nombre.trim()}» actualizado.`);
      await cargar();
      if (alCambiarRoles) alCambiarRoles();
    } catch (err) { setError(mensajeDeError(err)); }
    setGuardandoRol(false);
  };

  const eliminarRol = async (r) => {
    if (!window.confirm(`¿Eliminar el tipo de usuario «${r.nombre}»?`)) return;
    setError(''); setAviso('');
    try {
      await borrarRol(r.codigo);
      setAviso(`Tipo de usuario «${r.nombre}» eliminado.`);
      await cargar();
      if (alCambiarRoles) alCambiarRoles();
    } catch (err) { setError(mensajeDeError(err)); }
  };

  return (
    <div className="pn-equipo">
      <div className="pn-cab">
        <div>
          <h1>Usuarios y tipos de acceso</h1>
          <p>Crea usuarios del equipo, define tipos de usuario personalizados (ej. Desarrollo, Diseño, Marketing) y decide qué secciones del panel ve cada uno.</p>
        </div>
        <div className="pn-cab__acc">
          <button type="button" className="pn-ico" onClick={cargar} aria-label="Actualizar" title="Actualizar" disabled={cargando}>
            <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
          </button>
          <button type="button" className="ld-btn" onClick={abrirNuevoRol}>
            <FiShield aria-hidden="true" /> Nuevo tipo
          </button>
          <button type="button" className="ld-btn ld-btn--primario"
            onClick={() => { setError(''); setNuevoUsr({ nombre: '', correo: '', clave: '', rol: roles.find((r) => r.codigo !== 'admin')?.codigo ?? 'ventas' }); }}>
            <FiUserPlus aria-hidden="true" /> Nuevo usuario
          </button>
        </div>
      </div>

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {aviso && <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {aviso}</p>}

      {/* Formulario inline para crear un nuevo usuario directamente desde el panel */}
      {nuevoUsr && (
        <form className="pn-bloque pn-eq-form" onSubmit={submitNuevoUsuario}>
          <div className="pn-bloque__cab">
            <h2>Crear usuario del panel</h2>
            <button type="button" className="pn-ico pn-ico--chico" aria-label="Cerrar" onClick={() => setNuevoUsr(null)}><FiX aria-hidden="true" /></button>
          </div>
          <div className="pn-eq-grid">
            <label className="pn-eq-campo">
              <span>Nombre visible <em>(sale en el tablero de tareas)</em></span>
              <input className="ld-campo" required maxLength={100} placeholder="Ej. Roikel, Génesis, Ana…"
                value={nuevoUsr.nombre} onChange={(e) => setNuevoUsr((x) => ({ ...x, nombre: e.target.value }))} />
            </label>
            <label className="pn-eq-campo">
              <span>Correo de acceso</span>
              <input className="ld-campo" type="email" required placeholder="persona@webbonding.net"
                value={nuevoUsr.correo} onChange={(e) => setNuevoUsr((x) => ({ ...x, correo: e.target.value }))} />
            </label>
            <label className="pn-eq-campo">
              <span>Contraseña inicial <em>(mín. 8 caracteres)</em></span>
              <input className="ld-campo" type="text" required minLength={8} placeholder="Ej. WebBonding2026*"
                value={nuevoUsr.clave} onChange={(e) => setNuevoUsr((x) => ({ ...x, clave: e.target.value }))} />
            </label>
            <label className="pn-eq-campo">
              <span>Tipo de usuario</span>
              <select className="ld-campo" value={nuevoUsr.rol} onChange={(e) => setNuevoUsr((x) => ({ ...x, rol: e.target.value }))}>
                {roles.map((r) => <option key={r.codigo} value={r.codigo}>{r.nombre}</option>)}
              </select>
            </label>
          </div>
          <div className="pn-eq-pie">
            <button type="button" className="ld-btn" onClick={() => setNuevoUsr(null)} disabled={creandoUsr}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={creandoUsr}>
              <FiUserPlus aria-hidden="true" /> {creandoUsr ? 'Creando…' : 'Crear usuario'}
            </button>
          </div>
        </form>
      )}

      {/* Lista de usuarios */}
      <section className="pn-eq-sec">
        <h2 className="pn-eq-sub">Usuarios del equipo</h2>
        {usuarios === null ? <p className="pn-nota">Cargando…</p> : (
          <ul className="pn-usuarios">
            {usuarios.map((u) => {
              const editandoNombre = editNombre?.id === u.id;
              const rolObj = mapaRoles[u.rol];
              return (
                <li key={u.id}>
                  <div className="pn-usuarios__izq">
                    <span className="pn-usuarios__av" style={{ background: rolObj?.color || '#2E37FF' }}>
                      {iniciales(u.nombre, u.correo)}
                    </span>
                    <span className="pn-usuarios__quien">
                      {editandoNombre ? (
                        <form className="pn-usuarios__ednom" onSubmit={guardarNombre}>
                          <input className="ld-campo" autoFocus maxLength={100} placeholder="Nombre visible"
                            value={editNombre.nombre} onChange={(e) => setEditNombre((x) => ({ ...x, nombre: e.target.value }))} />
                          <button type="submit" className="ld-btn ld-btn--primario">Guardar</button>
                          <button type="button" className="pn-ico pn-ico--chico" onClick={() => setEditNombre(null)} aria-label="Cancelar"><FiX aria-hidden="true" /></button>
                        </form>
                      ) : (
                        <b>
                          {u.nombre || u.correo}
                          {u.id === yo && <i>Tú</i>}
                          <button type="button" className="pn-usuarios__lapiz" title="Cambiar nombre visible" aria-label={`Cambiar nombre de ${u.correo}`}
                            onClick={() => setEditNombre({ id: u.id, nombre: u.nombre ?? '' })}>
                            <FiEdit2 aria-hidden="true" />
                          </button>
                        </b>
                      )}
                      <span>
                        {u.nombre ? `${u.correo} · ` : ''}Desde el {fecha(u.creado)} · último acceso: {fecha(u.ultimo_acceso)}
                      </span>
                    </span>
                  </div>
                  <div className="pn-usuarios__der">
                    <select className="ld-campo" value={u.rol} disabled={u.id === yo} onChange={(e) => cambiarTipoUsuario(u, e.target.value)}
                      aria-label={`Tipo de usuario de ${u.correo}`} title={u.id === yo ? 'Tu propio tipo no se cambia desde aquí' : ''}>
                      {roles.map((r) => <option key={r.codigo} value={r.codigo}>{r.nombre}</option>)}
                    </select>
                    {u.id !== yo && (
                      <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" title="Eliminar acceso"
                        aria-label={`Eliminar acceso de ${u.correo}`} onClick={() => borrarUsuario(u)}>
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Tipos de usuario (roles dinámicos) */}
      <section className="pn-eq-sec">
        <div className="pn-eq-cab">
          <div>
            <h2 className="pn-eq-sub">Tipos de usuario (roles y permisos)</h2>
            <p className="pn-nota pn-nota--arriba">Cada tipo controla exactamente qué secciones del panel aparecen y qué datos autoriza la base de datos.</p>
          </div>
          <button type="button" className="ld-btn" onClick={abrirNuevoRol}>
            <FiPlus aria-hidden="true" /> Crear tipo de usuario
          </button>
        </div>

        <div className="pn-roles-grid">
          {roles.map((r) => (
            <article key={r.codigo} className="pn-rol-card">
              <div className="pn-rol-card__cab">
                <span className="pn-rol-card__dot" style={{ background: r.color || '#2E37FF' }} aria-hidden="true" />
                <div className="pn-rol-card__tit">
                  <b>{r.nombre}</b>
                  <code>{r.codigo}</code>
                  {r.sistema && <span className="pn-rol-card__base">Base</span>}
                </div>
                <div className="pn-rol-card__acc">
                  <button type="button" className="pn-ico pn-ico--chico" title="Editar permisos"
                    aria-label={`Editar tipo ${r.nombre}`} onClick={() => abrirEditarRol(r)}>
                    <FiEdit2 aria-hidden="true" />
                  </button>
                  {!r.sistema && (
                    <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" title="Eliminar tipo"
                      aria-label={`Eliminar tipo ${r.nombre}`} onClick={() => eliminarRol(r)}>
                      <FiTrash2 aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              {r.descripcion && <p className="pn-rol-card__desc">{r.descripcion}</p>}
              <div className="pn-rol-card__secs">
                {(r.secciones ?? []).map((secId) => (
                  <span key={secId} className="pn-rol-chip">{MAPA_SECS[secId]?.nombre ?? secId}</span>
                ))}
              </div>
              <p className="pn-rol-card__pie">
                {Number(r.usuarios ?? 0)} {Number(r.usuarios ?? 0) === 1 ? 'usuario asignado' : 'usuarios asignados'}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Drawer lateral para crear / editar tipo de usuario */}
      {editRol && (
        <div className="pn-panel-fondo" onClick={() => setEditRol(null)} role="presentation">
          <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={submitRol}>
            <div className="pn-panel__cab">
              <div>
                <span>{editRol.nuevo ? 'Nuevo tipo de usuario' : `Editar tipo · ${editRol.codigo}`}</span>
                <h2>{editRol.nombre.trim() || 'Tipo de usuario'}</h2>
              </div>
              <button type="button" className="pn-ico" onClick={() => setEditRol(null)} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
            </div>

            <div className="pn-panel__cuerpo">
              <div className="pn-campos" style={{ marginTop: 0 }}>
                <label className="pn-campo pn-campo--medio">
                  <span className="pn-campo__nombre">Nombre</span>
                  <input className="ld-campo" required maxLength={60} placeholder="Ej. Diseño, Desarrollo, Marketing"
                    value={editRol.nombre}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditRol((x) => ({
                        ...x,
                        nombre: val,
                        codigo: x.nuevo ? slugCodigo(val) : x.codigo,
                      }));
                    }} />
                </label>

                <label className="pn-campo pn-campo--medio">
                  <span className="pn-campo__nombre">Código interno</span>
                  <input className="ld-campo pn-mono" required maxLength={32} disabled={!editRol.nuevo}
                    placeholder="ej. diseno" value={editRol.codigo}
                    onChange={(e) => setEditRol((x) => ({ ...x, codigo: slugCodigo(e.target.value) }))} />
                </label>

                <label className="pn-campo">
                  <span className="pn-campo__nombre">Descripción <span className="pn-opcional">(opcional)</span></span>
                  <input className="ld-campo" maxLength={300} placeholder="¿Qué hace este perfil dentro del equipo?"
                    value={editRol.descripcion} onChange={(e) => setEditRol((x) => ({ ...x, descripcion: e.target.value }))} />
                </label>

                <div className="pn-campo">
                  <span className="pn-campo__nombre">Color del distintivo (también en sus tareas)</span>
                  <div className="pn-color">
                    {COLORES_ROL.map((c) => (
                      <button key={c} type="button" className={`pn-muestra${editRol.color === c ? ' is-elegida' : ''}`}
                        style={{ background: c }} aria-label={`Color ${c}`} onClick={() => setEditRol((x) => ({ ...x, color: c }))} />
                    ))}
                  </div>
                </div>

                <div className="pn-campo">
                  <div className="pn-perm-cab">
                    <span className="pn-campo__nombre">Secciones que puede usar en /admin</span>
                    {editRol.codigo !== 'admin' && (
                      <div className="pn-perm-atajos">
                        <button type="button" className="pn-cambiar" onClick={() => setEditRol((x) => ({ ...x, secciones: ['inicio', 'tareas'] }))}>Solo tareas</button>
                        <button type="button" className="pn-cambiar" onClick={() => setEditRol((x) => ({ ...x, secciones: ['inicio', 'tareas', 'leads', 'cotizador', 'r4'] }))}>Ventas</button>
                        <button type="button" className="pn-cambiar" onClick={() => setEditRol((x) => ({ ...x, secciones: ['inicio', 'tareas', 'portafolio', 'apps', 'proyectos', 'servicios', 'planes', 'preguntas'] }))}>La web</button>
                        <button type="button" className="pn-cambiar" onClick={() => setEditRol((x) => ({ ...x, secciones: TODAS_SECS }))}>Todo</button>
                      </div>
                    )}
                  </div>
                  {editRol.codigo === 'admin' && (
                    <p className="pn-campo__ayuda">El tipo Administrador siempre mantiene acceso completo a todas las secciones.</p>
                  )}
                  <div className="pn-perm-grupos">
                    {gruposPermisos.map((g) => (
                      <div key={g.id} className="pn-perm-grupo">
                        <b>{g.nombre}</b>
                        <div className="pn-perm-lista">
                          {g.items.map((s) => {
                            const marcado = editRol.codigo === 'admin' || editRol.secciones.includes(s.id);
                            const bloqueado = editRol.codigo === 'admin' || s.id === 'inicio';
                            return (
                              <label key={s.id} className={`pn-perm-item${marcado ? ' is-on' : ''}${bloqueado ? ' is-fijo' : ''}`}>
                                <input type="checkbox" checked={marcado} disabled={bloqueado} onChange={() => toggleSec(s.id)} />
                                <span>{s.nombre}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="pn-panel__pie">
              <div className="pn-panel__botones">
                <span className="pn-panel__espacio" />
                <button type="button" className="ld-btn pn-panel__cancelar" onClick={() => setEditRol(null)} disabled={guardandoRol}>Cancelar</button>
                <button type="submit" className="ld-btn ld-btn--primario" disabled={guardandoRol}>
                  {guardandoRol ? 'Guardando…' : editRol.nuevo ? 'Crear tipo de usuario' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
