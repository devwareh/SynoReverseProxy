import "./SkeletonLoader.css";

/** Empty rows the height of real ones, so the list does not jump when it arrives. */
const SkeletonLoader = ({ count, cards }) => (
  <div className={cards ? "skeleton skeleton-cards" : "skeleton"} role="status">
    <span className="sr-only">Loading rules</span>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="skeleton-row" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    ))}
  </div>
);

export default SkeletonLoader;
