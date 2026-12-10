import React, { useState, useEffect, useCallback, useRef } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { setDoc } from '../services/offlineSyncService';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useUndo } from '../context/UndoContext';
import { confirmarDialogo } from '../utils/confirmDialog';
import {
  ESTRUCTURA_MAESTROS,
  CATALOGO_PERMISOS_APP,
  DIAS_SEMANA_SG,
  HORAS_MEDIA_HORA_SG,
  parsearHorarioSmallGroup,
  parsearFestivoMaestro,
  cargarTodosLosMaestros,
  guardarValorMaestro,
  reordenarValoresMaestro,
  eliminarValorMaestro,
  comprobarDependenciasMaestro,
  reasignarOQuitarDependencia,
  limpiarNombreDoc,
  limpiarCacheMaestros,
  limpiarCacheProgramadores,
  onCatalogoMaestrosChanged,
  asegurarRolesYPermisosIniciales,
  cargarMatrizPermisos,
  guardarMatrizPermisos,
  cargarUsuariosAutenticacion,
  guardarUsuarioAppEnFirestore,
  PermisosPorDefectoParaRol,
  obtenerPermisosRolDesdeMatriz,
  esRolAdmin,
  esRolSuperAdmin,
  esRolBasico,
  esRolProyectorSala,
  esCorreoSuperAdmin,
  esCorreoProyectorSala,
  CATALOGO_MODULOS_APP
} from '../services/maestrosService';
import { ModulosAppSuperAdminPanel } from '../components/ModulosAppSuperAdminPanel';
import {
  VersionBackupItem,
  GoogleDriveBackupConfig,
  cargarConfigGoogleDrive,
  guardarConfigGoogleDrive,
  generarCopiaManual,
  listarVersionesBackup,
  restaurarVersionPorId
} from '../services/backupService';
import { PermisoAccion } from '../types';

const clonarProfundo = (obj: any) => (obj ? JSON.parse(JSON.stringify(obj)) : obj);

export const MaestrosView: React.FC = () => {
  const { role, isSuperAdmin, esModuloActivo, modulosActivos, hasPermission } = useAuth();
  const { pushAction, registerChangeListener } = useUndo();

  const [mapaMaestros, setMapaMaestros] = useState<
    Record<string, Record<string, { id: string; valor: string; orden: number }[]>>
  >({});
  const [currentSection, setCurrentSection] = useState('Ejercicios');
  const [currentKey, setCurrentKey] = useState('Niveles');

  const [inputValor, setInputValor] = useState('');
  const [sgDia, setSgDia] = useState<string>('Lunes');
  const [sgHora, setSgHora] = useState<string>('18:00');
  const [festivoFecha, setFestivoFecha] = useState<string>('');
  const [festivoMotivo, setFestivoMotivo] = useState<string>('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingOldValue, setEditingOldValue] = useState<string | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  // Perfiles state
  const [matrizPermisosGlobal, setMatrizPermisosGlobal] = useState<
    Record<string, Record<string, PermisoAccion>>
  >({});
  const matrizPermisosRef = useRef<Record<string, Record<string, PermisoAccion>>>({});
  const [usuariosAuthGlobal, setUsuariosAuthGlobal] = useState<any[]>([]);
  const [rolSeleccionadoPermisos, setRolSeleccionadoPermisos] = useState('programador');

  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserNombre, setNewUserNombre] = useState('');
  const [newUserRol, setNewUserRol] = useState('programador');

  // Drag state
  const dragIdxRef = useRef<number | null>(null);

  // Dependency modal state
  const [depModal, setDepModal] = useState<{
    open: boolean;
    itemId: string;
    valor: string;
    depsCount: number;
    colsStr: string;
    accion: 'vaciar' | 'reasignar';
    nuevoValor: string;
    otherOptions: string[];
    processing: boolean;
  }>({
    open: false,
    itemId: '',
    valor: '',
    depsCount: 0,
    colsStr: '',
    accion: 'vaciar',
    nuevoValor: '',
    otherOptions: [],
    processing: false
  });

  const esAdmin = esRolAdmin(role) || isSuperAdmin;
  const puedeVerMaestros = esAdmin || hasPermission('maestros', 'ver');
  const puedeEditarMaestros = esAdmin || hasPermission('maestros', 'editar');
  const puedeCrearMaestros = esAdmin || hasPermission('maestros', 'crear');
  const puedeBorrarMaestros = esAdmin || hasPermission('maestros', 'borrar');

  const puedeVerPerfiles = esAdmin || hasPermission('perfiles_roles', 'ver');
  const puedeEditarPerfiles = esAdmin || hasPermission('perfiles_roles', 'editar');
  const puedeCrearPerfiles = esAdmin || hasPermission('perfiles_roles', 'crear');
  const puedeBorrarPerfiles = esAdmin || hasPermission('perfiles_roles', 'borrar');

  const puedeVerBackups = esAdmin || hasPermission('copias_seguridad', 'ver');
  const puedeCrearBackups = esAdmin || hasPermission('copias_seguridad', 'crear');
  const puedeEditarBackups = esAdmin || hasPermission('copias_seguridad', 'editar');

  // Backups & Restore state
  const [versionesBackup, setVersionesBackup] = useState<VersionBackupItem[]>([]);
  const [backupsCargados, setBackupsCargados] = useState(false);
  const [versionSeleccionadaId, setVersionSeleccionadaId] = useState<string>('');
  const [generandoCopia, setGenerandoCopia] = useState(false);
  const [restaurandoCopia, setRestaurandoCopia] = useState(false);
  const [cargandoListaDrive, setCargandoListaDrive] = useState(false);
  const [backupProgressMsg, setBackupProgressMsg] = useState('');
  const [backupSuccessMsg, setBackupSuccessMsg] = useState('');
  const [driveConfig, setDriveConfig] = useState<GoogleDriveBackupConfig>({
    folderId: '',
    clientId: '',
    clientSecret: '',
    refreshToken: ''
  });
  const [mostrarConfigDrive, setMostrarConfigDrive] = useState(false);
  const [guardandoConfigDrive, setGuardandoConfigDrive] = useState(false);

  const puedeEditarActual = () => {
    if (currentSection === 'Copias de Seguridad') return false;
    if (currentSection === 'SuperAdmin') return false;
    if (currentSection === 'Gestión de Perfiles') {
      if (currentKey === 'Permisos') return false;
      return esAdmin || puedeEditarPerfiles || puedeCrearPerfiles || puedeBorrarPerfiles;
    }
    if (esAdmin || puedeEditarMaestros || puedeCrearMaestros || puedeBorrarMaestros) return true;
    return currentSection === 'Ejercicios' && hasPermission('ejercicios', 'editar');
  };

  const puedeCrearEnSeccionActual = () => {
    if (currentSection === 'Copias de Seguridad' || currentSection === 'SuperAdmin') return false;
    if (currentSection === 'Gestión de Perfiles') {
      if (currentKey === 'Permisos') return false;
      return esAdmin || puedeCrearPerfiles;
    }
    if (esAdmin || puedeCrearMaestros) return true;
    return currentSection === 'Ejercicios' && (hasPermission('ejercicios', 'crear') || hasPermission('ejercicios', 'editar'));
  };

  const puedeRenombrarEnSeccionActual = () => {
    if (currentSection === 'Copias de Seguridad' || currentSection === 'SuperAdmin') return false;
    if (currentSection === 'Gestión de Perfiles') {
      if (currentKey === 'Permisos') return false;
      return esAdmin || puedeEditarPerfiles;
    }
    if (esAdmin || puedeEditarMaestros) return true;
    return currentSection === 'Ejercicios' && hasPermission('ejercicios', 'editar');
  };

  const puedeBorrarEnSeccionActual = () => {
    if (currentSection === 'Copias de Seguridad' || currentSection === 'SuperAdmin') return false;
    if (currentSection === 'Gestión de Perfiles') {
      if (currentKey === 'Permisos') return false;
      return esAdmin || puedeBorrarPerfiles;
    }
    if (esAdmin || puedeBorrarMaestros) return true;
    return currentSection === 'Ejercicios' && (hasPermission('ejercicios', 'borrar') || hasPermission('ejercicios', 'editar'));
  };

  const getItemsActuales = useCallback((): { id: string; valor: string; orden: number }[] => {
    if (!mapaMaestros[currentSection] || !mapaMaestros[currentSection][currentKey]) {
      return [];
    }
    return [...mapaMaestros[currentSection][currentKey]];
  }, [mapaMaestros, currentSection, currentKey]);

  const getRolesDisponibles = useCallback((): string[] => {
    const itemsRoles = mapaMaestros['Gestión de Perfiles']?.Roles || [];
    const lista = itemsRoles.map(x => x.valor).filter(r => !esRolSuperAdmin(r));
    if (lista.length === 0) return ['admin', 'programador', 'Básico', 'Proyector Sala'];
    if (!lista.some(r => esRolBasico(r))) {
      lista.push('Básico');
    }
    if (!lista.some(r => esRolProyectorSala(r))) {
      lista.push('Proyector Sala');
    }
    return lista;
  }, [mapaMaestros]);

  const recargarTodo = useCallback(async () => {
    if (esAdmin || isSuperAdmin) {
      try {
        await asegurarRolesYPermisosIniciales();
      } catch (e) {
        console.warn('No se pudo inicializar roles/permisos por defecto:', e);
      }
    }
    try {
      const [maestros, matriz, users] = await Promise.all([
        cargarTodosLosMaestros(true),
        cargarMatrizPermisos(true),
        cargarUsuariosAutenticacion()
      ]);
      setMapaMaestros(maestros);
      matrizPermisosRef.current = matriz;
      setMatrizPermisosGlobal(matriz);
      setUsuariosAuthGlobal(users);
    } catch (e) {
      console.warn('Aviso al recargar maestros:', e);
    }
  }, [esAdmin, isSuperAdmin]);

  useEffect(() => {
    recargarTodo();
  }, [recargarTodo]);

  // Cargar lista de copias de seguridad y config de Drive solo al entrar en Copias de Seguridad
  useEffect(() => {
    if (currentSection !== 'Copias de Seguridad' || !puedeVerBackups || backupsCargados) {
      return;
    }
    let cancelado = false;
    setCargandoListaDrive(true);
    Promise.all([listarVersionesBackup(), cargarConfigGoogleDrive()])
      .then(([listaBackups, cfgDrive]) => {
        if (cancelado) return;
        if (cfgDrive) {
          setDriveConfig(cfgDrive);
        }
        setVersionesBackup(listaBackups);
        setVersionSeleccionadaId(prev =>
          prev && listaBackups.some(v => v.id === prev)
            ? prev
            : listaBackups[0]?.id || ''
        );
        setBackupsCargados(true);
      })
      .catch(e => {
        console.warn('Aviso al cargar copias de seguridad:', e);
      })
      .finally(() => {
        if (!cancelado) setCargandoListaDrive(false);
      });
    return () => {
      cancelado = true;
    };
  }, [currentSection, puedeVerBackups, backupsCargados]);

  useEffect(() => {
    return registerChangeListener(() => {
      limpiarCacheMaestros();
      recargarTodo();
    });
  }, [registerChangeListener, recargarTodo]);

  useEffect(() => {
    return onCatalogoMaestrosChanged((evt) => {
      if (evt.source === 'external_tab') {
        recargarTodo();
      }
    });
  }, [recargarTodo]);

  const cancelarEdicion = () => {
    setEditingItemId(null);
    setEditingOldValue(null);
    setInputValor('');
    setFestivoFecha('');
    setFestivoMotivo('');
  };

  const seleccionarClave = (sec: string, clv: string) => {
    setCurrentSection(sec);
    setCurrentKey(clv);
    cancelarEdicion();
  };

  const iniciarEdicion = (id: string, valor: string) => {
    setEditingItemId(id);
    setEditingOldValue(valor);
    setInputValor(valor);
    if (currentSection === 'Agenda' && currentKey === 'Horarios Small Groups') {
      const parsed = parsearHorarioSmallGroup(valor);
      setSgDia(parsed.dia);
      setSgHora(parsed.hora);
    } else if (currentSection === 'Agenda' && currentKey === 'Festivos') {
      const parsedFestivo = parsearFestivoMaestro(valor);
      setFestivoFecha(parsedFestivo?.fechaISO || '');
      setFestivoMotivo(parsedFestivo?.motivo || '');
    }
  };

  const handleGuardarItem = async () => {
    if (!puedeEditarActual()) return;
    const esHorariosSG =
      currentSection === 'Agenda' && currentKey === 'Horarios Small Groups';
    const esFestivos =
      currentSection === 'Agenda' && currentKey === 'Festivos';

    let val = '';
    if (esHorariosSG) {
      val = `${sgDia} ${sgHora}`;
    } else if (esFestivos) {
      if (!festivoFecha) {
        alert('Selecciona una fecha para el día festivo.');
        return;
      }
      const parsed = parsearFestivoMaestro(
        festivoMotivo.trim() ? `${festivoFecha} · ${festivoMotivo.trim()}` : festivoFecha
      );
      val = parsed ? parsed.formateado : festivoFecha;
    } else {
      val = inputValor.trim();
    }

    if (!val) {
      alert('Escribe un valor válido.');
      return;
    }

    const esOcupacionMaxima =
      currentSection === 'Agenda' && currentKey === 'Ocupación máxima';
    const esMesesReprogramar =
      currentSection === 'Agenda' && currentKey === 'Meses de margen para reprogramar';
    const esParametroUnicoNumerico = esOcupacionMaxima || esMesesReprogramar;

    if (esOcupacionMaxima) {
      const numVal = parseInt(val, 10);
      if (isNaN(numVal) || numVal < 1) {
        alert('Introduce un número entero mayor o igual a 1 para la ocupación máxima.');
        return;
      }
    }

    if (esMesesReprogramar) {
      const numVal = parseInt(val, 10);
      if (isNaN(numVal) || numVal < 0) {
        alert('Introduce un número entero mayor o igual a 0 para los meses de margen (ej. 1 = mes actual + 1 mes anterior).');
        return;
      }
    }

    setSavingItem(true);
    try {
      const docKey = limpiarNombreDoc(currentKey);
      const docRef = doc(db, 'maestros', docKey);
      const prevSnap = await getDoc(docRef);
      const prevDocData = prevSnap.exists() ? clonarProfundo(prevSnap.data()) : null;

      const itemsCurr = getItemsActuales();
      const targetEditId =
        editingItemId || (esParametroUnicoNumerico && itemsCurr.length > 0 ? itemsCurr[0].id : null);
      const targetOldVal =
        editingOldValue || (esParametroUnicoNumerico && itemsCurr.length > 0 ? itemsCurr[0].valor : null);

      if (esParametroUnicoNumerico) {
        await reordenarValoresMaestro(currentSection, currentKey, [
          { id: String(parseInt(val, 10)), valor: String(parseInt(val, 10)) }
        ]);
      } else {
        await guardarValorMaestro(currentSection, currentKey, val, null, targetEditId);
      }

      if (targetEditId && targetOldVal && targetOldVal !== val && !esParametroUnicoNumerico) {
        await reasignarOQuitarDependencia(currentKey, targetOldVal, val);
      }

      if (currentSection === 'Gestión de Perfiles' && currentKey === 'Roles') {
        const nextMatriz = { ...matrizPermisosGlobal };
        if (editingOldValue && editingOldValue !== val && nextMatriz[editingOldValue]) {
          nextMatriz[val] = nextMatriz[editingOldValue];
          delete nextMatriz[editingOldValue];
          await guardarMatrizPermisos(nextMatriz);
        } else if (!nextMatriz[val]) {
          nextMatriz[val] = PermisosPorDefectoParaRol(val);
          await guardarMatrizPermisos(nextMatriz);
        }
      }

      const nextSnap = await getDoc(docRef);
      const nextDocData = nextSnap.exists() ? clonarProfundo(nextSnap.data()) : null;

      if (nextDocData) {
        const eraEdicion = Boolean(editingItemId);
        pushAction({
          label: eraEdicion
            ? `Editar valor "${val}" en ${currentKey}`
            : `Añadir "${val}" en ${currentKey}`,
          undoOps: [
            prevDocData
              ? { type: 'set', collection: 'maestros', id: docKey, data: prevDocData }
              : { type: 'delete', collection: 'maestros', id: docKey }
          ],
          redoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: nextDocData }],
          showToast: true,
          toastMessage: eraEdicion
            ? `✓ Valor actualizado a "${val}"`
            : `✓ Valor "${val}" añadido a ${currentKey}`
        });
      }

      cancelarEdicion();
      await recargarTodo();
    } catch (e) {
      console.error(e);
      alert('Error al guardar el valor en la base de datos.');
    } finally {
      setSavingItem(false);
    }
  };

  // Drag & Drop reorder
  const handleDropRow = async (targetIdx: number) => {
    const fromIdx = dragIdxRef.current;
    dragIdxRef.current = null;
    if (fromIdx === null || fromIdx === targetIdx || !puedeEditarActual()) return;

    const items = getItemsActuales();
    const [moved] = items.splice(fromIdx, 1);
    items.splice(targetIdx, 0, moved);

    try {
      const docKey = limpiarNombreDoc(currentKey);
      const docRef = doc(db, 'maestros', docKey);
      const prevSnap = await getDoc(docRef);
      const prevDocData = prevSnap.exists() ? clonarProfundo(prevSnap.data()) : null;

      await reordenarValoresMaestro(currentSection, currentKey, items);

      const nextSnap = await getDoc(docRef);
      const nextDocData = nextSnap.exists() ? clonarProfundo(nextSnap.data()) : null;

      if (prevDocData && nextDocData) {
        pushAction({
          label: `Reordenar lista "${currentKey}"`,
          undoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: prevDocData }],
          redoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: nextDocData }],
          showToast: false
        });
      }

      await recargarTodo();
    } catch (e) {
      console.error('Error al reordenar maestro:', e);
      alert('No se pudo guardar el nuevo orden.');
    }
  };

  const iniciarArrastreFilaManual = (idx: number, startEvent?: React.SyntheticEvent) => {
    if (!puedeEditarActual()) return;
    if (startEvent && 'cancelable' in startEvent && startEvent.cancelable) {
      startEvent.preventDefault();
    }
    dragIdxRef.current = idx;
    let targetIdx = idx;

    const actualizarDesdeCoordenadas = (clientX: number, clientY: number) => {
      const el = document.elementFromPoint(clientX, clientY);
      const row = el?.closest('[data-maestro-row-idx]');
      if (row) {
        const overIdx = Number(row.getAttribute('data-maestro-row-idx'));
        if (!isNaN(overIdx)) {
          targetIdx = overIdx;
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.cancelable) ev.preventDefault();
      actualizarDesdeCoordenadas(ev.clientX, ev.clientY);
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length === 0) return;
      if (ev.cancelable) ev.preventDefault();
      const touch = ev.touches[0];
      actualizarDesdeCoordenadas(touch.clientX, touch.clientY);
    };

    const finalizar = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finalizar);
      window.removeEventListener('pointercancel', finalizar);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finalizar);
      window.removeEventListener('touchcancel', finalizar);
      if (dragIdxRef.current !== null && targetIdx !== dragIdxRef.current) {
        handleDropRow(targetIdx);
      } else {
        dragIdxRef.current = null;
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', finalizar);
    window.addEventListener('pointercancel', finalizar);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', finalizar);
    window.addEventListener('touchcancel', finalizar);
  };

  const solicitarBorrado = async (id: string, valor: string) => {
    if (!puedeEditarActual()) return;

    try {
      const deps = await comprobarDependenciasMaestro(currentKey, valor);
      if (deps.length === 0) {
        if (
          !(await confirmarDialogo(
            `¿Seguro que deseas eliminar "${valor}" de "${currentKey}"?\n\nPodrás deshacerlo con Ctrl+Z.`,
            {
              titulo: 'Eliminar valor maestro',
              textoConfirmar: 'Sí, eliminar',
              danger: true
            }
          ))
        ) {
          return;
        }
        const docKey = limpiarNombreDoc(currentKey);
        const docRef = doc(db, 'maestros', docKey);
        const prevSnap = await getDoc(docRef);
        const prevDocData = prevSnap.exists() ? clonarProfundo(prevSnap.data()) : null;

        await eliminarValorMaestro(currentKey, id, valor);

        if (
          currentSection === 'Gestión de Perfiles' &&
          currentKey === 'Roles' &&
          matrizPermisosGlobal[valor]
        ) {
          const nextM = { ...matrizPermisosGlobal };
          delete nextM[valor];
          await guardarMatrizPermisos(nextM);
        }

        const nextSnap = await getDoc(docRef);
        const nextDocData = nextSnap.exists() ? clonarProfundo(nextSnap.data()) : null;

        if (prevDocData && nextDocData) {
          pushAction({
            label: `Eliminar "${valor}" de ${currentKey}`,
            undoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: prevDocData }],
            redoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: nextDocData }],
            showToast: true,
            toastMessage: `🗑️ Valor "${valor}" eliminado de ${currentKey}`
          });
        }

        await recargarTodo();
      } else {
        const otros = getItemsActuales()
          .filter(x => x.id !== id)
          .map(x => x.valor);
        const colsUnicas = [...new Set(deps.map(d => d.coleccion))].join(', ');
        setDepModal({
          open: true,
          itemId: id,
          valor,
          depsCount: deps.length,
          colsStr: colsUnicas,
          accion: 'vaciar',
          nuevoValor: otros[0] || '',
          otherOptions: otros,
          processing: false
        });
      }
    } catch (e) {
      console.error(e);
      alert('Error al comprobar dependencias.');
    }
  };

  const confirmarBorradoConDependencias = async () => {
    if (depModal.accion === 'reasignar' && !depModal.nuevoValor) {
      alert('No hay otro valor disponible para reasignar.');
      return;
    }

    setDepModal(prev => ({ ...prev, processing: true }));
    try {
      const docKey = limpiarNombreDoc(currentKey);
      const docRef = doc(db, 'maestros', docKey);
      const prevSnap = await getDoc(docRef);
      const prevDocData = prevSnap.exists() ? clonarProfundo(prevSnap.data()) : null;

      await reasignarOQuitarDependencia(
        currentKey,
        depModal.valor,
        depModal.accion === 'reasignar' ? depModal.nuevoValor : null
      );
      await eliminarValorMaestro(currentKey, depModal.itemId, depModal.valor);

      const nextSnap = await getDoc(docRef);
      const nextDocData = nextSnap.exists() ? clonarProfundo(nextSnap.data()) : null;

      if (prevDocData && nextDocData) {
        pushAction({
          label: `Eliminar "${depModal.valor}" de ${currentKey}`,
          undoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: prevDocData }],
          redoOps: [{ type: 'set', collection: 'maestros', id: docKey, data: nextDocData }],
          showToast: true,
          toastMessage: `🗑️ Valor "${depModal.valor}" eliminado de ${currentKey}`
        });
      }

      setDepModal(prev => ({ ...prev, open: false, processing: false }));
      await recargarTodo();
    } catch (e) {
      console.error(e);
      alert('Error al actualizar dependencias y eliminar el valor.');
      setDepModal(prev => ({ ...prev, processing: false }));
    }
  };

  // --- Perfiles: Roles y Usuarios ---
  const cambiarRolUsuario = async (docId: string, nuevoRol: string) => {
    if (!esAdmin && !puedeEditarPerfiles) return;
    try {
      const prevUser = usuariosAuthGlobal.find(
        u => u.id === docId || (u.email && u.email.toLowerCase() === docId.toLowerCase())
      );

      const esProyector = esRolProyectorSala(nuevoRol);
      const esBasico = esRolBasico(nuevoRol);
      const updatePayload: any = {
        email: prevUser?.email || (docId.includes('@') ? docId : ''),
        nombre: prevUser?.nombre || docId,
        alias: prevUser?.alias || prevUser?.nombre || docId,
        rol: nuevoRol,
        es_programador: !(esProyector || esBasico)
      };

      // Actualizar estado visual de inmediato
      setUsuariosAuthGlobal(prev =>
        prev.map(u =>
          u.id === docId || (u.email && u.email.toLowerCase() === docId.toLowerCase())
            ? {
                ...u,
                rol: nuevoRol,
                es_programador: !(esProyector || esBasico)
              }
            : u
        )
      );

      const { prevUserDocData, nextUserDocData, targetDocId } =
        await guardarUsuarioAppEnFirestore(docId, updatePayload);
      limpiarCacheProgramadores();

      pushAction({
        label: `Cambiar rol de ${prevUser?.nombre || docId} a "${nuevoRol}"`,
        undoOps: [
          prevUserDocData
            ? {
                type: 'set',
                collection: 'usuarios_app',
                id: targetDocId,
                data: prevUserDocData
              }
            : { type: 'delete', collection: 'usuarios_app', id: targetDocId }
        ],
        redoOps: [
          {
            type: 'set',
            collection: 'usuarios_app',
            id: targetDocId,
            data: nextUserDocData
          }
        ],
        showToast: true,
        toastMessage: `✓ Rol de ${prevUser?.nombre || docId} actualizado a "${nuevoRol}"`
      });

      const users = await cargarUsuariosAutenticacion();
      setUsuariosAuthGlobal(users);
    } catch (e) {
      console.warn('Error al actualizar el rol del usuario:', e);
      alert('No se pudo actualizar el rol del usuario.');
    }
  };

  const vincularNuevoUsuarioAuth = async () => {
    if (!esAdmin && !puedeCrearPerfiles) return;
    const email = newUserEmail.trim().toLowerCase();
    const nombre = newUserNombre.trim();
    const rol = newUserRol;

    if (!email || !email.includes('@')) {
      alert('Introduce un correo electrónico válido.');
      return;
    }
    if (!nombre) {
      alert('Introduce el nombre o alias del usuario.');
      return;
    }
    if (esCorreoSuperAdmin(email)) {
      setNewUserEmail('');
      setNewUserNombre('');
      return;
    }

    try {
      const esProyector = esRolProyectorSala(rol);
      const esBasico = esRolBasico(rol);

      const nuevoDoc = {
        email,
        nombre,
        alias: nombre,
        rol,
        es_programador: !(esProyector || esBasico)
      };

      // Actualización optimista inmediata en la tabla
      setUsuariosAuthGlobal(prev => {
        const filtrados = prev.filter(
          u => u.id.toLowerCase() !== email && (u.email || '').toLowerCase() !== email
        );
        const nuevaLista = [
          ...filtrados,
          {
            id: email,
            email,
            nombre,
            alias: nombre,
            rol,
            es_programador: !(esProyector || esBasico)
          }
        ];
        nuevaLista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
        return nuevaLista;
      });

      setNewUserEmail('');
      setNewUserNombre('');

      const { prevUserDocData, nextUserDocData, targetDocId } =
        await guardarUsuarioAppEnFirestore(email, nuevoDoc);
      limpiarCacheProgramadores();

      pushAction({
        label: `Vincular usuario "${nombre}" (${rol})`,
        undoOps: [
          prevUserDocData
            ? {
                type: 'set',
                collection: 'usuarios_app',
                id: targetDocId,
                data: prevUserDocData
              }
            : { type: 'delete', collection: 'usuarios_app', id: targetDocId }
        ],
        redoOps: [
          {
            type: 'set',
            collection: 'usuarios_app',
            id: targetDocId,
            data: nextUserDocData
          }
        ],
        showToast: true,
        toastMessage: `✓ Usuario "${nombre}" vinculado con rol "${rol}"`
      });

      const users = await cargarUsuariosAutenticacion();
      setUsuariosAuthGlobal(users);
    } catch (e) {
      console.warn('Error al vincular el usuario:', e);
      alert('No se pudo vincular el usuario.');
    }
  };

  // --- Perfiles: Matriz de Permisos ---
  const togglePermisoRol = async (
    rolTarget: string,
    permId: string,
    tipoOp: keyof PermisoAccion,
    checked: boolean
  ) => {
    if ((!esAdmin && !puedeEditarPerfiles) || esRolAdmin(rolTarget)) return;

    const baseActual =
      Object.keys(matrizPermisosRef.current).length > 0
        ? matrizPermisosRef.current
        : matrizPermisosGlobal;
    const prevMatriz = clonarProfundo(baseActual);
    const nextMatriz = clonarProfundo(baseActual);

    const estadoBaseRol = obtenerPermisosRolDesdeMatriz(nextMatriz, rolTarget);
    // Limpiar posibles claves duplicadas con distinta grafía/acento del mismo rol
    Object.keys(nextMatriz).forEach(k => {
      if (k !== rolTarget) {
        const kNorm = k.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const tNorm = rolTarget.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (kNorm === tNorm || (esRolBasico(k) && esRolBasico(rolTarget))) {
          delete nextMatriz[k];
        }
      }
    });

    nextMatriz[rolTarget] = estadoBaseRol;
    if (!nextMatriz[rolTarget][permId] || typeof nextMatriz[rolTarget][permId] !== 'object') {
      nextMatriz[rolTarget][permId] = { ver: false, editar: false, crear: false, borrar: false };
    }

    nextMatriz[rolTarget][permId][tipoOp] = Boolean(checked);

    if (checked && (tipoOp === 'editar' || tipoOp === 'crear' || tipoOp === 'borrar')) {
      nextMatriz[rolTarget][permId].ver = true;
    }
    if (!checked && tipoOp === 'ver') {
      nextMatriz[rolTarget][permId].editar = false;
      nextMatriz[rolTarget][permId].crear = false;
      nextMatriz[rolTarget][permId].borrar = false;
    }

    matrizPermisosRef.current = nextMatriz;
    setMatrizPermisosGlobal(nextMatriz);

    try {
      await guardarMatrizPermisos(nextMatriz);
      pushAction({
        label: `${checked ? 'Activar' : 'Desactivar'} permiso [${tipoOp.toUpperCase()}] "${permId}" en rol "${rolTarget}"`,
        undoOps: [
          {
            type: 'set',
            collection: 'maestros',
            id: 'config_permisos_roles',
            data: { schema_version: 4, roles: prevMatriz }
          }
        ],
        redoOps: [
          {
            type: 'set',
            collection: 'maestros',
            id: 'config_permisos_roles',
            data: { schema_version: 4, roles: nextMatriz }
          }
        ],
        showToast: true,
        toastMessage: `✓ Permisos de "${rolTarget}" actualizados`
      });
    } catch (e) {
      console.error(e);
      matrizPermisosRef.current = prevMatriz;
      setMatrizPermisosGlobal(prevMatriz);
      alert('Error al guardar el cambio de permisos.');
    }
  };

  const restaurarPermisosDefectoRol = async (rolTarget: string) => {
    if ((!esAdmin && !puedeEditarPerfiles) || esRolAdmin(rolTarget)) return;
    if (
      !(await confirmarDialogo(
        `¿Restaurar los permisos recomendados por defecto para el rol "${rolTarget}"?`,
        {
          titulo: 'Restaurar permisos',
          textoConfirmar: 'Sí, restaurar',
          danger: false
        }
      ))
    ) {
      return;
    }

    const baseActual =
      Object.keys(matrizPermisosRef.current).length > 0
        ? matrizPermisosRef.current
        : matrizPermisosGlobal;
    const prevMatriz = clonarProfundo(baseActual);
    const nextMatriz = clonarProfundo(baseActual);
    Object.keys(nextMatriz).forEach(k => {
      if (k !== rolTarget) {
        const kNorm = k.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const tNorm = rolTarget.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (kNorm === tNorm || (esRolBasico(k) && esRolBasico(rolTarget))) {
          delete nextMatriz[k];
        }
      }
    });
    nextMatriz[rolTarget] = PermisosPorDefectoParaRol(rolTarget);

    matrizPermisosRef.current = nextMatriz;
    setMatrizPermisosGlobal(nextMatriz);

    try {
      await guardarMatrizPermisos(nextMatriz);
      pushAction({
        label: `Restaurar permisos por defecto de "${rolTarget}"`,
        undoOps: [
          {
            type: 'set',
            collection: 'maestros',
            id: 'config_permisos_roles',
            data: { schema_version: 4, roles: prevMatriz }
          }
        ],
        redoOps: [
          {
            type: 'set',
            collection: 'maestros',
            id: 'config_permisos_roles',
            data: { schema_version: 4, roles: nextMatriz }
          }
        ],
        showToast: true,
        toastMessage: `↺ Permisos por defecto restaurados para "${rolTarget}"`
      });
    } catch (e) {
      console.error(e);
      matrizPermisosRef.current = prevMatriz;
      setMatrizPermisosGlobal(prevMatriz);
      alert('No se pudieron restaurar los permisos.');
    }
  };

  const handleGenerarCopiaManual = async () => {
    if (!puedeCrearBackups) {
      alert('Tu rol actual no tiene permisos para generar copias de seguridad.');
      return;
    }
    setGenerandoCopia(true);
    setBackupSuccessMsg('');
    setBackupProgressMsg('Generando copia de seguridad...');
    try {
      const nueva = await generarCopiaManual((msg) => setBackupProgressMsg(msg));
      if (nueva.origen === 'gdrive') {
        const listaActualizada = await listarVersionesBackup();
        setVersionesBackup(listaActualizada);
        setVersionSeleccionadaId(nueva.id);
        setBackupsCargados(true);
        setBackupSuccessMsg(`✓ Copia de seguridad guardada en Google Drive (${nueva.fechaFormateada})`);
      } else {
        setBackupSuccessMsg(`✓ Copia de seguridad descargada en tu dispositivo (${nueva.fechaFormateada})`);
      }
      setBackupProgressMsg('');
    } catch (e: any) {
      console.error('Error generando copia manual:', e);
      alert('No se pudo generar la copia de seguridad. Inténtalo de nuevo.');
      setBackupProgressMsg('');
    } finally {
      setGenerandoCopia(false);
    }
  };

  const handleRestaurarCopia = async () => {
    if (!puedeEditarBackups) {
      alert('Tu rol actual no tiene permisos para restaurar copias de seguridad.');
      return;
    }
    const versionObj = versionesBackup.find((v) => v.id === versionSeleccionadaId);
    if (!versionObj) {
      alert('Selecciona primero una versión de la lista.');
      return;
    }

    const ok = await confirmarDialogo(
      `¿Quieres restaurar los datos a la copia del ${versionObj.fechaFormateada}?\n\nLa aplicación volverá exactamente al estado guardado en esa fecha.`,
      {
        titulo: 'Restaurar copia de seguridad',
        textoConfirmar: 'Sí, restaurar',
        danger: true
      }
    );
    if (!ok) return;

    setRestaurandoCopia(true);
    setBackupSuccessMsg('');
    setBackupProgressMsg('Restaurando copia de seguridad...');
    try {
      await restaurarVersionPorId(versionObj.id, (msg) => setBackupProgressMsg(msg));
      limpiarCacheMaestros();
      await recargarTodo();
      setBackupProgressMsg('');
      setBackupSuccessMsg(`✓ Datos restaurados correctamente a la versión del ${versionObj.fechaFormateada}`);
    } catch (err: any) {
      console.error('Error restaurando copia:', err);
      alert(err?.message || 'No se pudo restaurar la copia de seguridad.');
      setBackupProgressMsg('');
    } finally {
      setRestaurandoCopia(false);
    }
  };

  const handleRefrescarListaDrive = async () => {
    setCargandoListaDrive(true);
    try {
      const lista = await listarVersionesBackup();
      setVersionesBackup(lista);
      setBackupsCargados(true);
      setVersionSeleccionadaId(prev =>
        prev && lista.some(v => v.id === prev) ? prev : lista[0]?.id || ''
      );
    } catch (e) {
      console.error('Error actualizando copias desde Google Drive:', e);
    } finally {
      setCargandoListaDrive(false);
    }
  };

  const handleGuardarConfigDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeEditarBackups) return;
    if (!driveConfig.folderId.trim()) {
      alert('Indica el ID o enlace de la carpeta de Google Drive.');
      return;
    }
    setGuardandoConfigDrive(true);
    setBackupProgressMsg('Conectando con Google Drive y leyendo copias...');
    setBackupSuccessMsg('');
    try {
      await guardarConfigGoogleDrive(driveConfig);
      const cfg = await cargarConfigGoogleDrive();
      if (cfg) setDriveConfig(cfg);
      const lista = await listarVersionesBackup();
      setVersionesBackup(lista);
      setVersionSeleccionadaId(lista[0]?.id || '');
      setMostrarConfigDrive(false);
      setBackupProgressMsg('');
      setBackupSuccessMsg(
        `✓ Conectado a Google Drive (${lista.length} ${
          lista.length === 1 ? 'copia encontrada' : 'copias encontradas'
        })`
      );
    } catch (err: any) {
      console.error('Error guardando configuración de Drive:', err);
      alert(err?.message || 'No se pudo conectar con Google Drive.');
      setBackupProgressMsg('');
    } finally {
      setGuardandoConfigDrive(false);
    }
  };

  const itemsActuales = getItemsActuales();
  const editable = puedeEditarActual();
  const puedeCrearActual = puedeCrearEnSeccionActual();
  const puedeRenombrarActual = puedeRenombrarEnSeccionActual();
  const puedeBorrarActual = puedeBorrarEnSeccionActual();
  const esVistaPermisos =
    currentSection === 'Gestión de Perfiles' && currentKey === 'Permisos';
  const esVistaRoles = currentSection === 'Gestión de Perfiles' && currentKey === 'Roles';
  const esVistaBackups = currentSection === 'Copias de Seguridad';
  const esVistaModulosApp =
    isSuperAdmin && currentSection === 'SuperAdmin' && currentKey === 'Módulos de la App';
  const rolesDisponibles = getRolesDisponibles();

  const catalogoPermisosFiltrado = CATALOGO_PERMISOS_APP.filter(p => {
    if (p.id === 'plantillas' && !esModuloActivo('plantillas')) return false;
    if (p.id === 'pantalla_sala' && !esModuloActivo('tv')) return false;
    return true;
  });

  const descPorAccion: Record<string, { categoria: string; descripcion: string }> = {};
  if (esVistaPermisos) {
    catalogoPermisosFiltrado.forEach(p => {
      descPorAccion[p.id] = { categoria: p.categoria, descripcion: p.descripcion };
      descPorAccion[p.nombre.toLowerCase()] = {
        categoria: p.categoria,
        descripcion: p.descripcion
      };
    });
  }

  const totalModulosActivosCount = CATALOGO_MODULOS_APP.filter(
    m => modulosActivos[m.id] !== false
  ).length;

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1>Configuración</h1>
          <div className="header-meta">
            Configura las listas desplegables, maestros y el orden de aparición en toda la aplicación
          </div>
        </div>
      </div>

      <div className="maestros-grid">
        {/* Left Sidebar */}
        <aside className="sidebar-card">
          {isSuperAdmin && (
            <div className="section-group">
              <div className="section-group-title" style={{ color: '#0f766e' }}>
                SuperAdmin
              </div>
              <button
                type="button"
                className={`key-btn ${esVistaModulosApp ? 'active' : ''}`}
                onClick={() => seleccionarClave('SuperAdmin', 'Módulos de la App')}
              >
                <span>Módulos de la App</span>
                <span className="key-count">
                  {totalModulosActivosCount}/{CATALOGO_MODULOS_APP.length}
                </span>
              </button>
            </div>
          )}
          {Object.entries(ESTRUCTURA_MAESTROS).map(([seccion, claves]) => {
            if (seccion === 'Gestión de Perfiles' && !puedeVerPerfiles) return null;
            if (seccion === 'Copias de Seguridad' && !puedeVerBackups) return null;
            if (
              seccion !== 'Gestión de Perfiles' &&
              seccion !== 'Copias de Seguridad' &&
              !puedeVerMaestros
            ) {
              return null;
            }
            const clavesVisibles = claves.filter(clv => {
              if (
                seccion === 'Agenda' &&
                clv === 'Horarios Small Groups' &&
                !esModuloActivo('small_group')
              ) {
                return false;
              }
              return true;
            });
            return (
              <div key={seccion} className="section-group">
                <div className="section-group-title">{seccion}</div>
                {clavesVisibles.map(clv => {
                  const count = mapaMaestros[seccion]?.[clv]?.length || 0;
                  const isActive = seccion === currentSection && clv === currentKey;
                  const esItemBackup = seccion === 'Copias de Seguridad';
                  const esItemPermisos = seccion === 'Gestión de Perfiles' && clv === 'Permisos';
                  return (
                    <button
                      key={clv}
                      type="button"
                      className={`key-btn ${isActive ? 'active' : ''}`}
                      onClick={() => seleccionarClave(seccion, clv)}
                    >
                      <span>{clv}</span>
                      {!esItemPermisos && (
                        <span className="key-count">
                          {esItemBackup ? (backupsCargados ? versionesBackup.length : '·') : count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </aside>

        {/* Right Panel */}
        <section className="card">
          <div className="maestros-header-bar">
            <div>
              <div
                style={{
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px'
                }}
              >
                SECCIÓN · {currentSection.toUpperCase()}
              </div>
              <h2>{currentKey}</h2>
            </div>
            {!esVistaBackups && !esVistaPermisos && !esVistaModulosApp && (
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                {itemsActuales.length} {itemsActuales.length === 1 ? 'valor' : 'valores'}
              </span>
            )}
          </div>

          {!editable && !esVistaPermisos && !esVistaModulosApp && (
            <div className="readonly-banner">
              <span className="ui-icon">🔒</span>
              <span>
                Modo consulta: tu perfil actual no tiene permisos de edición en la sección{' '}
                <strong>{currentSection}</strong>.
              </span>
            </div>
          )}

          {currentSection === 'Agenda' && currentKey === 'Meses de margen para reprogramar' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                background: '#f0fdfa',
                border: '1px solid #99f6e4',
                color: '#0f766e',
                padding: '10px 14px',
                borderRadius: 10,
                fontSize: '0.84rem',
                marginBottom: 14,
                lineHeight: 1.45
              }}
            >
              <span className="ui-icon" style={{ marginTop: 2 }}>ℹ️</span>
              <span>
                <strong>Política de reprogramación:</strong> El valor indica cuántos meses anteriores al mes en curso permiten reprogramar sesiones (por ejemplo, <strong>1</strong> = mes actual + 1 mes anterior). Las sesiones vencidas o sin fecha de meses anteriores a ese límite quedan bloqueadas como <strong>Vencidas</strong> en su fecha original.
              </span>
            </div>
          )}

          {currentSection === 'Agenda' && currentKey === 'Festivos' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                color: '#334155',
                padding: '10px 14px',
                borderRadius: 10,
                fontSize: '0.84rem',
                marginBottom: 14,
                lineHeight: 1.45
              }}
            >
              <span className="ui-icon" style={{ marginTop: 2 }}>📅</span>
              <span>
                <strong>Días Festivos (No laborables):</strong> Los días añadidos aquí se mostrarán sombreados en gris en la pestaña de <strong>Agenda</strong> para identificar fácilmente las jornadas festivas o no laborables.
              </span>
            </div>
          )}

          {!esVistaPermisos && !esVistaBackups && (puedeCrearActual || (editingItemId && puedeRenombrarActual)) && (
            <div className="add-item-bar" style={{ flexWrap: 'wrap' }}>
              {currentSection === 'Agenda' && currentKey === 'Horarios Small Groups' ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 160px' }}>
                    <label
                      style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Día:
                    </label>
                    <select
                      className="form-control"
                      value={sgDia}
                      onChange={e => setSgDia(e.target.value)}
                      style={{ margin: 0, flex: 1 }}
                    >
                      {DIAS_SEMANA_SG.map(d => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 150px' }}>
                    <label
                      style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Hora:
                    </label>
                    <select
                      className="form-control"
                      value={sgHora}
                      onChange={e => setSgHora(e.target.value)}
                      style={{ margin: 0, flex: 1 }}
                    >
                      {HORAS_MEDIA_HORA_SG.map(h => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : currentSection === 'Agenda' && currentKey === 'Festivos' ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 170px' }}>
                    <label
                      style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Fecha:
                    </label>
                    <input
                      type="date"
                      className="form-control"
                      value={festivoFecha}
                      onChange={e => setFestivoFecha(e.target.value)}
                      style={{ margin: 0, flex: 1 }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '2 1 220px' }}>
                    <label
                      style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Motivo (opcional):
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Ej: Año Nuevo, Festivo local..."
                      value={festivoMotivo}
                      onChange={e => setFestivoMotivo(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleGuardarItem();
                        }
                      }}
                      style={{ margin: 0, flex: 1 }}
                    />
                  </div>
                </div>
              ) : (
                <input
                  type={
                    currentSection === 'Agenda' &&
                    (currentKey === 'Ocupación máxima' || currentKey === 'Meses de margen para reprogramar')
                      ? 'number'
                      : 'text'
                  }
                  min={
                    currentSection === 'Agenda' && currentKey === 'Ocupación máxima'
                      ? 1
                      : currentSection === 'Agenda' && currentKey === 'Meses de margen para reprogramar'
                      ? 0
                      : undefined
                  }
                  placeholder={
                    currentSection === 'Agenda' && currentKey === 'Ocupación máxima'
                      ? 'Escribe el valor de ocupación máxima (ej: 6)...'
                      : currentSection === 'Agenda' && currentKey === 'Meses de margen para reprogramar'
                      ? 'Meses anteriores permitidos para reprogramar (ej: 1 = mes actual + anterior)...'
                      : 'Escribe un nuevo valor para esta lista...'
                  }
                  value={inputValor}
                  onChange={e => setInputValor(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleGuardarItem();
                    }
                  }}
                />
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={savingItem}
                onClick={handleGuardarItem}
              >
                {editingItemId ||
                (currentSection === 'Agenda' &&
                  (currentKey === 'Ocupación máxima' || currentKey === 'Meses de margen para reprogramar'))
                  ? 'Guardar valor'
                  : '+ Añadir'}
              </button>
              {editingItemId && (
                <button type="button" className="btn-outline" onClick={cancelarEdicion}>
                  Cancelar
                </button>
              )}
            </div>
          )}

          {!esVistaBackups && !esVistaPermisos && !esVistaModulosApp && (
            <div className="table-responsive">
              <table className="maestros-table">
                <thead>
                  <tr>
                    <th style={{ width: 80 }}>Orden</th>
                    <th>Valor</th>
                    <th style={{ width: 120, textAlign: 'right' }}>Acciones</th>
                  </tr>
                </thead>
              <tbody>
                {itemsActuales.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3}
                      style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 30 }}
                    >
                      No hay valores registrados en esta lista.
                    </td>
                  </tr>
                ) : (
                  itemsActuales.map((item, idx) => {
                    const metaPermiso = esVistaPermisos
                      ? descPorAccion[item.id] || descPorAccion[item.valor.toLowerCase()]
                      : null;

                    return (
                      <tr
                        key={item.id}
                        className="maestros-row"
                        data-maestro-row-idx={idx}
                        draggable={puedeRenombrarActual}
                        onDragStart={() => {
                          dragIdxRef.current = idx;
                        }}
                        onDragOver={e => e.preventDefault()}
                        onDrop={() => handleDropRow(idx)}
                      >
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {puedeRenombrarActual && (
                              <span
                                className="drag-handle"
                                title="Arrastra para cambiar el orden"
                                onPointerDown={e => {
                                  if (e.pointerType === 'touch' || e.pointerType === 'pen') {
                                    iniciarArrastreFilaManual(idx, e);
                                  }
                                }}
                                onTouchStart={e => iniciarArrastreFilaManual(idx, e)}
                              >
                                ⋮⋮
                              </span>
                            )}
                            <span className="order-badge">{idx + 1}</span>
                          </div>
                        </td>
                        <td>
                          <strong>{item.valor}</strong>
                          {metaPermiso && (
                            <>
                              <span
                                style={{
                                  marginLeft: 8,
                                  fontSize: '0.7rem',
                                  background: '#f0fdfa',
                                  color: '#0d7488',
                                  border: '1px solid #ccfbf1',
                                  padding: '2px 7px',
                                  borderRadius: 10,
                                  fontWeight: 700
                                }}
                              >
                                {metaPermiso.categoria}
                              </span>
                              <div
                                style={{
                                  fontSize: '0.78rem',
                                  color: 'var(--text-muted)',
                                  marginTop: 2
                                }}
                              >
                                {metaPermiso.descripcion}
                              </div>
                            </>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {puedeRenombrarActual || puedeBorrarActual ? (
                            <div className="action-btns" style={{ justifyContent: 'flex-end' }}>
                              {puedeRenombrarActual && (
                                <button
                                  type="button"
                                  className="btn-icon"
                                  title="Renombrar"
                                  onClick={() => iniciarEdicion(item.id, item.valor)}
                                >
                                  <span className="ui-icon">✏️</span>
                                  <span>Editar</span>
                                </button>
                              )}
                              {puedeBorrarActual && (
                                <button
                                  type="button"
                                  className="btn-icon danger"
                                  title="Eliminar"
                                  onClick={() => solicitarBorrado(item.id, item.valor)}
                                >
                                  <svg
                                    width="15"
                                    height="15"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <polyline points="3 6 5 6 21 6" />
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                  </svg>
                                </button>
                              )}
                            </div>
                          ) : esVistaPermisos ? (
                            <span
                              style={{
                                color: '#0369a1',
                                background: '#e0f2fe',
                                padding: '3px 8px',
                                borderRadius: 6,
                                fontSize: '0.72rem',
                                fontWeight: 700
                              }}
                            >
                              Acción del sistema
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                              Solo lectura
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}

          {/* Extra Panel: SuperAdmin Módulos de la App */}
          {esVistaModulosApp && <ModulosAppSuperAdminPanel />}

          {/* Extra Panel: Copias de Seguridad */}
          {esVistaBackups && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {backupProgressMsg && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: '#f0fdfa',
                    border: '1px solid #99f6e4',
                    color: '#0f766e',
                    padding: '12px 16px',
                    borderRadius: 10,
                    fontWeight: 700,
                    fontSize: '0.88rem'
                  }}
                >
                  <span className="ui-icon">⏳</span>
                  <span>{backupProgressMsg}</span>
                </div>
              )}

              {backupSuccessMsg && (
                <div
                  style={{
                    background: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    color: '#166534',
                    padding: '12px 16px',
                    borderRadius: 10,
                    fontWeight: 700,
                    fontSize: '0.88rem'
                  }}
                >
                  {backupSuccessMsg}
                </div>
              )}

              {/* Bloque 1: Generar copia manual */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: '20px'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 16,
                    flexWrap: 'wrap'
                  }}
                >
                  <div>
                    <h3 style={{ margin: '0 0 6px 0', fontSize: '1.05rem' }}>
                      Copia de seguridad manual
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                      Guarda una copia con los datos actuales para poder volver a este punto cuando lo necesites.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!puedeCrearBackups || generandoCopia || restaurandoCopia}
                    onClick={handleGenerarCopiaManual}
                    style={{ whiteSpace: 'nowrap', padding: '10px 18px' }}
                  >
                    {generandoCopia ? 'Guardando copia...' : 'Generar copia manual'}
                  </button>
                </div>
              </div>

              {/* Bloque 2: Restaurar copia de seguridad (lee de Google Drive) */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: '20px'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: 12,
                    flexWrap: 'wrap',
                    marginBottom: 14
                  }}
                >
                  <div>
                    <h3 style={{ margin: '0 0 6px 0', fontSize: '1.05rem' }}>
                      Restaurar copia de seguridad
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                      Selecciona una copia de tu carpeta de Google Drive por su fecha y pulsa en Restaurar.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {driveConfig.folderId && (
                      <button
                        type="button"
                        className="btn-outline"
                        disabled={cargandoListaDrive || generandoCopia || restaurandoCopia}
                        onClick={handleRefrescarListaDrive}
                        style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                        title="Volver a leer las copias de Google Drive"
                      >
                        {cargandoListaDrive ? (
                          <>
                            <span className="ui-icon">⏳</span>
                            <span>Leyendo Drive...</span>
                          </>
                        ) : (
                          <>
                            <span className="ui-icon">🔄</span>
                            <span>Actualizar lista</span>
                          </>
                        )}
                      </button>
                    )}
                    {puedeEditarBackups && (
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setMostrarConfigDrive(!mostrarConfigDrive)}
                        style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                      >
                        {driveConfig.folderId ? (
                          <>
                            <span className="ui-icon">⚙️</span>
                            <span>Conexión guardada</span>
                          </>
                        ) : (
                          <>
                            <span className="ui-icon">☁️</span>
                            <span>Conectar Google Drive</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {mostrarConfigDrive && puedeEditarBackups && (
                  <form
                    onSubmit={handleGuardarConfigDrive}
                    style={{
                      background: '#f8fafc',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 16,
                      marginBottom: 16
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.9rem', marginBottom: 6 }}>
                      <span className="ui-icon">☁️</span>
                      <span>Conexión con carpeta de Google Drive (guardada permanentemente)</span>
                    </div>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 0, marginBottom: 12 }}>
                      Estos datos quedan guardados en la base de datos: <strong>solo necesitas configurarlos una vez</strong> y se mantendrán en todos tus inicios de sesión y dispositivos.
                    </p>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 10,
                        marginBottom: 12
                      }}
                    >
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ fontSize: '0.78rem', fontWeight: 600, display: 'block', marginBottom: 4 }}>
                          ID o enlace de la carpeta de Google Drive (GDRIVE_FOLDER_ID) *
                        </label>
                        <input
                          type="text"
                          className="form-control"
                          required
                          placeholder="Ej: 1AbC2dEfG3hIjK..."
                          value={driveConfig.folderId}
                          onChange={e => setDriveConfig(prev => ({ ...prev, folderId: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.78rem', fontWeight: 600, display: 'block', marginBottom: 4 }}>
                          Client ID (GDRIVE_CLIENT_ID)
                        </label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="OAuth Client ID..."
                          value={driveConfig.clientId}
                          onChange={e => setDriveConfig(prev => ({ ...prev, clientId: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.78rem', fontWeight: 600, display: 'block', marginBottom: 4 }}>
                          Client Secret (GDRIVE_CLIENT_SECRET)
                        </label>
                        <input
                          type="password"
                          className="form-control"
                          placeholder="OAuth Client Secret..."
                          value={driveConfig.clientSecret}
                          onChange={e => setDriveConfig(prev => ({ ...prev, clientSecret: e.target.value }))}
                        />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={{ fontSize: '0.78rem', fontWeight: 600, display: 'block', marginBottom: 4 }}>
                          Refresh Token (GDRIVE_REFRESH_TOKEN)
                        </label>
                        <input
                          type="password"
                          className="form-control"
                          placeholder="OAuth Refresh Token..."
                          value={driveConfig.refreshToken}
                          onChange={e => setDriveConfig(prev => ({ ...prev, refreshToken: e.target.value }))}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setMostrarConfigDrive(false)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="btn-primary"
                        disabled={guardandoConfigDrive}
                      >
                        {guardandoConfigDrive ? 'Conectando...' : 'Guardar y leer copias de Drive'}
                      </button>
                    </div>
                  </form>
                )}

                {versionesBackup.length === 0 ? (
                  <div
                    style={{
                      padding: '14px 16px',
                      background: '#f8fafc',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      fontSize: '0.85rem',
                      color: 'var(--text-muted)'
                    }}
                  >
                    {!driveConfig.folderId ? (
                      <>
                        Para listar las copias que tienes en Google Drive, pulsa en{' '}
                        <strong>"☁️ Conectar Google Drive"</strong> (o ejecuta una vez el flujo de GitHub Actions para que se vincule automáticamente).
                      </>
                    ) : (
                      <>
                        No se encontraron archivos de copia en la carpeta de Google Drive. Pulsa en{' '}
                        <strong>"Generar copia manual"</strong> o en <strong>"🔄 Actualizar lista"</strong>.
                      </>
                    )}
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      flexWrap: 'wrap'
                    }}
                  >
                    <select
                      className="form-control"
                      style={{
                        flex: '1 1 280px',
                        minHeight: 42,
                        fontSize: '0.9rem',
                        fontWeight: 600
                      }}
                      disabled={!puedeEditarBackups || generandoCopia || restaurandoCopia}
                      value={versionSeleccionadaId}
                      onChange={(e) => setVersionSeleccionadaId(e.target.value)}
                    >
                      {versionesBackup.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.fechaFormateada}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className="btn-outline"
                      disabled={!puedeEditarBackups || generandoCopia || restaurandoCopia || !versionSeleccionadaId}
                      onClick={handleRestaurarCopia}
                      style={{
                        whiteSpace: 'nowrap',
                        minHeight: 42,
                        padding: '0 20px',
                        fontWeight: 700
                      }}
                    >
                      {restaurandoCopia ? 'Restaurando...' : 'Restaurar'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Extra Panel: Roles */}
          {esVistaRoles && (
            <div
              style={{
                marginTop: 28,
                paddingTop: 22,
                borderTop: '2px solid var(--border)'
              }}
            >
              <div className="maestros-header-bar" style={{ marginBottom: 14 }}>
                <div>
                  <div
                    style={{
                      fontSize: '0.75rem',
                      color: 'var(--accent-dark)',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px'
                    }}
                  >
                    CUENTAS VINCULADAS A FIREBASE AUTHENTICATION
                  </div>
                  <h3 style={{ margin: '4px 0 0 0', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="ui-icon">👤</span>
                    <span>Usuarios de Autenticación y Asignación de Rol</span>
                  </h3>
                </div>
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  {usuariosAuthGlobal.length} usuarios registrados
                </span>
              </div>

              <div className="table-responsive" style={{ marginBottom: 18 }}>
                <table className="maestros-table">
                  <thead>
                    <tr>
                      <th>Nombre / Alias</th>
                      <th>Correo (Auth)</th>
                      <th>Programador</th>
                      <th style={{ width: 220 }}>Rol Asignado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usuariosAuthGlobal.map(u => {
                      const esProyector =
                        esRolProyectorSala(u.rol) ||
                        esCorreoProyectorSala(u.email || u.id);
                      const esBasico = esRolBasico(u.rol);
                      const rolEfectivo = esProyector ? 'Proyector Sala' : u.rol;
                      const opcionesRol = [...rolesDisponibles];
                      if (rolEfectivo && !opcionesRol.includes(rolEfectivo)) {
                        opcionesRol.push(rolEfectivo);
                      }

                      return (
                        <tr key={u.id} className="maestros-row">
                          <td>
                            <strong>{u.nombre}</strong>
                            {u.alias && u.alias !== u.nombre ? ` (${u.alias})` : ''}
                          </td>
                          <td style={{ fontFamily: 'monospace', fontSize: '0.82rem' }}>
                            {u.email || u.id}
                          </td>
                          <td>
                            {esProyector ? (
                              <span
                                className="pill"
                                style={{
                                  background: '#f1f5f9',
                                  color: '#64748b',
                                  border: '1px solid #cbd5e1'
                                }}
                              >
                                Solo Proyección
                              </span>
                            ) : esBasico ? (
                              <span
                                className="pill"
                                style={{
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  border: '1px solid #bae6fd'
                                }}
                              >
                                Planificación Hoy
                              </span>
                            ) : (
                              <span className="pill status-activo">Entrenador / Staff</span>
                            )}
                          </td>
                          <td>
                            <select
                              className="form-control"
                              style={{
                                minHeight: 36,
                                padding: '6px 10px',
                                fontSize: '0.85rem',
                                fontWeight: 600
                              }}
                              disabled={!esAdmin && !puedeEditarPerfiles}
                              value={rolEfectivo}
                              onChange={e => cambiarRolUsuario(u.id, e.target.value)}
                            >
                              {opcionesRol.map(r => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(esAdmin || puedeCrearPerfiles) && (
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 16
                  }}
                >
                  <div
                    style={{
                      fontSize: '0.85rem',
                      fontWeight: 700,
                      marginBottom: 10,
                      color: 'var(--text-main)'
                    }}
                  >
                    + Vincular Usuario Registrado en Firebase Authentication
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.3fr 1fr 1fr auto',
                      gap: 10,
                      alignItems: 'end'
                    }}
                  >
                    <div>
                      <label
                        style={{
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                          display: 'block',
                          marginBottom: 4
                        }}
                      >
                        Correo electrónico (Firebase Auth)
                      </label>
                      <input
                        type="email"
                        className="form-control"
                        placeholder="usuario@goandtrain.com"
                        style={{ minHeight: 38 }}
                        value={newUserEmail}
                        onChange={e => setNewUserEmail(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            vincularNuevoUsuarioAuth();
                          }
                        }}
                      />
                    </div>
                    <div>
                      <label
                        style={{
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                          display: 'block',
                          marginBottom: 4
                        }}
                      >
                        Nombre / Alias
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Ej: Maite"
                        style={{ minHeight: 38 }}
                        value={newUserNombre}
                        onChange={e => setNewUserNombre(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            vincularNuevoUsuarioAuth();
                          }
                        }}
                      />
                    </div>
                    <div>
                      <label
                        style={{
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          color: 'var(--text-muted)',
                          display: 'block',
                          marginBottom: 4
                        }}
                      >
                        Rol a asignar
                      </label>
                      <select
                        className="form-control"
                        style={{ minHeight: 38 }}
                        value={newUserRol}
                        onChange={e => setNewUserRol(e.target.value)}
                      >
                        {rolesDisponibles.map(r => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ height: 38 }}
                      onClick={vincularNuevoUsuarioAuth}
                    >
                      + Vincular
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Extra Panel: Matriz de Permisos */}
          {esVistaPermisos && (
            <div>
              <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginTop: 0, marginBottom: 16 }}>
                Selecciona un rol en las pestañas para configurar sus permisos. Al activar o desactivar cualquier casilla, el cambio se aplica inmediatamente en tiempo real a todos los usuarios con ese rol.
              </p>

              {/* Pestañas de Roles */}
              <div className="perm-role-tabs">
                {rolesDisponibles.map(r => {
                  const active = r === rolSeleccionadoPermisos;
                  const mapaR = obtenerPermisosRolDesdeMatriz(matrizPermisosGlobal, r);
                  const totalChecks = catalogoPermisosFiltrado.length * 4;
                  let activosCount = 0;
                  if (esRolAdmin(r)) {
                    activosCount = totalChecks;
                  } else {
                    catalogoPermisosFiltrado.forEach(p => {
                      const obj = mapaR[p.id] || {
                        ver: false,
                        editar: false,
                        crear: false,
                        borrar: false
                      };
                      if (obj.ver) activosCount++;
                      if (obj.editar) activosCount++;
                      if (obj.crear) activosCount++;
                      if (obj.borrar) activosCount++;
                    });
                  }

                  return (
                    <button
                      key={r}
                      type="button"
                      className={`perm-role-tab ${active ? 'active' : ''}`}
                      onClick={() => setRolSeleccionadoPermisos(r)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="ui-icon">👤</span>
                        <span>{r}</span>
                      </span>
                      <span className="role-badge">
                        {activosCount}/{totalChecks}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(() => {
                const rolActivo = rolesDisponibles.includes(rolSeleccionadoPermisos)
                  ? rolSeleccionadoPermisos
                  : rolesDisponibles[0];
                const isTargetAdmin = esRolAdmin(rolActivo);
                const isTargetProyector = esRolProyectorSala(rolActivo);
                const mapaRolActual = obtenerPermisosRolDesdeMatriz(matrizPermisosGlobal, rolActivo);

                const porCategoria: Record<string, typeof CATALOGO_PERMISOS_APP> = {};
                catalogoPermisosFiltrado.forEach(p => {
                  if (!porCategoria[p.categoria]) porCategoria[p.categoria] = [];
                  porCategoria[p.categoria].push(p);
                });

                return (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: '#f8fafc',
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        padding: '12px 16px',
                        marginBottom: 16,
                        flexWrap: 'wrap',
                        gap: 10
                      }}
                    >
                      <div>
                        <div
                          style={{
                            fontSize: '0.95rem',
                            fontWeight: 800,
                            color: 'var(--text-main)'
                          }}
                        >
                          Configurando permisos del rol:{' '}
                          <span style={{ color: 'var(--accent-dark)' }}>{rolActivo}</span>
                          {isTargetAdmin && (
                            <span
                              className="pill status-activo"
                              style={{ marginLeft: 8, fontSize: '0.72rem' }}
                            >
                              Acceso Total Fijo
                            </span>
                          )}
                          {isTargetProyector && (
                            <span
                              className="pill"
                              style={{
                                marginLeft: 8,
                                fontSize: '0.72rem',
                                background: '#e0f2fe',
                                color: '#0369a1'
                              }}
                            >
                              Perfil TV / Sala
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          {isTargetAdmin
                            ? 'El rol administrador dispone siempre de todos los permisos (Ver, Editar, Crear y Borrar).'
                            : 'Marca o desmarca las casillas para habilitar o restringir cada tipo de operación en este rol.'}
                        </div>
                      </div>
                      {(esAdmin || puedeEditarPerfiles) && !isTargetAdmin && (
                        <button
                          type="button"
                          className="btn-outline"
                          style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                          onClick={() => restaurarPermisosDefectoRol(rolActivo)}
                        >
                          <span className="ui-icon">↺</span>
                          <span>Restaurar valores por defecto</span>
                        </button>
                      )}
                    </div>

                    <div className="table-responsive">
                      <table className="maestros-table perm-matrix-table">
                        <thead>
                          <tr>
                            <th style={{ minWidth: 280 }}>Acción / Módulo del Sistema</th>
                            <th style={{ width: 95 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                <span className="ui-icon">👁️</span>
                                <span>Ver</span>
                              </span>
                            </th>
                            <th style={{ width: 95 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                <span className="ui-icon">✏️</span>
                                <span>Editar</span>
                              </span>
                            </th>
                            <th style={{ width: 95 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                <span className="ui-icon">➕</span>
                                <span>Crear</span>
                              </span>
                            </th>
                            <th style={{ width: 95 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                <span className="ui-icon">🗑️</span>
                                <span>Borrar</span>
                              </span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(porCategoria).map(([cat, acciones]) => (
                            <React.Fragment key={cat}>
                              <tr>
                                <td
                                  colSpan={5}
                                  style={{
                                    background: '#f0fdfa',
                                    color: '#0d7488',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.6px',
                                    padding: '8px 14px'
                                  }}
                                >
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <span className="ui-icon">📂</span>
                                    <span>{cat}</span>
                                  </span>
                                </td>
                              </tr>
                              {acciones.map(p => {
                                const estadoPerm = isTargetAdmin
                                  ? { ver: true, editar: true, crear: true, borrar: true }
                                  : mapaRolActual[p.id] || {
                                      ver: false,
                                      editar: false,
                                      crear: false,
                                      borrar: false
                                    };
                                const disabledAttr = (!esAdmin && !puedeEditarPerfiles) || isTargetAdmin;

                                return (
                                  <tr key={p.id} className="maestros-row">
                                    <td>
                                      <strong>{p.nombre}</strong>
                                      <div
                                        style={{
                                          fontSize: '0.76rem',
                                          color: 'var(--text-muted)',
                                          marginTop: 2
                                        }}
                                      >
                                        {p.descripcion}
                                      </div>
                                    </td>
                                    {(['ver', 'editar', 'crear', 'borrar'] as const).map(op => (
                                      <td key={op}>
                                        <input
                                          type="checkbox"
                                          className="perm-check"
                                          checked={Boolean(estadoPerm[op])}
                                          disabled={disabledAttr}
                                          onChange={e =>
                                            togglePermisoRol(
                                              rolActivo,
                                              p.id,
                                              op,
                                              e.target.checked
                                            )
                                          }
                                        />
                                      </td>
                                    ))}
                                  </tr>
                                );
                              })}
                            </React.Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </section>
      </div>

      {/* Modal Dependencias */}
      {depModal.open && (
        <div className="modal-overlay" style={{ display: 'flex' }}>
          <div className="modal-content small">
            <button
              type="button"
              className="modal-close"
              onClick={() => setDepModal(prev => ({ ...prev, open: false }))}
            >
              ×
            </button>
            <div className="modal-header">
              <h2>
                <span className="ui-icon">⚠️</span>
                <span>Valor en uso</span>
              </h2>
              <p>
                El valor <strong>"{depModal.valor}"</strong> se está utilizando actualmente en{' '}
                <strong>{depModal.depsCount}</strong> registro(s) ({depModal.colsStr}).
              </p>
            </div>

            <div className="form-group">
              <label>¿Qué deseas hacer con los registros que usan este valor?</label>
              <label className="radio-option" style={{ marginTop: 8 }}>
                <input
                  type="radio"
                  name="depAccion"
                  value="vaciar"
                  checked={depModal.accion === 'vaciar'}
                  onChange={() => setDepModal(prev => ({ ...prev, accion: 'vaciar' }))}
                />
                <span>Dejar el campo vacío en esos registros</span>
              </label>
              <label className="radio-option" style={{ marginTop: 8 }}>
                <input
                  type="radio"
                  name="depAccion"
                  value="reasignar"
                  checked={depModal.accion === 'reasignar'}
                  onChange={() => setDepModal(prev => ({ ...prev, accion: 'reasignar' }))}
                />
                <span>Reasignar a otro valor existente:</span>
              </label>
              <select
                className="form-control"
                style={{ marginTop: 8 }}
                disabled={depModal.accion !== 'reasignar'}
                value={depModal.nuevoValor}
                onChange={e =>
                  setDepModal(prev => ({ ...prev, nuevoValor: e.target.value }))
                }
              >
                {depModal.otherOptions.map(o => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn-outline"
                onClick={() => setDepModal(prev => ({ ...prev, open: false }))}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={depModal.processing}
                onClick={confirmarBorradoConDependencias}
              >
                {depModal.processing ? 'Procesando...' : 'Aplicar y Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
