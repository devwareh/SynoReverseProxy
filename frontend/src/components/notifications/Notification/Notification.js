import { FiAlertCircle } from "react-icons/fi";
import "./Notification.css";

/** Something that went wrong, said on the page itself. */
const Notification = ({ message, action }) => (
  <div className="notification notification-error" role="alert">
    <span className="notification-icon" aria-hidden="true"><FiAlertCircle /></span>
    <span className="notification-message">{message}</span>
    {action}
  </div>
);

export default Notification;
