import "./Button.css";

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
  const baseClass = "btn";
  const variantClass = `btn-${variant}`;
  const sizeClass = `btn-${size}`;
  const iconOnlyClass = icon && !children ? "btn-icon-only" : "";
  const classes = `${baseClass} ${variantClass} ${sizeClass} ${iconOnlyClass} ${className}`.trim();

  const renderIcon = () => {
    if (!icon) return null;
    return <span className={`btn-icon-wrapper btn-icon-${iconPosition}`}>{icon}</span>;
  };

  // Not `disabled` while it works: the browser would take the keyboard focus away
  const isInert = loading || unavailable;
  const handleClick = (e) => {
    if (isInert) e.preventDefault();
    else onClick?.(e);
  };

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled}
      onClick={handleClick}
      aria-disabled={isInert || undefined}
      aria-label={ariaLabel || (icon && !children ? "Button" : undefined)}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <span className="spinner" aria-hidden="true"></span>}
      {iconPosition === "left" && renderIcon()}
      {children && <span className="btn-text">{children}</span>}
      {iconPosition === "right" && renderIcon()}
    </button>
  );
};

export default Button;

