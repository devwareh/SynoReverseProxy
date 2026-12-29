import { APP_VERSION } from "../../../utils/version";
import "./Footer.css";

const Footer = ({ className = "" }) => (
  <footer className={`app-footer ${className}`.trim()}>Version {APP_VERSION}</footer>
);

export default Footer;
