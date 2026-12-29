import React from "react";
import PropTypes from "prop-types";
import "./SkeletonLoader.css";

/** Empty rows the height of real ones, so the list does not jump when it arrives. */
const SkeletonLoader = ({ count = 1, className = "" }) => {
  return (
    <div className={`skeleton ${className}`.trim()} role="status">
      <span className="sr-only">Loading rules</span>
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="skeleton-row" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
};

SkeletonLoader.propTypes = {
  count: PropTypes.number,
  className: PropTypes.string,
};

export default SkeletonLoader;
