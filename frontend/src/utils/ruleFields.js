import { DEFAULT_RULE_FIELDS } from "./constants";

/** The ID the NAS gave a rule. */
export const getRuleId = (rule) => rule?.UUID || rule?.uuid || rule?.id || null;

/**
 * The access profile a rule has while it is on. The server takes this one when a rule
 * is saved, and never turns a rule on or off by saving it.
 *
 * acl_when_on is missing when the app doesn't know which profile the rule had. Then
 * this is the profile that blocks everyone, so a copy stays blocked rather than open.
 */
export const getAclWhenOn = (rule) =>
  (rule?.enabled === false && rule.acl_when_on !== undefined ? rule.acl_when_on : rule?.frontend?.acl) || null;

/**
 * Turn a rule from the NAS into the flat fields of the rule form.
 *
 * Protocol and HTTP version use 0 as a real value (HTTP, HTTP 1.0), so only a
 * missing value may fall back to the default.
 */
export const ruleToFields = (rule) => ({
  description: rule.description || "",
  backend_fqdn: rule.backend?.fqdn || "",
  backend_port: rule.backend?.port ?? DEFAULT_RULE_FIELDS.backend_port,
  frontend_fqdn: rule.frontend?.fqdn || "",
  frontend_port: rule.frontend?.port ?? DEFAULT_RULE_FIELDS.frontend_port,
  backend_protocol: rule.backend?.protocol ?? DEFAULT_RULE_FIELDS.backend_protocol,
  frontend_protocol: rule.frontend?.protocol ?? DEFAULT_RULE_FIELDS.frontend_protocol,
  frontend_hsts: rule.frontend?.https?.hsts ?? false,
  customize_headers: rule.customize_headers || [],
  proxy_connect_timeout: rule.proxy_connect_timeout ?? DEFAULT_RULE_FIELDS.proxy_connect_timeout,
  proxy_read_timeout: rule.proxy_read_timeout ?? DEFAULT_RULE_FIELDS.proxy_read_timeout,
  proxy_send_timeout: rule.proxy_send_timeout ?? DEFAULT_RULE_FIELDS.proxy_send_timeout,
  proxy_http_version: rule.proxy_http_version ?? DEFAULT_RULE_FIELDS.proxy_http_version,
  proxy_intercept_errors: rule.proxy_intercept_errors ?? false,
  acl: getAclWhenOn(rule),
});

/** The fields for a copy of a rule. A copy of a rule that is off starts switched on. */
export const ruleToCopyFields = (rule) => ({
  ...ruleToFields(rule),
  description: `${rule.description || "Unnamed Rule"} (Copy)`,
});

/** Whether this is a list of headers, as opposed to any other valid JSON. */
export const isHeaderList = (value) =>
  Array.isArray(value) && value.every((header) => header && typeof header === "object" && !Array.isArray(header));

/** Tidy the form fields before they go to the server. */
export const fieldsToPayload = (fields) => ({
  ...fields,
  description: fields.description.trim(),
  frontend_fqdn: fields.frontend_fqdn.trim(),
  backend_fqdn: fields.backend_fqdn.trim(),
  frontend_protocol: Number(fields.frontend_protocol),
  backend_protocol: Number(fields.backend_protocol),
  proxy_http_version: Number(fields.proxy_http_version),
  // While the user types, these are text: a number field can be empty for a moment
  frontend_port: Number(fields.frontend_port),
  backend_port: Number(fields.backend_port),
  proxy_connect_timeout: Number(fields.proxy_connect_timeout) || DEFAULT_RULE_FIELDS.proxy_connect_timeout,
  proxy_read_timeout: Number(fields.proxy_read_timeout) || DEFAULT_RULE_FIELDS.proxy_read_timeout,
  proxy_send_timeout: Number(fields.proxy_send_timeout) || DEFAULT_RULE_FIELDS.proxy_send_timeout,
  // Rows that were added but never filled in
  customize_headers: (fields.customize_headers || []).filter(
    (header) => String(header?.name ?? "").trim() || String(header?.value ?? "").trim()
  ),
});

/** Whether the form holds something that would be lost. */
export const isSameRule = (fields, otherFields) =>
  JSON.stringify(fieldsToPayload(fields)) === JSON.stringify(fieldsToPayload(otherFields));

/** Take apart an address that was pasted into a host field. Null for anything else. */
export const parseAddress = (text) => {
  const match = /^\s*(https?):\/\/([^\s/:?#]+)(?::(\d{1,5}))?(?:[/?#]\S*)?\s*$/i.exec(text);
  if (!match) return null;
  const protocol = match[1].toLowerCase() === "https" ? 1 : 0;
  return { protocol, fqdn: match[2], port: match[3] ? Number(match[3]) : getUsualPort(protocol), hasPort: Boolean(match[3]) };
};

/** The port a browser uses when the address doesn't name one. */
export const getUsualPort = (protocol) => (Number(protocol) === 1 ? 443 : 80);

/** The address a rule answers on, with the port when it isn't the usual one. */
export const getRuleUrl = (rule) => {
  const fqdn = rule?.frontend?.fqdn;
  // A wildcard rule has no single address to open
  if (!fqdn || fqdn.includes("*")) return null;
  const scheme = rule.frontend.protocol === 0 ? "http" : "https";
  const port = Number(rule.frontend.port);
  const usualPort = scheme === "https" ? 443 : 80;
  return `${scheme}://${fqdn}${port && port !== usualPort ? `:${port}` : ""}`;
};

/** Whether this page was opened at the address of this rule. */
export const isOwnAddress = (rule) => rule.frontend?.fqdn?.toLowerCase() === window.location.hostname;
