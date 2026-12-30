import { useEffect, useState } from "react";
import { FiX, FiCheck, FiAlertCircle } from "react-icons/fi";
import Button from "../../common/Button/Button";
import "./Toast.css";

const ICONS = { success: FiCheck, error: FiAlertCircle };

const Toast = ({ notification, onClose }) => {
  const { id, message, type, duration, action } = notification;
  const [paused, setPaused] = useState(false);

  // Waits while someone is on it, then starts again from the full time
  useEffect(() => {
    if (!(duration > 0) || paused) return undefined;
    const timer = setTimeout(() => onClose(id), duration);
    return () => clearTimeout(timer);
  }, [id, duration, paused, onClose]);

  const Icon = ICONS[type];

  return (
    <div
      className={`toast toast-${type}`}
      role={type === "error" ? "alert" : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {Icon && <Icon className="toast-icon" aria-hidden="true" />}
      <div className="toast-message">
        {message}
        {action && (
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              onClose(id);
              action.onSelect();
            }}
          >
            {action.label}
          </Button>
        )}
      </div>
      <button type="button" className="toast-close" onClick={() => onClose(id)} aria-label="Close notification">
        <FiX aria-hidden="true" />
      </button>
    </div>
  );
};

export default Toast;
