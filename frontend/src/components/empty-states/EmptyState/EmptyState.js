import "./EmptyState.css";

const EmptyState = ({
  title,
  message,
  action,
  className = "",
}) => {
  return (
    <div className={`empty-state ${className}`}>
      {title && <h2 className="empty-title">{title}</h2>}
      {message && <p className="empty-message">{message}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
};

export default EmptyState;

