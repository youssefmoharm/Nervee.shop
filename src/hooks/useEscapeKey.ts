import { useEffect } from 'react';

type EscapeKeyCallback = () => void;

/**
 * Hook to handle Escape key press for closing modals/dialogs
 * @param isOpen - Whether the component is currently open
 * @param onClose - Callback function to call when Escape is pressed
 */
export function useEscapeKey(isOpen: boolean, onClose: EscapeKeyCallback) {
  useEffect(() => {
    if (!isOpen) return;

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose]);
}
