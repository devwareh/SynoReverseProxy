import { getRuleUrl, getUsualPort } from "../../../utils/ruleFields";
import "./RuleAddress.css";

/**
 * One end of a rule: the address in front of the NAS, or the service behind it.
 * What nearly every rule has goes without saying: https and its port in front, http
 * behind. Anything else stays in view, and the whole address is in the title.
 *
 * @param {"frontend"|"backend"} props.side
 */
const RuleAddress = ({ side, rule }) => {
  const isFrontend = side === "frontend";
  const { protocol, fqdn, port: ownPort } = rule[side] || {};
  const port = ownPort || (isFrontend ? 443 : 5000);
  const isEncrypted = protocol === 1;
  const scheme = isEncrypted ? "https" : "http";
  const host = fqdn || "no host";
  const full = `${scheme}://${host}:${port}`;
  const href = isFrontend ? getRuleUrl(rule) : null;

  const className = `address address-${side}`;

  const parts = (
    <>
      {isEncrypted !== isFrontend && (
        // Between the NAS and the service http is normal, in front of the NAS it isn't
        <span className={isFrontend ? "address-scheme address-scheme-plain" : "address-scheme"}>
          {scheme}://
        </span>
      )}
      <span className="address-host">{host}</span>
      {!(isFrontend && port === getUsualPort(protocol)) && <span className="address-port">:{port}</span>}
    </>
  );

  if (href) {
    return (
      <a
        className={`${className} address-link`}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open ${full} in a new tab`}
      >
        {parts}
      </a>
    );
  }

  return (
    <span className={className} title={full}>
      {parts}
    </span>
  );
};

export default RuleAddress;
