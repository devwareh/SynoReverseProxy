import React from "react";
import PropTypes from "prop-types";
import "./RuleAddress.css";

/**
 * One end of a rule: the address in front of the NAS, or the service behind it.
 * What nearly every rule has goes without saying: https and its port in front, http
 * behind. Anything else stays in view, and the whole address is in the title.
 */
const RuleAddress = ({ side, protocol, fqdn, port, href }) => {
  const scheme = protocol.toLowerCase();
  const isFrontend = side === "frontend";
  const isUsualScheme = scheme === (isFrontend ? "https" : "http");
  const isUsualPort = isFrontend && port === (scheme === "https" ? 443 : 80);
  // Between the NAS and the service it is normal, in front of the NAS it isn't
  const isPlain = isFrontend && scheme === "http";
  const full = `${scheme}://${fqdn || "no host"}${port ? `:${port}` : ""}`;

  const className = `address address-${side}`;

  const parts = (
    <>
      {!isUsualScheme && (
        <span className={`address-scheme ${isPlain ? "address-scheme-plain" : ""}`.trim()}>
          {scheme}://
        </span>
      )}
      <span className="address-host">{fqdn || "no host"}</span>
      {port && !isUsualPort && <span className="address-port">:{port}</span>}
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

RuleAddress.propTypes = {
  side: PropTypes.oneOf(["frontend", "backend"]).isRequired,
  protocol: PropTypes.string.isRequired,
  fqdn: PropTypes.string,
  port: PropTypes.number,
  href: PropTypes.string,
};

export default RuleAddress;
