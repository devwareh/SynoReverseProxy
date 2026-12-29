import React from "react";
import PropTypes from "prop-types";
import "./RuleMeta.css";

const DEFAULT_TIMEOUT = 60;

/** Lists only what differs from a plain rule, so an empty cell means "defaults". */
const RuleMeta = ({
  hsts = false,
  acl = false,
  customHeadersCount,
  connectTimeout,
  readTimeout,
  sendTimeout,
}) => {
  const timeouts = [connectTimeout, readTimeout, sendTimeout];
  const customTimeouts = timeouts.some((seconds) => seconds !== DEFAULT_TIMEOUT);

  if (!hsts && !acl && !customHeadersCount && !customTimeouts) return null;

  return (
    <ul className="rule-meta">
      {acl && <li title="Only addresses allowed by its access profile can open this rule">ACL</li>}
      {hsts && <li title="Browsers always use HTTPS for this address">HSTS</li>}
      {customHeadersCount > 0 && (
        <li>
          {customHeadersCount} {customHeadersCount === 1 ? "header" : "headers"}
        </li>
      )}
      {customTimeouts && (
        <li title={`Timeouts: connect ${connectTimeout} s, read ${readTimeout} s, send ${sendTimeout} s`}>
          {timeouts.join("/")} s
        </li>
      )}
    </ul>
  );
};

RuleMeta.propTypes = {
  hsts: PropTypes.bool,
  acl: PropTypes.bool,
  customHeadersCount: PropTypes.number.isRequired,
  connectTimeout: PropTypes.number.isRequired,
  readTimeout: PropTypes.number.isRequired,
  sendTimeout: PropTypes.number.isRequired,
};

export default RuleMeta;
