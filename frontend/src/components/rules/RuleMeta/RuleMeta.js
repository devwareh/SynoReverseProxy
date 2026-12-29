import React from "react";
import PropTypes from "prop-types";
import "./RuleMeta.css";

const DEFAULT_TIMEOUT = 60;

/** Names only the timeouts that aren't the usual 60 seconds: "Read and send 600 s". */
const describeTimeouts = (timeouts) => {
  const bySeconds = new Map();
  timeouts
    .filter(([, seconds]) => seconds !== DEFAULT_TIMEOUT)
    .forEach(([name, seconds]) => bySeconds.set(seconds, [...(bySeconds.get(seconds) || []), name]));
  const text = [...bySeconds]
    .map(([seconds, names]) => (names.length === 3 ? `all timeouts ${seconds} s` : `${names.join(" and ")} ${seconds} s`))
    .join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Lists only what differs from a plain rule, so an empty cell means "defaults". */
const RuleMeta = ({
  unencrypted = false,
  hsts = false,
  accessProfile = null,
  profileMissing = false,
  labelled = false,
  customHeadersCount,
  connectTimeout,
  readTimeout,
  sendTimeout,
}) => {
  const customTimeouts = describeTimeouts([["connect", connectTimeout], ["read", readTimeout], ["send", sendTimeout]]);

  if (!unencrypted && !hsts && !accessProfile && !profileMissing && !customHeadersCount && !customTimeouts) return null;

  return (
    <ul className="rule-meta">
      {unencrypted && <li className="rule-meta-warn">Not encrypted</li>}
      {profileMissing && <li className="rule-meta-warn">Access profile deleted</li>}
      {accessProfile && (
        <li className="rule-meta-profile" title={`Access profile: ${accessProfile}`}>
          {labelled && accessProfile !== "Access profile" ? "Access: " : <span className="sr-only">Access profile: </span>}
          {accessProfile}
        </li>
      )}
      {hsts && <li title="Browsers always use HTTPS for this address">HSTS</li>}
      {customHeadersCount > 0 && (
        <li>
          {customHeadersCount} {customHeadersCount === 1 ? "header" : "headers"}
        </li>
      )}
      {customTimeouts && (
        <li title={`Timeouts: connect ${connectTimeout} s, read ${readTimeout} s, send ${sendTimeout} s`}>
          {customTimeouts}
        </li>
      )}
    </ul>
  );
};

RuleMeta.propTypes = {
  unencrypted: PropTypes.bool,
  hsts: PropTypes.bool,
  /** The name of the profile that limits who can open the rule */
  accessProfile: PropTypes.string,
  profileMissing: PropTypes.bool,
  /** Say what the name of the profile is, where no column heading does */
  labelled: PropTypes.bool,
  customHeadersCount: PropTypes.number.isRequired,
  connectTimeout: PropTypes.number.isRequired,
  readTimeout: PropTypes.number.isRequired,
  sendTimeout: PropTypes.number.isRequired,
};

export default RuleMeta;
