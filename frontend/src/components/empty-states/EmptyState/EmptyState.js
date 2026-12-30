import "./EmptyState.css";

const EmptyState = ({ title, message, action }) => (
  <div className="empty-state">
    <h2 className="empty-title">{title}</h2>
    <p className="empty-message">{message}</p>
    <div className="empty-action">{action}</div>
  </div>
);

export default EmptyState;
