import { useEffect } from 'react';

const MODIFIERS = ['ctrl', 'cmd', 'meta', 'shift', 'alt'];

function isTyping(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]'));
}

/**
 * Custom hook to handle keyboard shortcuts
 *
 * "ctrl", "cmd" and "meta" mean the same: Ctrl on Windows and Linux, Cmd on a Mac.
 * A single letter without a modifier is ignored while the user types in a field.
 *
 * @param {Object} shortcuts - Object mapping key combinations to handlers
 * @param {Array} deps - Dependencies array
 */
function useKeyboardShortcuts(shortcuts, deps = []) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (typeof e.key !== 'string') return;

      Object.entries(shortcuts).forEach(([combination, handler]) => {
        const parts = combination.split('+').map((s) => s.trim().toLowerCase());
        const keyPart = parts.find((p) => !MODIFIERS.includes(p));
        const wantsCommand = parts.includes('ctrl') || parts.includes('cmd') || parts.includes('meta');

        const matches =
          Boolean(keyPart) &&
          e.key.toLowerCase() === keyPart &&
          (e.ctrlKey || e.metaKey) === wantsCommand &&
          e.shiftKey === parts.includes('shift') &&
          e.altKey === parts.includes('alt');
        if (!matches) return;

        const isPlainLetter = keyPart.length === 1 && !wantsCommand && !parts.includes('alt');
        if (isPlainLetter && isTyping(e.target)) return;

        handler(e);
      });
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcuts, ...deps]);
}

export default useKeyboardShortcuts;
