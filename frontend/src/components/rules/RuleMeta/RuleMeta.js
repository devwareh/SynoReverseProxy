import { getAclWhenOn } from "../../../utils/ruleFields";
import "./RuleMeta.css";

const DEFAULT_TIMEOUT = 60;

const getTimeouts = (rule) =>
  ["connect", "read", "send"].map((name) => [name, rule[`proxy_${name}_timeout`] || DEFAULT_TIMEOUT]);

/** Names only the timeouts that aren't the usual 60 seconds: "Read and send 600 s". */
export const describeTimeouts = (rule) => {
  const bySeconds = new Map();
  getTimeouts(rule)
    .filter(([, seconds]) => seconds !== DEFAULT_TIMEOUT)
    .forEach(([name, seconds]) => bySeconds.set(seconds, [...(bySeconds.get(seconds) || []), name]));
  const text = [...bySeconds]
    .map(([seconds, names]) => (names.length === 3 ? `all timeouts ${seconds}\u00a0s` : `${names.join(" and ")} ${seconds}\u00a0s`))
    .join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Lists only what differs from a plain rule, so an empty cell means "defaults". */
const RuleMeta = ({ rule, accessProfileName, isProfileMissing }) => {
  const isOff = rule.enabled === false;
  const isPlain = rule.frontend?.protocol !== 1 && !isOff;
  const accessProfile = getAclWhenOn(rule) && !isProfileMissing ? accessProfileName || "Access profile" : null;
  const hsts = rule.frontend?.https?.hsts;
  const headers = rule.customize_headers?.length || 0;
  const timeouts = describeTimeouts(rule);

  const items = [
    isPlain && <li key="plain" className="rule-meta-warn">Not encrypted</li>,
    isProfileMissing && !isOff && <li key="missing" className="rule-meta-warn">Access profile deleted</li>,
    accessProfile && (
      <li key="profile" className="rule-meta-profile" title={`Access profile: ${accessProfile}`}>
        <span className="sr-only">Access profile: </span>
        {accessProfile}
      </li>
    ),
    hsts && <li key="hsts" title="Browsers always use HTTPS for this address">HSTS</li>,
    headers > 0 && <li key="headers">{headers} {headers === 1 ? "header" : "headers"}</li>,
    timeouts && (
      <li key="timeouts" title={`Timeouts: ${getTimeouts(rule).map(([name, seconds]) => `${name} ${seconds} s`).join(", ")}`}>
        {timeouts}
      </li>
    ),
  ].filter(Boolean);
  return items.length > 0 ? <ul className="rule-meta">{items}</ul> : null;
};

export default RuleMeta;
