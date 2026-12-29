import React from "react";
import PropTypes from "prop-types";
import "./Header.css";

const Header = ({ title, className = "", rightActions }) => {
  return (
    <header className={`app-header ${className}`.trim()}>
      <h1 className="header-title">{title}</h1>
      {rightActions && <div className="header-actions">{rightActions}</div>}
    </header>
  );
};

Header.propTypes = {
  title: PropTypes.string.isRequired,
  className: PropTypes.string,
  rightActions: PropTypes.node,
};

export default Header;
