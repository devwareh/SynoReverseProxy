import React from "react";
import PropTypes from "prop-types";
import "./RuleAddress.css";

/**
 * One end of a rule, written as the address it is: scheme, host, port.
 * Only the host shortens when space runs out, so the port is always readable.
 */
const RuleAddress = ({ protocol, fqdn, port, href, warnIfPlain = false, short = null }) => {
  const scheme = protocol.toLowerCase();
  // What nearly every rule has goes without saying: https and its port in front of the
  // NAS, http behind it. Anything else stays in view.
  const isUsualScheme = short && scheme === (short === "frontend" ? "https" : "http");
  const isUsualPort = short === "frontend" && port === (scheme === "https" ? 443 : 80);
  const isPlain = warnIfPlain && scheme === "http";
  const full = `${scheme}://${fqdn || "no host"}${port ? `:${port}` : ""}`;

  const className = short ? `address address-short address-${short}` : "address";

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
  protocol: PropTypes.string.isRequired,
  fqdn: PropTypes.string,
  port: PropTypes.number,
  href: PropTypes.string,
  warnIfPlain: PropTypes.bool,
  /** Leave out the usual parts of an address in front of the NAS or behind it */
  short: PropTypes.oneOf(["frontend", "backend"]),
};

export default RuleAddress;
