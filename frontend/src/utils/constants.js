// Common header presets: a button that adds one or more headers. `help` explains what each one is for; it is never sent to the NAS.
export const HEADER_PRESETS = [
  {
    name: "X-Forwarded-For",
    headers: [{ name: "X-Forwarded-For", value: "$remote_addr" }],
    help: "Tells the app the visitor's real IP address. Without it, every visit seems to come from the NAS.",
  },
  {
    name: "X-Real-IP",
    headers: [{ name: "X-Real-IP", value: "$remote_addr" }],
    help: "The visitor's real IP address too, under the name that some apps look for instead.",
  },
  {
    name: "X-Forwarded-Proto",
    headers: [{ name: "X-Forwarded-Proto", value: "$scheme" }],
    help: "Tells the app whether the visitor used http or https. It fixes endless redirects and http links on https pages.",
  },
  {
    name: "WebSocket",
    headers: [
      { name: "Upgrade", value: "$http_upgrade" },
      { name: "Connection", value: "$connection_upgrade" },
    ],
    help: "Adds Upgrade and Connection. Pages that update live need both, like Home Assistant or Portainer.",
  },
];

// Protocol options
export const PROTOCOL_OPTIONS = [
  { value: 0, label: "HTTP" },
  { value: 1, label: "HTTPS" },
];

// HTTP Version options
export const HTTP_VERSION_OPTIONS = [
  { value: 0, label: "HTTP 1.0" },
  { value: 1, label: "HTTP 1.1" },
];

// Default form values
export const DEFAULT_RULE_FIELDS = {
  description: "",
  backend_fqdn: "",
  // Empty on purpose: DSM's own login page answers on port 5000
  backend_port: "",
  frontend_fqdn: "",
  frontend_port: 443,
  backend_protocol: 0,
  frontend_protocol: 1,
  frontend_hsts: false,
  customize_headers: [],
  proxy_connect_timeout: 60,
  proxy_read_timeout: 60,
  proxy_send_timeout: 60,
  proxy_http_version: 1,
  proxy_intercept_errors: false,
  acl: null,
};

