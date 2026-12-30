import React from "react";
import RuleAddress from "../RuleAddress/RuleAddress";
import { describeTimeouts } from "../RuleMeta/RuleMeta";
import { getAclWhenOn } from "../../../utils/ruleFields";
import "./RuleFacts.css";

/**
 * What a card says about its rule, one labelled line for each fact.
 *
 * "Not limited" is all this app knows about a rule without an access profile. Whether
 * everyone can reach the NAS depends on the router, which it can't see.
 */
const RuleFacts = ({ rule, accessProfileName, isProfileMissing }) => {
  const { frontend = {} } = rule;
  const isOff = rule.enabled === false;
  const headers = rule.customize_headers?.length || 0;
  const timeouts = describeTimeouts(rule);

  let access = <span className="rule-facts-usual">Not limited</span>;
  if (isOff) access = "Nobody while it is off";
  else if (isProfileMissing) access = <span className="rule-facts-warn">Access profile deleted</span>;
  else if (getAclWhenOn(rule)) access = accessProfileName || "Access profile";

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
        <RuleAddress side="frontend" rule={rule} />
      </dd>
      <dt>Goes to</dt>
      <dd>
        <RuleAddress side="backend" rule={rule} />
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

export default RuleFacts;
