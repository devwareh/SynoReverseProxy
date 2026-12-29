import "./Toolbar.css";

const Toolbar = ({ left, right, className = "" }) => {
  return (
    <div className={`toolbar ${className}`}>
      <div className="toolbar-left">{left}</div>
      {right && <div className="toolbar-right">{right}</div>}
    </div>
  );
};

export default Toolbar;

