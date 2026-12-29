import Spinner from "../../common/Spinner/Spinner";
import "./LoadingState.css";

const LoadingState = ({ message = "Loading...", className = "" }) => {
  return (
    <div className={`loading-state ${className}`}>
      <Spinner size="large" />
      <p className="loading-message">{message}</p>
    </div>
  );
};

export default LoadingState;

