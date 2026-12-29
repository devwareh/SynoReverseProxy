import "./Spinner.css";

const Spinner = ({ size = "medium", className = "", ...props }) => {
  const sizeClass = `spinner-${size}`;
  const classes = `spinner ${sizeClass} ${className}`.trim();

  return (
    <div className={classes} role="status" aria-label="Loading" {...props}>
      <span className="sr-only">Loading...</span>
    </div>
  );
};

export default Spinner;

