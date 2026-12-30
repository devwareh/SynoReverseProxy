import { useState, useCallback } from 'react';

function normalizeNotificationMessage(message) {
  if (typeof message === 'string') return message;
  if (message == null) return '';
  if (typeof message === 'object') {
    return String(message.message || message.error || JSON.stringify(message));
  }
  return String(message);
}

/**
 * Custom hook to manage notifications/toasts.
 *
 * An error stays until it is closed: it may be all there is to say what went wrong.
 * Each toast runs its own timer, so that it can wait while it is being read.
 */
function useNotifications() {
  const [notifications, setNotifications] = useState([]);

  const removeNotification = useCallback((id) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const showNotification = useCallback((message, type = 'success', duration = type === 'error' ? 0 : 5000, action = null) => {
    const id = Date.now() + Math.random();
    const notification = {
      id,
      message: normalizeNotificationMessage(message),
      type,
      duration,
      action,
    };

    setNotifications((prev) => [...prev, notification]);

    return id;
  }, []);

  return {
    notifications,
    showNotification,
    removeNotification,
  };
}

export default useNotifications;
