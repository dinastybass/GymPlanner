import { useEffect, useRef } from 'react';

/**
 * Hook compartido para ejecutar el guardado/confirmación principal al pulsar Enter
 * desde cualquier punto de un modal abierto (incluidos formularios con desplegables
 * personalizados donde el foco vuelve a document.body al cerrar la lista).
 *
 * Respeta automáticamente:
 * - Áreas de texto multilínea (<textarea>) salvo Ctrl+Enter / Cmd+Enter
 * - Desplegables o paneles de búsqueda abiertos (.dropdown-panel.active, etc.)
 * - Diálogos de confirmación superpuestos (#gym-custom-confirm-overlay)
 * - Botones secundarios o enlaces que tengan foco explícito (Cancelar, cerrar, pestañas, etc.)
 */
export function useModalEnterSubmit(
  isOpen: boolean,
  onSubmit: () => void,
  disabled = false
): void {
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    if (!isOpen || disabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      if (e.defaultPrevented || e.isComposing) return;

      // No interferir si hay un diálogo de confirmación del sistema encima
      if (document.getElementById('gym-custom-confirm-overlay')) return;

      // No enviar el modal si hay un desplegable con buscador abierto
      if (
        document.querySelector(
          '.dropdown-panel.active, .multi-select-panel.open, .custom-select-panel, [data-dropdown-open="true"]'
        )
      ) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName?.toUpperCase() || '';

      if (tag === 'TEXTAREA') {
        // En textarea, Enter inserta salto de línea; Ctrl+Enter / Cmd+Enter guarda
        if (!e.ctrlKey && !e.metaKey) return;
      } else {
        if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      }

      if (activeEl) {
        if (activeEl.closest('[data-enter-ignore="true"]')) return;
        if (tag === 'A') return;
        if (tag === 'BUTTON') {
          const btnType = (activeEl.getAttribute('type') || 'submit').toLowerCase();
          // Si el foco está en un botón secundario (Cancelar, cerrar, selector de días...)
          // dejamos que el navegador ejecute ese botón y no disparamos Guardar.
          if (btnType !== 'submit') return;
          // Si es el propio botón submit, dejamos que ejecute el submit nativo una única vez.
          return;
        }
      }

      e.preventDefault();
      onSubmitRef.current();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, disabled]);
}
