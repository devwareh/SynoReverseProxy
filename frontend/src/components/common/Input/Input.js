import { useId } from "react";
import "./Input.css";

const Input = ({
  label,
  id,
  name,
  type = "text",
  required = false,
  error,
  helpText,
  className = "",
  ...props
}) => {
  const generatedId = useId();
  const inputId = id || name || generatedId;
  const noteId = error || helpText ? `${inputId}-${error ? "error" : "help"}` : undefined;

  return (
    <div className={`form-group ${className}`}>
      {label && (
        <label htmlFor={inputId} className="form-label">
          {label}
        </label>
      )}
      <input
        id={inputId}
        name={name}
        type={type}
        required={required}
        className={`form-input ${error ? "form-input-error" : ""}`.trim()}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={noteId}
        aria-required={required}
        // Scrolling the page over a number would change it
        onWheel={type === "number" ? (e) => e.currentTarget.blur() : undefined}
        {...props}
      />
      {error && (
        <div id={noteId} className="form-error" role="alert">
          {error}
        </div>
      )}
      {helpText && !error && (
        <small id={noteId} className="form-help">
          {helpText}
        </small>
      )}
    </div>
  );
};

export default Input;
