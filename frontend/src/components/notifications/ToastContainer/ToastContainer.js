import Toast from "../Toast/Toast";
import "./ToastContainer.css";

/** Each toast announces itself, so the list around them stays silent. */
const ToastContainer = ({ notifications, onClose }) => (
  <div className="toast-container" role="region" aria-label="Notifications">
    {notifications.map((notification) => (
      <Toast key={notification.id} notification={notification} onClose={onClose} />
    ))}
  </div>
);

export default ToastContainer;
