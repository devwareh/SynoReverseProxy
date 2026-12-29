import { fieldsToPayload, getRuleUrl, ruleToCopyFields, ruleToFields } from "./ruleFields";
import { DEFAULT_RULE_FIELDS } from "./constants";

const httpRule = {
  UUID: "r1",
  description: "Plain",
  frontend: { fqdn: "a.example.com", port: 80, protocol: 0, https: { hsts: false } },
  backend: { fqdn: "localhost", port: 8080, protocol: 0 },
  proxy_http_version: 0,
};

describe("ruleToFields", () => {
  test("keeps HTTP and HTTP 1.0, which the NAS stores as 0", () => {
    const fields = ruleToFields(httpRule);
    expect(fields.frontend_protocol).toBe(0);
    expect(fields.proxy_http_version).toBe(0);
    expect(Object.keys(fields).sort()).toEqual(Object.keys(DEFAULT_RULE_FIELDS).sort());
  });
});

describe("ruleToCopyFields", () => {
  test("a copy keeps the protocol of the original", () => {
    const fields = ruleToCopyFields(httpRule);
    expect(fields.frontend_protocol).toBe(0);
    expect(fields.proxy_http_version).toBe(0);
    expect(fields.description).toBe("Plain (Copy)");
  });

  test("a copy of a rule that is off gets the profile the rule normally has", () => {
    const off = { ...httpRule, enabled: false, frontend: { ...httpRule.frontend, acl: "off-profile" } };
    expect(ruleToCopyFields({ ...off, acl_when_on: "family" }).acl).toBe("family");
    expect(ruleToCopyFields({ ...off, acl_when_on: null }).acl).toBeNull();
    // Unknown: stays blocked, never open to everyone by accident
    expect(ruleToCopyFields(off).acl).toBe("off-profile");
  });
});

describe("fieldsToPayload", () => {
  test("trims names, makes choices numeric and drops empty header rows", () => {
    const payload = fieldsToPayload({
      ...DEFAULT_RULE_FIELDS,
      description: " My app ",
      frontend_fqdn: " a.example.com ",
      backend_fqdn: "localhost ",
      frontend_protocol: "0",
      customize_headers: [{ name: "", value: "" }, { name: "X-A", value: "1" }],
    });
    expect(payload).toMatchObject({
      description: "My app",
      frontend_fqdn: "a.example.com",
      backend_fqdn: "localhost",
      frontend_protocol: 0,
      customize_headers: [{ name: "X-A", value: "1" }],
    });
  });
});

describe("getRuleUrl", () => {
  const url = (protocol, port, fqdn = "nas.example.com") => getRuleUrl({ frontend: { protocol, port, fqdn } });

  test("adds the port unless it is the usual one", () => {
    expect(url(1, 443)).toBe("https://nas.example.com");
    expect(url(0, 80)).toBe("http://nas.example.com");
    expect(url(1, 5001)).toBe("https://nas.example.com:5001");
    expect(url(0, 443)).toBe("http://nas.example.com:443");
  });

  test("has no address for a wildcard or a missing name", () => {
    expect(url(1, 443, "*.example.com")).toBeNull();
    expect(url(1, 443, "")).toBeNull();
  });
});
