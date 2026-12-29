import "./Toolbar.css";

const Toolbar = ({ left, right, className = "" }) => (
  <div className={`toolbar ${className}`}>
    <div className="toolbar-left">{left}</div>
    <div className="toolbar-right">{right}</div>
  </div>
);

export default Toolbar;
