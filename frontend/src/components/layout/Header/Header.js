import "./Header.css";

const Header = ({ title, rightActions }) => (
  <header className="app-header">
    <h1 className="header-title">{title}</h1>
    <div className="header-actions">{rightActions}</div>
  </header>
);

export default Header;
