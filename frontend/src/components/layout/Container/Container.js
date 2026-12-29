import React from "react";
import PropTypes from "prop-types";
import "./Container.css";

const Container = ({ children, className = "" }) => {
  return (
    <div className={`app-container ${className}`.trim()}>
      {children}
    </div>
  );
};

Container.propTypes = {
  children: PropTypes.node.isRequired,
  className: PropTypes.string,
};

export default Container;

