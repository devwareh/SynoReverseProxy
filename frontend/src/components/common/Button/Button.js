import "./Button.css";

/** `unavailable`: for the moment out of use, but it keeps the keyboard focus, unlike `disabled`. */
const Button = ({
  children,
  variant = "primary",
  size = "medium",
  icon,
  iconPosition = "left",
  disabled = false,
  loading = false,
  unavailable = false,
  type = "button",
  onClick,
  className = "",
  ariaLabel,
  ...props
}) => {
  const wrappedIcon = icon && <span className="btn-icon-wrapper">{icon}</span>;

  // Not `disabled` while it works: the browser would take the keyboard focus away
  const isInert = loading || unavailable;
  const handleClick = (e) => {
    if (isInert) e.preventDefault();
    else onClick?.(e);
  };

  return (
    <button
      type={type}
      className={`btn btn-${variant} btn-${size} ${className}`.trim()}
      disabled={disabled}
      onClick={handleClick}
      aria-disabled={isInert || undefined}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <span className="spinner" aria-hidden="true"></span>}
      {iconPosition === "left" && wrappedIcon}
      <span className="btn-text">{children}</span>
      {iconPosition === "right" && wrappedIcon}
    </button>
  );
};

export default Button;

