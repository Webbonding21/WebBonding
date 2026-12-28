/* eslint-disable react/prop-types */
// Paleta de Comandos estilo Notion / Linear (⌘K o Ctrl+K): salta en 1 segundo a cualquier sección, busca tareas activas,
// alterna modo oscuro/claro, pliega el menú lateral, abre notificaciones o instala la PWA.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FiBell, FiCheckSquare, FiCpu, FiDownload, FiMaximize2, FiMoon, FiPlus, FiSearch, FiSidebar, FiSun,
} from 'react-icons/fi';
import { cargarTableroTareas } from '../../lib/tareas';

export default function PaletaComandos({
  abierta, cerrar, secciones, aqui, tema, alternarTema, alternarLado, abrirNotis, abrirAgente, puedeInstalar, instalarPwa, puedeTareas,
}) {
  const navegar = useNavigate();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [tareas, setTareas] = useState([]);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!abierta) return;
    setQ('');
    setSel(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    if (puedeTareas) {
      cargarTableroTareas()
        .then((d) => setTareas(d?.tareas ?? []))
        .catch(() => {});
    }
  }, [abierta, puedeTareas]);

  const items = useMemo(() => {
    const acciones = [
      ...(abrirAgente ? [
        {
          id: 'act-agente-mini', grupo: 'Acciones rápidas', nombre: 'Abrir Agente IA Web Bonding (mini ventana)',
          sub: '⌘J · Contratos, fiscal, finanzas y tareas', icono: FiCpu,
          hacer: () => abrirAgente('mini'),
        },
        {
          id: 'act-agente-full', grupo: 'Acciones rápidas', nombre: 'Abrir Agente IA en pantalla completa',
          sub: 'Espacio completo con historial', icono: FiMaximize2,
          hacer: () => abrirAgente('completa'),
        },
      ] : []),
      ...(puedeTareas ? [{
        id: 'act-nueva-tarea', grupo: 'Acciones rápidas', nombre: 'Ir a Tareas y crear pendiente',
        sub: '/admin/tareas', icono: FiPlus,
        hacer: () => navegar(aqui('/admin/tareas?nueva=1')),
      }] : []),
      {
        id: 'act-tema', grupo: 'Acciones rápidas',
        nombre: tema === 'oscuro' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro (Web Bonding)',
        sub: 'Tema visual', icono: tema === 'oscuro' ? FiSun : FiMoon,
        hacer: alternarTema,
      },
      {
        id: 'act-lado', grupo: 'Acciones rápidas', nombre: 'Abrir / cerrar menú lateral',
        sub: '⌘\\', icono: FiSidebar, hacer: alternarLado,
      },
      {
        id: 'act-notis', grupo: 'Acciones rápidas', nombre: 'Abrir centro de notificaciones y push',
        sub: 'Alertas', icono: FiBell, hacer: abrirNotis,
      },
      ...(puedeInstalar ? [{
        id: 'act-pwa', grupo: 'Acciones rápidas', nombre: 'Instalar Panel Web Bonding como app (PWA)',
        sub: 'App instalable', icono: FiDownload, hacer: instalarPwa,
      }] : []),
    ];

    const secs = secciones.map((s) => ({
      id: `sec-${s.id}`,
      grupo: 'Ir a sección',
      nombre: s.nombre,
      sub: s.vista === 'enlace' ? s.ruta : (s.id === 'inicio' ? '/admin' : `/admin/${s.id}`),
      icono: s.icono,
      hacer: () => {
        if (s.vista === 'enlace') window.open(s.ruta, '_blank', 'noopener,noreferrer');
        else navegar(aqui(s.id === 'inicio' ? '/admin' : `/admin/${s.id}`));
      },
    }));

    const tLista = tareas.slice(0, 40).map((t) => ({
      id: `tar-${t.id}`,
      grupo: 'Tareas',
      nombre: t.titulo,
      sub: [t.proyecto, t.prioridad].filter(Boolean).join(' · '),
      icono: FiCheckSquare,
      hacer: () => navegar(aqui('/admin/tareas')),
    }));

    const todos = [...acciones, ...secs, ...tLista];
    const texto = q.trim().toLowerCase();
    if (!texto) return [...acciones, ...secs, ...tLista.slice(0, 5)];
    return todos.filter((x) => `${x.nombre} ${x.sub ?? ''} ${x.grupo}`.toLowerCase().includes(texto)).slice(0, 18);
  }, [secciones, tareas, q, tema, puedeTareas, puedeInstalar, aqui, navegar, alternarTema, alternarLado, abrirNotis, abrirAgente, instalarPwa]);

  useEffect(() => { setSel(0); }, [q]);

  useEffect(() => {
    if (!abierta) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(i + 1, Math.max(0, items.length - 1))); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
      else if (e.key === 'Enter' && items[sel]) {
        e.preventDefault();
        cerrar();
        items[sel].hacer();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [abierta, items, sel, cerrar]);

  if (!abierta) return null;

  let ultimoGrupo = '';
  return (
    <div className="pk-velo" onClick={cerrar} role="presentation">
      <div className="pk-caja" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Paleta de comandos">
        <div className="pk-buscar">
          <FiSearch aria-hidden="true" />
          <input ref={inputRef} type="search" placeholder="Ir a sección, buscar tarea o ejecutar acción…"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <kbd>ESC</kbd>
        </div>
        <div className="pk-lista">
          {!items.length ? (
            <p className="pk-vacio">No hay coincidencias para «{q}».</p>
          ) : items.map((item, idx) => {
            const Ico = item.icono;
            const mostrarGrupo = item.grupo !== ultimoGrupo;
            ultimoGrupo = item.grupo;
            return (
              <div key={item.id}>
                {mostrarGrupo && <p className="pk-grupo">{item.grupo}</p>}
                <button type="button" className={`pk-item${idx === sel ? ' is-sel' : ''}`}
                  onMouseEnter={() => setSel(idx)}
                  onClick={() => { cerrar(); item.hacer(); }}>
                  <Ico aria-hidden="true" />
                  <span>{item.nombre}</span>
                  {item.sub && <span className="pk-item__sub">{item.sub}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
