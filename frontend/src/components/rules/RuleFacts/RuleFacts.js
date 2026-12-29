import React from "react";
import PropTypes from "prop-types";
import RuleAddress from "../RuleAddress/RuleAddress";
import { describeTimeouts } from "../RuleMeta/RuleMeta";
import { getRuleUrl } from "../../../utils/ruleFields";
import "./RuleFacts.css";

/**
 * What a card says about its rule, one labelled line for each fact.
 *
 * "Not limited" is all this app knows about a rule without an access profile. Whether
 * everyone can reach the NAS depends on the router, which it can't see.
 */
const RuleFacts = ({ rule, accessProfileName = null, isProfileMissing = false, hasProfile = false }) => {
  const { frontend = {}, backend = {} } = rule;
  const isOff = rule.enabled === false;
  const headers = rule.customize_headers?.length || 0;
  const timeouts = describeTimeouts([
    ["connect", rule.proxy_connect_timeout || 60],
    ["read", rule.proxy_read_timeout || 60],
    ["send", rule.proxy_send_timeout || 60],
  ]);

  let access = <span className="rule-facts-usual">Not limited</span>;
  if (isOff) access = "Nobody while it is off";
  else if (isProfileMissing) access = <span className="rule-facts-warn">Access profile deleted</span>;
  else if (hasProfile) access = accessProfileName || "Access profile";

  const isPlain = frontend.protocol === 0 && !isOff;
  const hasOthers = isPlain || frontend.https?.hsts || headers > 0;
  const extras = [
    isPlain && <span className="rule-facts-warn">Not encrypted</span>,
    frontend.https?.hsts && <span title="Browsers always use HTTPS for this address">HSTS</span>,
    headers > 0 && `${headers} ${headers === 1 ? "header" : "headers"}`,
    // After other facts it goes on in small letters
    timeouts && (hasOthers ? `${timeouts.charAt(0).toLowerCase()}${timeouts.slice(1)}` : timeouts),
  ].filter(Boolean);

  return (
    <dl className="rule-facts">
      <dt>Address</dt>
      <dd>
        <RuleAddress
          short="frontend"
          protocol={frontend.protocol === 1 ? "HTTPS" : "HTTP"}
          fqdn={frontend.fqdn}
          port={frontend.port || 443}
          href={getRuleUrl(rule)}
          warnIfPlain
        />
      </dd>
      <dt>Goes to</dt>
      <dd>
        <RuleAddress
          short="backend"
          protocol={backend.protocol === 1 ? "HTTPS" : "HTTP"}
          fqdn={backend.fqdn}
          port={backend.port || 5000}
        />
      </dd>
      <dt>Access</dt>
      <dd>{access}</dd>
      {extras.length > 0 && (
        <>
          <dt>Also</dt>
          <dd>
            {extras.map((extra, index) => (
              <React.Fragment key={index}>
                {index > 0 && ", "}
                {extra}
              </React.Fragment>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
};

RuleFacts.propTypes = {
  rule: PropTypes.object.isRequired,
  hasProfile: PropTypes.bool,
  accessProfileName: PropTypes.string,
  isProfileMissing: PropTypes.bool,
};

export default RuleFacts;
