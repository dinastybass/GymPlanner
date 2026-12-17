import React, { useEffect, useState } from 'react';
import {
  getOfflineSyncStatus,
  OfflineSyncStatus,
  sincronizarCambiosPendientesAhora,
  subscribeOfflineSyncStatus
} from '../services/offlineSyncService';

export const OfflineStatusBanner: React.FC = () => {
  const [status, setStatus] = useState<OfflineSyncStatus>(() => getOfflineSyncStatus());

  useEffect(() => {
    return subscribeOfflineSyncStatus(next => {
      setStatus(next);
    });
  }, []);

  const { isOnline, pendingCount, isSyncing, justSynced, syncError } = status;

  // Cuando hay conexión normal y no hay cambios pendientes ni recién sincronizados ni avisos, no mostrar nada
  if (isOnline && !isSyncing && pendingCount === 0 && !justSynced && !syncError) {
    return null;
  }

  if (!isOnline) {
    return (
      <div className="offline-top-banner offline-mode" role="status" aria-live="polite">
        <div className="offline-banner-inner">
          <span className="offline-banner-text">
            <span className="ui-icon">📡</span>
            <span>Sin conexión · Guardando cambios en el dispositivo</span>
          </span>
          {pendingCount > 0 && (
            <span className="offline-pending-counter">
              {pendingCount} {pendingCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (isSyncing || pendingCount > 0 || syncError) {
    return (
      <div
        className="offline-top-banner syncing-mode"
        role="status"
        aria-live="polite"
        onClick={() => sincronizarCambiosPendientesAhora()}
        title="Pulsa para reintentar la sincronización ahora"
        style={{ cursor: 'pointer' }}
      >
        <div className="offline-banner-inner">
          <span className="offline-banner-text">
            <span className="ui-icon">{syncError && !isSyncing ? '⚠️' : '🔄'}</span>
            <span>
              {syncError && !isSyncing
                ? syncError
                : 'Sincronizando cambios con la nube...'}
            </span>
          </span>
          {pendingCount > 0 && (
            <span className="offline-pending-counter">
              {pendingCount} {pendingCount === 1 ? 'pendiente' : 'pendientes'}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (justSynced) {
    return (
      <div className="offline-top-banner synced-mode" role="status" aria-live="polite">
        <div className="offline-banner-inner">
          <span className="offline-banner-text">
            <span className="ui-icon">✓</span>
            <span>Cambios sincronizados</span>
          </span>
        </div>
      </div>
    );
  }

  return null;
};
