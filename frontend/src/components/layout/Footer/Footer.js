import React from "react";
import PropTypes from "prop-types";
import { APP_VERSION } from "../../../utils/version";
import "./Footer.css";

const Footer = ({ className = "" }) => (
  <footer className={`app-footer ${className}`.trim()}>Version {APP_VERSION}</footer>
);

Footer.propTypes = {
  className: PropTypes.string,
};

export default Footer;
