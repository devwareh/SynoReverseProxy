import React from "react";
import PropTypes from "prop-types";
import "./Header.css";

const Header = ({ title, user, className = "", rightActions }) => {
  return (
    <header className={`app-header ${className}`.trim()}>
      <h1 className="header-title">{title}</h1>
      {user && (
        <span className="header-user">
          <span className="sr-only">Logged in as </span>
          {user}
        </span>
      )}
      {rightActions && <div className="header-actions">{rightActions}</div>}
    </header>
  );
};

Header.propTypes = {
  title: PropTypes.string.isRequired,
  user: PropTypes.string,
  className: PropTypes.string,
  rightActions: PropTypes.node,
};

export default Header;
