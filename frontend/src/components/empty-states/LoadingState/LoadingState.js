import Spinner from "../../common/Spinner/Spinner";
import "./LoadingState.css";

const LoadingState = ({ message }) => (
  <div className="loading-state">
    <Spinner />
    <p className="loading-message">{message}</p>
  </div>
);

export default LoadingState;
