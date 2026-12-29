import React from "react";
import PropTypes from "prop-types";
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

ToastContainer.propTypes = {
  notifications: PropTypes.arrayOf(
    PropTypes.shape({ id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired })
  ).isRequired,
  onClose: PropTypes.func.isRequired,
};

export default ToastContainer;
