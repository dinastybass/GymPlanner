import {
  doc,
  getDocFromServer,
  setDoc as fbSetDoc,
  updateDoc as fbUpdateDoc,
  deleteDoc as fbDeleteDoc,
  writeBatch as fbWriteBatch,
  enableNetwork,
  disableNetwork,
  waitForPendingWrites,
  DocumentReference,
  CollectionReference,
  SetOptions,
  Firestore,
  Timestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import { invalidarCatalogoCache } from './catalogCacheService';

export interface PendingOfflineMutation {
  key: string; // `${collection}/${docId}`
  collection: string;
  docId: string;
  type: 'set' | 'update' | 'delete';
  merge?: boolean;
  data?: Record<string, any>;
  updatedAtMs: number;
  fieldTimestamps: Record<string, number>;
}

export interface OfflineSyncStatus {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  justSynced: boolean;
  lastSyncedCount: number;
  syncError: string | null;
}

const STORAGE_KEY_PENDING_OPS = 'gym_offline_pending_ops_v1';
const WRITE_SERVER_CONFIRM_TIMEOUT_MS = 7000;
const AUTO_RETRY_INTERVAL_MS = 15000;

const TRACKED_COLLECTIONS = new Set([
  'agenda_sesiones',
  'clientes',
  'ejercicios',
  'plantillas_sesiones',
  'progreso_clientes',
  'maestros',
  'usuarios_app'
]);

const NON_RETRYABLE_ERROR_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'failed-precondition',
  'out-of-range'
]);

let isBrowserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let isCurrentlySyncing = false;
let justSyncedFlag = false;
let lastSyncedCountVal = 0;
let lastSyncError: string | null = null;
let justSyncedTimer: ReturnType<typeof setTimeout> | null = null;

const statusListeners = new Set<(status: OfflineSyncStatus) => void>();

function isRetryableFirestoreError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  if (NON_RETRYABLE_ERROR_CODES.has(code)) return false;
  return true;
}

function formatFriendlySyncError(err: any): string {
  const code = String(err?.code || '').toLowerCase();
  if (code === 'resource-exhausted') {
    return 'Límite diario de consultas temporalmente alcanzado. Reintentando guardar automáticamente...';
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return 'Conexión inestable. Guardado en este dispositivo y reintentando sincronizar...';
  }
  if (code === 'permission-denied' || code === 'unauthenticated') {
    return 'Tu sesión ha caducado o no tienes permiso para guardar este cambio. Vuelve a iniciar sesión.';
  }
  return 'Guardado pendiente de confirmación en la nube. Pulsa aquí para reintentar.';
}

function serializeForStorage(val: any): any {
  if (val === null || val === undefined) return val;
  if (val instanceof Date) {
    return { __offline_date__: val.toISOString() };
  }
  if (val instanceof Timestamp || (typeof val === 'object' && typeof val.toDate === 'function')) {
    try {
      return { __offline_date__: val.toDate().toISOString() };
    } catch {
      return val;
    }
  }
  if (Array.isArray(val)) {
    return val.map(serializeForStorage);
  }
  if (typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeForStorage(v);
    }
    return out;
  }
  return val;
}

function deserializeFromStorage(val: any): any {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeFromStorage);
  }
  if (typeof val === 'object') {
    if (typeof val.__offline_date__ === 'string') {
      const d = new Date(val.__offline_date__);
      return isNaN(d.getTime()) ? val.__offline_date__ : d;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deserializeFromStorage(v);
    }
    return out;
  }
  return val;
}

function leerColaPendiente(): Map<string, PendingOfflineMutation> {
  const map = new Map<string, PendingOfflineMutation>();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PENDING_OPS);
    if (!raw) return map;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item && item.key && item.collection && item.docId) {
          if (item.collection === 'usuarios_app') continue;
          map.set(item.key, {
            ...item,
            data: item.data ? deserializeFromStorage(item.data) : undefined,
            fieldTimestamps: item.fieldTimestamps || {}
          });
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

function guardarColaPendiente(map: Map<string, PendingOfflineMutation>) {
  try {
    const serialized = Array.from(map.values()).map(item => ({
      ...item,
      data: item.data ? serializeForStorage(item.data) : undefined
    }));
    if (serialized.length === 0) {
      localStorage.removeItem(STORAGE_KEY_PENDING_OPS);
    } else {
      localStorage.setItem(STORAGE_KEY_PENDING_OPS, JSON.stringify(serialized));
    }
  } catch {
    // ignore storage quota errors
  }
}

const pendingOpsMap = leerColaPendiente();

export function getOfflineSyncStatus(): OfflineSyncStatus {
  return {
    isOnline: isBrowserOnline,
    pendingCount: pendingOpsMap.size,
    isSyncing: isCurrentlySyncing,
    justSynced: justSyncedFlag,
    lastSyncedCount: lastSyncedCountVal,
    syncError: lastSyncError
  };
}

function notifyStatusListeners() {
  const snapshot = getOfflineSyncStatus();
  statusListeners.forEach(fn => {
    try {
      fn(snapshot);
    } catch {
      // ignore listener error
    }
  });
}

export function subscribeOfflineSyncStatus(
  listener: (status: OfflineSyncStatus) => void
): () => void {
  statusListeners.add(listener);
  listener(getOfflineSyncStatus());
  return () => {
    statusListeners.delete(listener);
  };
}

function marcarSincronizadoBrevemente(count: number) {
  if (count <= 0) return;
  lastSyncedCountVal = count;
  justSyncedFlag = true;
  lastSyncError = null;
  if (justSyncedTimer) clearTimeout(justSyncedTimer);
  justSyncedTimer = setTimeout(() => {
    justSyncedFlag = false;
    notifyStatusListeners();
  }, 3500);
}

function extraerInfoRef(ref: DocumentReference<any>): {
  collectionName: string;
  docId: string;
  key: string;
} {
  const pathParts = ref.path.split('/');
  const docId = ref.id || pathParts[pathParts.length - 1] || '';
  const collectionName = pathParts.length >= 2 ? pathParts[pathParts.length - 2] : '';
  return {
    collectionName,
    docId,
    key: `${collectionName}/${docId}`
  };
}

/**
 * Sella cada mutación con `updated_at_ms` y marcas de tiempo por campo (`_field_ts`)
 * para resolver conflictos priorizando siempre el último cambio por hora exacta.
 */
function enriquecerPayloadConTimestamps(
  collectionName: string,
  rawData: Record<string, any>
): {
  enrichedData: Record<string, any>;
  nowMs: number;
  fieldTimestamps: Record<string, number>;
} {
  const nowMs = Date.now();
  const fieldTimestamps: Record<string, number> = {};

  if (!rawData || typeof rawData !== 'object') {
    return { enrichedData: rawData, nowMs, fieldTimestamps };
  }

  for (const k of Object.keys(rawData)) {
    if (k === 'updated_at_ms' || k === '_field_ts') continue;
    fieldTimestamps[k] = nowMs;
  }

  // En colecciones de maestros y usuarios_app no añadimos metadatos extra
  if (
    collectionName === 'maestros' ||
    collectionName === 'usuarios_app' ||
    !TRACKED_COLLECTIONS.has(collectionName)
  ) {
    return { enrichedData: { ...rawData }, nowMs, fieldTimestamps };
  }

  const prevFieldTs =
    rawData._field_ts && typeof rawData._field_ts === 'object' ? rawData._field_ts : {};

  const enrichedData: Record<string, any> = {
    ...rawData,
    updated_at_ms: nowMs,
    _field_ts: {
      ...prevFieldTs,
      ...fieldTimestamps
    }
  };

  return { enrichedData, nowMs, fieldTimestamps };
}

function registrarMutacionEnCola(params: {
  collectionName: string;
  docId: string;
  type: 'set' | 'update' | 'delete';
  data?: Record<string, any>;
  merge?: boolean;
  nowMs: number;
  fieldTimestamps: Record<string, number>;
}): string {
  const { collectionName, docId, type, data, merge, nowMs, fieldTimestamps } = params;
  const key = `${collectionName}/${docId}`;
  if (collectionName === 'usuarios_app') return key;

  const existing = pendingOpsMap.get(key);

  if (type === 'delete') {
    pendingOpsMap.set(key, {
      key,
      collection: collectionName,
      docId,
      type: 'delete',
      updatedAtMs: nowMs,
      fieldTimestamps: {}
    });
  } else if (existing && existing.type !== 'delete') {
    const mergedData = {
      ...(existing.data || {}),
      ...(data || {}),
      updated_at_ms: nowMs,
      _field_ts: {
        ...(existing.fieldTimestamps || {}),
        ...fieldTimestamps
      }
    };
    const mergedFieldTs = {
      ...(existing.fieldTimestamps || {}),
      ...fieldTimestamps
    };
    pendingOpsMap.set(key, {
      key,
      collection: collectionName,
      docId,
      type: existing.type === 'set' && !existing.merge ? 'set' : type,
      merge: existing.type === 'set' && !existing.merge ? false : Boolean(merge ?? true),
      data: mergedData,
      updatedAtMs: nowMs,
      fieldTimestamps: mergedFieldTs
    });
  } else {
    pendingOpsMap.set(key, {
      key,
      collection: collectionName,
      docId,
      type,
      merge,
      data,
      updatedAtMs: nowMs,
      fieldTimestamps
    });
  }

  guardarColaPendiente(pendingOpsMap);
  notifyStatusListeners();
  return key;
}

function confirmarMutacionSincronizada(keys: string[], timestampAtStart: number) {
  let removedCount = 0;
  for (const key of keys) {
    const current = pendingOpsMap.get(key);
    if (current && current.updatedAtMs <= timestampAtStart) {
      pendingOpsMap.delete(key);
      removedCount++;
    }
  }
  if (removedCount > 0) {
    guardarColaPendiente(pendingOpsMap);
    if (pendingOpsMap.size === 0) {
      lastSyncError = null;
      if (isCurrentlySyncing) {
        isCurrentlySyncing = false;
        marcarSincronizadoBrevemente(removedCount);
      }
    }
    notifyStatusListeners();
  }
}

/**
 * Ejecuta una escritura en Firestore garantizando persistencia real:
 * - Siempre registra la mutación en cola local ANTES de enviarla (para no perder nunca cambios en iPad/WiFi inestable).
 * - Cuando hay conexión, espera confirmación real del servidor (hasta 7 segundos).
 * - Si confirma, limpia de la cola.
 * - Si hay error de permisos/validación, limpia de la cola y lanza el error para avisar al usuario.
 * - Si hay corte de red, timeout o límite temporal, conserva el cambio en cola local y muestra aviso para reintento automático.
 */
async function ejecutarEscrituraConConfirmacion(
  writePromise: Promise<any>,
  keys: string[],
  timestampMs: number
): Promise<void> {
  if (!isBrowserOnline) {
    writePromise
      .then(() => confirmarMutacionSincronizada(keys, timestampMs))
      .catch(() => {
        // Permanece en pendingOpsMap hasta que vuelva la conexión
      });
    await new Promise(resolve => setTimeout(resolve, 30));
    return;
  }

  let finished = false;
  let hardError: any = null;

  const tracked = writePromise
    .then(() => {
      finished = true;
      confirmarMutacionSincronizada(keys, timestampMs);
    })
    .catch(err => {
      finished = true;
      console.warn('Error al guardar en Firestore:', err);
      if (!isRetryableFirestoreError(err)) {
        confirmarMutacionSincronizada(keys, timestampMs);
        lastSyncError = formatFriendlySyncError(err);
        notifyStatusListeners();
        hardError = err;
      } else {
        // Mantener en cola pendiente para reintento automático
        lastSyncError = formatFriendlySyncError(err);
        notifyStatusListeners();
      }
    });

  await Promise.race([
    tracked,
    new Promise<void>(resolve => setTimeout(resolve, WRITE_SERVER_CONFIRM_TIMEOUT_MS))
  ]);

  if (hardError) {
    throw hardError;
  }

  if (!finished && pendingOpsMap.size > 0) {
    // La escritura sigue pendiente de confirmación del servidor: avisar discretamente en el banner
    lastSyncError = 'Sincronizando cambio con la nube... No cierres la app hasta confirmar.';
    notifyStatusListeners();
  }
}

// ============================================================================
// WRAPPERS COMPATIBLES CON FIREBASE/FIRESTORE
// ============================================================================

export async function updateDoc(
  ref: DocumentReference<any>,
  data: Record<string, any>
): Promise<void> {
  const { collectionName, docId } = extraerInfoRef(ref);
  invalidarCatalogoCache(collectionName);
  const { enrichedData, nowMs, fieldTimestamps } = enriquecerPayloadConTimestamps(
    collectionName,
    data
  );
  const key = registrarMutacionEnCola({
    collectionName,
    docId,
    type: 'update',
    data: enrichedData,
    merge: true,
    nowMs,
    fieldTimestamps
  });

  const p = fbUpdateDoc(ref, enrichedData).catch(err => {
    if (err?.code === 'not-found') {
      return fbSetDoc(ref, enrichedData, { merge: true });
    }
    throw err;
  });
  await ejecutarEscrituraConConfirmacion(p, [key], nowMs);
}

export async function setDoc(
  ref: DocumentReference<any>,
  data: Record<string, any>,
  options?: SetOptions
): Promise<void> {
  const { collectionName, docId } = extraerInfoRef(ref);
  invalidarCatalogoCache(collectionName);
  const isMerge = Boolean(options && ('merge' in options || 'mergeFields' in options));
  const { enrichedData, nowMs, fieldTimestamps } = enriquecerPayloadConTimestamps(
    collectionName,
    data
  );
  const key = registrarMutacionEnCola({
    collectionName,
    docId,
    type: 'set',
    data: enrichedData,
    merge: isMerge,
    nowMs,
    fieldTimestamps
  });

  const p = options ? fbSetDoc(ref, enrichedData, options) : fbSetDoc(ref, enrichedData);
  await ejecutarEscrituraConConfirmacion(p, [key], nowMs);
}

export async function addDoc(
  colRef: CollectionReference<any>,
  data: Record<string, any>
): Promise<DocumentReference<any>> {
  const newDocRef = doc(colRef);
  const { collectionName, docId } = extraerInfoRef(newDocRef);
  invalidarCatalogoCache(collectionName);
  const { enrichedData, nowMs, fieldTimestamps } = enriquecerPayloadConTimestamps(
    collectionName,
    data
  );
  const key = registrarMutacionEnCola({
    collectionName,
    docId,
    type: 'set',
    data: enrichedData,
    merge: false,
    nowMs,
    fieldTimestamps
  });

  const p = fbSetDoc(newDocRef, enrichedData);
  await ejecutarEscrituraConConfirmacion(p, [key], nowMs);
  return newDocRef;
}

export async function deleteDoc(ref: DocumentReference<any>): Promise<void> {
  const { collectionName, docId } = extraerInfoRef(ref);
  invalidarCatalogoCache(collectionName);
  const nowMs = Date.now();
  const key = registrarMutacionEnCola({
    collectionName,
    docId,
    type: 'delete',
    nowMs,
    fieldTimestamps: {}
  });

  const p = fbDeleteDoc(ref);
  await ejecutarEscrituraConConfirmacion(p, [key], nowMs);
}

export function writeBatch(firestoreInstance: Firestore = db) {
  const realBatch = fbWriteBatch(firestoreInstance);
  const batchKeys: string[] = [];
  let batchTimestamp = Date.now();

  return {
    set(ref: DocumentReference<any>, data: Record<string, any>, options?: SetOptions) {
      const { collectionName, docId } = extraerInfoRef(ref);
      invalidarCatalogoCache(collectionName);
      const isMerge = Boolean(options && ('merge' in options || 'mergeFields' in options));
      const { enrichedData, nowMs, fieldTimestamps } = enriquecerPayloadConTimestamps(
        collectionName,
        data
      );
      batchTimestamp = Math.max(batchTimestamp, nowMs);
      const key = registrarMutacionEnCola({
        collectionName,
        docId,
        type: 'set',
        data: enrichedData,
        merge: isMerge,
        nowMs,
        fieldTimestamps
      });
      batchKeys.push(key);
      if (options) {
        realBatch.set(ref, enrichedData, options);
      } else {
        realBatch.set(ref, enrichedData);
      }
      return this;
    },
    update(ref: DocumentReference<any>, data: Record<string, any>) {
      const { collectionName, docId } = extraerInfoRef(ref);
      invalidarCatalogoCache(collectionName);
      const { enrichedData, nowMs, fieldTimestamps } = enriquecerPayloadConTimestamps(
        collectionName,
        data
      );
      batchTimestamp = Math.max(batchTimestamp, nowMs);
      const key = registrarMutacionEnCola({
        collectionName,
        docId,
        type: 'update',
        data: enrichedData,
        merge: true,
        nowMs,
        fieldTimestamps
      });
      batchKeys.push(key);
      realBatch.set(ref, enrichedData, { merge: true });
      return this;
    },
    delete(ref: DocumentReference<any>) {
      const { collectionName, docId } = extraerInfoRef(ref);
      invalidarCatalogoCache(collectionName);
      const nowMs = Date.now();
      batchTimestamp = Math.max(batchTimestamp, nowMs);
      const key = registrarMutacionEnCola({
        collectionName,
        docId,
        type: 'delete',
        nowMs,
        fieldTimestamps: {}
      });
      batchKeys.push(key);
      realBatch.delete(ref);
      return this;
    },
    async commit(): Promise<void> {
      const p = realBatch.commit();
      await ejecutarEscrituraConConfirmacion(p, batchKeys, batchTimestamp);
    }
  };
}

// ============================================================================
// RECONCILIACIÓN Y MERGE POR HORA EXACTA AL RECONECTAR
// ============================================================================

export async function sincronizarCambiosPendientesAhora(): Promise<void> {
  if (!isBrowserOnline || isCurrentlySyncing) return;

  const entries = Array.from(pendingOpsMap.values());
  if (entries.length === 0) return;

  isCurrentlySyncing = true;
  notifyStatusListeners();

  let syncedCount = 0;

  try {
    await enableNetwork(db);

    for (const entry of entries) {
      try {
        const docRef = doc(db, entry.collection, entry.docId);

        if (entry.type === 'delete') {
          await fbDeleteDoc(docRef);
        } else if (entry.data) {
          if (entry.merge || entry.type === 'update') {
            let mergedDone = false;
            try {
              const serverSnap = await getDocFromServer(docRef);
              if (serverSnap.exists()) {
                const serverData = serverSnap.data() || {};
                const serverFieldTs: Record<string, number> =
                  serverData._field_ts && typeof serverData._field_ts === 'object'
                    ? serverData._field_ts
                    : {};
                const serverDocTs = Number(serverData.updated_at_ms || 0);

                const mergedPayload: Record<string, any> = {};
                const mergedFieldTs: Record<string, number> = { ...serverFieldTs };
                let anyLocalFieldWon = false;

                for (const [fieldKey, localVal] of Object.entries(entry.data)) {
                  if (fieldKey === 'updated_at_ms' || fieldKey === '_field_ts') continue;
                  const localTs = Number(entry.fieldTimestamps?.[fieldKey] || entry.updatedAtMs || 0);
                  const remoteTs = Number(serverFieldTs[fieldKey] || serverDocTs || 0);

                  if (localTs >= remoteTs) {
                    mergedPayload[fieldKey] = localVal;
                    mergedFieldTs[fieldKey] = localTs;
                    anyLocalFieldWon = true;
                  }
                }

                if (anyLocalFieldWon) {
                  mergedPayload.updated_at_ms = Math.max(entry.updatedAtMs, serverDocTs);
                  mergedPayload._field_ts = mergedFieldTs;
                  await fbSetDoc(docRef, mergedPayload, { merge: true });
                }
                mergedDone = true;
              }
            } catch (readErr: any) {
              if (readErr?.code === 'resource-exhausted' || readErr?.code === 'unavailable') {
                throw readErr;
              }
              // Si el documento aún no existe o falló la lectura puntual, intentamos setDoc merge
            }

            if (!mergedDone) {
              await fbSetDoc(docRef, entry.data, { merge: true });
            }
          } else {
            await fbSetDoc(docRef, entry.data);
          }
        }

        // Solo borrar de la cola cuando el servidor confirmó la escritura
        const latest = pendingOpsMap.get(entry.key);
        if (latest && latest.updatedAtMs <= entry.updatedAtMs) {
          pendingOpsMap.delete(entry.key);
          guardarColaPendiente(pendingOpsMap);
          syncedCount++;
          notifyStatusListeners();
        }
      } catch (entryErr: any) {
        console.warn(`Error sincronizando mutación pendiente (${entry.key}):`, entryErr);
        lastSyncError = formatFriendlySyncError(entryErr);
        if (!isRetryableFirestoreError(entryErr)) {
          // Error permanente (permisos/validación): retirar para no bloquear el resto
          pendingOpsMap.delete(entry.key);
          guardarColaPendiente(pendingOpsMap);
        }
        notifyStatusListeners();
      }
    }

    if (pendingOpsMap.size === 0) {
      try {
        await waitForPendingWrites(db);
      } catch {
        // ignore wait timeout
      }
      lastSyncError = null;
      if (syncedCount > 0) {
        marcarSincronizadoBrevemente(syncedCount);
      }
    }
  } catch (err: any) {
    console.warn('Aviso durante sincronización offline:', err);
    lastSyncError = formatFriendlySyncError(err);
  } finally {
    isCurrentlySyncing = false;
    notifyStatusListeners();
  }
}

/**
 * Desactivada la precarga masiva de colecciones completas para proteger la cuota diaria de lecturas de Firestore.
 * Los catálogos (clientes, ejercicios, plantillas) se cachean bajo demanda en catalogCacheService.
 */
export async function precargarDatosOfflineEnSegundoPlano(): Promise<void> {
  return;
}

// Inicializar listeners de red y ciclo de vida (clave en iPadOS Safari al despertar la tablet)
if (typeof window !== 'undefined') {
  if (!navigator.onLine) {
    isBrowserOnline = false;
    disableNetwork(db).catch(() => {});
  } else if (pendingOpsMap.size > 0) {
    setTimeout(() => {
      sincronizarCambiosPendientesAhora();
    }, 800);
  }

  window.addEventListener('offline', () => {
    isBrowserOnline = false;
    isCurrentlySyncing = false;
    disableNetwork(db).catch(() => {});
    notifyStatusListeners();
  });

  window.addEventListener('online', () => {
    isBrowserOnline = true;
    notifyStatusListeners();
    sincronizarCambiosPendientesAhora();
  });

  // Al volver de reposo o cambiar de app en iPad Safari, reintentar pendientes inmediatamente
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine && pendingOpsMap.size > 0) {
      isBrowserOnline = true;
      sincronizarCambiosPendientesAhora();
    }
  });

  window.addEventListener('pageshow', () => {
    if (navigator.onLine && pendingOpsMap.size > 0) {
      isBrowserOnline = true;
      sincronizarCambiosPendientesAhora();
    }
  });

  // Reintento periódico ligero únicamente si existen mutaciones sin confirmar (0 lecturas cuando pendingOpsMap está vacío)
  setInterval(() => {
    if (isBrowserOnline && pendingOpsMap.size > 0 && !isCurrentlySyncing) {
      sincronizarCambiosPendientesAhora();
    }
  }, AUTO_RETRY_INTERVAL_MS);
}
