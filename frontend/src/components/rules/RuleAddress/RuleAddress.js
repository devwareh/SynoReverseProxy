import React from "react";
import PropTypes from "prop-types";
import "./RuleAddress.css";

/**
 * One end of a rule, written as the address it is: scheme, host, port.
 * Only the host shortens when space runs out, so the port is always readable.
 */
const RuleAddress = ({ protocol, fqdn, port, href, warnIfPlain = false }) => {
  const scheme = protocol.toLowerCase();
  const isPlain = warnIfPlain && scheme === "http";
  const full = `${scheme}://${fqdn || "no host"}${port ? `:${port}` : ""}`;

  const parts = (
    <>
      <span className={`address-scheme ${isPlain ? "address-scheme-plain" : ""}`.trim()}>
        {scheme}://
      </span>
      <span className="address-host">{fqdn || "no host"}</span>
      {port && <span className="address-port">:{port}</span>}
    </>
  );

  if (href) {
    return (
      <a
        className="address address-link"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open ${full} in a new tab${isPlain ? ". This address is not encrypted" : ""}`}
      >
        {parts}
      </a>
    );
  }

  return (
    <span className="address" title={full}>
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
};

export default RuleAddress;
