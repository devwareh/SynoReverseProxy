import "./Header.css";

const Header = ({ title, className = "", rightActions }) => {
  return (
    <header className={`app-header ${className}`.trim()}>
      <h1 className="header-title">{title}</h1>
      {rightActions && <div className="header-actions">{rightActions}</div>}
    </header>
  );
};

export default Header;
