/* eslint-disable react/prop-types */
// /admin/tareas: tablero estilo Trello para gestionar las tareas pendientes del equipo de Web Bonding y ver a quién le
// pertenece cada una. Columnas editables, arrastrar y soltar (más flechas rápidas para móvil), filtro por responsable,
// prioridades, proyectos, fechas límite y checklist interactivo en el panel lateral.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle, FiArrowLeft, FiArrowRight, FiCalendar, FiCheck, FiCheckSquare, FiEdit2, FiFolder,
  FiPlus, FiRefreshCw, FiSearch, FiTrash2, FiUser, FiX,
} from 'react-icons/fi';
import {
  borrarColumnaTarea, borrarTarea, cargarTableroTareas, guardarColumnaTarea, guardarTarea, miembrosEquipo, moverTarea,
} from '../../lib/tareas';
import { mensajeDeError } from './datos';
import '../../assets/Tareas.css';

const PRIORIDADES = [
  { k: 'urgente', t: 'Urgente', tono: 'rojo' },
  { k: 'alta', t: 'Alta', tono: 'coral' },
  { k: 'media', t: 'Media', tono: 'azul' },
  { k: 'baja', t: 'Baja', tono: 'gris' },
];
const MAPA_PRIO = Object.fromEntries(PRIORIDADES.map((p) => [p.k, p]));

const COLORES_COL = ['#6B7280', '#2E37FF', '#D97706', '#15803D', '#E11D48', '#7C3AED', '#0891B2'];
const PROYECTOS_SUGERIDOS = [
  'Web Bonding', 'Set Point', 'ViaGO', 'LABEL', 'La Raya Express', 'Carlos Sierra',
  'Medina', 'Farmacia Libertad', 'Cantera', 'Mi Ángel', 'Nobu Fit', 'Riko',
];

const iniciales = (nombre) => {
  const partes = String(nombre || '?').trim().split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
  return String(nombre || '?').slice(0, 2).toUpperCase();
};

const hoyYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const diasHasta = (ymd) => {
  if (!ymd) return null;
  const a = String(ymd).slice(0, 10).split('-').map(Number);
  const b = hoyYmd().split('-').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return null;
  return Math.round((Date.UTC(a[0], a[1] - 1, a[2]) - Date.UTC(b[0], b[1] - 1, b[2])) / 86400000);
};

const fechaCorta = (ymd) => {
  if (!ymd) return '';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymd;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).toLocaleDateString('es-VE', {
    day: 'numeric', month: 'short',
  });
};

export default function Tareas({ yo, alCambiar }) {
  const [columnas, setColumnas] = useState([]);
  const [tareas, setTareas] = useState([]);
  const [miembros, setMiembros] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  // filtros
  const [buscar, setBuscar] = useState('');
  const [filtroDueno, setFiltroDueno] = useState('todos'); // todos | mias | sin_asignar | <uuid>
  const [filtroPrio, setFiltroPrio] = useState('todas');

  // creación rápida por columna
  const [rapidaCol, setRapidaCol] = useState(null); // columna_id | null
  const [rapidaTit, setRapidaTit] = useState('');
  const [rapidaAsig, setRapidaAsig] = useState('');
  const [rapidaProy, setRapidaProy] = useState('');
  const [guardandoRapida, setGuardandoRapida] = useState(false);

  // nueva / editar columna
  const [colEdit, setColEdit] = useState(null); // null | { id?, nombre, color, es_final }

  // panel lateral de tarjeta
  const [editando, setEditando] = useState(null); // null | tarea object (id: null for new)

  // drag & drop
  const [arrastrando, setArrastrando] = useState(null); // tarea.id
  const [sobreCol, setSobreCol] = useState(null); // columna.id

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [tab, eq] = await Promise.all([cargarTableroTareas(), miembrosEquipo()]);
      setColumnas(tab.columnas ?? []);
      setTareas(tab.tareas ?? []);
      setMiembros(eq ?? []);
      setError('');
    } catch (e) {
      setError(mensajeDeError(e));
    }
    setCargando(false);
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const mapaMiembros = useMemo(() => Object.fromEntries(miembros.map((m) => [m.id, m])), [miembros]);
  const colsFinales = useMemo(() => new Set(columnas.filter((c) => c.es_final).map((c) => c.id)), [columnas]);

  const proyectosExistentes = useMemo(() => {
    const s = new Set(PROYECTOS_SUGERIDOS);
    tareas.forEach((t) => { if (t.proyecto) s.add(t.proyecto); });
    return [...s];
  }, [tareas]);

  const conteos = useMemo(() => {
    const pendientes = tareas.filter((t) => !colsFinales.has(t.columna_id));
    const porMiembro = {};
    pendientes.forEach((t) => {
      if (t.asignado_a) porMiembro[t.asignado_a] = (porMiembro[t.asignado_a] ?? 0) + 1;
    });
    return {
      pendientes: pendientes.length,
      mias: pendientes.filter((t) => t.asignado_a === yo).length,
      sinAsignar: pendientes.filter((t) => !t.asignado_a).length,
      porMiembro,
    };
  }, [tareas, colsFinales, yo]);

  const tareasFiltradas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return tareas.filter((t) => {
      if (filtroDueno === 'mias' && t.asignado_a !== yo) return false;
      if (filtroDueno === 'sin_asignar' && t.asignado_a) return false;
      if (filtroDueno !== 'todos' && filtroDueno !== 'mias' && filtroDueno !== 'sin_asignar' && t.asignado_a !== filtroDueno) return false;
      if (filtroPrio !== 'todas' && t.prioridad !== filtroPrio) return false;
      if (q) {
        const dueno = mapaMiembros[t.asignado_a];
        const blob = `${t.titulo} ${t.descripcion ?? ''} ${t.proyecto ?? ''} ${(t.etiquetas ?? []).join(' ')} ${dueno?.nombre ?? ''} ${dueno?.correo ?? ''}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [tareas, filtroDueno, filtroPrio, buscar, yo, mapaMiembros]);

  const tareasPorCol = useMemo(() => {
    const m = Object.fromEntries(columnas.map((c) => [c.id, []]));
    tareasFiltradas.forEach((t) => {
      if (m[t.columna_id]) m[t.columna_id].push(t);
    });
    Object.values(m).forEach((l) => l.sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0)));
    return m;
  }, [columnas, tareasFiltradas]);

  const notificarCambio = useCallback(() => {
    if (alCambiar) alCambiar();
  }, [alCambiar]);

  // ── Mover tarjeta (drag & drop o flechas) ─────────────────────────────────────────────────────────────────
  const ejecutarMovimiento = async (tareaId, destinoColId, nuevaPos = null) => {
    const actual = tareas.find((t) => t.id === tareaId);
    if (!actual) return;
    const enDestino = tareas.filter((t) => t.columna_id === destinoColId && t.id !== tareaId).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
    const pos = nuevaPos === null ? enDestino.length : Math.max(0, Math.min(nuevaPos, enDestino.length));
    if (actual.columna_id === destinoColId && actual.orden === pos + 1) return;

    const previo = tareas;
    const reordenadas = [...enDestino];
    reordenadas.splice(pos, 0, { ...actual, columna_id: destinoColId });
    const mapaOrden = Object.fromEntries(reordenadas.map((x, idx) => [x.id, idx + 1]));

    setTareas((lista) => lista.map((t) => {
      if (t.id === tareaId) return { ...t, columna_id: destinoColId, orden: mapaOrden[t.id] };
      if (t.columna_id === destinoColId) return { ...t, orden: mapaOrden[t.id] ?? t.orden };
      return t;
    }));
    setError('');
    try {
      await moverTarea(tareaId, destinoColId, pos);
      notificarCambio();
    } catch (e) {
      setTareas(previo);
      setError(mensajeDeError(e));
    }
  };

  const moverPaso = (tarea, paso) => {
    const idx = columnas.findIndex((c) => c.id === tarea.columna_id);
    const destino = columnas[idx + paso];
    if (destino) ejecutarMovimiento(tarea.id, destino.id);
  };

  // ── Creación rápida dentro de columna ─────────────────────────────────────────────────────────────────────
  const abrirRapida = (colId) => {
    setRapidaCol(colId);
    setRapidaTit('');
    setRapidaAsig(filtroDueno === 'mias' ? (yo ?? '') : (miembros.some((m) => m.id === filtroDueno) ? filtroDueno : (yo ?? '')));
    setRapidaProy('');
  };

  const crearRapida = async (e) => {
    e.preventDefault();
    const tit = rapidaTit.trim();
    if (!tit || !rapidaCol) return;
    setGuardandoRapida(true);
    setError('');
    try {
      await guardarTarea(null, {
        columna_id: rapidaCol,
        titulo: tit,
        asignado_a: rapidaAsig || null,
        proyecto: rapidaProy.trim() || null,
        prioridad: 'media',
      });
      setRapidaTit('');
      setRapidaProy('');
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
    setGuardandoRapida(false);
  };

  // ── Guardar / borrar columna ──────────────────────────────────────────────────────────────────────────────
  const guardarCol = async (e) => {
    e.preventDefault();
    if (!colEdit?.nombre?.trim()) return;
    setError('');
    try {
      await guardarColumnaTarea({
        id: colEdit.id ?? null,
        nombre: colEdit.nombre.trim(),
        color: colEdit.color || '#2E37FF',
        es_final: Boolean(colEdit.es_final),
      });
      setColEdit(null);
      setAviso(colEdit.id ? 'Columna actualizada.' : 'Columna agregada al tablero.');
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  const eliminarCol = async (col) => {
    const enCol = tareas.filter((t) => t.columna_id === col.id);
    const otra = columnas.find((c) => c.id !== col.id);
    if (!otra) { setError('El tablero necesita al menos una columna.'); return; }
    const msg = enCol.length
      ? `La columna «${col.nombre}» tiene ${enCol.length} tarea(s). Si la eliminas, se moverán a «${otra.nombre}». ¿Continuar?`
      : `¿Eliminar la columna «${col.nombre}»?`;
    if (!window.confirm(msg)) return;
    setError('');
    try {
      await borrarColumnaTarea(col.id, enCol.length ? otra.id : null);
      setColEdit(null);
      setAviso(`Columna «${col.nombre}» eliminada.`);
      await cargar();
      notificarCambio();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  };

  // ── Abrir nueva tarea en el drawer ────────────────────────────────────────────────────────────────────────
  const nuevaTareaDrawer = () => {
    setEditando({
      id: null,
      columna_id: columnas[0]?.id ?? '',
      titulo: '',
      descripcion: '',
      asignado_a: yo ?? '',
      proyecto: '',
      prioridad: 'media',
      fecha_limite: '',
      checklist: [],
      etiquetas: [],
    });
  };

  return (
    <div className="tb">
      <div className="pn-cab">
        <div>
          <h1>Tareas</h1>
          <p>Tablero estilo Trello del equipo: arrastra las tarjetas entre columnas y revisa al instante a quién le pertenece cada pendiente.</p>
        </div>
        <div className="pn-cab__acc tb-acc">
          <button type="button" className="pn-ico" onClick={cargar} aria-label="Actualizar tablero" title="Actualizar" disabled={cargando}>
            <FiRefreshCw aria-hidden="true" className={cargando ? 'ld-girando' : ''} />
          </button>
          <button type="button" className="ld-btn" onClick={() => setColEdit({ id: null, nombre: '', color: '#2E37FF', es_final: false })}>
            <FiPlus aria-hidden="true" /> Columna
          </button>
          <button type="button" className="ld-btn ld-btn--primario" onClick={nuevaTareaDrawer} disabled={!columnas.length}>
            <FiPlus aria-hidden="true" /> Nueva tarea
          </button>
        </div>
      </div>

      {error && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {error}</p>}
      {aviso && <p className="pn-aviso" role="status"><FiCheck aria-hidden="true" /> {aviso}</p>}

      {/* Filtros: vistas rápidas + avatares por persona + prioridad + búsqueda */}
      <div className="tb-filtros">
        <div className="pn-vistas" role="tablist" aria-label="Filtrar tareas">
          <button type="button" role="tab" aria-selected={filtroDueno === 'todos'} onClick={() => setFiltroDueno('todos')}>
            Todas <b>{conteos.pendientes}</b>
          </button>
          <button type="button" role="tab" aria-selected={filtroDueno === 'mias'} onClick={() => setFiltroDueno('mias')}>
            Mías <b>{conteos.mias}</b>
          </button>
          <button type="button" role="tab" aria-selected={filtroDueno === 'sin_asignar'} onClick={() => setFiltroDueno('sin_asignar')}>
            Sin asignar <b>{conteos.sinAsignar}</b>
          </button>
        </div>

        <label className="ld-buscar tb-buscar">
          <FiSearch aria-hidden="true" />
          <input className="ld-campo" type="search" placeholder="Buscar tarea, proyecto o persona…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </label>

        <select className="ld-campo pn-filtro" value={filtroPrio} onChange={(e) => setFiltroPrio(e.target.value)} aria-label="Prioridad">
          <option value="todas">Todas las prioridades</option>
          {PRIORIDADES.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}
        </select>
      </div>

      {/* Chips de personas del equipo para filtrar por dueño con 1 clic */}
      {miembros.length > 0 && (
        <div className="tb-miembros" aria-label="Filtrar por responsable">
          <span className="tb-miembros__etiq"><FiUser aria-hidden="true" /> Por responsable:</span>
          {miembros.map((m) => {
            const activo = filtroDueno === m.id;
            const n = conteos.porMiembro[m.id] ?? 0;
            return (
              <button key={m.id} type="button" className={`tb-persona${activo ? ' is-activa' : ''}`}
                onClick={() => setFiltroDueno(activo ? 'todos' : m.id)}
                title={`${m.nombre} (${m.rol_nombre}) · ${n} pendiente${n === 1 ? '' : 's'}`}>
                <span className="tb-av" style={{ background: m.rol_color || '#2E37FF' }}>{iniciales(m.nombre)}</span>
                <span>{m.nombre}</span>
                <b>{n}</b>
              </button>
            );
          })}
        </div>
      )}

      {/* Formulario inline para crear / editar columna */}
      {colEdit && (
        <form className="tb-col-form" onSubmit={guardarCol}>
          <div className="tb-col-form__fila">
            <label className="tb-campo">
              <span>{colEdit.id ? 'Nombre de la columna' : 'Nueva columna'}</span>
              <input className="ld-campo" required maxLength={60} autoFocus placeholder="Ej. Bloqueado, Esperando cliente…"
                value={colEdit.nombre} onChange={(e) => setColEdit((x) => ({ ...x, nombre: e.target.value }))} />
            </label>
            <div className="tb-campo">
              <span>Color</span>
              <div className="tb-colores">
                {COLORES_COL.map((c) => (
                  <button key={c} type="button" className={`tb-color${colEdit.color === c ? ' is-on' : ''}`}
                    style={{ background: c }} aria-label={`Color ${c}`} onClick={() => setColEdit((x) => ({ ...x, color: c }))} />
                ))}
              </div>
            </div>
            <label className="tb-check-final">
              <input type="checkbox" checked={Boolean(colEdit.es_final)}
                onChange={(e) => setColEdit((x) => ({ ...x, es_final: e.target.checked }))} />
              <span>Marca tareas como terminadas</span>
            </label>
          </div>
          <div className="tb-col-form__acc">
            {colEdit.id && (
              <button type="button" className="ld-btn tb-btn-peligro" onClick={() => eliminarCol(colEdit)}>
                <FiTrash2 aria-hidden="true" /> Eliminar columna
              </button>
            )}
            <span className="tb-espacio" />
            <button type="button" className="ld-btn" onClick={() => setColEdit(null)}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario">Guardar columna</button>
          </div>
        </form>
      )}

      {/* El tablero Trello */}
      {cargando && !columnas.length ? (
        <p className="pn-nota">Cargando tablero…</p>
      ) : (
        <div className="tb-tablero">
          {columnas.map((col, colIdx) => {
            const lista = tareasPorCol[col.id] ?? [];
            const cayendo = sobreCol === col.id;
            return (
              <section
                key={col.id}
                className={`tb-col${cayendo ? ' is-sobre' : ''}${col.es_final ? ' is-final' : ''}`}
                style={{ '--col-color': col.color }}
                onDragOver={(e) => { e.preventDefault(); if (sobreCol !== col.id) setSobreCol(col.id); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSobreCol(null); }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/plain') || arrastrando;
                  setSobreCol(null);
                  setArrastrando(null);
                  if (id) ejecutarMovimiento(id, col.id);
                }}
              >
                <header className="tb-col__cab">
                  <span className="tb-col__dot" aria-hidden="true" />
                  <h2>{col.nombre}</h2>
                  <b className="tb-col__n">{lista.length}</b>
                  <button type="button" className="pn-ico pn-ico--chico tb-col__ed" title="Editar columna"
                    aria-label={`Editar columna ${col.nombre}`}
                    onClick={() => setColEdit({ id: col.id, nombre: col.nombre, color: col.color, es_final: col.es_final })}>
                    <FiEdit2 aria-hidden="true" />
                  </button>
                </header>

                <div className="tb-col__lista">
                  {lista.map((t) => {
                    const dueno = mapaMiembros[t.asignado_a];
                    const prio = MAPA_PRIO[t.prioridad] ?? MAPA_PRIO.media;
                    const dias = col.es_final ? null : diasHasta(t.fecha_limite);
                    const totalCheck = Array.isArray(t.checklist) ? t.checklist.length : 0;
                    const hechasCheck = totalCheck ? t.checklist.filter((x) => x.hecha).length : 0;
                    return (
                      <article
                        key={t.id}
                        className={`tb-card${arrastrando === t.id ? ' is-arrastrando' : ''}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', t.id);
                          setArrastrando(t.id);
                        }}
                        onDragEnd={() => { setArrastrando(null); setSobreCol(null); }}
                        onClick={() => setEditando({
                          ...t,
                          descripcion: t.descripcion ?? '',
                          asignado_a: t.asignado_a ?? '',
                          proyecto: t.proyecto ?? '',
                          fecha_limite: t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : '',
                          checklist: Array.isArray(t.checklist) ? t.checklist : [],
                          etiquetas: Array.isArray(t.etiquetas) ? t.etiquetas : [],
                        })}
                      >
                        <div className="tb-card__tags">
                          <span className={`tb-prio is-${prio.tono}`}>{prio.t}</span>
                          {t.proyecto && <span className="tb-proy"><FiFolder aria-hidden="true" /> {t.proyecto}</span>}
                          {(t.etiquetas ?? []).slice(0, 2).map((et) => <span key={et} className="tb-etq">{et}</span>)}
                        </div>

                        <h3 className="tb-card__tit">{t.titulo}</h3>

                        {(t.fecha_limite || totalCheck > 0) && (
                          <div className="tb-card__meta">
                            {t.fecha_limite && (
                              <span className={`tb-fecha${dias !== null && dias < 0 ? ' is-vencida' : dias !== null && dias <= 1 ? ' is-pronto' : ''}`}>
                                <FiCalendar aria-hidden="true" /> {fechaCorta(t.fecha_limite)}
                                {dias !== null && dias < 0 ? ` (${Math.abs(dias)}d atraso)` : dias === 0 ? ' · Hoy' : ''}
                              </span>
                            )}
                            {totalCheck > 0 && (
                              <span className={`tb-chk${hechasCheck === totalCheck ? ' is-ok' : ''}`}>
                                <FiCheckSquare aria-hidden="true" /> {hechasCheck}/{totalCheck}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="tb-card__pie">
                          {dueno ? (
                            <span className="tb-dueno" title={`Asignada a ${dueno.nombre} (${dueno.correo})`}>
                              <span className="tb-av tb-av--sm" style={{ background: dueno.rol_color || '#2E37FF' }}>{iniciales(dueno.nombre)}</span>
                              <b>{dueno.nombre}</b>
                            </span>
                          ) : (
                            <span className="tb-dueno is-vacio">Sin asignar</span>
                          )}
                          <div className="tb-mover" onClick={(e) => e.stopPropagation()}>
                            {colIdx > 0 && (
                              <button type="button" className="tb-mover__btn" title={`Mover a ${columnas[colIdx - 1].nombre}`}
                                aria-label={`Mover a ${columnas[colIdx - 1].nombre}`} onClick={() => moverPaso(t, -1)}>
                                <FiArrowLeft aria-hidden="true" />
                              </button>
                            )}
                            {colIdx < columnas.length - 1 && (
                              <button type="button" className="tb-mover__btn" title={`Mover a ${columnas[colIdx + 1].nombre}`}
                                aria-label={`Mover a ${columnas[colIdx + 1].nombre}`} onClick={() => moverPaso(t, 1)}>
                                <FiArrowRight aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}

                  {!lista.length && rapidaCol !== col.id && (
                    <p className="tb-col__vacio">Sin tareas aquí. Arrastra una o agrega una nueva.</p>
                  )}
                </div>

                {rapidaCol === col.id ? (
                  <form className="tb-rapida" onSubmit={crearRapida}>
                    <textarea className="ld-campo" rows={2} required autoFocus maxLength={180}
                      placeholder="¿Qué hay que hacer?" value={rapidaTit}
                      onChange={(e) => setRapidaTit(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); crearRapida(e); } }} />
                    <div className="tb-rapida__campos">
                      <select className="ld-campo" value={rapidaAsig} onChange={(e) => setRapidaAsig(e.target.value)} aria-label="Asignar a">
                        <option value="">Sin asignar</option>
                        {miembros.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                      </select>
                      <input className="ld-campo" list="tb-proyectos-list" maxLength={80} placeholder="Proyecto (opc.)"
                        value={rapidaProy} onChange={(e) => setRapidaProy(e.target.value)} />
                    </div>
                    <div className="tb-rapida__acc">
                      <button type="submit" className="ld-btn ld-btn--primario" disabled={guardandoRapida || !rapidaTit.trim()}>
                        {guardandoRapida ? 'Agregando…' : 'Agregar'}
                      </button>
                      <button type="button" className="pn-ico pn-ico--chico" aria-label="Cancelar" onClick={() => setRapidaCol(null)}>
                        <FiX aria-hidden="true" />
                      </button>
                    </div>
                  </form>
                ) : (
                  <button type="button" className="tb-col__mas" onClick={() => abrirRapida(col.id)}>
                    <FiPlus aria-hidden="true" /> Agregar tarea
                  </button>
                )}
              </section>
            );
          })}
        </div>
      )}

      <datalist id="tb-proyectos-list">
        {proyectosExistentes.map((p) => <option key={p} value={p} />)}
      </datalist>

      {editando && (
        <DrawerTarea
          inicial={editando}
          columnas={columnas}
          miembros={miembros}
          proyectos={proyectosExistentes}
          cerrar={() => setEditando(null)}
          alGuardar={async (id, datos) => {
            await guardarTarea(id, datos);
            setEditando(null);
            setAviso(id ? 'Tarea actualizada.' : 'Tarea creada.');
            await cargar();
            notificarCambio();
          }}
          alBorrar={async (id) => {
            await borrarTarea(id);
            setEditando(null);
            setAviso('Tarea eliminada.');
            await cargar();
            notificarCambio();
          }}
        />
      )}
    </div>
  );
}

// ── Panel lateral para crear o editar una tarjeta de tarea ───────────────────────────────────────────────────
function DrawerTarea({ inicial, columnas, miembros, proyectos, cerrar, alGuardar, alBorrar }) {
  const [f, setF] = useState(inicial);
  const [nuevoItem, setNuevoItem] = useState('');
  const [nuevaEtq, setNuevaEtq] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [cerrar]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const agregarCheck = () => {
    const txt = nuevoItem.trim();
    if (!txt) return;
    set('checklist', [...(f.checklist ?? []), { id: `ck-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, texto: txt, hecha: false }]);
    setNuevoItem('');
  };

  const toggleCheck = (id) => {
    set('checklist', (f.checklist ?? []).map((x) => (x.id === id ? { ...x, hecha: !x.hecha } : x)));
  };

  const quitarCheck = (id) => {
    set('checklist', (f.checklist ?? []).filter((x) => x.id !== id));
  };

  const agregarEtq = () => {
    const txt = nuevaEtq.trim().slice(0, 30);
    if (!txt || (f.etiquetas ?? []).includes(txt)) { setNuevaEtq(''); return; }
    set('etiquetas', [...(f.etiquetas ?? []), txt]);
    setNuevaEtq('');
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.titulo.trim()) { setErr('Escribe el título de la tarea.'); return; }
    setGuardando(true);
    setErr('');
    try {
      await alGuardar(f.id ?? null, {
        columna_id: f.columna_id,
        titulo: f.titulo.trim(),
        descripcion: f.descripcion.trim(),
        asignado_a: f.asignado_a || null,
        proyecto: f.proyecto.trim() || null,
        prioridad: f.prioridad,
        fecha_limite: f.fecha_limite || null,
        checklist: f.checklist ?? [],
        etiquetas: f.etiquetas ?? [],
      });
    } catch (error) {
      setErr(mensajeDeError(error));
      setGuardando(false);
    }
  };

  const borrar = async () => {
    if (!f.id || !window.confirm(`¿Eliminar la tarea «${f.titulo}»?`)) return;
    setGuardando(true);
    try { await alBorrar(f.id); } catch (error) { setErr(mensajeDeError(error)); setGuardando(false); }
  };

  const hechas = (f.checklist ?? []).filter((x) => x.hecha).length;
  const totalCheck = (f.checklist ?? []).length;

  return (
    <div className="pn-panel-fondo" onClick={cerrar} role="presentation">
      <form className="pn-panel" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <div className="pn-panel__cab">
          <div>
            <span>{f.id ? 'Editar tarea' : 'Nueva tarea'}</span>
            <h2>{f.titulo.trim() || 'Sin título'}</h2>
          </div>
          <button type="button" className="pn-ico" onClick={cerrar} aria-label="Cerrar"><FiX aria-hidden="true" /></button>
        </div>

        <div className="pn-panel__cuerpo">
          <div className="pn-campos" style={{ marginTop: 0 }}>
            <label className="pn-campo">
              <span className="pn-campo__nombre">Título de la tarea</span>
              <input className="ld-campo pn-grande" required maxLength={180} value={f.titulo}
                placeholder="Ej. Publicar actualización OTA de Set Point"
                onChange={(e) => set('titulo', e.target.value)} />
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Columna (estado)</span>
              <select className="ld-campo" value={f.columna_id} onChange={(e) => set('columna_id', e.target.value)}>
                {columnas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">¿A quién le pertenece?</span>
              <select className="ld-campo" value={f.asignado_a} onChange={(e) => set('asignado_a', e.target.value)}>
                <option value="">Sin asignar</option>
                {miembros.map((m) => (
                  <option key={m.id} value={m.id}>{m.nombre} ({m.rol_nombre})</option>
                ))}
              </select>
            </label>

            <div className="pn-campo">
              <span className="pn-campo__nombre">Prioridad</span>
              <div className="pn-segmento">
                {PRIORIDADES.map((p) => (
                  <button key={p.k} type="button" className={f.prioridad === p.k ? 'is-elegida' : ''}
                    onClick={() => set('prioridad', p.k)}>
                    <b>{p.t}</b>
                  </button>
                ))}
              </div>
            </div>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Proyecto / Cliente <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo" list="tb-proyectos-drawer" maxLength={80} value={f.proyecto}
                placeholder="Ej. ViaGO, Set Point, Carlos Sierra"
                onChange={(e) => set('proyecto', e.target.value)} />
              <datalist id="tb-proyectos-drawer">
                {proyectos.map((p) => <option key={p} value={p} />)}
              </datalist>
            </label>

            <label className="pn-campo pn-campo--medio">
              <span className="pn-campo__nombre">Fecha límite <span className="pn-opcional">(opcional)</span></span>
              <input className="ld-campo" type="date" value={f.fecha_limite} onChange={(e) => set('fecha_limite', e.target.value)} />
            </label>

            <label className="pn-campo">
              <span className="pn-campo__nombre">Descripción <span className="pn-opcional">(opcional)</span></span>
              <textarea className="ld-campo pn-texto" rows={4} maxLength={4000} value={f.descripcion}
                placeholder="Contexto, enlaces, accesos o detalle de lo que hay que entregar…"
                onChange={(e) => set('descripcion', e.target.value)} />
            </label>

            {/* Checklist */}
            <div className="pn-campo">
              <span className="pn-campo__nombre">
                Lista de pasos {totalCheck > 0 && <span className="pn-opcional">({hechas}/{totalCheck})</span>}
              </span>
              {totalCheck > 0 && (
                <div className="tb-barra-prog"><span style={{ width: `${(100 * hechas) / totalCheck}%` }} /></div>
              )}
              <div className="tb-checklist">
                {(f.checklist ?? []).map((item) => (
                  <div key={item.id} className={`tb-checklist__item${item.hecha ? ' is-hecha' : ''}`}>
                    <label>
                      <input type="checkbox" checked={Boolean(item.hecha)} onChange={() => toggleCheck(item.id)} />
                      <span>{item.texto}</span>
                    </label>
                    <button type="button" className="pn-ico pn-ico--chico pn-ico--quitar" aria-label="Quitar paso"
                      onClick={() => quitarCheck(item.id)}><FiX aria-hidden="true" /></button>
                  </div>
                ))}
                <div className="pn-item pn-item--nuevo">
                  <input className="ld-campo" maxLength={160} placeholder="Agregar paso y pulsar +"
                    value={nuevoItem} onChange={(e) => setNuevoItem(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarCheck(); } }} />
                  <button type="button" className="ld-btn" onClick={agregarCheck}><FiPlus aria-hidden="true" /></button>
                </div>
              </div>
            </div>

            {/* Etiquetas */}
            <div className="pn-campo">
              <span className="pn-campo__nombre">Etiquetas <span className="pn-opcional">(opcional)</span></span>
              <div className="tb-etqs-ed">
                {(f.etiquetas ?? []).map((et) => (
                  <span key={et} className="tb-etq-rem">
                    {et}
                    <button type="button" aria-label={`Quitar ${et}`}
                      onClick={() => set('etiquetas', (f.etiquetas ?? []).filter((x) => x !== et))}>
                      <FiX aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="pn-item pn-item--nuevo" style={{ marginTop: 6 }}>
                <input className="ld-campo" maxLength={30} placeholder="Ej. Diseño, Backend, Pago, Urgente"
                  value={nuevaEtq} onChange={(e) => setNuevaEtq(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarEtq(); } }} />
                <button type="button" className="ld-btn" onClick={agregarEtq}>Agregar</button>
              </div>
            </div>
          </div>
        </div>

        <div className="pn-panel__pie">
          {err && <p className="ld-error" role="alert"><FiAlertTriangle aria-hidden="true" /> {err}</p>}
          <div className="pn-panel__botones">
            {f.id && (
              <button type="button" className="pn-ico pn-ico--quitar" title="Eliminar tarea" aria-label="Eliminar tarea"
                disabled={guardando} onClick={borrar}><FiTrash2 aria-hidden="true" /></button>
            )}
            <span className="pn-panel__espacio" />
            <button type="button" className="ld-btn pn-panel__cancelar" onClick={cerrar} disabled={guardando}>Cancelar</button>
            <button type="submit" className="ld-btn ld-btn--primario" disabled={guardando}>
              {guardando ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Crear tarea'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
